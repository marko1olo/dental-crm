/**
 * Batch346 (PG18 + FORCE RLS):
 * Safe BigInt -> number kopeck conversion across top-8 API modules:
 * 1. requireSafeKopecksNumber & kopecksToNumericString preserve negative kopecks (-150000n -> -1500.00)
 *    and throw RangeError on +2^53+1 (9007199254740993n) and -2^53-1 (-9007199254740993n).
 * 2. shiftReconciliationEngine (calculateShiftTenderTotals & reconcileSingleShift):
 *    - rejects unsafe BIGINT (> MAX_SAFE_INTEGER) across payments, cash_operations, startBalanceKopecks, cash_boxes.balanceKopecks
 *    - handles normal sales, returns, introductions, withdrawals, operational expenses, and exact netRevenue/expectedCash
 *    - preserves negative discrepancyType="shortage" / differenceRub on drawer shortage
 * 3. shiftReconciliationRoutes (GET /api/cashbox/shift, GET /api/fiscal/x-report):
 *    - normal shift and X-report return exact rubles and kopecks; unsafe BIGINT balance fails cleanly (500, no silent rounding)
 * 4. digestRepo (fetchExecutiveEveningMetricsInTx):
 *    - aggregates normal payments, refunds, and revenue attribution cleanly
 *    - rejects unsafe BIGINT payment amount (9007199254740993n) with RangeError
 * 5. budgetSigningService (generateBudgetPortalToken & completeBudgetSigning):
 *    - rejects unsafe item priceKopecks / budget netTotalKopecks with RangeError
 *    - normal signing preserves exact SHA-256 hash format (`totalPriceRub: 12000`, numeric JSON, backward-compatible)
 * 6. statusTreatmentPlanHandler (handleApproveTreatmentPlan & handleUpdateTreatmentPlanStatus):
 *    - normal approve/status update writes exact audit_events.reason sum and invoice
 *    - unsafe totalPriceKopecks throws RangeError without silently rounding
 * 7. pepSigner (handleSignTreatmentPlanPep):
 *    - normal PEP sign preserves exact canonicalPlanSnapshot SHA-256 hash (`totalPriceRub` numeric)
 *    - unsafe totalPriceKopecks throws RangeError
 * 8. VisitWorkOrderService (applyPlanItemsToVisit):
 *    - idempotent replay of already-applied treatmentItems returns exact unitPriceRub/discountRub/priceRub
 *    - unsafe existing treatment_items.priceKopecks throws RangeError
 * 9. cashboxPaymentProcessor (processCashboxPayment logger):
 *    - logger.info receives `amountKopecks` as string (never `Number`, never raw `bigint` crashing JSON.stringify)
 */

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { kopecksToNumericString, kopecksToRubles } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	organizations,
	patients,
	payments,
	portalBudgetTokens,
	revenueAttributionEvents,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { processCashboxPayment } from "../../routes/cashbox/cashboxPaymentProcessor.js";
import {
	calculateShiftTenderTotals,
	reconcileSingleShift,
} from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { registerShiftReconciliationRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";
import {
	handleApproveTreatmentPlan,
	handleUpdateTreatmentPlanStatus,
} from "../../routes/treatmentPlan/handlers/mutations/statusTreatmentPlanHandler.js";
import { handleSignTreatmentPlanPep } from "../../routes/treatmentPlan/pep/pepSigner.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	completeBudgetSigning,
	generateBudgetPortalToken,
} from "../../services/budget/budgetSigningService.js";
import { VisitWorkOrderService } from "../../services/clinical/VisitWorkOrderService.js";
import { fetchExecutiveEveningMetricsInTx } from "../../services/telegram/staffCockpit/digestModules/digestRepo.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch346BigIntTop8-${randomUUID()}`;
const TEST_SECRET = "batch346-synthetic-auth-secret--".padEnd(48, "s");

const OVER_SAFE_POS = 9007199254740993n; // 2^53 + 1 -> Number() silently rounds to 9007199254740992
const OVER_SAFE_NEG = -9007199254740993n; // -2^53 - 1
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

const ORG_OK = fixtureUuid(NS, 1);
const CLINIC_OK = fixtureUuid(NS, 2);
const USER_OK = fixtureUuid(NS, 3);
const PAT_OK = fixtureUuid(NS, 4);
const BOX_MAIN_OK = fixtureUuid(NS, 5);
const SHIFT_OK = fixtureUuid(NS, 6);
const PLAN_APPROVE_OK = fixtureUuid(NS, 7);
const PLAN_STATUS_OK = fixtureUuid(NS, 8);
const PLAN_PEP_OK = fixtureUuid(NS, 9);
const PLAN_BUDGET_OK = fixtureUuid(NS, 10);
const PLAN_VWO_OK = fixtureUuid(NS, 11);
const PLAN_VWO_ITEM_OK = fixtureUuid(NS, 12);
const VISIT_VWO_OK = fixtureUuid(NS, 13);
const EXISTING_TI_OK = fixtureUuid(NS, 14);
const BUDGET_PLAN_ITEM_OK = fixtureUuid(NS, 15);

