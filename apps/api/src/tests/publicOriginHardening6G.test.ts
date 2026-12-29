import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import {
	isLoopbackHostname,
	isOriginOrHostAllowed,
	parseAllowedPublicOrigins,
	parseHttpBaseUrl,
	parseHttpOrigin,
	parseSafeHttpUrl,
	resolveConfiguredPublicBaseUrl,
	resolveSafePublicOrigin,
} from "../lib/publicOrigin.js";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	clinicMobileApps,
	generatedDocuments,
	organizations,
	patientImplantInstallations,
	patients,
	users,
} from "../db/schema.js";
import { registerPassportRoute } from "../routes/clinicalImplants/passportRoute.js";
import { registerConsentRoutes } from "../routes/consents/index.js";
import { register as registerDocumentHtmlRoute } from "../routes/documents/html.js";
import { register as registerDocumentSignatureRoute } from "../routes/documents/signature.js";
import { resolveSafeRequestOrigin } from "../routes/documents/sharedDocUtils/types.js";
import { resolveSberReturnUrl } from "../routes/sberbankRoutes/sberbankUtils.js";
import { registerWhiteLabelRoutes } from "../routes/whitelabel/whitelabelRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	createAcquiringPaymentLinkService,
	type AcquiringTxRunner,
} from "../services/acquiring/acquiringGatewayService.js";
import { AcquiringGatewayError } from "../services/acquiring/acquiringProviderAdapter.js";
import { signToken } from "../utils/cryptoHelper.js";
import { deletePublicRouteIndex, upsertPublicRouteIndex } from "../security/publicRouteIndex.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = `publicOriginHardening6G-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);
const INSTALL_ID = fixtureUuid(NS, 5);
const DOC_ID = fixtureUuid(NS, 6);
const SLUG = `origin-guard-${ORG_ID.slice(9, 13)}`;
const SYNTHETIC_KEY_MATERIAL = "synthetic-public-origin-test-key-material-6g-012345";
const SYNTHETIC_AUTH_SECRET = "synthetic-public-origin-auth-secret-6g-9876543210";

const ENV_KEYS = [
	"NODE_ENV",
	"PUBLIC_APP_URL",
	"PUBLIC_APP_ORIGIN",
	"DENTE_PUBLIC_ORIGIN",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
	"APP_URL",
	"PUBLIC_WEB_URL",
	"FRONTEND_URL",
	"TRUST_PROXY",
	"DENTE_TRUST_PROXY",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];

function snapshotEnv(): Partial<Record<EnvKey, string | undefined>> {
	const out: Partial<Record<EnvKey, string | undefined>> = {};
	for (const k of ENV_KEYS) {
		out[k] = process.env[k];
	}
	return out;
}

function clearEnv(): void {
	for (const k of ENV_KEYS) {
		delete process.env[k];
	}
}

function restoreEnv(snap: Partial<Record<EnvKey, string | undefined>>): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

