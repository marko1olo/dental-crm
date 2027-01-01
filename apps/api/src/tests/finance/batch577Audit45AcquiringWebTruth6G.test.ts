/**
 * batch577Audit45AcquiringWebTruth6G.test.ts
 *
 * Live PostgreSQL 18 + FORCE RLS verification suite for Batch577 (Audit45-RO):
 *
 * Official WebTruth Sources:
 * - T-Bank EACQ v2 Init/Cancel/MeasurementUnit ("шт", PARTIAL_REFUNDED, PARTIAL_REVERSED, Success != refunded):
 *     https://developer.tbank.ru/eacq/api/
 *     https://www.tbank.ru/kassa/dev/payments/
 * - Tochka Bank OpenAPI Acquiring (paymentObject: "goods"|"service"|"work", isRefund: true, ON-REFUND/REFUNDED):
 *     https://enter.tochka.com/doc/v2/redoc/tag/Acquiring
 * - Click UZ Merchant API (DELETE /payment/reversal is full-only, no partial amount):
 *     https://docs.click.uz/
 * - Payme Business Subscribe API (receipts.cancel is full-only; state 21 = queued/pending, 50 = cancelled):
 *     https://developer.help.paycom.uz/ru/metody-subscribe-api/receipts.cancel
 * - Sberbank / RBS E-commerce refund.do (externalRefundId <= 32 chars for idempotent retry):
 *     https://securepayments.sberbank.ru/wiki/doku.php/integration:api:rest:requests:refund
 *     https://ecomtest.sberbank.ru/doc
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashOperations,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { registerAcquiringRoutes } from "../../routes/acquiring/acquiringRoutes.js";
import { registerV3F1F2FiscalAndFleetRoutes } from "../../routes/fiscal/v3F1F2FiscalAndFleetRoutes.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { resolveSberFiscalMetaInTx } from "../../routes/payments/sberWebhook/paymentStateTransition.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	AcquiringConfigError,
	AcquiringGatewayError,
	AlfaBankAdapter,
	ClickUzAdapter,
	KaspiPayAdapter,
	loadClinicAcquiringContextInTx,
	loadSberbankEcomAdapterForOrganization,
	PaymeUzAdapter,
	refundAcquiringPaymentService,
	SberbankEcomAdapter,
	StripeAdapter,
	TbankEacqAdapter,
	TochkaBankAdapter,
	YookassaV3Adapter,
} from "../../services/acquiring/index.js";
import { closeAccountingPeriodInDb } from "../../services/finance/accountingPeriodsService.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch577_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const OWNER_B = fixtureUuid(NS, 11);
const PAT_A = fixtureUuid(NS, 20);
const PAT_A2 = fixtureUuid(NS, 21);
const PAT_B = fixtureUuid(NS, 22);

const INV_OPEN = fixtureUuid(NS, 30);
const INV_PAID = fixtureUuid(NS, 31);
const INV_FOREIGN_PAT = fixtureUuid(NS, 32);
const INV_TOCHKA_REFUND = fixtureUuid(NS, 33);
const INV_PARTIAL_POS = fixtureUuid(NS, 34);
const INV_SAGA_BLOCK = fixtureUuid(NS, 35);

const PAY_TOCHKA_ORIG = fixtureUuid(NS, 40);
const SBER_TX_TOCHKA = fixtureUuid(NS, 41);

const SBER_POS_SECRET = "batch577-synthetic-pos-webhook-secret-99";
const TOCHKA_OP_ID = `tochka-op-${NS.slice(-6)}`;
const COMP_TOCHKA_ID = `tochka:${TOCHKA_OP_ID}`;

function signSberParams(params: Record<string, string>, secret: string): string {
	const sorted = Object.keys(params).sort();
	const body = `${sorted.map((k) => `${k};${params[k]}`).join(";")};`;
	return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

function makeClosedPeriodDateIso(): string {
	const now = new Date();
	const year = now.getUTCFullYear();
	const month = String(now.getUTCMonth() + 1).padStart(2, "0");
	return `${year}-${month}`;
}

describe("Batch577 — Audit45-RO Acquiring WebTruth, Cross-Tenant Env, CircuitKey & SberWebhook (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let tokenA = "";
	let tokenB = "";
	const prevFetch = globalThis.fetch;
	const savedEnv: Record<string, string | undefined> = {};
	const envKeys = [
		"SBERBANK_TERMINAL_TOKEN",
		"SBERBANK_TERMINAL_USER",
		"SBERBANK_TERMINAL_PASSWORD",
		"SBERBANK_WEBHOOK_SECRET",
		"SBERBANK_POS_WEBHOOK_SECRET",
		"TBANK_TERMINAL_KEY",
		"TBANK_TERMINAL_PASSWORD",
		"TOCHKA_API_TOKEN",
		"TOCHKA_CUSTOMER_CODE",
		"PAYME_MERCHANT_ID",
		"PAYME_SECRET_KEY",
		"CLICK_SERVICE_ID",
		"CLICK_MERCHANT_ID",
		"CLICK_SECRET_KEY",
		"YOOKASSA_SHOP_ID",
		"YOOKASSA_SECRET_KEY",
		"ALFABANK_API_TOKEN",
		"ALFABANK_WEBHOOK_SECRET",
		"STRIPE_SECRET_KEY",
		"STRIPE_WEBHOOK_SECRET",
		"KASPI_PAY_API_KEY",
		"KASPI_PAY_MERCHANT_ID",
		"KASPI_PAY_WEBHOOK_SECRET",
	];

	before(async () => {
		for (const key of envKeys) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		process.env.SBERBANK_POS_WEBHOOK_SECRET = SBER_POS_SECRET;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б577 А",
				email: "clinic-secret-a@example.test",
				clinicMode: "small_clinic",
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 5_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_A), eq(cashBoxes.type, "cashless")));
			await upsertClinicTaxProfileInTx(tx, ORG_A, {
				taxSystem: "usn_income",
				usnVatRegime: "usn_5",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_5",
				effectiveFrom: "2020-01-01",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Б577 А",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{ id: PAT_A, organizationId: ORG_A, fullName: "Пациент Без Контакта" },
				{ id: PAT_A2, organizationId: ORG_A, fullName: "Пациент Второй Б577" },
			]);
			await tx.insert(patientInvoices).values([
				{ id: INV_OPEN, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 300_000n },
				{ id: INV_PAID, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 100_000n },
				{ id: INV_FOREIGN_PAT, organizationId: ORG_A, patientId: PAT_A2, status: "issued", totalPriceKopecks: 200_000n },
				{ id: INV_TOCHKA_REFUND, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 250_000n },
				{ id: INV_PARTIAL_POS, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 300_000n },
				{ id: INV_SAGA_BLOCK, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 180_000n },
			]);
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tochka.bearer_token",
				providerGroup: "acquiring",
				plaintextValue: "synthetic-tochka-token-a",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tochka.customer_code",
				providerGroup: "acquiring",
				plaintextValue: "cust-b577-a",
				changeSource: "api",
				tx,
			});
			await tx.insert(payments).values({
				id: PAY_TOCHKA_ORIG,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_TOCHKA_REFUND,
				method: "online",
				status: "paid",
				amountKopecks: 250_000n,
				paidAt: new Date(),
				clientMutationId: `acquiring:${COMP_TOCHKA_ID}`,
			});
			await tx.insert(sberbankTransactions).values({
				id: SBER_TX_TOCHKA,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_TOCHKA_REFUND,
				orderId: COMP_TOCHKA_ID,
				amountKopecks: 250_000n,
				status: "success",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б577 Б (без Vault)",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец Б577 Б",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б",
			});
		});

		const secret = authTokenSecret();
		tokenA = signToken({ organizationId: ORG_A, userId: OWNER_A, role: "owner" }, secret, 3600);
		tokenB = signToken({ organizationId: ORG_B, userId: OWNER_B, role: "owner" }, secret, 3600);

		app = createTenantTestApp();
		await registerSberPosWebhookRoutes(app);
		await registerAcquiringRoutes(app);
		await registerV3F1F2FiscalAndFleetRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		for (const key of envKeys) {
			const val = savedEnv[key];
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
		outboundCircuitBreakerRegistry.reset();
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. [Critical 1.1] blocks cross-tenant global process.env.* fallback by default across all 9 providers, allows explicit opt-in", async () => {
		process.env.SBERBANK_TERMINAL_TOKEN = "env-sber-leak-guard";
		process.env.SBERBANK_WEBHOOK_SECRET = "env-sber-wh-leak-guard";
		process.env.TBANK_TERMINAL_KEY = "env-tbank-key";
		process.env.TBANK_TERMINAL_PASSWORD = "env-tbank-pass";
		process.env.TOCHKA_API_TOKEN = "env-tochka-token";
		process.env.TOCHKA_CUSTOMER_CODE = "env-tochka-cust";
		process.env.PAYME_MERCHANT_ID = "env-payme-merch";
		process.env.PAYME_SECRET_KEY = "env-payme-key";
		process.env.CLICK_SERVICE_ID = "env-click-svc";
		process.env.CLICK_MERCHANT_ID = "env-click-merch";
		process.env.CLICK_SECRET_KEY = "env-click-key";
		process.env.YOOKASSA_SHOP_ID = "env-yk-shop";
		process.env.YOOKASSA_SECRET_KEY = "env-yk-key";
		process.env.ALFABANK_API_TOKEN = "env-alfa-tok";
		process.env.ALFABANK_WEBHOOK_SECRET = "env-alfa-wh";
		process.env.STRIPE_SECRET_KEY = "env-stripe-sk";
		process.env.STRIPE_WEBHOOK_SECRET = "env-stripe-wh";
		process.env.KASPI_PAY_API_KEY = "env-kaspi-key";
		process.env.KASPI_PAY_MERCHANT_ID = "env-kaspi-merch";
		process.env.KASPI_PAY_WEBHOOK_SECRET = "env-kaspi-wh";

		try {
			await assert.rejects(
				() => loadSberbankEcomAdapterForOrganization(ORG_B),
				(err: unknown) => err instanceof AcquiringConfigError && err.statusCode === 501,
			);

			const providers = [
				"sberbank",
				"tbank",
				"tochka",
				"yookassa",
				"alfa",
				"stripe",
				"kaspi",
				"payme",
				"click",
			] as const;
			for (const provider of providers) {
				await assert.rejects(
					() =>
						withFixtureTenant(ORG_B, (tx) =>
							loadClinicAcquiringContextInTx(tx, ORG_B, provider),
						),
					(err: unknown) =>
						err instanceof AcquiringConfigError &&
						err.code === "ACQUIRING_NOT_CONFIGURED" &&
						err.statusCode === 501,
					`Provider ${provider} must fail closed without allowEnvFallback`,
				);
			}

			// Explicit opt-in single-tenant mode works as documented
			const optIn = await withFixtureTenant(ORG_B, (tx) =>
				loadClinicAcquiringContextInTx(tx, ORG_B, "tbank", { allowEnvFallback: true }),
			);
			assert.equal(optIn.providerCode, "tbank");
			assert.equal(optIn.providerConfig.providerCode, "tbank");
		} finally {
			for (const key of envKeys) {
				if (key !== "SBERBANK_POS_WEBHOOK_SECRET") delete process.env[key];
			}
		}
	});

	it("2. [Critical 1.2 WebTruth] T-Bank uses MeasurementUnit='шт', rejects Success:true+non-final Status, and isolates partial refund IDs", async () => {
		const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
		let cancelResponse: Record<string, unknown> = { Success: true, Status: "NEW" };

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const rawBody = typeof init?.body === "string" ? init.body : "{}";
			captured.push({ url, body: JSON.parse(rawBody) as Record<string, unknown> });
			if (url.endsWith("/Init")) {
				return new Response(
					JSON.stringify({
						Success: true,
						PaymentId: "TB-PAY-9001",
						PaymentURL: "https://securepay.tinkoff.ru/new/TB-PAY-9001",
						Status: "NEW",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify(cancelResponse), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const adapter = new TbankEacqAdapter({
			terminalKey: "demo-terminal",
			password: "demo-password",
			organizationId: ORG_A,
		});

		await adapter.createPaymentLink({
			organizationId: ORG_A,
			patientId: PAT_A,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "TB-ORD-1",
			amountKopecks: 150_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			description: "Осмотр",
			customerEmail: "patient@example.test",
			returnUrl: "https://clinic.example.test/return",
			receiptLines: [
				{
					lineId: "l1",
					name: "Первичный приём",
					quantity: 1n,
					unitPriceKopecks: 150_000n,
					netKopecks: 150_000n,
					vatRate: "none",
				},
			],
		});

		const initReceipt = captured[0]?.body.Receipt as { Items?: Array<{ MeasurementUnit?: string }> };
		assert.equal(initReceipt.Items?.[0]?.MeasurementUnit, "шт");

		// Success: true with non-final Status MUST be rejected
		cancelResponse = { Success: true, Status: "NEW", PaymentId: "TB-PAY-9001" };
		const badRefund = await adapter.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "TB-PAY-9001",
			idempotencyKeyUuidV7: generateUuidV7(),
			refundKopecks: 50_000n,
			originalAmountKopecks: 150_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Частичный возврат 1",
		});
		assert.equal(badRefund.status, "rejected");

		// Two sequential partial refunds MUST yield distinct providerRefundIds (never reuse PaymentId)
		const key1 = generateUuidV7();
		const key2 = generateUuidV7();
		cancelResponse = { Success: true, Status: "PARTIAL_REFUNDED", PaymentId: "TB-PAY-9001" };
		const ok1 = await adapter.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "TB-PAY-9001",
			idempotencyKeyUuidV7: key1,
			refundKopecks: 50_000n,
			originalAmountKopecks: 150_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Частичный возврат 1",
		});
		cancelResponse = { Success: true, Status: "PARTIAL_REVERSED", PaymentId: "TB-PAY-9001" };
		const ok2 = await adapter.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "TB-PAY-9001",
			idempotencyKeyUuidV7: key2,
			refundKopecks: 40_000n,
			originalAmountKopecks: 150_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Частичный возврат 2",
		});
		assert.equal(ok1.status, "succeeded");
		assert.equal(ok2.status, "succeeded");
		assert.notEqual(ok1.providerRefundId, "TB-PAY-9001");
		assert.notEqual(ok2.providerRefundId, "TB-PAY-9001");
		assert.notEqual(ok1.providerRefundId, ok2.providerRefundId);
	});

	it("3. [Critical 1.2 WebTruth] Tochka maps commodity->goods, treats async Accepted/ON-REFUND/APPROVED as pending, and gateway holds saga TERMINAL_PENDING (HTTP 202)", async () => {
		let capturedLinkBody: Record<string, unknown> = {};
		let tochkaRefundPayload: Record<string, unknown> = { Data: { status: "Accepted", orderId: "t-ref-1" } };

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/payments_with_receipt")) {
				capturedLinkBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				return new Response(
					JSON.stringify({
						Data: { operationId: "tochka-op-link-1", paymentLink: "https://enter.tochka.com/pay/1" },
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify(tochkaRefundPayload), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const adapter = new TochkaBankAdapter({
			bearerToken: "tok",
			customerCode: "cust",
			organizationId: ORG_A,
		});

		await adapter.createPaymentLink({
			organizationId: ORG_A,
			patientId: PAT_A,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "TCH-1",
			amountKopecks: 200_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			description: "Набор гигиены",
			customerEmail: "p@example.test",
			returnUrl: "https://clinic.example.test/return",
			receiptLines: [
				{
					lineId: "i1",
					name: "Ирригатор",
					quantity: 1n,
					unitPriceKopecks: 120_000n,
					netKopecks: 120_000n,
					vatRate: "none",
					paymentSubject: "commodity",
				},
				{
					lineId: "i2",
					name: "Изготовление каппы",
					quantity: 1n,
					unitPriceKopecks: 80_000n,
					netKopecks: 80_000n,
					vatRate: "none",
					paymentSubject: "job",
				},
			],
		});

		const dataItems = (capturedLinkBody.Data as { Items?: Array<{ paymentObject?: string }> })?.Items ?? [];
		assert.equal(dataItems[0]?.paymentObject, "goods");
		assert.equal(dataItems[1]?.paymentObject, "work");

		for (const asyncStatus of ["Accepted", "ON-REFUND", "APPROVED"]) {
			tochkaRefundPayload = { Data: { status: asyncStatus, orderId: `ref-${asyncStatus}` } };
			const r = await adapter.refundPayment({
				organizationId: ORG_A,
				providerPaymentId: TOCHKA_OP_ID,
				idempotencyKeyUuidV7: generateUuidV7(),
				refundKopecks: 100_000n,
				originalAmountKopecks: 250_000n,
				currencyCode: "RUB",
				fiscalizationOwner: "local_kkt",
				taxSystem: "usn_income",
				refundItems: [],
				reason: "Возврат",
			});
			assert.equal(r.status, "pending", `Status ${asyncStatus} must stay pending`);
		}

		tochkaRefundPayload = { Data: { isRefund: true, orderId: "ref-final-ok" } };
		const finalOk = await adapter.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: TOCHKA_OP_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			refundKopecks: 100_000n,
			originalAmountKopecks: 250_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Возврат",
		});
		assert.equal(finalOk.status, "succeeded");

		tochkaRefundPayload = { Data: { isSuccess: false, status: "REJECTED" } };
		const rejected = await adapter.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: TOCHKA_OP_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			refundKopecks: 100_000n,
			originalAmountKopecks: 250_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Возврат",
		});
		assert.equal(rejected.status, "rejected");

		// End-to-end HTTP route + acquiringGatewayService: ON-REFUND returns HTTP 202, commits 0 negative payment, and blocks overlapping refund with 409
		tochkaRefundPayload = { Data: { status: "ON-REFUND", orderId: "tochka-async-ref-1" } };
		const pendingRes = await app.inject({
			method: "POST",
			url: `/api/acquiring/payments/tochka/${TOCHKA_OP_ID}/refund`,
			headers: {
				"x-dente-staff-token": tokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				refundKopecks: 200_000,
				reason: "Асинхронный возврат",
			},
		});
		assert.equal(pendingRes.statusCode, 202, pendingRes.body);
		assert.equal(pendingRes.json().status, "pending");

		await withFixtureTenant(ORG_A, async (tx) => {
			const negRows = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), sql`${payments.amountKopecks} < 0`));
			assert.equal(negRows.length, 0, "Pending bank refund must NOT write negative payment row");

			const sagas = await tx
				.select({ state: paymentExecutionSagas.state, providerTrxId: paymentExecutionSagas.providerTrxId })
				.from(paymentExecutionSagas)
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, ORG_A),
						eq(paymentExecutionSagas.operationKind, "refund"),
						eq(paymentExecutionSagas.providerOrderId, TOCHKA_OP_ID),
					),
				);
			assert.equal(sagas.length, 1);
			assert.equal(sagas[0]?.state, "TERMINAL_PENDING");
			assert.equal(sagas[0]?.providerTrxId, "tochka-async-ref-1");
		});

		// Second overlapping refund while 200_000 is TERMINAL_PENDING leaves only 50_000 -> 100_000 MUST return 409
		const overlapRes = await app.inject({
			method: "POST",
			url: `/api/acquiring/payments/tochka/${TOCHKA_OP_ID}/refund`,
			headers: {
				"x-dente-staff-token": tokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				refundKopecks: 100_000,
				reason: "Перекрывающийся возврат",
			},
		});
		assert.equal(overlapRes.statusCode, 409, overlapRes.body);

		// Clean up saga created for Tochka check
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.delete(paymentExecutionSagas)
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, ORG_A),
						eq(paymentExecutionSagas.providerOrderId, TOCHKA_OP_ID),
					),
				);
		});
	});

	it("4. [Critical 1.2 WebTruth] Click UZ, Payme UZ reject partial refund (422), parse status/state accurately, and Sberbank sends deterministic externalRefundId <= 32", async () => {
		let bankCalls = 0;
		let mockBody: Record<string, unknown> = {};
		let capturedSberBody = "";

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			bankCalls += 1;
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/refund.do")) {
				capturedSberBody = String(init?.body ?? "");
				return new Response(JSON.stringify({ errorCode: "0", refundId: "sber-r-1" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(JSON.stringify(mockBody), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const click = new ClickUzAdapter({
			serviceId: "123",
			merchantId: "456",
			merchantUserId: "789",
			secretKey: "click-secret",
			organizationId: ORG_A,
		});
		await assert.rejects(
			() =>
				click.refundPayment({
					organizationId: ORG_A,
					providerPaymentId: "click-1",
					idempotencyKeyUuidV7: generateUuidV7(),
					refundKopecks: 50_000n,
					originalAmountKopecks: 100_000n,
					currencyCode: "UZS",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "usn_income",
					refundItems: [],
					reason: "Partial",
				}),
			(err: unknown) => err instanceof AcquiringGatewayError && err.statusCode === 422,
		);
		assert.equal(bankCalls, 0, "Click partial refund must reject BEFORE calling bank");

		mockBody = { payment_status: "2", amount: "1250.50" };
		const clickStrStatus = await click.checkPaymentStatus({ organizationId: ORG_A, providerPaymentId: "click-1" });
		assert.equal(clickStrStatus.paidKopecks, 125_050n);

		mockBody = { payment_status: "2", amount: 500 };
		const clickNumStatus = await click.checkPaymentStatus({ organizationId: ORG_A, providerPaymentId: "click-1" });
		assert.equal(clickNumStatus.paidKopecks, 50_000n);

		mockBody = { payment_status: "2", amount: "not-a-number" };
		await assert.rejects(
			() => click.checkPaymentStatus({ organizationId: ORG_A, providerPaymentId: "click-1" }),
			(err: unknown) => err instanceof AcquiringGatewayError && err.statusCode === 502,
		);

		mockBody = { error_code: 0 };
		const clickFull = await click.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "click-1",
			idempotencyKeyUuidV7: generateUuidV7(),
			refundKopecks: 100_000n,
			originalAmountKopecks: 100_000n,
			currencyCode: "UZS",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Full",
		});
		assert.equal(clickFull.status, "succeeded");

		const payme = new PaymeUzAdapter({
			merchantId: "m-1",
			secretKey: "s-1",
			organizationId: ORG_A,
		});
		const callsBeforePayme = bankCalls;
		await assert.rejects(
			() =>
				payme.refundPayment({
					organizationId: ORG_A,
					providerPaymentId: "rcpt-1",
					idempotencyKeyUuidV7: generateUuidV7(),
					refundKopecks: 30_000n,
					originalAmountKopecks: 100_000n,
					currencyCode: "UZS",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "usn_income",
					refundItems: [],
					reason: "Partial",
				}),
			(err: unknown) => err instanceof AcquiringGatewayError && err.statusCode === 422,
		);
		assert.equal(bankCalls, callsBeforePayme, "Payme partial refund must reject BEFORE calling bank");

		mockBody = { result: { receipt: { _id: "rcpt-1", state: 21 } } };
		assert.equal(
			(
				await payme.refundPayment({
					organizationId: ORG_A,
					providerPaymentId: "rcpt-1",
					idempotencyKeyUuidV7: generateUuidV7(),
					refundKopecks: 100_000n,
					originalAmountKopecks: 100_000n,
					currencyCode: "UZS",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "usn_income",
					refundItems: [],
					reason: "Full queued",
				})
			).status,
			"pending",
		);
		mockBody = { result: { receipt: { _id: "rcpt-1", state: 50 } } };
		assert.equal(
			(
				await payme.refundPayment({
					organizationId: ORG_A,
					providerPaymentId: "rcpt-1",
					idempotencyKeyUuidV7: generateUuidV7(),
					refundKopecks: 100_000n,
					originalAmountKopecks: 100_000n,
					currencyCode: "UZS",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "usn_income",
					refundItems: [],
					reason: "Full final",
				})
			).status,
			"succeeded",
		);
		mockBody = { result: { receipt: { _id: "rcpt-1", state: 4 } } };
		assert.equal(
			(
				await payme.refundPayment({
					organizationId: ORG_A,
					providerPaymentId: "rcpt-1",
					idempotencyKeyUuidV7: generateUuidV7(),
					refundKopecks: 100_000n,
					originalAmountKopecks: 100_000n,
					currencyCode: "UZS",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "usn_income",
					refundItems: [],
					reason: "Unexpected state",
				})
			).status,
			"rejected",
		);

		const sber = new SberbankEcomAdapter({
			token: "synthetic-sber-tok",
			organizationId: ORG_A,
			isTestMode: true,
		});
		const idem1 = generateUuidV7();
		const idem2 = generateUuidV7();
		await sber.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "sber-ord-1",
			idempotencyKeyUuidV7: idem1,
			refundKopecks: 50_000n,
			originalAmountKopecks: 100_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Retry 1",
		});
		const params1 = new URLSearchParams(capturedSberBody);
		const ext1 = params1.get("externalRefundId") ?? "";
		const jp1 = JSON.parse(params1.get("jsonParams") ?? "{}") as { externalRefundId?: string };
		assert.ok(ext1.length > 0 && ext1.length <= 32);
		assert.equal(jp1.externalRefundId, ext1);

		await sber.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "sber-ord-1",
			idempotencyKeyUuidV7: idem1,
			refundKopecks: 50_000n,
			originalAmountKopecks: 100_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Retry 1 repeat",
		});
		assert.equal(new URLSearchParams(capturedSberBody).get("externalRefundId"), ext1);

		await sber.refundPayment({
			organizationId: ORG_A,
			providerPaymentId: "sber-ord-1",
			idempotencyKeyUuidV7: idem2,
			refundKopecks: 50_000n,
			originalAmountKopecks: 100_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Refund 2",
		});
		const ext2 = new URLSearchParams(capturedSberBody).get("externalRefundId") ?? "";
		assert.ok(ext2.length > 0 && ext2.length <= 32);
		assert.notEqual(ext2, ext1);
	});

	it("5. [Critical 1.3] isolates healthProbe circuitKey per organizationId across ALL 9 adapters and isolates resource-governor leases", async () => {
		outboundCircuitBreakerRegistry.reset();
		let failOrgA = true;
		globalThis.fetch = (async () => {
			if (failOrgA) {
				return new Response(JSON.stringify({ errorCode: "500", message: "boom" }), {
					status: 500,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ ok: true, errorCode: "0", Status: "NEW", balance: [] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const adapters = [
			new TbankEacqAdapter({ terminalKey: "k", password: "p" }),
			new TochkaBankAdapter({ bearerToken: "t", customerCode: "c" }),
			new AlfaBankAdapter({ token: "t", webhookSecret: "w" }),
			new PaymeUzAdapter({ merchantId: "m", secretKey: "s" }),
			new SberbankEcomAdapter({ token: "t", isTestMode: true }),
			new ClickUzAdapter({ serviceId: "1", merchantId: "2", merchantUserId: "3", secretKey: "s" }),
			new KaspiPayAdapter({ apiKey: "k", merchantId: "m", webhookSecret: "w" }),
			new StripeAdapter({ secretKey: "sk_test", webhookSigningSecret: "whsec" }),
			new YookassaV3Adapter({ shopId: "s", secretKey: "k" }),
		];

		for (const adapter of adapters) {
			failOrgA = true;
			for (let i = 0; i < 6; i += 1) {
				const r = await adapter.healthProbe(ORG_A);
				assert.equal(r.ok, false);
			}
			failOrgA = false;
			const probeB = await adapter.healthProbe(ORG_B);
			assert.equal(probeB.ok, true, `${adapter.providerCode}: ORG_A circuit trip MUST NOT block ORG_B`);
		}

		// resource-governor tenant isolation
		const acqRes = await app.inject({
			method: "POST",
			url: "/api/system/resource-governor/acquire",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				workload: "ai_vision",
				holderId: "holder-a",
				requestedRamMb: 128,
				ttlMs: 30_000,
			},
		});
		assert.equal(acqRes.statusCode, 200, acqRes.body);
		assert.equal(acqRes.json().ok, true);
		const leaseIdA = acqRes.json().decision.lease.leaseId as string;

		const snapB = await app.inject({
			method: "GET",
			url: "/api/system/resource-governor",
			headers: { "x-dente-staff-token": tokenB },
		});
		assert.equal(snapB.statusCode, 200, snapB.body);
		assert.equal(
			(snapB.json().snapshot.activeLeases as Array<{ leaseId: string }>).some((l) => l.leaseId === leaseIdA),
			false,
			"ORG_B must NOT see ORG_A lease",
		);

		const relB = await app.inject({
			method: "POST",
			url: "/api/system/resource-governor/release",
			headers: { "x-dente-staff-token": tokenB, "idempotency-key": generateUuidV7() },
			payload: { leaseId: leaseIdA },
		});
		assert.equal(relB.statusCode, 200, relB.body);
		assert.equal(relB.json().released, false, "ORG_B must NOT release ORG_A lease");

		const relA = await app.inject({
			method: "POST",
			url: "/api/system/resource-governor/release",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: { leaseId: leaseIdA },
		});
		assert.equal(relA.statusCode, 200, relA.body);
		assert.equal(relA.json().released, true);
	});

	it("6. [Critical 2.7] sberWebhook blocks org email leak, validates invoiceId, enforces pending saga guard, handles partial + cumulative remaining refunds, signature length, amount mismatch, and replay", async () => {
		// A. Zero clinic email leak into FFD tag 1008
		const meta = await withFixtureTenant(ORG_A, (tx) =>
			resolveSberFiscalMetaInTx(tx, ORG_A, { patientId: PAT_A }),
		);
		assert.equal(meta.customerContact, "", "org.email must NOT leak into customerContact (tag 1008)");

		// B. invoiceId validation on initiate / transaction(sale)
		const wrongPatientInv = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/initiate",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: { patientId: PAT_A, invoiceId: INV_FOREIGN_PAT, amountKopecks: 100_000 },
		});
		assert.equal(wrongPatientInv.statusCode, 409, wrongPatientInv.body);
		assert.equal(wrongPatientInv.json().error, "InvoicePatientMismatch");

		const paidInvSale = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "sale",
				orderId: `B577-PAID-${NS.slice(-6)}`,
				patientId: PAT_A,
				invoiceId: INV_PAID,
				amountKopecks: 100_000,
				originalRrn: "123456789012",
				originalAuthCode: "123456",
			},
		});
		assert.equal(paidInvSale.statusCode, 409, paidInvSale.body);
		assert.equal(paidInvSale.json().error, "InvoiceNotPayable");

		const missingInvSale = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/initiate",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: { patientId: PAT_A, invoiceId: generateUuidV7(), amountKopecks: 100_000 },
		});
		assert.equal(missingInvSale.statusCode, 404, missingInvSale.body);
		assert.equal(missingInvSale.json().error, "InvoiceNotFound");

		// C. Sale -> partial POS refund (100_000 of 300_000) -> over-refund blocked (409) -> webhook REFUNDED refunds remaining 200_000 only!
		const orderPartial = `B577-PART-${NS.slice(-6)}`;
		const saleRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "sale",
				orderId: orderPartial,
				patientId: PAT_A,
				invoiceId: INV_PARTIAL_POS,
				amountKopecks: 300_000,
				originalRrn: "112233445566",
				originalAuthCode: "AB12CD",
			},
		});
		assert.equal(saleRes.statusCode, 200, saleRes.body);

		// Oversized/different-length checksum -> 401 (never RangeError 500)
		const badSigRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { orderId: orderPartial, status: "REFUNDED", checksum: "abc" },
		});
		assert.equal(badSigRes.statusCode, 401, badSigRes.body);

		// Amount mismatch -> 400
		const mismatchParams = { orderId: orderPartial, status: "SETTLED", amount: "999999" };
		const mismatchRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...mismatchParams, checksum: signSberParams(mismatchParams, SBER_POS_SECRET) },
		});
		assert.equal(mismatchRes.statusCode, 400, mismatchRes.body);
		assert.equal(mismatchRes.json().error, "AmountMismatch");

		// Partial refund 100_000
		const partRefRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "refund",
				orderId: orderPartial,
				patientId: PAT_A,
				amountKopecks: 100_000,
				originalRrn: "112233445567",
				originalAuthCode: "AB12CE",
			},
		});
		assert.equal(partRefRes.statusCode, 200, partRefRes.body);

		// Second refund 250_000 > remaining 200_000 -> 409 RefundAmountExceedsRemaining
		const overRefRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "refund",
				orderId: orderPartial,
				patientId: PAT_A,
				amountKopecks: 250_000,
				originalRrn: "112233445568",
				originalAuthCode: "AB12CF",
			},
		});
		assert.equal(overRefRes.statusCode, 409, overRefRes.body);
		assert.equal(overRefRes.json().error, "RefundAmountExceedsRemaining");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [orig] = await tx
				.select({ status: payments.status })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, `sberpos:${orderPartial}`)));
			assert.equal(orig?.status, "paid", "Original payment must remain paid after partial refund");
		});

		// Webhook REFUNDED refunds remaining 200_000 only (NOT full 300_000)
		const whRefParams = { orderId: orderPartial, status: "REFUNDED" };
		const whRefRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...whRefParams, checksum: signSberParams(whRefParams, SBER_POS_SECRET) },
		});
		assert.equal(whRefRes.statusCode, 200, whRefRes.body);

		// Replay is idempotent
		const whReplayRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...whRefParams, checksum: signSberParams(whRefParams, SBER_POS_SECRET) },
		});
		assert.equal(whReplayRes.statusCode, 200, whReplayRes.body);
		assert.equal(whReplayRes.json().reason, "already_refunded");

		await withFixtureTenant(ORG_A, async (tx) => {
			const refRows = await tx
				.select({ amountKopecks: payments.amountKopecks, clientMutationId: payments.clientMutationId })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_A),
						sql`${payments.clientMutationId} LIKE ${`sberpos:${orderPartial}:refund%`}`,
					),
				);
			const totalNeg = refRows.reduce((acc, r) => acc + (r.amountKopecks ?? 0n), 0n);
			assert.equal(totalNeg, -300_000n, "Cumulative refunds must equal exact original 300_000 (not -400_000)");
		});

		// D. PENDING_REFUND_SAGA_STATES blocks void, transaction(refund), and webhook(REFUNDED) with 409 RefundInProgress
		const orderSaga = `B577-SAGA-${NS.slice(-6)}`;
		const sagaSale = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "sale",
				orderId: orderSaga,
				patientId: PAT_A,
				invoiceId: INV_SAGA_BLOCK,
				amountKopecks: 180_000,
				originalRrn: "223344556677",
				originalAuthCode: "CD34EF",
			},
		});
		assert.equal(sagaSale.statusCode, 200, sagaSale.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_SAGA_BLOCK,
				clientMutationId: `sberpos:${orderSaga}:refund:pending-1`,
				operationKind: "refund",
				paymentChannel: "sberbank_refund",
				amountKopecks: 180_000n,
				state: "TERMINAL_PENDING",
				providerOrderId: orderSaga,
				expiresAt: new Date(Date.now() + 600_000),
			});
		});

		const voidBlocked = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: { orderId: orderSaga },
		});
		assert.equal(voidBlocked.statusCode, 409, voidBlocked.body);
		assert.equal(voidBlocked.json().error, "RefundInProgress");

		const txRefBlocked = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "refund",
				orderId: orderSaga,
				patientId: PAT_A,
				amountKopecks: 180_000,
				originalRrn: "223344556678",
				originalAuthCode: "CD34EG",
			},
		});
		assert.equal(txRefBlocked.statusCode, 409, txRefBlocked.body);
		assert.equal(txRefBlocked.json().error, "RefundInProgress");

		const whSagaParams = { orderId: orderSaga, status: "REFUNDED" };
		const whSagaBlocked = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...whSagaParams, checksum: signSberParams(whSagaParams, SBER_POS_SECRET) },
		});
		assert.equal(whSagaBlocked.statusCode, 409, whSagaBlocked.body);
		assert.equal(whSagaBlocked.json().error, "RefundInProgress");

		// E. Closed accounting period blocks void, transaction(refund), and webhook(REFUNDED) with 409 AccountingPeriodClosed
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.delete(paymentExecutionSagas)
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, ORG_A),
						eq(paymentExecutionSagas.providerOrderId, orderSaga),
					),
				);
			await closeAccountingPeriodInDb(tx, {
				organizationId: ORG_A,
				periodMonth: makeClosedPeriodDateIso(),
				actorUserId: OWNER_A,
			});
		});

		const voidClosed = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: { "x-dente-staff-token": tokenA, "idempotency-key": generateUuidV7() },
			payload: { orderId: orderSaga },
		});
		assert.equal(voidClosed.statusCode, 409, voidClosed.body);
		assert.equal(voidClosed.json().error, "AccountingPeriodClosed");

		const whClosed = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...whSagaParams, checksum: signSberParams(whSagaParams, SBER_POS_SECRET) },
		});
		assert.equal(whClosed.statusCode, 409, whClosed.body);
		assert.equal(whClosed.json().error, "AccountingPeriodClosed");

		// F. Verify RLS isolation under NOSUPERUSER NOBYPASSRLS
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["payments", "sberbank_transactions", "cash_operations", "fiscal_receipt_queue"],
			},
			async (tx) => {
				const orgAPayments = await tx
					.select({ id: payments.id })
					.from(payments)
					.where(eq(payments.organizationId, ORG_A));
				assert.equal(orgAPayments.length, 0);
				const orgAReceipts = await tx
					.select({ id: fiscalReceiptQueue.id })
					.from(fiscalReceiptQueue)
					.where(eq(fiscalReceiptQueue.organizationId, ORG_A));
				assert.equal(orgAReceipts.length, 0);
				const orgACashOps = await tx
					.select({ id: cashOperations.id })
					.from(cashOperations)
					.where(eq(cashOperations.organizationId, ORG_A));
				assert.equal(orgACashOps.length, 0);
			},
		);
		void refundAcquiringPaymentService;
	});
});
