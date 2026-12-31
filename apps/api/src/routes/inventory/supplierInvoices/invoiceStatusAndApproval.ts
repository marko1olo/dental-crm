import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { safeLogError } from "../../../observability/logger.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	inventoryItems,
	inventorySupplierInvoices,
	inventorySupplierInvoiceItems,
	inventoryTransactions,
	stockBatches,
} from "../../../db/schema.js";
import { getRequestIdentity } from "../../../security/identity.js";
import {
	getDefaultExpirationDate,
	normalizeDateToIso,
} from "../../../services/inventory/fefoStockService.js";
import {
	normalizeInventoryUnit,
	INVENTORY_UNITS_METADATA,
	basisPointsFromPercent,
	kopecksToRubles,
	parseStrictFiniteNumber,
	percentageOfKopecks,
	resolveValidIanaTimeZone,
	rublesToKopecks,
} from "@dental/shared";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { requireSafeKopecksNumber } from "../procedureRuleRoutes.js";
import { acceptanceWaybillBodySchema } from "../types.js";

const INVENTORY_WRITE_AUTH = {
	requireStaffToken: true,
} as const;

// =========================================================================
// ACCEPTANCE WAYBILLS & SUPPLIER BATCH RECEIPT (Мандаты 8e, 8k, 8n, 8s)
// =========================================================================

export function detectPackageMultiplier(_name: string, unit?: string | null): number {
	const canonical = normalizeInventoryUnit(unit);
	return INVENTORY_UNITS_METADATA[canonical]?.standardPackConversionFactor ?? 1;
}