const ORG_OVER = fixtureUuid(NS, 101);
const CLINIC_OVER = fixtureUuid(NS, 102);
const USER_OVER = fixtureUuid(NS, 103);
const PAT_OVER = fixtureUuid(NS, 104);
const BOX_MAIN_OVER = fixtureUuid(NS, 105);
const SHIFT_OVER = fixtureUuid(NS, 106);
const PLAN_APPROVE_OVER = fixtureUuid(NS, 107);
const PLAN_STATUS_OVER = fixtureUuid(NS, 108);
const PLAN_PEP_OVER = fixtureUuid(NS, 109);
const PLAN_BUDGET_OVER = fixtureUuid(NS, 110);
const PLAN_BUDGET_ITEM_OVER = fixtureUuid(NS, 111);
const PLAN_VWO_OVER = fixtureUuid(NS, 112);
const PLAN_VWO_ITEM_OVER = fixtureUuid(NS, 113);
const VISIT_VWO_OVER = fixtureUuid(NS, 114);
const EXISTING_TI_OVER = fixtureUuid(NS, 115);

const ORG_BOX_OVER = fixtureUuid(NS, 201);
const CLINIC_BOX_OVER = fixtureUuid(NS, 202);
const USER_BOX_OVER = fixtureUuid(NS, 203);
const BOX_MAIN_BOX_OVER = fixtureUuid(NS, 204);
const SHIFT_BOX_OVER = fixtureUuid(NS, 205);

const ORG_SHIFT_START_OVER = fixtureUuid(NS, 301);
const CLINIC_SHIFT_START_OVER = fixtureUuid(NS, 302);
const USER_SHIFT_START_OVER = fixtureUuid(NS, 303);
const BOX_CASHLESS_START_OVER = fixtureUuid(NS, 304);
const SHIFT_CASHLESS_START_OVER = fixtureUuid(NS, 305);

const TINY_PNG_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const TINY_SVG_SIG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M5 20 L40 20 L90 10" stroke="#000" fill="none"/></svg>';

const shiftResponseSchema = z.object({
	success: z.literal(true),
	hasOpenShift: z.literal(true),
	startingBalanceRub: z.number(),
	startingBalanceKopecks: z.number(),
	incomeCashRub: z.number(),
	returnTotalRub: z.number(),
	expectedCashInDrawerRub: z.number(),
});

const xReportResponseSchema = z.object({
	success: z.literal(true),
	totalCashInDrawerRub: z.number(),
	totalCashInDrawerKopecks: z.number(),
	totalIncomeRub: z.number(),
	totalIncomeKopecks: z.number(),
	totalExpenseRub: z.number(),
	totalExpenseKopecks: z.number(),
});

const digestDate = "2026-12-20";
const shiftStart = new Date("2026-12-20T06:00:00.000Z");
const shiftNow = new Date("2026-12-20T15:00:00.000Z");

