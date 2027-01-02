import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import {
	computeGraceUntilIso,
	ControlPlaneConfigError,
	ControlPlaneBillingError,
	ControlPlaneSaasBillingService,
	createControlPlaneRepository,
	DEFAULT_CANARY_ROLLBACK_THRESHOLD_BPS,
	FleetNodeHeartbeatInputSchema,
	getPlanEntitlements,
	issueLicenseTokenV1Legacy,
	issueLicenseTokenV2,
	loadControlPlaneBaselineDdlSql,
	ReserveTenantSlugInputSchema,
	resolveControlPlaneDatabaseUrl,
	SaasCheckoutInputSchema,
	verifyEd25519SaasLicenseAny,
	verifyLicenseTokenV2,
} from "../index.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../../..");

function generateEd25519Pair(): { readonly publicKeyPem: string; readonly privateKeyPem: string } {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return { publicKeyPem: String(publicKey), privateKeyPem: String(privateKey) };
}

function makeHighEntropyHex(bytes = 32): string {
	return randomBytes(bytes).toString("hex");
}

function makeValidRfProdEnv(): Record<string, string> {
	const tenantPass = makeHighEntropyHex(16);
	const cpPass = makeHighEntropyHex(16);
	return {
		NODE_ENV: "production",
		WEB_ORIGIN: "https://app.dentecrm.ru",
		CORS_ALLOWED_ORIGINS: "https://app.dentecrm.ru,https://portal.dentecrm.ru",
		PG_TENANT_DB: "dente_tenant_med",
		PG_CONTROL_PLANE_DB: "dente_control_plane",
		DATABASE_URL: `postgresql://dente_med:${tenantPass}@10.20.0.10:5432/dente_tenant_med`,
		CONTROL_PLANE_DATABASE_URL: `postgresql://dente_cp:${cpPass}@10.30.0.20:5432/dente_control_plane`,
		PG_TENANT_PASSWORD: tenantPass,
		PG_CONTROL_PLANE_PASSWORD: cpPass,
		VALKEY_PASSWORD: makeHighEntropyHex(16),
		AUTH_TOKEN_SECRET: makeHighEntropyHex(32),
		CLINIC_ENCRYPTION_KEY: makeHighEntropyHex(32),
		VAULT_KEK_HEX: makeHighEntropyHex(32),
		DENTE_SETTINGS_ADMIN_SECRET: makeHighEntropyHex(24),
		DENTE_SCHEDULE_ADMIN_SECRET: makeHighEntropyHex(24),
		DENTE_CLINICAL_ADMIN_SECRET: makeHighEntropyHex(24),
		DENTE_COMMUNICATION_RECEIPT_SECRET: makeHighEntropyHex(24),
		DENTE_WEBHOOK_SECRET: makeHighEntropyHex(24),
		RELAY_AUTH_TOKEN: makeHighEntropyHex(32),
		CONTROL_PLANE_ADMIN_SECRET: makeHighEntropyHex(32),
		WALG_LIBSODIUM_KEY_HEX: makeHighEntropyHex(32),
		AWS_ENDPOINT: "https://s3.ru-1.storage.selcloud.ru",
		AWS_ACCESS_KEY_ID: makeHighEntropyHex(12),
		AWS_SECRET_ACCESS_KEY: makeHighEntropyHex(24),
		ED25519_MANIFEST_PUBLIC_KEY_B64: randomBytes(44).toString("base64"),
		RELAY_MANIFEST_ED25519_PRIVATE_KEY: makeHighEntropyHex(32),
		RELAY_MANIFEST_ED25519_PUBLIC_KEY: makeHighEntropyHex(32),
		DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM: generateEd25519Pair().privateKeyPem,
	};
}

interface PreflightValidationError {
	readonly code: string;
	readonly key: string;
	readonly message: string;
}

interface PreflightValidationResult {
	readonly ok: boolean;
	readonly errors: readonly PreflightValidationError[];
	readonly warnings: readonly string[];
}

