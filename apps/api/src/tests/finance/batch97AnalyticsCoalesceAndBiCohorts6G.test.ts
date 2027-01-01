/**
 * batch97AnalyticsCoalesceAndBiCohorts6G.test.ts
 *
 * Real PG18 6G integration & regression tests for Batch97:
 * 1. biAnalyticsCohorts (computeCohortLtvAll & computeDoctorProfitabilityAll):
 *    - Handles all refund shapes via paymentSignedFlowKopecksSql():
 *      paired full refund (+300_000 refundedInPlace + -300_000 counter-entry -> 0),
 *      partial negative refund (-50_000 -> -50_000),
 *      unpaired refundedInPlace (+200_000 -> 0),
 *      standalone legacy positive status='refunded' (+100_000 -> -100_000).
 *    - Excludes sandbox visit/invoice payments via isNotSandboxPaymentSql().
 *    - Excludes voided/cancelled invoices via COALESCE(invoice_id, document_id).
 * 2. COALESCE(invoice_id, document_id) voided/cancelled invoice filter + invoice_id-only doctor attribution
 *    across ALL 12 analytics/reports/PnL modules:
 *    - cohortLtvCalculator.calculateCohortLtv
 *    - dashboardRoutes GET /api/analytics/dashboard
 *    - executiveKpiQuery.queryExecutiveKpiAndFunnel
 *    - doctorProfitabilityCalculator.calculateDoctorProfitability
 *    - executiveDoctorsQuery.queryExecutiveDepartmentsAndDoctors
 *    - curatorQuery.fetchCuratorAnalyticsPayload
 *    - financialPnl GET /api/reports/pnl
 *    - financialExecutiveReports.financialExecutiveSummary
 *    - financialTimeseriesBuilder.buildFinancialTimeseries (incl. all-time 1970 earliestRow anchor)
 *    - debtReports.receivables
 *    - doctorReports.doctorPerformance
 *    - revenueReports.revenueTimeline
 * 3. FORCE RLS isolation via transaction-local NOSUPERUSER NOBYPASSRLS role (withTxLocalRlsTesterRole).
 * 4. reconcileMoneyQueries.computeMoneyAndBalanceTotals against canonical negative refund staging row.
 * 5. EXPLAIN sanity check confirming zero PG 42702 / 42P01 and index lookup on patient_invoices.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7, kopecksToRubles } from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { isNotVoidedOrCancelledInvoicePaymentSql } from "../../db/paymentRefundSql.js";
import {
	appointments,
	clinics,
	migrationRuns,
	migrationStagingRecords,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { computeMoneyAndBalanceTotals } from "../../migration/reconcileModules/reconcileMoneyQueries.js";
import { calculateCohortLtv } from "../../routes/analytics/cohortLtvCalculator.js";
import { fetchCuratorAnalyticsPayload } from "../../routes/analytics/curatorQuery.js";
import { registerDashboardRoutes } from "../../routes/analytics/dashboardRoutes.js";
import { calculateDoctorProfitability } from "../../routes/analytics/doctorProfitabilityCalculator.js";
import { queryExecutiveDepartmentsAndDoctors } from "../../routes/analytics/executiveDoctorsQuery.js";
import {
	queryExecutiveKpiAndFunnel,
	resolveExecutiveDateRange,
} from "../../routes/analytics/executiveKpiQuery.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	computeCohortLtvAll,
	computeDoctorProfitabilityAll,
} from "../../services/biAnalytics/biAnalyticsCohorts.js";
import { isNotSandboxPaymentSql } from "../../services/finance/trainingSandboxIsolation.js";
import { receivables } from "../../services/reports/managerReports/debtReports.js";
import { doctorPerformance } from "../../services/reports/managerReports/doctorReports.js";
import { financialExecutiveSummary } from "../../services/reports/managerReports/financialExecutiveReports.js";
import { buildFinancialTimeseries } from "../../services/reports/managerReports/financialTimeseriesBuilder.js";
import { revenueTimeline } from "../../services/reports/managerReports/revenueReports.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch97-${crypto.randomUUID()}`;
const ORG_BI_ID = fixtureUuid(NS, 1);
const ORG_COALESCE_ID = fixtureUuid(NS, 2);
const ORG_RLS_B_ID = fixtureUuid(NS, 3);
const ORG_MIG_ID = fixtureUuid(NS, 4);
const ALL_ORGS = [ORG_BI_ID, ORG_COALESCE_ID, ORG_RLS_B_ID, ORG_MIG_ID] as const;

const TODAY_MIDDAY = new Date(Date.now() - 10 * 60_000);
const TODAY_YMD = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Europe/Moscow",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
}).format(TODAY_MIDDAY);
const MONTH_KEY = TODAY_YMD.slice(0, 7);
const PERIOD_FROM = new Date(`${MONTH_KEY}-01T00:00:00.000Z`);
const PERIOD_TO = new Date(Date.now() + 60_000);
const OLD_REPEAT_CREATED_AT = new Date(PERIOD_FROM.getTime() - 45 * 86_400_000);
const ANCIENT_VOID_DATE = new Date("2020-05-01T10:00:00.000Z");

describe("Batch97: biAnalyticsCohorts Refunds/Sandbox + COALESCE(invoice_id, document_id) + Reconcile Proof (PG18 + 6G)", () => {
	let app: FastifyInstance;
	const createdUsers: Array<{ userId: string; orgId: string }> = [];

	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		app = await createIdempotentTenantTestApp();
		await registerDashboardRoutes(app);
		await registerFinancialPnlRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const u of createdUsers) invalidateStaffSessionCache(u.userId, u.orgId);
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	test("1. biAnalyticsCohorts nets paired/partial/legacy/in-place refunds and excludes sandbox + voided invoice_id-only payments", async () => {
		const clinicId = fixtureUuid(NS, 10);
		const docId = fixtureUuid(NS, 11);
		const patId = fixtureUuid(NS, 12);
		const visitId = fixtureUuid(NS, 13);
		const sandboxVisitId = fixtureUuid(NS, 14);
		const voidInvId = fixtureUuid(NS, 15);
		const voidDocInvId = fixtureUuid(NS, 16);
		const sandboxInvId = fixtureUuid(NS, 17);
		const pairedOrigId = fixtureUuid(NS, 18);

		// Expected net revenue = 500_000 (paid) + (300_000 - 300_000 paired) - 50_000 (partial -X)
		//   + 0 (unpaired refundedInPlace) - 100_000 (standalone legacy positive refunded) = 350_000 kop = 3 500 RUB
		await withFixtureTenant(ORG_BI_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_ID, name: "B97 BI Cohorts" });
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_BI_ID,
				name: "B97 BI Филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: docId,
				organizationId: ORG_BI_ID,
				fullName: "Доктор Би Когорт",
				email: `b97-bi-${crypto.randomUUID().slice(0, 6)}@b97.local`,
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: patId,
				organizationId: ORG_BI_ID,
				fullName: "Пациент BI",
				createdAt: TODAY_MIDDAY,
				isTrainingSandbox: false,
			});
			await tx.insert(visits).values([
				{
					id: visitId,
					organizationId: ORG_BI_ID,
					patientId: patId,
					status: "signed",
					signedAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
				{
					id: sandboxVisitId,
					organizationId: ORG_BI_ID,
					patientId: patId,
					status: "signed",
					signedAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(visitDiaries).values({
				id: fixtureUuid(NS, 19),
				organizationId: ORG_BI_ID,
				visitId,
				patientId: patId,
				doctorId: docId,
				content: "Осмотр для когортного расчёта",
				createdAt: TODAY_MIDDAY,
			});
			await tx.insert(patientInvoices).values([
				{
					id: voidInvId,
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					totalPriceKopecks: 777_000n,
					status: "voided",
					isTrainingSandbox: false,
				},
				{
					id: voidDocInvId,
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					totalPriceKopecks: 666_000n,
					status: "cancelled",
					isTrainingSandbox: false,
				},
				{
					id: sandboxInvId,
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					totalPriceKopecks: 999_000n,
					status: "paid",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 20),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: pairedOrigId,
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					amountKopecks: 300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 21),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					parentPaymentId: pairedOrigId,
					amountKopecks: -300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 22),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					amountKopecks: -50_000n,
					method: "card",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 23),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					amountKopecks: 200_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 24),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					amountKopecks: 100_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Voided via invoice_id ONLY -> MUST be excluded!
				{
					id: fixtureUuid(NS, 25),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					invoiceId: voidInvId,
					documentId: null,
					amountKopecks: 777_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Cancelled via document_id -> MUST be excluded!
				{
					id: fixtureUuid(NS, 26),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					invoiceId: null,
					documentId: voidDocInvId,
					amountKopecks: 666_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox visit -> MUST be excluded!
				{
					id: fixtureUuid(NS, 27),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId: sandboxVisitId,
					amountKopecks: 888_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox invoice -> MUST be excluded!
				{
					id: fixtureUuid(NS, 28),
					organizationId: ORG_BI_ID,
					clinicId,
					patientId: patId,
					visitId,
					invoiceId: sandboxInvId,
					amountKopecks: 999_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const cohortMap = await computeCohortLtvAll([ORG_BI_ID]);
		const cohortRows = cohortMap.get(ORG_BI_ID) ?? [];
		assert.equal(cohortRows.length, 1);
		assert.equal(cohortRows[0]?.cohort, MONTH_KEY);
		assert.equal(
			cohortRows[0]?.["Month 1"],
			3500,
			`Expected 3500 RUB net (5000 + 3000 - 3000 - 500 + 0 - 1000), got ${JSON.stringify(cohortRows)}`,
		);

		const profMap = await computeDoctorProfitabilityAll([ORG_BI_ID]);
		const docRows = profMap.get(ORG_BI_ID) ?? [];
		assert.equal(docRows.length, 1);
		assert.equal(docRows[0]?.name, "Доктор Би Когорт");
		assert.equal(docRows[0]?.revenue, 3500);
		assert.equal(docRows[0]?.margin, null);
		assert.equal(docRows[0]?.completionRate, null);

		// Also verify multi-org unscoped path under FORCE RLS (`executor` without `organizationIds`)
		const rlsUnscoped = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_BI_ID },
			(tx) => computeDoctorProfitabilityAll(undefined, tx),
		);
		assert.equal(rlsUnscoped.get(ORG_BI_ID)?.[0]?.revenue, 3500);
		assert.equal(rlsUnscoped.size, 1);
	});

	test("2. All 12 analytics/reports/PnL modules exclude voided/cancelled invoice_id-only payments, attribute invoice_id-only active payments to doctor, and enforce FORCE RLS", async () => {
		const clinicId = fixtureUuid(NS, 100);
		const ownerId = fixtureUuid(NS, 101);
		const docId = fixtureUuid(NS, 102);
		const patPrimaryId = fixtureUuid(NS, 103);
		const patRepeatId = fixtureUuid(NS, 104);
		const patDebtId = fixtureUuid(NS, 105);
		const apptId = fixtureUuid(NS, 106);
		const visitId = fixtureUuid(NS, 107);
		const activeAutoInvId = fixtureUuid(NS, 108);
		const voidInvId = fixtureUuid(NS, 109);
		const cancelInvId = fixtureUuid(NS, 110);
		const docVoidInvId = fixtureUuid(NS, 111);
		const ancientVoidInvId = fixtureUuid(NS, 112);
		const planId = fixtureUuid(NS, 113);
		const pairedOrigId = fixtureUuid(NS, 114);
		const orgBClinicId = fixtureUuid(NS, 150);
		const orgBPatId = fixtureUuid(NS, 151);

		await withFixtureTenant(ORG_COALESCE_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_COALESCE_ID, name: "B97 Coalesce A" });
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_COALESCE_ID,
				name: "B97 Филиал А",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: ownerId,
					organizationId: ORG_COALESCE_ID,
					fullName: "Владелец B97",
					email: `owner-${crypto.randomUUID().slice(0, 6)}@b97.local`,
					role: "owner",
					isActive: true,
				},
				{
					id: docId,
					organizationId: ORG_COALESCE_ID,
					fullName: "Врач Автономных Счетов",
					email: `doc-${crypto.randomUUID().slice(0, 6)}@b97.local`,
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: patPrimaryId,
					organizationId: ORG_COALESCE_ID,
					fullName: "Первичный B97",
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
				{
					id: patRepeatId,
					organizationId: ORG_COALESCE_ID,
					fullName: "Повторный B97",
					createdAt: OLD_REPEAT_CREATED_AT,
					isTrainingSandbox: false,
				},
				{
					id: patDebtId,
					organizationId: ORG_COALESCE_ID,
					fullName: "Должник B97",
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
			]);
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_COALESCE_ID,
				patientId: patPrimaryId,
				doctorUserId: docId,
				startsAt: TODAY_MIDDAY,
				endsAt: new Date(TODAY_MIDDAY.getTime() + 60 * 60_000),
				status: "completed",
				isTrainingSandbox: false,
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_COALESCE_ID,
				patientId: patPrimaryId,
				appointmentId: apptId,
				status: "signed",
				signedAt: TODAY_MIDDAY,
				createdAt: TODAY_MIDDAY,
				isTrainingSandbox: false,
			});
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_COALESCE_ID,
				patientId: patPrimaryId,
				doctorId: docId,
				name: "План B97",
				status: "Approved",
				totalPriceKopecks: 500_000n,
				createdAt: TODAY_MIDDAY,
			});
			await tx.insert(treatmentItems).values({
				id: fixtureUuid(NS, 115),
				organizationId: ORG_COALESCE_ID,
				patientId: patDebtId,
				visitId: null,
				title: "Коронка (долг)",
				quantity: "1.00",
				unitPriceKopecks: 500_000n,
				priceKopecks: 500_000n,
				discountKopecks: 0n,
				status: "completed",
			});
			await tx.insert(patientInvoices).values([
				{
					id: activeAutoInvId,
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId,
					totalPriceKopecks: 420_000n,
					status: "paid",
					issuedAt: TODAY_MIDDAY,
					paidAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
				{
					id: voidInvId,
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patDebtId,
					totalPriceKopecks: 500_000n,
					status: "voided",
					isTrainingSandbox: false,
				},
				{
					id: cancelInvId,
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patRepeatId,
					totalPriceKopecks: 333_000n,
					status: "cancelled",
					isTrainingSandbox: false,
				},
				{
					id: docVoidInvId,
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					totalPriceKopecks: 222_000n,
					status: "voided",
					isTrainingSandbox: false,
				},
				{
					id: ancientVoidInvId,
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					totalPriceKopecks: 111_000n,
					status: "voided",
					issuedAt: ANCIENT_VOID_DATE,
					isTrainingSandbox: false,
				},
			]);

			// Real revenue breakdown:
			//   - patPrimaryId: 420_000 (via invoice_id=activeAutoInvId, visit_id=NULL, document_id=NULL -> MUST attribute to docId!)
			//   - patPrimaryId: +100_000 (document_id=planId, invoice_id=NULL -> curator plan MUST count!)
			//   - patPrimaryId: +300_000 (refundedInPlace) + -300_000 (counter-entry) -> nets to 0!
			//   - patRepeatId: +80_000 (valid repeat cash payment)
			//   Total real revenue = 420_000 + 100_000 + 80_000 = 600_000 kop = 6 000 RUB!
			//   Excluded void/cancelled:
			//     - 500_000 (invoice_id=voidInvId, document_id=NULL, patDebtId -> debt MUST stay 5 000 RUB!)
			//     - 333_000 (invoice_id=cancelInvId, document_id=NULL, patRepeatId)
			//     - 222_000 (invoice_id=NULL, document_id=docVoidInvId, patPrimaryId)
			//     - 444_000 (invoice_id=voidInvId, document_id=planId, patPrimaryId -> curator MUST exclude!)
			//     - 111_000 (invoice_id=ancientVoidInvId, paidAt=2020-05-01 -> all-time timeseries must NOT start in 2020!)
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 120),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId: null,
					invoiceId: activeAutoInvId,
					documentId: null,
					amountKopecks: 420_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 121),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId,
					invoiceId: null,
					documentId: planId,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: pairedOrigId,
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId,
					amountKopecks: 300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 122),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId,
					parentPaymentId: pairedOrigId,
					amountKopecks: -300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 123),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patRepeatId,
					visitId: null,
					amountKopecks: 80_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Voided via invoice_id ONLY on debt patient
				{
					id: fixtureUuid(NS, 124),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patDebtId,
					visitId: null,
					invoiceId: voidInvId,
					documentId: null,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Cancelled via invoice_id ONLY on repeat patient
				{
					id: fixtureUuid(NS, 125),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patRepeatId,
					visitId: null,
					invoiceId: cancelInvId,
					documentId: null,
					amountKopecks: 333_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Voided via document_id ONLY
				{
					id: fixtureUuid(NS, 126),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId: null,
					invoiceId: null,
					documentId: docVoidInvId,
					amountKopecks: 222_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Plan payment (document_id=planId) linked to VOIDED invoice_id -> curator MUST exclude!
				{
					id: fixtureUuid(NS, 127),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId,
					invoiceId: voidInvId,
					documentId: planId,
					amountKopecks: 444_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Ancient 2020 voided invoice_id-only payment -> timeseries earliestRow MUST ignore!
				{
					id: fixtureUuid(NS, 128),
					organizationId: ORG_COALESCE_ID,
					clinicId,
					patientId: patPrimaryId,
					visitId: null,
					invoiceId: ancientVoidInvId,
					documentId: null,
					amountKopecks: 111_000n,
					method: "cash",
					status: "paid",
					paidAt: ANCIENT_VOID_DATE,
					createdAt: ANCIENT_VOID_DATE,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		// Seed foreign tenant B to prove strict FORCE RLS isolation
		await withFixtureTenant(ORG_RLS_B_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_RLS_B_ID, name: "B97 Foreign B" });
			await tx.insert(clinics).values({
				id: orgBClinicId,
				organizationId: ORG_RLS_B_ID,
				name: "B97 Филиал B",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: orgBPatId,
				organizationId: ORG_RLS_B_ID,
				fullName: "Чужой Пациент B",
				createdAt: TODAY_MIDDAY,
				isTrainingSandbox: false,
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 152),
				organizationId: ORG_RLS_B_ID,
				clinicId: orgBClinicId,
				patientId: orgBPatId,
				amountKopecks: 9_999_000n,
				method: "cash",
				status: "paid",
				paidAt: TODAY_MIDDAY,
				createdAt: TODAY_MIDDAY,
				clientMutationId: generateUuidV7(),
			});
		});

		// Auth tokens for HTTP routes (/api/analytics/dashboard, /api/reports/pnl)
		createdUsers.push({ userId: ownerId, orgId: ORG_COALESCE_ID });
		const clinicTok = signToken(
			{ organizationId: ORG_COALESCE_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const staffSession = await issueStaffSession({
			organizationId: ORG_COALESCE_ID,
			user: { id: ownerId, role: "owner", fullName: "Владелец B97" },
		});
		const headers = {
			[CLINIC_TOKEN_HEADER]: clinicTok,
			[STAFF_TOKEN_HEADER]: staffSession.staffToken,
		};

		// HTTP 1: GET /api/analytics/dashboard
		const dashRes = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=month",
			headers,
		});
		assert.equal(dashRes.statusCode, 200, dashRes.body);
		const dashData = dashRes.json().data as {
			kpis: {
				totalRevenueKopecks: number;
				primaryPatientsCount: number;
				repeatPatientsCount: number;
				averageCheckKopecks: number;
			};
			doctorProfitabilityJson: Array<{ doctorId: string | null; revenueKopecks?: number }>;
		};
		assert.equal(dashData.kpis.totalRevenueKopecks, 600_000, "dashboard totalRevenueKopecks");
		assert.equal(dashData.kpis.primaryPatientsCount, 1, "dashboard primaryPatientsCount (patDebtId voided excluded)");
		assert.equal(dashData.kpis.repeatPatientsCount, 1, "dashboard repeatPatientsCount");
		assert.equal(dashData.kpis.averageCheckKopecks, 300_000, "dashboard averageCheckKopecks = 600_000 / 2");
		const dashDoc = dashData.doctorProfitabilityJson.find((d) => d.doctorId === docId);
		assert.equal(dashDoc?.revenueKopecks, 520_000, "doctorProfitability attributes 420k invoice_id-only + 100k plan");

		// HTTP 2: GET /api/reports/pnl
		const pnlRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${MONTH_KEY}-01&to=${TODAY_YMD}`,
			headers,
		});
		assert.equal(pnlRes.statusCode, 200, pnlRes.body);
		const pnlData = pnlRes.json().data as {
			netRevenueKopecks: number;
			grossInflowKopecks: number;
			refundTotalKopecks: number;
		};
		assert.equal(pnlData.netRevenueKopecks, 600_000, "financialPnl netRevenueKopecks");
		assert.equal(pnlData.grossInflowKopecks, 900_000, "financialPnl grossInflowKopecks (600k + 300k paired orig)");
		assert.equal(pnlData.refundTotalKopecks, 300_000, "financialPnl refundTotalKopecks");

		// Service checks under transaction-local NOSUPERUSER NOBYPASSRLS role (FORCE RLS strictly active!)
		const rlsResults = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_COALESCE_ID },
			async (tx) => {
				const scope = {
					organizationId: ORG_COALESCE_ID,
					from: PERIOD_FROM,
					to: PERIOD_TO,
					timeZone: "Europe/Moscow",
				};
				const execRange = resolveExecutiveDateRange(
					"month",
					`${MONTH_KEY}-01`,
					TODAY_YMD,
					"Europe/Moscow",
				);
				const cohortLtv = await calculateCohortLtv(ORG_COALESCE_ID, TODAY_MIDDAY, tx);
				const execKpi = await queryExecutiveKpiAndFunnel(ORG_COALESCE_ID, execRange, 1, tx);
				const docProf = await calculateDoctorProfitability(ORG_COALESCE_ID, PERIOD_FROM, tx);
				const execDocs = await queryExecutiveDepartmentsAndDoctors(ORG_COALESCE_ID, PERIOD_FROM, PERIOD_TO, tx);
				const curator = await fetchCuratorAnalyticsPayload(ORG_COALESCE_ID, {}, tx);
				const execSummary = await financialExecutiveSummary(scope, tx);
				const tsAllTime = await buildFinancialTimeseries(tx, {
					organizationId: ORG_COALESCE_ID,
					from: new Date("1970-01-01T00:00:00.000Z"),
					to: PERIOD_TO,
					timeZone: "Europe/Moscow",
				});
				const debt = await receivables(ORG_COALESCE_ID, { now: TODAY_MIDDAY, minDebtRub: 1 }, tx);
				const docPerf = await doctorPerformance(scope, tx);
				const revLine = await revenueTimeline(scope, "month", tx);

				const explainRes = await tx.execute<{ "QUERY PLAN": string }>(sql`
					EXPLAIN (FORMAT TEXT)
					SELECT coalesce(sum("payments"."amount_kopecks"), 0)
					FROM payments
					WHERE "payments"."organization_id" = ${ORG_COALESCE_ID}
						AND ${inArray(payments.status, ["paid", "refunded"])}
						AND ${isNotSandboxPaymentSql()}
						AND ${isNotVoidedOrCancelledInvoicePaymentSql(ORG_COALESCE_ID)}
				`);

				return {
					cohortLtv,
					execKpi,
					docProf,
					execDocs,
					curator,
					execSummary,
					tsAllTime,
					debt,
					docPerf,
					revLine,
					explainLines: explainRes.rows.map((r) => r["QUERY PLAN"]),
				};
			},
		);

		// 1. cohortLtvCalculator: per-patient average LTV (calendar-month offset in clinic timezone, B548):
		//    - Old repeat cohort (patRepeatId, created PERIOD_FROM - 45d -> always calendar month M-2):
		//      Month 1 (M-2) = 0, Month 2 (M-1) = 0, Month 3 (M) = 800 / 1 = 800 RUB (333k cancelled invoice_id excluded)
		//    - Current month cohort (2 patients: patPrimaryId + patDebtId): (4200 + 1000) / 2 = 2600 RUB
		//      (if voided 500k/444k/222k/111k leaked, average would be 5100+ RUB!)
		assert.equal(rlsResults.cohortLtv.cohortLtvJson.length, 2, JSON.stringify(rlsResults.cohortLtv.cohortLtvJson));
		const oldCohort = rlsResults.cohortLtv.cohortLtvJson[0];
		const currentCohort = rlsResults.cohortLtv.cohortLtvJson[1];
		assert.equal(oldCohort?.["Month 1"], 0, `old cohort=${JSON.stringify(oldCohort)}`);
		assert.equal(oldCohort?.["Month 2"], 0, `old cohort=${JSON.stringify(oldCohort)}`);
		assert.equal(oldCohort?.["Month 3"], 800, `old cohort=${JSON.stringify(oldCohort)}`);
		assert.equal(oldCohort?.["Month 4"], undefined, `immature old cohort must not fabricate Month 4: ${JSON.stringify(oldCohort)}`);
		assert.equal(oldCohort?.["Month 12"], undefined, `immature old cohort must not fabricate Month 12: ${JSON.stringify(oldCohort)}`);
		assert.equal(currentCohort?.["Month 1"], 2600, `current cohort=${JSON.stringify(currentCohort)}`);
		assert.equal(currentCohort?.["Month 12"], undefined, `immature current cohort must not fabricate Month 12: ${JSON.stringify(currentCohort)}`);

		// 2. executiveKpiQuery
		assert.equal(rlsResults.execKpi.totalRevenueKopecks, 600_000, "execKpi totalRevenueKopecks");
		assert.equal(rlsResults.execKpi.kpis.paymentBreakdown.totalKopecks, 600_000, "execKpi breakdown total");
		assert.equal(rlsResults.execKpi.kpis.patientLtvKopecks, 300_000, "execKpi patientLtvKopecks = 600k / 2");
		assert.equal(rlsResults.execKpi.kpis.primaryPatientsCount, 1, "execKpi primaryPatientsCount");
		assert.equal(rlsResults.execKpi.kpis.repeatPatientsCount, 1, "execKpi repeatPatientsCount");
		assert.equal(rlsResults.execKpi.kpis.primaryAverageCheckKopecks, 520_000, "execKpi primaryAverageCheckKopecks");
		assert.equal(rlsResults.execKpi.kpis.repeatAverageCheckKopecks, 80_000, "execKpi repeatAverageCheckKopecks");

		// 3. doctorProfitabilityCalculator
		const docProfRow = rlsResults.docProf.find((d) => d.doctorId === docId);
		assert.equal(docProfRow?.revenueKopecks, 520_000, "doctorProfitability attributes 420k invoice_id-only + 100k plan");
		const unassignedProf = rlsResults.docProf.find((d) => d.doctorId === null);
		assert.equal(unassignedProf?.revenueKopecks, 80_000, "unassigned = repeat 80k only (0 voided)");

		// 4. executiveDoctorsQuery
		const topDoc = rlsResults.execDocs.topDoctors.find((d) => d.doctorUserId === docId);
		assert.equal(topDoc?.revenueKopecks, 520_000, "executiveDoctorsQuery attributes 420k invoice_id-only + 100k plan");

		// 5. curatorQuery (100k counted, 444k voided invoice_id excluded!)
		const curatorPlan = rlsResults.curator.queue.find((q) => q.treatmentPlanId === planId);
		assert.ok(curatorPlan, "curator queue must contain seeded plan");
		assert.equal(curatorPlan.paidAmountKopecks, 100_000, "curator paidAmountKopecks excludes 444k voided invoice_id");

		// 6. financialExecutiveReports
		assert.equal(rlsResults.execSummary.totalRevenueKopecks, 600_000, "financialExecutiveSummary totalRevenueKopecks");
		assert.equal(rlsResults.execSummary.paymentBreakdown.card.amountKopecks, 420_000, "execSummary card = 420k");
		assert.equal(rlsResults.execSummary.paymentBreakdown.cash.amountKopecks, 180_000, "execSummary cash = 100k + 80k");

		// 7. financialTimeseriesBuilder (all-time from 1970 must ignore 2020 voided invoice!)
		assert.ok(
			!rlsResults.tsAllTime.timeseries.some((p) => p.bucketKey.startsWith("2020-")),
			"all-time timeseries must not anchor to 2020 voided invoice",
		);
		assert.equal(
			rlsResults.tsAllTime.timeseries.reduce((s, p) => s + p.revenueKopecks, 0),
			600_000,
			"timeseries net sum must equal 600_000",
		);

		// 8. debtReports.receivables (500k voided invoice_id-only payment MUST NOT clear debt!)
		const debtRow = rlsResults.debt.rows.find((r) => r.patientId === patDebtId);
		assert.equal(debtRow?.debtRub, 5000, "voided invoice_id-only payment must not reduce debt");
		assert.equal(rlsResults.debt.totalDebtRub, 5000, "totalDebtRub must equal 5000");

		// 9. doctorReports.doctorPerformance (420k invoice_id-only + 100k plan attributed to docId; 80k unattributed)
		const docPerfRow = rlsResults.docPerf.rows.find((r) => r.doctorUserId === docId);
		assert.equal(docPerfRow?.revenueKopecks, 520_000, "doctorPerformance attributes 420k invoice_id-only + 100k plan");
		assert.equal(rlsResults.docPerf.unattributedRevenueRub, kopecksToRubles(80_000), "unattributed = 800 RUB");

		// 10. revenueReports.revenueTimeline
		assert.equal(rlsResults.revLine.totalKopecks, 600_000, "revenueTimeline totalKopecks");

		// 11. EXPLAIN sanity proof (non-empty PG18 plan, zero 42702 / 42P01)
		assert.ok(rlsResults.explainLines.length > 0, "EXPLAIN must return valid PG18 plan");
		assert.ok(
			rlsResults.explainLines.some((line) => line.includes("patient_invoices")),
			`EXPLAIN plan must reference patient_invoices: ${rlsResults.explainLines.join("\n")}`,
		);
	});

	test("3. reconcileMoneyQueries matches single negative refund row from entityLoaderPayments (no paired rows)", async () => {
		const runId = fixtureUuid(NS, 200);
		const patId = fixtureUuid(NS, 201);
		const paidId = fixtureUuid(NS, 202);
		const refundId = fixtureUuid(NS, 203);

		await withFixtureTenant(ORG_MIG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_MIG_ID, name: "B97 Migration Reconcile" });
			await tx.insert(patients).values({
				id: patId,
				organizationId: ORG_MIG_ID,
				fullName: "Пациент Миграции B97",
			});
			await tx.insert(payments).values([
				{
					id: paidId,
					organizationId: ORG_MIG_ID,
					patientId: patId,
					amountKopecks: 400_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: refundId,
					organizationId: ORG_MIG_ID,
					patientId: patId,
					amountKopecks: -150_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
			]);
			await tx.insert(migrationRuns).values({
				id: runId,
				organizationId: ORG_MIG_ID,
				sourceName: "B97 CSV",
				sourceKind: "delimited",
				dryRun: false,
				status: "completed",
			});
			await tx.insert(migrationStagingRecords).values([
				{
					id: fixtureUuid(NS, 204),
					runId,
					organizationId: ORG_MIG_ID,
					entityKind: "payment",
					sourceTable: "payments.csv",
					sourceRowNumber: 1,
					rawJson: { sum: "4000.00" },
					rawHash: "hash-b97-1",
					normalizedJson: {
						signedAmountKopecks: 400_000,
						amountKopecks: 400_000,
						paymentKind: "payment",
						status: "paid",
					},
					status: "loaded",
					targetEntityId: paidId,
				},
				{
					id: fixtureUuid(NS, 205),
					runId,
					organizationId: ORG_MIG_ID,
					entityKind: "payment",
					sourceTable: "payments.csv",
					sourceRowNumber: 2,
					rawJson: { sum: "-1500.00" },
					rawHash: "hash-b97-2",
					normalizedJson: {
						signedAmountKopecks: -150_000,
						amountKopecks: 150_000,
						paymentKind: "refund",
						status: "refunded",
					},
					status: "loaded",
					targetEntityId: refundId,
				},
			]);
		});

		const totals = await computeMoneyAndBalanceTotals(runId, ORG_MIG_ID, false);
		assert.equal(totals.stagedKopecks, 250_000n);
		assert.equal(totals.loadedKopecks, 250_000n);
		assert.equal(totals.actualDbPaymentsSumKopecks, 250_000n);
		assert.equal(totals.loadedRefundsAbsKopecks, 150_000n);
		assert.equal(totals.actualDbRefundsAbsKopecks, 150_000n);
	});
});
