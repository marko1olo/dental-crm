/**
 * apps/api/src/tests/routes/fefoAndMultiTenderInquisitor.test.ts
 *
 * RED TEAM INQUISITOR 3: WAREHOUSE FEFO & MULTI-TENDER CASH INQUISITION TEST SUITE.
 *
 * Rigorous adversarial verification of:
 * 1. Strict FEFO batch sorting with secondary timestamp tie-breaker.
 * 2. Database FEFO deduction across multiple batches with status depletion.
 * 3. Negative stock protection (Mandate 8n soft negative stock with 200 OK).
 * 4. Concurrent race conditions serialization with SELECT ... FOR UPDATE.
 * 5. Multi-tender POS split exactness (Kopecks) and mismatch rejection.
 * 6. Cash shift closure guard against active in-treatment visits (non-blocking 200 + warning).
 * 7. Doctor piecework calculation strictly on collected cash (Cash Basis) with Art. 137/192 LC RF compliance.
 * 8. FORCE RLS & spoofed x-organization-id isolation proofs.
 */

import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { calculateDoctorPeriodPayroll } from "@dental/shared";
import { validateAndResolvePaymentSplit } from "../../db/billingQuery.js";
import {
	appointments,
	cashBoxShifts,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patients,
	stockBatches,
	users,
} from "../../db/schema.js";
import { registerCashboxRoutes } from "../../routes/cashbox.js";
import { inventoryRoutes as warehouseRoutes } from "../../routes/inventory.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { sortBatchesByFefo } from "../../services/inventory/fefo/batchSelector.js";
import { fefoStockService } from "../../services/inventory/fefoStockService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const TEST_SECRET = "f".repeat(48);

