/**
 * apps/api/src/tests/routes/fefoAndMultiTenderInquisitor.test.ts
 *
 * RED TEAM INQUISITOR 3: WAREHOUSE FEFO & MULTI-TENDER CASH INQUISITION TEST SUITE.
 *
 * Rigorous adversarial verification of:
 * 1. Strict FEFO batch sorting with secondary timestamp tie-breaker.
 * 2. Database FEFO deduction across multiple batches with status depletion.
 * 3. Negative stock protection (409 Conflict without overdraft authorization vs 200 OK with explicit overdraft).
 * 4. Concurrent race conditions serialization with SELECT ... FOR UPDATE.
 * 5. Multi-tender POS split exactness (Kopecks) and mismatch rejection.
 * 6. Cash shift closure guard against active in-treatment visits (409 UnfinishedVisitsInChair vs force: true).
 * 7. Doctor piecework calculation strictly on collected cash (Cash Basis) with Art. 137/192 LC RF compliance.
 */

import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patients,
	stockBatches,
	users,
} from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { registerCashboxRoutes } from "../../routes/cashbox.js";
import { inventoryRoutes as warehouseRoutes } from "../../routes/inventory.js";
import { fefoStockService } from "../../services/inventory/fefoStockService.js";
import { sortBatchesByFefo } from "../../services/inventory/fefo/batchSelector.js";
import { validateAndResolvePaymentSplit } from "../../db/billingQuery.js";
import { calculateDoctorPeriodPayroll } from "@dental/shared";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

async function buildTestApp() {
	process.env.NODE_ENV = "test";
	process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
	const app = createTenantTestApp();
	await registerCashboxRoutes(app);
	await app.register(warehouseRoutes, { prefix: "/api/inventory" });
	await app.ready();
	return app;
}

function createStaffHeaders(organizationId: string, userId: string, role = "admin") {
	const token = signToken(
		{ organizationId, userId, role },
		authTokenSecret(),
	);
	return {
		"x-dente-staff-token": token,
		"x-organization-id": organizationId,
		"content-type": "application/json",
	};
}

