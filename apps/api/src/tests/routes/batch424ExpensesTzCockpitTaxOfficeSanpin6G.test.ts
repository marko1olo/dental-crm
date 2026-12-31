/**
 * Batch424 — Backend & Shared 6G Regression Suite (Real PG18, FORCE RLS, zero mocks of SUT):
 * 1. GET /api/expenses/summary: exact 3-TZ month boundaries (Europe/Moscow, Europe/Samara, Asia/Vladivostok),
 *    training sandbox isolation (payments & cash_operations), refund/storno/cancelled-invoice netting, and RLS isolation.
 * 2. SanPiN executeShiftAutofillTransaction (batchDays & single-shift) & getShiftSterilizationRecords:
 *    no phantom "АК-01" / "134" / "2.15" / 5 / passed=true defaults; explicit false fails; missing indicator stays draft.
 * 3. familyTaxBatchEngine.generateFamilyTaxDeductionBatch: empty taxOfficeCode when omitted (no phantom "7701").
 * 4. mcpFiscalHandlers validation catch paths return explicit errors without crashing or silent success.
 * 5. modelManifestSyncService returns manifest_schema_invalid on malformed JSON body.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateFamilyTaxDeductionBatch } from "@dental/shared";
import { handleAtolCall, handleShtrihCall } from "../../ai/dentalTools/desktopModules/mcpFiscalHandlers.js";
import {
	resetModelManifestSyncStateForTest,
	syncModelManifestNow,
} from "../../ai/modelManifestSyncService.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	organizations,
	patientInvoices,
	patients,
	payments,
	sterilizationLogs,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerExpensesRoutes } from "../../routes/expenses.js";
import { getShiftSterilizationRecords } from "../../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillDefaults.js";
import { executeShiftAutofillTransaction } from "../../routes/sanpin/shiftAutofillModules/handlers/executeShiftAutofillTransaction.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch424ExpensesTzSanpin6G-${randomUUID()}`;
const ORG_MSK = fixtureUuid(NS, 1);
const ORG_SAM = fixtureUuid(NS, 2);
const ORG_VVO = fixtureUuid(NS, 3);

const CLINIC_MSK = fixtureUuid(NS, 11);
const CLINIC_SAM = fixtureUuid(NS, 12);
const CLINIC_VVO = fixtureUuid(NS, 13);

const OWNER_MSK = fixtureUuid(NS, 21);
const OWNER_SAM = fixtureUuid(NS, 22);
const OWNER_VVO = fixtureUuid(NS, 23);

const PAT_MSK = fixtureUuid(NS, 31);
const PAT_MSK_SANDBOX = fixtureUuid(NS, 32);
const PAT_SAM = fixtureUuid(NS, 33);
const PAT_VVO = fixtureUuid(NS, 34);

const BOX_MSK = fixtureUuid(NS, 41);
const INV_MSK_CANCELLED = fixtureUuid(NS, 51);
const PAY_MSK_PAIRED_ORIG = fixtureUuid(NS, 61);

const PAY_AMTS = {
	boundary2130: 100_000n, // 2026-07-31T21:30:00Z -> Aug in MSK, SAM, VVO
	boundary2030: 200_000n, // 2026-07-31T20:30:00Z -> Jul in MSK; Aug in SAM, VVO
	boundary1430Jul: 400_000n, // 2026-07-31T14:30:00Z -> Jul in MSK, SAM; Aug in VVO
	boundary1430Aug: 800_000n, // 2026-08-31T14:30:00Z -> Aug in MSK, SAM; Sep in VVO
} as const;

describe("Batch424: Expenses 3-TZ/Sandbox/Refund + SanPiN Shift Drafts + TaxOffice + MCP/Manifest catches", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	const tokens = new Map<string, string>();
	let savedDevHeaderOrg: string | undefined;

	before(async () => {
		savedDevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		await purgeFixtureOrganizations([ORG_MSK, ORG_SAM, ORG_VVO]);

		const orgConfigs = [
			{ orgId: ORG_MSK, clinicId: CLINIC_MSK, ownerId: OWNER_MSK, patId: PAT_MSK, tz: "Europe/Moscow", name: "Клиника МСК" },
			{ orgId: ORG_SAM, clinicId: CLINIC_SAM, ownerId: OWNER_SAM, patId: PAT_SAM, tz: "Europe/Samara", name: "Клиника САМ" },
			{ orgId: ORG_VVO, clinicId: CLINIC_VVO, ownerId: OWNER_VVO, patId: PAT_VVO, tz: "Asia/Vladivostok", name: "Клиника ВВО" },
		];

		for (const cfg of orgConfigs) {
			await withFixtureTenant(cfg.orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: cfg.orgId,
					name: cfg.name,
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: cfg.clinicId,
					organizationId: cfg.orgId,
					name: cfg.name,
					timezone: cfg.tz,
				});
				await tx.insert(users).values({
					id: cfg.ownerId,
					organizationId: cfg.orgId,
					fullName: `Владелец ${cfg.name}`,
					role: "owner",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: cfg.patId,
					organizationId: cfg.orgId,
					fullName: `Пациент ${cfg.name}`,
					phone: "+79000000001",
					homeClinicId: cfg.clinicId,
					isTrainingSandbox: false,
				});
				await tx.insert(payments).values([
					{
						organizationId: cfg.orgId,
						clinicId: cfg.clinicId,
						patientId: cfg.patId,
						amountKopecks: PAY_AMTS.boundary2130,
						status: "paid",
						method: "card",
						paidAt: new Date("2026-07-31T21:30:00.000Z"),
					},
					{
						organizationId: cfg.orgId,
						clinicId: cfg.clinicId,
						patientId: cfg.patId,
						amountKopecks: PAY_AMTS.boundary2030,
						status: "paid",
						method: "card",
						paidAt: new Date("2026-07-31T20:30:00.000Z"),
					},
					{
						organizationId: cfg.orgId,
						clinicId: cfg.clinicId,
						patientId: cfg.patId,
						amountKopecks: PAY_AMTS.boundary1430Jul,
						status: "paid",
						method: "card",
						paidAt: new Date("2026-07-31T14:30:00.000Z"),
					},
					{
						organizationId: cfg.orgId,
						clinicId: cfg.clinicId,
						patientId: cfg.patId,
						amountKopecks: PAY_AMTS.boundary1430Aug,
						status: "paid",
						method: "card",
						paidAt: new Date("2026-08-31T14:30:00.000Z"),
					},
				]);
			});

			const session = await issueStaffSession({
				organizationId: cfg.orgId,
				sessionId: fixtureUuid(NS, cfg.orgId === ORG_MSK ? 91 : cfg.orgId === ORG_SAM ? 92 : 93),
				user: { id: cfg.ownerId, fullName: `Владелец ${cfg.name}`, role: "owner" },
			});
			tokens.set(cfg.orgId, session.staffToken);
		}

		// Add sandbox patient, sandbox expense, cancelled invoice payment, paired refund, and in-place refund in ORG_MSK
		await withFixtureTenant(ORG_MSK, async (tx) => {
			await tx.insert(patients).values({
				id: PAT_MSK_SANDBOX,
				organizationId: ORG_MSK,
				fullName: "Учебный Пациент",
				phone: "+79000000099",
				homeClinicId: CLINIC_MSK,
				isTrainingSandbox: true,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_MSK,
				organizationId: ORG_MSK,
				name: "Основной счёт",
				type: "account",
				isCashless: true,
				balanceKopecks: 5_000_000n,
			});
			await tx.insert(cashOperations).values([
				{
					organizationId: ORG_MSK,
					cashBoxId: BOX_MSK,
					operationType: "expense",
					amountKopecks: 30_000n,
					balanceBeforeKopecks: 5_000_000n,
					balanceAfterKopecks: 4_970_000n,
					patientId: PAT_MSK,
					reasonText: "Реальный расход",
					metadata: { category: "rent", expenseDate: "2026-08-10" },
				},
				{
					organizationId: ORG_MSK,
					cashBoxId: BOX_MSK,
					operationType: "expense",
					amountKopecks: 888_800n,
					balanceBeforeKopecks: 4_970_000n,
					balanceAfterKopecks: 4_081_200n,
					patientId: PAT_MSK_SANDBOX,
					reasonText: "Учебный расход песочницы",
					metadata: { category: "supplies", expenseDate: "2026-08-12" },
				},
			]);
			await tx.insert(patientInvoices).values({
				id: INV_MSK_CANCELLED,
				organizationId: ORG_MSK,
				clinicId: CLINIC_MSK,
				patientId: PAT_MSK,
				status: "cancelled",
				totalPriceKopecks: 60_000n,
			});
			await tx.insert(payments).values([
				// Sandbox payment (must be excluded)
				{
					organizationId: ORG_MSK,
					clinicId: CLINIC_MSK,
					patientId: PAT_MSK_SANDBOX,
					amountKopecks: 999_900n,
					status: "paid",
					method: "card",
					paidAt: new Date("2026-08-15T10:00:00.000Z"),
				},
				// Cancelled invoice payment (must be excluded)
				{
					organizationId: ORG_MSK,
					clinicId: CLINIC_MSK,
					patientId: PAT_MSK,
					invoiceId: INV_MSK_CANCELLED,
					amountKopecks: 60_000n,
					status: "paid",
					method: "card",
					paidAt: new Date("2026-08-15T10:00:00.000Z"),
				},
				// Paired original + negative counter-entry (nets to 0)
				{
					id: PAY_MSK_PAIRED_ORIG,
					organizationId: ORG_MSK,
					clinicId: CLINIC_MSK,
					patientId: PAT_MSK,
					amountKopecks: 50_000n,
					status: "refunded",
					method: "card",
					paidAt: new Date("2026-08-10T10:00:00.000Z"),
				},
				{
					organizationId: ORG_MSK,
					clinicId: CLINIC_MSK,
					patientId: PAT_MSK,
					parentPaymentId: PAY_MSK_PAIRED_ORIG,
					amountKopecks: -50_000n,
					status: "refunded",
					method: "card",
					paidAt: new Date("2026-08-12T10:00:00.000Z"),
					fiscalReceipt: { operationType: "income_return" },
				},
				// In-place refunded row (must contribute 0)
				{
					organizationId: ORG_MSK,
					clinicId: CLINIC_MSK,
					patientId: PAT_MSK,
					amountKopecks: 70_000n,
					status: "refunded",
					method: "card",
					paidAt: new Date("2026-08-14T10:00:00.000Z"),
					fiscalReceipt: { refundedInPlace: true },
				},
				// Standalone negative refund counter-entry against earlier payment (-25_000)
				{
					organizationId: ORG_MSK,
					clinicId: CLINIC_MSK,
					patientId: PAT_MSK,
					amountKopecks: -25_000n,
					status: "refunded",
					method: "card",
					paidAt: new Date("2026-08-16T10:00:00.000Z"),
					fiscalReceipt: { operationType: "income_return" },
				},
			]);
		});

		app = await createIdempotentTenantTestApp();
		await app.register(registerExpensesRoutes);
		await app.ready();
	});

	after(async () => {
		resetModelManifestSyncStateForTest();
		await app.close();
		await purgeFixtureOrganizations([ORG_MSK, ORG_SAM, ORG_VVO]);
		if (savedDevHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedDevHeaderOrg;
	});

	test("1. GET /api/expenses/summary respects Europe/Moscow, Europe/Samara, Asia/Vladivostok month boundaries, excludes sandbox/cancelled, nets refunds, and enforces RLS", async () => {
		const mskRes = await app.inject({
			method: "GET",
			url: "/api/expenses/summary?month=2026-08",
			headers: { [STAFF_TOKEN_HEADER]: tokens.get(ORG_MSK) ?? "" },
		});
		assert.equal(mskRes.statusCode, 200, mskRes.body);
		const mskJson = mskRes.json<{ data: { summary: { totalExpensesKopecks: number }; profit: { revenueRub: number } } }>();
		// MSK August: 100_000 (21:30Z Jul 31) + 800_000 (14:30Z Aug 31) - 25_000 (refund) = 875_000 kop = 8750 RUB
		assert.equal(mskJson.data.profit.revenueRub, 8750, "MSK revenue must exclude Jul 31 20:30Z/14:30Z, sandbox, cancelled, in-place, paired refund, and deduct -250 RUB refund");
		assert.equal(mskJson.data.summary.totalExpensesKopecks, 30_000, "MSK expenses must exclude sandbox patient expense");

		const mskListRes = await app.inject({
			method: "GET",
			url: "/api/expenses?startDate=2026-08-01&endDate=2026-08-31",
			headers: { [STAFF_TOKEN_HEADER]: tokens.get(ORG_MSK) ?? "" },
		});
		assert.equal(mskListRes.statusCode, 200, mskListRes.body);
		const mskList = mskListRes.json<{ data: Array<{ amountKopecks: number }> }>();
		assert.equal(mskList.data.length, 1);
		assert.equal(mskList.data[0]?.amountKopecks, 30_000);

		const samRes = await app.inject({
			method: "GET",
			url: "/api/expenses/summary?month=2026-08",
			headers: { [STAFF_TOKEN_HEADER]: tokens.get(ORG_SAM) ?? "" },
		});
		assert.equal(samRes.statusCode, 200, samRes.body);
		// SAM August: 100_000 + 200_000 + 800_000 = 1_100_000 kop = 11000 RUB
		assert.equal(samRes.json<{ data: { profit: { revenueRub: number } } }>().data.profit.revenueRub, 11000);

		const vvoRes = await app.inject({
			method: "GET",
			url: "/api/expenses/summary?month=2026-08",
			headers: { [STAFF_TOKEN_HEADER]: tokens.get(ORG_VVO) ?? "" },
		});
		assert.equal(vvoRes.statusCode, 200, vvoRes.body);
		// VVO August: 100_000 + 200_000 + 400_000 = 700_000 kop = 7000 RUB (Aug 31 14:30Z is Sep 1 00:30 VVO!)
		assert.equal(vvoRes.json<{ data: { profit: { revenueRub: number } } }>().data.profit.revenueRub, 7000);

		// Verify real PG18 FORCE RLS under NOSUPERUSER NOBYPASSRLS role
		const rlsPayments = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_MSK, selectTables: ["payments", "cash_operations"] },
			async (tx) => {
				const payRows = await tx.select({ orgId: payments.organizationId }).from(payments);
				const expRows = await tx.select({ orgId: cashOperations.organizationId }).from(cashOperations);
				return { payRows, expRows };
			},
		);
		assert.ok(rlsPayments.payRows.length > 0);
		assert.ok(rlsPayments.payRows.every((r) => r.orgId === ORG_MSK));
		assert.ok(rlsPayments.expRows.length > 0);
		assert.ok(rlsPayments.expRows.every((r) => r.orgId === ORG_MSK));
	});

	test("2. executeShiftAutofillTransaction & getShiftSterilizationRecords emit zero phantom АК-01/134/2.15/passed defaults", async () => {
		const defaults = getShiftSterilizationRecords();
		const serializedDefaults = JSON.stringify(defaults);
		for (const forbidden of ["АК-01", "134", "2.15", "kraft_bag"]) {
			assert.equal(serializedDefaults.includes(forbidden), false, `Default record leaked "${forbidden}"`);
		}

		// batchDays: unmeasured draft -> draft, passedIndicator=false, nulls; measured without indicator -> draft; explicit false -> failed; explicit true -> passed
		await withTenantWriteCtx(ORG_MSK, async (tx) => {
			await executeShiftAutofillTransaction(tx, {
				organizationId: ORG_MSK,
				body: {
					batchDays: [
						{ date: "2026-11-01", isWorkingDay: true, autoclaveCyclesCount: 1 },
						{ date: "2026-11-02", isWorkingDay: true, autoclaveTemperature: 134, autoclavePressure: 2.15, autoclaveDuration: 5 },
						{ date: "2026-11-03", isWorkingDay: true, autoclaveTemperature: 134, autoclavePressure: 2.15, autoclaveDuration: 5, points5Passed: false },
						{ date: "2026-11-04", isWorkingDay: true, autoclaveTemperature: 134, autoclavePressure: 2.15, autoclaveDuration: 5, points5Passed: true },
					],
				},
				operatorId: OWNER_MSK,
				todayStr: "2026-11-01",
			});
			// single-shift path without explicit measurements
			await executeShiftAutofillTransaction(tx, {
				organizationId: ORG_MSK,
				body: { date: "2026-11-05" },
				operatorId: OWNER_MSK,
				todayStr: "2026-11-05",
			});
		});

		await withTenantReadCtx(ORG_MSK, async (tx) => {
			const rows = await tx
				.select()
				.from(sterilizationLogs)
				.where(eq(sterilizationLogs.organizationId, ORG_MSK));
			const byBarcodeDate = (ymdCompact: string) =>
				rows.filter((r) => r.barcode?.includes(`-${ymdCompact}-`));

			const d1 = byBarcodeDate("20261101")[0];
			assert.ok(d1);
			assert.equal(d1.status, "draft");
			assert.equal(d1.passedIndicator, false);
			assert.equal(d1.autoclaveId, null);
			assert.equal(d1.temperatureCelsius, null);
			assert.equal(d1.pressureBar, null);
			assert.equal(d1.durationMin, null);
			assert.equal(d1.packagingType, null);

			const d2 = byBarcodeDate("20261102")[0];
			assert.ok(d2);
			assert.equal(d2.status, "draft", "Missing points5Passed/chemicalIndicator5Verified must remain draft");
			assert.equal(d2.passedIndicator, false);
			assert.equal(Number(d2.temperatureCelsius), 134);
			assert.equal(Number(d2.pressureBar), 2.15);
			assert.equal(d2.durationMin, 5);

			const d3 = byBarcodeDate("20261103")[0];
			assert.ok(d3);
			assert.equal(d3.status, "failed");
			assert.equal(d3.passedIndicator, false);

			const d4 = byBarcodeDate("20261104")[0];
			assert.ok(d4);
			assert.equal(d4.status, "passed");
			assert.equal(d4.passedIndicator, true);

			const d5Rows = byBarcodeDate("20261105");
			assert.equal(d5Rows.length, 2);
			for (const r of d5Rows) {
				assert.equal(r.status, "draft");
				assert.equal(r.passedIndicator, false);
				assert.equal(r.autoclaveId, null);
				assert.equal(r.temperatureCelsius, null);
				assert.equal(r.pressureBar, null);
				assert.equal(r.durationMin, null);
				assert.equal(r.packagingType, null);
			}
		});
	});

	test("3. familyTaxBatchEngine omits phantom 7701 taxOfficeCode when not supplied", () => {
		const resEmpty = generateFamilyTaxDeductionBatch({
			clinic: { legalName: "ООО Тест", inn: "7701234560", address: "Москва" },
			taxYear: 2026,
			patient: { fullName: "Иванов Иван" },
			payments: [],
		});
		assert.equal(resEmpty.batch.taxOfficeCode, "");
		assert.equal(resEmpty.summaries[0]?.certificate.taxOfficeCode, "");

		const resExplicit = generateFamilyTaxDeductionBatch({
			clinic: { legalName: "ООО Тест", inn: "7701234560", address: "Москва" },
			taxYear: 2026,
			taxOfficeCode: "7804",
			patient: { fullName: "Иванов Иван" },
			payments: [],
		});
		assert.equal(resExplicit.batch.taxOfficeCode, "7804");
	});

	test("4. mcpFiscalHandlers surfaces explicit validation errors on malformed amounts/items", async () => {
		const badAtolTotal = await handleAtolCall("print_receipt", {
			totalKopecks: "abc",
			patientId: PAT_MSK,
		});
		assert.equal(badAtolTotal?.success, false);
		assert.ok(badAtolTotal?.error?.includes("Ошибка валидации чека"));

		const badAtolItem = await handleAtolCall("print_receipt", {
			totalKopecks: 1000,
			patientId: PAT_MSK,
			taxationSystem: "usn_income",
			vatRate: "vat_none",
			cashierName: "Кассир",
			items: [{ name: "Осмотр", priceKopecks: -10, quantity: 1 }],
		});
		assert.equal(badAtolItem?.success, false);
		assert.ok(badAtolItem?.error?.includes("Ошибка валидации позиции чека"));

		const badShtrihTotal = await handleShtrihCall("fiscal_sale", {
			totalKopecks: "not_int",
			patientId: PAT_MSK,
		});
		assert.equal(badShtrihTotal?.success, false);
		assert.ok(badShtrihTotal?.error?.includes("Ошибка валидации чека Штрих-М"));
	});

	test("5. modelManifestSyncService rejects malformed remote manifest JSON explicitly", async () => {
		resetModelManifestSyncStateForTest();
		const res = await syncModelManifestNow({
			force: true,
			manifestEndpointUrl: "http://127.0.0.1:49999/manifest.json",
			allowLocalHttp: true,
			fetchFn: async () =>
				new Response("{not-valid-json", {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
		});
		assert.equal(res.synced, false);
		assert.equal(res.errorCode, "manifest_schema_invalid");
	});
});
