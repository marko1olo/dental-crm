import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	basisPointsFromPercent,
	kopecksToRubles,
	parseStrictFiniteNumber,
	percentageOfKopecks,
} from "@dental/shared";
import { defineTenantQuery } from "../../../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../procedureRuleRoutes.js";
import {
	inventoryItems,
	inventorySupplierInvoices,
	inventorySupplierInvoiceItems,
	inventoryTransactions,
	stockBatches,
	users,
	warehouses,
} from "../../../db/schema.js";
import { toPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../payrollModules/payrollTypesAndQueries.js";

const INVENTORY_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

function requirePositiveInvoiceQty(
	raw: string | number | null | undefined,
	field: string,
): number {
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed === 0) {
		throw new RangeError(`${field} must be a non-zero finite number: ${String(raw)}`);
	}
	return Math.abs(parsed);
}

const optionalOrgParamsSchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.strict();

export const registerSupplierInvoiceQueries = (server: FastifyInstance): void => {
	// =========================================================================
	// РЕЕСТР ПРИХОДНЫХ НАКЛАДНЫХ И ТРАНЗАКЦИЙ ТМЦ (Мандаты 8n, 8x, 8wy)
	// =========================================================================

	const registerGetWaybills = (path: string) => {
		defineTenantQuery(server, {
			path,
			permission: "inventory.read",
			authOptions: INVENTORY_READ_AUTH,
			paramsSchema: optionalOrgParamsSchema,
			handler: async ({ tx, organizationId: resolvedOrgId, params, reply }) => {
				const targetOrgId = params.organizationId || resolvedOrgId;
				if (targetOrgId !== resolvedOrgId) {
					return reply.code(403).send({ error: "Forbidden" });
				}

				const timeZone = await resolveClinicTimeZone(tx, targetOrgId);

				// 1. Реляционные приходные накладные из SSOT-таблицы inventory_supplier_invoices
				// 2-шаговая выборка: сначала ограничиваем заголовки накладных (LIMIT 50), затем грузим все их позиции,
				// чтобы JOIN ... LIMIT не обрезал строки и не искажал totals/totalPositions.
				const invoiceHeaders = await tx
					.select({
						invoiceId: inventorySupplierInvoices.id,
						invoiceNumber: inventorySupplierInvoices.invoiceNumber,
						supplierName: inventorySupplierInvoices.supplierName,
						supplierInn: inventorySupplierInvoices.supplierInn,
						invoiceDate: inventorySupplierInvoices.invoiceDate,
						createdAt: inventorySupplierInvoices.createdAt,
						warehouseName: warehouses.name,
						createdByName: users.fullName,
						totalAmountKopecks: inventorySupplierInvoices.totalAmountKopecks,
						vatAmountKopecks: inventorySupplierInvoices.vatAmountKopecks,
					})
					.from(inventorySupplierInvoices)
					.leftJoin(
						warehouses,
						and(
							eq(inventorySupplierInvoices.warehouseId, warehouses.id),
							eq(warehouses.organizationId, targetOrgId),
						),
					)
					.leftJoin(
						users,
						and(
							eq(inventorySupplierInvoices.createdBy, users.id),
							eq(users.organizationId, targetOrgId),
						),
					)
					.where(eq(inventorySupplierInvoices.organizationId, targetOrgId))
					.orderBy(desc(inventorySupplierInvoices.createdAt), desc(inventorySupplierInvoices.id))
					.limit(50);

				if (invoiceHeaders.length > 0) {
					const invoiceIds = invoiceHeaders.map((h) => h.invoiceId);
					const invoiceItemRows = await tx
						.select({
							invoiceId: inventorySupplierInvoiceItems.invoiceId,
							itemId: inventorySupplierInvoiceItems.id,
							inventoryItemId: inventorySupplierInvoiceItems.inventoryItemId,
							itemName: inventorySupplierInvoiceItems.itemName,
							category: inventorySupplierInvoiceItems.category,
							unit: inventorySupplierInvoiceItems.unit,
							quantity: inventorySupplierInvoiceItems.quantity,
							unitPriceKopecks: inventorySupplierInvoiceItems.unitPriceKopecks,
							vatRate: inventorySupplierInvoiceItems.vatRate,
							lineTotalKopecks: inventorySupplierInvoiceItems.lineTotalKopecks,
							batchNumber: inventorySupplierInvoiceItems.batchNumber,
							expirationDate: inventorySupplierInvoiceItems.expirationDate,
						})
						.from(inventorySupplierInvoiceItems)
						.where(inArray(inventorySupplierInvoiceItems.invoiceId, invoiceIds))
						.orderBy(
							asc(inventorySupplierInvoiceItems.invoiceId),
							asc(inventorySupplierInvoiceItems.createdAt),
							asc(inventorySupplierInvoiceItems.id),
						);

					const map = new Map<
						string,
						{
							id: string;
							waybillNumber: string;
							receiptDate: string;
							supplier: { id: string; name: string; inn: string | null };
							warehouseName: string;
							receiverFullName: string;
							status: "posted";
							items: Array<{
								id: string;
								inventoryItemId?: string | undefined;
								name: string;
								category: string;
								unit: string;
								batchNumber: string;
								expirationDate: string;
								quantity: number;
								unitPriceKopecks: number;
								vatRate: number;
								lineSubtotalKopecks: number;
								vatKopecks: number;
								lineTotalKopecks: number;
							}>;
							totalAmountKopecks: number;
							vatAmountKopecks: number;
							postedAt: string;
						}
					>();

					for (const h of invoiceHeaders) {
						map.set(h.invoiceId, {
							id: h.invoiceId,
							waybillNumber: h.invoiceNumber,
							receiptDate: h.invoiceDate,
							supplier: {
								id: h.supplierName ? `sup-${h.supplierName}` : `sup-${h.invoiceId}`,
								name: h.supplierName,
								inn: h.supplierInn ?? null,
							},
							warehouseName: h.warehouseName?.trim() || "",
							receiverFullName: h.createdByName?.trim() || "",
							status: "posted",
							items: [],
							totalAmountKopecks: requireSafeKopecksNumber(
								h.totalAmountKopecks,
								"totalAmountKopecks",
							),
							vatAmountKopecks: requireSafeKopecksNumber(
								h.vatAmountKopecks,
								"vatAmountKopecks",
							),
							postedAt: h.createdAt ? new Date(h.createdAt).toISOString() : new Date().toISOString(),
						});
					}

					for (const r of invoiceItemRows) {
						const doc = map.get(r.invoiceId);
						if (!doc) continue;
						const qty = requirePositiveInvoiceQty(
							r.quantity,
							"inventorySupplierInvoiceItems.quantity",
						);
						const unitPriceKopecks = requireSafeKopecksNumber(
							r.unitPriceKopecks,
							"inventorySupplierInvoiceItems.unitPriceKopecks",
						);
						const storedLineTotal =
							r.lineTotalKopecks === null || r.lineTotalKopecks === undefined
								? requireSafeKopecksNumber(
										(BigInt(Math.round(qty * 10_000)) * BigInt(unitPriceKopecks) + 5_000n) / 10_000n,
										"inventorySupplierInvoiceItems.lineTotalKopecks",
									)
								: requireSafeKopecksNumber(
										r.lineTotalKopecks,
										"inventorySupplierInvoiceItems.lineTotalKopecks",
									);
						const vatRate = r.vatRate || 0;

						doc.items.push({
							id: r.itemId,
							...(r.inventoryItemId ? { inventoryItemId: r.inventoryItemId } : {}),
							name: r.itemName?.trim() || "",
							category: r.category || "material",
							unit: r.unit || "шт",
							batchNumber: r.batchNumber?.trim() || "",
							expirationDate: r.expirationDate?.trim() || "",
							quantity: qty,
							unitPriceKopecks,
							vatRate,
							lineSubtotalKopecks: storedLineTotal,
							vatKopecks: 0,
							lineTotalKopecks: storedLineTotal,
						});
					}

					const waybills = Array.from(map.values()).map((wb) => {
						let totalQuantity = 0;
						let rawLineSum = 0;
						for (const it of wb.items) {
							totalQuantity += it.quantity;
							rawLineSum += it.lineTotalKopecks;
						}
						// Historical invoices stored pre-VAT lineTotalKopecks while header stored subtotal + VAT;
						// current invoices store gross VAT-inclusive lineTotalKopecks.
						const isLegacyPreVatRows =
							wb.vatAmountKopecks > 0 &&
							rawLineSum + wb.vatAmountKopecks === wb.totalAmountKopecks;
						let subtotalKopecks = 0;
						let totalVatFromLines = 0;
						let grossFromLines = 0;
						const normalizedItems = wb.items.map((it) => {
							const bp = basisPointsFromPercent(it.vatRate);
							if (bp <= 0) {
								subtotalKopecks += it.lineTotalKopecks;
								grossFromLines += it.lineTotalKopecks;
								return it;
							}
							if (isLegacyPreVatRows) {
								const lineSubtotal = it.lineTotalKopecks;
								const lineVat = percentageOfKopecks(lineSubtotal, bp);
								const lineGross = lineSubtotal + lineVat;
								subtotalKopecks += lineSubtotal;
								totalVatFromLines += lineVat;
								grossFromLines += lineGross;
								return {
									...it,
									lineSubtotalKopecks: lineSubtotal,
									vatKopecks: lineVat,
									lineTotalKopecks: lineGross,
								};
							}
							const denom = BigInt(10_000 + bp);
							const lineSubtotalBig = (BigInt(it.lineTotalKopecks) * 10_000n + denom / 2n) / denom;
							const lineSubtotal = requireSafeKopecksNumber(
								lineSubtotalBig,
								"inventorySupplierInvoiceItems.lineSubtotalKopecks",
							);
							const lineVat = it.lineTotalKopecks - lineSubtotal;
							subtotalKopecks += lineSubtotal;
							totalVatFromLines += lineVat;
							grossFromLines += it.lineTotalKopecks;
							return {
								...it,
								lineSubtotalKopecks: lineSubtotal,
								vatKopecks: lineVat,
							};
						});
						const finalCost = wb.totalAmountKopecks > 0 ? wb.totalAmountKopecks : grossFromLines;
						const finalVat = wb.vatAmountKopecks > 0 ? wb.vatAmountKopecks : totalVatFromLines;
						const finalSubtotal =
							normalizedItems.length > 0 ? subtotalKopecks : Math.max(0, finalCost - finalVat);

						return {
							id: wb.id,
							waybillNumber: wb.waybillNumber,
							receiptDate: wb.receiptDate,
							supplier: wb.supplier,
							warehouseName: wb.warehouseName,
							status: wb.status,
							items: normalizedItems,
							totals: {
								totalPositions: normalizedItems.length,
								totalQuantity: Number(totalQuantity.toFixed(3)),
								subtotalKopecks: finalSubtotal,
								totalVatKopecks: finalVat,
								totalCostKopecks: finalCost,
								subtotalRubles: kopecksToRubles(finalSubtotal),
								totalVatRubles: kopecksToRubles(finalVat),
								totalCostRubles: kopecksToRubles(finalCost),
							},
							receiverFullName: wb.receiverFullName,
							receiverPosition: "",
							postedAt: wb.postedAt,
						};
					});

					return reply.send({
						success: true,
						total: waybills.length,
						waybills,
					});
				}

				// 2. Обратная совместимость: если таблица пуста, читаем исторические транзакции
				const receipts = await tx
					.select({
						transactionId: inventoryTransactions.id,
						createdAt: inventoryTransactions.createdAt,
						notes: inventoryTransactions.notes,
						metadata: inventoryTransactions.metadata,
						quantity: inventoryTransactions.quantityChanged,
						unitCostKopecks: inventoryTransactions.unitCostKopecks,
						itemId: inventoryTransactions.itemId,
						itemName: inventoryItems.name,
						itemUnit: inventoryItems.unit,
						itemCategory: inventoryItems.category,
						itemSku: inventoryItems.sku,
						batchId: inventoryTransactions.batchId,
						batchNumber: stockBatches.batchNumber,
						expirationDate: stockBatches.expirationDate,
					})
					.from(inventoryTransactions)
					.leftJoin(inventoryItems, eq(inventoryTransactions.itemId, inventoryItems.id))
					.leftJoin(stockBatches, eq(inventoryTransactions.batchId, stockBatches.id))
					.where(
						and(
							eq(inventoryTransactions.organizationId, targetOrgId),
							eq(inventoryTransactions.transactionType, "receipt"),
						),
					)
					.orderBy(sql`${inventoryTransactions.createdAt} DESC`)
					.limit(200);

				const waybillsMap = new Map<
					string,
					{
						id: string;
						waybillNumber: string;
						supplierName: string;
						supplierInn: string | null;
						receiptDate: string;
						createdAt: string;
						items: Array<{
							id: string;
							inventoryItemId?: string | undefined;
							name: string;
							category: string;
							unit: string;
							batchNumber: string;
							expirationDate: string;
							quantity: number;
							unitPriceKopecks: number;
							vatRate: number;
							lineSubtotalKopecks: number;
							vatKopecks: number;
							lineTotalKopecks: number;
							sku?: string | undefined;
						}>;
					}
				>();

				for (const r of receipts) {
					const meta = toPlainRecord(r.metadata);
					let waybillNumber =
						typeof meta.waybillNumber === "string" && meta.waybillNumber.trim()
							? meta.waybillNumber.trim()
							: "";
					let supplierName =
						typeof meta.supplierName === "string" && meta.supplierName.trim()
							? meta.supplierName.trim()
							: "";
					let supplierInn: string | null =
						typeof meta.supplierInn === "string" && meta.supplierInn.trim()
							? meta.supplierInn.trim()
							: null;

					if (!waybillNumber || !supplierName) {
						const notesStr = r.notes || "";
						const wbMatch = notesStr.match(
							/(?:Приход по накладной|Накладная) №(.+?) от (.+?)(?:\s*\(ИНН\s*([^)]+)\))?(?:\s*•|\s*$)/i,
						);
						if (wbMatch) {
							if (!waybillNumber) waybillNumber = wbMatch[1]?.trim() || "";
							if (!supplierName) supplierName = wbMatch[2]?.trim() || "";
							if (supplierInn === null) supplierInn = wbMatch[3]?.trim() || null;
						}
					}

					const receiptDate = formatDateIsoInTimeZone(
						r.createdAt ? new Date(r.createdAt) : new Date(),
						timeZone,
					);
					const groupKey =
						waybillNumber && supplierName
							? `${waybillNumber}__${supplierName}__${receiptDate}`
							: `tx__${r.transactionId}`;

					if (!waybillsMap.has(groupKey)) {
						waybillsMap.set(groupKey, {
							id: `wb-${r.transactionId}`,
							waybillNumber,
							supplierName,
							supplierInn,
							receiptDate,
							createdAt: r.createdAt
								? new Date(r.createdAt).toISOString()
								: new Date().toISOString(),
							items: [],
						});
					}

					const group = waybillsMap.get(groupKey);
					if (group) {
						const qty = requirePositiveInvoiceQty(
							r.quantity,
							"inventoryTransactions.quantityChanged",
						);
						const unitPriceKopecks = requireSafeKopecksNumber(
							r.unitCostKopecks,
							"inventoryTransactions.unitCostKopecks",
						);
						const subtotalKopecks = requireSafeKopecksNumber(
							Math.round(qty * unitPriceKopecks),
							"inventoryTransactions.subtotalKopecks",
						);

						group.items.push({
							id: r.transactionId,
							...(r.itemId ? { inventoryItemId: r.itemId } : {}),
							name: r.itemName?.trim() || "",
							category: r.itemCategory || "material",
							unit: r.itemUnit || "шт",
							batchNumber: r.batchNumber?.trim() || "",
							expirationDate: r.expirationDate?.trim() || "",
							quantity: qty,
							unitPriceKopecks,
							vatRate: 0,
							lineSubtotalKopecks: subtotalKopecks,
							vatKopecks: 0,
							lineTotalKopecks: subtotalKopecks,
							...(r.itemSku ? { sku: r.itemSku } : {}),
						});
					}
				}

				const waybills = Array.from(waybillsMap.values()).map((wb) => {
					let totalQuantity = 0;
					let subtotalKopecks = 0;
					let totalCostKopecks = 0;

					for (const it of wb.items) {
						totalQuantity += it.quantity;
						subtotalKopecks += it.lineSubtotalKopecks;
						totalCostKopecks += it.lineTotalKopecks;
					}

					return {
						id: wb.id,
						waybillNumber: wb.waybillNumber,
						receiptDate: wb.receiptDate,
						supplier: {
							id: wb.supplierName ? `sup-${wb.supplierName}` : `sup-${wb.id}`,
							name: wb.supplierName,
							inn: wb.supplierInn || null,
						},
						warehouseName: "",
						status: "posted" as const,
						items: wb.items,
						totals: {
							totalPositions: wb.items.length,
							totalQuantity: Number(totalQuantity.toFixed(3)),
							subtotalKopecks,
							totalVatKopecks: 0,
							totalCostKopecks,
							subtotalRubles: kopecksToRubles(subtotalKopecks),
							totalVatRubles: 0,
							totalCostRubles: kopecksToRubles(totalCostKopecks),
						},
						receiverFullName: "",
						receiverPosition: "",
						postedAt: wb.createdAt,
					};
				});

				return reply.send({
					success: true,
					total: waybills.length,
					waybills,
				});
			},
		});
	};

	registerGetWaybills("/:organizationId/waybills");
};