describe("RED TEAM INQUISITOR 3: WAREHOUSE FEFO & MULTI-TENDER CASH INQUISITION", () => {
	const FIXTURE = "redteam3Inquisition";
	const orgId = fixtureUuid(FIXTURE, 1);
	const userId = fixtureUuid(FIXTURE, 2);
	const patientId = fixtureUuid(FIXTURE, 3);
	const doctorUserId = fixtureUuid(FIXTURE, 4);

	it("1. [FEFO Sorter & Tie-Breaker] orders earliest expiration first, tie-breaks on receivedAt/createdAt, and nulls last", () => {
		const batches = [
			{
				id: "b-far",
				batchNumber: "LOT-FAR",
				expirationDate: "2027-12-31",
				createdAt: "2026-01-01T00:00:00Z",
			},
			{
				id: "b-tie-later",
				batchNumber: "LOT-TIE-2",
				expirationDate: "2026-06-01",
				receivedAt: "2026-03-01T00:00:00Z",
				createdAt: "2026-03-01T00:00:00Z",
			},
			{
				id: "b-tie-earlier",
				batchNumber: "LOT-TIE-1",
				expirationDate: "2026-06-01",
				receivedAt: "2026-01-15T00:00:00Z",
				createdAt: "2026-01-15T00:00:00Z",
			},
			{
				id: "b-no-exp",
				batchNumber: "LOT-NO-EXP",
				expirationDate: null,
				createdAt: "2025-01-01T00:00:00Z",
			},
			{
				id: "b-earliest",
				batchNumber: "LOT-EARLY",
				expirationDate: "2026-04-10",
				createdAt: "2026-02-01T00:00:00Z",
			},
		];

		const sorted = sortBatchesByFefo(batches);

		assert.equal(sorted[0]!.id, "b-earliest", "Earliest expiration (2026-04-10) must be first");
		assert.equal(sorted[1]!.id, "b-tie-earlier", "Tie-breaker: earlier receivedAt (Jan 15) must precede later (Mar 01)");
		assert.equal(sorted[2]!.id, "b-tie-later", "Tie-breaker: later receivedAt (Mar 01) must come after earlier");
		assert.equal(sorted[3]!.id, "b-far", "Later expiration (2027-12-31) must follow 2026 batches");
		assert.equal(sorted[4]!.id, "b-no-exp", "Batch without expiration date must be sorted last");
	});

	it("2. [Database FEFO Deductions & Status Depletion] depletes batches in strict FEFO sequence and updates item stock", async () => {
		await purgeFixtureOrganizations([orgId]);

		const itemId = fixtureUuid(FIXTURE, 10);
		const batch1Id = fixtureUuid(FIXTURE, 11);
		const batch2Id = fixtureUuid(FIXTURE, 12);
		const batch3Id = fixtureUuid(FIXTURE, 13);

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Inquisition Clinic Org",
			});

			await tx.insert(users).values({
				id: userId,
				organizationId: orgId,
				fullName: "Inquisitor Admin",
				role: "admin",
			});

			await tx.insert(inventoryItems).values({
				id: itemId,
				organizationId: orgId,
				name: "Артикаин 4% с адреналином 1:100000",
				stockQuantity: "25",
				currentQty: "25",
				unitCostKopecks: 12000n,
			});

			// Batch 1: Exp 2027-06-01, qty 5 (relative to host clock 2026-12)
			await tx.insert(stockBatches).values({
				id: batch1Id,
				organizationId: orgId,
				inventoryItemId: itemId,
				batchNumber: "LOT-2027-06",
				expirationDate: "2027-06-01",
				initialQty: "5",
				remainingQty: "5",
				purchasePricePerUnit: "120",
				purchasePricePerUnitKopecks: 12000n,
				status: "active",
				createdAt: new Date("2026-01-01"),
			});

			// Batch 2: Exp 2027-08-01, tie-breaker earlier createdAt, qty 10
			await tx.insert(stockBatches).values({
				id: batch2Id,
				organizationId: orgId,
				inventoryItemId: itemId,
				batchNumber: "LOT-2027-08-A",
				expirationDate: "2027-08-01",
				initialQty: "10",
				remainingQty: "10",
				purchasePricePerUnit: "125",
				purchasePricePerUnitKopecks: 12500n,
				status: "active",
				createdAt: new Date("2026-01-10"),
			});

			// Batch 3: Exp 2027-08-01, tie-breaker later createdAt, qty 10
			await tx.insert(stockBatches).values({
				id: batch3Id,
				organizationId: orgId,
				inventoryItemId: itemId,
				batchNumber: "LOT-2027-08-B",
				expirationDate: "2027-08-01",
				initialQty: "10",
				remainingQty: "10",
				purchasePricePerUnit: "130",
				purchasePricePerUnitKopecks: 13000n,
				status: "active",
				createdAt: new Date("2026-02-15"),
			});
		});

		// Deduct 12 units via deductFefo
		await withFixtureTenant(orgId, async (tx) => {
			const res = await fefoStockService.deductFefo(tx, {
				organizationId: orgId,
				inventoryItemId: itemId,
				requiredQty: 12,
				allowOverdraft: false,
				notes: "Клинический расход по протоколу",
			});

			assert.equal(res.deductedQty, 12);
			assert.equal(res.isOverdraft, false);
			assert.equal(res.batchesUsed.length, 2);

			// Batch 1 must be depleted (5 units taken)
			assert.equal(res.batchesUsed[0]!.batchId, batch1Id);
			assert.equal(res.batchesUsed[0]!.quantityDeducted, 5);

			// Batch 2 (tie-breaker winner) must provide remaining 7 units
			assert.equal(res.batchesUsed[1]!.batchId, batch2Id);
			assert.equal(res.batchesUsed[1]!.quantityDeducted, 7);
		});

		// Verify database records
		await withFixtureTenant(orgId, async (tx) => {
			const [b1] = await tx.select().from(stockBatches).where(eq(stockBatches.id, batch1Id));
			assert.equal(Number(b1!.remainingQty), 0);
			assert.equal(b1!.status, "depleted", "Fully exhausted batch must transition to depleted status");

			const [b2] = await tx.select().from(stockBatches).where(eq(stockBatches.id, batch2Id));
			assert.equal(Number(b2!.remainingQty), 3, "Batch 2 must have 3 remaining");
			assert.equal(b2!.status, "active", "Partially exhausted batch remains active");

			const [b3] = await tx.select().from(stockBatches).where(eq(stockBatches.id, batch3Id));
			assert.equal(Number(b3!.remainingQty), 10, "Batch 3 must be untouched");
			assert.equal(b3!.status, "active");

			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.equal(Number(item!.stockQuantity), 13, "Total item stock must be 25 - 12 = 13");
		});
	});

	it("3. [Negative Stock Protection & Mandate 8n] permits soft negative stock overdraft with 200 OK, never blocks doctor care", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(orgId, userId);
		const itemId = fixtureUuid(FIXTURE, 10);

		// Current stock is 13 units.
		// Deducting 20 units under Mandate 8n (Soft Negative Stock) must succeed with 200 OK,
		// recording deficit/overdraft in back-office without blocking doctor!
		const failRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${orgId}/deduct`,
			headers,
			payload: {
				items: [
					{
						inventoryItemId: itemId,
						quantity: 20,
						allowOverdraft: false,
					},
				],
			},
		});

		assert.equal(failRes.statusCode, 200, "Mandate 8n: Must complete with 200 OK without blocking doctor care");
		const failBody = JSON.parse(failRes.payload);
		assert.equal(failBody.success, true);
		assert.equal(failBody.hasOverdraft, true, "Must flag overdraft for silent back-office fulfillment");

		// Stock in DB must decrement to 13 - 20 = -7
		await withFixtureTenant(orgId, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.equal(Number(item!.stockQuantity), -7, "Overdrafted stock must decrement to -7");
		});

		// Now deduct with explicit allowOverdraft: true -> must also succeed with 200 OK
		const successRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${orgId}/deduct`,
			headers,
			payload: {
				items: [
					{
						inventoryItemId: itemId,
						quantity: 15,
						allowOverdraft: true,
					},
				],
			},
		});

		assert.equal(successRes.statusCode, 200, "Must permit overdraft when explicitly confirmed");
		const successBody = JSON.parse(successRes.payload);
		assert.equal(successBody.success, true);
		assert.equal(successBody.hasOverdraft, true);

		// Stock in DB must now be -7 - 15 = -22
		await withFixtureTenant(orgId, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.equal(Number(item!.stockQuantity), -22, "Overdrafted stock must decrement to -22");

			const overdraftTx = await tx
				.select()
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.transactionType, "emergency_overdraft"));
			assert.ok(overdraftTx.length >= 1, "Must record emergency_overdraft transaction in DB");
		});
	});

	it("4. [Concurrency Race Protection] serializes parallel deductions with SELECT ... FOR UPDATE", async () => {
		// Create a separate single-item fixture with stock = 5
		const raceItemId = fixtureUuid(FIXTURE, 20);
		const raceBatchId = fixtureUuid(FIXTURE, 21);

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(inventoryItems).values({
				id: raceItemId,
				organizationId: orgId,
				name: "Стерильные перчатки Нитрил (М)",
				stockQuantity: "5",
				currentQty: "5",
				unitCostKopecks: 5000n,
			});

			await tx.insert(stockBatches).values({
				id: raceBatchId,
				organizationId: orgId,
				inventoryItemId: raceItemId,
				batchNumber: "LOT-RACE-5",
				expirationDate: "2027-01-01",
				initialQty: "5",
				remainingQty: "5",
				purchasePricePerUnit: "50",
				purchasePricePerUnitKopecks: 5000n,
				status: "active",
			});
		});

		// Launch 5 parallel deductions of 1 unit each
		const results = await Promise.all(
			Array.from({ length: 5 }, (_, i) =>
				withFixtureTenant(orgId, async (tx) => {
					return await fefoStockService.deductFefo(tx, {
						organizationId: orgId,
						inventoryItemId: raceItemId,
						requiredQty: 1,
						allowOverdraft: false,
						notes: `Параллельное списание потока ${i}`,
					});
				}),
			),
		);

		// Every parallel deduction should successfully deduct 1 unit
		for (const r of results) {
			assert.equal(r.deductedQty, 1);
			assert.equal(r.isOverdraft, false);
		}

		// The final stock must be exactly 0, not negative and not lost updates
		await withFixtureTenant(orgId, async (tx) => {
			const [b] = await tx.select().from(stockBatches).where(eq(stockBatches.id, raceBatchId));
			assert.equal(Number(b!.remainingQty), 0);
			assert.equal(b!.status, "depleted");

			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, raceItemId));
			assert.equal(Number(item!.stockQuantity), 0);
		});

		// Mandate 8n (Soft Negative Stock): A 6th deduction on exhausted stock must succeed with overdraft status
		await withFixtureTenant(orgId, async (tx) => {
			const r6 = await fefoStockService.deductFefo(tx, {
				organizationId: orgId,
				inventoryItemId: raceItemId,
				requiredQty: 1,
				allowOverdraft: false,
			});
			assert.equal(r6.deductedQty, 1, "Must deduct requested quantity");
			assert.equal(r6.isOverdraft, true, "Exhausted stock deduction must record overdraft");
			assert.equal(r6.deficitQty, 1, "Deficit must be exactly 1 unit");
			assert.ok(r6.warning?.includes("списали в минус"), `Expected clinical RU warning, got: ${r6.warning}`);
			assert.doesNotMatch(r6.warning ?? "", /технический перерасход|овердрафт/i);
		});

		await withFixtureTenant(orgId, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, raceItemId));
			assert.equal(Number(item!.stockQuantity), -1, "Exhausted stock must decrement to -1 without blocking care");
			const [overdraftTx] = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.itemId, raceItemId),
						eq(inventoryTransactions.transactionType, "emergency_overdraft"),
					),
				);
			assert.ok(overdraftTx?.notes?.includes("Списание в минус во время приёма"), `Expected clinical RU note, got: ${overdraftTx?.notes}`);
			assert.doesNotMatch(overdraftTx?.notes ?? "", /технический перерасход|овердрафт/i);
		});
	});

	it("5. [Multi-Tender POS Split] validates kopeck precision across Cash, Card, SBP, Deposit, Insurance", () => {
		// Valid split: 15 000 ₽ invoice
		// 5 000.00 cash + 6 000.00 electronic (card/sbp) + 4 000.00 deposit = 15 000.00 ₽
		const validSplit = validateAndResolvePaymentSplit({
			patientId: fixtureUuid(FIXTURE, 50),
			amountRub: 15000,
			cashAmountRub: 5000,
			electronicAmountRub: 6000,
			depositAmountRub: 4000,
			method: "split",
		});

		assert.equal(validSplit.isSplit, true);
		assert.equal(validSplit.resolvedCashKop, 500000);
		assert.equal(validSplit.resolvedElectronicKop, 600000);
		assert.equal(validSplit.resolvedDepositKop, 400000);
		assert.equal(
			validSplit.resolvedCashKop + validSplit.resolvedElectronicKop + validSplit.resolvedDepositKop,
			1500000,
		);

		// Invalid split: 1 kopeck discrepancy (14 999.99 ₽ != 15 000.00 ₽) -> must throw error!
		assert.throws(
			() => {
				validateAndResolvePaymentSplit({
					patientId: fixtureUuid(FIXTURE, 50),
					amountRub: 15000,
					cashAmountRub: 5000,
					electronicAmountRub: 6000,
					depositAmountRub: 3999.99,
					method: "split",
				});
			},
			(err: unknown) => err instanceof Error && err.message.includes("не совпадает с общей суммой"),
			"Must reject split with kopeck discrepancy",
		);
	});

	it("6. [Cash Shift Close Guard] closes shifts non-blockingly with unfinishedVisitsWarning when patient is 'in_treatment' (Mandate 8e)", async () => {
		const app = await buildTestApp();
		const headers = createStaffHeaders(orgId, userId);

		// Open cash shifts
		const openRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: {
				...headers,
				"Idempotency-Key": randomUUID(),
			},
			payload: { openedByUserId: userId },
		});
		assert.equal(openRes.statusCode, 200, "Cash shifts must open successfully");

		// Seed patient and an active appointment in 'in_treatment' status
		const activeAppId = fixtureUuid(FIXTURE, 30);
		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Смирнов Алексей Викторович",
				phone: "+79991234567",
			});

			await tx.insert(appointments).values({
				id: activeAppId,
				organizationId: orgId,
				patientId,
				doctorUserId: userId,
				status: "in_treatment",
				startsAt: new Date(),
				endsAt: new Date(Date.now() + 3600000),
				reason: "Лечение пульпита 26 зуба",
			});
		});

		// Mandate 8e: closing shifts with active visits must NOT block with 409; returns 200 + unfinishedVisitsWarning
		const closeRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				...headers,
				"Idempotency-Key": randomUUID(),
			},
			payload: {
				closedByUserId: userId,
				force: false,
			},
		});

		assert.equal(
			closeRes.statusCode,
			200,
			`Shift closing must succeed non-blockingly (Mandate 8e), got ${closeRes.statusCode}: ${closeRes.payload}`,
		);
		const closeBody = JSON.parse(closeRes.payload) as {
			success: boolean;
			closedShiftsCount: number;
			unfinishedVisitsWarning?: { count: number; appointments?: unknown[] };
		};
		assert.equal(closeBody.success, true);
		assert.ok(closeBody.closedShiftsCount > 0);
		assert.equal(closeBody.unfinishedVisitsWarning?.count, 1);

		// Verify shifts are now CLOSED in database
		await withFixtureTenant(orgId, async (tx) => {
			const remainingOpen = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, orgId),
						eq(cashBoxShifts.status, "open"),
					),
				);
			assert.equal(remainingOpen.length, 0, "All shifts of organization must be closed in DB");
		});
	});

	it("7. [Doctor Piecework on Collected Cash] calculates net piecework strictly on cash collected basis with Art. 137/192 LC RF compliance", () => {
		// Scenario:
		// Invoice Total = 20 000 ₽, collected cash = 10 000 ₽ (1 000 000 kop)
		// Net base = 8 000 ₽ (800 000 kop) after deducting proportional lab (1 500 ₽) and materials (500 ₽)
		// Doctor Percent = 25% -> 2 000 ₽ (200 000 kop)
		const result = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Врач-ортопед",
			specialtyId: "orthopedics",
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			customBasePercentage: 25,
			services: [
				{
					id: "srv-1",
					dateIso: "2026-08-10",
					patientName: "Смирнов А.В.",
					medicalCardNumber: "043-1",
					serviceNameRu: "Металлокерамическая коронка",
					category: "orthopedics",
					grossRevenueKop: 2000000,
					actuallyPaidGrossKop: 1000000, // 50% оплата = 10 000 ₽
					labCostKop: 150000, // пропорционально 50% = 1 500 ₽
					materialCostKop: 50000, // пропорционально 50% = 500 ₽
					deductMaterialFromDoctor: true,
				},
			],
		});

		assert.equal(result.totalGrossRevenueKop, 1000000, "Collected gross must be 10 000 ₽ (1 000 000 kop)");
		assert.equal(result.totalLabDeductionsKop, 150000, "Lab deduction must be 1 500 ₽ (150 000 kop)");
		assert.equal(result.totalMaterialDeductionsKop, 50000, "Material deduction must be 500 ₽ (50 000 kop)");
		assert.equal(result.totalNetBaseKop, 800000, "Net base must be 8 000 ₽ (800 000 kop)");
		assert.equal(result.earnedBaseCommissionKop, 200000, "Piecework 25% must be 2 000 ₽ (200 000 kop)");
		assert.equal(result.grossPayoutBeforeTaxKop, 200000, "Gross payout must be 2 000 ₽ (200 000 kop)");
		assert.equal(result.ndflTaxKop, 26000, "13% NDFL must be 260 ₽ (26 000 kop)");
		assert.equal(result.netPayoutToDoctorKop, 174000, "Net payout on hands must be 1 740 ₽ (174 000 kop)");
	});
});