describe("RED TEAM INQUISITOR 3: WAREHOUSE FEFO & MULTI-TENDER CASH INQUISITION", () => {
	const FIXTURE = "redteam3Inquisition";
	const orgId = fixtureUuid(FIXTURE, 1);
	const otherOrgId = fixtureUuid(FIXTURE, 101);
	const userId = fixtureUuid(FIXTURE, 2);
	const otherUserId = fixtureUuid(FIXTURE, 102);
	const patientId = fixtureUuid(FIXTURE, 3);
	const itemId = fixtureUuid(FIXTURE, 10);
	const batch1Id = fixtureUuid(FIXTURE, 11);
	const batch2Id = fixtureUuid(FIXTURE, 12);
	const batch3Id = fixtureUuid(FIXTURE, 13);

	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let staffHeaders: Record<string, string>;
	let otherStaffHeaders: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([orgId, otherOrgId]);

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
				isActive: true,
			});
		});

		await withFixtureTenant(otherOrgId, async (tx) => {
			await tx.insert(organizations).values({
				id: otherOrgId,
				name: "Inquisition Other Org",
			});
			await tx.insert(users).values({
				id: otherUserId,
				organizationId: otherOrgId,
				fullName: "Other Clinic Admin",
				role: "admin",
				isActive: true,
			});
		});

		const sessionMine = await issueStaffSession({
			organizationId: orgId,
			user: { id: userId, fullName: "Inquisitor Admin", role: "admin" },
		});
		const sessionOther = await issueStaffSession({
			organizationId: otherOrgId,
			user: { id: otherUserId, fullName: "Other Clinic Admin", role: "admin" },
		});

		staffHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: sessionMine.staffToken,
			"content-type": "application/json",
		};
		otherStaffHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: otherOrgId }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: sessionOther.staffToken,
			"content-type": "application/json",
		};

		app = createTenantTestApp();
		await registerCashboxRoutes(app);
		await app.register(warehouseRoutes, { prefix: "/api/inventory" });
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(userId, orgId);
		invalidateStaffSessionCache(otherUserId, otherOrgId);
		await app?.close();
		await purgeFixtureOrganizations([orgId, otherOrgId]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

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

		assert.equal(sorted[0]?.id, "b-earliest", "Earliest expiration (2026-04-10) must be first");
		assert.equal(sorted[1]?.id, "b-tie-earlier", "Tie-breaker: earlier receivedAt (Jan 15) must precede later (Mar 01)");
		assert.equal(sorted[2]?.id, "b-tie-later", "Tie-breaker: later receivedAt (Mar 01) must come after earlier");
		assert.equal(sorted[3]?.id, "b-far", "Later expiration (2027-12-31) must follow 2026 batches");
		assert.equal(sorted[4]?.id, "b-no-exp", "Batch without expiration date must be sorted last");
	});

	it("2. [Database FEFO Deductions & Status Depletion] depletes batches in strict FEFO sequence and updates item stock", async () => {
		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(inventoryItems).values({
				id: itemId,
				organizationId: orgId,
				name: "Артикаин 4% с адреналином 1:100000",
				stockQuantity: "25",
				currentQty: "25",
				unitCostKopecks: 12000n,
			});

			await tx.insert(stockBatches).values([
				{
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
				},
				{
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
				},
				{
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
				},
			]);
		});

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

			assert.equal(res.batchesUsed[0]?.batchId, batch1Id);
			assert.equal(res.batchesUsed[0]?.quantityDeducted, 5);

			assert.equal(res.batchesUsed[1]?.batchId, batch2Id);
			assert.equal(res.batchesUsed[1]?.quantityDeducted, 7);
		});

		await withFixtureTenant(orgId, async (tx) => {
			const [b1] = await tx.select().from(stockBatches).where(eq(stockBatches.id, batch1Id));
			assert.ok(b1);
			assert.equal(Number(b1.remainingQty), 0);
			assert.equal(b1.status, "depleted", "Fully exhausted batch must transition to depleted status");

			const [b2] = await tx.select().from(stockBatches).where(eq(stockBatches.id, batch2Id));
			assert.ok(b2);
			assert.equal(Number(b2.remainingQty), 3, "Batch 2 must have 3 remaining");
			assert.equal(b2.status, "active", "Partially exhausted batch remains active");

			const [b3] = await tx.select().from(stockBatches).where(eq(stockBatches.id, batch3Id));
			assert.ok(b3);
			assert.equal(Number(b3.remainingQty), 10, "Batch 3 must be untouched");
			assert.equal(b3.status, "active");

			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.ok(item);
			assert.equal(Number(item.stockQuantity), 13, "Total item stock must be 25 - 12 = 13");
		});
	});

	it("3. [Negative Stock Protection & Mandate 8n] permits soft negative stock overdraft with 200 OK, never blocks doctor care", async () => {
		const failRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${orgId}/deduct`,
			headers: {
				...staffHeaders,
				"idempotency-key": randomUUID(),
			},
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

		assert.equal(failRes.statusCode, 200, `Mandate 8n: Must complete with 200 OK: ${failRes.body}`);
		const failBody = JSON.parse(failRes.payload) as { success: boolean; hasOverdraft: boolean };
		assert.equal(failBody.success, true);
		assert.equal(failBody.hasOverdraft, true, "Must flag overdraft for silent back-office fulfillment");

		await withFixtureTenant(orgId, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.ok(item);
			assert.equal(Number(item.stockQuantity), -7, "Overdrafted stock must decrement to -7");
		});

		const successRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${orgId}/deduct`,
			headers: {
				...staffHeaders,
				"idempotency-key": randomUUID(),
			},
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

		assert.equal(successRes.statusCode, 200, `Must permit overdraft when confirmed: ${successRes.body}`);
		const successBody = JSON.parse(successRes.payload) as { success: boolean; hasOverdraft: boolean };
		assert.equal(successBody.success, true);
		assert.equal(successBody.hasOverdraft, true);

		await withFixtureTenant(orgId, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.ok(item);
			assert.equal(Number(item.stockQuantity), -22, "Overdrafted stock must decrement to -22");

			const overdraftTx = await tx
				.select()
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.transactionType, "emergency_overdraft"));
			assert.ok(overdraftTx.length >= 1, "Must record emergency_overdraft transaction in DB");
		});
	});

	it("4. [Concurrency Race Protection] serializes parallel deductions with SELECT ... FOR UPDATE", async () => {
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

		for (const r of results) {
			assert.equal(r.deductedQty, 1);
			assert.equal(r.isOverdraft, false);
		}

		await withFixtureTenant(orgId, async (tx) => {
			const [b] = await tx.select().from(stockBatches).where(eq(stockBatches.id, raceBatchId));
			assert.ok(b);
			assert.equal(Number(b.remainingQty), 0);
			assert.equal(b.status, "depleted");

			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, raceItemId));
			assert.ok(item);
			assert.equal(Number(item.stockQuantity), 0);
		});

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
			assert.ok(item);
			assert.equal(Number(item.stockQuantity), -1, "Exhausted stock must decrement to -1 without blocking care");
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
		const openRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: {
				...staffHeaders,
				"Idempotency-Key": randomUUID(),
			},
			payload: { openedByUserId: userId },
		});
		assert.equal(openRes.statusCode, 200, `Cash shifts must open successfully: ${openRes.body}`);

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

		const closeRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				...staffHeaders,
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
					actuallyPaidGrossKop: 1000000,
					labCostKop: 150000,
					materialCostKop: 50000,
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

	it("8. [FORCE RLS & Spoofed x-organization-id] blocks unauth and cross-tenant warehouse/cashbox access", async () => {
		const unauthDeduct = await app.inject({
			method: "POST",
			url: `/api/inventory/${orgId}/deduct`,
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				"x-organization-id": orgId,
				organizationid: orgId,
			},
			payload: { items: [{ inventoryItemId: itemId, quantity: 1 }] },
		});
		assert.equal(unauthDeduct.statusCode, 401, unauthDeduct.body);

		const unauthShiftOpen = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				"x-organization-id": orgId,
				organizationid: orgId,
			},
			payload: { openedByUserId: userId },
		});
		assert.equal(unauthShiftOpen.statusCode, 401, unauthShiftOpen.body);

		const unauthShiftClose = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				"x-organization-id": orgId,
				organizationid: orgId,
			},
			payload: { closedByUserId: userId, force: false },
		});
		assert.equal(unauthShiftClose.statusCode, 401, unauthShiftClose.body);

		const spoofHeaders = {
			...otherStaffHeaders,
			"x-organization-id": orgId,
			organizationid: orgId,
		};

		const crossDeduct = await app.inject({
			method: "POST",
			url: `/api/inventory/${orgId}/deduct`,
			headers: {
				...spoofHeaders,
				"idempotency-key": randomUUID(),
			},
			payload: { items: [{ inventoryItemId: itemId, quantity: 1 }] },
		});
		assert.equal(crossDeduct.statusCode, 403, crossDeduct.body);

		const crossShifts = await app.inject({
			method: "GET",
			url: "/api/cashbox/shifts",
			headers: spoofHeaders,
		});
		assert.equal(crossShifts.statusCode, 200, crossShifts.body);
		assert.equal(crossShifts.body.includes(orgId), false);
		assert.equal(crossShifts.body.includes(userId), false);

		await withTxLocalRlsTesterRole(
			{
				tenantId: otherOrgId,
				selectTables: ["inventory_items", "stock_batches", "cash_box_shifts", "patients"],
			},
			async (tx) => {
				const leakedItems = await tx
					.select({ id: inventoryItems.id })
					.from(inventoryItems)
					.where(eq(inventoryItems.id, itemId));
				assert.equal(leakedItems.length, 0);

				const leakedBatches = await tx
					.select({ id: stockBatches.id })
					.from(stockBatches)
					.where(eq(stockBatches.id, batch1Id));
				assert.equal(leakedBatches.length, 0);

				const leakedShifts = await tx
					.select({ id: cashBoxShifts.id })
					.from(cashBoxShifts)
					.where(eq(cashBoxShifts.organizationId, orgId));
				assert.equal(leakedShifts.length, 0);

				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, patientId));
				assert.equal(leakedPatients.length, 0);
			},
		);
	});
});
