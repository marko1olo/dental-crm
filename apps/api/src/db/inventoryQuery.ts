import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
	buildAscStringIdKeysetCondition,
	buildAscTimestampIdKeysetCondition,
	buildDescTimestampIdKeysetCondition,
	decodeStringIdCursor,
	decodeTimestampIdCursor,
} from "./keysetPagination.js";
import {
	kopecksToRub,
	multiplyKopecksFractional,
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
	rublesToKopecks,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { DbTransaction } from "../services/inventory/fefoStockService.js";
import {
	type FefoDeductionResult,
	fefoStockService,
	normalizeDateToIso,
	type ReceiveBatchInput,
	resolveUnknownExpirationPlaceholder,
} from "../services/inventory/fefoStockService.js";
import { formatDateIsoInTimeZone, resolveClinicTimeZone } from "../routes/payrollModules/payrollTypesAndQueries.js";
import { toSafeKopecksNumber } from "../core/safeJson.js";
import { withTenantReadCtx } from "./rls.js";
import {
	inventoryItems,
	inventoryTransactions,
	stockBatches,
	warehouses,
} from "./schema/inventory.js";

export type InventoryLocationScope = "main" | "chairside" | "both";

export interface ChairsideWarehouseBreakdown {
	warehouseId: string;
	name: string;
	code: string | null;
	qty: number;
}

export interface WarehouseLocationSummary {
	locationScope: InventoryLocationScope;
	mainStockQuantity: number;
	chairsideStockQuantity: number;
	chairsideWarehouses: ChairsideWarehouseBreakdown[];
}

export interface WarehouseLocationBatchRow {
	inventoryItemId: string;
	warehouseId: string | null;
	warehouseName: string | null;
	warehouseCode: string | null;
	warehouseIsDefault: boolean | null;
	totalRemaining: string | number | null;
}

function parseInventoryQty(value: string | number | null | undefined, fieldName: string): number {
	if (value === undefined || value === null || (typeof value === "string" && value.trim().length === 0)) {
		return 0;
	}
	const parsed = parseStrictFiniteNumber(value);
	if (parsed === null) {
		throw new RangeError(`Invalid inventory numeric value for ${fieldName}: ${String(value)}`);
	}
	return parsed;
}

export function summarizeWarehouseLocationRows(
	rows: readonly WarehouseLocationBatchRow[],
): Map<string, WarehouseLocationSummary> {
	const resultMap = new Map<string, WarehouseLocationSummary>();
	const accum = new Map<
		string,
		{
			mainQty: number;
			chairsideQty: number;
			hasMainBatch: boolean;
			hasChairsideBatch: boolean;
			chairsideWarehouses: ChairsideWarehouseBreakdown[];
		}
	>();

	for (const row of rows) {
		const qty = parseInventoryQty(row.totalRemaining, "totalRemaining");
		let entry = accum.get(row.inventoryItemId);
		if (!entry) {
			entry = {
				mainQty: 0,
				chairsideQty: 0,
				hasMainBatch: false,
				hasChairsideBatch: false,
				chairsideWarehouses: [],
			};
			accum.set(row.inventoryItemId, entry);
		}

		if (!row.warehouseId || isMainWarehouseRow(row.warehouseIsDefault, row.warehouseCode)) {
			entry.mainQty += qty;
			if (qty !== 0) entry.hasMainBatch = true;
		} else {
			entry.chairsideQty += qty;
			if (qty !== 0) {
				entry.hasChairsideBatch = true;
				entry.chairsideWarehouses.push({
					warehouseId: row.warehouseId,
					name: row.warehouseName ?? "Склад у кресел",
					code: row.warehouseCode ?? null,
					qty,
				});
			}
		}
	}

	for (const [itemId, entry] of accum.entries()) {
		const locationScope: WarehouseLocationSummary["locationScope"] =
			entry.hasMainBatch && entry.hasChairsideBatch
				? "both"
				: entry.hasChairsideBatch
					? "chairside"
					: "main";
		resultMap.set(itemId, {
			locationScope,
			mainStockQuantity: entry.mainQty,
			chairsideStockQuantity: entry.chairsideQty,
			chairsideWarehouses: entry.chairsideWarehouses,
		});
	}

	return resultMap;
}

export function mergeWarehouseLocationScopes<
	T extends {
		id: string;
		stockQuantity?: string | number | null | undefined;
		currentQty?: string | number | null | undefined;
	},
>(
	serializedItems: readonly T[],
	summaries: ReadonlyMap<string, WarehouseLocationSummary>,
): Array<T & WarehouseLocationSummary> {
	return serializedItems.map((item) => {
		const summary = summaries.get(item.id);
		if (!summary) {
			const fallbackQty = parseInventoryQty(item.stockQuantity ?? item.currentQty, "stockQuantity");
			return {
				...item,
				locationScope: "main" as const,
				mainStockQuantity: fallbackQty,
				chairsideStockQuantity: 0,
				chairsideWarehouses: [],
			};
		}
		return {
			...item,
			...summary,
		};
	});
}

function isMainWarehouseRow(isDefault: boolean | null, code: string | null): boolean {
	return isDefault === true || (typeof code === "string" && code.trim().toUpperCase() === "MAIN");
}

export interface GoodsReceiptInvoiceItemInput {
	inventoryItemId?: string | null | undefined;
	name?: string | null | undefined;
	batchNumber: string;
	expirationDate: string;
	manufactureDate?: string | null | undefined;
	quantity: number;
	purchasePricePerUnit?: number | null | undefined;
	unitCostRub?: number | null | undefined;
	barcode?: string | null | undefined;
	unit?: string | null | undefined;
	category?: string | null | undefined;
}

export interface GoodsReceiptInvoiceInput {
	organizationId: string;
	invoiceNumber: string;
	invoiceDate?: string | null | undefined;
	supplierName?: string | null | undefined;
	supplierInn?: string | null | undefined;
	warehouseId?: string | null | undefined;
	items: GoodsReceiptInvoiceItemInput[];
	userId?: string | null | undefined;
	notes?: string | null | undefined;
}

export interface GoodsReceiptInvoiceResult {
	invoiceNumber: string;
	invoiceDate: string;
	supplierName: string | null;
	totalItems: number;
	totalQuantity: number;
	totalCostRub: number;
	batches: Array<typeof stockBatches.$inferSelect>;
}

export interface StockBatchesQueryOptions {
	itemId?: string | null | undefined;
	itemIds?: string[] | undefined;
	status?: "active" | "depleted" | "expired" | "quarantine" | "all" | undefined;
	warehouseId?: string | null | undefined;
	limit?: number | undefined;
	cursor?: string | undefined;
}

export interface SerializedInventoryItem
	extends Omit<typeof inventoryItems.$inferSelect, "pricePerUnitKopecks" | "unitCostKopecks"> {
	pricePerUnitKopecks: number | null;
	unitCostKopecks: number | null;
}

function toSafeNullableKopecks(value: bigint | number | null | undefined): number | null {
	if (value === null || value === undefined) return null;
	const safe = toSafeKopecksNumber(value, Number.NaN);
	if (!Number.isFinite(safe)) {
		throw new RangeError(`Invalid non-finite kopecks value: ${String(value)}`);
	}
	return safe;
}

export function serializeInventoryItem<T extends typeof inventoryItems.$inferSelect>(
	item: T,
): Omit<T, "pricePerUnitKopecks" | "unitCostKopecks"> & {
	pricePerUnitKopecks: number | null;
	unitCostKopecks: number | null;
} {
	return {
		...item,
		pricePerUnitKopecks: toSafeNullableKopecks(item.pricePerUnitKopecks),
		unitCostKopecks: toSafeNullableKopecks(item.unitCostKopecks),
	};
}

export const inventoryQuery = {
	/**
	 * Получение списка номенклатуры склада клиники.
	 */
	async getInventoryItems(
		organizationId: string,
		executor?: DbTransaction,
		options?: { limit?: number | undefined; cursor?: string | undefined },
	): Promise<Array<typeof inventoryItems.$inferSelect>> {
		const safeLimit = Math.min(Math.max(1, options?.limit ?? 2000), 5000);
		const parsedCursor = decodeStringIdCursor(options?.cursor);
		const cursorCond = buildAscStringIdKeysetCondition(
			inventoryItems.name,
			inventoryItems.id,
			parsedCursor,
		);
		const run = async (exec: DbTransaction) =>
			exec
				.select()
				.from(inventoryItems)
				.where(
					cursorCond
						? and(eq(inventoryItems.organizationId, organizationId), cursorCond)
						: eq(inventoryItems.organizationId, organizationId),
				)
				.orderBy(asc(inventoryItems.name), asc(inventoryItems.id))
				.limit(safeLimit);
		return executor ? run(executor) : withTenantReadCtx(organizationId, run);
	},

	/**
	 * Получение карточки материала по ID с изоляцией организации.
	 */
	async getInventoryItemById(
		organizationId: string,
		itemId: string,
		executor?: DbTransaction,
	): Promise<typeof inventoryItems.$inferSelect | null> {
		const run = async (exec: DbTransaction) => {
			const [item] = await exec
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.id, itemId),
						eq(inventoryItems.organizationId, organizationId),
					),
				)
				.limit(1);
			return item ?? null;
		};
		return executor ? run(executor) : withTenantReadCtx(organizationId, run);
	},

	/**
	 * Получение партий материалов (FEFO) с детализацией сроков и номенклатуры.
	 */
	async getStockBatches(
		organizationId: string,
		options: StockBatchesQueryOptions = {},
		executor?: DbTransaction,
	) {
		const run = async (exec: DbTransaction) => {
			const conditions = [eq(stockBatches.organizationId, organizationId)];

			if (options.itemIds && options.itemIds.length > 0) {
				conditions.push(inArray(stockBatches.inventoryItemId, options.itemIds));
			} else if (options.itemId) {
				conditions.push(eq(stockBatches.inventoryItemId, options.itemId));
			}
			if (options.status && options.status !== "all") {
				conditions.push(eq(stockBatches.status, options.status));
			}
			if (options.warehouseId) {
				conditions.push(eq(stockBatches.warehouseId, options.warehouseId));
			}
			if (options.cursor) {
				const parts = options.cursor.split("::");
				if (parts.length === 3) {
					const [expPart, isoPart, idPart] = parts;
					const cursorTs = isoPart ? new Date(isoPart) : null;
					if (cursorTs && !Number.isNaN(cursorTs.getTime()) && idPart) {
						const tailCond = buildAscTimestampIdKeysetCondition(
							stockBatches.createdAt,
							stockBatches.id,
							{ ts: cursorTs, id: idPart },
						);
						if (!expPart && tailCond) {
							const nullExpCond = and(isNull(stockBatches.expirationDate), tailCond);
							if (nullExpCond) conditions.push(nullExpCond);
						} else if (expPart && tailCond) {
							const expCond = or(
								gt(stockBatches.expirationDate, expPart),
								isNull(stockBatches.expirationDate),
								and(eq(stockBatches.expirationDate, expPart), tailCond),
							);
							if (expCond) conditions.push(expCond);
						}
					}
				}
			}

			let query = exec
				.select({
					id: stockBatches.id,
					organizationId: stockBatches.organizationId,
					warehouseId: stockBatches.warehouseId,
					inventoryItemId: stockBatches.inventoryItemId,
					itemName: inventoryItems.name,
					itemCategory: inventoryItems.category,
					itemUnit: inventoryItems.unit,
					batchNumber: stockBatches.batchNumber,
					expirationDate: stockBatches.expirationDate,
					manufactureDate: stockBatches.manufactureDate,
					initialQty: stockBatches.initialQty,
					remainingQty: stockBatches.remainingQty,
					purchasePricePerUnit: stockBatches.purchasePricePerUnit,
					status: stockBatches.status,
					barcode: stockBatches.barcode,
					createdAt: stockBatches.createdAt,
					updatedAt: stockBatches.updatedAt,
				})
				.from(stockBatches)
				.innerJoin(
					inventoryItems,
					eq(stockBatches.inventoryItemId, inventoryItems.id),
				)
				.where(and(...conditions))
				.orderBy(
					asc(stockBatches.expirationDate),
					asc(stockBatches.createdAt),
					asc(stockBatches.id),
				)
				.$dynamic();

			const safeLimit = Math.min(Math.max(1, options.limit ?? 1000), 5000);
			query = query.limit(safeLimit);

			const rows = await query;
			const batchIds = rows.map((row) => row.id);
			const unknownExpBatchIds = new Set<string>();
			if (batchIds.length > 0) {
				const unknownRows = await exec
					.select({ batchId: inventoryTransactions.batchId })
					.from(inventoryTransactions)
					.where(
						and(
							eq(inventoryTransactions.organizationId, organizationId),
							inArray(inventoryTransactions.batchId, batchIds),
							sql`(${inventoryTransactions.metadata}->>'expirationUnknown') = 'true'`,
						),
					);
				for (const r of unknownRows) {
					if (r.batchId) unknownExpBatchIds.add(r.batchId);
				}
			}

			return rows.map((row) => {
				const expirationUnknown = unknownExpBatchIds.has(row.id);
				return {
					...row,
					expirationDate: expirationUnknown ? null : row.expirationDate,
					expirationUnknown,
				};
			});
		};
		return executor ? run(executor) : withTenantReadCtx(organizationId, run);
	},

	/**
	 * Получение партий с истекающим сроком годности (Shelf-Life Monitor).
	 */
	async getExpiringBatches(
		organizationId: string,
		daysAhead = 30,
		executor?: DbTransaction,
	) {
		const now = new Date();
		const targetDate = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);

		const run = async (exec: DbTransaction) => {
			const timeZone = await resolveClinicTimeZone(exec, organizationId);
			const targetIso = formatDateIsoInTimeZone(targetDate, timeZone);
			const rows = await exec
				.select({
					id: stockBatches.id,
					inventoryItemId: stockBatches.inventoryItemId,
					itemName: inventoryItems.name,
					batchNumber: stockBatches.batchNumber,
					expirationDate: stockBatches.expirationDate,
					remainingQty: stockBatches.remainingQty,
					itemUnit: inventoryItems.unit,
					purchasePricePerUnit: stockBatches.purchasePricePerUnit,
					status: stockBatches.status,
				})
				.from(stockBatches)
				.innerJoin(
					inventoryItems,
					eq(stockBatches.inventoryItemId, inventoryItems.id),
				)
				.where(
					and(
						eq(stockBatches.organizationId, organizationId),
						eq(stockBatches.status, "active"),
						gt(sql`CAST(${stockBatches.remainingQty} AS numeric)`, 0),
						lte(stockBatches.expirationDate, targetIso),
					),
				)
				.orderBy(asc(stockBatches.expirationDate), asc(stockBatches.id))
				.limit(2000);

			const batchIds = rows.map((row) => row.id);
			const unknownExpBatchIds = new Set<string>();
			if (batchIds.length > 0) {
				const unknownRows = await exec
					.select({ batchId: inventoryTransactions.batchId })
					.from(inventoryTransactions)
					.where(
						and(
							eq(inventoryTransactions.organizationId, organizationId),
							inArray(inventoryTransactions.batchId, batchIds),
							sql`(${inventoryTransactions.metadata}->>'expirationUnknown') = 'true'`,
						),
					);
				for (const r of unknownRows) {
					if (r.batchId) unknownExpBatchIds.add(r.batchId);
				}
			}

			return rows.map((row) => {
				const expirationUnknown = unknownExpBatchIds.has(row.id);
				return {
					...row,
					expirationDate: expirationUnknown ? null : row.expirationDate,
					expirationUnknown,
				};
			});
		};
		return executor ? run(executor) : withTenantReadCtx(organizationId, run);
	},

	/**
	 * Пакетное получение актуальных остатков и количества активных партий по набору ID материалов.
	 * Ликвидирует N+1 запросов при отображении складской номенклатуры и калькуляции нарядов.
	 */
	async getStockBalancesByItemIds(
		organizationId: string,
		itemIds: string[],
		executor?: DbTransaction,
	): Promise<
		Map<
			string,
			{
				totalRemainingQty: number;
				activeBatchesCount: number;
				nearestExpirationDate: string | null;
			}
		>
	> {
		const resultMap = new Map<
			string,
			{
				totalRemainingQty: number;
				activeBatchesCount: number;
				nearestExpirationDate: string | null;
			}
		>();
		if (!itemIds || itemIds.length === 0) return resultMap;

		const uniqueIds = Array.from(
			new Set(
				itemIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0),
			),
		);
		if (uniqueIds.length === 0) return resultMap;

		const run = async (exec: DbTransaction) =>
			exec
				.select({
					inventoryItemId: stockBatches.inventoryItemId,
					totalRemaining: sql<string>`COALESCE(SUM(${stockBatches.remainingQty}::numeric), 0)`,
					batchesCount: sql<number>`COUNT(*)::int`,
					minExpDate: sql<string | null>`MIN(${stockBatches.expirationDate})`,
				})
				.from(stockBatches)
				.where(
					and(
						eq(stockBatches.organizationId, organizationId),
						inArray(stockBatches.inventoryItemId, uniqueIds),
						eq(stockBatches.status, "active"),
					),
				)
				.groupBy(stockBatches.inventoryItemId);

		const rows = executor ? await run(executor) : await withTenantReadCtx(organizationId, run);

		for (const r of rows) {
			resultMap.set(r.inventoryItemId, {
				totalRemainingQty: parseInventoryQty(r.totalRemaining, "totalRemaining"),
				activeBatchesCount: r.batchesCount || 0,
				nearestExpirationDate: r.minExpDate || null,
			});
		}

		return resultMap;
	},

	/**
	 * Оприходование единичной партии (делегирование в FefoStockService).
	 */
	async receiveBatch(
		tx: DbTransaction,
		input: ReceiveBatchInput,
	): Promise<typeof stockBatches.$inferSelect> {
		return fefoStockService.receiveBatch(tx, input);
	},

	/**
	 * Проведение комплексной приходной накладной (ТОРГ-12 / УПД) в транзакции.
	 * Ликвидирует вечный овердрафт: создает партии в stock_batches и синхронизирует баланс.
	 */
	async receiveGoodsReceiptInvoice(
		tx: DbTransaction,
		input: GoodsReceiptInvoiceInput,
	): Promise<GoodsReceiptInvoiceResult> {
		const {
			organizationId,
			invoiceNumber,
			invoiceDate: rawInvoiceDate,
			supplierName,
			supplierInn,
			warehouseId,
			items,
			userId,
			notes,
		} = input;

		if (!items || items.length === 0) {
			throw new Error("Приходная накладная должна содержать хотя бы одну позицию.");
		}

		const now = new Date();
		const clinicTz = resolveValidIanaTimeZone(
			await resolveClinicTimeZone(tx, organizationId),
			DEFAULT_CLINIC_TIMEZONE,
		);
		const normalizedInvoiceDate = normalizeDateToIso(rawInvoiceDate);
		const invoiceDate =
			normalizedInvoiceDate ||
			formatDateIsoInTimeZone(now, clinicTz);
		const createdBatches: Array<typeof stockBatches.$inferSelect> = [];
		let totalQuantity = 0;
		let totalCostKopecks = 0;

		// Пакетная предварительная загрузка существующих номенклатурных позиций (устранение N+1)
		const requestedItemIds = Array.from(
			new Set(
				items
					.map((l) => l.inventoryItemId)
					.filter((id): id is string => typeof id === "string" && id.trim().length > 0),
			),
		);
		const requestedNames = Array.from(
			new Set(
				items
					.map((l) => l.name?.trim().toLowerCase())
					.filter((n): n is string => typeof n === "string" && n.length > 0),
			),
		);

		const preloadedById = new Map<string, typeof inventoryItems.$inferSelect>();
		const preloadedByName = new Map<string, typeof inventoryItems.$inferSelect>();

		if (requestedItemIds.length > 0) {
			const foundById = await tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, organizationId),
						inArray(inventoryItems.id, requestedItemIds),
					),
				)
				.orderBy(asc(inventoryItems.id))
				.for("update");
			for (const it of foundById) {
				preloadedById.set(it.id, it);
				preloadedByName.set(it.name.toLowerCase().trim(), it);
			}
		}

		if (requestedNames.length > 0) {
			const foundByName = await tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, organizationId),
						sql`lower(${inventoryItems.name}) = ANY(${requestedNames})`,
					),
				)
				.orderBy(asc(inventoryItems.id))
				.for("update");
			for (const it of foundByName) {
				preloadedById.set(it.id, it);
				preloadedByName.set(it.name.toLowerCase().trim(), it);
			}
		}

		for (const line of items) {
			if (line.quantity <= 0) {
				continue;
			}

			let itemRecord: typeof inventoryItems.$inferSelect | undefined;

			// 1. Поиск по inventoryItemId из предзагруженного кэша
			if (line.inventoryItemId) {
				itemRecord = preloadedById.get(line.inventoryItemId);
			}

			// 2. Поиск по имени, если ID не передан или не найден
			if (!itemRecord && line.name?.trim()) {
				itemRecord = preloadedByName.get(line.name.trim().toLowerCase());
			}

			const unitPrice =
				line.purchasePricePerUnit ?? line.unitCostRub ?? 0;
			const createdItemUnitCostKopecks = rublesToKopecks(Math.max(0, unitPrice));

			// 3. Автосоздание карточки материала, если позиция новая в накладной
			if (!itemRecord) {
				const itemName = (line.name && line.name.trim()) || "Новый материал";
				const [createdItem] = await tx
					.insert(inventoryItems)
					.values({
						organizationId,
						name: itemName,
						category: line.category || "material",
						unit: line.unit || "шт",
						stockQuantity: "0",
						currentQty: "0",
						unitCostKopecks: BigInt(createdItemUnitCostKopecks),
						pricePerUnitKopecks: BigInt(createdItemUnitCostKopecks),
						criticalThreshold: "0",
						barcode: line.barcode?.trim() || null,
					})
					.returning();

				if (!createdItem) {
					throw new Error(`Не удалось создать карточку для материала «${itemName}».`);
				}
				itemRecord = createdItem;
				preloadedById.set(createdItem.id, createdItem);
				preloadedByName.set(createdItem.name.toLowerCase().trim(), createdItem);
			}

			// 4. Оприходование партии в stock_batches через FefoStockService
			// PG18 schema constraint: stock_batches.batch_number (text NOT NULL) stores "" when omitted;
			// stock_batches.expiration_date (date NOT NULL) stores a TZ-aware sentinel flagged via expirationUnknown (ZERO DDL).
			const normalizedLineExp = normalizeDateToIso(line.expirationDate);
			const expirationUnknown = !normalizedLineExp;
			const batchExp =
				normalizedLineExp ||
				resolveUnknownExpirationPlaceholder(clinicTz, now);
			const batchMfg = normalizeDateToIso(line.manufactureDate);
			const batchNum = (line.batchNumber && line.batchNumber.trim()) || "";

			const lineNote = `Приходная накладная № ${invoiceNumber}${supplierName ? ` (${supplierName})` : ""}${notes ? ` • ${notes}` : ""}`;

			const batch = await fefoStockService.receiveBatch(tx, {
				organizationId,
				inventoryItemId: itemRecord.id,
				warehouseId: warehouseId ?? null,
				batchNumber: batchNum,
				expirationDate: batchExp,
				...(expirationUnknown ? { expirationUnknown: true } : {}),
				manufactureDate: batchMfg,
				quantity: line.quantity,
				purchasePricePerUnit: unitPrice,
				barcode: line.barcode?.trim() || itemRecord.barcode,
				userId: userId ?? null,
				notes: lineNote,
			});

			createdBatches.push(batch);
			totalQuantity += line.quantity;
			const unitPriceKop = rublesToKopecks(unitPrice);
			totalCostKopecks += multiplyKopecksFractional(unitPriceKop, line.quantity);
		}

		return {
			invoiceNumber,
			invoiceDate,
			supplierName: supplierName ?? null,
			totalItems: createdBatches.length,
			totalQuantity: Number(totalQuantity.toFixed(3)),
			totalCostRub: kopecksToRub(totalCostKopecks),
			batches: createdBatches,
		};
	},

	/**
	 * Списание материала по регламенту FEFO.
	 */
	async deductFefo(
		tx: DbTransaction,
		params: {
			organizationId: string;
			inventoryItemId: string;
			requiredQty: number;
			warehouseId?: string | null | undefined;
			visitId?: string | null | undefined;
			userId?: string | null | undefined;
			allowOverdraft?: boolean | undefined;
			notes?: string | null | undefined;
			transactionType?: string | undefined;
		},
	): Promise<FefoDeductionResult> {
		return fefoStockService.deductFefo(tx, params);
	},

	/**
	 * Получение журнала движений по складу.
	 */
	async getInventoryTransactions(
		organizationId: string,
		options: { itemId?: string; limit?: number; cursor?: string } = {},
		executor?: DbTransaction,
	) {
		const run = async (exec: DbTransaction) => {
			const conditions = [
				eq(inventoryTransactions.organizationId, organizationId),
			];
			if (options.itemId) {
				const itemMatch = or(
					eq(inventoryTransactions.itemId, options.itemId),
					eq(inventoryTransactions.inventoryItemId, options.itemId),
				);
				if (itemMatch) {
					conditions.push(itemMatch);
				}
			}
			const cursorCond = buildDescTimestampIdKeysetCondition(
				inventoryTransactions.createdAt,
				inventoryTransactions.id,
				decodeTimestampIdCursor(options.cursor),
			);
			if (cursorCond) {
				conditions.push(cursorCond);
			}

			let query = exec
				.select()
				.from(inventoryTransactions)
				.where(and(...conditions))
				.orderBy(desc(inventoryTransactions.createdAt), desc(inventoryTransactions.id))
				.$dynamic();

			const safeLimit = Math.min(Math.max(1, options.limit ?? 1000), 5000);
			query = query.limit(safeLimit);

			return query;
		};
		return executor ? run(executor) : withTenantReadCtx(organizationId, run);
	},

	/**
	 * Агрегирует активные остатки по типам складов (Главный склад vs У кресел)
	 * одним батчевым SQL-запросом без N+1.
	 */
	async getWarehouseLocationSummariesByItemIds(
		organizationId: string,
		itemIds: readonly string[],
		executor?: DbTransaction,
	): Promise<Map<string, WarehouseLocationSummary>> {
		const resultMap = new Map<string, WarehouseLocationSummary>();
		if (!itemIds || itemIds.length === 0) return resultMap;

		const uniqueIds = Array.from(
			new Set(
				itemIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0),
			),
		);
		if (uniqueIds.length === 0) return resultMap;

		const run = async (exec: DbTransaction) =>
			exec
				.select({
					inventoryItemId: stockBatches.inventoryItemId,
					warehouseId: stockBatches.warehouseId,
					warehouseName: warehouses.name,
					warehouseCode: warehouses.code,
					warehouseIsDefault: warehouses.isDefault,
					totalRemaining: sql<string>`COALESCE(SUM(${stockBatches.remainingQty}::numeric), 0)`,
				})
				.from(stockBatches)
				.leftJoin(
					warehouses,
					and(
						eq(stockBatches.warehouseId, warehouses.id),
						eq(warehouses.organizationId, organizationId),
					),
				)
				.where(
					and(
						eq(stockBatches.organizationId, organizationId),
						inArray(stockBatches.inventoryItemId, uniqueIds),
						eq(stockBatches.status, "active"),
					),
				)
				.groupBy(
					stockBatches.inventoryItemId,
					stockBatches.warehouseId,
					warehouses.name,
					warehouses.code,
					warehouses.isDefault,
				);

		const rows = executor ? await run(executor) : await withTenantReadCtx(organizationId, run);
		return summarizeWarehouseLocationRows(rows);
	},

	/**
	 * Обогащает сериализованный список ТМЦ реальной разбивкой остатков по складам.
	 */
	async attachWarehouseLocationScopes<
		T extends {
			id: string;
			stockQuantity?: string | number | null | undefined;
			currentQty?: string | number | null | undefined;
		},
	>(
		organizationId: string,
		serializedItems: readonly T[],
		executor?: DbTransaction,
	): Promise<Array<T & WarehouseLocationSummary>> {
		if (serializedItems.length === 0) return [];
		const summaries = await this.getWarehouseLocationSummariesByItemIds(
			organizationId,
			serializedItems.map((item) => item.id),
			executor,
		);
		return mergeWarehouseLocationScopes(serializedItems, summaries);
	},
};
