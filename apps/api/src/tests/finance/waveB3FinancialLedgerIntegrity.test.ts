/**
 * waveB3FinancialLedgerIntegrity.test.ts — Honest PG18 Integration Tests for Wave B3-A.
 *
 * Covers:
 * 1. FIN-1 P&L 2x refund elimination (`10 000 RUB paid + 10 000 RUB refunded => netRevenueKopecks === 0, operatingExpensesKopecks === 0`),
 *    preservation of negative net revenue buckets, and `payrollDegraded` visibility.
 * 2. FIN-2 Server-side payroll calculation (`closeSettlementHandler`): rejects/ignores inflated client totals and persists PG18-computed BIGINT kopeck figures.
 * 3. FIN-5 Organization `taxationSystem` read from DB (e.g. `osn`, `patent` -> `psn`), plus guard blocking card/SBP refunds from physical `"main"` cash drawer.
 * 4. FIN-5 Double Z-report concurrency & idempotency guard (`shiftCloseHandler`: atomic `"closing"` claim, replay fast-path, `409 ShiftCloseInProgress`).
 * 5. FIN-5 Non-silent savepoint catch in `invoiceBalanceReconciler` (`revertTreatmentItemsOnFullRefundTx` preserves payment refund & enqueues manual warehouse task on failure).
 * 6. FIN-6 `LedgerIntegrityReconciler` + `GET /api/finance/reconciliation/integrity` (clean lifecycle -> `discrepancies: []`, 100-kop desync -> caught!).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import {
	generateUuidV7,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared";
import { endPool } from "../../db/client.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	doctorPayrollStatements,
	familyGroups,
	fiscalReceiptQueue,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	systemBackgroundJobs,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { registerCashboxRefundRoutes } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { revertTreatmentItemsOnFullRefundTx } from "../../routes/billingRoutes/invoiceBalanceReconciler.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { familyWalletService } from "../../services/familyWallet/FamilyWalletService.js";
import { reconcileOrganizationLedgerIntegrity } from "../../services/finance/ledgerIntegrityReconciler.js";
import { withSuperuserBypass } from "../../db/rls.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const TEST_NS = `waveB3FinancialLedgerIntegrity-${crypto.randomUUID()}`;
const TEST_SECRET = "wave-b3-financial-ledger-integrity-secret-key-64chars-long".padEnd(64, "x");

const ORG_PNL_ID = fixtureUuid(TEST_NS, 1);
const ORG_NEG_PNL_ID = fixtureUuid(TEST_NS, 2);
const ORG_PAYROLL_ID = fixtureUuid(TEST_NS, 3);
const ORG_REFUND_TAX_ID = fixtureUuid(TEST_NS, 4);
const ORG_SHIFT_ID = fixtureUuid(TEST_NS, 5);
const ORG_LEDGER_ID = fixtureUuid(TEST_NS, 6);
const ORG_RECONCILE_ID = fixtureUuid(TEST_NS, 7);
const ORG_FAMILY_DEBT_ID = fixtureUuid(TEST_NS, 8);
const ORG_PAYROLL_BONUS_ID = fixtureUuid(TEST_NS, 9);

const ALL_FIXTURE_ORGS = [
	ORG_PNL_ID,
	ORG_NEG_PNL_ID,
	ORG_PAYROLL_ID,
	ORG_REFUND_TAX_ID,
	ORG_SHIFT_ID,
	ORG_LEDGER_ID,
	ORG_RECONCILE_ID,
	ORG_FAMILY_DEBT_ID,
	ORG_PAYROLL_BONUS_ID,
] as const;

function makeHeaders(orgId: string, userId: string, role: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken({ organizationId: orgId, userId, role }, TEST_SECRET, 3600),
	};
}

async function seedClinicCore(params: {
	orgId: string;
	name: string;
	taxationSystem?: string;
	clinicMode?: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic";
	ownerSlot: number;
	doctorSlot?: number;
	patientSlot: number;
}) {
	const ownerId = fixtureUuid(TEST_NS, params.ownerSlot);
	const doctorId = params.doctorSlot !== undefined ? fixtureUuid(TEST_NS, params.doctorSlot) : ownerId;
	const patientId = fixtureUuid(TEST_NS, params.patientSlot);
	const clinicId = fixtureUuid(TEST_NS, params.ownerSlot + 500);

	await withFixtureTenant(params.orgId, async (tx) => {
		await tx.insert(organizations).values({
			id: params.orgId,
			name: params.name,
			clinicMode: params.clinicMode ?? "small_clinic",
			workspaceFeatureFlags: params.taxationSystem
				? { taxationSystem: params.taxationSystem }
				: null,
		});

		await tx.insert(clinics).values({
			id: clinicId,
			organizationId: params.orgId,
			name: params.name,
			timezone: "Europe/Moscow",
		});

		await tx.insert(users).values({
			id: ownerId,
			organizationId: params.orgId,
			email: `owner-${params.ownerSlot}@b3test.local`,
			fullName: "Владелец Клиники",
			role: "owner",
			isActive: true,
		});

		if (doctorId !== ownerId) {
			await tx.insert(users).values({
				id: doctorId,
				organizationId: params.orgId,
				email: `doctor-${params.doctorSlot}@b3test.local`,
				fullName: "Доктор Терапевт",
				role: "doctor",
				isActive: true,
			});
		}

		await tx.insert(patients).values({
			id: patientId,
			organizationId: params.orgId,
			fullName: "Пациент Финансовый Тест",
			phone: "+79990001122",
		});

		await ensureOrganizationCashBoxes(tx, params.orgId);
	});

	return { ownerId, doctorId, patientId, clinicId };
}

describe("Wave B3-A: Financial Ledger Integrity (PG18 Real Integration)", () => {
	let app: FastifyInstance;
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations(ALL_FIXTURE_ORGS);

		app = await createIdempotentTenantTestApp();
		await registerFinancialPnlRoutes(app);
		await registerCashboxPaymentRoutes(app);
		await registerCashboxRefundRoutes(app);
		await registerShiftLifecycleRoutes(app);
		await registerPayrollRoutes(app);
		await app.ready();
	});

	after(async () => {
		await purgeFixtureOrganizations(ALL_FIXTURE_ORGS);
		await withSuperuserBypass(async (tx) => {
			for (const orgId of ALL_FIXTURE_ORGS) {
				await tx.delete(systemBackgroundJobs).where(eq(systemBackgroundJobs.organizationId, orgId));
			}
		});
		process.env = originalEnv;
		resetAuthSecretCacheForTests();
		await app.close();
		await endPool();
	});

	test("1. FIN-1 P&L: 10 000 RUB paid + 10 000 RUB refunded yields netRevenueKopecks=0 and operatingExpensesKopecks=0, and preserves negative net buckets", async () => {
		const { ownerId, patientId } = await seedClinicCore({
			orgId: ORG_PNL_ID,
			name: "P&L Zero Net Clinic",
			ownerSlot: 10,
			patientSlot: 11,
		});

		const paymentId = fixtureUuid(TEST_NS, 12);
		const invoiceId = fixtureUuid(TEST_NS, 13);
		const cashBoxMain = await withFixtureTenant(ORG_PNL_ID, async (tx) => {
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_PNL_ID), eq(cashBoxes.type, "main")))
				.limit(1);
			assert.ok(box);

			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 1_000_000n })
				.where(eq(cashBoxes.id, box.id));

			await tx.insert(patientInvoices).values({
				id: invoiceId,
				organizationId: ORG_PNL_ID,
				patientId,
				totalPriceKopecks: 1_000_000n,
				status: "paid",
			});

			const now = new Date();
			await tx.insert(payments).values({
				id: paymentId,
				organizationId: ORG_PNL_ID,
				patientId,
				documentId: invoiceId,
				amountKopecks: 1_000_000n,
				method: "cash",
				status: "paid",
				paidAt: now,
				clientMutationId: generateUuidV7(),
			});

			await tx.insert(cashOperations).values({
				organizationId: ORG_PNL_ID,
				cashBoxId: box.id,
				operationType: "income",
				amountKopecks: 1_000_000n,
				balanceBeforeKopecks: 0n,
				balanceAfterKopecks: 1_000_000n,
				patientId,
				metadata: { paymentId },
			});

			return box;
		});

		// Perform real cash refund of 10 000 RUB (1 000 000 kopecks) -> creates cashOperations expense with isRefund: true
		const refundRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: {
				...makeHeaders(ORG_PNL_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				cashBoxId: cashBoxMain.id,
				paymentId,
				invoiceId,
				amountRub: 10000,
				method: "cash",
				reasonText: "Полный возврат пациенту",
			},
		});
		assert.equal(refundRes.statusCode, 200, refundRes.body);

		const nowDate = new Date();
		const clinicTz = resolveClinicTimeZone("Europe/Moscow");
		const clinicParts = getClinicWallClockParts(nowDate, clinicTz);
		const yearMonth = `${String(clinicParts.year).padStart(4, "0")}-${String(clinicParts.month).padStart(2, "0")}`;
		const lastDayOfMonth = new Date(Date.UTC(clinicParts.year, clinicParts.month, 0)).getUTCDate();
		const lastDay = `${yearMonth}-${String(lastDayOfMonth).padStart(2, "0")}`;

		const pnlRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${yearMonth}-01&to=${lastDay}`,
			headers: makeHeaders(ORG_PNL_ID, ownerId, "owner"),
		});
		assert.equal(pnlRes.statusCode, 200, pnlRes.body);
		const pnlBody = JSON.parse(pnlRes.body);
		assert.equal(pnlBody.data.netRevenueKopecks, 0);
		assert.equal(pnlBody.data.grossRevenueRub, 0);
		assert.equal(pnlBody.data.operatingExpensesKopecks, 0);
		assert.equal(pnlBody.data.totalExpensesRub, 0);
		assert.equal(pnlBody.data.refundTotalKopecks, 1_000_000);
		assert.equal(pnlBody.data.payrollDegraded, false);

		// Also verify negative net bucket preservation when period only contains a refund (-200 000 kop)
		const negCore = await seedClinicCore({
			orgId: ORG_NEG_PNL_ID,
			name: "P&L Negative Net Clinic",
			ownerSlot: 20,
			patientSlot: 21,
		});
		await withFixtureTenant(ORG_NEG_PNL_ID, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_NEG_PNL_ID,
				patientId: negCore.patientId,
				amountKopecks: -200_000n,
				method: "card",
				status: "refunded",
				paidAt: new Date("2026-11-05T10:00:00.000Z"),
				fiscalReceipt: { operationType: "income_return" },
				clientMutationId: generateUuidV7(),
			});
		});

		const negPnlRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-11-01&to=2026-11-30",
			headers: makeHeaders(ORG_NEG_PNL_ID, negCore.ownerId, "owner"),
		});
		assert.equal(negPnlRes.statusCode, 200, negPnlRes.body);
		const negBody = JSON.parse(negPnlRes.body);
		assert.equal(negBody.data.netRevenueKopecks, -200_000);
		assert.equal(negBody.data.grossRevenueRub, -2000);
	});

	test("2. FIN-2 Payroll settlement recalculates strictly on PG18 and rejects/overrides inflated client amounts", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_PAYROLL_ID,
			name: "Payroll SSOT Clinic",
			ownerSlot: 30,
			doctorSlot: 31,
			patientSlot: 32,
		});

		const serviceId = fixtureUuid(TEST_NS, 33);
		const apptId = fixtureUuid(TEST_NS, 34);
		const visitId = fixtureUuid(TEST_NS, 35);

		await withFixtureTenant(ORG_PAYROLL_ID, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 5_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_PAYROLL_ID), eq(cashBoxes.type, "main")));

			await tx.insert(serviceCatalogItems).values({
				id: serviceId,
				organizationId: ORG_PAYROLL_ID,
				title: "Лечение кариеса",
				code: "B01.065.001",
				category: "therapy",
				basePriceKopecks: 400_000n,
				priceKopecks: 400_000n,
			});

			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_PAYROLL_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-10-10T09:00:00.000Z"),
				endsAt: new Date("2026-10-10T10:00:00.000Z"),
				status: "completed",
			});

			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_PAYROLL_ID,
				patientId,
				appointmentId: apptId,
				status: "signed",
				signedAt: new Date("2026-10-10T10:00:00.000Z"),
			});

			await tx.insert(treatmentItems).values({
				organizationId: ORG_PAYROLL_ID,
				patientId,
				visitId,
				serviceId,
				title: "Лечение кариеса",
				quantity: "1",
				priceKopecks: 400_000n,
				unitPriceKopecks: 400_000n,
				status: "completed",
			});

			await tx.insert(payments).values({
				organizationId: ORG_PAYROLL_ID,
				patientId,
				visitId,
				amountKopecks: 400_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-10-10T10:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});
		});

		// Client attempts to submit massively inflated gross (500 000 RUB) & payout (99 999 RUB)
		const closeRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_PAYROLL_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				payoutModel: "percentage",
				categoryPercent: 25,
				grossRevenueKop: 50_000_000,
				netBaseKop: 50_000_000,
				totalAccruedKop: 12_500_000,
				ndflKop: 1_625_000,
				netPayoutKop: 9_999_900,
				markPaid: true,
			},
		});
		assert.equal(closeRes.statusCode, 200, closeRes.body);
		const body = JSON.parse(closeRes.body);
		assert.equal(body.ok, true);
		assert.equal(body.serverRecalculated, true);
		assert.equal(body.clientMismatchDetected, true);

		// Server calculation: 400 000 * 25% = 100 000 accrued; 13% NDFL = 13 000; net payout = 87 000 kop
		const [savedStatement] = await withFixtureTenant(ORG_PAYROLL_ID, async (tx) =>
			tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, body.statementId)),
		);
		assert.ok(savedStatement);
		assert.equal(savedStatement.grossRevenueKopecks, 400_000n);
		assert.equal(savedStatement.ndfl13Kopecks, 13_000n);
		assert.equal(savedStatement.netPayoutKopecks, 87_000n);
		assert.notEqual(savedStatement.netPayoutKopecks, 9_999_900);

		const [cashOp] = await withFixtureTenant(ORG_PAYROLL_ID, async (tx) =>
			tx
				.select()
				.from(cashOperations)
				.where(and(eq(cashOperations.organizationId, ORG_PAYROLL_ID), eq(cashOperations.operationType, "expense"))),
		);
		assert.ok(cashOp);
		assert.equal(cashOp.amountKopecks, 87_000n);
	});

	test("2b. DF-BUG-03 Payroll bonusesTotalKopecks validates bad/oversized inputs, blocks self-award & batch abuse, and recalculates NDFL/net payout in PG18", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_PAYROLL_BONUS_ID,
			name: "Payroll Bonus Audit Clinic",
			ownerSlot: 90,
			doctorSlot: 91,
			patientSlot: 92,
		});

		const serviceId = fixtureUuid(TEST_NS, 93);
		const apptOctId = fixtureUuid(TEST_NS, 94);
		const visitOctId = fixtureUuid(TEST_NS, 95);
		const apptNovId = fixtureUuid(TEST_NS, 96);
		const visitNovId = fixtureUuid(TEST_NS, 97);

		await withFixtureTenant(ORG_PAYROLL_BONUS_ID, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 50_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_PAYROLL_BONUS_ID), eq(cashBoxes.type, "main")));

			await tx.insert(serviceCatalogItems).values({
				id: serviceId,
				organizationId: ORG_PAYROLL_BONUS_ID,
				title: "Сложное эндодонтическое лечение",
				code: "B01.065.002",
				category: "therapy",
				basePriceKopecks: 400_000n,
				priceKopecks: 400_000n,
			});

			// Период 2026-10: 400 000 коп выручки (25% = 100 000 сдельщина + ручная премия 50 000)
			await tx.insert(appointments).values({
				id: apptOctId,
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-10-12T09:00:00.000Z"),
				endsAt: new Date("2026-10-12T10:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: visitOctId,
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				appointmentId: apptOctId,
				status: "signed",
				signedAt: new Date("2026-10-12T10:00:00.000Z"),
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				visitId: visitOctId,
				serviceId,
				title: "Сложное эндодонтическое лечение",
				quantity: "1",
				priceKopecks: 400_000n,
				unitPriceKopecks: 400_000n,
				status: "completed",
			});
			await tx.insert(payments).values({
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				visitId: visitOctId,
				amountKopecks: 400_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-10-12T10:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});

			// Период 2026-11: 60 000 000 коп выручки (600 000 ₽ -> авто-KPI премия +2% = 1 200 000 коп)
			await tx.insert(appointments).values({
				id: apptNovId,
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-11-12T09:00:00.000Z"),
				endsAt: new Date("2026-11-12T11:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: visitNovId,
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				appointmentId: apptNovId,
				status: "signed",
				signedAt: new Date("2026-11-12T11:00:00.000Z"),
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				visitId: visitNovId,
				serviceId,
				title: "Комплексная реабилитация",
				quantity: "1",
				priceKopecks: 60_000_000n,
				unitPriceKopecks: 60_000_000n,
				status: "completed",
			});
			await tx.insert(payments).values({
				organizationId: ORG_PAYROLL_BONUS_ID,
				patientId,
				visitId: visitNovId,
				amountKopecks: 60_000_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-11-12T11:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});
		});

		// 1. Негативные валидации: отрицательная, дробная, NaN/нечисло, гигантская премия -> 400 ValidationError
		for (const badBonus of [-5000, 123.45, "NaN", 10_000_000_000]) {
			const badRes = await app.inject({
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				headers: {
					...makeHeaders(ORG_PAYROLL_BONUS_ID, ownerId, "owner"),
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				},
				payload: {
					doctorId,
					periodStart: "2026-10-01",
					periodEnd: "2026-10-31",
					categoryPercent: 25,
					bonusesTotalKopecks: badBonus,
					markPaid: false,
				},
			});
			assert.equal(badRes.statusCode, 400, `Expected 400 for bonus=${String(badBonus)}, got ${badRes.body}`);
		}

		// 2. Врач со scope="own" не имеет права начислить сам себе премию -> 403 PermissionDenied
		const selfBonusRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_PAYROLL_BONUS_ID, doctorId, "doctor"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				bonusesTotalKopecks: 50_000,
			},
		});
		assert.equal(selfBonusRes.statusCode, 403, selfBonusRes.body);

		// 3. Ручную премию нельзя применить пакетом на doctorId="all" -> 400 ValidationError
		const batchManualBonusRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_PAYROLL_BONUS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId: "all",
				periodStart: "2026-11-01",
				periodEnd: "2026-11-30",
				bonusesTotalKopecks: 50_000,
			},
		});
		assert.equal(batchManualBonusRes.statusCode, 400, batchManualBonusRes.body);

		// 4. Одиночное закрытие периода 2026-10 с честной премией 50 000 коп (500 ₽):
		// 400 000 * 25% = 100 000 + 50 000 премия = 150 000 accrued; НДФЛ 13% = 19 500; netPayout = 130 500 коп (1 305 ₽)
		const singleRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_PAYROLL_BONUS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				payoutModel: "percentage",
				categoryPercent: 25,
				bonusesTotalKopecks: 50_000,
				markPaid: true,
			},
		});
		assert.equal(singleRes.statusCode, 200, singleRes.body);
		const singleBody = JSON.parse(singleRes.body);
		assert.equal(singleBody.statement.grossRevenueRub, 4000);
		assert.equal(singleBody.statement.netPayoutRub, 1305);

		const [octSaved] = await withFixtureTenant(ORG_PAYROLL_BONUS_ID, async (tx) =>
			tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, singleBody.statementId)),
		);
		assert.ok(octSaved);
		assert.equal(octSaved.bonusesTotalKopecks, 50_000n);
		assert.equal(octSaved.totalAccruedKopecks, 150_000n);
		assert.equal(octSaved.calculatedPieceworkKopecks, octSaved.totalAccruedKopecks);
		assert.equal(octSaved.ndfl13Kopecks, 19_500n);
		assert.equal(octSaved.netPayoutKopecks, 130_500n);

		// 5. Пакетное закрытие периода 2026-11 (doctorId="all"): авто-KPI премия +2% (1 200 000 коп) сохраняется в БД, НЕ 0!
		const batchRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_PAYROLL_BONUS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId: "all",
				periodStart: "2026-11-01",
				periodEnd: "2026-11-30",
				markPaid: false,
			},
		});
		assert.equal(batchRes.statusCode, 200, batchRes.body);
		const batchBody = JSON.parse(batchRes.body);
		const docBatchStmt = (batchBody.statements as Array<{ id: string; doctorId: string; grossRevenueRub: number; netPayoutRub: number }>).find(
			(s) => s.doctorId === doctorId,
		);
		assert.ok(docBatchStmt);
		// Дефолт commissionPercent из users/seed для therapy — 25% или 30%, проверяем консистентность БД и KPI +2% (1 200 000 коп)
		const [novSaved] = await withFixtureTenant(ORG_PAYROLL_BONUS_ID, async (tx) =>
			tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, docBatchStmt.id)),
		);
		assert.ok(novSaved);
		assert.equal(novSaved.bonusesTotalKopecks, 1_200_000n);
		assert.equal(novSaved.totalAccruedKopecks, novSaved.netPayoutKopecks + novSaved.ndfl13Kopecks);
		assert.equal(docBatchStmt.grossRevenueRub, 600_000);
		assert.equal(docBatchStmt.netPayoutRub * 100, Number(novSaved.netPayoutKopecks));
	});

	test("3. FIN-5 Refund engine reads configured taxationSystem (osn/psn) and blocks card/SBP refunds from main cash drawer", async () => {
		const { ownerId, patientId } = await seedClinicCore({
			orgId: ORG_REFUND_TAX_ID,
			name: "OSN Taxation Clinic",
			taxationSystem: "osn",
			ownerSlot: 40,
			patientSlot: 41,
		});

		const paymentId = fixtureUuid(TEST_NS, 42);
		const boxes = await withFixtureTenant(ORG_REFUND_TAX_ID, async (tx) => {
			const all = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_REFUND_TAX_ID));
			const mainBox = all.find((b) => b.type === "main");
			const cashlessBox = all.find((b) => b.type === "cashless");
			assert.ok(mainBox && cashlessBox);

			await tx.update(cashBoxes).set({ balanceKopecks: 500_000n }).where(eq(cashBoxes.id, mainBox.id));
			await tx.update(cashBoxes).set({ balanceKopecks: 300_000n }).where(eq(cashBoxes.id, cashlessBox.id));

			await tx.insert(payments).values({
				id: paymentId,
				organizationId: ORG_REFUND_TAX_ID,
				patientId,
				amountKopecks: 300_000n,
				method: "card",
				status: "paid",
				paidAt: new Date(),
				clientMutationId: generateUuidV7(),
			});

			return { mainBox, cashlessBox };
		});

		// Attempt card refund explicitly specifying physical "main" drawer -> rejected 400
		const badRefundRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: {
				...makeHeaders(ORG_REFUND_TAX_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				cashBoxId: boxes.mainBox.id,
				paymentId,
				amountRub: 3000,
				method: "card",
				reasonText: "Попытка возврата карты из наличного ящика",
			},
		});
		assert.equal(badRefundRes.statusCode, 400);
		assert.equal(JSON.parse(badRefundRes.body).error, "InvalidCashBoxForRefundMethod");

		// Legitimate card refund without main drawer -> routes to cashless box and stamps taxationSystem="osn" in receipt queue
		const goodRefundRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: {
				...makeHeaders(ORG_REFUND_TAX_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				paymentId,
				amountRub: 3000,
				method: "card",
				reasonText: "Корректный безналичный возврат",
			},
		});
		assert.equal(goodRefundRes.statusCode, 200, goodRefundRes.body);
		const goodBody = JSON.parse(goodRefundRes.body);
		assert.equal(goodBody.cashBox.id, boxes.cashlessBox.id);

		const [queuedReceipt] = await withFixtureTenant(ORG_REFUND_TAX_ID, async (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, goodBody.fiscalReceiptQueueId)),
		);
		assert.ok(queuedReceipt && typeof queuedReceipt.payloadJson === "object" && queuedReceipt.payloadJson !== null);
		assert.equal(Reflect.get(queuedReceipt.payloadJson, "tag1055_taxationSystem"), 1);
	});

	test("4. FIN-5 Shift close atomically claims 'closing', replays idempotently without double Z-report, and rejects concurrent closing with 409", async () => {
		const { ownerId } = await seedClinicCore({
			orgId: ORG_SHIFT_ID,
			name: "Shift Close Guard Clinic",
			ownerSlot: 50,
			patientSlot: 51,
		});

		const openRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: {
				...makeHeaders(ORG_SHIFT_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: { cashierFullName: "Кассир Смена 1" },
		});
		assert.equal(openRes.statusCode, 200, openRes.body);

		const closeIdemKey = generateUuidV7();
		const closeRes1 = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				...makeHeaders(ORG_SHIFT_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": closeIdemKey,
			},
			payload: { countedCashRub: 0 },
		});
		assert.equal(closeRes1.statusCode, 200, closeRes1.body);
		const closeBody1 = JSON.parse(closeRes1.body);
		assert.equal(closeBody1.success, true);
		assert.ok(closeBody1.closedShiftsCount >= 1);

		// Replay same Idempotency-Key -> hits Phase 1 replay fast-path
		const closeRes2 = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				...makeHeaders(ORG_SHIFT_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": closeIdemKey,
			},
			payload: { countedCashRub: 0 },
		});
		assert.equal(closeRes2.statusCode, 200, closeRes2.body);
		assert.equal(closeRes2.headers["x-idempotency-replayed"], "true");
		const closeBody2 = JSON.parse(closeRes2.body);
		assert.equal(closeBody2.success, true);
		assert.equal(closeBody2.closedShiftsCount, closeBody1.closedShiftsCount);

		// Simulate active in-flight "closing" state with different key -> 409 ShiftCloseInProgress
		const [firstShift] = await withFixtureTenant(ORG_SHIFT_ID, async (tx) =>
			tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.organizationId, ORG_SHIFT_ID)).limit(1),
		);
		assert.ok(firstShift);
		await withFixtureTenant(ORG_SHIFT_ID, async (tx) => {
			await tx
				.update(cashBoxShifts)
				.set({
					status: "closing",
					zReportData: {
						closedAtIso: new Date().toISOString(),
						cashierFullName: "Кассир",
						startingBalanceRub: 0,
						finalBalanceRub: 0,
						incomeTotalRub: 0,
						expenseTotalRub: 0,
						countedCashRub: 0,
						incomeCashRub: 0,
						incomeElectronicRub: 0,
						incomeSbpRub: 0,
						advanceOffsetRub: 0,
						netRevenueRub: 0,
						differenceRub: 0,
						isBalanced: true,
						closeIdempotencyKey: generateUuidV7(),
						closingStartedAt: new Date().toISOString(),
						reconciliation: null,
					},
				})
				.where(eq(cashBoxShifts.id, firstShift.id));
		});

		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				...makeHeaders(ORG_SHIFT_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: { countedCashRub: 0 },
		});
		assert.equal(conflictRes.statusCode, 409);
		assert.equal(conflictRes.headers["retry-after"], "1");
		assert.equal(JSON.parse(conflictRes.body).error, "ShiftCloseInProgress");
	});

	test("5. FIN-5 invoiceBalanceReconciler non-silent savepoint catch preserves refund and enqueues manual warehouse reconciliation on storno error", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_RECONCILE_ID,
			name: "Warehouse Reconcile Queue Clinic",
			ownerSlot: 60,
			doctorSlot: 61,
			patientSlot: 62,
		});

		const serviceId = fixtureUuid(TEST_NS, 63);
		const apptId = fixtureUuid(TEST_NS, 64);
		const visitId = fixtureUuid(TEST_NS, 65);
		const invId = fixtureUuid(TEST_NS, 66);
		const invItemId = fixtureUuid(TEST_NS, 67);
		const returnableItemId = fixtureUuid(TEST_NS, 73);
		const txDeductId = fixtureUuid(TEST_NS, 68);
		const txReturnableDeductId = fixtureUuid(TEST_NS, 74);

		await withFixtureTenant(ORG_RECONCILE_ID, async (tx) => {
			await tx.insert(serviceCatalogItems).values({
				id: serviceId,
				organizationId: ORG_RECONCILE_ID,
				title: "Анестезия",
				code: "A01.01",
				category: "therapy",
				basePriceKopecks: 100_000n,
				priceKopecks: 100_000n,
			});

			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_RECONCILE_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-10-12T09:00:00.000Z"),
				endsAt: new Date("2026-10-12T10:00:00.000Z"),
				status: "completed",
			});

			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_RECONCILE_ID,
				patientId,
				appointmentId: apptId,
				status: "signed",
			});

			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_RECONCILE_ID,
				patientId,
				visitId,
				totalPriceKopecks: 100_000n,
				status: "refunded",
			});

			const itemId = fixtureUuid(TEST_NS, 69);
			await tx.insert(treatmentItems).values({
				id: itemId,
				organizationId: ORG_RECONCILE_ID,
				patientId,
				visitId,
				invoiceId: invId,
				serviceId,
				title: "Анестезия",
				quantity: "1",
				priceKopecks: 100_000n,
				unitPriceKopecks: 100_000n,
				status: "completed",
			});

			// Seed a non-returnable consumable (B443 must filter it out on refund without firing storno)
			// and a returnable prosthetic item (triggers savepoint failure so manual reconciliation is enqueued)
			await tx.insert(inventoryItems).values([
				{
					id: invItemId,
					organizationId: ORG_RECONCILE_ID,
					name: "Карпула тестовая",
					unit: "шт",
					currentQty: "0",
				},
				{
					id: returnableItemId,
					organizationId: ORG_RECONCILE_ID,
					name: "Абатмент титановый нераспечатанный",
					category: "prosthetics",
					unit: "шт",
					currentQty: "0",
				},
			]);

			// Seed a non-empty refund flow on the visit so revertTreatmentItemsOnFullRefundTx enters full-refund path
			await tx.insert(payments).values({
				organizationId: ORG_RECONCILE_ID,
				patientId,
				visitId,
				documentId: invId,
				amountKopecks: -100_000n,
				method: "cash",
				status: "refunded",
				paidAt: new Date(),
				clientMutationId: generateUuidV7(),
			});

			// Force storno savepoint failure via BEFORE INSERT trigger on inventory_transactions
			await tx.insert(inventoryTransactions).values({
				id: txDeductId,
				organizationId: ORG_RECONCILE_ID,
				itemId: invItemId,
				inventoryItemId: invItemId,
				visitId,
				transactionType: "auto_deduct",
				quantityChanged: "-1",
				qty: "-1",
			});

			await tx.execute(sql`
				CREATE OR REPLACE FUNCTION pg_temp.fail_b3_storno()
				RETURNS trigger AS $$
				BEGIN
					IF NEW.transaction_type = 'storno' THEN
						RAISE EXCEPTION 'Simulated inventory storno failure for B3-A savepoint test';
					END IF;
					RETURN NEW;
				END;
				$$ LANGUAGE plpgsql;
			`);
			await tx.execute(sql`
				DROP TRIGGER IF EXISTS trg_fail_b3_storno ON inventory_transactions;
			`);
			await tx.execute(sql`
				CREATE TRIGGER trg_fail_b3_storno
				BEFORE INSERT ON inventory_transactions
				FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_b3_storno();
			`);

			try {
				// Step A: ONLY non-returnable "Карпула тестовая" deducted -> B443 filters it out, so storno trigger never fires
				await revertTreatmentItemsOnFullRefundTx(tx, ORG_RECONCILE_ID, {
					invoiceId: invId,
					visitId,
				});
				const [afterNonReturnable] = await tx
					.select()
					.from(treatmentItems)
					.where(eq(treatmentItems.id, itemId));
				assert.equal(afterNonReturnable?.status, "approved");

				// Step B: Re-mark item completed and add a returnable item deduction -> storno trigger fires inside savepoint
				await tx
					.update(treatmentItems)
					.set({ status: "completed" })
					.where(eq(treatmentItems.id, itemId));
				await tx.insert(inventoryTransactions).values({
					id: txReturnableDeductId,
					organizationId: ORG_RECONCILE_ID,
					itemId: returnableItemId,
					inventoryItemId: returnableItemId,
					visitId,
					transactionType: "auto_deduct",
					quantityChanged: "-1",
					qty: "-1",
				});
				await revertTreatmentItemsOnFullRefundTx(tx, ORG_RECONCILE_ID, {
					invoiceId: invId,
					visitId,
				});
			} finally {
				await tx.execute(sql`DROP TRIGGER IF EXISTS trg_fail_b3_storno ON inventory_transactions;`);
			}

			// Treatment item still rolled back cleanly to approved!
			const [revertedItem] = await tx
				.select()
				.from(treatmentItems)
				.where(eq(treatmentItems.id, itemId));
			assert.equal(revertedItem?.status, "approved");
		});

		// Post-commit hook enqueued manual warehouse reconciliation task in system_background_jobs
		const jobs = await withSuperuserBypass(async (tx) =>
			tx
				.select()
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_RECONCILE_ID),
						eq(systemBackgroundJobs.taskName, "warehouse_manual_reconciliation"),
					),
				),
		);
		assert.equal(jobs.length, 1);
		assert.equal(jobs[0]?.queueName, "warehouse");
		assert.ok(ownerId);
	});

	test("6. FIN-6 LedgerIntegrityReconciler verifies clean lifecycle (discrepancies: []) and catches 100-kopeck desync", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_LEDGER_ID,
			name: "Ledger Integrity Clinic",
			ownerSlot: 70,
			doctorSlot: 71,
			patientSlot: 72,
		});

		// RBAC check: non-executive doctor gets 403
		const forbiddenRes = await app.inject({
			method: "GET",
			url: "/api/finance/reconciliation/integrity",
			headers: makeHeaders(ORG_LEDGER_ID, doctorId, "doctor"),
		});
		assert.equal(forbiddenRes.statusCode, 403);

		// Run clean lifecycle: open shift -> pay -> close shift
		const openRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: {
				...makeHeaders(ORG_LEDGER_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: { cashierFullName: "Кассир Сверка" },
		});
		assert.equal(openRes.statusCode, 200, openRes.body);

		const payRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: {
				...makeHeaders(ORG_LEDGER_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				patientId,
				amountRub: 2500,
				amountKopecks: 250_000,
				method: "cash",
				cashierFullName: "Кассир Сверка",
			},
		});
		assert.equal(payRes.statusCode, 200, payRes.body);

		const closeRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: {
				...makeHeaders(ORG_LEDGER_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: { countedCashRub: 2500 },
		});
		assert.equal(closeRes.statusCode, 200, closeRes.body);

		// Clean state check via HTTP endpoint (READ ONLY TX)
		const cleanRes = await app.inject({
			method: "GET",
			url: "/api/finance/reconciliation/integrity",
			headers: makeHeaders(ORG_LEDGER_ID, ownerId, "owner"),
		});
		assert.equal(cleanRes.statusCode, 200, cleanRes.body);
		const cleanData = JSON.parse(cleanRes.body).data;
		assert.equal(cleanData.ok, true);
		assert.deepEqual(cleanData.discrepancies, []);

		// Inject artificial 100-kopeck desync directly into main cashBox balance
		await withFixtureTenant(ORG_LEDGER_ID, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: sql`${cashBoxes.balanceKopecks} + 100`,
				})
				.where(and(eq(cashBoxes.organizationId, ORG_LEDGER_ID), eq(cashBoxes.type, "main")));
		});

		const desyncReport = await reconcileOrganizationLedgerIntegrity(ORG_LEDGER_ID);
		assert.equal(desyncReport.ok, false);
		const cashMismatch = desyncReport.discrepancies.find(
			(d) => d.code === "CASHBOX_BALANCE_MISMATCH" && d.deltaKopecks === 100,
		);
		assert.ok(cashMismatch, `Expected CASHBOX_BALANCE_MISMATCH with delta 100, got: ${JSON.stringify(desyncReport.discrepancies)}`);
	});

	test("7. Prior negative payroll debt carry-over + Family Wallet topup/debit/refund with patent->psn taxation & main-drawer guard", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_FAMILY_DEBT_ID,
			name: "Patent Family & CarryOver Clinic",
			taxationSystem: "patent",
			ownerSlot: 80,
			doctorSlot: 81,
			patientSlot: 82,
		});

		const familyId = fixtureUuid(TEST_NS, 83);
		const prevStmtId = fixtureUuid(TEST_NS, 84);
		const svcId = fixtureUuid(TEST_NS, 85);
		const apptId = fixtureUuid(TEST_NS, 86);
		const visitId = fixtureUuid(TEST_NS, 87);

		const boxes = await withFixtureTenant(ORG_FAMILY_DEBT_ID, async (tx) => {
			await tx.insert(familyGroups).values({
				id: familyId,
				organizationId: ORG_FAMILY_DEBT_ID,
				name: "Семья Тестовых",
				groupName: "Семья Тестовых",
				headPatientId: patientId,
				primaryPatientId: patientId,
				balance: "0.00",
				balanceKopecks: 0n,
			});

			// Seed negative finalized payroll statement (-50 000 kop = -500 RUB) in previous closed period
			await tx.insert(doctorPayrollStatements).values({
				id: prevStmtId,
				organizationId: ORG_FAMILY_DEBT_ID,
				doctorId,
				period: "2026-08",
				grossRevenueKopecks: 0n,
				netPayoutKopecks: -50_000n,
				negativeCarryOverKopecks: 50_000n,
				isFinalized: true,
			});

			await tx.insert(serviceCatalogItems).values({
				id: svcId,
				organizationId: ORG_FAMILY_DEBT_ID,
				title: "Консультация",
				code: "B01.001",
				category: "therapy",
				basePriceKopecks: 400_000n,
				priceKopecks: 400_000n,
			});
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_FAMILY_DEBT_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-10-18T09:00:00.000Z"),
				endsAt: new Date("2026-10-18T10:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_FAMILY_DEBT_ID,
				patientId,
				appointmentId: apptId,
				status: "signed",
				signedAt: new Date("2026-10-18T10:00:00.000Z"),
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_FAMILY_DEBT_ID,
				patientId,
				visitId,
				serviceId: svcId,
				title: "Консультация",
				quantity: "1",
				priceKopecks: 400_000n,
				unitPriceKopecks: 400_000n,
				status: "completed",
			});

			await tx.insert(payments).values({
				organizationId: ORG_FAMILY_DEBT_ID,
				patientId,
				visitId,
				amountKopecks: 400_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-10-18T10:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});

			const all = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, ORG_FAMILY_DEBT_ID));
			const mainBox = all.find((b) => b.type === "main");
			const cashlessBox = all.find((b) => b.type === "cashless");
			assert.ok(mainBox && cashlessBox);
			await tx.update(cashBoxes).set({ balanceKopecks: 1_000_000n }).where(eq(cashBoxes.id, mainBox.id));
			await tx.update(cashBoxes).set({ balanceKopecks: 1_000_000n }).where(eq(cashBoxes.id, cashlessBox.id));
			return { mainBox, cashlessBox };
		});

		// Verify client cannot erase prior negative debt via carryOverDebtKopecks=0
		const payrollRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_FAMILY_DEBT_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				categoryPercent: 25,
				carryOverDebtKopecks: 0,
				markPaid: false,
			},
		});
		assert.equal(payrollRes.statusCode, 200, payrollRes.body);
		const stmt = JSON.parse(payrollRes.body).statement;
		// Accrued 100 000, NDFL 13 000 -> net after tax 87 000.
		// Art. 137/138 Labor Code RF caps deduction for salaried employees at 20% = 17 400 kop:
		// payout = 87 000 - 17 400 = 69 600 kop, deferred carry-over = 50 000 - 17 400 = 32 600 kop.
		assert.equal(stmt.netPayoutKopecks, 69_600);
		assert.equal(stmt.penaltiesTotalKopecks, 17_400);
		assert.equal(stmt.laborCode137DeferredKopecks, 32_600);
		assert.equal(stmt.negativeCarryOverKopecks, 32_600);

		// Family Wallet lifecycle: topup 500 000 -> debit 200 000 -> block card refund from main -> refund 300 000 via cashless with psn taxationSystem
		const topup = await familyWalletService.topup({
			organizationId: ORG_FAMILY_DEBT_ID,
			familyGroupId: familyId,
			patientId,
			amountRub: 5000,
			amountKopecks: 500_000,
			method: "card",
			clientMutationId: generateUuidV7(),
		});
		assert.equal(topup.newBalanceKopecks, 500_000);

		const debit = await familyWalletService.debit({
			organizationId: ORG_FAMILY_DEBT_ID,
			familyGroupId: familyId,
			patientId,
			amountRub: 2000,
			amountKopecks: 200_000,
			clientMutationId: generateUuidV7(),
		});
		assert.equal(debit.newBalanceKopecks, 300_000);

		await assert.rejects(
			() =>
				familyWalletService.refund({
					organizationId: ORG_FAMILY_DEBT_ID,
					familyGroupId: familyId,
					patientId,
					amountRub: 3000,
					amountKopecks: 300_000,
					cashBoxId: boxes.mainBox.id,
					method: "card",
					clientMutationId: generateUuidV7(),
				}),
			(err: unknown) => err instanceof Error && err.message.includes("Безналичные возвраты"),
		);

		const famRefund = await familyWalletService.refund({
			organizationId: ORG_FAMILY_DEBT_ID,
			familyGroupId: familyId,
			patientId,
			amountRub: 3000,
			amountKopecks: 300_000,
			cashBoxId: boxes.cashlessBox.id,
			method: "card",
			clientMutationId: generateUuidV7(),
		});
		assert.equal(famRefund.newBalanceKopecks, 0);

		const [famQueue] = await withFixtureTenant(ORG_FAMILY_DEBT_ID, async (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.paymentId, famRefund.payment.id)),
		);
		assert.ok(famQueue && typeof famQueue.payloadJson === "object" && famQueue.payloadJson !== null);
		assert.equal(Reflect.get(famQueue.payloadJson, "tag1055_taxationSystem"), 32); // 54-FZ FFD 1.2 Tag 1055: 32 = PSN (Patent)

		const integrity = await reconcileOrganizationLedgerIntegrity(ORG_FAMILY_DEBT_ID);
		assert.equal(integrity.ok, true, JSON.stringify(integrity.discrepancies));
	});
});
