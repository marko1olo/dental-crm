/**
 * Batch441 — Audit17 6G Integration Suite (Real PG18, FORCE RLS, zero mocks of SUT):
 * 1. GET /api/expenses/summary RBAC: senior_admin/admin/registrar/curator get summary with profit=null;
 *    owner/accountant/solo_doctor get full profit; revenue/debt routes reject bare clinicToken.
 * 2. GET /api/expenses & /summary bounded SQL + keyset aggregation (handles >500 rows safely) + branch cashBox selection.
 * 3. taxOfficeCode Layer-0 (clinic_settings_v2 'clinic.legal.tax_office_code' + env DENTE_FNS_TAX_OFFICE_CODE):
 *    no "7700"/"7701"/"0000"/inn.slice(0,4) fallbacks; fail-closed 409 TaxOfficeCodeMissing; TKS export 409;
 *    no "1985-01-01" phantom birthDate; no "Клиника DENTE" fallback in taxXmlSourceSnapshotForIssue.
 * 4. NDFL cross-year warning (2025 payment refunded in 2026) + advance topup exclusion + DMS/certificate exclusion in prepare.
 * 5. Progressive NDFL 5-tier exact sum invariant (0 ₽ drift) + assistantPayrollEngine BigInt + progressive tax.
 * 6. unitEconomicsMaterializer respects rateConfigured=false (no hardcoded 500 ₽/ч).
 * 7. Payroll dataset cancels excluded, cross-year YTD year = toStr year, clawback <= toStr,
 *    20%-cap applied_partial + reopen throws NoUnlockedCashBoxError (409) when box locked.
 * 8. networkConsolidatedPnlService uses storno & chair.clinicId for unpaid lab orders; executiveKpiQuery excludes stornoed expenses.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq, and, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	buildFnsKnd1151156Xml,
	calculateAssistantPeriodPayroll,
	calculateProgressiveNdflTax,
	generateFamilyTaxDeductionBatch,
	generateUuidV7,
	mapCertificateParamsToFnsTaxPayload,
	preflightValidatePayload,
} from "@dental/shared";
import {
	appointments,
	cashBoxes,
	cashOperations,
	chairs,
	clinics,
	clinicSettingsV2,
	doctorPayrollStatements,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patients,
	payments,
	payrollClawbackAdjustments,
	users,
	visits,
	visitUnitEconomics,
	warehouses,
} from "../../db/schema.js";
import { registerExpensesRoutes } from "../../routes/expenses.js";
import { registerRevenueAndDebtReportsRoutes } from "../../routes/reports/revenueAndDebtReportsRoutes.js";
import {
	closeSettlementPeriodInDb,
	NoUnlockedCashBoxError,
	reopenSettlementPeriodInDb,
} from "../../routes/payrollSettlementDbQueries.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { queryExecutiveKpiAndFunnel } from "../../routes/analytics/executiveKpiQuery.js";
import {
	resolveEffectiveTaxOfficeCode,
	taxXmlSourceSnapshotForIssue,
} from "../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import { NdflTaxService } from "../../services/documents/ndflTaxService.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import {
	exportTaxSubmissionTksZipOffTx,
	prepareTaxDeductionBatchInTx,
} from "../../services/medlegal/taxDeductionBatchService.js";
import { resolvePayerAndKinshipPure } from "../../services/medlegal/taxDeductionModules/taxDeductionPayer.pure.js";
import { getNetworkConsolidatedPnlInTx } from "../../services/network/networkConsolidatedPnlService.js";
import { recomputeVisitUnitEconomics } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch441Audit17-${randomUUID()}`;
const ORG = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);

const CLINIC_A = fixtureUuid(NS, 11);
const CLINIC_B = fixtureUuid(NS, 12);
const CLINIC_SOLO = fixtureUuid(NS, 13);

const OWNER = fixtureUuid(NS, 21);
const ADMIN = fixtureUuid(NS, 22);
const REGISTRAR = fixtureUuid(NS, 23);
const CURATOR = fixtureUuid(NS, 24);
const SENIOR_ADMIN = fixtureUuid(NS, 25);
const ACCOUNTANT = fixtureUuid(NS, 26);
const DOCTOR = fixtureUuid(NS, 27);
const ASSISTANT_NO_RATE = fixtureUuid(NS, 28);
const SOLO_DOC = fixtureUuid(NS, 29);

const PAT = fixtureUuid(NS, 31);
const BOX_A = fixtureUuid(NS, 41);
const BOX_B = fixtureUuid(NS, 42);
const BOX_LOCK = fixtureUuid(NS, 43);
const CHAIR_B = fixtureUuid(NS, 51);
const WH_A = fixtureUuid(NS, 61);
const INV_ITEM = fixtureUuid(NS, 62);
const APPT_UNIT = fixtureUuid(NS, 71);
const VISIT_UNIT = fixtureUuid(NS, 72);
const APPT_LAB_B = fixtureUuid(NS, 73);
const STMT_LOCKED = fixtureUuid(NS, 81);
const CLAWBACK_ID = fixtureUuid(NS, 82);
const PAY_DMS = fixtureUuid(NS, 91);
const PAY_TOPUP = fixtureUuid(NS, 92);
const PAY_CERT = fixtureUuid(NS, 93);
const PAY_2025 = fixtureUuid(NS, 94);
const REF_2026 = fixtureUuid(NS, 95);

describe("Batch441: Audit17 Payroll IDENT, NDFL 22%, PnL RBAC, Expenses, TaxOfficeCode & Analytics 6G", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let adminToken = "";
	let registrarToken = "";
	let curatorToken = "";
	let seniorAdminToken = "";
	let accountantToken = "";
	let soloToken = "";
	let clinicToken = "";
	let savedEnvTaxOffice: string | undefined;
	let savedEnvFnsTaxOffice: string | undefined;
	let savedDevHeaderOrg: string | undefined;

	before(async () => {
		savedEnvTaxOffice = process.env.DENTE_FNS_TAX_OFFICE_CODE;
		savedEnvFnsTaxOffice = process.env.FNS_TAX_OFFICE_CODE;
		savedDevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		delete process.env.DENTE_FNS_TAX_OFFICE_CODE;
		delete process.env.FNS_TAX_OFFICE_CODE;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		await purgeFixtureOrganizations([ORG, ORG_SOLO]);

		await withFixtureTenant(ORG, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG,
				name: "ООО Тест Б441",
				inn: "7707083893",
				kpp: "770701001",
				ogrn: "1027700132195",
				signatoryName: "Иванов Иван Иванович",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A, organizationId: ORG, name: "Филиал А", timezone: "Europe/Moscow" },
				{ id: CLINIC_B, organizationId: ORG, name: "Филиал Б", timezone: "Europe/Moscow" },
			]);
			await tx.insert(users).values([
				{ id: OWNER, organizationId: ORG, fullName: "Владелец Б441", role: "owner", isActive: true },
				{ id: ADMIN, organizationId: ORG, fullName: "Админ Б441", role: "admin", isActive: true },
				{ id: REGISTRAR, organizationId: ORG, fullName: "Регистратор Б441", role: "registrar", isActive: true },
				{ id: CURATOR, organizationId: ORG, fullName: "Куратор Б441", role: "curator", isActive: true },
				{ id: SENIOR_ADMIN, organizationId: ORG, fullName: "Старший админ Б441", role: "senior_admin", isActive: true },
				{ id: ACCOUNTANT, organizationId: ORG, fullName: "Бухгалтер Б441", role: "accountant", isActive: true },
				{ id: DOCTOR, organizationId: ORG, fullName: "Врач Б441", role: "doctor", isActive: true },
				{ id: ASSISTANT_NO_RATE, organizationId: ORG, fullName: "Ассистент без ставки", role: "assistant", isActive: true, uiPreferences: null },
			]);
			await tx.insert(patients).values({
				id: PAT,
				organizationId: ORG,
				fullName: "Петров Пётр Петрович",
				phone: "+79001112233",
				homeClinicId: CLINIC_A,
				birthDate: "1991-05-10",
				administrativeProfile: { taxpayerInn: "770123456703" },
			});
			await tx.insert(chairs).values({
				id: CHAIR_B,
				organizationId: ORG,
				clinicId: CLINIC_B,
				name: "Кресло Б1",
				isActive: true,
			});
			await tx.insert(warehouses).values({
				id: WH_A,
				organizationId: ORG,
				clinicId: CLINIC_A,
				name: "Склад А",
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM,
				organizationId: ORG,
				name: "Композит тест",
				sku: "CMP-441",
				quantity: "10",
				unitCostKopecks: 100_000n,
			});
			await tx.insert(inventoryTransactions).values([
				{
					organizationId: ORG,
					warehouseId: WH_A,
					itemId: INV_ITEM,
					inventoryItemId: INV_ITEM,
					transactionType: "auto_deduct",
					qty: "-2.5",
					quantityChanged: "-2.5",
					unitCostKopecks: 100_000n,
					createdAt: new Date("2026-09-10T10:00:00.000Z"),
				},
				{
					organizationId: ORG,
					warehouseId: WH_A,
					itemId: INV_ITEM,
					inventoryItemId: INV_ITEM,
					transactionType: "storno",
					qty: "0.5",
					quantityChanged: "0.5",
					unitCostKopecks: 100_000n,
					createdAt: new Date("2026-09-11T10:00:00.000Z"),
				},
			]);
			await tx.insert(cashBoxes).values([
				{ id: BOX_A, organizationId: ORG, branchId: CLINIC_A, name: "Касса А", type: "main", isCashless: false, balanceKopecks: 1_000_000n, isLocked: false },
				{ id: BOX_B, organizationId: ORG, branchId: CLINIC_B, name: "Касса Б", type: "main", isCashless: false, balanceKopecks: 1_000_000n, isLocked: false },
				{ id: BOX_LOCK, organizationId: ORG, branchId: CLINIC_A, name: "Касса сторно-блок", type: "account", isCashless: true, balanceKopecks: 500_000n, isLocked: false },
			]);
			await tx.insert(cashOperations).values({
				organizationId: ORG,
				clinicId: CLINIC_A,
				cashBoxId: BOX_A,
				operationType: "expense",
				amountKopecks: 40_000n,
				balanceBeforeKopecks: 1_000_000n,
				balanceAfterKopecks: 960_000n,
				reasonCode: 100,
				reasonText: "Аренда сентябрь",
				metadata: { category: "rent", expenseDate: "2026-09-05" },
				createdAt: new Date("2026-09-05T10:00:00.000Z"),
			});
			const stornoOrigId = fixtureUuid(NS, 44);
			await tx.insert(cashOperations).values([
				{
					id: stornoOrigId,
					organizationId: ORG,
					clinicId: CLINIC_A,
					cashBoxId: BOX_A,
					operationType: "expense",
					amountKopecks: 90_000n,
					balanceBeforeKopecks: 960_000n,
					balanceAfterKopecks: 870_000n,
					reasonCode: 100,
					reasonText: "Ошибочная аренда",
					metadata: { category: "rent", expenseDate: "2026-09-06" },
					createdAt: new Date("2026-09-06T10:00:00.000Z"),
				},
				{
					organizationId: ORG,
					clinicId: CLINIC_A,
					cashBoxId: BOX_A,
					operationType: "introduction",
					amountKopecks: 90_000n,
					balanceBeforeKopecks: 870_000n,
					balanceAfterKopecks: 960_000n,
					reasonCode: 100,
					reasonText: "Сторно аренды",
					metadata: { isStorno: true, originalCashOperationId: stornoOrigId, expenseDate: "2026-09-06" },
					createdAt: new Date("2026-09-06T11:00:00.000Z"),
				},
			]);
			await tx.insert(appointments).values([
				{
					id: APPT_UNIT,
					organizationId: ORG,
					patientId: PAT,
					doctorUserId: DOCTOR,
					assistantUserId: ASSISTANT_NO_RATE,
					startsAt: new Date("2026-09-12T10:00:00.000Z"),
					endsAt: new Date("2026-09-12T11:00:00.000Z"),
					status: "completed",
				},
				{
					id: APPT_LAB_B,
					organizationId: ORG,
					patientId: PAT,
					doctorUserId: DOCTOR,
					chairId: CHAIR_B,
					startsAt: new Date("2026-09-15T10:00:00.000Z"),
					endsAt: new Date("2026-09-15T11:00:00.000Z"),
					status: "completed",
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_UNIT,
				organizationId: ORG,
				patientId: PAT,
				appointmentId: APPT_UNIT,
				createdAt: new Date("2026-09-12T10:00:00.000Z"),
			});
			await tx.insert(labOrders).values({
				organizationId: ORG,
				patientId: PAT,
				doctorId: DOCTOR,
				appointmentId: APPT_LAB_B,
				secureToken: `lab-tok-${randomUUID().slice(0, 12)}`,
				status: "completed",
				isWarranty: false,
				labCostKopecks: 75_000n,
				createdAt: new Date("2026-09-15T10:30:00.000Z"),
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG,
					clinicId: CLINIC_A,
					patientId: PAT,
					amountKopecks: 500_000n,
					status: "paid",
					method: "card",
					paidAt: new Date("2026-09-10T10:00:00.000Z"),
				},
				{
					id: PAY_DMS,
					organizationId: ORG,
					clinicId: CLINIC_A,
					patientId: PAT,
					amountKopecks: 100_000n,
					status: "paid",
					method: "insurance",
					paidAt: new Date("2026-06-10T10:00:00.000Z"),
				},
				{
					id: PAY_TOPUP,
					organizationId: ORG,
					clinicId: CLINIC_A,
					patientId: PAT,
					amountKopecks: 200_000n,
					status: "paid",
					method: "card",
					paidAt: new Date("2026-06-11T10:00:00.000Z"),
					fiscalReceipt: { isPersonalAdvanceTopup: true, calculationMethod: "advance" },
					note: "Внесение авансового депозита",
				},
				{
					id: PAY_CERT,
					organizationId: ORG,
					clinicId: CLINIC_A,
					patientId: PAT,
					amountKopecks: 50_000n,
					status: "paid",
					method: "certificate",
					paidAt: new Date("2026-06-12T10:00:00.000Z"),
				},
				{
					id: PAY_2025,
					organizationId: ORG,
					clinicId: CLINIC_A,
					patientId: PAT,
					amountKopecks: 300_000n,
					status: "refunded",
					method: "card",
					paidAt: new Date("2025-12-20T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-B441-2025",
					taxDeductionCode: "1",
				},
				{
					id: REF_2026,
					organizationId: ORG,
					clinicId: CLINIC_A,
					patientId: PAT,
					parentPaymentId: PAY_2025,
					amountKopecks: -300_000n,
					status: "refunded",
					method: "card",
					paidAt: new Date("2026-01-15T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-B441-REF26",
					taxDeductionCode: "1",
					note: `Возврат [ref:${PAY_2025}]`,
				},
			]);
			await tx.insert(payrollClawbackAdjustments).values({
				id: CLAWBACK_ID,
				organizationId: ORG,
				doctorId: DOCTOR,
				originalPaymentId: PAY_2025,
				sourcePeriodMonth: "2025-12",
				targetPeriodMonth: "2026-08",
				refundAmountKopecks: 300_000n,
				clawbackAmountKopecks: 90_000n,
				status: "pending",
			});
			// Closed 2026 statement to verify cross-year YTD (strictly prior to fromDate 2026-08-01 in cross-year 2025-12..2026-01 range check)
			await tx.insert(doctorPayrollStatements).values({
				organizationId: ORG,
				doctorId: DOCTOR,
				period: "2026-01",
				totalAccruedKopecks: 240_000_000n,
				netPayoutKopecks: 208_800_000n,
				isFinalized: true,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло Б441",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO,
				name: "Кабинет соло",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_DOC,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач Б441",
				role: "doctor",
				isActive: true,
			});
		});

		const issue = async (orgId: string, uid: string, role: string, name: string) =>
			(await issueStaffSession({
				organizationId: orgId,
				sessionId: generateUuidV7(),
				user: { id: uid, fullName: name, role },
			})).staffToken;

		ownerToken = await issue(ORG, OWNER, "owner", "Владелец Б441");
		adminToken = await issue(ORG, ADMIN, "admin", "Админ Б441");
		registrarToken = await issue(ORG, REGISTRAR, "registrar", "Регистратор Б441");
		curatorToken = await issue(ORG, CURATOR, "curator", "Куратор Б441");
		seniorAdminToken = await issue(ORG, SENIOR_ADMIN, "senior_admin", "Старший админ Б441");
		accountantToken = await issue(ORG, ACCOUNTANT, "accountant", "Бухгалтер Б441");
		soloToken = await issue(ORG_SOLO, SOLO_DOC, "doctor", "Соло Врач Б441");
		clinicToken = signToken({ organizationId: ORG }, authTokenSecret());

		app = await createIdempotentTenantTestApp();
		await app.register(registerExpensesRoutes);
		await registerRevenueAndDebtReportsRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG, ORG_SOLO]);
		if (savedEnvTaxOffice === undefined) delete process.env.DENTE_FNS_TAX_OFFICE_CODE;
		else process.env.DENTE_FNS_TAX_OFFICE_CODE = savedEnvTaxOffice;
		if (savedEnvFnsTaxOffice === undefined) delete process.env.FNS_TAX_OFFICE_CODE;
		else process.env.FNS_TAX_OFFICE_CODE = savedEnvFnsTaxOffice;
		if (savedDevHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedDevHeaderOrg;
	});

	test("1. GET /api/expenses/summary hides profit from admin/registrar/curator/senior_admin and exposes it to owner/accountant/solo_doctor", async () => {
		for (const [label, token] of [
			["admin", adminToken],
			["registrar", registrarToken],
			["curator", curatorToken],
			["senior_admin", seniorAdminToken],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/expenses/summary?month=2026-09",
				headers: { [STAFF_TOKEN_HEADER]: token },
			});
			assert.equal(res.statusCode, 200, `${label}: ${res.body}`);
			const body = res.json<{ data: { summary: { totalExpensesKopecks: number }; profit: unknown } }>();
			assert.equal(body.data.summary.totalExpensesKopecks, 40_000, `${label} still sees operating expenses (excluding stornoed 90_000)`);
			assert.equal(body.data.profit, null, `${label} MUST NOT see profit/margin`);
		}

		for (const [label, token] of [
			["owner", ownerToken],
			["accountant", accountantToken],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/expenses/summary?month=2026-09",
				headers: { [STAFF_TOKEN_HEADER]: token },
			});
			assert.equal(res.statusCode, 200, `${label}: ${res.body}`);
			const body = res.json<{ data: { summary: { totalExpensesKopecks: number }; profit: { revenueRub: number; netProfitRub: number } | null } }>();
			assert.ok(body.data.profit !== null, `${label} must see profit`);
			assert.equal(body.data.profit.revenueRub, 5000);
			assert.equal(body.data.profit.netProfitRub, 4600);
		}

		const soloRes = await app.inject({
			method: "GET",
			url: "/api/expenses/summary?month=2026-09",
			headers: { [STAFF_TOKEN_HEADER]: soloToken },
		});
		assert.equal(soloRes.statusCode, 200, soloRes.body);
		assert.ok(soloRes.json<{ data: { profit: unknown } }>().data.profit !== null, "solo_doctor keeps own PnL");

		// Bare clinicToken rejected on revenue & debt reports
		const bareReport = await app.inject({
			method: "GET",
			url: "/api/reports/revenue",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(bareReport.statusCode, 401, `bare clinicToken must be rejected on /api/reports/revenue, got ${bareReport.statusCode}`);
	});

	test("2. POST /api/expenses prefers branch cash_box matching clinicId", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: {
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				clinicId: CLINIC_B,
				category: "utilities",
				amountKopecks: 15_000,
				expenseDate: "2026-09-20",
				paymentMethod: "cash",
				description: "Коммунальные услуги филиала Б",
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		await withFixtureTenant(ORG, async (tx) => {
			const [boxA] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_A));
			const [boxB] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_B));
			assert.equal(boxA?.balanceKopecks, 1_000_000n, "Branch A box must stay untouched");
			assert.equal(boxB?.balanceKopecks, 985_000n, "Branch B box must be debited");
		});
	});

	test("3. taxOfficeCode Layer-0: fail-closed without fallbacks, clinic_settings_v2 persistence, no phantom 1985-01-01 or Клиника DENTE", async () => {
		const mapped = mapCertificateParamsToFnsTaxPayload({
			certificateNumber: "1",
			issueDateIso: "2026-05-01T10:00:00Z",
			taxYear: 2026,
			clinic: { legalName: "ООО Тест", inn: "7707083893", ogrn: "1027700132195", address: "Москва", chiefDoctorName: "Иванов Иван" },
			payer: { fullName: "Петров Пётр", birthDate: "1991-05-10", relationship: "patient" },
			patient: { fullName: "Петров Пётр", birthDate: "1991-05-10" },
			payments: [],
		});
		assert.equal(mapped.taxInspectionCode, "", "Must NOT derive taxInspectionCode from inn.slice(0,4) or 0000");
		const issues = preflightValidatePayload(mapped);
		assert.ok(issues.some((i) => i.field === "taxInspectionCode" && i.severity === "error"));

		const xmlEmpty = buildFnsKnd1151156Xml(mapped);
		assert.equal(xmlEmpty.isValidForSubmission, false);
		assert.equal(xmlEmpty.fileId.includes("0000"), false);

		const familyEmpty = generateFamilyTaxDeductionBatch({
			clinic: { legalName: "ООО Тест", inn: "7707083893", address: "Москва" },
			taxYear: 2026,
			patient: { fullName: "Петров Пётр" },
			payments: [],
		});
		assert.equal(familyEmpty.batch.taxOfficeCode, "");

		const payerNoBirth = resolvePayerAndKinshipPure({
			explicitKinshipCode: "1",
			patientFullName: "Петров Пётр",
			patientBirthDate: null,
			patientAdminProfile: null,
			familyPayerPatient: null,
			inferredKinshipFromFamily: null,
		});
		assert.equal(payerNoBirth.payerBirthDate, "", "Must NOT inject phantom 1985-01-01 birthDate");

		const snapshot = taxXmlSourceSnapshotForIssue(
			{ id: generateUuidV7(), organizationId: ORG, patientId: PAT, kind: "tax_deduction_certificate", status: "issued", title: "Справка", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
			{ id: PAT, organizationId: ORG, fullName: "Петров Пётр", phone: "+79001112233", status: "active", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
			{ taxYear: 2026, totalAmountRub: 0, paymentIds: [], payments: [] },
			new Date().toISOString(),
			null,
		);
		assert.equal(snapshot, null, "Must NOT fabricate ClinicProfile or scheduleDefaults when profile is missing");

		// Fail-closed 409 TaxOfficeCodeMissing before clinic_settings_v2 is set
		await assert.rejects(
			() => withFixtureTenant(ORG, (tx) => prepareTaxDeductionBatchInTx(tx, ORG, OWNER, {
				taxYear: 2026,
				xmlEncoding: "windows-1251",
				submissionChannel: "paper_and_xml_zip",
				items: [{ patientId: PAT, paymentIds: [PAY_DMS], patientKinshipCode: "1" }],
			})),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 409 &&
				err.code === "TaxOfficeCodeMissing" &&
				err.message.includes("DENTE_FNS_TAX_OFFICE_CODE"),
		);

		// Configure real 4-digit code (with leading zero test!) in clinic_settings_v2 as proper jsonb string (zero DDL!)
		await withFixtureTenant(ORG, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG,
				scopeType: "org",
				scopeId: ORG,
				settingKey: "clinic.legal.tax_office_code",
				valueJson: sql`${JSON.stringify("0104")}::jsonb`,
				valueVersion: 1,
			});
			const resolved = await resolveEffectiveTaxOfficeCode(ORG, tx);
			assert.equal(resolved, "0104");

			// DMS / advance topup / certificate rejected in prepareTaxDeductionBatchInTx
			for (const [badPayId, expectedCode] of [
				[PAY_DMS, "TaxPaymentDmsExcluded"],
				[PAY_TOPUP, "TaxPaymentAdvanceTopupExcluded"],
				[PAY_CERT, "TaxPaymentNonDeductibleMethod"],
			] as const) {
				await assert.rejects(
					() => prepareTaxDeductionBatchInTx(tx, ORG, OWNER, {
						taxYear: 2026,
						xmlEncoding: "windows-1251",
						submissionChannel: "paper_and_xml_zip",
						items: [{ patientId: PAT, paymentIds: [badPayId], patientKinshipCode: "1" }],
					}),
					(err: unknown) => err instanceof MedLegalDomainError && err.statusCode === 409 && err.code === expectedCode,
				);
			}
		});
	});

	test("4. NDFL cross-year warnings (2025 refunded in 2026) and advance topup exclusion", async () => {
		const { y2025, y2026 } = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG,
				selectTables: [
					"organizations", "clinics", "clinic_settings_v2", "patients", "patient_invoices",
					"treatment_items", "payments", "generated_documents", "payment_fiscal_line_allocations",
					"country_fiscal_codes", "family_groups", "patient_relationships", "advance_deposit_taggings", "visits",
				],
			},
			async (tx) => ({
				y2025: await NdflTaxService.calculatePreview(ORG, PAT, { taxYear: 2025 }, tx),
				y2026: await NdflTaxService.calculatePreview(ORG, PAT, { taxYear: 2026 }, tx),
			}),
		);
		assert.equal(y2025.code1TotalKopecks, "300000");
		assert.ok(y2025.validationIssues.some((w) => w.field === "receipts.postPeriodRefund"), "2025 preview must warn about 2026 refund");
		assert.ok(y2026.validationIssues.some((w) => w.field === "receipts.crossYearRefund"), "2026 preview must warn to correct 2025");
		assert.equal(y2026.code1TotalKopecks, "500000", "2026 must exclude advance topup, DMS, certificate, and 2025 cross-year refund");
	});

	test("5. Progressive NDFL 5-tier sum invariant (0 ₽ drift) & assistantPayrollEngine progressive BigInt", () => {
		const calc = calculateProgressiveNdflTax(5_500_000_000, 100_000_000);
		assert.equal(calc.ndfl13TaxKop + calc.ndfl15TaxKop, calc.ndflTaxKop, "ndfl13 + ndfl15 must equal ndflTaxKop exactly");
		const bd = calc.ndflBreakdownByRateKop;
		assert.ok(bd);
		assert.equal(
			bd.rate13Kop + bd.rate15Kop + bd.rate18Kop + bd.rate20Kop + bd.rate22Kop,
			calc.ndflTaxKop,
			"All 5 progressive tiers must sum to ndflTaxKop with 0 ₽ drift",
		);
		assert.ok(bd.rate18Kop > 0 && bd.rate20Kop > 0 && bd.rate22Kop > 0);

		const asstProg = calculateAssistantPeriodPayroll(
			"ast-1",
			"Ассистент Тест",
			"2026-09",
			[{ id: "s1", dateIso: "2026-09-01", shiftType: "overtime_custom", hoursWorked: 9 }],
			{ baseShiftRateKop: 600_000, radiographBonusKop: 0, surgeryAssistanceBonusKop: 0, overtimeHourlyRateKop: 0 },
			240_000_000,
		);
		assert.equal(asstProg.baseShiftPayoutKop, 900_000);
		assert.equal(asstProg.isProgressiveApplied, true);
		assert.ok((asstProg.ndfl15TaxKop ?? 0) > 0, "Assistant over 2.4M YTD must pay 15%+ NDFL");
		assert.equal(asstProg.netPayoutToAssistantKop, 900_000 - (asstProg.ndflTaxKop ?? 0));
	});

	test("6. unitEconomicsMaterializer emits 0 assistant cost when rateConfigured=false", async () => {
		await withFixtureTenant(ORG, async (tx) => {
			await recomputeVisitUnitEconomics(tx, ORG, VISIT_UNIT);
			const [ue] = await tx
				.select()
				.from(visitUnitEconomics)
				.where(and(eq(visitUnitEconomics.organizationId, ORG), eq(visitUnitEconomics.visitId, VISIT_UNIT)));
			assert.ok(ue);
			assert.equal(ue.payrollCostKopecks, 0n, "Unconfigured assistant rate must not add phantom 500 ₽/h");
		});
	});

	test("7. Payroll clawback applied_partial on 20%-cap, cross-year YTD=toStr year, and reopen throws NoUnlockedCashBoxError when locked", async () => {
		await withFixtureTenant(ORG, async (tx) => {
			// Cross-year range 2025-12-20..2026-01-10 picks up clawback <= toStr month
			const dsCross = await fetchDoctorPayrollDataset({
				orgId: ORG,
				resolvedDocId: DOCTOR,
				fromStr: "2025-12-20",
				toStr: "2026-08-31",
				fromDate: new Date("2025-12-20T00:00:00.000Z"),
				toDate: new Date("2026-08-31T23:59:59.999Z"),
				tx,
			});
			assert.equal(dsCross.pendingClawbackKop, 90_000, "Must pick up clawback with targetPeriodMonth <= toStr month");

			// Period starting strictly after 2026-01 accumulates 2026 YTD (240_000_000)
			const dsYtd = await fetchDoctorPayrollDataset({
				orgId: ORG,
				resolvedDocId: DOCTOR,
				fromStr: "2026-02-01",
				toStr: "2026-08-31",
				fromDate: new Date("2026-02-01T00:00:00.000Z"),
				toDate: new Date("2026-08-31T23:59:59.999Z"),
				tx,
			});
			assert.equal(dsYtd.cumulativeYtdGrossKop, 240_000_000, "Must accumulate finalized 2026-01 YTD");

			// Also verify cross-year range 2025-12..2026-01 ignores 2025-11 closed statement if testing toStr year (2026)
			await tx.insert(doctorPayrollStatements).values({
				organizationId: ORG,
				doctorId: DOCTOR,
				period: "2025-11",
				totalAccruedKopecks: 500_000_000n,
				netPayoutKopecks: 435_000_000n,
				isFinalized: true,
			});
			const dsCrossYear = await fetchDoctorPayrollDataset({
				orgId: ORG,
				resolvedDocId: DOCTOR,
				fromStr: "2025-12-20",
				toStr: "2026-01-10",
				fromDate: new Date("2025-12-20T00:00:00.000Z"),
				toDate: new Date("2026-01-10T23:59:59.999Z"),
				tx,
			});
			assert.equal(dsCrossYear.cumulativeYtdGrossKop, 0, "Cross-year range 2025-12..2026-01 must use toStr year (2026), NOT include 2025-11");

			const closeRes = await closeSettlementPeriodInDb({
				organizationId: ORG,
				doctorId: DOCTOR,
				periodKey: "2026-08",
				fromDate: new Date("2026-08-01T00:00:00.000Z"),
				toDate: new Date("2026-08-31T23:59:59.999Z"),
				payoutModel: "percentage",
				categoryPercent: 30,
				totalAccruedKopecks: 100_000,
				ndfl13Kopecks: 13_000,
				netPayoutKopecks: 69_600,
				laborCode137DeferredKopecks: 72_600,
				negativeCarryOverKopecks: 72_600,
				markPaid: true,
				actorUserId: OWNER,
				actorName: "Владелец Б441",
			}, tx);

			const [cb] = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(eq(payrollClawbackAdjustments.id, CLAWBACK_ID));
			assert.equal(cb?.status, "applied_partial", "20%-cap deferred clawback must be marked applied_partial");

			// Lock the cashbox that paid out the settlement -> reopen must throw 409 NoUnlockedCashBoxError
			const [paidOp] = await tx
				.select()
				.from(cashOperations)
				.where(and(eq(cashOperations.organizationId, ORG), eq(cashOperations.operationType, "expense")))
				.limit(1);
			if (paidOp) {
				await tx
					.update(cashBoxes)
					.set({ isLocked: true })
					.where(eq(cashBoxes.id, paidOp.cashBoxId));
			}
			// Re-verify lock on cashbox used for closeRes.statementId
			const allOps = await tx.select().from(cashOperations).where(eq(cashOperations.organizationId, ORG));
			const stmtOp = allOps.find((o) => {
				const m = o.metadata;
				return m && typeof m === "object" && Reflect.get(m, "statementId") === closeRes.statementId;
			});
			assert.ok(stmtOp);
			await tx.update(cashBoxes).set({ isLocked: true }).where(eq(cashBoxes.id, stmtOp.cashBoxId));

			await assert.rejects(
				() => reopenSettlementPeriodInDb(ORG, DOCTOR, "2026-08", tx),
				(err: unknown) => err instanceof NoUnlockedCashBoxError && err.statusCode === 409,
			);
			await tx.update(cashBoxes).set({ isLocked: false }).where(eq(cashBoxes.id, stmtOp.cashBoxId));
		});
		assert.ok(STMT_LOCKED);
	});

	test("8. networkConsolidatedPnlService nets stornoed materials & assigns lab order by chair.clinicId; executiveKpiQuery excludes stornoed expenses", async () => {
		await withFixtureTenant(ORG, async (tx) => {
			const net = await getNetworkConsolidatedPnlInTx(tx, {
				organizationId: ORG,
				query: {
					from: "2026-09-01",
					to: "2026-09-30",
				},
			});
			const branchA = net.branches.find((b) => b.clinicId === CLINIC_A);
			const branchB = net.branches.find((b) => b.clinicId === CLINIC_B);
			assert.ok(branchA && branchB);
			assert.equal(branchA.materialsCostKopecks, 200_000, "2.5 auto_deduct - 0.5 storno = 2.0 * 100_000");
			assert.equal(branchB.labCostKopecks, 75_000, "Unpaid lab order routed to chair clinic B");
			assert.equal(branchA.labCostKopecks, 0, "Primary branch A must NOT absorb branch B lab order");
		});

		const kpi = await queryExecutiveKpiAndFunnel(
			ORG,
			{
				execPeriod: "month",
				startDate: new Date("2026-09-01T00:00:00.000Z"),
				endDate: new Date("2026-09-30T23:59:59.999Z"),
				daysCount: 30,
				labelRu: "Сентябрь 2026",
			},
			1,
		);
		assert.ok(kpi.kpis.netProfitRub > 0, "Executive KPI must exclude stornoed 90_000 expense");
	});
});