describe("Batch346: Top-8 API modules safe BigInt kopecks conversions", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let lastRouteError: unknown = null;
	let clinicTokenOk = "";
	let staffTokenOk = "";
	let clinicTokenBoxOver = "";
	let staffTokenBoxOver = "";
	let clinicTokenStartOver = "";
	let staffTokenStartOver = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_OK, ORG_OVER, ORG_BOX_OVER, ORG_SHIFT_START_OVER]);

		// Re-runnable without colliding with append-only audit_events trigger (unique org per run)
		const runId = Date.now().toString(36);
		await withFixtureTenant(ORG_OK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OK, name: "Клиника Батч 346 Норма" });
			await tx.insert(clinics).values({
				id: CLINIC_OK,
				organizationId: ORG_OK,
				name: "Филиал Батч 346 Норма",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_OK,
				organizationId: ORG_OK,
				fullName: "Врач Тестов Б346",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_OK,
				organizationId: ORG_OK,
				fullName: "Пациент Норма Б346",
				phone: "+79991112233",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_MAIN_OK,
				organizationId: ORG_OK,
				name: "Основная касса",
				type: "main",
				isMain: true,
				balanceKopecks: 240000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OK,
				organizationId: ORG_OK,
				cashBoxId: BOX_MAIN_OK,
				shiftNumber: 1,
				status: "open",
				openedAt: shiftStart,
				openedByUserId: USER_OK,
				startBalanceKopecks: 100000n,
				incomeTotalKopecks: 200000n,
				expenseTotalKopecks: 50000n,
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_OK,
					patientId: PAT_OK,
					amountKopecks: 150000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-20T09:00:00.000Z"),
					clientMutationId: "b346-ok-cash",
				},
				{
					organizationId: ORG_OK,
					patientId: PAT_OK,
					amountKopecks: 50000n,
					method: "online",
					status: "paid",
					paidAt: new Date("2026-12-20T10:00:00.000Z"),
					note: "Оплата СБП",
					clientMutationId: "b346-ok-sbp",
				},
				{
					organizationId: ORG_OK,
					patientId: PAT_OK,
					amountKopecks: -25000n,
					method: "cash",
					status: "refunded",
					paidAt: new Date("2026-12-20T11:00:00.000Z"),
					clientMutationId: "b346-ok-ref",
				},
			]);
			await tx.insert(cashOperations).values([
				{
					organizationId: ORG_OK,
					cashBoxId: BOX_MAIN_OK,
					shiftId: SHIFT_OK,
					operationType: "income",
					amountKopecks: 150000n,
					balanceBeforeKopecks: 100000n,
					balanceAfterKopecks: 250000n,
					createdAt: new Date("2026-12-20T09:00:00.000Z"),
				},
				{
					organizationId: ORG_OK,
					cashBoxId: BOX_MAIN_OK,
					shiftId: SHIFT_OK,
					operationType: "income_return",
					amountKopecks: 25000n,
					balanceBeforeKopecks: 250000n,
					balanceAfterKopecks: 225000n,
					reasonText: "Возврат пациенту",
					metadata: { isRefund: true },
					createdAt: new Date("2026-12-20T11:00:00.000Z"),
				},
				{
					organizationId: ORG_OK,
					cashBoxId: BOX_MAIN_OK,
					shiftId: SHIFT_OK,
					operationType: "expense",
					amountKopecks: 10000n,
					balanceBeforeKopecks: 225000n,
					balanceAfterKopecks: 215000n,
					reasonText: "Хозяйственные нужды",
					createdAt: new Date("2026-12-20T12:00:00.000Z"),
				},
				{
					organizationId: ORG_OK,
					cashBoxId: BOX_MAIN_OK,
					shiftId: SHIFT_OK,
					operationType: "introduction",
					amountKopecks: 50000n,
					balanceBeforeKopecks: 215000n,
					balanceAfterKopecks: 265000n,
					createdAt: new Date("2026-12-20T12:30:00.000Z"),
				},
				{
					organizationId: ORG_OK,
					cashBoxId: BOX_MAIN_OK,
					shiftId: SHIFT_OK,
					operationType: "withdrawal",
					amountKopecks: 25000n,
					balanceBeforeKopecks: 265000n,
					balanceAfterKopecks: 240000n,
					createdAt: new Date("2026-12-20T13:00:00.000Z"),
				},
			]);
			await tx.insert(revenueAttributionEvents).values({
				organizationId: ORG_OK,
				patientId: PAT_OK,
				sourceChannel: "sms_recall",
				grossAmountKopecks: 80000n,
				refundedKopecks: 15000n,
				attributedAt: new Date("2026-12-20T10:30:00.000Z"),
			});
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_APPROVE_OK,
					organizationId: ORG_OK,
					patientId: PAT_OK,
					name: "План утверждение норма",
					status: "Draft",
					totalPrice: "12000.00",
					totalPriceKopecks: 1200000n,
					planDiscountKopecks: 200000n,
				},
				{
					id: PLAN_STATUS_OK,
					organizationId: ORG_OK,
					patientId: PAT_OK,
					name: "План статус норма",
					status: "Draft",
					totalPrice: "9000.00",
					totalPriceKopecks: 900000n,
					planDiscountKopecks: 100000n,
				},
				{
					id: PLAN_PEP_OK,
					organizationId: ORG_OK,
					patientId: PAT_OK,
					name: "План ПЭП норма",
					status: "Draft",
					totalPrice: "7500.50",
					totalPriceKopecks: 750050n,
					planDiscountKopecks: 50000n,
				},
				{
					id: PLAN_BUDGET_OK,
					organizationId: ORG_OK,
					patientId: PAT_OK,
					name: "План смета норма",
					status: "Draft",
					totalPrice: "15000.00",
					totalPriceKopecks: 1500000n,
					planDiscountKopecks: 100000n,
				},
				{
					id: PLAN_VWO_OK,
					organizationId: ORG_OK,
					patientId: PAT_OK,
					name: "План наряд норма",
					status: "Approved",
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values([
				{
					id: BUDGET_PLAN_ITEM_OK,
					organizationId: ORG_OK,
					planId: PLAN_BUDGET_OK,
					priceId: "A16.07.002::Пломба световая",
					name: "Пломба световая",
					quantity: 2,
					price: "7500.00",
					discount: "500.00",
					priceKopecks: 750000n,
					discountKopecks: 100000n,
				},
				{
					id: PLAN_VWO_ITEM_OK,
					organizationId: ORG_OK,
					planId: PLAN_VWO_OK,
					priceId: "A16.07.002::Реставрация зуба",
					name: "Реставрация зуба",
					quantity: 1,
					price: "4500.50",
					discount: "500.25",
					priceKopecks: 450050n,
					discountKopecks: 50025n,
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_VWO_OK,
				organizationId: ORG_OK,
				patientId: PAT_OK,
				status: "draft",
			});
			await tx.insert(treatmentItems).values({
				id: EXISTING_TI_OK,
				organizationId: ORG_OK,
				patientId: PAT_OK,
				visitId: VISIT_VWO_OK,
				title: "Реставрация зуба",
				quantity: "1",
				unitPriceKopecks: 450050n,
				discountKopecks: 50025n,
				priceKopecks: 400025n,
				status: "in_progress",
				notes: `[plan_item:${PLAN_VWO_ITEM_OK}] [plan_id:${PLAN_VWO_OK}]`,
			});
		});

		// 2. Seed overflow org (payments/plans/items > Number.MAX_SAFE_INTEGER)
		await withFixtureTenant(ORG_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OVER, name: "Клиника Батч 346 Овер" });
			await tx.insert(clinics).values({
				id: CLINIC_OVER,
				organizationId: ORG_OVER,
				name: "Филиал Батч 346 Овер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_OVER,
				organizationId: ORG_OVER,
				fullName: "Врач Овер Б346",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_OVER,
				organizationId: ORG_OVER,
				fullName: "Пациент Овер Б346",
				phone: "+79994445566",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_MAIN_OVER,
				organizationId: ORG_OVER,
				name: "Основная касса",
				type: "main",
				isMain: true,
				balanceKopecks: 10000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OVER,
				organizationId: ORG_OVER,
				cashBoxId: BOX_MAIN_OVER,
				shiftNumber: 1,
				status: "open",
				openedAt: shiftStart,
				openedByUserId: USER_OVER,
				startBalanceKopecks: 0n,
			});
			await tx.insert(payments).values({
				organizationId: ORG_OVER,
				patientId: PAT_OVER,
				amountKopecks: OVER_SAFE_POS,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-12-20T09:00:00.000Z"),
				clientMutationId: "b346-over-cash",
			});
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_APPROVE_OVER,
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					name: "План утверждение овер",
					status: "Draft",
					totalPrice: "0.00",
					totalPriceKopecks: OVER_SAFE_POS,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_STATUS_OVER,
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					name: "План статус овер",
					status: "Draft",
					totalPrice: "0.00",
					totalPriceKopecks: OVER_SAFE_POS,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_PEP_OVER,
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					name: "План ПЭП овер",
					status: "Draft",
					totalPrice: "0.00",
					totalPriceKopecks: OVER_SAFE_POS,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_BUDGET_OVER,
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					name: "План смета овер",
					status: "Draft",
					totalPrice: "0.00",
					totalPriceKopecks: 0n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_VWO_OVER,
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					name: "План наряд овер",
					status: "Approved",
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values([
				{
					id: PLAN_BUDGET_ITEM_OVER,
					organizationId: ORG_OVER,
					planId: PLAN_BUDGET_OVER,
					priceId: "A16.07.002::Услуга овер",
					name: "Услуга овер",
					quantity: 1,
					price: "0.00",
					discount: "0.00",
					priceKopecks: OVER_SAFE_POS,
					discountKopecks: 0n,
				},
				{
					id: PLAN_VWO_ITEM_OVER,
					organizationId: ORG_OVER,
					planId: PLAN_VWO_OVER,
					priceId: "A16.07.002::Услуга наряда овер",
					name: "Услуга наряда овер",
					quantity: 1,
					price: "100.00",
					discount: "0.00",
					priceKopecks: 10000n,
					discountKopecks: 0n,
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_VWO_OVER,
				organizationId: ORG_OVER,
				patientId: PAT_OVER,
				status: "draft",
			});
			await tx.insert(treatmentItems).values({
				id: EXISTING_TI_OVER,
				organizationId: ORG_OVER,
				patientId: PAT_OVER,
				visitId: VISIT_VWO_OVER,
				title: "Услуга наряда овер",
				quantity: "1",
				unitPriceKopecks: OVER_SAFE_POS,
				discountKopecks: 0n,
				priceKopecks: OVER_SAFE_POS,
				status: "in_progress",
				notes: `[plan_item:${PLAN_VWO_ITEM_OVER}] [plan_id:${PLAN_VWO_OVER}]`,
			});
		});

		// 3. Seed box balance overflow org for shiftReconciliationRoutes HTTP check
		await withFixtureTenant(ORG_BOX_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BOX_OVER, name: "Клиника Батч 346 Касса Овер" });
			await tx.insert(clinics).values({
				id: CLINIC_BOX_OVER,
				organizationId: ORG_BOX_OVER,
				name: "Филиал Батч 346 Касса Овер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_BOX_OVER,
				organizationId: ORG_BOX_OVER,
				fullName: "Кассир Овер Б346",
				role: "owner",
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_MAIN_BOX_OVER,
				organizationId: ORG_BOX_OVER,
				name: "Основная касса",
				type: "main",
				isMain: true,
				balanceKopecks: OVER_SAFE_POS,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_BOX_OVER,
				organizationId: ORG_BOX_OVER,
				cashBoxId: BOX_MAIN_BOX_OVER,
				shiftNumber: 1,
				status: "open",
				openedAt: shiftStart,
				openedByUserId: USER_BOX_OVER,
				startBalanceKopecks: OVER_SAFE_POS,
			});
		});

		// 4. Seed non-main cashless shift with safe box balance but overflowing startBalanceKopecks
		await withFixtureTenant(ORG_SHIFT_START_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_SHIFT_START_OVER, name: "Клиника Батч 346 Старт Овер" });
			await tx.insert(clinics).values({
				id: CLINIC_SHIFT_START_OVER,
				organizationId: ORG_SHIFT_START_OVER,
				name: "Филиал Батч 346 Старт Овер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_SHIFT_START_OVER,
				organizationId: ORG_SHIFT_START_OVER,
				fullName: "Кассир Старт Овер Б346",
				role: "owner",
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_CASHLESS_START_OVER,
				organizationId: ORG_SHIFT_START_OVER,
				name: "Безналичная касса",
				type: "cashless",
				isMain: false,
				isCashless: true,
				balanceKopecks: 10000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_CASHLESS_START_OVER,
				organizationId: ORG_SHIFT_START_OVER,
				cashBoxId: BOX_CASHLESS_START_OVER,
				shiftNumber: 1,
				status: "open",
				openedAt: shiftStart,
				openedByUserId: USER_SHIFT_START_OVER,
				startBalanceKopecks: OVER_SAFE_POS,
			});
		});

		const issuedOk = await issueStaffSession({
			organizationId: ORG_OK,
			user: {
				id: USER_OK,
				fullName: "Врач Тестов Б346",
				role: "owner",
			},
		});
		const issuedBoxOver = await issueStaffSession({
			organizationId: ORG_BOX_OVER,
			user: {
				id: USER_BOX_OVER,
				fullName: "Кассир Овер Б346",
				role: "owner",
			},
		});
		const issuedStartOver = await issueStaffSession({
			organizationId: ORG_SHIFT_START_OVER,
			user: {
				id: USER_SHIFT_START_OVER,
				fullName: "Кассир Старт Овер Б346",
				role: "owner",
			},
		});
		clinicTokenOk = signToken({ organizationId: ORG_OK, iat: Date.now() }, TEST_SECRET);
		staffTokenOk = issuedOk.staffToken;
		clinicTokenBoxOver = signToken({ organizationId: ORG_BOX_OVER, iat: Date.now() }, TEST_SECRET);
		staffTokenBoxOver = issuedBoxOver.staffToken;
		clinicTokenStartOver = signToken({ organizationId: ORG_SHIFT_START_OVER, iat: Date.now() }, TEST_SECRET);
		staffTokenStartOver = issuedStartOver.staffToken;

		app = createTenantTestApp();
		app.setErrorHandler((err, _req, reply) => {
			lastRouteError = err;
			return reply.code(500).send({
				error: err instanceof Error ? err.name : "InternalError",
				message: err instanceof Error ? err.message : String(err),
			});
		});
		await app.register(async (instance) => {
			registerShiftReconciliationRoutes(instance);
			instance.post("/__probe/approve/:id", async (req, reply) => {
				return handleApproveTreatmentPlan(req, reply, ORG_OK, undefined, undefined, USER_OK);
			});
			instance.post("/__probe/approve-over/:id", async (req, reply) => {
				return handleApproveTreatmentPlan(req, reply, ORG_OVER, undefined, undefined, USER_OVER);
			});
			instance.patch("/__probe/status/:id", async (req, reply) => {
				return handleUpdateTreatmentPlanStatus(req, reply, ORG_OK, undefined, undefined, USER_OK);
			});
			instance.patch("/__probe/status-over/:id", async (req, reply) => {
				return handleUpdateTreatmentPlanStatus(req, reply, ORG_OVER, undefined, undefined, USER_OVER);
			});
			instance.post("/__probe/pep/:id", async (req, reply) => {
				return handleSignTreatmentPlanPep(req, reply, ORG_OK, undefined, undefined, USER_OK);
			});
			instance.post("/__probe/pep-over/:id", async (req, reply) => {
				return handleSignTreatmentPlanPep(req, reply, ORG_OVER, undefined, undefined, USER_OVER);
			});
		});
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_OK, ORG_OVER, ORG_BOX_OVER, ORG_SHIFT_START_OVER]);
		process.env.NODE_ENV = savedEnv.NODE_ENV;
		process.env.AUTH_TOKEN_SECRET = savedEnv.AUTH_TOKEN_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS =
			savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS =
			savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		resetAuthSecretCacheForTests();
	});

	it("1. requireSafeKopecksNumber and kopecksToNumericString preserve negative kopecks and reject ±(2^53+1)", () => {
		assert.equal(requireSafeKopecksNumber(-150000n, "refund"), -150000);
		assert.equal(kopecksToNumericString(-150000n), "-1500.00");
		assert.equal(kopecksToRubles(requireSafeKopecksNumber(-150000n, "refund")), -1500);
		assert.equal(requireSafeKopecksNumber(null, "nullable"), 0);
		assert.equal(requireSafeKopecksNumber(undefined, "undef"), 0);
		assert.equal(requireSafeKopecksNumber(MAX_SAFE, "max_safe"), Number.MAX_SAFE_INTEGER);
		assert.throws(() => requireSafeKopecksNumber(OVER_SAFE_POS, "pos_over"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(OVER_SAFE_NEG, "neg_over"), RangeError);
	});

	it("2. shiftReconciliationEngine computes exact sales/returns/shortage and rejects unsafe BIGINT", async () => {
		await withFixtureTenant(ORG_OK, async (tx) => {
			const [shift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(eq(cashBoxShifts.id, SHIFT_OK));
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.id, BOX_MAIN_OK));
			assert.ok(shift && box);

			const totals = await calculateShiftTenderTotals(tx, ORG_OK, shift, box, shiftNow);
			assert.equal(totals.incomeCashRub, 1500);
			assert.equal(totals.incomeSbpRub, 500);
			assert.equal(totals.returnTotalRub, 250);
			assert.equal(totals.operationalExpenseRub, 100);
			assert.equal(totals.totalIntroductionsRub, 500);
			assert.equal(totals.totalWithdrawalsRub, 250);
			assert.equal(totals.netRevenueRub, 1750);
			// start 1000 + cash 1500 + intro 500 - withdraw 250 - expense 100 - return 250 = 2400
			assert.equal(totals.expectedCashInDrawerRub, 2400);

			const shortageRes = await reconcileSingleShift(
				tx,
				ORG_OK,
				shift,
				box,
				{ countedCashRub: 2200 },
				USER_OK,
				shiftNow,
			);
			assert.equal(shortageRes.discrepancyType, "shortage");
			assert.equal(shortageRes.differenceRub, -200);
			assert.equal(shortageRes.isBalanced, false);
		});

		await withFixtureTenant(ORG_OVER, async (tx) => {
			const [shift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(eq(cashBoxShifts.id, SHIFT_OVER));
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.id, BOX_MAIN_OVER));
			assert.ok(shift && box);

			await assert.rejects(
				() => calculateShiftTenderTotals(tx, ORG_OVER, shift, box, shiftNow),
				(err: unknown) =>
					err instanceof RangeError &&
					err.message.includes("out of safe integer range") &&
					err.message.includes(String(OVER_SAFE_POS)),
			);
		});
	});

	it("3. shiftReconciliationRoutes GET /api/cashbox/shift and /api/fiscal/x-report stay exact and reject unsafe BIGINT", async () => {
		const shiftOkRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shift",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenOk,
				[STAFF_TOKEN_HEADER]: staffTokenOk,
			},
		});
		assert.equal(shiftOkRes.statusCode, 200);
		const shiftParsed = shiftResponseSchema.parse(shiftOkRes.json());
		assert.equal(shiftParsed.startingBalanceRub, 1000);
		assert.equal(shiftParsed.startingBalanceKopecks, 100000);
		assert.equal(shiftParsed.incomeCashRub, 1500);
		assert.equal(shiftParsed.returnTotalRub, 250);
		assert.equal(shiftParsed.expectedCashInDrawerRub, 2400);

		const xOkRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/x-report",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenOk,
				[STAFF_TOKEN_HEADER]: staffTokenOk,
			},
		});
		assert.equal(xOkRes.statusCode, 200);
		const xParsed = xReportResponseSchema.parse(xOkRes.json());
		assert.equal(xParsed.totalCashInDrawerRub, 2400);
		assert.equal(xParsed.totalCashInDrawerKopecks, 240000);
		assert.equal(xParsed.totalIncomeRub, 2000);
		assert.equal(xParsed.totalExpenseRub, 500);

		lastRouteError = null;
		const shiftOverRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shift",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenBoxOver,
				[STAFF_TOKEN_HEADER]: staffTokenBoxOver,
			},
		});
		assert.equal(shiftOverRes.statusCode, 500);
		assert.ok(
			lastRouteError instanceof RangeError &&
				lastRouteError.message.includes(`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`),
			`Expected RangeError for ${OVER_SAFE_POS}, got: ${String(lastRouteError)}`,
		);

		lastRouteError = null;
		const xOverRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/x-report",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenBoxOver,
				[STAFF_TOKEN_HEADER]: staffTokenBoxOver,
			},
		});
		assert.equal(xOverRes.statusCode, 500);
		assert.ok(
			lastRouteError instanceof RangeError &&
				lastRouteError.message.includes(`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`),
			`Expected RangeError for ${OVER_SAFE_POS}, got: ${String(lastRouteError)}`,
		);

		// Non-main shift with safe balanceKopecks ensures shiftReconciliationRoutes startingBalanceKopSafe guard fires directly (kills M7)
		lastRouteError = null;
		const startOverRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shift",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenStartOver,
				[STAFF_TOKEN_HEADER]: staffTokenStartOver,
			},
		});
		assert.equal(startOverRes.statusCode, 500);
		assert.ok(
			lastRouteError instanceof RangeError &&
				lastRouteError.message.includes(`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`),
			`Expected RangeError for startBalanceKopecks ${OVER_SAFE_POS}, got: ${String(lastRouteError)}`,
		);
	});

	it("4. digestRepo fetchExecutiveEveningMetricsInTx computes normal day with refund and rejects unsafe BIGINT", async () => {
		const okDigest = await withTenantReadCtx(ORG_OK, (tx) =>
			fetchExecutiveEveningMetricsInTx(tx, {
				organizationId: ORG_OK,
				dateKey: digestDate,
			}),
		);
		assert.equal(okDigest.metrics.totalRevenue, 2000);
		assert.equal(okDigest.metrics.cashRevenue, 1500);
		assert.equal(okDigest.metrics.sbpRevenue, 500);
		assert.equal(okDigest.metrics.refundedRub, 250);
		assert.equal(okDigest.metrics.netCashRub, 1750);
		assert.equal(okDigest.metrics.autopilotAttributedRub, 650);

		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_OVER, (tx) =>
					fetchExecutiveEveningMetricsInTx(tx, {
						organizationId: ORG_OVER,
						dateKey: digestDate,
					}),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("out of safe integer range") &&
				err.message.includes(String(OVER_SAFE_POS)),
		);
	});

	it("5. budgetSigningService rejects unsafe BIGINT and preserves exact SHA-256 hash format on sign", async () => {
		await assert.rejects(
			() =>
				generateBudgetPortalToken({
					organizationId: ORG_OVER,
					patientId: PAT_OVER,
					planId: PLAN_BUDGET_OVER,
				}),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("out of safe integer range") &&
				err.message.includes(String(OVER_SAFE_POS)),
		);

		const created = await generateBudgetPortalToken({
			organizationId: ORG_OK,
			patientId: PAT_OK,
			planId: PLAN_BUDGET_OK,
			authMethod: "none",
		});
		const [loadedBudget] = await withTenantReadCtx(ORG_OK, (tx) =>
			tx
				.select()
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, created.token)),
		);
		assert.ok(loadedBudget);

		const mockLogger: FastifyBaseLogger = app.log;
		const signResult = await completeBudgetSigning({
			budget: loadedBudget,
			parsedSignData: {
				signerName: "Пациент Норма Б346",
				signaturePng: TINY_PNG_DATA_URL,
				signatureSvg: TINY_SVG_SIG,
				relationship: "patient",
				selectedTierId: "optimum",
			},
			clientIp: "127.0.0.1",
			clientIpHash: "hash346",
			userAgent: "batch346-test",
			log: mockLogger,
		});
		const expectedDocData = JSON.stringify({
			token: loadedBudget.token,
			planId: loadedBudget.planId,
			totalPriceKopecks: 1400000,
			totalPriceRub: 14000,
			signer: "Пациент Норма Б346",
			signedAtIso: signResult.signedAt.toISOString(),
			ipHash: "hash346",
			trustLevel: "anonymous_consent",
		});
		assert.equal(
			signResult.documentHash,
			createHash("sha256").update(expectedDocData).digest("hex"),
		);

		await assert.rejects(
			() =>
				completeBudgetSigning({
					budget: {
						...loadedBudget,
						token: `pbt_over_${randomUUID().replace(/-/g, "")}`,
						netTotalKopecks: OVER_SAFE_POS,
					},
					parsedSignData: {
						signerName: "Пациент Овер",
						signaturePng: TINY_PNG_DATA_URL,
						signatureSvg: TINY_SVG_SIG,
						relationship: "patient",
						selectedTierId: "optimum",
					},
					clientIp: "127.0.0.1",
					clientIpHash: "hash346",
					userAgent: "batch346-test",
					log: mockLogger,
				}),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("out of safe integer range") &&
				err.message.includes(String(OVER_SAFE_POS)),
		);
	});

	it("6. statusTreatmentPlanHandler approves normal plans with exact audit text and rejects unsafe BIGINT", async () => {
		const approveOkRes = await app.inject({
			method: "POST",
			url: `/__probe/approve/${PLAN_APPROVE_OK}`,
			payload: { selectedTier: "optimum" },
		});
		assert.equal(approveOkRes.statusCode, 200);
		const [approveAudit] = await withTenantReadCtx(ORG_OK, (tx) =>
			tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_OK),
						eq(auditEvents.entityId, PLAN_APPROVE_OK),
						eq(auditEvents.action, "TREATMENT_PLAN_APPROVED"),
					),
				),
		);
		assert.ok(
			approveAudit?.reason?.includes("12000.00"),
			`Expected currency-neutral sum "12000.00" in audit reason (batch537), got: ${String(approveAudit?.reason)}`,
		);
		assert.equal(
			approveAudit?.reason?.includes("₽") ?? false,
			false,
			"Audit reason must stay currency-neutral without hardcoded ₽",
		);

		const statusOkRes = await app.inject({
			method: "PATCH",
			url: `/__probe/status/${PLAN_STATUS_OK}`,
			payload: { status: "Approved" },
		});
		assert.equal(statusOkRes.statusCode, 200);

		lastRouteError = null;
		const approveOverRes = await app.inject({
			method: "POST",
			url: `/__probe/approve-over/${PLAN_APPROVE_OVER}`,
			payload: {},
		});
		assert.equal(approveOverRes.statusCode, 500);
		assert.ok(
			lastRouteError instanceof RangeError &&
				lastRouteError.message.includes(`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`),
			`Expected RangeError for ${OVER_SAFE_POS}, got: ${String(lastRouteError)}`,
		);

		lastRouteError = null;
		const statusOverRes = await app.inject({
			method: "PATCH",
			url: `/__probe/status-over/${PLAN_STATUS_OVER}`,
			payload: { status: "Approved" },
		});
		assert.equal(statusOverRes.statusCode, 500);
		assert.ok(
			lastRouteError instanceof RangeError &&
				lastRouteError.message.includes(`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`),
			`Expected RangeError for ${OVER_SAFE_POS}, got: ${String(lastRouteError)}`,
		);
	});

	it("7. pepSigner preserves exact SHA-256 snapshot hash format and rejects unsafe BIGINT", async () => {
		const pepOkRes = await app.inject({
			method: "POST",
			url: `/__probe/pep/${PLAN_PEP_OK}`,
			payload: {
				action: "confirm",
				method: "paper",
				signerName: "Пациент Норма Б346",
				phone: "+79991112233",
			},
		});
		assert.equal(pepOkRes.statusCode, 200);
		const pepParsed = z
			.object({
				success: z.literal(true),
				documentHash: z.string().length(64),
			})
			.parse(pepOkRes.json());
		const expectedSnapshot = {
			planId: PLAN_PEP_OK,
			patientId: PAT_OK,
			organizationId: ORG_OK,
			name: "План ПЭП норма",
			diagnosisIcd10: null,
			priceFreezePolicy: "standard_30_days",
			discountMode: "plan_fixed",
			totalPriceKopecks: "750050",
			planDiscountKopecks: "50000",
			totalPriceRub: 7500.5,
			signerName: "Пациент Норма Б346",
			signerPhone: "+79991112233",
			stages: [],
			items: [],
		};
		assert.equal(
			pepParsed.documentHash,
			createHash("sha256").update(JSON.stringify(expectedSnapshot)).digest("hex"),
		);

		lastRouteError = null;
		const pepOverRes = await app.inject({
			method: "POST",
			url: `/__probe/pep-over/${PLAN_PEP_OVER}`,
			payload: {
				action: "confirm",
				method: "paper",
				signerName: "Пациент Овер Б346",
				phone: "+79994445566",
			},
		});
		assert.equal(pepOverRes.statusCode, 500);
		assert.ok(
			lastRouteError instanceof RangeError &&
				lastRouteError.message.includes(`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`),
			`Expected RangeError for ${OVER_SAFE_POS}, got: ${String(lastRouteError)}`,
		);
	});

	it("8. VisitWorkOrderService idempotent replay returns exact rubles and rejects unsafe existing item BIGINT", async () => {
		const replayOk = await VisitWorkOrderService.applyPlanItemsToVisit({
			organizationId: ORG_OK,
			visitId: VISIT_VWO_OK,
			planId: PLAN_VWO_OK,
			itemIds: [PLAN_VWO_ITEM_OK],
		});
		assert.equal(replayOk.alreadyAppliedItemsCount, 1);
		assert.equal(replayOk.items[0]?.unitPriceRub, 4500.5);
		assert.equal(replayOk.items[0]?.discountRub, 500.25);
		assert.equal(replayOk.items[0]?.priceRub, 4000.25);

		await assert.rejects(
			() =>
				VisitWorkOrderService.applyPlanItemsToVisit({
					organizationId: ORG_OVER,
					visitId: VISIT_VWO_OVER,
					planId: PLAN_VWO_OVER,
					itemIds: [PLAN_VWO_ITEM_OVER],
				}),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("out of safe integer range") &&
				err.message.includes(String(OVER_SAFE_POS)),
		);
	});

	it("9. cashboxPaymentProcessor logs totalKopecks as a decimal string without JSON.stringify crash", async () => {
		const loggedPayloads: unknown[] = [];
		const fakeLogger: FastifyBaseLogger = {
			level: "info",
			fatal: () => undefined,
			error: () => undefined,
			warn: () => undefined,
			info: (obj: unknown) => {
				loggedPayloads.push(obj);
			},
			debug: () => undefined,
			trace: () => undefined,
			silent: () => undefined,
			child: () => fakeLogger,
		};

		// Raw unsafe bigint is rejected by validatePaymentInput (RangeError from requireSafeKopecksNumber)
		await assert.rejects(
			() =>
				processCashboxPayment(
					ORG_OK,
					{
						patientId: PAT_OK,
						amountKopecks: 9007199254740993n,
						method: "cash",
						clientMutationId: `b346-log-${randomUUID()}`,
					},
					undefined,
					fakeLogger,
					undefined,
					USER_OK,
				),
			RangeError,
		);

		// Valid payment logs amountKopecks strictly as a decimal string (never number/raw bigint)
		const okOutcome = await processCashboxPayment(
			ORG_OK,
			{
				patientId: PAT_OK,
				amountKopecks: 12345,
				method: "cash",
				clientMutationId: `b346-log-ok-${randomUUID()}`,
				paidAt: shiftNow.toISOString(),
			},
			undefined,
			fakeLogger,
			undefined,
			USER_OK,
		);
		const logged = loggedPayloads.find(
			(p) => typeof p === "object" && p !== null && "amountKopecks" in p,
		);
		assert.ok(logged && typeof logged === "object");
		assert.equal(Reflect.get(logged, "amountKopecks"), "12345");
		assert.equal(typeof Reflect.get(logged, "amountKopecks"), "string");
		assert.doesNotThrow(() => JSON.stringify(logged));
		assert.equal(okOutcome.statusCode, 400);
		assert.equal(
			Reflect.get(okOutcome.body, "error"),
			"ShiftExpiredError",
		);
	});
});