function isPreflightValidationResult(value: unknown): value is PreflightValidationResult {
	return (
		typeof value === "object" &&
		value !== null &&
		"ok" in value &&
		typeof Reflect.get(value, "ok") === "boolean" &&
		"errors" in value &&
		Array.isArray(Reflect.get(value, "errors"))
	);
}

async function inspectRfDeployManifests(): Promise<string[]> {
	const [rfCaddy, rfProdCompose, rfCpCompose, pgConf, pgBouncerIni, sealedCompose, sealedCaddy] =
		await Promise.all([
			readFile(path.join(repoRoot, "deploy/rf-prod/Caddyfile"), "utf8"),
			readFile(path.join(repoRoot, "deploy/rf-prod/docker-compose.prod.yml"), "utf8"),
			readFile(path.join(repoRoot, "deploy/rf-prod/docker-compose.control-plane.yml"), "utf8"),
			readFile(path.join(repoRoot, "deploy/rf-prod/postgres/postgresql.conf"), "utf8"),
			readFile(path.join(repoRoot, "deploy/rf-prod/pgbouncer/pgbouncer.ini"), "utf8"),
			readFile(path.join(repoRoot, "deploy/sealed-vps/docker-compose.yml"), "utf8"),
			readFile(path.join(repoRoot, "deploy/sealed-vps/Caddyfile"), "utf8"),
		]);
	const violations: string[] = [];
	if (!/plan_cache_mode\s*=\s*'force_custom_plan'/.test(pgConf)) violations.push("pgConf missing force_custom_plan");
	if (!/pool_mode\s*=\s*transaction/.test(pgBouncerIni)) violations.push("pgBouncerIni missing pool_mode = transaction");
	if (!/max_prepared_statements\s*=\s*0/.test(pgBouncerIni)) violations.push("pgBouncerIni missing max_prepared_statements = 0");
	if (!/ignore_startup_parameters\s*=\s*extra_float_digits/.test(pgBouncerIni)) violations.push("pgBouncerIni missing ignore_startup_parameters");
	if (!/pgbouncer:/.test(rfProdCompose)) violations.push("rfProdCompose missing pgbouncer service");
	if (/"6432:6432"|0\.0\.0\.0:6432/.test(rfProdCompose)) violations.push("rfProdCompose publishes 6432");
	const txModeFlags = rfProdCompose.match(/PGBOUNCER_TRANSACTION_MODE=1/g) ?? [];
	if (txModeFlags.length !== 2) violations.push(`Expected 2 dente-api replicas with PGBOUNCER_TRANSACTION_MODE=1, found ${txModeFlags.length}`);
	const directUrls = rfProdCompose.match(/DATABASE_DIRECT_URL=postgresql:\/\/\$\{PG_TENANT_APP_USER:/g) ?? [];
	if (directUrls.length !== 2) violations.push(`Expected 2 dente-api replicas with DATABASE_DIRECT_URL runtime user, found ${directUrls.length}`);
	const cloudModes = rfProdCompose.match(/DENTE_DEPLOYMENT_MODE=cloud_saas/g) ?? [];
	if (cloudModes.length !== 2) violations.push(`Expected 2 dente-api replicas with DENTE_DEPLOYMENT_MODE=cloud_saas, found ${cloudModes.length}`);
	if (!/handle \/api\/ws\/\*/.test(rfCaddy)) violations.push("rfCaddy missing unbuffered /api/ws/* handler");
	if (!/http:\/\/127\.0\.0\.1:4190/.test(rfCaddy)) violations.push("rfCaddy CSP connect-src missing http://127.0.0.1:4190 for dente-hw-agent");
	if (!/plan_cache_mode=force_custom_plan/.test(rfCpCompose)) violations.push("rfCpCompose missing force_custom_plan");
	if (!/0001_control_plane_baseline\.sql:\/docker-entrypoint-initdb\.d\//.test(rfCpCompose)) violations.push("rfCpCompose missing initdb baseline");
	if (!/CONTROL_PLANE_REQUIRE_DB=true/.test(rfCpCompose)) violations.push("rfCpCompose missing CONTROL_PLANE_REQUIRE_DB=true");
	if (!/DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM=\$\{DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM:\?/.test(rfCpCompose)) violations.push("rfCpCompose missing required license key");
	if (/"5432:5432"|0\.0\.0\.0:5432/.test(rfProdCompose)) violations.push("rfProdCompose publishes 5432");
	if (/"5432:5432"|0\.0\.0\.0:5432/.test(rfCpCompose)) violations.push("rfCpCompose publishes 5432");
	if (/valkey-cli\s+-a\s+/.test(rfProdCompose)) violations.push("rfProdCompose leaks valkey password in argv");
	if (!/REDISCLI_AUTH=/.test(rfProdCompose)) violations.push("rfProdCompose missing REDISCLI_AUTH");
	if (/Cross-Origin-Embedder-Policy\s+"require-corp"/.test(rfCaddy)) violations.push("rfCaddy uses require-corp");
	if (!/Cross-Origin-Embedder-Policy\s+"credentialless"/.test(rfCaddy)) violations.push("rfCaddy missing credentialless COEP");
	if (!/Cross-Origin-Opener-Policy\s+"same-origin"/.test(rfCaddy)) violations.push("rfCaddy missing same-origin COOP");
	if (!/Cross-Origin-Resource-Policy\s+"cross-origin"/.test(rfCaddy)) violations.push("rfCaddy missing cross-origin CORP");
	if (!/handle \/api\/control-plane\/\*/.test(rfCaddy)) violations.push("rfCaddy missing /api/control-plane/* route");
	if (!/CLOUD_RELAY_DISABLE_CONTROL_PLANE_API=true/.test(sealedCompose)) violations.push("sealedCompose missing CLOUD_RELAY_DISABLE_CONTROL_PLANE_API=true");
	if (!/Cache-Control "no-store"/.test(sealedCaddy)) violations.push("sealedCaddy missing no-store");
	if (!/Referrer-Policy "no-referrer"/.test(sealedCaddy)) violations.push("sealedCaddy missing no-referrer");
	return violations;
}

async function inspectRuntimeRoleManifests(): Promise<string[]> {
	const [rfProdCompose, initRoleScript] = await Promise.all([
		readFile(path.join(repoRoot, "deploy/rf-prod/docker-compose.prod.yml"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/postgres/init-runtime-role.sh"), "utf8"),
	]);
	const violations: string[] = [];
	if (!/init-runtime-role\.sh:\/docker-entrypoint-initdb\.d\/0001_init_runtime_role\.sh:ro/.test(rfProdCompose)) {
		violations.push("rfProdCompose missing init-runtime-role.sh mount");
	}
	const apiRuntimeUrls = rfProdCompose.match(/DATABASE_URL=postgresql:\/\/\$\{PG_TENANT_APP_USER:/g) ?? [];
	if (apiRuntimeUrls.length !== 2) {
		violations.push(`Expected 2 dente-api replicas using PG_TENANT_APP_USER, found ${apiRuntimeUrls.length}`);
	}
	if (/DATABASE_URL=postgresql:\/\/\$\{PG_TENANT_USER:/.test(rfProdCompose)) {
		violations.push("rfProdCompose still connects API via admin PG_TENANT_USER");
	}
	if (!/NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION/.test(initRoleScript)) {
		violations.push("init-runtime-role.sh missing strict least-privilege role flags");
	}
	if (!/rolsuper OR rolbypassrls/.test(initRoleScript)) {
		violations.push("init-runtime-role.sh missing rolsuper/rolbypassrls rejection");
	}
	return violations;
}

const TEST_LEGAL_OPERATOR_CONFIG = {
	fullName: "ООО «Тест Оператор Денте»",
	inn: "7707083893",
	ogrn: "1027700132195",
	legalAddress: "123456, г. Москва, ул. Тестовая, д. 1",
	privacyEmail: "privacy@dentecrm.test",
	rknRegistryNumber: "77-00-000001",
	publishedDate: "2026-01-01",
} as const;

describe("ROT-024 / H-55: Control Plane Fail-Closed Boot, Zero-PHI & RF-Prod Wiring (6G)", () => {
	it("1. Fails closed in NODE_ENV=production without CONTROL_PLANE_DATABASE_URL (no explicit isProduction flag needed)", () => {
		assert.throws(
			() => resolveControlPlaneDatabaseUrl({}, { NODE_ENV: "production" }),
			(err: unknown) =>
				err instanceof ControlPlaneConfigError &&
				err.code === "CONTROL_PLANE_DATABASE_URL_REQUIRED",
		);

		assert.throws(
			() => createControlPlaneRepository({ silentLogs: true }, { NODE_ENV: "production" }),
			(err: unknown) =>
				err instanceof ControlPlaneConfigError &&
				err.code === "CONTROL_PLANE_DATABASE_URL_REQUIRED",
		);

		assert.throws(
			() => new ControlPlaneSaasBillingService({ silentLogs: true }, { NODE_ENV: "production" }),
			(err: unknown) =>
				err instanceof ControlPlaneConfigError &&
				err.code === "CONTROL_PLANE_DATABASE_URL_REQUIRED",
		);

		// Whitespace-only URL must also fail closed in production
		assert.throws(
			() =>
				resolveControlPlaneDatabaseUrl(
					{ connectionString: "   " },
					{ NODE_ENV: "production" },
				),
			(err: unknown) =>
				err instanceof ControlPlaneConfigError &&
				err.code === "CONTROL_PLANE_DATABASE_URL_REQUIRED",
		);

		// Non-production without URL explicitly returns null (no silent fallback in prod)
		assert.equal(resolveControlPlaneDatabaseUrl({}, { NODE_ENV: "development" }), null);
	});

	it("2. Enforces Zero-PHI boundary in both baseline DDL and strict Zod input schemas", async () => {
		const ddlSql = (await loadControlPlaneBaselineDdlSql()).toLowerCase();
		for (const forbiddenToken of [
			"patient_id",
			"patients",
			"patient_name",
			"full_name",
			"diagnosis",
			"snils",
			"medical_record",
			"odontogram",
			"visits",
			"on delete cascade",
		]) {
			assert.ok(
				!ddlSql.includes(forbiddenToken),
				`Zero-PHI control-plane DDL must never contain "${forbiddenToken}"`,
			);
		}

		// Zod .strict() rejects injected patient PHI fields on checkout, slug reservation & heartbeat
		const checkoutWithPhi = SaasCheckoutInputSchema.safeParse({
			clinicName: "ООО Клиника Тест",
			inn: "7707083893",
			contactEmail: "billing@clinic.ru",
			contactPhone: "+79175551234",
			planCode: "solo",
			chairsCount: 2,
			months: 12,
			paymentMethod: "invoice_inn",
			dpaAccepted: true,
			patientFullName: "Иванов Иван Иванович",
			diagnosis: "K02.1",
		});
		assert.equal(checkoutWithPhi.success, false, "Checkout schema must reject patient PHI fields");

		const slugWithPhi = ReserveTenantSlugInputSchema.safeParse({
			tenantId: randomUUID(),
			clinicSlug: "zero-phi-test",
			snils: "123-456-789 00",
		});
		assert.equal(slugWithPhi.success, false, "Slug schema must reject patient PHI fields");

		const heartbeatWithPhi = FleetNodeHeartbeatInputSchema.safeParse({
			tenantId: randomUUID(),
			nodeFingerprint: "hw-fp-zero-phi-01",
			appVersion: "2.5.0",
			patientPhone: "+79990001122",
		});
		assert.equal(heartbeatWithPhi.success, false, "Heartbeat schema must reject patient PHI fields");
	});

	it("3. Rejects every forged or tampered Ed25519 LicenseTokenV2 claim mutation", () => {
		const validKeys = generateEd25519Pair();
		const attackerKeys = generateEd25519Pair();
		const keyRing = { "cp-live-1": validKeys.publicKeyPem };

		const issuedAt = "2026-06-01T00:00:00.000Z";
		const expiresAt = "2027-06-01T00:00:00.000Z";
		const graceUntil = computeGraceUntilIso(expiresAt);
		const entitlements = getPlanEntitlements("solo");

		const signedToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-live-1",
				tenantId: randomUUID(),
				orderId: randomUUID(),
				clinicName: "ООО Соло Дент",
				inn: "7701234567",
				planCode: "solo",
				chairsLimit: 3,
				issuedAt,
				expiresAt,
				graceUntil,
				features: entitlements.features,
				monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
			},
			validKeys.privateKeyPem,
		);

		const parts = signedToken.split(".");
		const payloadB64 = parts[1] ?? "";
		const sigB64 = parts[2] ?? "";
		const basePayload: unknown = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
		assert.ok(typeof basePayload === "object" && basePayload !== null);

		const tamperMutations: ReadonlyArray<readonly [string, unknown]> = [
			["planCode", "network"],
			["chairsLimit", 99],
			["expiresAt", "2099-01-01T00:00:00.000Z"],
			["graceUntil", "2099-02-01T00:00:00.000Z"],
		];
		for (const [field, value] of tamperMutations) {
			const mutated: Record<string, unknown> = { ...basePayload };
			mutated[field] = value;
			const forged = `DENTE2.${Buffer.from(JSON.stringify(mutated), "utf8").toString("base64url")}.${sigB64}`;
			const res = verifyLicenseTokenV2(forged, keyRing);
			assert.equal(res.ok, false, `Tampered ${field} must fail verification`);
			if (!res.ok) {
				assert.equal(res.reason, "INVALID_SIGNATURE");
			}
		}

		// Token signed with attacker private key must fail even with valid kid
		const attackerToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-live-1",
				tenantId: randomUUID(),
				orderId: randomUUID(),
				clinicName: "Fake",
				inn: "7701234567",
				planCode: "network",
				chairsLimit: 100,
				issuedAt,
				expiresAt,
				graceUntil,
				features: entitlements.features,
				monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
			},
			attackerKeys.privateKeyPem,
		);
		const attackerRes = verifyLicenseTokenV2(attackerToken, keyRing);
		assert.equal(attackerRes.ok, false);
		if (!attackerRes.ok) {
			assert.equal(attackerRes.reason, "INVALID_SIGNATURE");
		}
	});

	it("4. Validates RF-prod Caddyfile, PG18 conf, compose manifests & sealed-vps safety invariants", async () => {
		const ddlSql = await loadControlPlaneBaselineDdlSql();
		assert.ok(ddlSql.includes("CREATE TABLE"), "Expected real control-plane baseline DDL SQL");
		const violations = await inspectRfDeployManifests();
		assert.deepEqual(violations, []);
	});

	it("5. preflight-env-check rejects missing CONTROL_PLANE_DATABASE_URL, identical DB names, and placeholder license key without leaking secrets", async () => {
		const preflightUrl = pathToFileURL(
			path.join(repoRoot, "deploy/rf-prod/scripts/preflight-env-check.mjs"),
		).href;
		const mod: unknown = await import(preflightUrl);
		assert.ok(typeof mod === "object" && mod !== null && "validateProductionEnv" in mod);
		const rawValidateFn: unknown = Reflect.get(mod, "validateProductionEnv");
		assert.equal(typeof rawValidateFn, "function");
		if (typeof rawValidateFn !== "function") {
			throw new Error("Expected validateProductionEnv export to be a function");
		}
		const callValidate = (env: Record<string, string>): PreflightValidationResult => {
			const raw: unknown = Reflect.apply(rawValidateFn, undefined, [env]);
			assert.ok(isPreflightValidationResult(raw));
			if (!isPreflightValidationResult(raw)) {
				throw new Error("Unexpected validateProductionEnv return shape");
			}
			return raw;
		};

		const validEnv = makeValidRfProdEnv();
		const passRes = callValidate(validEnv);
		assert.equal(passRes.ok, true, JSON.stringify(passRes.errors));

		// Missing CONTROL_PLANE_DATABASE_URL must fail closed
		const missingCpEnv: Record<string, string> = { ...validEnv };
		delete missingCpEnv.CONTROL_PLANE_DATABASE_URL;
		const missingCpRes = callValidate(missingCpEnv);
		assert.equal(missingCpRes.ok, false);
		assert.ok(missingCpRes.errors.some((e) => e.code === "MISSING_CONTROL_PLANE_DATABASE_URL"));

		// Identical tenant & control-plane DB names must fail
		const sameDbRes = callValidate({ ...validEnv, PG_CONTROL_PLANE_DB: "dente_tenant_med" });
		assert.equal(sameDbRes.ok, false);
		assert.ok(sameDbRes.errors.some((e) => e.code === "DUAL_DB_ISOLATION_VIOLATION"));

		// Placeholder license private key rejected without leaking secret value
		const secretMarker = "changeme-super-secret-ed25519-private-key-leak-check";
		const badKeyRes = callValidate({
			...validEnv,
			DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM: secretMarker,
		});
		assert.equal(badKeyRes.ok, false);
		assert.ok(badKeyRes.errors.some((e) => e.key === "DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM"));
		assert.ok(!JSON.stringify(badKeyRes).includes(secretMarker));
	});

	it("6. Enforces dedicated NOSUPERUSER NOBYPASSRLS runtime DB role (8az FORCE RLS safety)", async () => {
		const manifestViolations = await inspectRuntimeRoleManifests();
		assert.deepEqual(manifestViolations, []);

		// preflight-env-check must reject postgres superuser, admin role reuse, and unsafe pg_roles flags
		const preflightUrl = pathToFileURL(
			path.join(repoRoot, "deploy/rf-prod/scripts/preflight-env-check.mjs"),
		).href;
		const mod: unknown = await import(preflightUrl);
		assert.ok(typeof mod === "object" && mod !== null);
		const rawValidate: unknown = Reflect.get(mod, "validateProductionEnv");
		const rawCheckRole: unknown = Reflect.get(mod, "validateRuntimeDbRoleFlags");
		if (typeof rawValidate !== "function" || typeof rawCheckRole !== "function") {
			throw new Error("Expected preflight validators to be exported functions");
		}

		const validEnv = makeValidRfProdEnv();
		const adminUrlRaw: unknown = Reflect.apply(rawValidate, undefined, [
			{
				...validEnv,
				PG_TENANT_USER: "dente_med_admin",
				DATABASE_URL: `postgresql://dente_med_admin:${validEnv.PG_TENANT_PASSWORD}@10.20.0.10:5432/dente_tenant_med`,
			},
		]);
		assert.ok(isPreflightValidationResult(adminUrlRaw));
		assert.equal(adminUrlRaw.ok, false);
		assert.ok(adminUrlRaw.errors.some((e) => e.code === "RUNTIME_DB_SUPERUSER_FORBIDDEN"));

		const superRoleRes: unknown = Reflect.apply(rawCheckRole, undefined, [
			{ rolname: "dental", rolsuper: true, rolbypassrls: false },
		]);
		assert.equal(Reflect.get(Object(superRoleRes), "ok"), false);
		assert.equal(Reflect.get(Object(superRoleRes), "code"), "DB_ROLE_SUPERUSER_OR_BYPASSRLS");

		const bypassRoleRes: unknown = Reflect.apply(rawCheckRole, undefined, [
			{ rolname: "dental", rolsuper: false, rolbypassrls: true },
		]);
		assert.equal(Reflect.get(Object(bypassRoleRes), "ok"), false);
		assert.equal(Reflect.get(Object(bypassRoleRes), "code"), "DB_ROLE_SUPERUSER_OR_BYPASSRLS");

		const safeRoleRes: unknown = Reflect.apply(rawCheckRole, undefined, [
			{ rolname: "dente_med_runtime", rolsuper: false, rolbypassrls: false },
		]);
		assert.equal(Reflect.get(Object(safeRoleRes), "ok"), true);
		assert.equal(Reflect.get(Object(safeRoleRes), "code"), "DB_ROLE_LEAST_PRIVILEGE");
	});

	it("7. Persists deploymentMode, accepts optional utm_*/abVariant attribution, and uses canonical pay.dentecrm.ru (no hyphen)", async () => {
		const svcDefault = new ControlPlaneSaasBillingService({
			silentLogs: true,
			legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG,
		});
		const parsedWithAttr = SaasCheckoutInputSchema.safeParse({
			clinicName: "ООО Орто Дент",
			inn: "7707083893",
			contactEmail: "billing@ortodent.ru",
			contactPhone: "+79175551234",
			planCode: "clinic",
			chairsCount: 5,
			months: 12,
			paymentMethod: "sbp",
			deploymentMode: "desktop_relay",
			abVariant: "b",
			utmSource: "yandex",
			utmMedium: "cpc",
			utmCampaign: "vs_ident",
			dpaAccepted: true,
		});
		assert.equal(parsedWithAttr.success, true, "Schema must accept deploymentMode + utm_* + abVariant");
		if (!parsedWithAttr.success) return;

		const created = await svcDefault.createCheckoutOrder(parsedWithAttr.data);
		assert.equal(created.deploymentMode, "desktop_relay");
		const tenant = await svcDefault.getTenantById(created.order.tenantId);
		assert.equal(tenant?.deploymentMode, "desktop_relay", "deploymentMode must NOT silently reset to cloud_saas");
		assert.ok(created.order.paymentUrl?.startsWith("https://pay.dentecrm.ru/checkout/"));
		assert.equal(created.order.paymentUrl?.includes("dente-crm.ru"), false, "Must NEVER emit hyphenated pay.dente-crm.ru");

		const svcCustom = new ControlPlaneSaasBillingService(
			{ silentLogs: true, legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG },
			{ APP_PAYMENT_BASE_URL: "https://dentecrm.ru/pay/" },
		);
		const customOrder = await svcCustom.createCheckoutOrder({
			...parsedWithAttr.data,
			deploymentMode: "air_gapped",
		});
		assert.equal(customOrder.deploymentMode, "air_gapped");
		assert.ok(customOrder.order.paymentUrl?.startsWith("https://dentecrm.ru/pay/checkout/"));
		const airGappedTenant = await svcCustom.getTenantById(customOrder.order.tenantId);
		assert.equal(airGappedTenant?.deploymentMode, "air_gapped");
	});

	it("8. InMemory repo enforces idempotency payload match, releases stale androidPackageId, and rejects non-base64url DENTE1 tokens", async () => {
		const svc = new ControlPlaneSaasBillingService({
			silentLogs: true,
			legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG,
		});
		const idemKey = randomUUID();
		await svc.createCheckoutOrder(
			{
				clinicName: "ООО Память Клиник",
				inn: "7707083893",
				contactEmail: "mem@clinic.ru",
				contactPhone: "+79175551234",
				planCode: "solo",
				chairsCount: 2,
				months: 12,
				paymentMethod: "sbp",
				dpaAccepted: true,
				dpaVersion: "152fz-art6-2026.2",
			},
			{ idempotencyKey: idemKey },
		);
		await assert.rejects(
			() =>
				svc.createCheckoutOrder(
					{
						clinicName: "ООО Память Клиник",
						inn: "7707083893",
						contactEmail: "mem@clinic.ru",
						contactPhone: "+79175551234",
						planCode: "clinic",
						chairsCount: 2,
						months: 12,
						paymentMethod: "sbp",
						dpaAccepted: true,
						dpaVersion: "152fz-art6-2026.2",
					},
					{ idempotencyKey: idemKey },
				),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError &&
				err.statusCode === 409 &&
				err.code === "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
		);

		const tenant1 = randomUUID();
		const tenant2 = randomUUID();
		await svc.reserveTenantSlug({
			tenantId: tenant1,
			clinicSlug: "mem-alpha",
			androidPackageId: "ru.dentecrm.mem_old",
			deploymentMode: "cloud_saas",
			relayCellId: "ru-msk-1",
		});
		await svc.reserveTenantSlug({
			tenantId: tenant1,
			clinicSlug: "mem-alpha",
			androidPackageId: "ru.dentecrm.mem_new",
			deploymentMode: "cloud_saas",
			relayCellId: "ru-msk-1",
		});
		// Old androidPackageId MUST now be free for tenant2
		const reassigned = await svc.reserveTenantSlug({
			tenantId: tenant2,
			clinicSlug: "mem-beta",
			androidPackageId: "ru.dentecrm.mem_old",
			deploymentMode: "cloud_saas",
			relayCellId: "ru-msk-1",
		});
		assert.equal(reassigned.androidPackageId, "ru.dentecrm.mem_old");

		const keys = generateEd25519Pair();
		const validV1 = issueLicenseTokenV1Legacy(
			{
				tenantId: tenant1,
				orderId: randomUUID(),
				clinicName: "ООО Легаси",
				inn: "7707083893",
				planCode: "solo",
				chairsLimit: 2,
				issuedAt: "2026-01-01T00:00:00.000Z",
				expiresAt: "2027-01-01T00:00:00.000Z",
			},
			keys.privateKeyPem,
		);
		assert.ok(verifyEd25519SaasLicenseAny(validV1, keys.publicKeyPem));
		assert.equal(verifyEd25519SaasLicenseAny(`${validV1}!`, keys.publicKeyPem), null);

		// F-08: Early renewal MUST extend from existing expiresAt rather than burning remaining paid months
		const order1 = await svc.createCheckoutOrder({
			clinicName: "ООО Ранее Продление",
			inn: "7707083893",
			contactEmail: "renew@clinic.ru",
			contactPhone: "+79175551234",
			planCode: "solo",
			chairsCount: 2,
			months: 6,
			paymentMethod: "sbp",
			dpaAccepted: true,
			dpaVersion: "152fz-art6-2026.2",
		});
		const paid1 = await svc.confirmOrderPaidAndIssueLicense(order1.order.id, keys.privateKeyPem);
		assert.ok(paid1.licenseToken);
		const verified1 = verifyLicenseTokenV2(paid1.licenseToken, keys.publicKeyPem);
		assert.equal(verified1.ok, true);
		const order2 = await svc.createCheckoutOrder(
			{
				clinicName: "ООО Ранее Продление",
				inn: "7707083893",
				contactEmail: "renew@clinic.ru",
				contactPhone: "+79175551234",
				planCode: "solo",
				chairsCount: 2,
				months: 12,
				paymentMethod: "sbp",
				dpaAccepted: true,
				dpaVersion: "152fz-art6-2026.2",
			},
			{ existingTenantId: order1.order.tenantId },
		);
		const paid2 = await svc.confirmOrderPaidAndIssueLicense(order2.order.id, keys.privateKeyPem);
		assert.ok(paid2.licenseToken);
		const verified2 = verifyLicenseTokenV2(paid2.licenseToken, keys.publicKeyPem);
		assert.equal(verified2.ok, true);
		if (verified1.ok && verified2.ok) {
			const diffMs = Date.parse(verified2.claims.expiresAt) - Date.parse(verified1.claims.expiresAt);
			assert.ok(
				diffMs >= 360 * 24 * 60 * 60 * 1000 && diffMs <= 370 * 24 * 60 * 60 * 1000,
				`Expected early renewal to add 12 full months on top of first expiry, got diffMs=${diffMs}`,
			);
		}
		// F-08 negative: unknown existingTenantId fails closed with 404 TENANT_NOT_FOUND
		await assert.rejects(
			() =>
				svc.createCheckoutOrder(
					{
						clinicName: "ООО Чужое Продление",
						inn: "7707083893",
						contactEmail: "renew@clinic.ru",
						contactPhone: "+79175551234",
						planCode: "solo",
						chairsCount: 2,
						months: 12,
						paymentMethod: "sbp",
						dpaAccepted: true,
						dpaVersion: "152fz-art6-2026.2",
					},
					{ existingTenantId: randomUUID() },
				),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.statusCode === 404 && err.code === "TENANT_NOT_FOUND",
		);
		// F-09: SSOT canary kill-switch threshold matches @dental/shared/release (200 bps = 2%)
		assert.equal(DEFAULT_CANARY_ROLLBACK_THRESHOLD_BPS, 200);
	});
});
