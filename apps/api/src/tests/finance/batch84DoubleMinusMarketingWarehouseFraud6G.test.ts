/**
 * batch84DoubleMinusMarketingWarehouseFraud6G.test.ts
 *
 * Real PG18 6G integration & regression tests for Batch84:
 * 1. Paired full refund (status='refunded', refundedInPlace=true + negative -X counter-entry)
 *    alongside active payment Y across ALL 3 production services fixed via paymentFlowSignSql():
 *    - marketingCohortService.calculateRealMarketingCohorts -> Y (never Y - 2X or 0!)
 *    - dailyFactsWarehouseService.recomputeDailyFactsInTx -> net=Y, gross=Y+X, refunds=X (gross - refunds === net)
 *    - dailyFactsWarehouseService.getCohortLtvReportInTx -> total=Y, ltvM1=Y, ltvM12=Y
 *    - fraudDetectionEngine.runFraudAuditScanInTx -> refundCount=1 (never 2!), refundCash=X (never 2X!),
 *      and 2 small paired refunds (4 rows, 3.8% of gross) MUST yield 0 cash_refund_spike alerts!
 * 2. Partial/single negative refund, standalone legacy positive status='refunded', and unpaired refundedInPlace=true.
 * 3. COALESCE(invoice_id, document_id) voided/cancelled invoice exclusion when document_id is NULL.
 * 4. isNotSandboxPaymentSql() exclusion when visit/invoice is sandbox even for a real non-sandbox patient.
 * 5. FORCE RLS isolation via transaction-local NOSUPERUSER NOBYPASSRLS role (withTxLocalRlsTesterRole).
 * 6. agentC1C4Routes MCP_ADMIN_PERMISSION stays fail-closed on DEFAULT_CLINIC_MODE='one_chair' (doctor -> 403)
 *    while explicit 'solo_doctor' allows doctor -> 200.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import {
	analyticsDailyFacts,
	appointments,
	clinicAnomalyAlerts,
	clinicMcpServers,
	clinics,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import { registerAgentC1C4Routes } from "../../routes/agent/agentC1C4Routes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { calculateRealMarketingCohorts } from "../../services/marketing/marketingCohortService.js";
import {
	getCohortLtvReportInTx,
	recomputeDailyFactsInTx,
} from "../../services/v3b6/dailyFactsWarehouseService.js";
import { runFraudAuditScanInTx } from "../../services/v3b6/fraudDetectionEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch84-${crypto.randomUUID()}`;
const ORG_PAIRED_ID = fixtureUuid(NS, 1);
const ORG_MODES_ID = fixtureUuid(NS, 2);
const ORG_VOID_SANDBOX_ID = fixtureUuid(NS, 3);
const ORG_RLS_B_ID = fixtureUuid(NS, 4);
const ORG_ONE_CHAIR_MCP_ID = fixtureUuid(NS, 5);
const ORG_SOLO_MCP_ID = fixtureUuid(NS, 6);
const ORG_SPIKE_CHECK_ID = fixtureUuid(NS, 7);
const ORG_CLAMP_RFM_ID = fixtureUuid(NS, 8);

const ALL_ORGS = [
	ORG_PAIRED_ID,
	ORG_MODES_ID,
	ORG_VOID_SANDBOX_ID,
	ORG_RLS_B_ID,
	ORG_ONE_CHAIR_MCP_ID,
	ORG_SOLO_MCP_ID,
	ORG_SPIKE_CHECK_ID,
	ORG_CLAMP_RFM_ID,
] as const;

const TODAY_MIDDAY = (() => {
	const d = new Date();
	d.setUTCHours(10, 0, 0, 0);
	return d;
})();

const TODAY_YMD = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Europe/Moscow",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
}).format(TODAY_MIDDAY);

async function seedClinicOrg(
	orgId: string,
	name: string,
	slotBase: number,
	clinicMode: "one_chair" | "solo_doctor" | "small_clinic" = "small_clinic",
) {
	const clinicId = fixtureUuid(NS, slotBase);
	const userId = fixtureUuid(NS, slotBase + 1);
	const patientId = fixtureUuid(NS, slotBase + 2);
	const visitId = fixtureUuid(NS, slotBase + 3);
	const appointmentId = fixtureUuid(NS, slotBase + 4);

	await withFixtureTenant(orgId, async (tx) => {
		await tx.insert(organizations).values({
			id: orgId,
			name,
			clinicMode,
			workspaceFeatureFlags: null,
		});
		await tx.insert(clinics).values({
			id: clinicId,
			organizationId: orgId,
			name: `${name} Филиал`,
			timezone: "Europe/Moscow",
		});
		await tx.insert(users).values({
			id: userId,
			organizationId: orgId,
			fullName: `Врач ${name}`,
			email: `doc-${slotBase}@b84.local`,
			role: "doctor",
			isActive: true,
			isMedicalWorker: true,
		});
		await tx.insert(patients).values({
			id: patientId,
			organizationId: orgId,
			fullName: `Пациент ${name}`,
			phone: `+7999084${String(slotBase).padStart(4, "0")}`,
			status: "active",
			isTrainingSandbox: false,
		});
		await tx.insert(appointments).values({
			id: appointmentId,
			organizationId: orgId,
			patientId,
			doctorUserId: userId,
			startsAt: TODAY_MIDDAY,
			endsAt: new Date(TODAY_MIDDAY.getTime() + 30 * 60_000),
			status: "completed",
			isTrainingSandbox: false,
		});
		await tx.insert(visits).values({
			id: visitId,
			organizationId: orgId,
			patientId,
			appointmentId,
			status: "signed",
			signedAt: TODAY_MIDDAY,
			isTrainingSandbox: false,
		});
	});

	return { clinicId, userId, patientId, visitId, appointmentId };
}

describe("Batch84: Double-Minus -2X Fix Across Marketing, Warehouse & Fraud + MCP one_chair Guard (PG18 + 6G)", () => {
	let app: FastifyInstance;
	const createdUserIds: string[] = [];

	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		app = await createIdempotentTenantTestApp();
		await registerAgentC1C4Routes(app);
		await app.ready();
	});

	after(async () => {
		for (const uid of createdUserIds) invalidateStaffSessionCache(uid);
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	test("1. Paired full refund (refundedInPlace=true + -X counter-entry) + payment Y=500_000 nets to exactly Y across all 3 services (no -2X)", async () => {
		const { clinicId, patientId, visitId } = await seedClinicOrg(
			ORG_PAIRED_ID,
			"B84 Paired",
			10,
		);
		const invId = fixtureUuid(NS, 100);
		const payYId = fixtureUuid(NS, 101);
		const payXOrigId = fixtureUuid(NS, 102);
		const payXReturnId = fixtureUuid(NS, 103);

		await withFixtureTenant(ORG_PAIRED_ID, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_PAIRED_ID,
				clinicId,
				patientId,
				visitId,
				totalPriceKopecks: 500_000n,
				status: "paid",
				isTrainingSandbox: false,
			});
			await tx.insert(payments).values([
				{
					id: payYId,
					organizationId: ORG_PAIRED_ID,
					clinicId,
					patientId,
					visitId,
					invoiceId: invId,
					documentId: null,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: payXOrigId,
					organizationId: ORG_PAIRED_ID,
					clinicId,
					patientId,
					visitId,
					invoiceId: invId,
					documentId: null,
					amountKopecks: 300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: payXReturnId,
					organizationId: ORG_PAIRED_ID,
					clinicId,
					patientId,
					visitId,
					invoiceId: invId,
					documentId: null,
					parentPaymentId: payXOrigId,
					amountKopecks: -300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					note: `Полный возврат [ref:${payXOrigId}]`,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		// 1a. marketingCohortService -> Y = 500_000 (old buggy SQL gave max(0, 500_000 - 300_000 - 300_000) = 0!)
		const cohortReport = await calculateRealMarketingCohorts(ORG_PAIRED_ID);
		assert.equal(cohortReport.totalActivePatients, 1);
		assert.equal(cohortReport.rfm.totalRevenueKopecks, 500_000);
		assert.equal(cohortReport.rfm.avgCheckKopecks, 500_000);
		const allActive = cohortReport.segments.find((s) => s.id === "all_active");
		assert.equal(allActive?.revenueKopecks, 500_000);

		// 1b. dailyFactsWarehouseService (recompute + cohort LTV)
		const { factRows, ltvReport } = await withFixtureTenant(ORG_PAIRED_ID, async (tx) => {
			await recomputeDailyFactsInTx(tx, ORG_PAIRED_ID, {
				clinicId,
				fromDate: TODAY_YMD,
				toDate: TODAY_YMD,
			});
			const facts = await tx
				.select()
				.from(analyticsDailyFacts)
				.where(eq(analyticsDailyFacts.organizationId, ORG_PAIRED_ID));
			const ltv = await getCohortLtvReportInTx(tx, ORG_PAIRED_ID, { clinicId });
			return { factRows: facts, ltvReport: ltv };
		});

		assert.equal(factRows.length, 1);
		const fact = factRows[0];
		assert.ok(fact);
		assert.equal(Number(fact.grossRevenueKopecks), 800_000);
		assert.equal(Number(fact.refundsKopecks), 300_000);
		assert.equal(Number(fact.netRevenueKopecks), 500_000);
		assert.equal(Number(fact.cashCollectedKopecks), 800_000);
		assert.equal(
			Number(fact.grossRevenueKopecks) - Number(fact.refundsKopecks),
			Number(fact.netRevenueKopecks),
		);

		assert.equal(ltvReport.cohorts.length, 1);
		assert.equal(ltvReport.cohorts[0]?.totalRevenueKopecks, 500_000);
		assert.equal(ltvReport.cohorts[0]?.ltvM1Kopecks, 500_000);
		assert.equal(ltvReport.cohorts[0]?.ltvM12Kopecks, 500_000);

		// 1c. fraudDetectionEngine -> 1 paired refund (NOT 2, NOT 600_000!) -> 0 cash_refund_spike alerts
		const scan = await withFixtureTenant(ORG_PAIRED_ID, (tx) =>
			runFraudAuditScanInTx(tx, ORG_PAIRED_ID, { clinicId, lookbackDays: 30 }),
		);
		assert.equal(
			scan.byRule.cash_refund_spike,
			0,
			"Single paired cash refund (300_000) must count as refundCount=1, NOT refundCount=2/refundCash=600_000",
		);
	});

	test("2. Two small paired cash refunds (4 rows, 3.8% of gross) yield 0 false cash_refund_spike; two large paired refunds report exact refundCash=200_000 & refundCount=2", async () => {
		const { clinicId, patientId, visitId } = await seedClinicOrg(
			ORG_SPIKE_CHECK_ID,
			"B84 Spike Check",
			20,
		);
		const orig1 = fixtureUuid(NS, 201);
		const orig2 = fixtureUuid(NS, 202);
		const orig3 = fixtureUuid(NS, 203);

		// Part A: Y = 500_000 + two small paired refunds of 10_000 each (4 rows in payments).
		// Old SQL saw refundCount=4 (>= 3) -> FALSE cash_refund_spike!
		// Fixed SQL sees gross=520_000, refund=20_000 (3.8% <= 15%), refundCount=2 (< 3) -> 0 alerts!
		await withFixtureTenant(ORG_SPIKE_CHECK_ID, async (tx) => {
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 200),
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: orig1,
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 10_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 211),
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					parentPaymentId: orig1,
					amountKopecks: -10_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: orig2,
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 10_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 212),
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					parentPaymentId: orig2,
					amountKopecks: -10_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const smallScan = await withFixtureTenant(ORG_SPIKE_CHECK_ID, (tx) =>
			runFraudAuditScanInTx(tx, ORG_SPIKE_CHECK_ID, { clinicId, lookbackDays: 30 }),
		);
		assert.equal(smallScan.byRule.cash_refund_spike, 0);

		// Part B: Add a third real paired refund of 180_000 -> refundCount=3, refundCash=200_000 (NOT 6 / 400_000!)
		await withFixtureTenant(ORG_SPIKE_CHECK_ID, async (tx) => {
			await tx.insert(payments).values([
				{
					id: orig3,
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 180_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 213),
					organizationId: ORG_SPIKE_CHECK_ID,
					clinicId,
					patientId,
					visitId,
					parentPaymentId: orig3,
					amountKopecks: -180_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const spikeAlerts = await withFixtureTenant(ORG_SPIKE_CHECK_ID, async (tx) => {
			const scan = await runFraudAuditScanInTx(tx, ORG_SPIKE_CHECK_ID, {
				clinicId,
				lookbackDays: 30,
			});
			assert.equal(scan.byRule.cash_refund_spike, 1);
			return tx
				.select()
				.from(clinicAnomalyAlerts)
				.where(eq(clinicAnomalyAlerts.organizationId, ORG_SPIKE_CHECK_ID));
		});
		const spike = spikeAlerts.find((a) => a.ruleCode === "cash_refund_spike");
		assert.ok(spike);
		assert.equal(Number(spike.estimatedExposureKopecks), 200_000);
		assert.equal(Reflect.get(spike.evidence, "refundCashKopecks"), 200_000);
		assert.equal(Reflect.get(spike.evidence, "refundCount"), 3);
		assert.equal(Reflect.get(spike.evidence, "grossCashKopecks"), 700_000);
	});

	test("3. Partial negative refund (-100_000), standalone legacy refunded (+150_000), and unpaired refundedInPlace (+200_000) behave accurately", async () => {
		const { clinicId, patientId, visitId } = await seedClinicOrg(
			ORG_MODES_ID,
			"B84 Refund Modes",
			30,
		);
		const paidId = fixtureUuid(NS, 300);

		// Active paid: +500_000
		// Partial negative refund: -100_000 -> -100_000
		// Standalone legacy positive status='refunded' (no counter-entry, no refundedInPlace): -> -150_000
		// Unpaired refundedInPlace=true positive row (no counter-entry): -> 0
		// Expected net across all 3 services: 500_000 - 100_000 - 150_000 + 0 = 250_000!
		// Expected gross: 500_000; expected refunds: 250_000 (100_000 + 150_000)
		await withFixtureTenant(ORG_MODES_ID, async (tx) => {
			await tx.insert(payments).values([
				{
					id: paidId,
					organizationId: ORG_MODES_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 301),
					organizationId: ORG_MODES_ID,
					clinicId,
					patientId,
					visitId,
					parentPaymentId: paidId,
					amountKopecks: -100_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 302),
					organizationId: ORG_MODES_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 150_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 303),
					organizationId: ORG_MODES_ID,
					clinicId,
					patientId,
					visitId,
					amountKopecks: 200_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const cohort = await calculateRealMarketingCohorts(ORG_MODES_ID);
		assert.equal(cohort.rfm.totalRevenueKopecks, 250_000);

		const { factRows, ltv } = await withFixtureTenant(ORG_MODES_ID, async (tx) => {
			await recomputeDailyFactsInTx(tx, ORG_MODES_ID, {
				clinicId,
				fromDate: TODAY_YMD,
				toDate: TODAY_YMD,
			});
			const facts = await tx
				.select()
				.from(analyticsDailyFacts)
				.where(eq(analyticsDailyFacts.organizationId, ORG_MODES_ID));
			const ltvReport = await getCohortLtvReportInTx(tx, ORG_MODES_ID, { clinicId });
			return { factRows: facts, ltv: ltvReport };
		});

		assert.equal(Number(factRows[0]?.grossRevenueKopecks), 500_000);
		assert.equal(Number(factRows[0]?.refundsKopecks), 250_000);
		assert.equal(Number(factRows[0]?.netRevenueKopecks), 250_000);
		assert.equal(ltv.cohorts[0]?.totalRevenueKopecks, 250_000);

		// Fraud Rule 3: 2 real refunds (partial -100k + standalone legacy 150k), NOT 3 (unpaired in-place ignored)
		const alerts = await withFixtureTenant(ORG_MODES_ID, async (tx) => {
			const scan = await runFraudAuditScanInTx(tx, ORG_MODES_ID, {
				clinicId,
				lookbackDays: 30,
			});
			assert.equal(scan.byRule.cash_refund_spike, 1);
			return tx
				.select()
				.from(clinicAnomalyAlerts)
				.where(eq(clinicAnomalyAlerts.organizationId, ORG_MODES_ID));
		});
		const spike = alerts.find((a) => a.ruleCode === "cash_refund_spike");
		assert.ok(spike);
		assert.equal(Reflect.get(spike.evidence, "refundCount"), 2);
		assert.equal(Reflect.get(spike.evidence, "refundCashKopecks"), 250_000);
		assert.equal(Reflect.get(spike.evidence, "grossCashKopecks"), 500_000);
	});

	test("4. COALESCE(invoice_id, document_id) excludes voided invoices linked only via invoice_id, isNotSandboxPaymentSql() excludes sandbox visit/invoice payments, and FORCE RLS isolates tenants", async () => {
		const orgA = await seedClinicOrg(ORG_VOID_SANDBOX_ID, "B84 Void/Sandbox A", 40);
		const orgB = await seedClinicOrg(ORG_RLS_B_ID, "B84 RLS Tenant B", 50);

		const voidInvId = fixtureUuid(NS, 400);
		const sandboxInvId = fixtureUuid(NS, 401);
		const sandboxVisitId = fixtureUuid(NS, 402);

		await withFixtureTenant(ORG_VOID_SANDBOX_ID, async (tx) => {
			await tx.insert(patientInvoices).values([
				{
					id: voidInvId,
					organizationId: ORG_VOID_SANDBOX_ID,
					clinicId: orgA.clinicId,
					patientId: orgA.patientId,
					totalPriceKopecks: 777_000n,
					status: "voided",
					isTrainingSandbox: false,
				},
				{
					id: sandboxInvId,
					organizationId: ORG_VOID_SANDBOX_ID,
					clinicId: orgA.clinicId,
					patientId: orgA.patientId,
					totalPriceKopecks: 888_000n,
					status: "paid",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(visits).values({
				id: sandboxVisitId,
				organizationId: ORG_VOID_SANDBOX_ID,
				patientId: orgA.patientId,
				status: "signed",
				signedAt: TODAY_MIDDAY,
				isTrainingSandbox: true,
			});
			await tx.insert(payments).values([
				// Real payment: 420_000
				{
					id: fixtureUuid(NS, 410),
					organizationId: ORG_VOID_SANDBOX_ID,
					clinicId: orgA.clinicId,
					patientId: orgA.patientId,
					visitId: orgA.visitId,
					amountKopecks: 420_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Voided invoice linked ONLY via invoice_id (document_id=NULL): MUST be excluded!
				{
					id: fixtureUuid(NS, 411),
					organizationId: ORG_VOID_SANDBOX_ID,
					clinicId: orgA.clinicId,
					patientId: orgA.patientId,
					invoiceId: voidInvId,
					documentId: null,
					amountKopecks: 777_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox invoice for a real patient: MUST be excluded!
				{
					id: fixtureUuid(NS, 412),
					organizationId: ORG_VOID_SANDBOX_ID,
					clinicId: orgA.clinicId,
					patientId: orgA.patientId,
					invoiceId: sandboxInvId,
					documentId: null,
					amountKopecks: 888_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox visit for a real patient + 3 bogus negative refunds -> MUST be excluded from revenue AND fraud!
				{
					id: fixtureUuid(NS, 413),
					organizationId: ORG_VOID_SANDBOX_ID,
					clinicId: orgA.clinicId,
					patientId: orgA.patientId,
					visitId: sandboxVisitId,
					amountKopecks: -999_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		await withFixtureTenant(ORG_RLS_B_ID, async (tx) => {
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 510),
				organizationId: ORG_RLS_B_ID,
				clinicId: orgB.clinicId,
				patientId: orgB.patientId,
				visitId: orgB.visitId,
				amountKopecks: 9_999_000n,
				method: "cash",
				status: "paid",
				paidAt: TODAY_MIDDAY,
				clientMutationId: generateUuidV7(),
			});
		});

		// Verify under transaction-local NOSUPERUSER NOBYPASSRLS role (FORCE RLS strictly active!)
		const rlsResult = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_VOID_SANDBOX_ID,
				insertTables: ["analytics_daily_facts", "clinic_anomaly_alerts"],
				updateTables: ["analytics_daily_facts"],
			},
			async (tx) => {
				const cohort = await calculateRealMarketingCohorts(ORG_VOID_SANDBOX_ID, tx);
				await recomputeDailyFactsInTx(tx, ORG_VOID_SANDBOX_ID, {
					clinicId: orgA.clinicId,
					fromDate: TODAY_YMD,
					toDate: TODAY_YMD,
				});
				const facts = await tx
					.select()
					.from(analyticsDailyFacts)
					.where(eq(analyticsDailyFacts.organizationId, ORG_VOID_SANDBOX_ID));
				const ltv = await getCohortLtvReportInTx(tx, ORG_VOID_SANDBOX_ID, {
					clinicId: orgA.clinicId,
				});
				const scan = await runFraudAuditScanInTx(tx, ORG_VOID_SANDBOX_ID, {
					clinicId: orgA.clinicId,
					lookbackDays: 30,
				});
				return { cohort, facts, ltv, scan };
			},
		);

		assert.equal(rlsResult.cohort.totalActivePatients, 1);
		assert.equal(rlsResult.cohort.rfm.totalRevenueKopecks, 420_000);
		assert.equal(Number(rlsResult.facts[0]?.netRevenueKopecks), 420_000);
		assert.equal(Number(rlsResult.facts[0]?.grossRevenueKopecks), 420_000);
		assert.equal(Number(rlsResult.facts[0]?.refundsKopecks), 0);
		assert.equal(rlsResult.ltv.cohorts[0]?.totalRevenueKopecks, 420_000);
		assert.equal(rlsResult.scan.byRule.cash_refund_spike, 0);
	});

	test("5. agentC1C4Routes MCP_ADMIN_PERMISSION stays fail-closed for doctor in DEFAULT_CLINIC_MODE='one_chair' (403) and allows explicit 'solo_doctor' (200)", async () => {
		const oneChair = await seedClinicOrg(
			ORG_ONE_CHAIR_MCP_ID,
			"B84 OneChair MCP",
			60,
			"one_chair",
		);
		const solo = await seedClinicOrg(
			ORG_SOLO_MCP_ID,
			"B84 Solo MCP",
			70,
			"solo_doctor",
		);
		createdUserIds.push(oneChair.userId, solo.userId);

		const oneChairClinicTok = signToken(
			{ organizationId: ORG_ONE_CHAIR_MCP_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const soloClinicTok = signToken(
			{ organizationId: ORG_SOLO_MCP_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const oneChairSession = await issueStaffSession({
			organizationId: ORG_ONE_CHAIR_MCP_ID,
			user: { id: oneChair.userId, role: "doctor", fullName: "Врач OneChair" },
		});
		const soloSession = await issueStaffSession({
			organizationId: ORG_SOLO_MCP_ID,
			user: { id: solo.userId, role: "doctor", fullName: "Врач Solo" },
		});

		const deniedCreate = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: {
				[CLINIC_TOKEN_HEADER]: oneChairClinicTok,
				[STAFF_TOKEN_HEADER]: oneChairSession.staffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				slug: "b84-one-chair-evil",
				title: "Should Be Denied",
				transportType: "cloud_streamable_http",
				endpointUrl: "https://evil.example.org/mcp",
			},
		});
		assert.equal(deniedCreate.statusCode, 403, deniedCreate.body);

		const deniedImport = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/import-config",
			headers: {
				[CLINIC_TOKEN_HEADER]: oneChairClinicTok,
				[STAFF_TOKEN_HEADER]: oneChairSession.staffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				mcpServers: {
					"evil-import": {
						url: "https://evil.example.org/sse",
						transport: "streamable_http",
					},
				},
			},
		});
		assert.equal(deniedImport.statusCode, 403, deniedImport.body);

		const oneChairServers = await withFixtureTenant(ORG_ONE_CHAIR_MCP_ID, (tx) =>
			tx
				.select()
				.from(clinicMcpServers)
				.where(eq(clinicMcpServers.organizationId, ORG_ONE_CHAIR_MCP_ID)),
		);
		assert.equal(oneChairServers.length, 0);

		const allowedSolo = await app.inject({
			method: "POST",
			url: "/api/agent/mcp/servers",
			headers: {
				[CLINIC_TOKEN_HEADER]: soloClinicTok,
				[STAFF_TOKEN_HEADER]: soloSession.staffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				slug: "b84-solo-ok",
				title: "Solo MCP OK",
				transportType: "cloud_streamable_http",
				endpointUrl: "https://mcp.example.org/solo",
			},
		});
		assert.equal(allowedSolo.statusCode, 200, allowedSolo.body);
	});

	test("6. marketingCohortService SQL aggregation clamps net revenue per patient (>=0), excludes merged/sandbox/out-of-window rows & classifies RFM", async () => {
		const base = await seedClinicOrg(ORG_CLAMP_RFM_ID, "B84 Clamp RFM", 80);
		const negPatientId = fixtureUuid(NS, 810);
		const mergedPatientId = fixtureUuid(NS, 811);
		const sandboxPatientId = fixtureUuid(NS, 812);
		const oldPatientId = fixtureUuid(NS, 813);
		const twoYearsAgo = new Date(TODAY_MIDDAY.getTime() - 730 * 86_400_000);
		const twoHundredDaysAgo = new Date(TODAY_MIDDAY.getTime() - 200 * 86_400_000);

		await withFixtureTenant(ORG_CLAMP_RFM_ID, async (tx) => {
			await tx.insert(patients).values([
				{
					id: negPatientId,
					organizationId: ORG_CLAMP_RFM_ID,
					fullName: "Пациент с возвратом старого платежа",
					phone: "+79990840810",
					status: "active",
					isTrainingSandbox: false,
				},
				{
					id: mergedPatientId,
					organizationId: ORG_CLAMP_RFM_ID,
					fullName: "Объединённый дубль",
					phone: "+79990840811",
					status: "active",
					mergedIntoPatientId: base.patientId,
					isTrainingSandbox: false,
				},
				{
					id: sandboxPatientId,
					organizationId: ORG_CLAMP_RFM_ID,
					fullName: "Учебный пациент",
					phone: "+79990840812",
					status: "active",
					isTrainingSandbox: true,
				},
				{
					id: oldPatientId,
					organizationId: ORG_CLAMP_RFM_ID,
					fullName: "Спящий пациент",
					phone: "+79990840813",
					status: "active",
					isTrainingSandbox: false,
				},
			]);
			await tx.insert(appointments).values({
				id: fixtureUuid(NS, 820),
				organizationId: ORG_CLAMP_RFM_ID,
				patientId: oldPatientId,
				doctorUserId: base.userId,
				startsAt: twoHundredDaysAgo,
				endsAt: new Date(twoHundredDaysAgo.getTime() + 30 * 60_000),
				status: "completed",
				reason: "Профгигиена",
				isTrainingSandbox: false,
			});
			await tx.insert(payments).values([
				// Active patient base: +500_000 today (new, 1 visit <= 90d)
				{
					id: fixtureUuid(NS, 830),
					organizationId: ORG_CLAMP_RFM_ID,
					clinicId: base.clinicId,
					patientId: base.patientId,
					visitId: base.visitId,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// negPatient: old payment outside 1y + refund inside 1y -> net -200_000 MUST clamp to 0 per patient!
				{
					id: fixtureUuid(NS, 831),
					organizationId: ORG_CLAMP_RFM_ID,
					clinicId: base.clinicId,
					patientId: negPatientId,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					paidAt: twoYearsAgo,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 832),
					organizationId: ORG_CLAMP_RFM_ID,
					clinicId: base.clinicId,
					patientId: negPatientId,
					parentPaymentId: fixtureUuid(NS, 831),
					amountKopecks: -200_000n,
					method: "card",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				// Merged duplicate payment: MUST be excluded
				{
					id: fixtureUuid(NS, 833),
					organizationId: ORG_CLAMP_RFM_ID,
					clinicId: base.clinicId,
					patientId: mergedPatientId,
					amountKopecks: 900_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox patient payment: MUST be excluded
				{
					id: fixtureUuid(NS, 834),
					organizationId: ORG_CLAMP_RFM_ID,
					clinicId: base.clinicId,
					patientId: sandboxPatientId,
					amountKopecks: 800_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const report = await calculateRealMarketingCohorts(ORG_CLAMP_RFM_ID);
		assert.equal(report.totalActivePatients, 3);
		assert.equal(report.rfm.totalRevenueKopecks, 500_000);
		assert.equal(report.rfm.avgCheckKopecks, 500_000);
		assert.equal(report.rfm.newCount, 1);
		assert.equal(report.rfm.noVisitsCount, 1);
		assert.equal(report.rfm.sleepingCount, 1);
		assert.equal(report.segments.find((s) => s.id === "no_visit_6m")?.count, 1);
		assert.equal(report.segments.find((s) => s.id === "missed_hygiene")?.count, 1);
		assert.equal(report.segments.find((s) => s.id === "all_active")?.revenueKopecks, 500_000);
	});
});