export const handleAcceptanceWaybillRequest = async (
	targetOrgId: string,
	rawBody: unknown,
	request: FastifyRequest,
	reply: FastifyReply,
	executor?: TenantDb,
) => {
	const parsed = acceptanceWaybillBodySchema.safeParse(rawBody);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message:
				parsed.error.errors[0]?.message ||
				"Неверные данные приходной накладной",
			details: parsed.error.errors,
		});
	}

	const data = parsed.data;
	const identity = getRequestIdentity(request);
	const rawUserId =
		request.user && typeof request.user === "object"
			? Reflect.get(request.user, "id")
			: undefined;
	const effectiveUserId =
		identity.userId ?? (typeof rawUserId === "string" ? rawUserId : null);
	const rawIdempotencyHeader = request.headers["idempotency-key"];
	const idempotencyKey =
		(typeof rawIdempotencyHeader === "string" && rawIdempotencyHeader.trim().length > 0
			? rawIdempotencyHeader.trim()
			: null) ||
		(data.idempotencyKey && data.idempotencyKey.trim().length > 0
			? data.idempotencyKey.trim()
			: null) ||
		(data.clientMutationId && data.clientMutationId.trim().length > 0
			? data.clientMutationId.trim()
			: null);

	try {
		const runAccept = async (tx: TenantDb) => {
			// Детерминированная блокировка по (org, supplier, invoiceNumber) исключает гонку двойного прихода
			if (data.waybillNumber && data.supplierName) {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${targetOrgId}:waybill:${data.supplierName}:${data.waybillNumber}`}, 0))`,
				);
			}
			// Дедупликация по номеру накладной и поставщику (идемпотентность HTTP обеспечивается idempotencyPlugin)
			let existingInvoice: Array<typeof inventorySupplierInvoices.$inferSelect> = [];
			if (data.waybillNumber && data.supplierName) {
				existingInvoice = await tx
					.select()
					.from(inventorySupplierInvoices)
					.where(
						and(
							eq(inventorySupplierInvoices.organizationId, targetOrgId),
							eq(inventorySupplierInvoices.invoiceNumber, data.waybillNumber),
							eq(inventorySupplierInvoices.supplierName, data.supplierName),
						),
					)
					.limit(1);
			}

			const inv = existingInvoice[0];
			if (inv) {
				const totalCostKopecks = requireSafeKopecksNumber(
					inv.totalAmountKopecks,
					"inventorySupplierInvoices.totalAmountKopecks",
				);
				const totalVatKopecks = requireSafeKopecksNumber(
					inv.vatAmountKopecks,
					"inventorySupplierInvoices.vatAmountKopecks",
				);
				return {
					success: true,
					alreadyProcessed: true,
					waybillNumber: inv.invoiceNumber,
					supplierName: inv.supplierName,
					supplierInn: inv.supplierInn ?? null,
					receiptDate: inv.invoiceDate,
					warehouseId: inv.warehouseId ?? null,
					warehouseName: data.warehouseName?.trim() || "",
					totalPositions: data.items.length,
					totalQuantity: data.items.reduce((acc, it) => acc + it.quantity, 0),
					totalCostKopecks,
					totalVatKopecks,
					totalCostRubles: kopecksToRubles(totalCostKopecks),
					overdraftResolvedCount: 0,
					items: [],
					message: `Накладная №${inv.invoiceNumber} от ${inv.supplierName} уже была проведена ранее (идемпотентный ответ)`,
				};
			}

			const processedItems: Array<{
				inventoryItemId: string;
				name: string;
				batchId?: string | undefined;
				batchNumber: string;
				expirationDate: string | null;
				quantity: number;
				remainingInBatch: number;
				previousStock: number;
				newStock: number;
				overdraftExtinguished: boolean;
				clearedDeficit: number;
			}> = [];
			let totalCostKopecksBig = 0n;
			let totalVatKopecksBig = 0n;
			let totalQuantity = 0;
			let overdraftResolvedCount = 0;
			const computedInvoiceLines: Array<{
				quantity: number;
				unitPriceKopecks: number;
				vatRate: number;
				lineTotalKopecksBig: bigint;
			}> = [];

			// Часовой пояс клиники и момент прихода запрашиваем один раз на накладную (без N+1 в цикле)
			const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(targetOrgId, tx));
			const receiptNow = new Date();

			// Пакетная предварительная загрузка номенклатуры (устранение N+1)
			const requestedItemIds = Array.from(
				new Set(
					data.items
						.map((i) => i.inventoryItemId)
						.filter(
							(id): id is string =>
								typeof id === "string" && id.trim().length > 0,
						),
				),
			);
			const requestedNames = Array.from(
				new Set(
					data.items
						.map((i) => i.name?.trim().toLowerCase())
						.filter((n): n is string => typeof n === "string" && n.length > 0),
				),
			);

			const preloadedById = new Map<
				string,
				typeof inventoryItems.$inferSelect
			>();
			const preloadedByName = new Map<
				string,
				typeof inventoryItems.$inferSelect
			>();

			const lockConditions: SQL[] = [];
			if (requestedItemIds.length > 0) {
				lockConditions.push(inArray(inventoryItems.id, requestedItemIds));
			}
			if (requestedNames.length > 0) {
				lockConditions.push(inArray(sql`lower(${inventoryItems.name})`, requestedNames));
			}

			if (lockConditions.length > 0) {
				const whereCondition =
					lockConditions.length === 1 ? lockConditions[0] : or(...lockConditions);
				const foundLocked = await tx
					.select()
					.from(inventoryItems)
					.where(and(eq(inventoryItems.organizationId, targetOrgId), whereCondition))
					.orderBy(asc(inventoryItems.id))
					.for("update");
				for (const it of foundLocked) {
					preloadedById.set(it.id, it);
					preloadedByName.set(it.name.toLowerCase().trim(), it);
				}
			}

			for (const item of data.items) {
				const multiplier = item.packageMultiplier ?? detectPackageMultiplier(item.name, item.unit);
				const effectiveReceivedQty = Number((item.quantity * multiplier).toFixed(3));
				totalQuantity += item.quantity;
				const unitPriceKopecks =
					item.unitPriceKopecks ??
					item.purchasePriceKopecks ??
					(item.purchasePricePerUnit != null ? rublesToKopecks(item.purchasePricePerUnit) : 0);
				const priceKopecks = unitPriceKopecks;
				const pricePerUnitRub = kopecksToRubles(priceKopecks);

				const itemQtyScaled = BigInt(Math.round(item.quantity * 10_000));
				const itemSubtotalKopecksBig = (itemQtyScaled * BigInt(priceKopecks) + 5_000n) / 10_000n;
				const itemSubtotalKopecks = requireSafeKopecksNumber(
					itemSubtotalKopecksBig,
					"acceptanceWaybill.itemSubtotalKopecks",
				);
				const vatRate = item.vatRate ?? 0;
				const itemVatKopecks = percentageOfKopecks(itemSubtotalKopecks, basisPointsFromPercent(vatRate));
				const itemVatKopecksBig = BigInt(itemVatKopecks);
				const itemTotalKopecksBig = itemSubtotalKopecksBig + itemVatKopecksBig;
				const effectiveUnitPriceKopecks =
					multiplier > 0 ? Math.round(unitPriceKopecks / multiplier) : unitPriceKopecks;
				const effectivePricePerUnitRub = kopecksToRubles(effectiveUnitPriceKopecks);

				totalCostKopecksBig += itemTotalKopecksBig;
				totalVatKopecksBig += itemVatKopecksBig;
				computedInvoiceLines.push({
					quantity: item.quantity,
					unitPriceKopecks,
					vatRate,
					lineTotalKopecksBig: itemTotalKopecksBig,
				});

				const explicitBatchNumber =
					(item.batchNumber || item.lotNumber || "").trim() || null;
				const explicitExpirationDate = normalizeDateToIso(item.expirationDate);
				const manufactureDate = normalizeDateToIso(item.manufactureDate);

				// 1. Поиск или создание карточки номенклатуры из кэша
				let targetItemId = item.inventoryItemId;
				let existingItem: typeof inventoryItems.$inferSelect | undefined;

				if (targetItemId) {
					existingItem = preloadedById.get(targetItemId);
				}

				if (!existingItem && item.name?.trim()) {
					existingItem = preloadedByName.get(item.name.trim().toLowerCase());
				}

				if (!existingItem) {
					const [createdItem] = await tx
						.insert(inventoryItems)
						.values({
							organizationId: targetOrgId,
							name: item.name.trim(),
							category: item.category || "material",
							unit: item.unit || "шт",
							packageMultiplier: String(multiplier),
							stockQuantity: "0",
							currentQty: "0",
							criticalThreshold: null,
							pricePerUnit: String(effectivePricePerUnitRub),
							unitCostKopecks: BigInt(effectiveUnitPriceKopecks),
							pricePerUnitKopecks: BigInt(effectiveUnitPriceKopecks),
							lotNumber: explicitBatchNumber,
							expirationDate: explicitExpirationDate,
							barcode: item.barcode?.trim() || null,
							sku: item.sku?.trim() || null,
						})
						.returning();
					existingItem = createdItem;
				}

				if (!existingItem) {
					throw new Error(`Не удалось создать материал "${item.name}"`);
				}
				targetItemId = existingItem.id;
				preloadedById.set(existingItem.id, existingItem);
				preloadedByName.set(existingItem.name.toLowerCase().trim(), existingItem);

				// 2. Ликвидация мягкого овердрафта (Мандат 8n):
				const currentStock =
					parseStrictFiniteNumber(
						existingItem.stockQuantity ?? existingItem.currentQty,
					) ?? 0;
				const deficit = currentStock < 0 ? Math.abs(currentStock) : 0;
				if (deficit > 0) {
					overdraftResolvedCount++;
				}
				const remainingInBatch = Math.max(
					0,
					Number((effectiveReceivedQty - deficit).toFixed(3)),
				);
				const isDepletedByDeficit = remainingInBatch <= 0;

				// PG18 schema constraint: stock_batches.batch_number (text NOT NULL, no CHECK/UNIQUE)
				// accepts "" without fabricating LOT-YYYY-xxxx; stock_batches.expiration_date (date NOT NULL)
				// cannot store null/"" without DDL, so keep a timezone-aware fallback ONLY on stock_batches.
				const batchNumberForStockTable = explicitBatchNumber ?? "";
				const expirationDateForStockTable =
					explicitExpirationDate ?? getDefaultExpirationDate(3, clinicTz, receiptNow);

				// 3. Создаем партию FEFO в stock_batches
				const [createdBatch] = await tx
					.insert(stockBatches)
					.values({
						organizationId: targetOrgId,
						warehouseId: data.warehouseId ?? null,
						inventoryItemId: targetItemId,
						batchNumber: batchNumberForStockTable,
						expirationDate: expirationDateForStockTable,
						manufactureDate: manufactureDate ?? null,
						initialQty: String(effectiveReceivedQty),
						remainingQty: String(remainingInBatch),
						purchasePricePerUnit: String(effectivePricePerUnitRub),
						purchasePricePerUnitKopecks: BigInt(effectiveUnitPriceKopecks),
						status: isDepletedByDeficit ? "depleted" : "active",
						barcode: item.barcode?.trim() || null,
					})
					.returning();

				// 4. Обновляем остаток в карточке номенклатуры
				const calculatedNewStock = Number((currentStock + effectiveReceivedQty).toFixed(3));
				const newStock = Number.isFinite(calculatedNewStock)
					? calculatedNewStock
					: effectiveReceivedQty;
				const shouldUpdateCardDate =
					explicitExpirationDate !== null &&
					(!existingItem.expirationDate ||
						explicitExpirationDate < existingItem.expirationDate);
				const nextCardExpirationDate = shouldUpdateCardDate
					? explicitExpirationDate
					: existingItem.expirationDate;
				const nextCardLotNumber = explicitBatchNumber ?? existingItem.lotNumber;

				await tx
					.update(inventoryItems)
					.set({
						stockQuantity: String(newStock),
						currentQty: String(newStock),
						packageMultiplier: String(multiplier),
						pricePerUnit: String(effectivePricePerUnitRub),
						unitCostKopecks: BigInt(effectiveUnitPriceKopecks),
						pricePerUnitKopecks: BigInt(effectiveUnitPriceKopecks),
						...(shouldUpdateCardDate ? { expirationDate: explicitExpirationDate } : {}),
						...(item.barcode ? { barcode: item.barcode.trim() } : {}),
						...(item.sku ? { sku: item.sku.trim() } : {}),
						...(explicitBatchNumber !== null ? { lotNumber: explicitBatchNumber } : {}),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(inventoryItems.id, targetItemId),
							eq(inventoryItems.organizationId, targetOrgId),
						),
					);

				// Обновляем предзагруженный кэш после каждой партии, чтобы повторный приход
				// той же позиции в одной накладной не затирал остаток (Lost Update fix)
				const refreshedItem: typeof inventoryItems.$inferSelect = {
					...existingItem,
					stockQuantity: String(newStock),
					currentQty: String(newStock),
					packageMultiplier: String(multiplier),
					pricePerUnit: String(effectivePricePerUnitRub),
					unitCostKopecks: BigInt(effectiveUnitPriceKopecks),
					pricePerUnitKopecks: BigInt(effectiveUnitPriceKopecks),
					expirationDate: nextCardExpirationDate,
					barcode: item.barcode ? item.barcode.trim() : existingItem.barcode,
					sku: item.sku ? item.sku.trim() : existingItem.sku,
					lotNumber: nextCardLotNumber,
					updatedAt: new Date(),
				};
				preloadedById.set(refreshedItem.id, refreshedItem);
				preloadedByName.set(refreshedItem.name.toLowerCase().trim(), refreshedItem);

				// 5. Фиксируем транзакцию прихода в inventory_transactions
				const batchNoteSuffix = explicitBatchNumber ? ` • Партия ${explicitBatchNumber}` : "";
				await tx.insert(inventoryTransactions).values({
					organizationId: targetOrgId,
					itemId: targetItemId,
					inventoryItemId: targetItemId,
					batchId: createdBatch?.id ?? null,
					warehouseId: data.warehouseId ?? null,
					quantityChanged: String(effectiveReceivedQty),
					qty: String(effectiveReceivedQty),
					unitCostKopecks: BigInt(effectiveUnitPriceKopecks),
					transactionType: "receipt",
					isOverdraft: false,
					notes: `Накладная №${data.waybillNumber} от ${data.supplierName}${data.supplierInn ? ` (ИНН ${data.supplierInn})` : ""}${batchNoteSuffix} [FEFO]`,
					metadata: {
						idempotencyKey: idempotencyKey ?? null,
						waybillNumber: data.waybillNumber,
						supplierName: data.supplierName,
						supplierInn: data.supplierInn ?? null,
						receiptDate: data.receiptDate,
						warehouseId: data.warehouseId ?? null,
						warehouseName: data.warehouseName?.trim() || "",
						batchNumber: explicitBatchNumber,
						expirationDate: explicitExpirationDate,
						itemUnit: item.unit ?? existingItem.unit ?? "шт",
						packageMultiplier: multiplier,
						vatRate: item.vatRate ?? 0,
					},
					userId: effectiveUserId,
				});

				processedItems.push({
					inventoryItemId: targetItemId,
					name: existingItem.name,
					batchId: createdBatch?.id,
					batchNumber: batchNumberForStockTable,
					expirationDate: explicitExpirationDate,
					quantity: item.quantity,
					remainingInBatch,
					previousStock: currentStock,
					newStock,
					overdraftExtinguished: deficit > 0,
					clearedDeficit: deficit,
				});
			}

			const totalCostKopecks = requireSafeKopecksNumber(
				totalCostKopecksBig,
				"inventorySupplierInvoices.totalAmountKopecks",
			);
			const totalVatKopecks = requireSafeKopecksNumber(
				totalVatKopecksBig,
				"inventorySupplierInvoices.vatAmountKopecks",
			);
			const [createdInvoice] = await tx
				.insert(inventorySupplierInvoices)
				.values({
					organizationId: targetOrgId,
					invoiceNumber: data.waybillNumber,
					supplierName: data.supplierName,
					supplierInn: data.supplierInn ?? null,
					invoiceDate: data.receiptDate,
					status: "posted",
					warehouseId: data.warehouseId ?? null,
					totalAmountKopecks: totalCostKopecksBig,
					vatAmountKopecks: totalVatKopecksBig,
					notes: `Приходная накладная №${data.waybillNumber} от ${data.supplierName}`,
					createdBy: effectiveUserId,
				})
				.returning();

			if (createdInvoice) {
				const invoiceItemInserts = data.items.map((it, idx) => {
					const processed = processedItems[idx];
					const line = computedInvoiceLines[idx];
					if (!line) {
						throw new Error(`Отсутствует расчёт строки накладной №${idx + 1}`);
					}
					return {
						invoiceId: createdInvoice.id,
						inventoryItemId: processed?.inventoryItemId ?? null,
						itemName: it.name,
						category: it.category ?? null,
						unit: it.unit || "шт",
						quantity: String(line.quantity),
						unitPriceKopecks: BigInt(line.unitPriceKopecks),
						vatRate: line.vatRate,
						lineTotalKopecks: line.lineTotalKopecksBig,
						batchNumber:
							(processed?.batchNumber || "").trim() ||
							(it.batchNumber || it.lotNumber || "").trim() ||
							null,
						expirationDate:
							processed?.expirationDate ?? normalizeDateToIso(it.expirationDate),
					};
				});
				if (invoiceItemInserts.length > 0) {
					await tx.insert(inventorySupplierInvoiceItems).values(invoiceItemInserts);
				}
			}

			const responsePayload = {
				success: true,
				waybillNumber: data.waybillNumber,
				supplierName: data.supplierName,
				supplierInn: data.supplierInn ?? null,
				receiptDate: data.receiptDate,
				warehouseId: data.warehouseId ?? null,
				warehouseName: data.warehouseName?.trim() || "",
				totalPositions: processedItems.length,
				totalQuantity,
				totalCostKopecks,
				totalVatKopecks,
				totalCostRubles: kopecksToRubles(totalCostKopecks),
				overdraftResolvedCount,
				items: processedItems,
			};

			return responsePayload;
		};
		const result = executor ? await runAccept(executor) : await withTenantWriteCtx(targetOrgId, runAccept);

		return reply.status(201).send(result);
	} catch (error) {
		request.log.error({ err: safeLogError(error) }, "Failed to accept waybill");
		const msg =
			error instanceof Error
				? error.message
				: "Не удалось оприходовать накладную";
		return reply.status(400).send({
			error: "AcceptanceWaybillFailed",
			message: msg,
		});
	}
};

const optionalOrgParamsSchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.strict();

const optionalOrgBodySchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.passthrough();

export const registerSupplierInvoiceReceiptExecution = (
	server: FastifyInstance,
): void => {
	const registerPostWaybill = (path: string) => {
		defineTenantMutation(server, {
			method: "POST",
			path,
			permission: "inventory.write",
			authOptions: INVENTORY_WRITE_AUTH,
			idempotency: "optional_header",
			paramsSchema: optionalOrgParamsSchema,
			handler: async ({ tx, organizationId: resolvedOrgId, params, request, reply }) => {
				const parsedOrgBody = optionalOrgBodySchema.safeParse(request.body ?? {});
				const bodyOrgId = parsedOrgBody.success ? parsedOrgBody.data.organizationId : undefined;
				const targetOrgId = params.organizationId || bodyOrgId || resolvedOrgId;
				if (targetOrgId !== resolvedOrgId) {
					return reply.code(403).send({ error: "Forbidden" });
				}

				return handleAcceptanceWaybillRequest(
					targetOrgId,
					request.body,
					request,
					reply,
					tx,
				);
			},
		});
	};

	registerPostWaybill("/:organizationId/acceptance-waybill");
	registerPostWaybill("/acceptance-waybill");
};
