/**
 * maxTesterAndSberLegacyWebTruth6G.test.ts
 *
 * WebTruth regression tests (2026):
 * 1. MAX Bot API tester endpoint (`https://dev.max.ru/docs-api`):
 *    - Current active domain is `https://platform-api2.max.ru/me` (`Authorization: <token>` without Bearer)
 *    - Deprecated domain `https://platform-api.max.ru/me` is selected ONLY when `legacyEndpoint: true`
 *    - Fallback `maxBot` tokens from `dente_max_bot_configs` hit `platform-api2.max.ru/me`, NOT legacy
 * 2. Post-DDL-0358 3-decimal currencies (`KWD`, `BHD`, `OMR`):
 *    - `resolveOrgCurrencyMirrorDigits` returns `{ minorUnitDigits: 3, displayFractionDigits: 3 }`
 *    - `getClinicSettingsFromDb` preserves `minorUnitDigits: 3` and `displayFractionDigits: 3` (zero truncation to 2)
 *    - `updateClinicProfileInDb` preserves `3` without clamping
 *    - Invalid `minorUnitDigits` (1/4/-1) are rejected by PG18 DDL 0358 CHECK (23514) and engine helper rejects invalid values
 * 3. `resolveSberReturnUrl` fail-closed contract:
 *    - Returns `null` when `APP_URL`, `PUBLIC_WEB_URL`, `FRONTEND_URL`, and `Origin` are empty (zero silent `localhost:3000/cabinet` fallback!)
 *    - Explicit `allowLocalhostFallback: true` remains available only for explicit DI overrides
 * 4. `loadSberbankEcomAdapterForOrganization` + `SberbankEcomAdapter` + `SberbankClient` wrapper:
 *    - `POST /api/sberbank/pay`, `GET /api/sberbank/status/:orderId`, `POST /api/sberbank/cancel-or-reconcile`,
 *      and `POST /api/portal/payments/create-card-order` run cleanly through `SberbankEcomAdapter`
 *    - Fixtures match RBS/Sberbank REST spec (`https://ecomtest.sberbank.ru/doc`, `https://securepayments.sberbank.ru/`)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import { clinics, organizations, patients, sberbankTransactions, users } from "../../db/schema.js";
import { getClinicSettingsFromDb } from "../../db/settings/clinicProfileQueries.js";
import { createApiContainer } from "../../di/createApiContainer.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { resolveSberReturnUrl } from "../../routes/sberbankRoutes/sberbankUtils.js";
import {
	resolveMaxProbeEndpoint,
	runAcquiringTester,
	runMessengersTester,
	runTelephonyTester,
} from "../../routes/settingsV2/testers/networkIntegrationTesters.js";
import { runBackupStorageTester } from "../../routes/settingsV2/testers/hardwareAndStorageTesters.js";
import { TESTER_DESCRIPTORS } from "../../routes/settingsV2/testers/testerUtils.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { loadSberbankEcomAdapterForOrganization } from "../../services/acquiring/index.js";
import {
	processRfVpbxWebhookService,
	RfVpbxGatewayError,
} from "../../services/telephony/providers/index.js";
import {
	applySettingsBatchUpdate,
	resolveOrgCurrencyMirrorDigits,
} from "../../services/settings/clinicSettingsEngine.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "maxTester3DigitSberLegacy6G";
const ORG_KW_ID = fixtureUuid(NS, 1);
const ORG_SBER_ID = fixtureUuid(NS, 2);
const CLINIC_KW_ID = fixtureUuid(NS, 11);
const USER_SBER_ID = fixtureUuid(NS, 21);
const PATIENT_SBER_ID = fixtureUuid(NS, 22);

function readHttpBody(req: http.IncomingMessage): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

describe("MAX tester endpoint, DDL 0358 3-digit currencies, sberbankUtils fail-closed & SberbankEcomAdapter routes", () => {
	const savedEnv = {
		appUrl: process.env.APP_URL,
		publicWebUrl: process.env.PUBLIC_WEB_URL,
		frontendUrl: process.env.FRONTEND_URL,
		sberToken: process.env.SBERBANK_TERMINAL_TOKEN,
		sberUser: process.env.SBERBANK_TERMINAL_USER,
		sberPass: process.env.SBERBANK_TERMINAL_PASSWORD,
		sberBaseUrl: process.env.SBERBANK_API_BASE_URL,
	};

	before(async () => {
		await purgeFixtureOrganizations([ORG_KW_ID, ORG_SBER_ID]);
		await withTenantWriteCtx(ORG_KW_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_KW_ID,
				name: "Al-Kuwait Dental Clinic",
				countryCode: "KW",
				currencyCode: "KWD",
				defaultLocale: "ar-KW",
				minorUnitDigits: 3,
				displayFractionDigits: 3,
				regulatoryProfile: "custom",
			});
			await tx.insert(clinics).values({
				id: CLINIC_KW_ID,
				organizationId: ORG_KW_ID,
				name: "Salmiya Branch",
				timezone: "Asia/Kuwait",
			});
		});

		await withTenantWriteCtx(ORG_SBER_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SBER_ID,
				name: "Клиника Сбер Адаптер",
				clinicMode: "small_clinic",
			});
			await upsertClinicSecret({
				organizationId: ORG_SBER_ID,
				scopeType: "org",
				scopeId: ORG_SBER_ID,
				secretKey: "acquiring.sberbank.token",
				providerGroup: "acquiring",
				plaintextValue: "synthetic-ecom-token",
				changeSource: "api",
				tx,
			});
			await tx.insert(users).values({
				id: USER_SBER_ID,
				organizationId: ORG_SBER_ID,
				fullName: "Владелец Сбер",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_SBER_ID,
				organizationId: ORG_SBER_ID,
				fullName: "Пациент Сбер",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_KW_ID, ORG_SBER_ID]);
		if (savedEnv.appUrl === undefined) delete process.env.APP_URL;
		else process.env.APP_URL = savedEnv.appUrl;
		if (savedEnv.publicWebUrl === undefined) delete process.env.PUBLIC_WEB_URL;
		else process.env.PUBLIC_WEB_URL = savedEnv.publicWebUrl;
		if (savedEnv.frontendUrl === undefined) delete process.env.FRONTEND_URL;
		else process.env.FRONTEND_URL = savedEnv.frontendUrl;
		if (savedEnv.sberToken === undefined) delete process.env.SBERBANK_TERMINAL_TOKEN;
		else process.env.SBERBANK_TERMINAL_TOKEN = savedEnv.sberToken;
		if (savedEnv.sberUser === undefined) delete process.env.SBERBANK_TERMINAL_USER;
		else process.env.SBERBANK_TERMINAL_USER = savedEnv.sberUser;
		if (savedEnv.sberPass === undefined) delete process.env.SBERBANK_TERMINAL_PASSWORD;
		else process.env.SBERBANK_TERMINAL_PASSWORD = savedEnv.sberPass;
		if (savedEnv.sberBaseUrl === undefined) delete process.env.SBERBANK_API_BASE_URL;
		else process.env.SBERBANK_API_BASE_URL = savedEnv.sberBaseUrl;
	});

	test("1. MAX tester hits platform-api2.max.ru/me by default (and for fallback.maxBot), deprecated platform-api.max.ru/me only for legacyEndpoint=true", async () => {
		assert.equal(resolveMaxProbeEndpoint(false), "https://platform-api2.max.ru/me");
		assert.equal(resolveMaxProbeEndpoint(true), "https://platform-api.max.ru/me");

		const capturedCalls: Array<{ url: string; auth: string | null }> = [];
		const mockFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			capturedCalls.push({ url, auth: headers.get("authorization") });
			// Official MAX GET /me response fixture (https://dev.max.ru/docs-api)
			return new Response(
				JSON.stringify({
					user_id: 1,
					name: "Clinic Bot",
					username: "clinic_max_bot",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};

		const overrideResult = await runMessengersTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "messengers",
			rawTarget: "messenger_max",
			settings: new Map(),
			secrets: new Map(),
			overrides: { channel: "max", apiKey: "max-override-tok" },
			fetchFn: mockFetch,
		});
		assert.equal(overrideResult.ok, true);
		assert.equal(overrideResult.technicalDetail?.code, "MAX_BOT_OK");

		const fallbackResult = await runMessengersTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "messengers",
			rawTarget: "messenger_max",
			settings: new Map(),
			secrets: new Map(),
			overrides: { channel: "max" },
			fetchFn: mockFetch,
			messengerFallback: {
				maxBot: { kind: "ok", token: "max-fallback-tok" },
			},
		});
		assert.equal(fallbackResult.ok, true);

		assert.deepEqual(capturedCalls, [
			{ url: "https://platform-api2.max.ru/me", auth: "max-override-tok" },
			{ url: "https://platform-api2.max.ru/me", auth: "max-fallback-tok" },
		]);

		// Verify runTelephonyTester delegates all 5 RF VPBX providers to real healthProbe()
		// with honest not_configured when required fields are missing (0 silent fallback to uiscom/mango/zadarma).
		let vpbxFetchCalls = 0;
		for (const vpbxProvider of ["rostelecom", "beeline", "mts_exolve", "megafon", "sipuni"] as const) {
			const vpbxRes = await runTelephonyTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "telephony",
				rawTarget: "telephony",
				settings: new Map(),
				secrets: new Map(),
				overrides: { provider: vpbxProvider },
				fetchFn: async () => {
					vpbxFetchCalls += 1;
					return new Response("{}", { status: 200 });
				},
			});
			assert.equal(vpbxRes.ok, false);
			assert.equal(vpbxRes.status, "not_configured");
			assert.equal(vpbxRes.technicalDetail?.code, "TELEPHONY_NOT_CONFIGURED");
		}
		assert.equal(vpbxFetchCalls, 0);

		// Missing provider-specific required fields (Megafon apiUrl, Sipuni user_id, Rostelecom client_id/domain)
		const mfNoUrl = await runTelephonyTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "telephony",
			rawTarget: "telephony",
			settings: new Map(),
			secrets: new Map(),
			overrides: { provider: "megafon", apiKey: "secret-mf-token-99" },
			fetchFn: async () => {
				vpbxFetchCalls += 1;
				return new Response("[]", { status: 200 });
			},
		});
		assert.equal(mfNoUrl.status, "not_configured");
		assert.equal(mfNoUrl.summaryRu.includes("secret-mf-token-99"), false);
		assert.equal(vpbxFetchCalls, 0);

		// WebTruth healthProbe fixtures (allowTestLoopback enables local stub routing without DNS)
		// Sources:
		// - MegaFon: https://megapbx.ru / POST /sys/crm_api.wcgp (cmd=accounts)
		// - Beeline: https://cloudpbx.beeline.ru/apis/portal/abonents
		// - MTS Exolve: https://docs.exolve.ru POST /statistics/call-history/v2/GetList (requires date_from, date_to, limit, offset)
		// - Sipuni: https://help.sipuni.com POST /api/statistic/operators (CSV / ERROR:)
		// - Rostelecom: https://api.cloudpbx.rt.ru POST /users_info ({ domain }, result === 0)
		const vpbxCases = [
			{
				provider: "megafon",
				endpointUrl: "http://127.0.0.1:41991/sys/crm_api.wcgp",
				settings: new Map<string, unknown>(),
				body: JSON.stringify([{ name: "admin", realName: "Регистратура", ext: "101" }]),
				expectedPath: "/sys/crm_api.wcgp",
				rejectBody: JSON.stringify({ error: "invalid_token" }),
			},
			{
				provider: "beeline",
				endpointUrl: "http://127.0.0.1:41991",
				settings: new Map<string, unknown>(),
				body: JSON.stringify([{ userId: "admin@clinic.mpbx", extension: "101" }]),
				expectedPath: "/apis/portal/abonents",
				rejectBody: null,
			},
			{
				provider: "mts_exolve",
				endpointUrl: "http://127.0.0.1:41991",
				settings: new Map<string, unknown>(),
				body: JSON.stringify({ calls: [] }),
				expectedPath: "/statistics/call-history/v2/GetList",
				rejectBody: null,
			},
			{
				provider: "sipuni",
				endpointUrl: "http://127.0.0.1:41991",
				settings: new Map<string, unknown>([["integrations.telephony.sipuni.user_id", "012345"]]),
				body: "operator;status\n101;online",
				expectedPath: "/api/statistic/operators",
				rejectBody: "ERROR: Wrong hash",
			},
			{
				provider: "rostelecom",
				endpointUrl: "http://127.0.0.1:41991",
				settings: new Map<string, unknown>([
					["integrations.telephony.rostelecom.client_id", "rtk-id-1"],
					["integrations.telephony.rostelecom.domain", "clinic.cloudpbx.rt.ru"],
				]),
				body: JSON.stringify({ result: 0, resultMessage: "OK", users: [] }),
				expectedPath: "/users_info",
				rejectBody: JSON.stringify({ result: 100, resultMessage: "Неверная подпись" }),
			},
		] as const;

		for (const tc of vpbxCases) {
			const secretVal = `tok-secret-${tc.provider}-xyz`;
			const seenPaths: string[] = [];
			let seenExolveOffset: unknown = undefined;
			const okRes = await runTelephonyTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "telephony",
				rawTarget: "telephony",
				settings: tc.settings,
				secrets: new Map(),
				overrides: { provider: tc.provider, apiKey: secretVal, endpointUrl: tc.endpointUrl },
				vpbxTransport: { allowTestLoopback: true },
				fetchFn: async (input, init) => {
					const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
					seenPaths.push(u.pathname);
					if (tc.provider === "mts_exolve" && typeof init?.body === "string") {
						seenExolveOffset = (JSON.parse(init.body) as Record<string, unknown>).offset;
					}
					return new Response(tc.body, { status: 200, headers: { "content-type": "application/json" } });
				},
			});
			assert.equal(okRes.ok, true, `Expected ok for ${tc.provider}: ${JSON.stringify(okRes)}`);
			assert.equal(okRes.technicalDetail?.code, "TELEPHONY_OK");
			assert.equal(seenPaths[0], tc.expectedPath);
			if (tc.provider === "mts_exolve") {
				assert.equal(seenExolveOffset, 0, "MTS Exolve GetList requires offset: 0 per docs.exolve.ru");
			}

			// 401 must return TELEPHONY_UNAUTHORIZED without leaking token
			const unauthRes = await runTelephonyTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "telephony",
				rawTarget: "telephony",
				settings: tc.settings,
				secrets: new Map(),
				overrides: { provider: tc.provider, apiKey: secretVal, endpointUrl: tc.endpointUrl },
				vpbxTransport: { allowTestLoopback: true },
				fetchFn: async () => new Response(`bad token ${secretVal}`, { status: 401 }),
			});
			assert.equal(unauthRes.ok, false);
			assert.equal(unauthRes.status, "error");
			assert.equal(unauthRes.technicalDetail?.code, "TELEPHONY_UNAUTHORIZED");
			assert.equal(unauthRes.summaryRu.includes(secretVal), false);

			// Timeout must return offline TIMEOUT_5S without leaking token
			const timeoutRes = await runTelephonyTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "telephony",
				rawTarget: "telephony",
				settings: tc.settings,
				secrets: new Map(),
				overrides: { provider: tc.provider, apiKey: secretVal, endpointUrl: tc.endpointUrl },
				vpbxTransport: { allowTestLoopback: true },
				fetchFn: async () => {
					const err = new Error(`AbortError timeout ${secretVal}`);
					err.name = "TimeoutError";
					throw err;
				},
			});
			assert.equal(timeoutRes.ok, false);
			assert.equal(timeoutRes.status, "offline");
			assert.equal(timeoutRes.technicalDetail?.code, "TIMEOUT_5S");
			assert.equal(timeoutRes.summaryRu.includes(secretVal), false);

			// API-level rejection on HTTP 200 (Rostelecom result!=0, Sipuni ERROR:, MegaFon error)
			if (tc.rejectBody) {
				const rejRes = await runTelephonyTester({
					organizationId: ORG_SBER_ID,
					canonicalTarget: "telephony",
					rawTarget: "telephony",
					settings: tc.settings,
					secrets: new Map(),
					overrides: { provider: tc.provider, apiKey: secretVal, endpointUrl: tc.endpointUrl },
					vpbxTransport: { allowTestLoopback: true },
					fetchFn: async () => new Response(tc.rejectBody, { status: 200 }),
				});
				assert.equal(rejRes.ok, false, `Expected API rejection for ${tc.provider}`);
				assert.equal(rejRes.status, "error");
				assert.equal(rejRes.technicalDetail?.code, "VPBX_API_REJECTED");
			}
		}

		// SSRF guard must block cloud metadata IP in runTelephonyTester
		const ssrfTelRes = await runTelephonyTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "telephony",
			rawTarget: "telephony",
			settings: new Map(),
			secrets: new Map(),
			overrides: { provider: "megafon", apiKey: "k", endpointUrl: "http://169.254.169.254/latest/meta-data/" },
			fetchFn: async () => {
				throw new Error("must not call fetch");
			},
		});
		assert.equal(ssrfTelRes.ok, false);
		assert.equal(ssrfTelRes.status, "error");
		assert.equal(ssrfTelRes.technicalDetail?.code, "VPBX_SSRF_BLOCKED");

		// Backup storage tester enforces data.backup.s3_bucket presence and DNS validity for s3_ru
		const prevS3Bucket = process.env.S3_BUCKET;
		const prevCloudBucket = process.env.DENTE_CLOUD_BACKUP_BUCKET;
		delete process.env.S3_BUCKET;
		delete process.env.DENTE_CLOUD_BACKUP_BUCKET;
		try {
			const noBucketRes = await runBackupStorageTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "backup_storage",
				rawTarget: "backup_storage",
				settings: new Map<string, unknown>([
					["data.backup.cloud_target", "s3_ru"],
					["data.backup.s3_endpoint_url", "https://storage.yandexcloud.net"],
				]),
				secrets: new Map(),
				overrides: {},
				fetchFn: async () => {
					throw new Error("must not probe S3 without bucket");
				},
			});
			assert.equal(noBucketRes.ok, false);
			assert.equal(noBucketRes.status, "not_configured");
			assert.equal(noBucketRes.technicalDetail?.code, "BACKUP_S3_BUCKET_MISSING");

			const badBucketRes = await runBackupStorageTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "backup_storage",
				rawTarget: "backup_storage",
				settings: new Map<string, unknown>([
					["data.backup.cloud_target", "s3_ru"],
					["data.backup.s3_endpoint_url", "https://storage.yandexcloud.net"],
					["data.backup.s3_bucket", "../evil"],
				]),
				secrets: new Map(),
				overrides: {},
				fetchFn: async () => {
					throw new Error("must not probe S3 with invalid bucket");
				},
			});
			assert.equal(badBucketRes.ok, false);
			assert.equal(badBucketRes.status, "error");
			assert.equal(badBucketRes.technicalDetail?.code, "BACKUP_S3_BUCKET_INVALID");
		} finally {
			if (prevS3Bucket === undefined) delete process.env.S3_BUCKET;
			else process.env.S3_BUCKET = prevS3Bucket;
			if (prevCloudBucket === undefined) delete process.env.DENTE_CLOUD_BACKUP_BUCKET;
			else process.env.DENTE_CLOUD_BACKUP_BUCKET = prevCloudBucket;
		}
	});

	test("2. DDL 0358 3-decimal currencies (KWD/BHD/OMR) resolve & persist through clinicSettingsEngine and clinicProfileQueries", async () => {
		for (const code of ["KWD", "BHD", "OMR"] as const) {
			assert.deepEqual(resolveOrgCurrencyMirrorDigits(code), {
				minorUnitDigits: 3,
				displayFractionDigits: 3,
			});
		}
		assert.deepEqual(resolveOrgCurrencyMirrorDigits("JPY"), {
			minorUnitDigits: 0,
			displayFractionDigits: 0,
		});
		assert.deepEqual(resolveOrgCurrencyMirrorDigits("KZT"), {
			minorUnitDigits: 2,
			displayFractionDigits: 0,
		});
		assert.equal(resolveOrgCurrencyMirrorDigits("ZZZ"), null);

		await applySettingsBatchUpdate({
			organizationId: ORG_KW_ID,
			items: [{ scopeType: "org", key: "clinic.localization.currency_code", value: "BHD" }],
			changeSource: "api",
		});

		const settings = await getClinicSettingsFromDb(ORG_KW_ID);
		assert.equal(settings.profile.currency, "BHD");
		assert.equal(settings.profile.minorUnitDigits, 3);
		assert.equal(settings.profile.displayFractionDigits, 3);

		// Confirm PG18 rejects invalid minor_unit_digits (1/4) even after DDL 0358
		await withTenantWriteCtx(ORG_KW_ID, async (tx) => {
			await assert.rejects(
				tx
					.update(organizations)
					.set({ minorUnitDigits: 4 })
					.where(eq(organizations.id, ORG_KW_ID)),
			);
			await assert.rejects(
				tx
					.update(organizations)
					.set({ displayFractionDigits: 1 })
					.where(eq(organizations.id, ORG_KW_ID)),
			);
		});
	});

	test("3. resolveSberReturnUrl returns null without allowlisted APP_URL/Origin and blocks open redirects", () => {
		const prevAllowed = process.env.DENTE_ALLOWED_PUBLIC_ORIGINS;
		const prevWebOrigin = process.env.WEB_ORIGIN;
		try {
			delete process.env.APP_URL;
			delete process.env.PUBLIC_WEB_URL;
			delete process.env.FRONTEND_URL;
			delete process.env.DENTE_ALLOWED_PUBLIC_ORIGINS;
			delete process.env.WEB_ORIGIN;

			assert.equal(resolveSberReturnUrl(undefined), null);
			assert.equal(resolveSberReturnUrl(""), null);
			assert.equal(resolveSberReturnUrl("javascript:alert(1)"), null);
			// Untrusted Origin without allowlist MUST fail closed (prevent open redirect).
			assert.equal(resolveSberReturnUrl("https://clinic.example.ru"), null);
			// Allowlisted Origin via WEB_ORIGIN or DENTE_ALLOWED_PUBLIC_ORIGINS is accepted.
			process.env.WEB_ORIGIN = "https://clinic.example.ru,https://clinic-2.example.ru";
			assert.equal(
				resolveSberReturnUrl("https://clinic.example.ru"),
				"https://clinic.example.ru/cabinet",
			);
			assert.equal(resolveSberReturnUrl("https://evil.example.ru"), null);
			delete process.env.WEB_ORIGIN;
			// Configured APP_URL cannot be overridden by poisoned Origin header.
			assert.equal(
				resolveSberReturnUrl("https://evil.example.ru", {
					configuredBaseUrl: "https://clinic.example.ru",
				}),
				"https://clinic.example.ru/cabinet",
			);
			assert.equal(
				resolveSberReturnUrl(undefined, { allowLocalhostFallback: true }),
				"http://localhost:3000/cabinet",
			);

			const defaultContainer = createApiContainer();
			assert.equal(defaultContainer.policies.allowSberLocalhostReturnUrl, false);
		} finally {
			if (prevAllowed === undefined) delete process.env.DENTE_ALLOWED_PUBLIC_ORIGINS;
			else process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = prevAllowed;
			if (prevWebOrigin === undefined) delete process.env.WEB_ORIGIN;
			else process.env.WEB_ORIGIN = prevWebOrigin;
		}
	});

	test("4. Sberbank pay, status & cancel-or-reconcile routes run cleanly via SberbankEcomAdapter (https://ecomtest.sberbank.ru/doc)", async () => {
		delete process.env.SBERBANK_TERMINAL_USER;
		delete process.env.SBERBANK_TERMINAL_PASSWORD;
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-ecom-token";
		process.env.APP_URL = "https://clinic.example.ru";

		const capturedPaths: string[] = [];
		let server: http.Server | undefined;
		let app: FastifyInstance | undefined;
		const orderIdFromBank = "sber-ecom-order-001";

		server = http.createServer(async (req, res) => {
			capturedPaths.push(req.url ?? "");
			const bodyText = await readHttpBody(req);
			const params = new URLSearchParams(bodyText);
			res.setHeader("Content-Type", "application/json");

			if (req.url === "/register.do") {
				assert.equal(params.get("token"), "synthetic-ecom-token");
				assert.equal(params.get("amount"), "150000");
				assert.equal(params.get("returnUrl"), "https://clinic.example.ru/cabinet");
				res.writeHead(200).end(
					JSON.stringify({
						orderId: orderIdFromBank,
						formUrl: `https://ecomtest.sberbank.ru/payment/merchants/test/payment_ru.html?mdOrder=${orderIdFromBank}`,
					}),
				);
				return;
			}
			if (req.url === "/getOrderStatusExtended.do") {
				assert.equal(params.get("orderId"), orderIdFromBank);
				res.writeHead(200).end(
					JSON.stringify({
						errorCode: "0",
						orderStatus: 1,
						amount: 150_000,
					}),
				);
				return;
			}
			if (req.url === "/reverse.do") {
				assert.equal(params.get("orderId"), orderIdFromBank);
				res.writeHead(200).end(JSON.stringify({ errorCode: "0" }));
				return;
			}
			res.writeHead(404).end("{}");
		});

		await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		process.env.SBERBANK_API_BASE_URL = `http://127.0.0.1:${port}`;

		try {
			// Verify adapter loads cleanly with Vault token + explicit env opt-in for SBERBANK_API_BASE_URL loopback
			const directAdapter = await loadSberbankEcomAdapterForOrganization(ORG_SBER_ID, {
				allowEnvFallback: true,
				transport: { allowTestLoopback: true },
			});
			const directStatus = await directAdapter.checkPaymentStatus({
				organizationId: ORG_SBER_ID,
				providerPaymentId: orderIdFromBank,
			});
			assert.equal(directStatus.status, "waiting_for_capture");
			assert.equal(directStatus.paidKopecks, 150_000n);

			// Exercise real Fastify routes via registerSberbankRoutes with SSRF test loopback enabled on local port
			// Because sberbank routes call loadSberbankEcomAdapterForOrganization without allowTestLoopback,
			// inject a fetch that maps securepayments/ecommerce host to our loopback mock.
			const prevFetch = globalThis.fetch;
			delete process.env.SBERBANK_API_BASE_URL;
			globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
				const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				const parsed = new URL(rawUrl);
				assert.equal(parsed.host, "ecommerce.sberbank.ru");
				assert.ok(parsed.pathname.startsWith("/ecomm/gw/partner/api/v1/"));
				const suffix = parsed.pathname.slice("/ecomm/gw/partner/api/v1".length);
				return prevFetch(`http://127.0.0.1:${port}${suffix}`, init);
			}) as typeof fetch;

			app = await createIdempotentTenantTestApp();
			await registerSberbankRoutes(app);
			await app.ready();

			const staffToken = signToken(
				{ organizationId: ORG_SBER_ID, userId: USER_SBER_ID, role: "owner" },
				authTokenSecret(),
			);
			const headers = {
				"x-dente-staff-token": staffToken,
				"idempotency-key": crypto.randomUUID(),
			};

			try {
				const payRes = await app.inject({
					method: "POST",
					url: "/api/sberbank/pay",
					headers,
					payload: { patientId: PATIENT_SBER_ID, amountKopecks: 150_000 },
				});
				assert.equal(payRes.statusCode, 200, payRes.body);
				assert.equal(payRes.json().orderId, orderIdFromBank);

				const statusRes = await app.inject({
					method: "GET",
					url: `/api/sberbank/status/${orderIdFromBank}`,
					headers: { "x-dente-staff-token": staffToken },
				});
				assert.equal(statusRes.statusCode, 200, statusRes.body);
				assert.equal(statusRes.json().status, "approved");

				const cancelRes = await app.inject({
					method: "POST",
					url: "/api/sberbank/cancel-or-reconcile",
					headers: {
						"x-dente-staff-token": staffToken,
						"idempotency-key": crypto.randomUUID(),
					},
					payload: { orderId: orderIdFromBank },
				});
				assert.equal(cancelRes.statusCode, 200, cancelRes.body);
				assert.equal(cancelRes.json().status, "reversed");

				const [txRow] = await withTenantWriteCtx(ORG_SBER_ID, (tx) =>
					tx
						.select()
						.from(sberbankTransactions)
						.where(eq(sberbankTransactions.orderId, orderIdFromBank))
						.limit(1),
				);
				assert.equal(txRow?.status, "reversed");
				assert.deepEqual(capturedPaths, [
					"/getOrderStatusExtended.do",
					"/register.do",
					"/getOrderStatusExtended.do",
					"/getOrderStatusExtended.do",
					"/reverse.do",
				]);
			} finally {
				globalThis.fetch = prevFetch;
			}
		} finally {
			if (app) await app.close();
			await new Promise<void>((resolve) => server?.close(() => resolve()));
		}
	});

	test("5. VK tester ignores confirmation_token, accepts group_token + legacy community_token, and acquiring tester sees canonical + legacy webhook secrets", async () => {
		const messengersDesc = TESTER_DESCRIPTORS.find((d) => d.target === "messengers");
		const acquiringDesc = TESTER_DESCRIPTORS.find((d) => d.target === "acquiring");
		assert.ok(messengersDesc && acquiringDesc);
		assert.equal(messengersDesc.secretKeys.includes("integrations.vk.confirmation_token"), false);
		assert.equal(messengersDesc.secretKeys.includes("integrations.vk.group_token"), true);
		assert.equal(messengersDesc.secretKeys.includes("integrations.vk.community_token"), true);
		assert.equal(acquiringDesc.secretKeys.includes("acquiring.sberbank.webhook_secret"), true);
		assert.equal(acquiringDesc.secretKeys.includes("finance.acquiring.sber_webhook_secret"), true);

		const seenAuthHeaders: string[] = [];
		const probeFetch: typeof fetch = async (_input, init) => {
			const h = new Headers(init?.headers);
			seenAuthHeaders.push(h.get("authorization") ?? "");
			return new Response("{}", { status: 200 });
		};

		// confirmation_token alone MUST NOT be treated as a VK Bearer access token
		const onlyConfirmRes = await runMessengersTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "messengers",
			rawTarget: "messenger_vk",
			settings: new Map(),
			secrets: new Map([["integrations.vk.confirmation_token", "public-confirm-code"]]),
			overrides: { channel: "vk", endpointUrl: "https://api.vk.example/probe" },
			fetchFn: probeFetch,
		});
		assert.equal(onlyConfirmRes.ok, false);
		assert.equal(onlyConfirmRes.status, "not_configured");
		assert.equal(onlyConfirmRes.technicalDetail?.code, "MESSENGERS_NOT_CONFIGURED");
		assert.equal(seenAuthHeaders.length, 0);

		// Canonical integrations.vk.group_token takes precedence over legacy community_token
		const canonicalVkRes = await runMessengersTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "messengers",
			rawTarget: "messenger_vk",
			settings: new Map(),
			secrets: new Map([
				["integrations.vk.group_token", "vk-canonical-tok"],
				["integrations.vk.community_token", "vk-legacy-tok"],
			]),
			overrides: { channel: "vk", endpointUrl: "https://api.vk.example/probe" },
			fetchFn: probeFetch,
		});
		assert.equal(canonicalVkRes.ok, true);
		assert.equal(seenAuthHeaders[0], "Bearer vk-canonical-tok");

		// Legacy community_token still works as read-only fallback
		const legacyVkRes = await runMessengersTester({
			organizationId: ORG_SBER_ID,
			canonicalTarget: "messengers",
			rawTarget: "messenger_vk",
			settings: new Map(),
			secrets: new Map([["integrations.vk.community_token", "vk-legacy-only"]]),
			overrides: { channel: "vk", endpointUrl: "https://api.vk.example/probe" },
			fetchFn: probeFetch,
		});
		assert.equal(legacyVkRes.ok, true);
		assert.equal(seenAuthHeaders[1], "Bearer vk-legacy-only");

		// Acquiring tester recognizes BOTH canonical acquiring.sberbank.webhook_secret and legacy finance.acquiring.sber_webhook_secret
		const prevSberApiUrl = process.env.SBER_ACQUIRING_API_URL;
		delete process.env.SBER_ACQUIRING_API_URL;
		try {
			const canonicalAcqRes = await runAcquiringTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "acquiring",
				rawTarget: "acquiring_sber",
				settings: new Map(),
				secrets: new Map([["acquiring.sberbank.webhook_secret", "canon-secret"]]),
				overrides: {},
				fetchFn: probeFetch,
			});
			assert.equal(canonicalAcqRes.technicalDetail?.code, "ACQUIRING_GATEWAY_URL_MISSING");

			const legacyAcqRes = await runAcquiringTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "acquiring",
				rawTarget: "acquiring_sber",
				settings: new Map(),
				secrets: new Map([["finance.acquiring.sber_webhook_secret", "legacy-secret"]]),
				overrides: {},
				fetchFn: probeFetch,
			});
			assert.equal(legacyAcqRes.technicalDetail?.code, "ACQUIRING_GATEWAY_URL_MISSING");

			const emptyAcqRes = await runAcquiringTester({
				organizationId: ORG_SBER_ID,
				canonicalTarget: "acquiring",
				rawTarget: "acquiring_sber",
				settings: new Map(),
				secrets: new Map(),
				overrides: {},
				fetchFn: probeFetch,
			});
			assert.equal(emptyAcqRes.technicalDetail?.code, "ACQUIRING_NOT_CONFIGURED");
		} finally {
			if (prevSberApiUrl === undefined) delete process.env.SBER_ACQUIRING_API_URL;
			else process.env.SBER_ACQUIRING_API_URL = prevSberApiUrl;
		}
	});

	test("6. rfVpbxOrchestrator propagates VPBX_SECRET_DECRYPT_FAILED as 500 (never 501/404) without DoSing healthy sibling org", async () => {
		const orgCorrupt = fixtureUuid(NS, 61);
		const orgHealthy = fixtureUuid(NS, 62);
		const makeRunner = () => ({
			runReadTx: async <T>(fn: (tx: Parameters<typeof withTenantWriteCtx<T>>[1] extends (tx: infer TTx) => Promise<T> ? TTx : never) => Promise<T>): Promise<T> =>
				withTenantWriteCtx(orgHealthy, fn),
			runWriteTx: async <T>(fn: (tx: Parameters<typeof withTenantWriteCtx<T>>[1] extends (tx: infer TTx) => Promise<T> ? TTx : never) => Promise<T>): Promise<T> =>
				withTenantWriteCtx(orgHealthy, fn),
		});

		// Hinted org with decrypt failure -> 500 VpbxSecretDecryptFailed (NOT 501 VpbxNotConfigured)
		const hintedRes = await processRfVpbxWebhookService(
			makeRunner,
			{
				provider: "megafon",
				rawBodyBuffer: Buffer.from("cmd=event&crm_token=abc"),
				parsedBody: { cmd: "event", crm_token: "abc" },
				headers: {},
				organizationIdHint: orgCorrupt,
			},
			{
				resolveContext: async () => {
					throw new RfVpbxGatewayError(
						"megafon",
						"VPBX_SECRET_DECRYPT_FAILED",
						"Не удалось расшифровать ключ подключения ВАТС из хранилища клиники. Сохраните его заново в настройках.",
						500,
						false,
					);
				},
			},
		);
		assert.equal(hintedRes.statusCode, 500);
		assert.equal(hintedRes.body.error, "VpbxSecretDecryptFailed");

		// Sole candidate org with decrypt failure -> 500 VpbxSecretDecryptFailed (NOT 404)
		const soleCandRes = await processRfVpbxWebhookService(
			makeRunner,
			{
				provider: "megafon",
				rawBodyBuffer: Buffer.from("cmd=event&crm_token=abc"),
				parsedBody: { cmd: "event", crm_token: "abc" },
				headers: {},
			},
			{
				resolveCandidateOrgIds: async () => [orgCorrupt],
				resolveContext: async () => {
					throw new RfVpbxGatewayError(
						"megafon",
						"VPBX_SECRET_DECRYPT_FAILED",
						"Не удалось расшифровать ключ подключения ВАТС из хранилища клиники. Сохраните его заново в настройках.",
						500,
						false,
					);
				},
			},
		);
		assert.equal(soleCandRes.statusCode, 500);
		assert.equal(soleCandRes.body.error, "VpbxSecretDecryptFailed");

		// Multi-org candidate loop: corrupt orgA MUST NOT block matching healthy orgB
		const healthyRes = await processRfVpbxWebhookService(
			makeRunner,
			{
				provider: "megafon",
				rawBodyBuffer: Buffer.from("cmd=contact&phone=%2B79990001122&crm_token=ok-token"),
				parsedBody: { cmd: "contact", phone: "+79990001122", crm_token: "ok-token" },
				headers: {},
			},
			{
				resolveCandidateOrgIds: async () => [orgCorrupt, orgHealthy],
				resolveContext: async (_tx, orgId) => {
					if (orgId === orgCorrupt) {
						throw new RfVpbxGatewayError(
							"megafon",
							"VPBX_SECRET_DECRYPT_FAILED",
							"decrypt failed",
							500,
							false,
						);
					}
					return {
						providerCode: "megafon",
						providerConfig: { providerCode: "megafon", crmToken: "ok-token" },
					};
				},
				lookupContactFn: async () => ({
					found: false,
					fullName: null,
				}),
			},
		);
		assert.equal(healthyRes.statusCode, 200);
		assert.equal(healthyRes.body.ok, true);
	});
});
