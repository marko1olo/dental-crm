/**
 * Batch352 — Residual kopecksToRubles(Number(...)) BigInt precision fixes & PDN leap-year safety (6G, PG18).
 *
 * Covers:
 * 1. Exact BigInt boundaries (MAX_SAFE_INTEGER + 1n, 2^53 + 1, -MAX_SAFE_INTEGER - 2n), negatives, 0n, null.
 * 2. biAnalyticsCohorts (computeCohortLtvAll & computeDoctorProfitabilityAll): negative refunds & unsafe BigInt RangeError.
 * 3. recipeForService (priceKopecks ?? basePriceKopecks) & applyCanonicalProcedureDeduction (unitCostKopecks/unitCostRub).
 * 4. mdlpOutboxService.enqueueVisitOutbox: null costKopecks preserves costRub: null; unsafe BigInt throws RangeError.
 * 5. payrollSettlementDbQueries.closeSettlementPeriodInDb: safe error message format & unsafe BigInt RangeError.
 * 6. Fastify routes & handlers: loyaltyBalanceRoutes (paymentId/invoiceId BigInt sum/null), financialPnl (expenseOps),
 *    createInvoiceHandler (idempotent replay), updateTreatmentPlanHandler, upsertPatientTreatmentPlanHandler,
 *    stageTransitionHandler.
 * 7. pdnComplianceAndLnaService.createPdnDestructionActInTx: leap-year 2024-02-29 +3y -> 2027-02-28 & +25y -> 2049-02-28
 *    (plus UTC vs Europe/Moscow midnight boundary via addCalendarMonthsInClinicTz).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	addCalendarMonthsInClinicTz,
	generateUuidV7,
	kopecksToRubles,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { endPool } from "../../db/client.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	inventoryItems,
	mdlpItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentConsumables,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { MoneyBigIntError, toBigIntKopecks } from "../../lib/moneyBigint.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { handleCreateInvoice } from "../../routes/invoiceRoutes/handlers/createInvoiceHandler.js";
import { registerLoyaltyBalanceRoutes } from "../../routes/loyaltyModules/loyaltyBalanceRoutes.js";
import { closeSettlementPeriodInDb } from "../../routes/payrollSettlementDbQueries.js";
import { handleUpdateTreatmentPlan } from "../../routes/treatmentPlan/handlers/mutations/updateTreatmentPlanHandler.js";
import { handleUpsertPatientTreatmentPlan } from "../../routes/treatmentPlan/handlers/mutations/upsertPatientTreatmentPlanHandler.js";
import { handleStageTransition } from "../../routes/treatmentPlan/stageTransitionHandler.js";
import { mdlpOutboxTable } from "../../db/schema/inventory/mdlpOutboxTable.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	computeCohortLtvAll,
	computeDoctorProfitabilityAll,
} from "../../services/biAnalytics/biAnalyticsCohorts.js";
import { mdlpOutboxService } from "../../services/mdlp/mdlpOutboxService.js";
import { createPdnDestructionActInTx } from "../../services/medlegal/pdnComplianceAndLnaService.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import { getRecipeForService } from "../../services/treatmentConsumables/recipeService/recipeForService.js";
import { applyCanonicalProcedureDeduction } from "../../services/treatmentConsumables/stockDeductionModules/procedureApplyDeductionHandler.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch352-${randomUUID()}`;
const ORG_MAIN = fixtureUuid(NS, 1);
const ORG_BI_NEG = fixtureUuid(NS, 2);
const ORG_BI_OVER = fixtureUuid(NS, 3);
const ORG_BI_NEG_OVER = fixtureUuid(NS, 4);
const ORG_PDN_UTC = fixtureUuid(NS, 5);
const ORG_PNL_EXP = fixtureUuid(NS, 6);
const ALL_ORGS = [ORG_MAIN, ORG_BI_NEG, ORG_BI_OVER, ORG_BI_NEG_OVER, ORG_PDN_UTC, ORG_PNL_EXP] as const;

const CLINIC_MAIN = fixtureUuid(NS, 10);
const CLINIC_PDN_UTC = fixtureUuid(NS, 11);
const CLINIC_PNL_EXP = fixtureUuid(NS, 12);
const USER_OWNER = fixtureUuid(NS, 20);
const USER_DOCTOR_BI = fixtureUuid(NS, 21);
const USER_DOCTOR_PAYROLL = fixtureUuid(NS, 22);
const USER_OWNER_PNL_EXP = fixtureUuid(NS, 23);

const PAT_MAIN = fixtureUuid(NS, 30);
const PAT_BI_NEG = fixtureUuid(NS, 31);
const PAT_BI_OVER = fixtureUuid(NS, 32);
const PAT_BI_NEG_OVER = fixtureUuid(NS, 33);
const PAT_PDN_UTC = fixtureUuid(NS, 34);

const VISIT_BI_NEG = fixtureUuid(NS, 40);
const VISIT_BI_OVER = fixtureUuid(NS, 41);
const VISIT_BI_NEG_OVER = fixtureUuid(NS, 42);
const VISIT_MDLP_NULL = fixtureUuid(NS, 43);
const VISIT_MDLP_SAFE = fixtureUuid(NS, 44);
const VISIT_MDLP_OVER = fixtureUuid(NS, 45);
const VISIT_INVOICE_REPLAY = fixtureUuid(NS, 46);
const VISIT_PDN_LEAP = fixtureUuid(NS, 47);

const SVC_SAFE_BASE = fixtureUuid(NS, 50);
const SVC_OVER_PRICE = fixtureUuid(NS, 51);
const SVC_DEDUCT_SAFE = fixtureUuid(NS, 52);
const SVC_DEDUCT_OVER = fixtureUuid(NS, 53);

const INV_ITEM_SAFE = fixtureUuid(NS, 60);
const INV_ITEM_OVER = fixtureUuid(NS, 61);

const INVOICE_REPLAY_OVER = fixtureUuid(NS, 70);
const INVOICE_LOYALTY_OVER_SUM = fixtureUuid(NS, 71);
const PAY_LOYALTY_OVER = fixtureUuid(NS, 80);
const PAY_LOYALTY_ZERO = fixtureUuid(NS, 81);
const PAY_LOYALTY_SAFE = fixtureUuid(NS, 82);
const PAY_LOYALTY_SUM_1 = fixtureUuid(NS, 83);
const PAY_LOYALTY_SUM_2 = fixtureUuid(NS, 84);

const CASHBOX_PAYROLL = fixtureUuid(NS, 90);
const CASHBOX_PNL_EXP = fixtureUuid(NS, 91);
const PLAN_OVER = fixtureUuid(NS, 95);
const PLAN_SAFE_DISC = fixtureUuid(NS, 96);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER); // 9007199254740991n
const MAX_SAFE_PLUS_1 = MAX_SAFE + 1n; // 9007199254740992n
const OVER_SAFE_ODD = 9007199254740993n; // 2^53 + 1 -> Number() silently rounds
const NEG_MAX_SAFE_MINUS_2 = -MAX_SAFE - 2n; // -9007199254740993n
const NEG_MAX_SAFE_MINUS_1 = -MAX_SAFE - 1n; // -9007199254740992n

function buildErrorCapturingApp(base: FastifyInstance): void {
	base.setErrorHandler((err, _req, reply) => {
		const statusCode =
			err instanceof MedLegalDomainError
				? err.statusCode
				: typeof err === "object" && err !== null && "statusCode" in err && typeof err.statusCode === "number"
					? err.statusCode
					: 500;
		return reply.code(statusCode).send({
			error: err instanceof Error ? err.name : "Error",
			message: err instanceof Error ? err.message : String(err),
		});
	});
}

describe("Batch352: Residual kopecksToRubles(Number) removal & PDN leap-year safety (6G, PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerHeaders: Record<string, string> = {};
	let pnlExpHeaders: Record<string, string> = {};

	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAIN,
				name: "Клиника Batch352 Основная",
			});
			await tx.insert(clinics).values({
				id: CLINIC_MAIN,
				organizationId: ORG_MAIN,
				name: "Филиал Batch352",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: USER_OWNER,
					organizationId: ORG_MAIN,
					fullName: "Владелец Batch352",
					role: "owner",
					isActive: true,
				},
				{
					id: USER_DOCTOR_PAYROLL,
					organizationId: ORG_MAIN,
					fullName: "Врач ЗП Batch352",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PAT_MAIN,
				organizationId: ORG_MAIN,
				fullName: "Пациент Batch352",
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_SAFE_BASE,
					organizationId: ORG_MAIN,
					code: "B352-SAFE",
					title: "Безопасная услуга",
					priceKopecks: 250050n,
					basePriceKopecks: 200000n,
				},
				{
					id: SVC_OVER_PRICE,
					organizationId: ORG_MAIN,
					code: "B352-OVER",
					title: "Сверхбольшая услуга",
					priceKopecks: OVER_SAFE_ODD,
					basePriceKopecks: 1000n,
				},
				{
					id: SVC_DEDUCT_SAFE,
					organizationId: ORG_MAIN,
					code: "B352-DED-SAFE",
					title: "Списание безопасное",
					priceKopecks: 100000n,
				},
				{
					id: SVC_DEDUCT_OVER,
					organizationId: ORG_MAIN,
					code: "B352-DED-OVER",
					title: "Списание сверхбольшое",
					priceKopecks: 100000n,
				},
			]);
			await tx.insert(inventoryItems).values([
				{
					id: INV_ITEM_SAFE,
					organizationId: ORG_MAIN,
					name: "Расходник безопасный",
					unit: "шт",
					currentQty: "10.000",
					unitCostKopecks: 12345n,
				},
				{
					id: INV_ITEM_OVER,
					organizationId: ORG_MAIN,
					name: "Расходник сверхбольшой",
					unit: "шт",
					currentQty: "10.000",
					unitCostKopecks: OVER_SAFE_ODD,
				},
			]);
			await tx.insert(treatmentConsumables).values([
				{
					organizationId: ORG_MAIN,
					catalogItemCode: "B352-DED-SAFE",
					inventoryItemId: INV_ITEM_SAFE,
					quantity: "1.0000",
				},
				{
					organizationId: ORG_MAIN,
					catalogItemCode: "B352-DED-OVER",
					inventoryItemId: INV_ITEM_OVER,
					quantity: "1.0000",
				},
			]);
			await tx.insert(mdlpItems).values([
				{
					organizationId: ORG_MAIN,
					sgtin: "04600000000001SERIAL0000001",
					gtin: "04600000000001",
					serialNumber: "SERIAL0000001",
					rawBarcode: "010460000000000121SERIAL0000001",
					tradeName: "Анестетик без цены",
					visitId: VISIT_MDLP_NULL,
					costKopecks: null,
					status: "in_stock",
				},
				{
					organizationId: ORG_MAIN,
					sgtin: "04600000000001SERIAL0000002",
					gtin: "04600000000001",
					serialNumber: "SERIAL0000002",
					rawBarcode: "010460000000000121SERIAL0000002",
					tradeName: "Анестетик безопасный",
					visitId: VISIT_MDLP_SAFE,
					costKopecks: 150050n,
					status: "in_stock",
				},
				{
					organizationId: ORG_MAIN,
					sgtin: "04600000000001SERIAL0000003",
					gtin: "04600000000001",
					serialNumber: "SERIAL0000003",
					rawBarcode: "010460000000000121SERIAL0000003",
					tradeName: "Анестетик сверхбольшой",
					visitId: VISIT_MDLP_OVER,
					costKopecks: OVER_SAFE_ODD,
					status: "in_stock",
				},
			]);
			await tx.insert(cashBoxes).values({
				id: CASHBOX_PAYROLL,
				organizationId: ORG_MAIN,
				name: "Главная касса Batch352",
				type: "main",
				balanceKopecks: 10000n,
				isMain: true,
				isLocked: false,
			});
			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_REPLAY_OVER,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					visitId: VISIT_INVOICE_REPLAY,
					totalPriceKopecks: OVER_SAFE_ODD,
					status: "issued",
				},
				{
					id: INVOICE_LOYALTY_OVER_SUM,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					totalPriceKopecks: 10000n,
					status: "paid",
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_LOYALTY_OVER,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					amountKopecks: OVER_SAFE_ODD,
					method: "card",
					status: "paid",
					clientMutationId: "b352-loy-over",
				},
				{
					id: PAY_LOYALTY_ZERO,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					amountKopecks: 0n,
					method: "card",
					status: "paid",
					clientMutationId: "b352-loy-zero",
				},
				{
					id: PAY_LOYALTY_SAFE,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					amountKopecks: 100000n,
					method: "card",
					status: "paid",
					clientMutationId: "b352-loy-safe",
				},
				{
					id: PAY_LOYALTY_SUM_1,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					invoiceId: INVOICE_LOYALTY_OVER_SUM,
					amountKopecks: MAX_SAFE,
					method: "card",
					status: "paid",
					clientMutationId: "b352-loy-sum-1",
				},
				{
					id: PAY_LOYALTY_SUM_2,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					invoiceId: INVOICE_LOYALTY_OVER_SUM,
					amountKopecks: 2n,
					method: "cash",
					status: "paid",
					clientMutationId: "b352-loy-sum-2",
				},
			]);
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_OVER,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					name: "План со сверхбольшой скидкой",
					status: "Draft",
					totalPrice: "1000.00",
					totalPriceKopecks: 100000n,
					planDiscountKopecks: OVER_SAFE_ODD,
					discountMode: "plan_fixed",
				},
				{
					id: PLAN_SAFE_DISC,
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					name: "План с сохраняемой скидкой",
					status: "Draft",
					totalPrice: "800.00",
					totalPriceKopecks: 80000n,
					planDiscountKopecks: 20000n,
					discountMode: "plan_fixed",
				},
			]);
			await tx.insert(cashOperations).values({
				organizationId: ORG_MAIN,
				cashBoxId: CASHBOX_PAYROLL,
				operationType: "expense",
				amountKopecks: OVER_SAFE_ODD,
				balanceBeforeKopecks: OVER_SAFE_ODD,
				balanceAfterKopecks: 0n,
				reasonCode: 10,
				reasonText: "Сверхбольшой расход для теста P&L",
			});
		});

		await withFixtureTenant(ORG_BI_NEG, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_NEG, name: "Клиника BI Возврат" });
			await tx.insert(clinics).values({
				organizationId: ORG_BI_NEG,
				name: "Филиал BI Возврат",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_DOCTOR_BI,
				organizationId: ORG_BI_NEG,
				fullName: "Врач Возврат BI",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_BI_NEG,
				organizationId: ORG_BI_NEG,
				fullName: "Пациент Возврат BI",
			});
			await tx.insert(visits).values({
				id: VISIT_BI_NEG,
				organizationId: ORG_BI_NEG,
				patientId: PAT_BI_NEG,
				doctorUserId: USER_DOCTOR_BI,
			});
			await tx.insert(visitDiaries).values({
				organizationId: ORG_BI_NEG,
				visitId: VISIT_BI_NEG,
				patientId: PAT_BI_NEG,
				doctorId: USER_DOCTOR_BI,
			});
			await tx.insert(payments).values({
				organizationId: ORG_BI_NEG,
				patientId: PAT_BI_NEG,
				visitId: VISIT_BI_NEG,
				amountKopecks: -150000n,
				method: "cash",
				status: "refunded",
				clientMutationId: "b352-bi-neg",
			});
		});

		await withFixtureTenant(ORG_BI_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_OVER, name: "Клиника BI Овер" });
			await tx.insert(clinics).values({
				organizationId: ORG_BI_OVER,
				name: "Филиал BI Овер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PAT_BI_OVER,
				organizationId: ORG_BI_OVER,
				fullName: "Пациент BI Овер",
			});
			await tx.insert(visits).values({
				id: VISIT_BI_OVER,
				organizationId: ORG_BI_OVER,
				patientId: PAT_BI_OVER,
			});
			await tx.insert(payments).values({
				organizationId: ORG_BI_OVER,
				patientId: PAT_BI_OVER,
				visitId: VISIT_BI_OVER,
				amountKopecks: OVER_SAFE_ODD,
				method: "card",
				status: "paid",
				clientMutationId: "b352-bi-over",
			});
		});

		await withFixtureTenant(ORG_BI_NEG_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_NEG_OVER, name: "Клиника BI НегОвер" });
			await tx.insert(clinics).values({
				organizationId: ORG_BI_NEG_OVER,
				name: "Филиал BI НегОвер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PAT_BI_NEG_OVER,
				organizationId: ORG_BI_NEG_OVER,
				fullName: "Пациент BI НегОвер",
			});
			await tx.insert(visits).values({
				id: VISIT_BI_NEG_OVER,
				organizationId: ORG_BI_NEG_OVER,
				patientId: PAT_BI_NEG_OVER,
			});
			await tx.insert(payments).values({
				organizationId: ORG_BI_NEG_OVER,
				patientId: PAT_BI_NEG_OVER,
				visitId: VISIT_BI_NEG_OVER,
				amountKopecks: NEG_MAX_SAFE_MINUS_2,
				method: "cash",
				status: "refunded",
				clientMutationId: "b352-bi-neg-over",
			});
		});

		await withFixtureTenant(ORG_PDN_UTC, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PDN_UTC, name: "Клиника PDN UTC" });
			await tx.insert(clinics).values({
				id: CLINIC_PDN_UTC,
				organizationId: ORG_PDN_UTC,
				name: "Филиал PDN UTC",
				timezone: "UTC",
			});
			await tx.insert(patients).values({
				id: PAT_PDN_UTC,
				organizationId: ORG_PDN_UTC,
				fullName: "Пациент Високосный",
			});
			await tx.insert(visits).values({
				id: VISIT_PDN_LEAP,
				organizationId: ORG_PDN_UTC,
				patientId: PAT_PDN_UTC,
				createdAt: new Date("2024-02-29T12:00:00.000Z"),
			});
		});

		await withFixtureTenant(ORG_PNL_EXP, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_EXP, name: "Клиника PnL Расход" });
			await tx.insert(clinics).values({
				id: CLINIC_PNL_EXP,
				organizationId: ORG_PNL_EXP,
				name: "Филиал PnL Расход",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_OWNER_PNL_EXP,
				organizationId: ORG_PNL_EXP,
				fullName: "Владелец PnL Расход",
				role: "owner",
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_PNL_EXP,
				organizationId: ORG_PNL_EXP,
				name: "Касса PnL Расход",
				type: "main",
				balanceKopecks: 0n,
				isMain: true,
				isLocked: false,
			});
			await tx.insert(cashOperations).values({
				organizationId: ORG_PNL_EXP,
				cashBoxId: CASHBOX_PNL_EXP,
				operationType: "expense",
				amountKopecks: OVER_SAFE_ODD,
				balanceBeforeKopecks: OVER_SAFE_ODD,
				balanceAfterKopecks: 0n,
				reasonCode: 10,
				reasonText: "Сверхбольшой изолированный расход PnL",
			});
		});

		app = await createIdempotentTenantTestApp();
		buildErrorCapturingApp(app);
		await registerFinancialPnlRoutes(app);
		await registerLoyaltyBalanceRoutes(app);
		app.post("/test-b352/invoices", handleCreateInvoice);
		app.patch("/test-b352/treatment-plans/:id", async (req, reply) =>
			handleUpdateTreatmentPlan(req, reply, ORG_MAIN),
		);
		app.put("/test-b352/patients/:patientId/treatment-plan", async (req, reply) =>
			handleUpsertPatientTreatmentPlan(req, reply, ORG_MAIN),
		);
		app.post("/test-b352/treatment-plans/:id/stage-transition", async (req, reply) =>
			handleStageTransition(req, reply, ORG_MAIN),
		);

		const clinicTok = signToken(
			{ organizationId: ORG_MAIN, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const session = await issueStaffSession({
			organizationId: ORG_MAIN,
			user: {
				id: USER_OWNER,
				role: "owner",
				fullName: "Владелец Batch352",
			},
		});
		ownerHeaders = {
			authorization: `Bearer ${session.staffToken}`,
			[STAFF_TOKEN_HEADER]: session.staffToken,
			[CLINIC_TOKEN_HEADER]: clinicTok,
		};

		const pnlExpClinicTok = signToken(
			{ organizationId: ORG_PNL_EXP, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const pnlExpSession = await issueStaffSession({
			organizationId: ORG_PNL_EXP,
			user: {
				id: USER_OWNER_PNL_EXP,
				role: "owner",
				fullName: "Владелец PnL Расход",
			},
		});
		pnlExpHeaders = {
			authorization: `Bearer ${pnlExpSession.staffToken}`,
			[STAFF_TOKEN_HEADER]: pnlExpSession.staffToken,
			[CLINIC_TOKEN_HEADER]: pnlExpClinicTok,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(USER_OWNER);
		invalidateStaffSessionCache(USER_OWNER_PNL_EXP);
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	it("1. verifies BigInt safe boundaries, negative refunds, null handling, and leap-year clinic calendar helper", () => {
		assert.throws(() => kopecksToRubles(MAX_SAFE_PLUS_1), RangeError);
		assert.throws(() => kopecksToRubles(OVER_SAFE_ODD), RangeError);
		assert.throws(() => kopecksToRubles(NEG_MAX_SAFE_MINUS_1), RangeError);
		assert.throws(() => kopecksToRubles(NEG_MAX_SAFE_MINUS_2), RangeError);

		assert.throws(() => requireSafeKopecksNumber(MAX_SAFE_PLUS_1, "amount"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(NEG_MAX_SAFE_MINUS_2, "amount"), RangeError);
		assert.equal(requireSafeKopecksNumber(null, "amount"), 0);
		assert.equal(requireSafeKopecksNumber(undefined, "amount"), 0);
		assert.equal(kopecksToRubles(-150000n), -1500);
		assert.equal(kopecksToRubles(-1n), -0.01);
		assert.equal(kopecksToRubles(0n), 0);

		assert.equal(toBigIntKopecks("-150000"), -150000n);
		assert.throws(() => kopecksToRubles(toBigIntKopecks(String(OVER_SAFE_ODD))), RangeError);
		assert.throws(() => toBigIntKopecks("12.34"), MoneyBigIntError);
		assert.throws(() => toBigIntKopecks(""), MoneyBigIntError);

		assert.equal(
			addCalendarMonthsInClinicTz("2024-02-29T12:00:00.000Z", 12, "UTC").toISOString(),
			"2025-02-28T12:00:00.000Z",
		);
		assert.equal(
			addCalendarMonthsInClinicTz("2024-02-29T12:00:00.000Z", 48, "UTC").toISOString(),
			"2028-02-29T12:00:00.000Z",
		);
		assert.equal(
			addCalendarMonthsInClinicTz("2024-02-29T12:00:00.000Z", 25 * 12, "Europe/Moscow").toISOString(),
			"2049-02-28T12:00:00.000Z",
		);
		// 2024-02-29T22:30Z is 2024-03-01 01:30 in Europe/Moscow -> +12m keeps 2025-03-01 01:30+03:00
		assert.equal(
			addCalendarMonthsInClinicTz("2024-02-29T22:30:00.000Z", 12, "Europe/Moscow").toISOString(),
			"2025-02-28T22:30:00.000Z",
		);
	});

	it("2. biAnalyticsCohorts preserves negative refund values and throws RangeError on ±unsafe BigInt", async () => {
		const negCohort = await computeCohortLtvAll([ORG_BI_NEG]);
		const negPoints = negCohort.get(ORG_BI_NEG);
		assert.ok(negPoints && negPoints.length === 1);
		assert.equal(negPoints[0]?.["Month 1"], -1500);

		const negDocs = await computeDoctorProfitabilityAll([ORG_BI_NEG]);
		const docRows = negDocs.get(ORG_BI_NEG);
		assert.ok(docRows && docRows.length === 1);
		assert.equal(docRows[0]?.revenue, -1500);

		await assert.rejects(
			() => computeCohortLtvAll([ORG_BI_OVER]),
			(err: unknown) => err instanceof RangeError && err.message.includes(String(OVER_SAFE_ODD)),
		);
		await assert.rejects(
			() => computeDoctorProfitabilityAll([ORG_BI_OVER]),
			(err: unknown) => err instanceof RangeError && err.message.includes(String(OVER_SAFE_ODD)),
		);
		await assert.rejects(
			() => computeCohortLtvAll([ORG_BI_NEG_OVER]),
			(err: unknown) => err instanceof RangeError && err.message.includes(String(NEG_MAX_SAFE_MINUS_2)),
		);
		await assert.rejects(
			() => computeDoctorProfitabilityAll([ORG_BI_NEG_OVER]),
			(err: unknown) => err instanceof RangeError && err.message.includes(String(NEG_MAX_SAFE_MINUS_2)),
		);
	});

	it("3. recipeForService and applyCanonicalProcedureDeduction return exact safe rubles and throw RangeError on unsafe BigInt", async () => {
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			const safeRecipe = await getRecipeForService(tx, ORG_MAIN, SVC_SAFE_BASE);
			assert.equal(safeRecipe.service.priceRub, 2500.5);

			await assert.rejects(
				() => getRecipeForService(tx, ORG_MAIN, SVC_OVER_PRICE),
				RangeError,
			);

			const safeDeduct = await applyCanonicalProcedureDeduction(
				ORG_MAIN,
				{
					treatment_reference_id: `b352-safe-${generateUuidV7()}`,
					catalog_item_codes: ["B352-DED-SAFE"],
				},
				tx,
			);
			assert.equal(safeDeduct.deductions[0]?.unitCostKopecks, 12345);
			assert.equal(safeDeduct.deductions[0]?.unitCostRub, 123.45);

			await assert.rejects(
				() =>
					applyCanonicalProcedureDeduction(
						ORG_MAIN,
						{
							treatment_reference_id: `b352-over-${generateUuidV7()}`,
							catalog_item_codes: ["B352-DED-OVER"],
						},
						tx,
					),
				RangeError,
			);
		});
	});

	it("4. mdlpOutboxService preserves costRub: null, maps safe BigInt costKopecks, and throws RangeError on unsafe BigInt", async () => {
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			const nullRes = await mdlpOutboxService.enqueueVisitOutbox(tx, {
				organizationId: ORG_MAIN,
				visitId: VISIT_MDLP_NULL,
			});
			assert.equal(nullRes.enqueued, true);
			assert.ok(nullRes.outboxId);
			const [nullRow] = await tx
				.select({ payload: mdlpOutboxTable.payload })
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, nullRes.outboxId))
				.limit(1);
			const nullItems =
				nullRow && typeof nullRow.payload === "object" && nullRow.payload !== null
					? Reflect.get(nullRow.payload, "items")
					: undefined;
			assert.equal(Array.isArray(nullItems) ? nullItems[0]?.costRub : undefined, null);

			const safeRes = await mdlpOutboxService.enqueueVisitOutbox(tx, {
				organizationId: ORG_MAIN,
				visitId: VISIT_MDLP_SAFE,
			});
			assert.equal(safeRes.enqueued, true);
			assert.ok(safeRes.outboxId);
			const [safeRow] = await tx
				.select({ payload: mdlpOutboxTable.payload })
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.id, safeRes.outboxId))
				.limit(1);
			const safeItems =
				safeRow && typeof safeRow.payload === "object" && safeRow.payload !== null
					? Reflect.get(safeRow.payload, "items")
					: undefined;
			assert.equal(Array.isArray(safeItems) ? safeItems[0]?.costRub : undefined, 1500.5);

			await assert.rejects(
				() =>
					mdlpOutboxService.enqueueVisitOutbox(tx, {
						organizationId: ORG_MAIN,
						visitId: VISIT_MDLP_OVER,
					}),
				RangeError,
			);
		});
	});

	it("5. payrollSettlementDbQueries formats exact insufficient funds rubles and throws RangeError on unsafe BigInt", async () => {
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await assert.rejects(
				() =>
					closeSettlementPeriodInDb(
						{
							organizationId: ORG_MAIN,
							doctorId: USER_DOCTOR_PAYROLL,
							periodKey: "2026-11",
							fromDate: new Date("2026-11-01T00:00:00.000Z"),
							toDate: new Date("2026-11-30T23:59:59.999Z"),
							payoutModel: "percentage",
							categoryPercent: 30,
							netPayoutKopecks: 50000,
							markPaid: true,
						},
						tx,
					),
				(err: unknown) =>
					err instanceof Error &&
					err.message.includes("доступно 100 ₽, требуется 500 ₽"),
			);

			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: OVER_SAFE_ODD })
				.where(eq(cashBoxes.id, CASHBOX_PAYROLL));

			await assert.rejects(
				() =>
					closeSettlementPeriodInDb(
						{
							organizationId: ORG_MAIN,
							doctorId: USER_DOCTOR_PAYROLL,
							periodKey: "2026-10",
							fromDate: new Date("2026-10-01T00:00:00.000Z"),
							toDate: new Date("2026-10-31T23:59:59.999Z"),
							payoutModel: "percentage",
							categoryPercent: 30,
							// Sum of two safe ruble values exceeds OVER_SAFE_ODD (9007199254740993n) in bigint
							fixedSalaryRub: 50000000000000,
							bonusesTotalRub: 50000000000000,
							markPaid: true,
						},
						tx,
					),
				RangeError,
			);
		});
	});

	it("6. routes reject unsafe BigInt via RangeError across loyalty, PnL, invoice replay, and treatmentPlan mutations", async () => {
		// Loyalty: zero amountKopecks -> 400
		const zeroRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue-cashback",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				paymentId: PAY_LOYALTY_ZERO,
				paidAmountRub: 1000,
				cashbackPercent: 5,
				pointRateRub: 1,
			},
		});
		assert.equal(zeroRes.statusCode, 400);

		// Loyalty: safe paymentId -> 201
		const safeRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue-cashback",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				paymentId: PAY_LOYALTY_SAFE,
				paidAmountRub: 2000,
				cashbackPercent: 5,
				pointRateRub: 1,
			},
		});
		assert.equal(safeRes.statusCode, 201);
		assert.equal(safeRes.json<{ accruedPoints: number }>().accruedPoints, 50);

		// Loyalty: unsafe single paymentId -> RangeError
		const overPayRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue-cashback",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				paymentId: PAY_LOYALTY_OVER,
				paidAmountRub: 1000,
				cashbackPercent: 5,
				pointRateRub: 1,
			},
		});
		assert.equal(overPayRes.statusCode, 500);
		assert.equal(overPayRes.json<{ error: string }>().error, "RangeError");

		// Loyalty: invoiceId with two payments summing to MAX_SAFE + 2n -> RangeError (no silent rounding!)
		const overSumRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue-cashback",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INVOICE_LOYALTY_OVER_SUM,
				paidAmountRub: 1000,
				cashbackPercent: 5,
				pointRateRub: 1,
			},
		});
		assert.equal(overSumRes.statusCode, 500);
		assert.equal(overSumRes.json<{ error: string }>().error, "RangeError");
		assert.match(overSumRes.json<{ message: string }>().message, /9007199254740993/);

		// Financial P&L: isolated org with zero payments and unsafe cash_operations expense amountKopecks -> exact RangeError
		const pnlRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl",
			headers: pnlExpHeaders,
		});
		assert.equal(pnlRes.statusCode, 500);
		assert.equal(pnlRes.json<{ error: string }>().error, "RangeError");
		assert.match(pnlRes.json<{ message: string }>().message, /9007199254740993/);

		// createInvoiceHandler idempotent replay: unsafe totalPriceKopecks -> kopecksToRubles exact RangeError (runs before requireSafeKopecksNumber)
		const invRes = await app.inject({
			method: "POST",
			url: "/test-b352/invoices",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				visitId: VISIT_INVOICE_REPLAY,
				items: [],
			},
		});
		assert.equal(invRes.statusCode, 500);
		assert.equal(invRes.json<{ error: string }>().error, "RangeError");
		assert.match(invRes.json<{ message: string }>().message, /Сумма 9007199254740993 копеек/);

		// updateTreatmentPlanHandler: unsafe planDiscountKopecks -> RangeError
		const updRes = await app.inject({
			method: "PATCH",
			url: `/test-b352/treatment-plans/${PLAN_OVER}`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				discountMode: "plan_fixed",
			},
		});
		assert.equal(updRes.statusCode, 500);
		assert.equal(updRes.json<{ error: string }>().error, "RangeError");

		// upsertPatientTreatmentPlanHandler: omitting discount fields preserves existing planDiscountKopecks (no wipe to 0)
		const upsertSafeRes = await app.inject({
			method: "PUT",
			url: `/test-b352/patients/${PAT_MAIN}/treatment-plan`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				id: PLAN_SAFE_DISC,
				name: "План с обновлённым названием",
				items: [
					{
						priceId: "SRV-1",
						name: "Услуга",
						price: 1000,
						quantity: 1,
						discount: 0,
					},
				],
			},
		});
		assert.equal(upsertSafeRes.statusCode, 200);
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			const [saved] = await tx
				.select({
					planDiscountKopecks: treatmentPlans.planDiscountKopecks,
					totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				})
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_SAFE_DISC))
				.limit(1);
			assert.equal(saved?.planDiscountKopecks, 20000n);
			assert.equal(saved?.totalPriceKopecks, 80000n);
		});

		// upsertPatientTreatmentPlanHandler: unsafe planDiscountKopecks -> RangeError
		const upsertRes = await app.inject({
			method: "PUT",
			url: `/test-b352/patients/${PAT_MAIN}/treatment-plan`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				id: PLAN_OVER,
				name: "Обновление сверхбольшого плана",
				items: [
					{
						priceId: "SRV-1",
						name: "Услуга",
						price: 1000,
						quantity: 1,
						discount: 0,
					},
				],
			},
		});
		assert.equal(upsertRes.statusCode, 500);
		assert.equal(upsertRes.json<{ error: string }>().error, "RangeError");

		// stageTransitionHandler: unsafe planDiscountKopecks -> exact kopecksToRubles RangeError
		const stageRes = await app.inject({
			method: "POST",
			url: `/test-b352/treatment-plans/${PLAN_OVER}/stage-transition`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				status: "Approved",
			},
		});
		assert.equal(stageRes.statusCode, 500);
		assert.equal(stageRes.json<{ error: string }>().error, "RangeError");
		assert.match(stageRes.json<{ message: string }>().message, /Сумма 9007199254740993 копеек/);
	});

	it("7. pdnComplianceAndLnaService.createPdnDestructionActInTx handles leap year 2024-02-29 without +1 day March drift", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: new Date("2024-02-29T12:00:00.000Z") });
		t.after(() => {
			t.mock.timers.reset();
		});

		await withFixtureTenant(ORG_PDN_UTC, async (tx) => {
			const act = await createPdnDestructionActInTx(tx, ORG_PDN_UTC, null, {
				subjectPatientId: PAT_PDN_UTC,
				subjectDisplayMasked: "П*** В***",
				legalBasis: "Отзыв согласия на рассылки",
				destroyedCategories: ["маркетинговый телефон"],
				destructionMethod: "Удаление из базы",
				revokeMarketingConsents: false,
			});
			assert.equal(act.retainUntil.toISOString(), "2027-02-28T12:00:00.000Z");

			await assert.rejects(
				() =>
					createPdnDestructionActInTx(tx, ORG_PDN_UTC, null, {
						subjectPatientId: PAT_PDN_UTC,
						subjectDisplayMasked: "П*** В***",
						legalBasis: "Запрос на удаление",
						destroyedCategories: ["медкарта приёма"],
						destructionMethod: "Удаление из базы",
						revokeMarketingConsents: false,
					}),
				(err: unknown) =>
					err instanceof MedLegalDomainError &&
					err.statusCode === 422 &&
					err.code === "EmkRetention25YearsProtected" &&
					err.message.includes("2049-02-28") &&
					!err.message.includes("2049-03-01"),
			);
		});
	});
});
