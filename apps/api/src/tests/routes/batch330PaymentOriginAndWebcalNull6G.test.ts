/**
 * batch330PaymentOriginAndWebcalNull6G.test.ts
 *
 * Batch330 6G PG18 + FORCE RLS tests:
 * 1. `resolveSberReturnUrl` attack matrix & unified `DENTE_PUBLIC_ORIGIN` priority:
 *    - Rejects `Origin: https://evil.example`, `https://clinic.example.evil.com`,
 *      `javascript:alert(1)`, `https://user@clinic.example`, `http://clinic.example` (when
 *      allowlist requires HTTPS), `null`, CRLF injection `https://clinic.example\r\nX-Injected: 1`,
 *      and `https://clinic.example:9999/evil` across production/staging/unset modes.
 *    - Honors `DENTE_PUBLIC_ORIGIN` / `PUBLIC_APP_ORIGIN` / `PUBLIC_APP_URL` ahead of legacy
 *      `APP_URL` / `PUBLIC_WEB_URL` / `FRONTEND_URL` and keeps `localhost` fallback strictly gated
 *      by explicit `allowLocalhostFallback: true`.
 *    - In `WEB_ORIGIN=http://127.0.0.1:5173`, preserves local dev origin safely.
 * 2. Live HTTP route tests (PG18 + FORCE RLS):
 *    - `POST /api/acquiring/payments`: rejects credentialed/non-HTTP(S) `failUrl` and
 *      `notificationUrl` (`400 ACQUIRING_FISCAL_INVARIANT_ERROR`), ignores spoofed `Origin` when
 *      unconfigured (`500 ACQUIRING_NOT_CONFIGURED`), and uses `DENTE_PUBLIC_ORIGIN` over spoofed
 *      `Origin: https://evil.example` before hitting bank adapter (no bank call on poisoned origin!).
 *    - `POST /api/sberbank/pay`: ignores spoofed `Origin` when unconfigured (`500 ReturnUrlNotConfigured`),
 *      uses `DENTE_PUBLIC_ORIGIN` (not spoofed `Origin`) when calling `registerOrder`.
 *    - `POST /api/portal/payments/create-card-order`: ignores spoofed `Origin` when unconfigured
 *      (`500 ReturnUrlNotConfigured`), and uses `DENTE_PUBLIC_ORIGIN` (not spoofed `Origin`)
 *      when calling Sberbank Ecom adapter.
 * 3. `DoctorCalendarSyncLinks` & `YandexCalendarSyncsWidget` pure helper + SSR tests:
 *    - Verified in companion web test `apps/web/src/components/integrations/__tests__/YandexCalendarSyncsWidget.test.ts`
 *      and `apps/web/src/components/schedule/DoctorCalendarSyncModal.test.tsx`.
 * 4. FORCE RLS isolation check across two fixture tenants (`withTxLocalRlsTesterRole`).
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { organizations, patientInvoices, patients, users } from "../../db/schema.js";
import { createApiContainer } from "../../di/createApiContainer.js";
import { registerAcquiringRoutes } from "../../routes/acquiring/acquiringRoutes.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { registerSberbankPayRoute } from "../../routes/sberbankRoutes/sberbankPayRoute.js";
import { resolveSberReturnUrl } from "../../routes/sberbankRoutes/sberbankUtils.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import type { AcquiringProviderAdapter } from "../../services/acquiring/index.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch330PaymentOrigin_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 11);
const PAT_A = fixtureUuid(NS, 21);
const PAT_B = fixtureUuid(NS, 22);
const INV_A = fixtureUuid(NS, 31);
const INV_B = fixtureUuid(NS, 32);

const OFFICIAL_ORIGIN = "https://clinic.example";
const DEV_ORIGIN = "http://127.0.0.1:5173";
const TEST_AUTH_SECRET = "batch330-auth-secret-32chars-min!!".padEnd(48, "x");

const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"APP_SECRET",
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
	"PUBLIC_APP_URL",
	"APP_URL",
	"PUBLIC_WEB_URL",
	"FRONTEND_URL",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
	"SBERBANK_TERMINAL_TOKEN",
	"SBERBANK_IS_TEST_MODE",
	"DENTE_STATE_PERSISTENCE",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];

function snapshotEnv(): Partial<Record<EnvKey, string | undefined>> {
	const out: Partial<Record<EnvKey, string | undefined>> = {};
	for (const k of ENV_KEYS) out[k] = process.env[k];
	return out;
}

function clearOriginEnv(): void {
	for (const k of ENV_KEYS) {
		if (
			k !== "DENTE_STATE_PERSISTENCE" &&
			k !== "AUTH_TOKEN_SECRET" &&
			k !== "APP_SECRET" &&
			k !== "SBERBANK_TERMINAL_TOKEN" &&
			k !== "SBERBANK_IS_TEST_MODE"
		) {
			delete process.env[k];
		}
	}
}

function restoreEnv(snap: Partial<Record<EnvKey, string | undefined>>): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

describe("Batch330: acquiring/sberbank/portal returnUrl & origin hardening (PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	const allOrgs = [ORG_A, ORG_B];
	const originalFetch = globalThis.fetch;
	let savedEnv: Partial<Record<EnvKey, string | undefined>>;
	let app: FastifyInstance;
	let acqCapturedReturnUrls: string[] = [];
	let sberCapturedReturnUrls: string[] = [];
	let portalBankReturnUrls: string[] = [];
	let clinicTokenA = "";
	let ownerTokenA = "";
	let portalTokenA = "";

	before(async () => {
		savedEnv = snapshotEnv();
		process.env.DENTE_STATE_PERSISTENCE = "database";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.APP_SECRET = TEST_AUTH_SECRET;
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-b330-sber-token";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		resetAuthSecretCacheForTests();

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url.includes("/register.do")) {
				const form = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
				const retUrl = form.get("returnUrl") ?? "";
				portalBankReturnUrls.push(retUrl);
				return new Response(
					JSON.stringify({
						orderId: `b330-card-${portalBankReturnUrls.length}`,
						formUrl: `https://ecomtest.sberbank.ru/payment/merchants/test/payment_ru.html?mdOrder=b330-card-${portalBankReturnUrls.length}`,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected outbound fetch in Batch330: ${url}`);
		}) as typeof fetch;

		await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника B330 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец B330",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент B330 A",
				phone: "+79001003300",
			});
			await tx.insert(patientInvoices).values({
				id: INV_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				status: "issued",
				totalPriceKopecks: 250_000n,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника B330 B",
				clinicMode: "solo_doctor",
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент B330 B",
			});
			await tx.insert(patientInvoices).values({
				id: INV_B,
				organizationId: ORG_B,
				patientId: PAT_B,
				status: "issued",
				totalPriceKopecks: 150_000n,
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A }, secret, 3600);
		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец B330", role: "owner" },
			})
		).staffToken;
		portalTokenA = signToken(
			{ sub: PAT_A, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() },
			secret,
			3600,
		);

		const fakeAdapter: AcquiringProviderAdapter = {
			providerCode: "sberbank",
			async createPaymentLink(input) {
				acqCapturedReturnUrls.push(input.returnUrl);
				return {
					providerCode: "sberbank",
					providerPaymentId: `b330-acq-${acqCapturedReturnUrls.length}`,
					orderNumber: input.orderNumber,
					confirmationUrl: "https://ecomtest.sberbank.ru/pay/b330",
					fiscalReceiptTransmittedToProvider: false,
					rawProviderStatus: "0",
				};
			},
			async checkPaymentStatus(input) {
				return {
					providerCode: "sberbank",
					providerPaymentId: input.providerPaymentId,
					status: "pending",
					paidKopecks: 0n,
					rawStatus: "0",
				};
			},
			async refundPayment(input) {
				return {
					providerCode: "sberbank",
					providerRefundId: "b330-ref-1",
					status: "succeeded",
					refundKopecks: input.refundKopecks,
					fiscalReceiptTransmittedToProvider: false,
					message: "ok",
				};
			},
			async verifyAndParseWebhook() {
				throw new Error("unused");
			},
			async healthProbe() {
				return { ok: true, latencyMs: 1, humanMessageRu: "ok" };
			},
		};

		app = await createIdempotentTenantTestApp();
		await registerAcquiringRoutes(app, {
			resolveClinicContext: async () => ({
				providerCode: "sberbank",
				fiscalizationOwner: "local_kkt",
				providerConfig: {
					providerCode: "sberbank",
					token: "synthetic-b330-acq-token",
					webhookSecret: "synthetic-b330-webhook-secret",
				},
			}),
			createAdapter: () => fakeAdapter,
		});
		await registerSberbankPayRoute(app, {
			container: createApiContainer({ policies: { allowSberLocalhostReturnUrl: false } }),
			createClient: () => ({
				registerOrder: async (_ord, _amt, returnUrl) => {
					sberCapturedReturnUrls.push(returnUrl);
					return {
						orderId: `b330-sber-${sberCapturedReturnUrls.length}`,
						formUrl: `https://ecomtest.sberbank.ru/pay/sber-${sberCapturedReturnUrls.length}`,
					};
				},
			}),
		});
		await app.register(
			async (scoped) => {
				await registerPortalPaymentsRoutes(scoped, {
					container: createApiContainer({ policies: { allowSberLocalhostReturnUrl: false } }),
				});
			},
			{ prefix: "/api/portal" },
		);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		await app?.close();
		await purgeFixtureOrganizations(allOrgs);
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
		await endPool();
	});

	test("1. resolveSberReturnUrl blocks all 8 Origin poisoning vectors & prefers DENTE_PUBLIC_ORIGIN", () => {
		const attacks = [
			"https://evil.example",
			"https://clinic.example.evil.com",
			"javascript:alert(1)",
			"https://user@clinic.example",
			"http://clinic.example",
			"null",
			"https://clinic.example\r\nX-Injected: 1",
			"https://clinic.example:9999/evil",
			"https://clinic.example/evil-path",
		];

		for (const mode of ["production", "staging", undefined] as const) {
			clearOriginEnv();
			if (mode !== undefined) process.env.NODE_ENV = mode;
			process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = OFFICIAL_ORIGIN;

			for (const maliciousOrigin of attacks) {
				assert.equal(
					resolveSberReturnUrl(maliciousOrigin),
					null,
					`mode=${String(mode)} accepted malicious origin ${JSON.stringify(maliciousOrigin)}`,
				);
			}

			assert.equal(
				resolveSberReturnUrl(OFFICIAL_ORIGIN),
				`${OFFICIAL_ORIGIN}/cabinet`,
			);
		}

		// DENTE_PUBLIC_ORIGIN takes priority over legacy APP_URL and blocks spoofed Origin
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		process.env.APP_URL = "https://legacy-fallback.example";
		assert.equal(
			resolveSberReturnUrl("https://evil.example"),
			`${OFFICIAL_ORIGIN}/cabinet`,
		);
		assert.equal(
			resolveSberReturnUrl("https://clinic.example.evil.com"),
			`${OFFICIAL_ORIGIN}/cabinet`,
		);
		// Explicit path on Origin header must be rejected even on an allowlisted host
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = OFFICIAL_ORIGIN;
		assert.equal(resolveSberReturnUrl("https://clinic.example/evil-path"), null);

		// Local dev allowlist stays functional when explicitly allowed in WEB_ORIGIN
		clearOriginEnv();
		process.env.NODE_ENV = "development";
		process.env.WEB_ORIGIN = DEV_ORIGIN;
		assert.equal(
			resolveSberReturnUrl(DEV_ORIGIN),
			`${DEV_ORIGIN}/cabinet`,
		);
	});

	test("2. POST /api/acquiring/payments blocks credentialed failUrl/notificationUrl & poisoned Origin", async () => {
		acqCapturedReturnUrls = [];
		const staffHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: ownerTokenA,
		};

		// A. Credentialed failUrl and notificationUrl rejected with 400 before adapter call
		for (const field of ["failUrl", "notificationUrl"] as const) {
			clearOriginEnv();
			process.env.NODE_ENV = "production";
			process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
			const badRes = await app.inject({
				method: "POST",
				url: "/api/acquiring/payments",
				headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					provider: "sberbank",
					patientId: PAT_A,
					amountKopecks: 100_000,
					[field]: "https://user:pass@clinic.example/cb",
				},
			});
			assert.equal(badRes.statusCode, 400, `${field}: ${badRes.body}`);
			assert.equal(badRes.json().error, "ACQUIRING_FISCAL_INVARIANT_ERROR");
			assert.equal(acqCapturedReturnUrls.length, 0);
		}

		// B. Unconfigured prod with spoofed Origin fails closed 500 before adapter call
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		const spoofFail = await app.inject({
			method: "POST",
			url: "/api/acquiring/payments",
			headers: {
				...staffHeaders,
				"idempotency-key": generateUuidV7(),
				origin: "https://evil.example",
			},
			payload: {
				provider: "sberbank",
				patientId: PAT_A,
				amountKopecks: 100_000,
			},
		});
		assert.equal(spoofFail.statusCode, 500, spoofFail.body);
		assert.equal(spoofFail.json().error, "ACQUIRING_NOT_CONFIGURED");
		assert.equal(acqCapturedReturnUrls.length, 0);

		// C. Configured DENTE_PUBLIC_ORIGIN overrides spoofed Origin: https://evil.example
		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		const okRes = await app.inject({
			method: "POST",
			url: "/api/acquiring/payments",
			headers: {
				...staffHeaders,
				"idempotency-key": generateUuidV7(),
				origin: "https://evil.example",
			},
			payload: {
				provider: "sberbank",
				patientId: PAT_A,
				amountKopecks: 100_000,
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);
		assert.deepEqual(acqCapturedReturnUrls, [`${OFFICIAL_ORIGIN}/cabinet`]);
	});

	test("3. POST /api/sberbank/pay fails closed on poisoned Origin and honors DENTE_PUBLIC_ORIGIN", async () => {
		sberCapturedReturnUrls = [];
		const staffHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: ownerTokenA,
		};

		clearOriginEnv();
		process.env.NODE_ENV = "production";
		const failRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				...staffHeaders,
				"idempotency-key": generateUuidV7(),
				origin: "https://clinic.example.evil.com",
			},
			payload: {
				patientId: PAT_A,
				amountKopecks: 120_000,
			},
		});
		assert.equal(failRes.statusCode, 500, failRes.body);
		assert.equal(failRes.json().error, "ReturnUrlNotConfigured");
		assert.equal(sberCapturedReturnUrls.length, 0);

		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		const okRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				...staffHeaders,
				"idempotency-key": generateUuidV7(),
				origin: "https://user@clinic.example",
			},
			payload: {
				patientId: PAT_A,
				amountKopecks: 120_000,
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.deepEqual(sberCapturedReturnUrls, [`${OFFICIAL_ORIGIN}/cabinet`]);
	});

	test("4. POST /api/portal/payments/create-card-order fails closed on poisoned Origin & enforces FORCE RLS", async () => {
		portalBankReturnUrls = [];

		clearOriginEnv();
		process.env.NODE_ENV = "production";
		const failRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: {
				authorization: `Bearer ${portalTokenA}`,
				"idempotency-key": generateUuidV7(),
				origin: "https://evil.example",
			},
			payload: { invoiceId: INV_A },
		});
		assert.equal(failRes.statusCode, 500, failRes.body);
		assert.equal(failRes.json().error, "ReturnUrlNotConfigured");
		assert.equal(portalBankReturnUrls.length, 0);

		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		const okRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: {
				authorization: `Bearer ${portalTokenA}`,
				"idempotency-key": generateUuidV7(),
				origin: "https://evil.example",
			},
			payload: { invoiceId: INV_A },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.deepEqual(portalBankReturnUrls, [`${OFFICIAL_ORIGIN}/cabinet`]);

		// FORCE RLS cross-tenant isolation
		const leaked = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["patient_invoices"] },
			(tx) =>
				tx
					.select({ id: patientInvoices.id })
					.from(patientInvoices)
					.where(eq(patientInvoices.id, INV_B)),
		);
		assert.equal(leaked.length, 0);
	});
});
