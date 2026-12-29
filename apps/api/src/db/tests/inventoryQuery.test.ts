import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../schema.js";
import {
	inventoryQuery,
	type GoodsReceiptInvoiceInput,
	type GoodsReceiptInvoiceItemInput,
} from "../inventoryQuery.js";
import {
	fefoStockService,
	getDefaultExpirationDate,
	normalizeDateToIso,
	sortBatchesByFefo,
} from "../../services/inventory/fefoStockService.js";
import { deductFromActiveBatches } from "../../services/inventory/fefoModules/fefoBatchDeductor.js";
import type { DbTransaction } from "../../services/inventory/fefoModules/types.js";

describe("Inventory Query & FEFO Goods Receipt Pipeline (Mandate 8s, 8x)", () => {
	test("1. Schema & Isolation: inventory_items and stock_batches enforce organizationId multi-tenant boundaries", () => {
		const itemCols = getTableColumns(schema.inventoryItems);
		assert.ok(itemCols.id, "inventoryItems.id must exist");
		assert.ok(itemCols.organizationId, "inventoryItems.organizationId must exist");
		assert.strictEqual(itemCols.organizationId.notNull, true, "organizationId must be NOT NULL for tenant isolation");
		assert.ok(itemCols.name, "inventoryItems.name must exist");
		assert.ok(itemCols.unitCostKopecks, "inventoryItems.unitCostKopecks must exist");
		assert.ok(itemCols.pricePerUnitKopecks, "inventoryItems.pricePerUnitKopecks must exist");

		const batchCols = getTableColumns(schema.stockBatches);
		assert.ok(batchCols.id, "stockBatches.id must exist");
		assert.ok(batchCols.organizationId, "stockBatches.organizationId must exist");
		assert.strictEqual(batchCols.organizationId.notNull, true, "organizationId must be NOT NULL on batches");
		assert.ok(batchCols.inventoryItemId, "stockBatches.inventoryItemId must exist");
		assert.ok(batchCols.expirationDate, "stockBatches.expirationDate must exist");
		assert.ok(batchCols.remainingQty, "stockBatches.remainingQty must exist");
		assert.ok(batchCols.purchasePricePerUnit, "stockBatches.purchasePricePerUnit must exist");
	});

	test("2. Date Normalization & Default Shelf-Life: correctly parses ISO and Russian dates", () => {
		assert.strictEqual(normalizeDateToIso("2026-12-31"), "2026-12-31");
		assert.strictEqual(normalizeDateToIso("31.12.2026"), "2026-12-31");
		assert.strictEqual(normalizeDateToIso("01.05.2027"), "2027-05-01");
		assert.strictEqual(normalizeDateToIso("invalid-date"), null);
		assert.strictEqual(normalizeDateToIso(null), null);

		const defaultExp = getDefaultExpirationDate();
		assert.match(defaultExp, /^\d{4}-\d{2}-\d{2}$/, "Default expiration date must be ISO YYYY-MM-DD");
		const defaultYear = Number(defaultExp.slice(0, 4));
		const currentYear = new Date().getFullYear();
		assert.ok(defaultYear >= currentYear + 1, "Default shelf life must be at least 1-2 years in the future");
	});

	test("3. Validation Guard: receiveGoodsReceiptInvoice rejects invoices with zero items", async () => {
		const emptyInvoice: GoodsReceiptInvoiceInput = {
			organizationId: "org-test-uuid",
			invoiceNumber: "INV-001",
			items: [],
		};

		// Mock transaction executor to verify pre-flight guard
		const dummyTx = {} as unknown as Parameters<typeof inventoryQuery.receiveGoodsReceiptInvoice>[0];
		await assert.rejects(
			async () => {
				await inventoryQuery.receiveGoodsReceiptInvoice(dummyTx, emptyInvoice);
			},
			{
				name: "Error",
				message: "Приходная накладная должна содержать хотя бы одну позицию.",
			},
			"Must throw descriptive Russian error when receipt invoice has no items",
		);
	});

	test("4. FEFO Calculation Invariants: sortBatchesByFefo and deductFromActiveBatches consume earliest lots first", async () => {
		const baseTime = new Date("2026-01-01T00:00:00.000Z");
		const mkBatch = (
			id: string,
			batchNumber: string,
			remainingQty: string,
			expirationDate: string,
			createdOffsetDays: number,
		): typeof schema.stockBatches.$inferSelect => ({
			id,
			organizationId: "org-test-uuid",
			warehouseId: "wh-main",
			inventoryItemId: "item-composite",
			batchNumber,
			expirationDate,
			manufactureDate: null,
			initialQty: remainingQty,
			remainingQty,
			purchasePricePerUnit: "150.00",
			purchasePricePerUnitKopecks: 15000n,
			status: "active",
			barcode: null,
			createdAt: new Date(baseTime.getTime() + createdOffsetDays * 86_400_000),
			updatedAt: baseTime,
		});

		const sortedWithNulls = sortBatchesByFefo([
			{ id: "batch-3", expirationDate: "2027-06-01", createdAt: new Date(baseTime.getTime() + 86_400_000) },
			{ id: "batch-no-exp", expirationDate: null, createdAt: baseTime },
			{ id: "batch-2", expirationDate: "2026-12-01", createdAt: new Date(baseTime.getTime() + 2 * 86_400_000) },
			{ id: "batch-1b", expirationDate: "2026-06-01", createdAt: new Date(baseTime.getTime() + 5 * 86_400_000) },
			{ id: "batch-1a", expirationDate: "2026-06-01", createdAt: new Date(baseTime.getTime() + 86_400_000) },
		]);
		assert.deepStrictEqual(
			sortedWithNulls.map((b) => b.id),
			["batch-1a", "batch-1b", "batch-2", "batch-3", "batch-no-exp"],
			"FEFO must sort earliest expiration first, tie-break by createdAt, and place null expiration last",
		);

		const sorted = sortBatchesByFefo([
			mkBatch("batch-3", "LOT-2027", "20", "2027-06-01", 1),
			mkBatch("batch-2", "LOT-2026-12", "10", "2026-12-01", 2),
			mkBatch("batch-1b", "LOT-2026-06-B", "2", "2026-06-01", 5),
			mkBatch("batch-1a", "LOT-2026-06-A", "5", "2026-06-01", 1),
		]);
		const [firstBatch, , thirdBatch, fourthBatch] = sorted;
		assert.ok(firstBatch && thirdBatch && fourthBatch, "Sorted FEFO batches must be present");

		const updates: Array<{ remainingQty?: unknown; status?: unknown }> = [];
		const txExecutor = {
			update: () => ({
				set: (values: { remainingQty?: unknown; status?: unknown }) => {
					updates.push(values);
					return {
						where: async () => [],
					};
				},
			}),
		} as unknown as DbTransaction;

		const deductionResult = await deductFromActiveBatches(txExecutor, {
			organizationId: "org-test-uuid",
			itemId: "item-composite",
			activeBatches: [firstBatch, thirdBatch, fourthBatch],
			requiredQty: 8,
			transactionType: "treatment_consumable",
			defaultUnitCostKopecks: 15000,
			now: baseTime,
		});

		assert.strictEqual(deductionResult.needed, 0, "All 8 units must be allocated");
		assert.strictEqual(deductionResult.batchesUsed.length, 2, "Must span across first 2 batches");
		assert.deepStrictEqual(
			deductionResult.batchesUsed.map((u) => ({ batchId: u.batchId, quantityDeducted: u.quantityDeducted })),
			[
				{ batchId: "batch-1a", quantityDeducted: 5 },
				{ batchId: "batch-2", quantityDeducted: 3 },
			],
		);
		assert.strictEqual(deductionResult.batchTransactions.length, 2);
		assert.strictEqual(deductionResult.batchTransactions[0]?.unitCostKopecks, 15000n);
		assert.deepStrictEqual(
			updates.map((u) => ({ remainingQty: u.remainingQty, status: u.status })),
			[
				{ remainingQty: "0", status: "depleted" },
				{ remainingQty: "7", status: "active" },
			],
		);
	});

	test("5. FEFO batch cost strict parsing preserves honest zero, parses comma rubles, and rejects invalid/ambiguous costs", async () => {
		const baseTime = new Date("2026-01-01T00:00:00.000Z");
		const mkBatch = (
			purchasePricePerUnit: string | null,
			purchasePricePerUnitKopecks: bigint,
			id = "batch-cost",
		): typeof schema.stockBatches.$inferSelect => ({
			id,
			organizationId: "org-test-uuid",
			warehouseId: "wh-main",
			inventoryItemId: "item-cost",
			batchNumber: "LOT-COST",
			expirationDate: "2028-06-01",
			manufactureDate: null,
			initialQty: "5",
			remainingQty: "5",
			purchasePricePerUnit,
			purchasePricePerUnitKopecks,
			status: "active",
			barcode: null,
			createdAt: baseTime,
			updatedAt: baseTime,
		});

		const noopPool = new pg.Pool({
			connectionString: "postgres://stub:stub@127.0.0.1:1/stub",
		});
		Object.defineProperty(noopPool, "query", {
			value: async () => ({
				rows: [],
				rowCount: 0,
				command: "UPDATE",
				oid: 0,
				fields: [],
			}),
			configurable: true,
			writable: true,
		});
		const noopTx: DbTransaction = drizzle(noopPool, { schema });
		try {
			// Honest 0.00 free sample MUST stay 0n and NOT be overwritten by defaultUnitCostKopecks
			const freeSample = await deductFromActiveBatches(noopTx, {
				organizationId: "org-test-uuid",
				itemId: "item-cost",
				activeBatches: [mkBatch("0.00", 0n)],
				requiredQty: 1,
				transactionType: "treatment_consumable",
				defaultUnitCostKopecks: 15000n,
				now: baseTime,
			});
			assert.strictEqual(freeSample.batchTransactions[0]?.unitCostKopecks, 0n);

			// Unset batch ruble price falls back to integer kopecks string default or 0n when null
			const fromStringDefault = await deductFromActiveBatches(noopTx, {
				organizationId: "org-test-uuid",
				itemId: "item-cost",
				activeBatches: [mkBatch(null, 0n)],
				requiredQty: 1,
				transactionType: "treatment_consumable",
				defaultUnitCostKopecks: "25000",
				now: baseTime,
			});
			assert.strictEqual(fromStringDefault.batchTransactions[0]?.unitCostKopecks, 25000n);

			const fromNullDefault = await deductFromActiveBatches(noopTx, {
				organizationId: "org-test-uuid",
				itemId: "item-cost",
				activeBatches: [mkBatch(null, 0n)],
				requiredQty: 1,
				transactionType: "treatment_consumable",
				defaultUnitCostKopecks: null,
				now: baseTime,
			});
			assert.strictEqual(fromNullDefault.batchTransactions[0]?.unitCostKopecks, 0n);

			// Legacy batch with 0n kopecks and comma-formatted rubles parses via SSOT parseStrictRublesToKopecks
			const commaRubles = await deductFromActiveBatches(noopTx, {
				organizationId: "org-test-uuid",
				itemId: "item-cost",
				activeBatches: [mkBatch("1234,50", 0n)],
				requiredQty: 1,
				transactionType: "treatment_consumable",
				defaultUnitCostKopecks: 999n,
				now: baseTime,
			});
			assert.strictEqual(commaRubles.batchTransactions[0]?.unitCostKopecks, 123450n);

			// Negative, non-numeric, float, and ambiguous ruble strings in *Kopecks MUST throw RangeError (fail-fast even if batch has price)
			for (const badDefault of ["1234,50", "abc", "-10", -10, Number.NaN, 12.5]) {
				await assert.rejects(
					async () => {
						await deductFromActiveBatches(noopTx, {
							organizationId: "org-test-uuid",
							itemId: "item-cost",
							activeBatches: [mkBatch("100.00", 10000n)],
							requiredQty: 1,
							transactionType: "treatment_consumable",
							defaultUnitCostKopecks: badDefault,
							now: baseTime,
						});
					},
					RangeError,
					`defaultUnitCostKopecks=${String(badDefault)} must throw RangeError`,
				);
			}

			// Invalid batch ruble price or negative batch kopecks MUST throw RangeError
			for (const [badRub, badKop] of [
				["abc", 0n],
				["-10", 0n],
				["100.00", -10n],
			] as const) {
				await assert.rejects(
					async () => {
						await deductFromActiveBatches(noopTx, {
							organizationId: "org-test-uuid",
							itemId: "item-cost",
							activeBatches: [mkBatch(badRub, badKop)],
							requiredQty: 1,
							transactionType: "treatment_consumable",
							now: baseTime,
						});
					},
					RangeError,
					`batch(${badRub}, ${badKop}) must throw RangeError`,
				);
			}
		} finally {
			await noopPool.end();
		}
	});
});
