import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { resolveCostKopecks } from "@dental/shared";
import {
	inventoryItems,
	inventoryTransactions,
	organizations,
	stockBatches,
} from "../../db/schema.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { fefoStockService, sortBatchesByFefo } from "./fefoStockService.js";
import { wsBroker } from "../websocketBroker.js";
import {
	addCalendarMonthsYmd,
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
} from "@dental/shared/time/clinicTime";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";

const NS = "fefo-service-honest";
const ORG_ID = fixtureUuid(NS, 1);
const ITEM_ID = fixtureUuid(NS, 2);
// Compute relative dates in clinicTimeZone (Europe/Moscow) so fixtures never expire on New Year's Day
const TEST_NOW = new Date("2027-01-15T09:00:00.000Z");
const TODAY_YMD = getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE, TEST_NOW);
const EARLY_EXPIRATION = addCalendarMonthsYmd(TODAY_YMD, 1);
const LATE_EXPIRATION = addCalendarMonthsYmd(TODAY_YMD, 18);
const EXPIRED_YESTERDAY = "2027-01-14";

describe("FEFO Stock Service, Cost Resolution & Post-Commit WS Invariants", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "FEFO Honest Test Clinic" })
				.onConflictDoNothing();
			await tx.insert(inventoryItems).values({
				id: ITEM_ID,
				organizationId: ORG_ID,
				name: "Артикаин 1:100 000",
				category: "Анестезия",
				unit: "карп.",
				stockQuantity: "10",
				currentQty: "10",
				criticalThreshold: "2",
				unitCostKopecks: 0n,
				pricePerUnitKopecks: 0n,
			});
			await tx.insert(stockBatches).values([
				{
					id: fixtureUuid(NS, 9),
					organizationId: ORG_ID,
					inventoryItemId: ITEM_ID,
					batchNumber: "LOT-EXPIRED-SKIP",
					expirationDate: EXPIRED_YESTERDAY,
					initialQty: "5",
					remainingQty: "5",
					purchasePricePerUnit: "400.00",
					purchasePricePerUnitKopecks: 40000n,
					status: "active",
				},
				{
					id: fixtureUuid(NS, 10),
					organizationId: ORG_ID,
					inventoryItemId: ITEM_ID,
					batchNumber: "LOT-EARLY-VALID",
					expirationDate: EARLY_EXPIRATION,
					initialQty: "3",
					remainingQty: "3",
					purchasePricePerUnit: "420.00",
					purchasePricePerUnitKopecks: 0n,
					status: "active",
				},
				{
					id: fixtureUuid(NS, 11),
					organizationId: ORG_ID,
					inventoryItemId: ITEM_ID,
					batchNumber: "LOT-LATE-VALID",
					expirationDate: LATE_EXPIRATION,
					initialQty: "7",
					remainingQty: "7",
					purchasePricePerUnit: "450.00",
					purchasePricePerUnitKopecks: 45000n,
					status: "active",
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("sorts batches by FEFO (earliest expirationDate first)", () => {
		const batches = [
			{ id: "b3", batchNumber: "LOT-2028", expirationDate: "2028-05-01", remainingQty: "10" },
			{ id: "b1", batchNumber: "LOT-2026", expirationDate: "2026-06-15", remainingQty: "5" },
			{ id: "b2", batchNumber: "LOT-2027", expirationDate: "2027-01-10", remainingQty: "8" },
		];

		const sorted = sortBatchesByFefo(batches);
		assert.deepEqual(
			sorted.map((b) => b.id),
			["b1", "b2", "b3"],
		);
	});

	it("resolveCostKopecks bypasses 0n NOT NULL DB defaults and resolves fallback rubles", () => {
		assert.equal(resolveCostKopecks(0n, "420.50"), 42050n);
		assert.equal(resolveCostKopecks(0n, "0", 15000n), 15000n);
		assert.equal(resolveCostKopecks(31000n, "420.50"), 31000n);
		assert.equal(resolveCostKopecks(0n, null, 0n, "99.90"), 9990n);
		assert.equal(resolveCostKopecks(0n, null, 0n, null), 0n);
	});

	it("deductFefo allocates across batches in FEFO order, resolves 0n fallback cost, and fires WS post-commit", async () => {
		const broadcasts: Array<{ orgId: string; type: string }> = [];
		const originalBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = ((orgId: string, msg: { type: string }) => {
			broadcasts.push({ orgId, type: msg.type });
			return 0;
		}) as typeof wsBroker.broadcastToOrganization;

		try {
			// 1. Rolled-back transaction must NEVER broadcast WS deficit alert
			await assert.rejects(
				withTenantWriteCtx(ORG_ID, async (tx) => {
					await fefoStockService.deductFefo(tx, {
						organizationId: ORG_ID,
						inventoryItemId: ITEM_ID,
						requiredQty: 15,
						transactionType: "treatment_consumable",
						allowOverdraft: true,
						now: TEST_NOW,
						notes: "Rollback WS guard check",
					});
					assert.equal(broadcasts.length, 0, "WS broadcast must NOT fire before COMMIT");
					throw new Error("FORCE_ROLLBACK");
				}),
				/FORCE_ROLLBACK/,
			);
			assert.equal(broadcasts.length, 0, "Rolled back transaction must never emit WS alert");

			// 2. Committed overdraft deducts early batch then late batch, records 42000 cost, and emits WS post-commit
			const res = await withTenantWriteCtx(ORG_ID, async (tx) =>
				fefoStockService.deductFefo(tx, {
					organizationId: ORG_ID,
					inventoryItemId: ITEM_ID,
					requiredQty: 12,
					transactionType: "treatment_consumable",
					allowOverdraft: true,
					now: TEST_NOW,
					notes: "Committed FEFO overdraft test",
				}),
			);

			assert.equal(res.isOverdraft, true);
			assert.equal(res.deficitQty, 2);
			assert.equal(res.batchesUsed.length, 2);
			assert.equal(
				res.batchesUsed.some((b) => b.batchNumber === "LOT-EXPIRED-SKIP"),
				false,
				"Expired batch must never be selected for FEFO deduction",
			);
			assert.equal(res.batchesUsed[0]?.batchNumber, "LOT-EARLY-VALID");
			assert.equal(res.batchesUsed[0]?.quantityDeducted, 3);
			assert.equal(res.batchesUsed[1]?.batchNumber, "LOT-LATE-VALID");
			assert.equal(res.batchesUsed[1]?.quantityDeducted, 7);
			assert.ok(Array.isArray(res.transactionIds) && res.transactionIds.length >= 3);
			assert.equal(broadcasts.length, 1, "WS alert must fire once after COMMIT");
			assert.equal(broadcasts[0]?.type, "INVENTORY_DEFICIT_ALERT");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const txs = await tx
					.select()
					.from(inventoryTransactions)
					.where(
						and(
							eq(inventoryTransactions.organizationId, ORG_ID),
							eq(inventoryTransactions.inventoryItemId, ITEM_ID),
						),
					);
				const batchTx = txs.find((t) => t.batchId === fixtureUuid(NS, 10));
				assert.ok(batchTx, "Batch transaction must exist");
				assert.equal(batchTx.unitCostKopecks, 42000n, "0n batch kopecks must fall back to 420.00 rub = 42000");
			});
		} finally {
			wsBroker.broadcastToOrganization = originalBroadcast;
		}
	});
});
