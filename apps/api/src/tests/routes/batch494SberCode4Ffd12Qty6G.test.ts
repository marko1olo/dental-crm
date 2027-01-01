/**
 * Batch494 — 6G PG18 integration & contract suite for Audit32-RO #1, #4, #5, #10:
 *  1. `sberbankCancelReconcileRoute.ts`:
 *     - `code === 4` + `forceReverse: true` does NOT call `reverse.do`, does NOT write `"reversed"`,
 *       refunds `payments.status="refunded"`, records cashless ledger refund (never `"main"`),
 *       enqueues exactly 1 `income_return` receipt, reconciles invoice & closes dup alert.
 *     - `code === 4` + `forceReverse: false` runs the same full idempotent refund contour;
 *       missing `payments` row marks `sberbank_transactions.status="refunded"` without fabricating
 *       a payment/ledger/receipt; partial bank refund leaves `payments.status="paid"` & alert active.
 *     - Webhook-then-reconcile deduplicates legacy rows whose `clientMutationId` lives only in `payloadJson`.
 *     - Non-numeric `rawStatus: "DEPOSITED"` settles as `"paid"`, `"REFUNDED"` refunds, and unknown
 *       `"MYSTERY_STATE"` returns HTTP 502 without corrupting DB state to `"failed"`.
 *  2. `FiscalReceiptFactory.ts` & `paymentFiscalSaga.ts`:
 *     - Real FFD 1.2 ordered TLV tags (`1054/1055/1021/1059/1020/1031/1081/1215/1216/1192`),
 *       zero phantom MDLP `10531` or non-FFD `701`.
 *     - `assertValidFfd12TlvTags` rejects `10531`, `701`, missing core tags, and inverted order.
 *     - `resolveTag2108` follows statutory Order FNS No. ED-7-20/662@ Table 114
 *       (`piece:0, gram:10, kilogram:11, day:70, hour:71, minute:72, other:255`).
 *     - `resolveTag1199` / `1054` / `1212` / `1214` / `1055` fail closed with `RangeError` on
 *       `undefined` / `null` / unknown / prototype keys.
 *  3. `fiscalTaxation.ts`:
 *     - Fractional quantities (`"0.50"`, `"1.50"`) preserve exact BigInt kopeck totals with explicit
 *       `(×0.5)` / `(×1.5)` line labels, both when `totalPriceKopecks > 0` and when derived from
 *       `unitPriceKopecks` alone; integer `"2.00"` keeps `quantity: 2n`; invalid quantities fail closed.
 *     - `clinicSettingsV2` scopes (`org < branch < workstation < user`) strictly isolate branch and
 *       workstation overrides.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashOperations,
	clinics,
	fiscalReceiptQueue,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	proactiveClinicalAlerts,
	sberbankTransactions,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { resolveAcquiringOrderFiscalContextInTx } from "../../routes/sberbankRoutes/fiscalTaxation.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { enqueueSberbankFiscalReceiptInTx } from "../../routes/sberbankRoutes/sberbankUtils.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	loadSberbankEcomAdapterForOrganization,
} from "../../services/acquiring/index.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { formatAtolJsonTask } from "../../services/hardware/kktModules/kktProtocolFraming.js";
import {
	assertValidFfd12TlvTags,
	buildOrderedFfd12TlvTags,
	FiscalReceiptFactory,
} from "../../services/kkt/FiscalReceiptFactory.js";
import { upsertProactiveClinicalAlertInTx } from "../../services/daemons/proactiveAlertsRepository.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch494_${crypto.randomBytes(4).toString("hex")}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_A = fixtureUuid(NS, 2);
const CLINIC_B = fixtureUuid(NS, 3);
const WS_1 = fixtureUuid(NS, 4);
const WS_2 = fixtureUuid(NS, 5);
const OWNER_ID = fixtureUuid(NS, 10);
const OTHER_USER_ID = fixtureUuid(NS, 11);
const PAT_ID = fixtureUuid(NS, 20);
const VISIT_FORCE = fixtureUuid(NS, 25);
const VISIT_STD = fixtureUuid(NS, 26);

const INV_FORCE = fixtureUuid(NS, 30);
const INV_STD = fixtureUuid(NS, 31);
const INV_PARTIAL = fixtureUuid(NS, 32);
const INV_NO_PAY = fixtureUuid(NS, 33);
const INV_FRAC_TOTAL = fixtureUuid(NS, 34);
const INV_FRAC_UNIT = fixtureUuid(NS, 35);
const INV_INT_QTY = fixtureUuid(NS, 36);
const INV_BAD_QTY = fixtureUuid(NS, 37);
const INV_DEPOSITED = fixtureUuid(NS, 38);
const INV_WH_DEDUP = fixtureUuid(NS, 39);
const INV_FRAC_THIRD = fixtureUuid(NS, 44);
const INV_FRAC_ROUNDING = fixtureUuid(NS, 45);

const PAY_FORCE = fixtureUuid(NS, 40);
const PAY_STD = fixtureUuid(NS, 41);
const PAY_PARTIAL = fixtureUuid(NS, 42);
const PAY_WH_DEDUP = fixtureUuid(NS, 43);

const ORDER_FORCE = `B494-FORCE-${NS.slice(-6)}`;
const ORDER_STD = `B494-STD-${NS.slice(-6)}`;
const ORDER_PARTIAL = `B494-PART-${NS.slice(-6)}`;
const ORDER_NO_PAY = `B494-NOPAY-${NS.slice(-6)}`;
const ORDER_DEPOSITED = `B494-DEP-${NS.slice(-6)}`;
const ORDER_MYSTERY = `B494-MYST-${NS.slice(-6)}`;
const ORDER_WH_DEDUP = `B494-WHD-${NS.slice(-6)}`;
const ORDER_TXT_REFUND = `B494-TREF-${NS.slice(-6)}`;
const ORDER_TXT_REV = `B494-TREV-${NS.slice(-6)}`;

describe("Batch494 — Sberbank code===4, FFD 1.2 statutory tags & fractional invoice qty (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance | undefined;
	let staffHeaders: Record<string, string> = {};
	const prevFetch = globalThis.fetch;
	const savedEnv = {
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		SBERBANK_TERMINAL_TOKEN: process.env.SBERBANK_TERMINAL_TOKEN,
		SBERBANK_IS_TEST_MODE: process.env.SBERBANK_IS_TEST_MODE,
		SBERBANK_API_BASE_URL: process.env.SBERBANK_API_BASE_URL,
		SBERBANK_WEBHOOK_SECRET: process.env.SBERBANK_WEBHOOK_SECRET,
		APP_URL: process.env.APP_URL,
	};

	function getApp(): FastifyInstance {
		assert.ok(app, "Fastify test app must be initialized");
		return app;
	}

	before(async () => {
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-b494-ecom-token";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		process.env.SBERBANK_WEBHOOK_SECRET = "synthetic-b494-wh-secret";
		process.env.APP_URL = "https://clinic-b494.example.test";
		delete process.env.SBERBANK_API_BASE_URL;

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Batch494",
				currencyCode: "RUB",
				clinicMode: "small_clinic",
			});
			await upsertClinicSecret({
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				secretKey: "acquiring.sberbank.token",
				providerGroup: "acquiring",
				plaintextValue: "synthetic-b494-ecom-token",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				secretKey: "acquiring.sberbank.is_test_mode",
				providerGroup: "acquiring",
				plaintextValue: "true",
				changeSource: "api",
				tx,
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A, organizationId: ORG_ID, name: "Филиал А B494" },
				{ id: CLINIC_B, organizationId: ORG_ID, name: "Филиал Б B494" },
			]);
			await ensureOrganizationCashBoxes(tx, ORG_ID);
			// Give cashless box positive balance so refund debit is clearly observable.
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 2_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_ID), eq(cashBoxes.type, "cashless")));

			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Руководитель B494", role: "owner", isActive: true },
				{ id: OTHER_USER_ID, organizationId: ORG_ID, fullName: "Врач Другой B494", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: PAT_ID,
				organizationId: ORG_ID,
				fullName: "Пациентов Тест B494",
				phone: "+79004940001",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_ID, {
				taxSystem: "usn_income",
				usnVatRegime: "usn_5",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_5",
				effectiveFrom: "2020-01-01",
			});

			await tx.insert(visits).values([
				{ id: VISIT_FORCE, organizationId: ORG_ID, patientId: PAT_ID, status: "signed" },
				{ id: VISIT_STD, organizationId: ORG_ID, patientId: PAT_ID, status: "signed" },
			]);

			await tx.insert(patientInvoices).values([
				{ id: INV_FORCE, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, visitId: VISIT_FORCE, status: "paid", totalPriceKopecks: 300_000n },
				{ id: INV_STD, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, visitId: VISIT_STD, status: "paid", totalPriceKopecks: 250_000n },
				{ id: INV_PARTIAL, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "paid", totalPriceKopecks: 400_000n },
				{ id: INV_NO_PAY, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 120_000n },
				{ id: INV_DEPOSITED, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 180_000n },
				{ id: INV_WH_DEDUP, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "paid", totalPriceKopecks: 150_000n },
				{ id: INV_FRAC_TOTAL, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 200_000n },
				{ id: INV_FRAC_UNIT, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 150_002n },
				{ id: INV_INT_QTY, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 100_000n },
				{ id: INV_BAD_QTY, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 100_000n },
				{ id: INV_FRAC_THIRD, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 3_333n },
				{ id: INV_FRAC_ROUNDING, organizationId: ORG_ID, clinicId: CLINIC_A, patientId: PAT_ID, status: "issued", totalPriceKopecks: 10_000n },
			]);

			await tx.insert(treatmentItems).values([
				{ organizationId: ORG_ID, patientId: PAT_ID, visitId: VISIT_FORCE, title: "Услуга A", toothNumber: 16, status: "completed", priceKopecks: 300_000n },
				{ organizationId: ORG_ID, patientId: PAT_ID, visitId: VISIT_STD, title: "Услуга B", toothNumber: 26, status: "completed", priceKopecks: 250_000n },
			]);

			await tx.insert(payments).values([
				{ id: PAY_FORCE, organizationId: ORG_ID, patientId: PAT_ID, visitId: VISIT_FORCE, invoiceId: INV_FORCE, clientMutationId: `sberbank:${ORDER_FORCE}`, method: "card", status: "paid", amountKopecks: 300_000n, paidAt: new Date() },
				{ id: PAY_STD, organizationId: ORG_ID, patientId: PAT_ID, visitId: VISIT_STD, invoiceId: INV_STD, clientMutationId: `sberbank:${ORDER_STD}`, method: "card", status: "paid", amountKopecks: 250_000n, paidAt: new Date() },
				{ id: PAY_PARTIAL, organizationId: ORG_ID, patientId: PAT_ID, invoiceId: INV_PARTIAL, clientMutationId: `sberbank:${ORDER_PARTIAL}`, method: "card", status: "paid", amountKopecks: 400_000n, paidAt: new Date() },
				{ id: PAY_WH_DEDUP, organizationId: ORG_ID, patientId: PAT_ID, invoiceId: INV_WH_DEDUP, clientMutationId: `sberbank:${ORDER_WH_DEDUP}`, method: "card", status: "paid", amountKopecks: 150_000n, paidAt: new Date() },
			]);

			await tx.insert(sberbankTransactions).values([
				{ organizationId: ORG_ID, patientId: PAT_ID, visitId: VISIT_FORCE, invoiceId: INV_FORCE, orderId: ORDER_FORCE, amountKopecks: 300_000n, status: "success" },
				{ organizationId: ORG_ID, patientId: PAT_ID, visitId: VISIT_STD, invoiceId: INV_STD, orderId: ORDER_STD, amountKopecks: 250_000n, status: "success" },
				{ organizationId: ORG_ID, patientId: PAT_ID, invoiceId: INV_PARTIAL, orderId: ORDER_PARTIAL, amountKopecks: 400_000n, status: "success" },
				{ organizationId: ORG_ID, patientId: PAT_ID, invoiceId: INV_NO_PAY, orderId: ORDER_NO_PAY, amountKopecks: 120_000n, status: "success" },
				{ organizationId: ORG_ID, patientId: PAT_ID, invoiceId: INV_DEPOSITED, orderId: ORDER_DEPOSITED, amountKopecks: 180_000n, status: "pending" },
				{ organizationId: ORG_ID, patientId: PAT_ID, orderId: ORDER_MYSTERY, amountKopecks: 90_000n, status: "pending" },
				{ organizationId: ORG_ID, patientId: PAT_ID, invoiceId: INV_WH_DEDUP, orderId: ORDER_WH_DEDUP, amountKopecks: 150_000n, status: "success" },
				{ organizationId: ORG_ID, patientId: PAT_ID, orderId: ORDER_TXT_REFUND, amountKopecks: 50_000n, status: "success" },
				{ organizationId: ORG_ID, patientId: PAT_ID, orderId: ORDER_TXT_REV, amountKopecks: 40_000n, status: "pending" },
			]);

			// Simulate a legacy webhook-inserted return receipt where clientMutationId column is NULL
			// and clientMutationId lives only inside payloadJson.
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: ORG_ID,
				paymentId: PAY_WH_DEDUP,
				receiptType: "income_return",
				status: "pending_print",
				payloadJson: {
					clientMutationId: `sberbank:${ORDER_WH_DEDUP}:return`,
					orderId: ORDER_WH_DEDUP,
					totalKopecks: 150_000,
				},
				retryCount: 0,
			});

			await upsertProactiveClinicalAlertInTx(tx, {
				organizationId: ORG_ID,
				alertDomain: "duplicate_payment_conflict",
				dedupeKey: `dup_sbp:${INV_FORCE}:${ORDER_FORCE}`,
				patientId: PAT_ID,
				severity: "critical",
				title: `Конфликт ${ORDER_FORCE}`,
				message: "Тестовый конфликт B494",
				payloadJson: {
					taskCode: "DUPLICATE_PAYMENT_CONFLICT",
					targetRoles: ["owner", "senior_admin"],
					invoiceId: INV_FORCE,
					sberTxOrderId: ORDER_FORCE,
					amountKopecks: "300000",
				},
			});
			await upsertProactiveClinicalAlertInTx(tx, {
				organizationId: ORG_ID,
				alertDomain: "duplicate_payment_conflict",
				dedupeKey: `dup_sbp:${INV_PARTIAL}:${ORDER_PARTIAL}`,
				patientId: PAT_ID,
				severity: "critical",
				title: `Конфликт ${ORDER_PARTIAL}`,
				message: "Тестовый частичный конфликт B494",
				payloadJson: {
					taskCode: "DUPLICATE_PAYMENT_CONFLICT",
					targetRoles: ["owner", "senior_admin"],
					invoiceId: INV_PARTIAL,
					sberTxOrderId: ORDER_PARTIAL,
					amountKopecks: "400000",
				},
			});

			await tx.insert(invoiceItems).values([
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_TOTAL,
					name: "Анестезия дробная 0.5",
					quantity: "0.50",
					unitPriceKopecks: 100_000n,
					totalPriceKopecks: 50_000n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_TOTAL,
					name: "Материал дробный 1.5",
					quantity: "1.50",
					unitPriceKopecks: 100_000n,
					totalPriceKopecks: 150_000n,
					fiscalCategory: "retail_goods",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_UNIT,
					name: "Позиция без total 1.5",
					quantity: "1.50",
					unitPriceKopecks: 100_001n,
					totalPriceKopecks: 0n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_INT_QTY,
					name: "Осмотр стандартный",
					quantity: "2.00",
					unitPriceKopecks: 50_000n,
					totalPriceKopecks: 100_000n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_BAD_QTY,
					name: "Повреждённая позиция",
					quantity: "0.00",
					unitPriceKopecks: 50_000n,
					totalPriceKopecks: 100_000n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_THIRD,
					name: "Позиция треть 0.333",
					quantity: "0.333",
					unitPriceKopecks: 10_000n,
					totalPriceKopecks: 3_333n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_ROUNDING,
					name: "Треть А 0.333",
					quantity: "0.333",
					unitPriceKopecks: 10_000n,
					totalPriceKopecks: 0n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_ROUNDING,
					name: "Треть Б 0.333",
					quantity: "0.333",
					unitPriceKopecks: 10_000n,
					totalPriceKopecks: 0n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ID,
					invoiceId: INV_FRAC_ROUNDING,
					name: "Треть В 0.333",
					quantity: "0.333",
					unitPriceKopecks: 10_000n,
					totalPriceKopecks: 0n,
					fiscalCategory: "medical_service",
				},
			]);

			// Scoped settings: org = local_kkt, branch A = acquirer_cloud_kkt, WS_2 = acquirer_cloud_kkt, OTHER_USER = acquirer_cloud_kkt
			await tx.insert(clinicSettingsV2).values([
				{ organizationId: ORG_ID, scopeType: "org", scopeId: ORG_ID, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "local_kkt" },
				{ organizationId: ORG_ID, scopeType: "branch", scopeId: CLINIC_A, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "acquirer_cloud_kkt" },
				{ organizationId: ORG_ID, scopeType: "workstation", scopeId: WS_2, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "acquirer_cloud_kkt" },
				{ organizationId: ORG_ID, scopeType: "user", scopeId: OTHER_USER_ID, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "acquirer_cloud_kkt" },
			]);
		});

		const session = await withFixtureTenant(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Руководитель B494", role: "owner" },
				tx,
			}),
		);
		staffHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600),
			[STAFF_TOKEN_HEADER]: session.staffToken,
		};

		app = createTenantTestApp();
		await registerSberbankRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. code===4 + forceReverse:true refunds idempotently without calling reverse.do or writing 'reversed'", async () => {
		let reverseCalls = 0;
		// WebTruth mock aligned with https://ecomtest.sberbank.ru/doc (`getOrderStatusExtended.do`, `reverse.do`)
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/reverse.do")) {
				reverseCalls += 1;
				return new Response(JSON.stringify({ errorCode: "0" }), { status: 200 });
			}
			if (url.endsWith("/getOrderStatusExtended.do")) {
				return new Response(
					JSON.stringify({ errorCode: "0", orderStatus: 4, amount: 300_000, paymentAmountInfo: { refundedAmount: 300_000 } }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("not found", { status: 404 });
		}) as typeof fetch;

		const [mainBefore] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(cashBoxes).where(and(eq(cashBoxes.organizationId, ORG_ID), eq(cashBoxes.type, "main"))),
		);
		const [cashlessBefore] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(cashBoxes).where(and(eq(cashBoxes.organizationId, ORG_ID), eq(cashBoxes.type, "cashless"))),
		);

		const res1 = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_FORCE, forceReverse: true },
		});
		assert.equal(res1.statusCode, 200, res1.body);
		assert.equal(res1.json().status, "refunded");
		assert.equal(reverseCalls, 0, "reverse.do must NEVER be called for code===4");

		// Repeat with forceReverse:true and false must remain strictly idempotent
		const res2 = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_FORCE, forceReverse: true },
		});
		assert.equal(res2.statusCode, 200, res2.body);
		assert.equal(res2.json().status, "refunded");
		assert.equal(res2.json().reason, "already_refunded");
		assert.equal(reverseCalls, 0);

		const state = await withFixtureTenant(ORG_ID, async (tx) => {
			const [sberRow] = await tx.select().from(sberbankTransactions).where(eq(sberbankTransactions.orderId, ORDER_FORCE));
			const [payRow] = await tx.select().from(payments).where(eq(payments.id, PAY_FORCE));
			const [invRow] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, INV_FORCE));
			const [tiRow] = await tx.select().from(treatmentItems).where(eq(treatmentItems.visitId, VISIT_FORCE));
			const ops = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						sql`${cashOperations.metadata}->>'acquiringSourceKey' = ${`sberbank:${ORDER_FORCE}:refund:refund`}`,
					),
				);
			const receipts = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_ID),
						or(
							eq(fiscalReceiptQueue.clientMutationId, `sberbank:${ORDER_FORCE}:return`),
							sql`${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${`sberbank:${ORDER_FORCE}:return`}`,
						),
					),
				);
			const [mainAfter] = await tx.select().from(cashBoxes).where(and(eq(cashBoxes.organizationId, ORG_ID), eq(cashBoxes.type, "main")));
			const [cashlessAfter] = await tx.select().from(cashBoxes).where(and(eq(cashBoxes.organizationId, ORG_ID), eq(cashBoxes.type, "cashless")));
			const [alertRow] = await tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(eq(proactiveClinicalAlerts.dedupeKey, `dup_sbp:${INV_FORCE}:${ORDER_FORCE}`));
			return { sberRow, payRow, invRow, tiRow, ops, receipts, mainAfter, cashlessAfter, alertRow };
		});

		assert.equal(state.sberRow?.status, "refunded");
		assert.equal(state.payRow?.status, "refunded");
		assert.equal(Reflect.get(state.payRow?.fiscalReceipt ?? {}, "refundedInPlace"), true);
		assert.notEqual(state.invRow?.status, "paid");
		assert.equal(state.tiRow?.status, "approved");
		assert.equal(state.ops.length, 1);
		assert.equal(state.receipts.length, 1);
		assert.equal(state.receipts[0]?.receiptType, "income_return");
		assert.equal(state.receipts[0]?.clientMutationId, `sberbank:${ORDER_FORCE}:return`);
		assert.equal(state.mainAfter?.balanceKopecks, mainBefore?.balanceKopecks, "physical main box must be untouched");
		assert.equal(state.cashlessAfter?.balanceKopecks, (cashlessBefore?.balanceKopecks ?? 0n) - 300_000n);
		assert.equal(state.alertRow?.status, "resolved");
	});

	it("2. code===4 + forceReverse:false handles full refund, missing paymentId, partial refund, and legacy webhook receipt dedup", async () => {
		let bankStatus = 4;
		let bankRefunded: number | undefined = 250_000;
		let stdReverseCalls = 0;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/reverse.do")) {
				stdReverseCalls += 1;
				return new Response(JSON.stringify({ errorCode: "0" }), { status: 200 });
			}
			if (url.endsWith("/getOrderStatusExtended.do")) {
				return new Response(
					JSON.stringify({
						errorCode: "0",
						orderStatus: bankStatus,
						amount: 250_000,
						...(bankRefunded !== undefined ? { paymentAmountInfo: { refundedAmount: bankRefunded } } : {}),
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("not found", { status: 404 });
		}) as typeof fetch;

		// A. Full refund with forceReverse:false, then repeat with forceReverse:true (must NOT overwrite to "reversed")
		const stdRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_STD, forceReverse: false },
		});
		assert.equal(stdRes.statusCode, 200, stdRes.body);
		assert.equal(stdRes.json().status, "refunded");

		const stdRepeat = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_STD, forceReverse: true },
		});
		assert.equal(stdRepeat.statusCode, 200, stdRepeat.body);
		assert.equal(stdRepeat.json().status, "refunded");
		assert.equal(stdRepeat.json().reason, "already_refunded");
		assert.equal(stdReverseCalls, 0, "reverse.do must NEVER be called after forceReverse:false refund");

		// B. Missing paymentId -> marks sberbank_transactions refunded without fabricating payment/receipt/ledger
		bankRefunded = 120_000;
		const noPayRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_NO_PAY, forceReverse: false },
		});
		assert.equal(noPayRes.statusCode, 200, noPayRes.body);
		assert.equal(noPayRes.json().status, "refunded");

		// C. Partial bank refund -> keeps payments.status="paid" and dup alert active
		bankRefunded = 100_000;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/getOrderStatusExtended.do")) {
				return new Response(
					JSON.stringify({
						errorCode: "0",
						orderStatus: 4,
						amount: 400_000,
						paymentAmountInfo: { refundedAmount: bankRefunded },
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("not found", { status: 404 });
		}) as typeof fetch;

		const partRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_PARTIAL, forceReverse: false },
		});
		assert.equal(partRes.statusCode, 200, partRes.body);
		assert.equal(partRes.json().status, "refunded");
		assert.equal(partRes.json().partial, true);

		// D. Legacy webhook receipt dedup inside enqueueSberbankFiscalReceiptInTx
		await withFixtureTenant(ORG_ID, async (tx) => {
			await enqueueSberbankFiscalReceiptInTx(tx, {
				organizationId: ORG_ID,
				patientId: PAT_ID,
				orderId: ORDER_WH_DEDUP,
				paymentId: PAY_WH_DEDUP,
				visitId: null,
				documentId: null,
				invoiceId: INV_WH_DEDUP,
				amountKopecks: 150_000n,
				operationType: "income_return",
			});
		});

		const dbChecks = await withFixtureTenant(ORG_ID, async (tx) => {
			const [stdTx] = await tx.select().from(sberbankTransactions).where(eq(sberbankTransactions.orderId, ORDER_STD));
			const [stdPay] = await tx.select().from(payments).where(eq(payments.id, PAY_STD));
			const stdReceipts = await tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.paymentId, PAY_STD));
			const stdOps = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						sql`${cashOperations.metadata}->>'acquiringSourceKey' = ${`sberbank:${ORDER_STD}:refund:refund`}`,
					),
				);
			const [noPayTx] = await tx.select().from(sberbankTransactions).where(eq(sberbankTransactions.orderId, ORDER_NO_PAY));
			const noPayRows = await tx.select().from(payments).where(eq(payments.clientMutationId, `sberbank:${ORDER_NO_PAY}`));
			const [partPay] = await tx.select().from(payments).where(eq(payments.id, PAY_PARTIAL));
			const [partAlert] = await tx.select().from(proactiveClinicalAlerts).where(eq(proactiveClinicalAlerts.dedupeKey, `dup_sbp:${INV_PARTIAL}:${ORDER_PARTIAL}`));
			const whReceipts = await tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.paymentId, PAY_WH_DEDUP));
			return { stdTx, stdPay, stdReceipts, stdOps, noPayTx, noPayRows, partPay, partAlert, whReceipts };
		});

		assert.equal(dbChecks.stdTx?.status, "refunded", "subsequent forceReverse:true must NOT overwrite refunded to reversed");
		assert.equal(dbChecks.stdPay?.status, "refunded");
		assert.equal(dbChecks.stdReceipts.length, 1);
		assert.equal(dbChecks.stdOps.length, 1);
		assert.equal(dbChecks.noPayTx?.status, "refunded");
		assert.equal(dbChecks.noPayRows.length, 0);
		assert.equal(dbChecks.partPay?.status, "paid", "partial bank refund must NOT mark full payment refunded");
		assert.equal(dbChecks.partAlert?.status, "active", "partial bank refund must NOT resolve dup alert");
		assert.equal(dbChecks.whReceipts.length, 1, "legacy payloadJson clientMutationId must prevent duplicate return receipt");
	});

	it("3. non-numeric rawStatus 'DEPOSITED' settles as paid, 'REFUNDED' refunds, and unknown string returns 502", async () => {
		let mockRawStatus: string = "DEPOSITED";
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/getOrderStatusExtended.do")) {
				return new Response(
					JSON.stringify({ errorCode: "0", orderStatus: mockRawStatus, amount: 180_000 }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("not found", { status: 404 });
		}) as typeof fetch;

		// A. Non-numeric DEPOSITED must NOT fall through to NaN -> "failed"
		const depRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_DEPOSITED },
		});
		assert.equal(depRes.statusCode, 200, depRes.body);
		assert.equal(depRes.json().status, "paid");
		assert.equal(depRes.json().amountKopecks, "180000");

		// B. Non-numeric REFUNDED triggers refunded status
		mockRawStatus = "REFUNDED";
		const refRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_TXT_REFUND },
		});
		assert.equal(refRes.statusCode, 200, refRes.body);
		assert.equal(refRes.json().status, "refunded");

		// B2. Non-numeric REVERSED maps to code 3 (canceled -> failed for pending, no-op for already refunded)
		mockRawStatus = "REVERSED";
		const revPendingRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_TXT_REV },
		});
		assert.equal(revPendingRes.statusCode, 200, revPendingRes.body);
		assert.equal(revPendingRes.json().status, "failed");

		const revAlreadyRefundedRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_STD },
		});
		assert.equal(revAlreadyRefundedRes.statusCode, 200, revAlreadyRefundedRes.body);
		assert.equal(revAlreadyRefundedRes.json().reason, "already_refunded");
		assert.equal(revAlreadyRefundedRes.json().status, "refunded");

		// C. Unknown non-numeric string returns 502 and leaves transaction pending (never "failed")
		mockRawStatus = "MYSTERY_STATE";
		const directAdapter = await loadSberbankEcomAdapterForOrganization(ORG_ID);
		const directMystery = await directAdapter.checkPaymentStatus({
			organizationId: ORG_ID,
			providerPaymentId: ORDER_MYSTERY,
		});
		assert.equal(directMystery.rawStatus, "MYSTERY_STATE");
		assert.equal(directMystery.status, "pending");

		const mystRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/cancel-or-reconcile",
			headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
			payload: { orderId: ORDER_MYSTERY },
		});
		assert.equal(mystRes.statusCode, 502, mystRes.body);
		assert.equal(mystRes.json().status, "unknown_status");

		const [mystRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(sberbankTransactions).where(eq(sberbankTransactions.orderId, ORDER_MYSTERY)),
		);
		assert.equal(mystRow?.status, "pending");
	});

	it("4. FiscalReceiptFactory uses statutory FFD 1.2 tags (no phantom 10531/701), ED-7-20/662@ Table 114 tag 2108, and fail-closed tag resolvers", () => {
		const receipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: PAT_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			cashierFullName: "Кассир Тестов",
			customerContact: "+79004940001",
			totalKopecks: 150_000,
			cashKopecks: 50_000,
			electronicCardKopecks: 100_000,
			creditKopecks: 0,
			additionalAttribute1192: "B494",
			items: [
				{
					name: "Седация (время)",
					priceKopecks: 150_000,
					quantity: 1,
					amountKopecks: 150_000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "minute",
				},
			],
		});

		const tags = buildOrderedFfd12TlvTags(receipt);
		const tagIds = tags.map((t) => t.tag);
		assert.equal(tagIds.includes(10531), false);
		assert.equal(tagIds.includes(701), false);
		assert.deepEqual(tagIds, [1054, 1055, 1021, 1008, 1059, 1020, 1031, 1081, 1215, 1216, 1192]);
		assertValidFfd12TlvTags(tags);

		// Reject forbidden phantom tags and missing core tags
		assert.throws(() => assertValidFfd12TlvTags([...tags, { tag: 10531, value: "bad" }]), /10531/);
		assert.throws(() => assertValidFfd12TlvTags([...tags, { tag: 701, value: "bad" }]), /701/);
		assert.throws(
			() => assertValidFfd12TlvTags(tags.filter((t) => t.tag !== 1055)),
			/1055/,
		);
		assert.throws(
			() =>
				assertValidFfd12TlvTags([
					{ tag: 1054, value: 1 },
					{ tag: 1055, value: 2 },
					{ tag: 1031, value: "0.00" },
					{ tag: 1020, value: "100.00" },
					{ tag: 1081, value: "100.00" },
					{ tag: 1215, value: "0.00" },
				]),
			/1020/,
		);

		// Statutory Order FNS No. ED-7-20/662@ Table 114 codes (70=day, 71=hour, 72=minute, 255=other)
		assert.equal(FiscalReceiptFactory.resolveTag2108("piece"), 0);
		assert.equal(FiscalReceiptFactory.resolveTag2108("gram"), 10);
		assert.equal(FiscalReceiptFactory.resolveTag2108("kilogram"), 11);
		assert.equal(FiscalReceiptFactory.resolveTag2108("day"), 70);
		assert.equal(FiscalReceiptFactory.resolveTag2108("hour"), 71);
		assert.equal(FiscalReceiptFactory.resolveTag2108("minute"), 72);
		assert.equal(FiscalReceiptFactory.resolveTag2108("other"), 255);
		const atolTask = formatAtolJsonTask(receipt);
		const atolItems = Reflect.get(atolTask, "items");
		assert.ok(Array.isArray(atolItems) && atolItems.length === 1);
		assert.equal(Reflect.get(atolItems[0], "measurementUnit"), "minute");
		assert.throws(() => FiscalReceiptFactory.resolveTag2108(undefined), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag2108(null), RangeError);
		assert.throws(
			() => Reflect.apply(FiscalReceiptFactory.resolveTag2108, FiscalReceiptFactory, ["toString"]),
			RangeError,
		);

		// Tag 1199 / 1054 / 1212 / 1214 / 1055 fail closed on undefined/null/unknown
		assert.equal(FiscalReceiptFactory.resolveTag1199("vat_22"), 11);
		assert.equal(FiscalReceiptFactory.resolveTag1199("vat_22_122"), 12);
		assert.throws(() => FiscalReceiptFactory.resolveTag1199(undefined), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag1199(null), RangeError);
		assert.throws(
			() => Reflect.apply(FiscalReceiptFactory.resolveTag1199, FiscalReceiptFactory, ["vat_99"]),
			RangeError,
		);

		assert.throws(() => FiscalReceiptFactory.resolveTag1054(undefined), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag1054(null), RangeError);
		assert.equal(FiscalReceiptFactory.resolveTag1212("agency_fee"), 11);
		assert.equal(FiscalReceiptFactory.resolveTag1212("composite"), 13);
		assert.equal(FiscalReceiptFactory.resolveTag1212("other"), 14);
		assert.throws(() => FiscalReceiptFactory.resolveTag1212(undefined), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag1212(null), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag1214(undefined), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag1214(null), RangeError);
		assert.throws(() => FiscalReceiptFactory.resolveTag1055(undefined), RangeError);

		// buildFfd12Receipt fails closed when vatRate is omitted
		assert.throws(
			() =>
				FiscalReceiptFactory.buildFfd12Receipt({
					patientId: PAT_ID,
					taxationSystem: "usn_income",
					totalKopecks: 100_000,
					cashKopecks: 100_000,
					items: [{ name: "Без НДС-ключа", priceKopecks: 100_000, quantity: 1, amountKopecks: 100_000 }],
				}),
			RangeError,
		);
	});

	it("5. fiscalTaxation preserves fractional quantities (0.5/1.5) and isolates clinicSettingsV2 scopes", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			// A. Scope isolation: org=local_kkt, branch A=acquirer_cloud_kkt, WS_2=acquirer_cloud_kkt, OTHER_USER=acquirer_cloud_kkt
			const orgCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				amountKopecks: 100_000n,
			});
			assert.equal(orgCtx.ok, true);
			if (orgCtx.ok) assert.equal(orgCtx.fiscalizationOwner, "local_kkt");

			const branchBCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_B,
				workstationId: WS_1,
				userId: OWNER_ID,
				amountKopecks: 100_000n,
			});
			assert.equal(branchBCtx.ok, true);
			if (branchBCtx.ok) assert.equal(branchBCtx.fiscalizationOwner, "local_kkt");

			const branchACtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_A,
				workstationId: WS_1,
				userId: OWNER_ID,
				invoiceId: INV_FRAC_TOTAL,
				amountKopecks: 200_000n,
			});
			assert.equal(branchACtx.ok, true);
			if (branchACtx.ok) {
				assert.equal(branchACtx.fiscalizationOwner, "acquirer_cloud_kkt");
				assert.equal(branchACtx.receiptLines.length, 2);
				const lineHalf = branchACtx.receiptLines.find((l) => l.name.includes("0.5"));
				const lineOneHalf = branchACtx.receiptLines.find((l) => l.name.includes("1.5"));
				assert.equal(lineHalf?.quantity, 1n);
				assert.equal(lineHalf?.unitPriceKopecks, 50_000n);
				assert.equal(lineHalf?.netKopecks, 50_000n);
				assert.ok(lineHalf?.name.endsWith("(×0.5)"));
				assert.equal(lineOneHalf?.quantity, 1n);
				assert.equal(lineOneHalf?.unitPriceKopecks, 150_000n);
				assert.equal(lineOneHalf?.netKopecks, 150_000n);
				assert.ok(lineOneHalf?.name.endsWith("(×1.5)"));
			}

			// B. Fractional quantity when totalPriceKopecks=0n derives exact half-up BigInt line total
			const ws2Ctx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_B,
				workstationId: WS_2,
				userId: OWNER_ID,
				invoiceId: INV_FRAC_UNIT,
				amountKopecks: 150_002n,
			});
			assert.equal(ws2Ctx.ok, true);
			if (ws2Ctx.ok) {
				assert.equal(ws2Ctx.fiscalizationOwner, "acquirer_cloud_kkt");
				assert.equal(ws2Ctx.receiptLines.length, 1);
				assert.equal(ws2Ctx.receiptLines[0]?.quantity, 1n);
				assert.equal(ws2Ctx.receiptLines[0]?.unitPriceKopecks, 150_002n);
				assert.equal(ws2Ctx.receiptLines[0]?.netKopecks, 150_002n);
				assert.ok(ws2Ctx.receiptLines[0]?.name.endsWith("(×1.5)"));
			}

			// C. Integer "2.00" preserves quantity=2n and unmodified name
			const intCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_A,
				invoiceId: INV_INT_QTY,
				amountKopecks: 100_000n,
			});
			assert.equal(intCtx.ok, true);
			if (intCtx.ok) {
				assert.equal(intCtx.receiptLines[0]?.quantity, 2n);
				assert.equal(intCtx.receiptLines[0]?.unitPriceKopecks, 50_000n);
				assert.equal(intCtx.receiptLines[0]?.name, "Осмотр стандартный");
			}

			// D. Invalid quantity "0.00" fails closed with RangeError
			await assert.rejects(
				() =>
					resolveAcquiringOrderFiscalContextInTx(tx, {
						organizationId: ORG_ID,
						clinicId: CLINIC_A,
						invoiceId: INV_BAD_QTY,
						amountKopecks: 100_000n,
					}),
				RangeError,
			);

			// E. Sub-cent fractional quantity ("0.333" stored in PG numeric(10,2) as "0.33")
			// still preserves exact totalPriceKopecks (3_333n) and zero-remainder rounding across 3 lines (10_000n).
			const thirdCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_B,
				workstationId: WS_1,
				userId: OTHER_USER_ID,
				invoiceId: INV_FRAC_THIRD,
				amountKopecks: 3_333n,
			});
			assert.equal(thirdCtx.ok, true);
			if (thirdCtx.ok) {
				assert.equal(thirdCtx.fiscalizationOwner, "acquirer_cloud_kkt", "user scope override must apply to matching userId");
				assert.equal(thirdCtx.receiptLines.length, 1);
				assert.equal(thirdCtx.receiptLines[0]?.quantity, 1n);
				assert.equal(thirdCtx.receiptLines[0]?.netKopecks, 3_333n);
				assert.ok(thirdCtx.receiptLines[0]?.name.endsWith("(×0.33)"));
			}

			const roundingCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_A,
				invoiceId: INV_FRAC_ROUNDING,
				amountKopecks: 10_000n,
			});
			assert.equal(roundingCtx.ok, true);
			if (roundingCtx.ok) {
				assert.equal(roundingCtx.receiptLines.length, 3);
				const sumKop = roundingCtx.receiptLines.reduce((acc, line) => acc + line.netKopecks, 0n);
				assert.equal(sumKop, 10_000n, "3 x 0.33 lines must sum exactly to 10_000 kopecks with zero lost kopek");
				for (const line of roundingCtx.receiptLines) {
					assert.ok(line.name.endsWith("(×0.33)"));
				}
			}
		});
	});
});
