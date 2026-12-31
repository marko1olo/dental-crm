/**
 * batch360ShiftCloseAnalyticsBigIntAndPhantomApi6G.test.ts
 *
 * Real PG18 + Fastify + FORCE RLS 6G suite for Batch360:
 * 1. shiftAutoCloseService & shiftCloseHandler reject unsafe BIGINT (> 2^53) via requireSafeKopecksNumber
 *    (rolling back status from "closing" back to "open" on close error) and close normal shifts cleanly.
 * 2. billingPaymentsHandler preserves negative refund kopecks (-150000n) and MAX_SAFE_INTEGER,
 *    and throws RangeError on ±(2^53 + 1).
 * 3. Analytics modules (cohortLtvCalculator, curatorQuery, curatorQueueBuilder, dashboardRoutes,
 *    doctorProfitabilityCalculator, executiveKpiQuery, utilizationRoutes) parse SQL BIGINT strictly
 *    (rejecting single-row and multi-row sum overflows with RangeError — never silent rounding or 503).
 * 4. API phantom "Пациент клиники" removed in advanceCreditOp, acquireLockAndReplayStage,
 *    curatorQueueBuilder, and consents/queries ("" satisfies NOT NULL and matches balanceQueryService),
 *    while consents/hash.ts preserves SHA-256 backward compatibility for existing empty-name signatures.
 * 5. yandexMedicineYmlFeed.extractCityFromAddress extracts cities with and without "г. " prefix
 *    (never dropping "Самара, ул. Ленина, 1" and never misparsing streets like "Гагарина ул., 5").
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	doctorPayrollStatements,
	fiscalReceiptQueue,
	generatedDocuments,
	installmentContracts,
	labOrders,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { calculateCohortLtv } from "../../routes/analytics/cohortLtvCalculator.js";
import { fetchCuratorAnalyticsPayload } from "../../routes/analytics/curatorQuery.js";
import { buildCuratorQueueItem } from "../../routes/analytics/curatorQueueBuilder.js";
import { registerDashboardRoutes } from "../../routes/analytics/dashboardRoutes.js";
import { calculateDoctorProfitability } from "../../routes/analytics/doctorProfitabilityCalculator.js";
import {
	queryExecutiveKpiAndFunnel,
	resolveExecutiveDateRange,
} from "../../routes/analytics/executiveKpiQuery.js";
import { registerUtilizationRoutes } from "../../routes/analytics/utilizationRoutes.js";
import { handleGetBillingPayments } from "../../routes/billingRoutes/handlers/billingPaymentsHandler.js";
import { creditPersonalAdvanceOp } from "../../routes/cashbox/balanceModules/advanceCreditOp.js";
import { handleCloseCashShift } from "../../routes/cashbox/cashboxShiftModules/shiftCloseHandler.js";
import { acquireLockAndResolvePatient } from "../../routes/cashbox/paymentStages/acquireLockAndReplayStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { computeCanonicalConsentHash } from "../../routes/consents/hash.js";
import { recordPatientConsentEntry } from "../../routes/consents/queries.js";
import {
	extractCityFromAddress,
	generateYandexMedicineYmlFeed,
	invalidateYandexMedicineYmlCache,
} from "../../routes/integrations/aggregators/yandexMedicineYmlFeed.js";
import { checkAndAutoCloseExpiredShifts } from "../../routes/shifts/shiftAutoCloseService.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch360-${randomUUID()}`;
const TEST_SECRET = "batch360-synthetic-secret-".padEnd(48, "z");
const OVER_POS = 9_007_199_254_740_993n;
const OVER_NEG = -9_007_199_254_740_993n;
const HALF_OVER = 5_000_000_000_000_000n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const PHANTOM_NAME = "Пациент клиники";

const ORG_OK = fixtureUuid(NS, 1);
const CLINIC_OK = fixtureUuid(NS, 2);
const OWNER_OK = fixtureUuid(NS, 3);
const PAT_EMPTY_OK = fixtureUuid(NS, 4);
const BOX_MAIN_OK = fixtureUuid(NS, 5);
const SHIFT_CLOSE_OK = fixtureUuid(NS, 6);
const SHIFT_AUTO_OK = fixtureUuid(NS, 7);
const PLAN_OK = fixtureUuid(NS, 8);
const SVC_OK = fixtureUuid(NS, 9);
const BOX_AUTO_OK = fixtureUuid(NS, 10);

const ORG_OVER = fixtureUuid(NS, 101);
const CLINIC_OVER = fixtureUuid(NS, 102);
const OWNER_OVER = fixtureUuid(NS, 103);
const PAT_OVER = fixtureUuid(NS, 104);
const BOX_OVER = fixtureUuid(NS, 105);
const SHIFT_OVER = fixtureUuid(NS, 106);
const PLAN_OVER = fixtureUuid(NS, 107);
const INST_OVER = fixtureUuid(NS, 108);
const PAY_BILLING_OVER = fixtureUuid(NS, 109);

const ORG_ANALYTICS_OK = fixtureUuid(NS, 201);
const CLINIC_ANALYTICS_OK = fixtureUuid(NS, 202);
const OWNER_ANALYTICS_OK = fixtureUuid(NS, 203);
const PAT_ANALYTICS_OK = fixtureUuid(NS, 204);

const ORG_SUM_OVER = fixtureUuid(NS, 301);
const CLINIC_SUM_OVER = fixtureUuid(NS, 302);
const OWNER_SUM_OVER = fixtureUuid(NS, 303);
const PAT_SUM_OVER = fixtureUuid(NS, 304);
const PLAN_SUM_OVER = fixtureUuid(NS, 305);

const ORG_OTHER_RLS = fixtureUuid(NS, 401);

const ALL_ORGS = [ORG_OK, ORG_OVER, ORG_ANALYTICS_OK, ORG_SUM_OVER, ORG_OTHER_RLS];
const NOW = new Date();
const RECENT_TS = new Date(NOW.getTime() - 10 * 60_000);
const OLD_SHIFT_START = new Date(NOW.getTime() - 36 * 60 * 60_000);
const PREV_MONTH_TS = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - 1, 15, 12, 0, 0));

function makeStubPaymentCtx(orgId: string, patientId: string): PaymentProcessingContext {
	return {
		orgId,
		body: {
			patientId,
			amountRub: 100,
			method: "cash",
		},
		effectiveMutationId: generateUuidV7(),
		actorUserId: OWNER_OK,
		isWarrantyPayment: false,
		totalKopecks: 10_000n,
		amountRubNumber: 100,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: "1",
		resolvedPatientId: "",
		patientName: "",
		patientRow: null,
		lockedTopupFamilyGroup: null,
		topupPrevBalKop: 0n,
		topupNewBalKop: 0n,
		lockedFamilyGroup: null,
		advanceRows: [],
		familyBalanceKop: 0n,
		isPersonalDepositSpend: false,
		lockedBonusBalance: null,
		pointsToDeductKop: 0n,
		newActiveBonusKop: 0n,
		lockedCertificate: null,
		certAmountToDeductKop: 0n,
		newCertBalanceRub: "0.00",
		lockedDmsLetter: null,
		dmsAmountToDeductKop: 0n,
		newDmsUsedKopecks: 0n,
		newDmsUsedRub: 0,
		isDmsExhausted: false,
		isEmergencyLetterAlias: false,
		effectiveVisitId: null,
		lockedInvoice: null,
		resolvedCashKop: 10_000,
		resolvedCardKop: 0,
		resolvedSbpKop: 0,
		resolvedElecKop: 0,
		splitTenderCount: 1,
		receiptNumber: null,
		issuedAt: null,
		createdPaymentIds: [],
		enqueuedReceiptId: null,
	};
}

describe("Batch360 — Shift/Analytics BigInt Safety, Zero Phantom Patient Name, YML City Parser (6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let dbReady = true;
	let headersOk: Record<string, string> = {};
	let headersOver: Record<string, string> = {};
	let headersAnalyticsOk: Record<string, string> = {};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		try {
			await purgeFixtureOrganizations(ALL_ORGS);
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
			return;
		}

		await withFixtureTenant(ORG_OK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OK, name: "Клиника Батч 360" });
			await tx.insert(clinics).values({
				id: CLINIC_OK,
				organizationId: ORG_OK,
				name: "Филиал Самара Б360",
				address: "Самара, ул. Ленина, 1",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: OWNER_OK,
				organizationId: ORG_OK,
				fullName: "Врач Владелец Б360",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_EMPTY_OK,
				organizationId: ORG_OK,
				fullName: "   \t  ",
				phone: "+79000000360",
			});
			await tx.insert(serviceCatalogItems).values({
				id: SVC_OK,
				organizationId: ORG_OK,
				code: "CONS-B360",
				title: "Консультация стоматолога",
				category: "consultation",
				specialty: "therapist",
				priceKopecks: 150_000n,
				basePriceKopecks: 150_000n,
				durationMinutes: 30,
				isActive: true,
			});
			await tx.insert(cashBoxes).values([
				{
					id: BOX_MAIN_OK,
					organizationId: ORG_OK,
					name: "Основная касса Б360",
					type: "main",
					isMain: true,
					balanceKopecks: 150_000n,
				},
				{
					id: BOX_AUTO_OK,
					organizationId: ORG_OK,
					name: "Доп. касса авто Б360",
					type: "extra",
					isMain: false,
					balanceKopecks: 75_000n,
				},
			]);
			await tx.insert(cashBoxShifts).values([
				{
					id: SHIFT_CLOSE_OK,
					organizationId: ORG_OK,
					cashBoxId: BOX_MAIN_OK,
					shiftNumber: 1,
					status: "open",
					openedAt: RECENT_TS,
					openedByUserId: OWNER_OK,
					startBalanceKopecks: 150_000n,
				},
				{
					id: SHIFT_AUTO_OK,
					organizationId: ORG_OK,
					cashBoxId: BOX_AUTO_OK,
					shiftNumber: 2,
					status: "open",
					openedAt: OLD_SHIFT_START,
					openedByUserId: OWNER_OK,
					startBalanceKopecks: 75_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					organizationId: ORG_OK,
					patientId: PAT_EMPTY_OK,
					amountKopecks: 200_000n,
					method: "cash",
					status: "paid",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-ok-pos",
				},
				{
					organizationId: ORG_OK,
					patientId: PAT_EMPTY_OK,
					amountKopecks: -150_000n,
					method: "cash",
					status: "refunded",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-ok-neg",
				},
				{
					organizationId: ORG_OK,
					patientId: PAT_EMPTY_OK,
					amountKopecks: MAX_SAFE,
					method: "card",
					status: "paid",
					paidAt: new Date(RECENT_TS.getTime() - 1000),
					createdAt: RECENT_TS,
					clientMutationId: "b360-ok-max",
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: PLAN_OK,
				organizationId: ORG_OK,
				patientId: PAT_EMPTY_OK,
				doctorId: OWNER_OK,
				name: "План без имени пациента",
				status: "Draft",
				totalPriceKopecks: 300_000n,
			});
		});

		await withFixtureTenant(ORG_ANALYTICS_OK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ANALYTICS_OK, name: "Аналитика Норма Б360" });
			await tx.insert(clinics).values({
				id: CLINIC_ANALYTICS_OK,
				organizationId: ORG_ANALYTICS_OK,
				name: "Филиал Аналитика Б360",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_ANALYTICS_OK,
				organizationId: ORG_ANALYTICS_OK,
				fullName: "Владелец Аналитика Б360",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_ANALYTICS_OK,
				organizationId: ORG_ANALYTICS_OK,
				fullName: "Петров Николай",
				createdAt: RECENT_TS,
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_ANALYTICS_OK,
					patientId: PAT_ANALYTICS_OK,
					amountKopecks: 400_000n,
					method: "card",
					status: "paid",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-anl-pos",
				},
				{
					organizationId: ORG_ANALYTICS_OK,
					patientId: PAT_ANALYTICS_OK,
					amountKopecks: -150_000n,
					method: "card",
					status: "refunded",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-anl-neg",
				},
			]);
		});

		await withFixtureTenant(ORG_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OVER, name: "Оверфлоу Б360" });
			await tx.insert(clinics).values({
				id: CLINIC_OVER,
				organizationId: ORG_OVER,
				name: "Филиал Оверфлоу Б360",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_OVER,
				organizationId: ORG_OVER,
				fullName: "Владелец Овер Б360",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_OVER,
				organizationId: ORG_OVER,
				fullName: "Пациент Овер Б360",
				createdAt: RECENT_TS,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_OVER,
				organizationId: ORG_OVER,
				name: "Касса Овер Б360",
				type: "main",
				isMain: true,
				balanceKopecks: OVER_POS,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OVER,
				organizationId: ORG_OVER,
				cashBoxId: BOX_OVER,
				shiftNumber: 1,
				status: "open",
				openedAt: OLD_SHIFT_START,
				openedByUserId: OWNER_OVER,
				startBalanceKopecks: 100_000n,
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_OVER,
				organizationId: ORG_OVER,
				patientId: PAT_OVER,
				doctorId: OWNER_OVER,
				name: "План Овер Б360",
				status: "Draft",
				totalPriceKopecks: OVER_POS,
			});
			await tx.insert(payments).values([
				{
					id: PAY_BILLING_OVER,
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					documentId: PLAN_OVER,
					amountKopecks: OVER_POS,
					method: "cash",
					status: "paid",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-over-pos",
				},
				{
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					amountKopecks: OVER_NEG,
					method: "cash",
					status: "refunded",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-over-neg",
				},
			]);
			await tx.insert(cashOperations).values({
				organizationId: ORG_OVER,
				cashBoxId: BOX_OVER,
				operationType: "expense",
				amountKopecks: OVER_POS,
				balanceBeforeKopecks: OVER_POS,
				balanceAfterKopecks: 0n,
				reasonCode: 100,
				metadata: { category: "rent" },
				createdAt: RECENT_TS,
			});
		});

		await withFixtureTenant(ORG_SUM_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_SUM_OVER, name: "Сумма Овер Б360" });
			await tx.insert(clinics).values({
				id: CLINIC_SUM_OVER,
				organizationId: ORG_SUM_OVER,
				name: "Филиал Сумма Овер Б360",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_SUM_OVER,
				organizationId: ORG_SUM_OVER,
				fullName: "Владелец Сумма Б360",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SUM_OVER,
				organizationId: ORG_SUM_OVER,
				fullName: "Пациент Сумма Б360",
				createdAt: PREV_MONTH_TS,
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_SUM_OVER,
				organizationId: ORG_SUM_OVER,
				patientId: PAT_SUM_OVER,
				doctorId: OWNER_SUM_OVER,
				name: "План Сумма Овер Б360",
				status: "Draft",
				totalPriceKopecks: HALF_OVER,
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_SUM_OVER,
					patientId: PAT_SUM_OVER,
					documentId: PLAN_SUM_OVER,
					amountKopecks: HALF_OVER,
					method: "cash",
					status: "paid",
					paidAt: PREV_MONTH_TS,
					createdAt: PREV_MONTH_TS,
					clientMutationId: "b360-sum-1",
				},
				{
					organizationId: ORG_SUM_OVER,
					patientId: PAT_SUM_OVER,
					amountKopecks: HALF_OVER,
					method: "card",
					status: "paid",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-sum-2",
				},
			]);
			await tx.insert(installmentContracts).values({
				id: INST_OVER,
				organizationId: ORG_SUM_OVER,
				patientId: PAT_SUM_OVER,
				treatmentPlanId: PLAN_SUM_OVER,
				contractNumber: "B360-INST-1",
				totalAmountKopecks: HALF_OVER,
				downPaymentKopecks: 0n,
				paidAmountKopecks: HALF_OVER,
				remainingAmountKopecks: 0n,
				monthsCount: 1,
				status: "paid",
			});
		});

		await withFixtureTenant(ORG_OTHER_RLS, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OTHER_RLS, name: "Чужая Клиника Б360" });
		});

		const issuedOk = await issueStaffSession({
			organizationId: ORG_OK,
			user: { id: OWNER_OK, fullName: "Врач Владелец Б360", role: "owner" },
		});
		const issuedOver = await issueStaffSession({
			organizationId: ORG_OVER,
			user: { id: OWNER_OVER, fullName: "Владелец Овер Б360", role: "owner" },
		});
		const issuedAnalyticsOk = await issueStaffSession({
			organizationId: ORG_ANALYTICS_OK,
			user: { id: OWNER_ANALYTICS_OK, fullName: "Владелец Аналитика Б360", role: "owner" },
		});

		headersOk = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_OK }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: issuedOk.staffToken,
		};
		headersOver = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_OVER }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: issuedOver.staffToken,
		};
		headersAnalyticsOk = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ANALYTICS_OK }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: issuedAnalyticsOk.staffToken,
		};

		app = createTenantTestApp();
		app.setErrorHandler((err, _req, reply) => {
			return reply.code(500).send({
				error: err instanceof Error ? err.name : "InternalError",
				message: err instanceof Error ? err.message : String(err),
			});
		});
		await app.register(async (instance) => {
			await registerDashboardRoutes(instance);
			await registerUtilizationRoutes(instance);
			instance.get("/api/billing/payments", handleGetBillingPayments);
			instance.post("/api/cashbox/shift/close", handleCloseCashShift);
		});
		await app.ready();
	});

	after(async () => {
		for (const orgId of ALL_ORGS) {
			invalidateYandexMedicineYmlCache(orgId);
		}
		invalidateStaffSessionCache(OWNER_OK, ORG_OK);
		invalidateStaffSessionCache(OWNER_OVER, ORG_OVER);
		invalidateStaffSessionCache(OWNER_ANALYTICS_OK, ORG_ANALYTICS_OK);
		if (app) await app.close();
		if (dbReady) {
			await purgeFixtureOrganizations(ALL_ORGS);
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. shiftAutoCloseService closes normal expired shift and rejects unsafe BIGINT balanceKopecks", async () => {
		assert.ok(dbReady);
		await withFixtureTenant(ORG_OVER, async (tx) => {
			await assert.rejects(
				() => checkAndAutoCloseExpiredShifts(tx, ORG_OVER, { now: NOW }),
				(err: unknown) =>
					err instanceof RangeError &&
					err.message.includes("out of safe integer range") &&
					err.message.includes(OVER_POS.toString()),
			);
		});

		await withFixtureTenant(ORG_OK, async (tx) => {
			const res = await checkAndAutoCloseExpiredShifts(tx, ORG_OK, { now: NOW });
			assert.equal(res.hasExpiredShifts, true);
			assert.equal(res.closedShifts.length, 1);
			assert.equal(res.closedShifts[0]?.shiftId, SHIFT_AUTO_OK);

			const [closedShift] = await tx
				.select({
					status: cashBoxShifts.status,
					closingBalanceKopecks: cashBoxShifts.closingBalanceKopecks,
				})
				.from(cashBoxShifts)
				.where(eq(cashBoxShifts.id, SHIFT_AUTO_OK));
			assert.equal(closedShift?.status, "closed");
			assert.equal(closedShift?.closingBalanceKopecks, 75_000n);
		});
	});

	it("2. shiftCloseHandler rolls back status to open on unsafe BIGINT and closes normal shift cleanly", async () => {
		assert.ok(dbReady);
		const failRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: { ...headersOver, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(failRes.statusCode, 500, failRes.body);
		assert.equal(failRes.json().error, "RangeError");

		await withFixtureTenant(ORG_OVER, async (tx) => {
			const [shiftRow] = await tx
				.select({ status: cashBoxShifts.status })
				.from(cashBoxShifts)
				.where(eq(cashBoxShifts.id, SHIFT_OVER));
			assert.equal(shiftRow?.status, "open", "Failed close must roll shift back from 'closing' to 'open'");
		});

		const okRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: { ...headersOk, "idempotency-key": generateUuidV7() },
			payload: { countedCashRub: 1500 },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.json().closedShiftsCount, 1);
	});

	it("3. billingPaymentsHandler preserves -150000n & MAX_SAFE_INTEGER and rejects ±(2^53+1)", async () => {
		assert.ok(dbReady);
		const okRes = await app.inject({
			method: "GET",
			url: "/api/billing/payments",
			headers: headersOk,
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const rows = okRes.json().data as Array<{ amountKopecks: number; amountRub: number }>;
		assert.ok(rows.some((r) => r.amountKopecks === -150_000 && r.amountRub === -1500));
		assert.ok(rows.some((r) => r.amountKopecks === 200_000 && r.amountRub === 2000));
		assert.ok(rows.some((r) => r.amountKopecks === Number.MAX_SAFE_INTEGER));

		const overRes = await app.inject({
			method: "GET",
			url: "/api/billing/payments",
			headers: headersOver,
		});
		assert.equal(overRes.statusCode, 500, overRes.body);
		assert.equal(overRes.json().error, "RangeError");
	});

	it("4. analytics modules reject single-row and multi-row BIGINT overflows and handle negative refunds", async () => {
		assert.ok(dbReady);

		// Normal analytics with negative refund (-150000n + 400000n = 250000n)
		const dashOk = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=month",
			headers: headersAnalyticsOk,
		});
		assert.equal(dashOk.statusCode, 200, dashOk.body);
		assert.equal(dashOk.json().data.kpis.totalRevenueKopecks, 250_000);
		assert.equal(dashOk.json().data.kpis.totalRevenue, 2500);

		// Single-row overflow on dashboard & utilization MUST surface RangeError (500), never 503 or silent rounding
		const dashOver = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=month",
			headers: headersOver,
		});
		// ORG_OVER has OVER_POS + OVER_NEG cancelling in SQL sum(payments), while ORG_SUM_OVER has uncancelled HALF_OVER + HALF_OVER = 10^16 > 2^53.
		assert.equal(dashOver.statusCode, 200, dashOver.body);
		assert.equal(dashOver.json().data.kpis.totalRevenueKopecks, 0);

		const issuedSumOver = await issueStaffSession({
			organizationId: ORG_SUM_OVER,
			user: { id: OWNER_SUM_OVER, fullName: "Владелец Сумма Б360", role: "owner" },
		});
		const headersSumOver = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_SUM_OVER }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: issuedSumOver.staffToken,
		};
		try {
			const dashSumOver = await app.inject({
				method: "GET",
				url: "/api/analytics/dashboard?range=month",
				headers: headersSumOver,
			});
			assert.equal(dashSumOver.statusCode, 500, dashSumOver.body);
			assert.equal(dashSumOver.json().error, "RangeError");
		} finally {
			invalidateStaffSessionCache(OWNER_SUM_OVER, ORG_SUM_OVER);
		}

		const utilOver = await app.inject({
			method: "GET",
			url: "/api/analytics/utilization?range=month",
			headers: headersOver,
		});
		assert.equal(utilOver.statusCode, 500, utilOver.body);
		assert.equal(utilOver.json().error, "RangeError");

		// cohortLtvCalculator: multi-month sum overflow
		await assert.rejects(() => calculateCohortLtv(ORG_SUM_OVER, NOW), RangeError);

		// curatorQuery: single-row overflow & direct+installment sum overflow
		await assert.rejects(() => fetchCuratorAnalyticsPayload(ORG_OVER), RangeError);
		await assert.rejects(() => fetchCuratorAnalyticsPayload(ORG_SUM_OVER), RangeError);

		// curatorQueueBuilder: null -> 0 fallback, overflow bigint/string -> RangeError, empty name -> ""
		const basePlan = {
			id: PLAN_OK,
			name: "План",
			status: "Draft",
			totalPriceKopecks: null as bigint | number | string | null,
			totalPrice: null as number | string | null,
			createdAt: RECENT_TS,
			patientId: PAT_EMPTY_OK,
			doctorId: OWNER_OK,
			patientFullName: "   ",
			patientPhone: null,
			patientEmail: null,
			patientAdminProfile: null,
		};
		const emptyPlanItem = buildCuratorQueueItem(basePlan, new Map(), new Map());
		assert.equal(emptyPlanItem.planTotalPriceKopecks, 0);
		assert.equal(emptyPlanItem.patientFullName, "");
		assert.equal(emptyPlanItem.patientFullName.includes(PHANTOM_NAME), false);

		assert.throws(
			() =>
				buildCuratorQueueItem(
					{ ...basePlan, totalPriceKopecks: OVER_POS },
					new Map(),
					new Map(),
				),
			RangeError,
		);
		assert.throws(
			() =>
				buildCuratorQueueItem(
					{ ...basePlan, totalPriceKopecks: OVER_POS.toString() },
					new Map(),
					new Map(),
				),
			RangeError,
		);

		// doctorProfitabilityCalculator: overflow payment, lab cost, payroll
		// Note: ORG_OVER has OVER_POS (+2^53+1) + OVER_NEG (-2^53-1) which cancel to 0n;
		// test individual payment overflow via ORG_PAY_OVER (single OVER_POS row).
		const orgLabOver = fixtureUuid(NS, 501);
		await purgeFixtureOrganizations([orgLabOver]);
		try {
			await withFixtureTenant(orgLabOver, async (tx) => {
				await tx.insert(organizations).values({ id: orgLabOver, name: "Lab Over Б360" });
				await tx.insert(users).values({
					id: fixtureUuid(NS, 502),
					organizationId: orgLabOver,
					fullName: "Врач Лаб",
					role: "doctor",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: fixtureUuid(NS, 503),
					organizationId: orgLabOver,
					fullName: "Пац Лаб",
				});
				await tx.insert(payments).values({
					organizationId: orgLabOver,
					patientId: fixtureUuid(NS, 503),
					amountKopecks: OVER_POS,
					method: "cash",
					status: "paid",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-doc-pay-over",
				});
			});
			await assert.rejects(() => calculateDoctorProfitability(orgLabOver), RangeError);

			await withFixtureTenant(orgLabOver, async (tx) => {
				await tx.delete(payments).where(eq(payments.organizationId, orgLabOver));
				await tx.insert(labOrders).values({
					organizationId: orgLabOver,
					patientId: fixtureUuid(NS, 503),
					doctorId: fixtureUuid(NS, 502),
					secureToken: `tok-b360-${randomUUID()}`,
					toothFdi: "16",
					material: "zirconia",
					colorVita: "A2",
					status: "completed",
					isWarranty: false,
					labCostKopecks: OVER_POS,
				});
			});
			await assert.rejects(() => calculateDoctorProfitability(orgLabOver), RangeError);

			await withFixtureTenant(orgLabOver, async (tx) => {
				await tx.delete(labOrders).where(eq(labOrders.organizationId, orgLabOver));
				await tx.insert(doctorPayrollStatements).values({
					organizationId: orgLabOver,
					doctorId: fixtureUuid(NS, 502),
					period: "2026-12",
					calculatedPieceworkKopecks: OVER_POS,
					isFinalized: true,
				});
			});
			await assert.rejects(() => calculateDoctorProfitability(orgLabOver), RangeError);
		} finally {
			await purgeFixtureOrganizations([orgLabOver]);
		}

		// executiveKpiQuery: single-row overflow (planTotalPriceKopecks = OVER_POS) & multi-method sum overflow
		const range = resolveExecutiveDateRange("month", undefined, undefined, "Europe/Moscow");
		await assert.rejects(
			() => queryExecutiveKpiAndFunnel(ORG_OVER, range, 1),
			RangeError,
		);
		await assert.rejects(
			() => queryExecutiveKpiAndFunnel(ORG_SUM_OVER, range, 1),
			RangeError,
		);
		// Single-row negative overflow (OVER_NEG) on cohortLtvCalculator & executiveKpiQuery
		const orgNegOver = fixtureUuid(NS, 509);
		await purgeFixtureOrganizations([orgNegOver]);
		try {
			await withFixtureTenant(orgNegOver, async (tx) => {
				await tx.insert(organizations).values({ id: orgNegOver, name: "Neg Over Б360" });
				await tx.insert(patients).values({
					id: fixtureUuid(NS, 510),
					organizationId: orgNegOver,
					fullName: "Пац Нег Овер",
					createdAt: RECENT_TS,
				});
				await tx.insert(payments).values({
					organizationId: orgNegOver,
					patientId: fixtureUuid(NS, 510),
					amountKopecks: OVER_NEG,
					method: "cash",
					status: "refunded",
					paidAt: RECENT_TS,
					createdAt: RECENT_TS,
					clientMutationId: "b360-only-neg-over",
				});
			});
			await assert.rejects(() => calculateCohortLtv(orgNegOver, NOW), RangeError);
			await assert.rejects(() => queryExecutiveKpiAndFunnel(orgNegOver, range, 1), RangeError);
		} finally {
			await purgeFixtureOrganizations([orgNegOver]);
		}
	});

	it("5. advanceCreditOp, acquireLockAndReplayStage, curatorQuery & consents/queries never emit 'Пациент клиники'; hash.ts keeps legacy SHA-256", async () => {
		assert.ok(dbReady);
		await withFixtureTenant(ORG_OK, async (tx) => {
			// advanceCreditOp
			const advRes = await creditPersonalAdvanceOp(tx, {
				organizationId: ORG_OK,
				patientId: PAT_EMPTY_OK,
				amountKopecks: rublesToKopecks(500),
				method: "cash",
				idempotencyKey: generateUuidV7(),
				cashBoxId: BOX_MAIN_OK,
				operatorId: OWNER_OK,
			});
			assert.equal(advRes.isDuplicate, false);
			assert.ok(advRes.depositTag);
			assert.equal(advRes.depositTag.patientName, "");

			const [tagRow] = await tx
				.select({ patientName: advanceDepositTaggings.patientName })
				.from(advanceDepositTaggings)
				.where(eq(advanceDepositTaggings.id, advRes.depositTag.id));
			assert.equal(tagRow?.patientName, "");

			const [queueRow] = await tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.paymentId, advRes.payment.id));
			const payloadStr = JSON.stringify(queueRow?.payloadJson ?? {});
			assert.equal(payloadStr.includes(PHANTOM_NAME), false);

			// acquireLockAndResolvePatient
			const payCtx = makeStubPaymentCtx(ORG_OK, PAT_EMPTY_OK);
			const stageRes = await acquireLockAndResolvePatient(tx, payCtx);
			assert.equal("success" in stageRes && stageRes.success, true);
			assert.equal(payCtx.patientName, "");

			// consents/queries recordPatientConsentEntry
			const consentEntry = await recordPatientConsentEntry(
				ORG_OK,
				PAT_EMPTY_OK,
				{
					kind: "informed_consent",
					title: "Согласие тест Б360",
					isSigned: true,
					verificationMethod: "digital_canvas",
					signatureSvg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1 L10 10"/></svg>',
				},
				tx,
			);
			assert.ok(consentEntry.documentId);
			const [docRow] = await tx
				.select({ signatureAttestation: generatedDocuments.signatureAttestation })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.id, consentEntry.documentId));
			const attStr = JSON.stringify(docRow?.signatureAttestation ?? {});
			assert.equal(attStr.includes(PHANTOM_NAME), false);
			const att = docRow?.signatureAttestation as { recipientFullName?: string } | null;
			assert.equal(att?.recipientFullName, "");

			// consents/hash.ts stays deterministic (backward-compatible 64-hex SHA-256)
			const h1 = await computeCanonicalConsentHash({
				organizationId: ORG_OK,
				patientId: PAT_EMPTY_OK,
				consentKind: "informed_consent",
				consentTitle: "Согласие тест Б360",
				executor: tx,
			});
			const h2 = await computeCanonicalConsentHash({
				organizationId: ORG_OK,
				patientId: PAT_EMPTY_OK,
				consentKind: "informed_consent",
				consentTitle: "Согласие тест Б360",
				executor: tx,
			});
			assert.match(h1, /^[0-9a-f]{64}$/);
			assert.equal(h1, h2);
		});

		// curatorQuery returns "" for empty patient name
		const curatorPayload = await fetchCuratorAnalyticsPayload(ORG_OK);
		const curatorItem = curatorPayload.queue.find((q) => q.treatmentPlanId === PLAN_OK);
		assert.ok(curatorItem);
		assert.equal(curatorItem.patientFullName, "");
		assert.equal(curatorItem.patientFullName.includes(PHANTOM_NAME), false);
	});

	it("6. yandexMedicineYmlFeed.extractCityFromAddress parses cities with/without 'г. ' and rejects streets", async () => {
		assert.ok(dbReady);
		assert.equal(extractCityFromAddress("Самара, ул. Ленина, 1"), "г. Самара");
		assert.equal(extractCityFromAddress("г. Казань, ул. Баумана, 5"), "г. Казань");
		assert.equal(extractCityFromAddress("город Москва, ул. Тверская, 1"), "г. Москва");
		assert.equal(extractCityFromAddress("г Казань, ул. Баумана, 5"), "г. Казань");
		assert.equal(extractCityFromAddress("443001, Самара, ул. Ленина, 1"), "г. Самара");
		assert.equal(extractCityFromAddress("443001, г. Казань, ул. Баумана, 5"), "г. Казань");
		assert.equal(extractCityFromAddress("Санкт-Петербург, Невский пр., 1"), "г. Санкт-Петербург");
		assert.equal(extractCityFromAddress("Ростов-на-Дону, ул. Большая Садовая, 1"), "г. Ростов-на-Дону");
		assert.equal(extractCityFromAddress("ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("Гагарина ул., 5"), "");
		assert.equal(extractCityFromAddress("443001, ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("Самарская область, ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("[черновик]"), "");
		assert.equal(extractCityFromAddress(""), "");
		assert.equal(extractCityFromAddress(null), "");

		const feed = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OK,
				selectTables: ["organizations", "clinics", "users", "service_catalog_items"],
			},
			(tx) =>
				generateYandexMedicineYmlFeed(tx, {
					organizationId: ORG_OK,
					orgSlug: "b360-samara",
					bypassCache: true,
				}),
		);
		assert.ok(feed.xml.includes('<param name="Город">г. Самара</param>'), feed.xml);

		const crossRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_OTHER_RLS, selectTables: ["advance_deposit_taggings", "payments"] },
			(tx) =>
				tx
					.select({ id: advanceDepositTaggings.id })
					.from(advanceDepositTaggings)
					.where(and(eq(advanceDepositTaggings.organizationId, ORG_OK))),
		);
		assert.equal(crossRows.length, 0);
	});
});