describe("Public Origin Hardening & Zero Production Localhost Leaks (6G)", () => {
	let app: FastifyInstance;
	let doctorHeaders: Record<string, string>;
	let ownerHeaders: Record<string, string>;
	let savedEnv: Partial<Record<EnvKey, string | undefined>>;
	let prevClinicEncKey: string | undefined;
	let prevAuthSecret: string | undefined;

	before(async () => {
		savedEnv = snapshotEnv();
		prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;
		prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = SYNTHETIC_KEY_MATERIAL;
		process.env.AUTH_TOKEN_SECRET = SYNTHETIC_AUTH_SECRET;
		clearEnv();

		await deletePublicRouteIndex("clinic_mobile_app_slug", SLUG, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Безопасный Оригин",
				website: null,
			});
			await tx.insert(users).values([
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Хирург",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Клиники",
					role: "owner",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Проверки Оригина",
				phone: "+79990001122",
			});
			await tx.insert(patientImplantInstallations).values({
				id: INSTALL_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				toothNumberFdi: 36,
				implantBrand: "straumann",
				implantDiameterMm: "4.10",
				implantLengthMm: "10.00",
				finalInsertionTorqueNcm: "35.00",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				kind: "informed_consent",
				status: "draft",
				title: "Согласие на осмотр",
			});
			await tx.insert(clinicMobileApps).values({
				organizationId: ORG_ID,
				clinicSlug: SLUG,
				appName: "Безопасная Клиника",
				shortName: "Клиника",
				themeColor: "#0D9488",
				backgroundColor: "#F8FAFC",
				isEnabled: true,
			});
		});
		await upsertPublicRouteIndex({
			kind: "clinic_mobile_app_slug",
			rawToken: SLUG,
			organizationId: ORG_ID,
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		const doctorToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" },
			secret,
			3600,
		);
		const ownerToken = signToken(
			{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner" },
			secret,
			3600,
		);
		doctorHeaders = {
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": doctorToken,
		};
		ownerHeaders = {
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": ownerToken,
		};

		app = createTenantTestApp();
		registerPassportRoute(app);
		await registerConsentRoutes(app);
		await registerDocumentHtmlRoute(app);
		await registerDocumentSignatureRoute(app);
		await registerWhiteLabelRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await deletePublicRouteIndex("clinic_mobile_app_slug", SLUG, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		restoreEnv(savedEnv);
		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
	});

	test("1. Unit helpers reject non-HTTP(S), credentials, wildcards, paths on Origin, and enforce full-origin vs bare-host allowlist", () => {
		assert.equal(parseSafeHttpUrl("javascript:alert(1)"), null);
		assert.equal(parseSafeHttpUrl("data:text/html,<script>1</script>"), null);
		assert.equal(parseSafeHttpUrl("https://clinic.ru@evil.ru/cabinet"), null);
		assert.equal(parseSafeHttpUrl("//evil.ru/cabinet"), null);
		assert.equal(parseSafeHttpUrl("https://clinic.ru/cabinet?ok=1"), "https://clinic.ru/cabinet?ok=1");
		assert.equal(parseSafeHttpUrl("http://[::1]:5173/cabinet"), "http://[::1]:5173/cabinet");

		assert.equal(parseHttpOrigin("https://clinic.ru/evil?x=1", { requireNoPath: true }), null);
		assert.equal(parseHttpOrigin("//evil.ru"), null);
		assert.equal(parseHttpOrigin("https://clinic.ru/about"), "https://clinic.ru");
		assert.equal(parseHttpOrigin("https://clinic.ru:443", { requireNoPath: true }), "https://clinic.ru");
		assert.equal(parseHttpOrigin("https://[2001:db8::1]:8443/"), "https://[2001:db8::1]:8443");
		assert.equal(parseHttpOrigin("javascript:alert(1)"), null);
		assert.equal(parseHttpOrigin("*"), null);
		assert.equal(parseHttpOrigin("null"), null);

		assert.deepEqual(parseHttpBaseUrl("https://clinic.ru/portal/"), {
			baseUrl: "https://clinic.ru/portal",
			origin: "https://clinic.ru",
		});
		assert.equal(parseHttpBaseUrl("https://clinic.ru/portal?q=1"), null);

		assert.equal(isLoopbackHostname("localhost"), true);
		assert.equal(isLoopbackHostname("127.0.0.1"), true);
		assert.equal(isLoopbackHostname("127.0.0.2"), true);
		assert.equal(isLoopbackHostname("[::1]"), true);
		assert.equal(isLoopbackHostname("sub.localhost"), true);
		assert.equal(isLoopbackHostname("clinic.ru"), false);

		const allowlist = parseAllowedPublicOrigins([
			"https://clinic.ru, *, null, javascript:x, https://u:p@evil.ru",
			"portal.example.ru:8443",
			"[2001:db8::1]:8443",
		]);
		assert.equal(isOriginOrHostAllowed("https://clinic.ru", allowlist), true);
		assert.equal(isOriginOrHostAllowed("http://clinic.ru", allowlist), false);
		assert.equal(isOriginOrHostAllowed("https://portal.example.ru:8443", allowlist), true);
		assert.equal(isOriginOrHostAllowed("https://[2001:db8::1]:8443", allowlist), true);
		assert.equal(isOriginOrHostAllowed("https://evil.ru", allowlist), false);
	});

	test("2. resolveSafePublicOrigin & resolveSafeRequestOrigin fail closed when NODE_ENV is production, staging, or unset", () => {
		for (const mode of ["production", "staging", undefined] as const) {
			const env: NodeJS.ProcessEnv = mode ? { NODE_ENV: mode } : {};
			assert.equal(
				resolveSafePublicOrigin(
					{ headers: { host: "evil-phishing.ru" }, protocol: "https" },
					{ env },
				),
				null,
			);
			// X-Forwarded-Host ignored when TRUST_PROXY is off even if host matches allowlist.
			assert.equal(
				resolveSafePublicOrigin(
					{
						headers: {
							host: "evil-phishing.ru",
							"x-forwarded-host": "clinic.ru",
							"x-forwarded-proto": "https",
						},
						protocol: "http",
					},
					{ env: { ...env, DENTE_ALLOWED_PUBLIC_ORIGINS: "https://clinic.ru" } },
				),
				null,
			);
			// X-Forwarded-Host accepted ONLY when TRUST_PROXY=1 AND full origin matches allowlist.
			assert.equal(
				resolveSafePublicOrigin(
					{
						headers: {
							host: "internal:4100",
							"x-forwarded-host": "clinic.ru",
							"x-forwarded-proto": "https",
						},
						protocol: "http",
					},
					{
						env: {
							...env,
							TRUST_PROXY: "1",
							DENTE_ALLOWED_PUBLIC_ORIGINS: "https://clinic.ru",
						},
					},
				),
				"https://clinic.ru",
			);
			// Scheme downgrade fails full-origin allowlist check.
			assert.equal(
				resolveSafePublicOrigin(
					{
						headers: {
							host: "internal:4100",
							"x-forwarded-host": "clinic.ru",
							"x-forwarded-proto": "http",
						},
						protocol: "http",
					},
					{
						env: {
							...env,
							TRUST_PROXY: "1",
							DENTE_ALLOWED_PUBLIC_ORIGINS: "https://clinic.ru",
						},
					},
				),
				null,
			);
			// Loopback org.website ignored outside dev/test.
			assert.equal(
				resolveSafePublicOrigin(
					{ headers: { host: "evil.ru" }, protocol: "http" },
					{ env, explicitOrigin: "http://localhost:3000" },
				),
				null,
			);
		}

		// Explicit named dev mode allows loopback dev fallback when unconfigured.
		clearEnv();
		process.env.NODE_ENV = "development";
		assert.equal(
			resolveSafePublicOrigin({ headers: {}, protocol: "http" }),
			"http://127.0.0.1:5173",
		);
		// Outside named dev mode resolveSafeRequestOrigin returns null (never 127.0.0.1:4100).
		delete process.env.NODE_ENV;
		assert.equal(
			resolveSafeRequestOrigin({ headers: { host: "evil.ru" }, protocol: "http" }),
			null,
		);
	});

	test("3. Implant passport returns qrVerificationUrl=null on unconfigured prod/loopback website, real URL when configured", async () => {
		clearEnv();
		process.env.NODE_ENV = "production";

		const uncfgRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${INSTALL_ID}/passport`,
			headers: { ...doctorHeaders, host: "phishing.evil" },
		});
		assert.equal(uncfgRes.statusCode, 200, uncfgRes.body);
		assert.equal(uncfgRes.json().passport.qrVerificationUrl, null);

		await withTenantWriteCtx(ORG_ID, (tx) =>
			tx
				.update(organizations)
				.set({ website: "http://localhost:3000" })
				.where(eq(organizations.id, ORG_ID)),
		);
		const loopbackSiteRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${INSTALL_ID}/passport`,
			headers: { ...doctorHeaders, host: "phishing.evil" },
		});
		assert.equal(loopbackSiteRes.statusCode, 200, loopbackSiteRes.body);
		assert.equal(loopbackSiteRes.json().passport.qrVerificationUrl, null);

		process.env.PUBLIC_APP_URL = "https://clinic.example.ru/";
		const cfgRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${INSTALL_ID}/passport`,
			headers: { ...doctorHeaders, host: "phishing.evil" },
		});
		assert.equal(cfgRes.statusCode, 200, cfgRes.body);
		assert.ok(
			String(cfgRes.json().passport.qrVerificationUrl).startsWith(
				"https://clinic.example.ru/#/portal/warranty?cert=IMP-PASSPORT-36-",
			),
		);
	});

	test("4. Consent share-link fails closed (500) on unconfigured prod or poisoned Host/X-Forwarded-Host", async () => {
		clearEnv();
		process.env.NODE_ENV = "production";

		const poisonRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents/share-link`,
			headers: {
				...doctorHeaders,
				host: "phishing.evil",
				"x-forwarded-host": "phishing.evil",
				"x-forwarded-proto": "https",
			},
			payload: { kind: "informed_consent", title: "Согласие на лечение" },
		});
		assert.equal(poisonRes.statusCode, 500, poisonRes.body);
		assert.equal(poisonRes.json().error, "PUBLIC_ORIGIN_NOT_CONFIGURED");

		process.env.TRUST_PROXY = "1";
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = "https://clinic.example.ru";
		const allowedRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents/share-link`,
			headers: {
				...doctorHeaders,
				host: "internal:4100",
				"x-forwarded-host": "clinic.example.ru",
				"x-forwarded-proto": "https",
			},
			payload: { kind: "informed_consent", title: "Согласие на лечение" },
		});
		assert.equal(allowedRes.statusCode, 200, allowedRes.body);
		assert.ok(
			String(allowedRes.json().signUrl).startsWith(
				"https://clinic.example.ru/portal/consents/sign?token=",
			),
		);

		const spoofedProxyRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents/share-link`,
			headers: {
				...doctorHeaders,
				host: "internal:4100",
				"x-forwarded-host": "attacker.evil",
				"x-forwarded-proto": "https",
			},
			payload: { kind: "informed_consent", title: "Согласие на лечение" },
		});
		assert.equal(spoofedProxyRes.statusCode, 500, spoofedProxyRes.body);
		assert.equal(spoofedProxyRes.json().error, "PUBLIC_ORIGIN_NOT_CONFIGURED");
	});

	test("5. Whitelabel get-app & table-tent fail closed with structured 500 JSON when NODE_ENV is unset/prod and honor full-origin allowlist", async () => {
		clearEnv();

		const getAppFail = await app.inject({
			method: "GET",
			url: `/api/portal/${SLUG}/get-app`,
			headers: { host: "evil.ru" },
		});
		assert.equal(getAppFail.statusCode, 500, getAppFail.body);
		assert.equal(getAppFail.json().error, "PUBLIC_ORIGIN_NOT_CONFIGURED");

		const tableTentFail = await app.inject({
			method: "GET",
			url: "/api/settings/mobile-app/table-tent",
			headers: { ...ownerHeaders, host: "evil.ru" },
		});
		assert.equal(tableTentFail.statusCode, 500, tableTentFail.body);
		assert.equal(tableTentFail.json().error, "PUBLIC_ORIGIN_NOT_CONFIGURED");

		process.env.TRUST_PROXY = "1";
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = "https://portal.clinic.ru";
		const getAppOk = await app.inject({
			method: "GET",
			url: `/api/portal/${SLUG}/get-app`,
			headers: {
				host: "internal:4100",
				"x-forwarded-host": "portal.clinic.ru",
				"x-forwarded-proto": "https",
			},
		});
		assert.equal(getAppOk.statusCode, 200, getAppOk.body);
		assert.equal(
			getAppOk.json().data.portalStartUrl,
			`https://portal.clinic.ru/p/${SLUG}/`,
		);
		assert.equal(
			getAppOk.json().data.tableTentPayload.qrTargetUrl,
			`https://portal.clinic.ru/api/portal/${SLUG}/get-app`,
		);
	});

	test("6. resolveSberReturnUrl & createAcquiringPaymentLinkService block open redirects and zero localhost:5173 fallback", async () => {
		clearEnv();
		process.env.NODE_ENV = "production";

		assert.equal(resolveSberReturnUrl("https://evil.ru"), null);
		assert.equal(
			resolveSberReturnUrl("https://evil.ru", {
				configuredBaseUrl: "https://clinic.ru",
			}),
			"https://clinic.ru/cabinet",
		);
		assert.equal(
			resolveSberReturnUrl("https://clinic.ru", {
				configuredBaseUrl: "https://clinic.ru/app/",
			}),
			"https://clinic.ru/app/cabinet",
		);
		assert.equal(
			resolveSberReturnUrl("https://clinic.ru@evil.ru", {
				allowedOrigins: ["https://clinic.ru"],
			}),
			null,
		);
		assert.equal(
			resolveSberReturnUrl("//evil.ru", {
				allowedOrigins: ["https://clinic.ru"],
			}),
			null,
		);
		assert.equal(
			resolveSberReturnUrl("https://evil.ru", { allowLocalhostFallback: true }),
			"http://localhost:3000/cabinet",
		);

		let txCalled = false;
		const neverTxRunner: AcquiringTxRunner = {
			runReadTx: async () => {
				txCalled = true;
				throw new Error("must not touch DB when returnUrl is unconfigured/invalid");
			},
			runWriteTx: async () => {
				txCalled = true;
				throw new Error("must not touch DB when returnUrl is unconfigured/invalid");
			},
		};

		await assert.rejects(
			() =>
				createAcquiringPaymentLinkService(neverTxRunner, {
					organizationId: ORG_ID,
					provider: "sberbank",
					patientId: PATIENT_ID,
					amountKopecks: 100_000n,
					idempotencyKeyUuidV7: generateUuidV7(),
					originHeader: "https://evil.ru",
				}),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.statusCode === 500 &&
				err.code === "ACQUIRING_NOT_CONFIGURED",
		);
		assert.equal(txCalled, false);

		await assert.rejects(
			() =>
				createAcquiringPaymentLinkService(neverTxRunner, {
					organizationId: ORG_ID,
					provider: "sberbank",
					patientId: PATIENT_ID,
					amountKopecks: 100_000n,
					idempotencyKeyUuidV7: generateUuidV7(),
					returnUrl: "javascript:alert(1)",
				}),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.statusCode === 400 &&
				err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR",
		);
		assert.equal(txCalled, false);
	});

	test("7. documents/html renders cleanly without Host origin leakage and documents/signature ignores untrusted x-forwarded-for", async () => {
		clearEnv();
		process.env.NODE_ENV = "production";

		const htmlRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_ID}/html`,
			headers: {
				...doctorHeaders,
				host: "evil.ru",
				"x-forwarded-host": "evil.ru",
			},
		});
		assert.equal(htmlRes.statusCode, 200, htmlRes.body);
		assert.equal(htmlRes.body.includes("evil.ru"), false);
		assert.equal(htmlRes.body.includes("127.0.0.1:4100"), false);

		const sigRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_ID}/signature`,
			headers: {
				...doctorHeaders,
				"x-forwarded-for": "203.0.113.99",
			},
			payload: {
				mode: "tablet_canvas",
				signatureSvg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0,0 L8,8"/></svg>',
			},
		});
		assert.equal(sigRes.statusCode, 200, sigRes.body);
		const [docAfter] = await withTenantWriteCtx(ORG_ID, (tx) =>
			tx
				.select({ note: generatedDocuments.signatureAttestation })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.id, DOC_ID))
				.limit(1),
		);
		const noteText = docAfter?.note?.note ?? "";
		assert.equal(noteText.includes("203.0.113.99"), false);
	});

	test("8. Credentialed or invalid origins never leak secrets into logger.warn/debug and resolveConfiguredPublicBaseUrl enforces invariants", () => {
		const captured: Array<{ level: string; payload: Record<string, unknown>; msg: string }> = [];
		const logger = {
			warn: (obj: Record<string, unknown>, msg: string) => {
				captured.push({ level: "warn", payload: obj, msg });
			},
			debug: (obj: Record<string, unknown>, msg: string) => {
				captured.push({ level: "debug", payload: obj, msg });
			},
		};

		const envSecretUrl = "https://admin:s3cr3tPass@clinic.example.ru";
		const explicitSecretUrl = "https://root:topS3cr3t@clinic.example.ru";

		assert.equal(
			resolveSafePublicOrigin(
				{ headers: { host: "evil.ru" }, protocol: "https" },
				{
					env: { NODE_ENV: "production", PUBLIC_APP_URL: envSecretUrl },
					explicitOrigin: explicitSecretUrl,
					logger,
				},
			),
			null,
		);
		assert.equal(
			resolveConfiguredPublicBaseUrl({
				env: { NODE_ENV: "production", PUBLIC_APP_URL: envSecretUrl },
				explicitUrl: explicitSecretUrl,
				allowLocalhostFallback: false,
				logger,
			}),
			null,
		);
		assert.ok(captured.length >= 2, "Expected warn/debug entries for invalid credentialed URLs");
		const serializedLogs = JSON.stringify(captured);
		assert.equal(serializedLogs.includes("s3cr3tPass"), false, "Must never log env URL password");
		assert.equal(serializedLogs.includes("topS3cr3t"), false, "Must never log explicit URL password");
		assert.equal(serializedLogs.includes("admin:"), false, "Must never log env URL username");
		assert.equal(serializedLogs.includes("root:"), false, "Must never log explicit URL username");
		assert.equal(serializedLogs.includes('"value"'), false, "Must never attach raw value field to warn log");

		assert.equal(
			resolveConfiguredPublicBaseUrl({
				explicitUrl: "https://clinic.example.ru/portal/",
				allowLocalhostFallback: false,
			}),
			"https://clinic.example.ru/portal",
		);
		assert.equal(
			resolveConfiguredPublicBaseUrl({
				explicitUrl: "http://127.0.0.1:5173/portal",
				allowLocalhostFallback: false,
			}),
			null,
		);
		assert.equal(
			resolveConfiguredPublicBaseUrl({
				env: { NODE_ENV: "production", DENTE_PUBLIC_ORIGIN: "https://env.clinic.ru/" },
				allowLocalhostFallback: false,
			}),
			"https://env.clinic.ru",
		);
	});
});
