import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	applyControlPlaneBaselineDdl,
	computeGraceUntilIso,
	ControlPlaneBillingError,
	ControlPlaneConfigError,
	ControlPlaneSaasBillingService,
	createControlPlanePool,
	createControlPlaneRepository,
	DEFAULT_LOCAL_TRUSTED_PROXY_CIDRS,
	getPlanEntitlements,
	issueLicenseTokenV2,
	LICENSE_GRACE_PERIOD_DAYS,
	loadControlPlaneBaselineDdlSql,
	parseTrustedProxyCidrsFromEnv,
	PgControlPlaneRepository,
	resolveClientIpWithTrustedProxies,
	verifyLicenseTokenV2,
	type ControlPlanePgPool,
} from "../index.js";

function generateEd25519Pair(): { readonly publicKeyPem: string; readonly privateKeyPem: string } {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return { publicKeyPem: String(publicKey), privateKeyPem: String(privateKey) };
}

function resolvePg18TestDatabaseUrl(): string {
	const fromEnv = process.env.CONTROL_PLANE_DATABASE_URL ?? process.env.DATABASE_URL;
	if (fromEnv && fromEnv.trim().length > 0) {
		return fromEnv.trim();
	}
	const candidates = [
		resolve(process.cwd(), ".env"),
		resolve(process.cwd(), "../../.env"),
	];
	for (const filePath of candidates) {
		if (!existsSync(filePath)) continue;
		const content = readFileSync(filePath, "utf8");
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (line.startsWith("CONTROL_PLANE_DATABASE_URL=")) {
				return line.slice("CONTROL_PLANE_DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
			if (line.startsWith("DATABASE_URL=")) {
				return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
		}
	}
	throw new Error("PG18 DATABASE_URL / CONTROL_PLANE_DATABASE_URL not found for 6G test");
}

function readPgCode(err: unknown): string | null {
	if (typeof err !== "object" || err === null) return null;
	const code = Reflect.get(err, "code");
	return typeof code === "string" ? code : null;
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

describe("MINE-40B / H-55: Zero-PHI PG18 Control Plane, LicenseTokenV2 & Anti-Spoof Rate-Limit (6G)", () => {
	const dbUrl = resolvePg18TestDatabaseUrl();
	const testSchema = `cp_test_${randomBytes(4).toString("hex")}`;
	let adminPool: ControlPlanePgPool;

	before(async () => {
		adminPool = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: testSchema,
			maxConnections: 4,
		});
		// Apply baseline DDL TWICE to prove 100% idempotency on real PostgreSQL 18
		await applyControlPlaneBaselineDdl(adminPool, { schemaName: testSchema });
		await applyControlPlaneBaselineDdl(adminPool, { schemaName: testSchema });
	});

	after(async () => {
		if (adminPool) {
			await adminPool.query(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
			await adminPool.end();
		}
	});

	it("1. PG18 baseline DDL is Zero-PHI, idempotent x2, uses native uuidv7(), BIGINT, and 100% ON DELETE RESTRICT (23503)", async () => {
		const ddlSql = await loadControlPlaneBaselineDdlSql();
		assert.ok(!ddlSql.toLowerCase().includes("on delete cascade"), "DDL must contain zero ON DELETE CASCADE");
		assert.ok(!ddlSql.toLowerCase().includes("patients"), "Zero-PHI DDL must never reference patients");
		assert.ok(!ddlSql.toLowerCase().includes("diagnosis"), "Zero-PHI DDL must never reference diagnosis");
		assert.ok(ddlSql.includes("DEFAULT uuidv7()"), "DDL must use PG18 native uuidv7()");

		// Verify all 11 tables exist in isolated PG18 schema
		const tablesRes = await adminPool.query(
			`SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name`,
			[testSchema],
		);
		const tableNames = tablesRes.rows.map((r) => String(Reflect.get(r, "table_name")));
		for (const expectedTable of [
			"b2b_clinic_referrals",
			"clinic_mobile_apps_global",
			"control_plane_plans",
			"control_plane_subscriptions",
			"control_plane_tenants",
			"fleet_nodes_global",
			"legal_dpa_acceptances",
			"license_tokens_v2",
			"partner_payouts",
			"trade_in_credits",
			"website_checkout_orders",
		]) {
			assert.ok(tableNames.includes(expectedTable), `Missing table ${expectedTable} in PG18`);
		}

		// Verify EVERY foreign key constraint in pg_constraint uses ON DELETE RESTRICT ('r') and ZERO CASCADE ('c')
		const fkRes = await adminPool.query(
			`SELECT conname, confdeltype
			FROM pg_constraint c
			JOIN pg_namespace n ON n.oid = c.connamespace
			WHERE n.nspname = $1 AND c.contype = 'f'`,
			[testSchema],
		);
		assert.ok(fkRes.rows.length >= 12, `Expected >= 12 FK constraints, got ${fkRes.rows.length}`);
		for (const row of fkRes.rows) {
			const conname = String(Reflect.get(row, "conname"));
			const delType = String(Reflect.get(row, "confdeltype"));
			assert.equal(delType, "r", `FK ${conname} must have confdeltype='r' (RESTRICT), got '${delType}'`);
		}
	});

	it("2. Persists partner, order, 152-FZ DPA, Trade-In, LicenseTokenV2 & payout across service restart + enforces RESTRICT (23503)", async () => {
		const keys = generateEd25519Pair();
		const orderIdemKey = randomUUID();
		const payoutIdemKey = randomUUID();

		// Instance #1 (first lifecycle before simulated process restart)
		const svc1 = new ControlPlaneSaasBillingService({
			connectionString: dbUrl,
			schemaName: testSchema,
			isProduction: true,
			silentLogs: true,
			defaultLicenseKeyId: "cp-key-2026-a",
			legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG,
		});

		const partner = await svc1.registerPartner({
			partnerCode: "PG18_PARTNER",
			partnerName: "ООО ДентПартнёр ПГ18",
			partnerInn: "7707083893",
		});
		// PG18 native uuidv7() sets version nibble (char index 14) to '7'
		assert.equal(partner.id.charAt(14), "7", `Partner ID must be UUIDv7, got ${partner.id}`);

		// Duplicate partner code -> 409 PARTNER_ALREADY_EXISTS
		await assert.rejects(
			() =>
				svc1.registerPartner({
					partnerCode: "PG18_PARTNER",
					partnerName: "Дубль",
					partnerInn: "7707083893",
				}),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError &&
				err.statusCode === 409 &&
				err.code === "PARTNER_ALREADY_EXISTS",
		);

		const created = await svc1.createCheckoutOrder(
			{
				clinicName: "ООО Клиника Рестарт",
				inn: "7700000016",
				contactEmail: "owner@restart-clinic.ru",
				contactPhone: "+79175551234",
				planCode: "clinic",
				chairsCount: 6,
				months: 12,
				paymentMethod: "trade_in",
				referralCode: "PG18_PARTNER",
				tradeInSourceCrm: "IDENT",
				tradeInProofRef: "CONTRACT-2026-42",
				dpaAccepted: true,
				dpaVersion: "152fz-art6-2026.2",
			},
			{
				clientIp: "198.51.100.44",
				idempotencyKey: orderIdemKey,
				tradeInVerified: true,
			},
		);
		assert.equal(created.order.id.charAt(14), "7", `Order ID must be UUIDv7, got ${created.order.id}`);
		assert.equal(created.order.grossAmountKopecks, 9_588_000);
		assert.equal(created.order.tradeInDiscountKopecks, 1_917_600);
		assert.equal(created.order.netAmountKopecks, 7_670_400);
		assert.equal(created.order.partnerRewardKopecks, 1_534_080);
		assert.equal(created.dpa.legalBasis, "152-ФЗ ч. 3 ст. 6");
		assert.equal(created.dpa.dpaTextSha256.length, 64);

		// Idempotent replay with same key returns same order without duplicate row
		const replayed = await svc1.createCheckoutOrder(
			{
				clinicName: "ООО Клиника Рестарт",
				inn: "7700000016",
				contactEmail: "owner@restart-clinic.ru",
				contactPhone: "+79175551234",
				planCode: "clinic",
				chairsCount: 6,
				months: 12,
				paymentMethod: "trade_in",
				referralCode: "PG18_PARTNER",
				tradeInSourceCrm: "IDENT",
				tradeInProofRef: "CONTRACT-2026-42",
				dpaAccepted: true,
				dpaVersion: "152fz-art6-2026.2",
			},
			{
				clientIp: "198.51.100.44",
				idempotencyKey: orderIdemKey,
				tradeInVerified: true,
			},
		);
		assert.equal(replayed.order.id, created.order.id);
		assert.equal(replayed.idempotentReplay, true);

		const paidOrder = await svc1.confirmOrderPaidAndIssueLicense(
			created.order.id,
			keys.privateKeyPem,
		);
		assert.equal(paidOrder.status, "paid");
		assert.ok(paidOrder.licenseToken?.startsWith("DENTE2."));

		// Partner partial payout with idempotency key + overdraft protection
		const payout = await svc1.requestPartnerPayout(
			"PG18_PARTNER",
			{ amountKopecks: 500_000, bankBik: "044525225", accountLast4: "8899" },
			{ idempotencyKey: payoutIdemKey },
		);
		const payoutReplay = await svc1.requestPartnerPayout(
			"PG18_PARTNER",
			{ amountKopecks: 500_000, bankBik: "044525225", accountLast4: "8899" },
			{ idempotencyKey: payoutIdemKey },
		);
		assert.equal(payoutReplay.id, payout.id);

		await assert.rejects(
			() =>
				svc1.requestPartnerPayout("PG18_PARTNER", {
					amountKopecks: 1_500_000,
					bankBik: "044525225",
					accountLast4: "8899",
				}),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError &&
				err.statusCode === 409 &&
				err.code === "INSUFFICIENT_PARTNER_BALANCE",
		);

		// Simulate FULL service restart by closing svc1 & instantiating fresh svc2 + fresh pool
		await svc1.close();

		const pool2 = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: testSchema,
			maxConnections: 4,
		});
		const svc2 = new ControlPlaneSaasBillingService({
			repository: new PgControlPlaneRepository({ pool: pool2, ownsPool: true }),
		});

		try {
			// Verify tokens, order, DPA, Trade-In, LicenseTokenV2 and partner ledger survived restart
			assert.equal(await svc2.verifyOrderReadToken(created.order.id, created.orderAccessToken), true);
			assert.equal(await svc2.verifyOrderReadToken(created.order.id, "dcp_ord_forged"), false);
			assert.equal(await svc2.verifyPartnerReadToken("PG18_PARTNER", partner.partnerAccessToken), true);

			const persistedOrder = await svc2.getOrderById(created.order.id);
			assert.ok(persistedOrder);
			assert.equal(persistedOrder.status, "paid");
			assert.equal(persistedOrder.licenseToken, paidOrder.licenseToken);

			const persistedDpa = await svc2.getDpaByOrderId(created.order.id);
			assert.ok(persistedDpa);
			assert.equal(persistedDpa.dpaVersion, "152fz-art6-2026.2");
			assert.equal(persistedDpa.dpaTextSha256, created.dpa.dpaTextSha256);

			const persistedTradeIn = await svc2.getTradeInByOrderId(created.order.id);
			assert.ok(persistedTradeIn);
			assert.equal(persistedTradeIn.sourceCrm, "IDENT");

			const dash = await svc2.getPartnerDashboard("PG18_PARTNER");
			assert.equal(dash.partner.totalAccruedKopecks, 1_534_080);
			assert.equal(dash.partner.totalPaidKopecks, 500_000);
			assert.equal(dash.availableBalanceKopecks, 1_034_080);
			assert.equal(dash.partner.referredTenantsCount, 1);
			assert.equal(dash.payouts.length, 1);
			assert.equal(dash.payouts[0]?.id, payout.id);

			// Live PG18 RESTRICT FK enforcement: deleting order / partner / tenant MUST fail with 23001 (restrict_violation) or 23503!
			const isRestrictFkError = (err: unknown): boolean => {
				const code = readPgCode(err);
				return code === "23001" || code === "23503";
			};
			await assert.rejects(
				() => pool2.query(`DELETE FROM "website_checkout_orders" WHERE "id" = $1`, [created.order.id]),
				isRestrictFkError,
			);
			await assert.rejects(
				() => pool2.query(`DELETE FROM "b2b_clinic_referrals" WHERE "partner_code" = $1`, ["PG18_PARTNER"]),
				isRestrictFkError,
			);
			await assert.rejects(
				() => pool2.query(`DELETE FROM "control_plane_tenants" WHERE "tenant_id" = $1`, [created.order.tenantId]),
				isRestrictFkError,
			);
		} finally {
			await svc2.close();
		}
	});

	it("3. Atomically reserves clinic_slug & android_package_id in PG18 and returns 409 SLUG_ALREADY_TAKEN with free suggestions", async () => {
		const svc = new ControlPlaneSaasBillingService({
			connectionString: dbUrl,
			schemaName: testSchema,
			isProduction: true,
			silentLogs: true,
		});
		try {
			const tenantA = randomUUID();
			const tenantB = randomUUID();
			const tenantC = randomUUID();

			const first = await svc.reserveTenantSlug({
				tenantId: tenantA,
				clinicSlug: "stom-alfa",
				androidPackageId: "ru.dentecrm.stom_alfa",
				appDisplayName: "Стоматология Альфа",
				deploymentMode: "desktop_relay",
				relayCellId: "ru-msk-1",
			});
			assert.equal(first.clinicSlug, "stom-alfa");
			assert.equal(first.androidPackageId, "ru.dentecrm.stom_alfa");

			// Collision by Tenant B -> 409 SLUG_ALREADY_TAKEN with available suggestions
			let capturedDetails: Readonly<Record<string, unknown>> | undefined;
			await assert.rejects(
				() =>
					svc.reserveTenantSlug({
						tenantId: tenantB,
						clinicSlug: "stom-alfa",
						deploymentMode: "cloud_saas",
						relayCellId: "ru-msk-1",
					}),
				(err: unknown) => {
					if (err instanceof ControlPlaneBillingError) {
						capturedDetails = err.details;
						return err.statusCode === 409 && err.code === "SLUG_ALREADY_TAKEN";
					}
					return false;
				},
			);
			const suggested1 = capturedDetails ? Reflect.get(capturedDetails, "suggestedSlugs") : undefined;
			assert.ok(Array.isArray(suggested1));
			assert.ok(suggested1.includes("stom-alfa-2"));
			assert.ok(suggested1.includes("stom-alfa-clinic"));

			// Tenant B takes suggested "stom-alfa-2"
			const second = await svc.reserveTenantSlug({
				tenantId: tenantB,
				clinicSlug: "stom-alfa-2",
				deploymentMode: "cloud_saas",
				relayCellId: "ru-msk-1",
			});
			assert.equal(second.clinicSlug, "stom-alfa-2");

			// Tenant C collides on "stom-alfa" -> suggestions must exclude already taken "stom-alfa-2"
			let capturedDetails2: Readonly<Record<string, unknown>> | undefined;
			await assert.rejects(
				() =>
					svc.reserveTenantSlug({
						tenantId: tenantC,
						clinicSlug: "stom-alfa",
						deploymentMode: "cloud_saas",
						relayCellId: "ru-msk-1",
					}),
				(err: unknown) => {
					if (err instanceof ControlPlaneBillingError) {
						capturedDetails2 = err.details;
						return err.statusCode === 409 && err.code === "SLUG_ALREADY_TAKEN";
					}
					return false;
				},
			);
			const suggested2 = capturedDetails2 ? Reflect.get(capturedDetails2, "suggestedSlugs") : undefined;
			assert.ok(Array.isArray(suggested2));
			assert.ok(!suggested2.includes("stom-alfa-2"), "Taken suggestion must not be offered");
			assert.ok(suggested2.includes("stom-alfa-clinic"));

			// Fleet node heartbeat upsert in PG18
			const node = await svc.upsertFleetNodeHeartbeat({
				tenantId: tenantA,
				nodeFingerprint: "hw-fp-clinic-alfa-001",
				appVersion: "2.4.0",
				pgVersion: "18.4",
				ramTier: "potato",
				lastDrDrillStatus: "ok",
			});
			assert.equal(node.ramTier, "potato");
			assert.equal(node.appVersion, "2.4.0");
		} finally {
			await svc.close();
		}
	});

	it("4. Signs and verifies Ed25519 LicenseTokenV2 offline with KeyRing (kid), +14d graceUntil, monthlyAiTokenQuota & 323-FZ guarantee", () => {
		const oldKeys = generateEd25519Pair();
		const activeKeys = generateEd25519Pair();
		const keyRing = {
			"cp-2026-q1": oldKeys.publicKeyPem,
			"cp-2026-q4": activeKeys.publicKeyPem,
		};

		const issuedAt = "2026-01-01T00:00:00.000Z";
		const expiresAt = "2027-01-01T00:00:00.000Z";
		const graceUntil = computeGraceUntilIso(expiresAt, LICENSE_GRACE_PERIOD_DAYS);
		assert.equal(
			Date.parse(graceUntil) - Date.parse(expiresAt),
			14 * 24 * 60 * 60 * 1000,
		);

		const entitlements = getPlanEntitlements("network");
		const token = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-2026-q4",
				tenantId: randomUUID(),
				orderId: randomUUID(),
				clinicName: "Сеть Клиник Тест",
				inn: "7707083893",
				planCode: "network",
				chairsLimit: 18,
				issuedAt,
				expiresAt,
				graceUntil,
				features: entitlements.features,
				monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
			},
			activeKeys.privateKeyPem,
		);
		assert.ok(token.startsWith("DENTE2."));

		// Active window
		const activeRes = verifyLicenseTokenV2(token, keyRing, {
			now: new Date("2026-06-15T12:00:00.000Z"),
		});
		assert.equal(activeRes.ok, true);
		if (activeRes.ok) {
			assert.equal(activeRes.status, "active");
			assert.equal(activeRes.cloudAiAllowed, true);
			assert.equal(activeRes.readExportAlwaysAllowed, true);
			assert.equal(activeRes.claims.kid, "cp-2026-q4");
			assert.equal(activeRes.claims.monthlyAiTokenQuota, 25_000_000);
		}

		// Inside +14 day grace period (expiresAt + 7 days)
		const graceRes = verifyLicenseTokenV2(token, keyRing, {
			now: new Date("2027-01-08T00:00:00.000Z"),
		});
		assert.equal(graceRes.ok, true);
		if (graceRes.ok) {
			assert.equal(graceRes.status, "grace");
			assert.equal(graceRes.cloudAiAllowed, true);
			assert.equal(graceRes.readExportAlwaysAllowed, true);
		}

		// Past grace period: cloud AI pauses, clinical reads/print/cashbox/DENTETB2 NEVER lock (323-FZ / 8e)
		const expiredRes = verifyLicenseTokenV2(token, keyRing, {
			now: new Date("2027-01-20T00:00:00.000Z"),
		});
		assert.equal(expiredRes.ok, true);
		if (expiredRes.ok) {
			assert.equal(expiredRes.status, "expired");
			assert.equal(expiredRes.cloudAiAllowed, false);
			assert.equal(expiredRes.readExportAlwaysAllowed, true);
		}

		// Tampered monthlyAiTokenQuota in payload MUST fail signature check
		const parts = token.split(".");
		const decodedRaw: unknown = JSON.parse(
			Buffer.from(parts[1] ?? "", "base64url").toString("utf8"),
		);
		assert.ok(typeof decodedRaw === "object" && decodedRaw !== null);
		Reflect.set(decodedRaw, "monthlyAiTokenQuota", 999_999_999);
		const tamperedToken = `DENTE2.${Buffer.from(JSON.stringify(decodedRaw), "utf8").toString("base64url")}.${parts[2] ?? ""}`;
		const tamperedRes = verifyLicenseTokenV2(tamperedToken, keyRing);
		assert.equal(tamperedRes.ok, false);
		if (!tamperedRes.ok) {
			assert.equal(tamperedRes.reason, "INVALID_SIGNATURE");
		}

		// Unknown kid in KeyRing MUST fail closed
		const missingKidRes = verifyLicenseTokenV2(token, { "cp-2026-q1": oldKeys.publicKeyPem });
		assert.equal(missingKidRes.ok, false);
		if (!missingKidRes.ok) {
			assert.equal(missingKidRes.reason, "UNKNOWN_KEY_ID");
		}
	});

	it("5. Fails closed in production mode when CONTROL_PLANE_DATABASE_URL is missing (zero silent RAM fallback)", () => {
		assert.throws(
			() =>
				createControlPlaneRepository(
					{
						isProduction: true,
						connectionString: undefined,
						silentLogs: true,
					},
					{},
				),
			(err: unknown) =>
				err instanceof ControlPlaneConfigError &&
				err.code === "CONTROL_PLANE_DATABASE_URL_REQUIRED",
		);
	});

	it("6. Anti-spoof TRUST_PROXY_CIDRS resolves right-most untrusted IP and rejects spoofed X-Forwarded-For", () => {
		// Direct untrusted client attempting XFF spoofing -> MUST ignore XFF
		const spoofedDirect = resolveClientIpWithTrustedProxies(
			{
				socket: { remoteAddress: "203.0.113.50" },
				headers: { "x-forwarded-for": "198.51.100.1", "x-real-ip": "198.51.100.2" },
			},
			["127.0.0.1/32", "::1/128"],
		);
		assert.equal(spoofedDirect, "203.0.113.50");

		// Empty trustedProxyCidrs (default fail-closed) -> MUST ignore XFF even from loopback
		const failClosedLoopback = resolveClientIpWithTrustedProxies(
			{
				socket: { remoteAddress: "127.0.0.1" },
				headers: { "x-forwarded-for": "198.51.100.99" },
			},
			[],
		);
		assert.equal(failClosedLoopback, "127.0.0.1");

		// Trusted Caddy on IPv4-mapped IPv6 ::ffff:127.0.0.1 + internal hop 10.0.0.5 + client spoofed left IP 1.1.1.1
		// MUST pick right-most untrusted IP 198.51.100.77!
		const behindCaddyWithSpoof = resolveClientIpWithTrustedProxies(
			{
				socket: { remoteAddress: "::ffff:127.0.0.1" },
				headers: { "x-forwarded-for": "1.1.1.1, 198.51.100.77, 10.0.0.5" },
			},
			DEFAULT_LOCAL_TRUSTED_PROXY_CIDRS,
		);
		assert.equal(behindCaddyWithSpoof, "198.51.100.77");

		// Env parsing contract
		assert.deepEqual(parseTrustedProxyCidrsFromEnv({}), []);
		assert.deepEqual(
			parseTrustedProxyCidrsFromEnv({ TRUST_PROXY_CIDRS: "127.0.0.1/32, 10.10.0.0/16" }),
			["127.0.0.1/32", "10.10.0.0/16"],
		);
		assert.deepEqual(
			parseTrustedProxyCidrsFromEnv({ CONTROL_PLANE_TRUST_PROXY: "1" }),
			DEFAULT_LOCAL_TRUSTED_PROXY_CIDRS,
		);
	});

	it("7. Rejects idempotency-key payload mismatch (409) on checkout & cross-partner payout, prototype kid bypass & inverted license dates", async () => {
		const keys = generateEd25519Pair();
		const svc = new ControlPlaneSaasBillingService({
			connectionString: dbUrl,
			schemaName: testSchema,
			isProduction: true,
			silentLogs: true,
			legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG,
		});
		try {
			const orderIdemKey = randomUUID();
			await svc.createCheckoutOrder(
				{
					clinicName: "ООО Идемпотент Тест",
					inn: "7700000016",
					contactEmail: "idem@clinic.ru",
					contactPhone: "+79175550011",
					planCode: "solo",
					chairsCount: 2,
					months: 12,
					paymentMethod: "sbp",
					dpaAccepted: true,
					dpaVersion: "152fz-art6-2026.2",
				},
				{ idempotencyKey: orderIdemKey, clientIp: "198.51.100.12" },
			);

			// Reusing same idempotencyKey with altered planCode MUST throw 409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH
			await assert.rejects(
				() =>
					svc.createCheckoutOrder(
						{
							clinicName: "ООО Идемпотент Тест",
							inn: "7700000016",
							contactEmail: "idem@clinic.ru",
							contactPhone: "+79175550011",
							planCode: "network",
							chairsCount: 2,
							months: 12,
							paymentMethod: "sbp",
							dpaAccepted: true,
							dpaVersion: "152fz-art6-2026.2",
						},
						{ idempotencyKey: orderIdemKey, clientIp: "198.51.100.12" },
					),
				(err: unknown) =>
					err instanceof ControlPlaneBillingError &&
					err.statusCode === 409 &&
					err.code === "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
			);

			// Cross-partner payout idempotency key collision MUST throw 409
			await svc.registerPartner({
				partnerCode: "PG18_PARTNER_B",
				partnerName: "ООО Партнёр Б",
				partnerInn: "7707083894",
			});
			const payoutIdemKey = randomUUID();
			await svc.requestPartnerPayout(
				"PG18_PARTNER",
				{ amountKopecks: 100_000, bankBik: "044525225", accountLast4: "8899" },
				{ idempotencyKey: payoutIdemKey },
			);
			await assert.rejects(
				() =>
					svc.requestPartnerPayout(
						"PG18_PARTNER_B",
						{ amountKopecks: 100_000, bankBik: "044525225", accountLast4: "8899" },
						{ idempotencyKey: payoutIdemKey },
					),
				(err: unknown) =>
					err instanceof ControlPlaneBillingError &&
					err.statusCode === 409 &&
					err.code === "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
			);

			// Prototype property names as kid MUST return UNKNOWN_KEY_ID
			for (const protoKid of ["toString", "constructor", "__proto__"]) {
				const protoToken = issueLicenseTokenV2(
					{
						schemaVersion: 2,
						kid: protoKid,
						tenantId: randomUUID(),
						orderId: randomUUID(),
						clinicName: "ООО Прототип",
						inn: "7707083893",
						planCode: "solo",
						chairsLimit: 2,
						issuedAt: "2026-01-01T00:00:00.000Z",
						expiresAt: "2027-01-01T00:00:00.000Z",
						graceUntil: "2027-01-15T00:00:00.000Z",
						features: ["ai_cloud"],
						monthlyAiTokenQuota: 1_000_000,
					},
					keys.privateKeyPem,
				);
				const protoRes = verifyLicenseTokenV2(protoToken, { "real-kid": keys.publicKeyPem });
				assert.equal(protoRes.ok, false);
				if (!protoRes.ok) {
					assert.equal(protoRes.reason, "UNKNOWN_KEY_ID");
				}
			}

			// Inverted issuedAt > expiresAt MUST return INVALID_CLAIMS
			const invertedToken = issueLicenseTokenV2(
				{
					schemaVersion: 2,
					kid: "real-kid",
					tenantId: randomUUID(),
					orderId: randomUUID(),
					clinicName: "ООО Инверсия",
					inn: "7707083893",
					planCode: "solo",
					chairsLimit: 2,
					issuedAt: "2027-02-01T00:00:00.000Z",
					expiresAt: "2027-01-01T00:00:00.000Z",
					graceUntil: "2027-01-15T00:00:00.000Z",
					features: ["ai_cloud"],
					monthlyAiTokenQuota: 1_000_000,
				},
				keys.privateKeyPem,
			);
			const invertedRes = verifyLicenseTokenV2(invertedToken, { "real-kid": keys.publicKeyPem });
			assert.equal(invertedRes.ok, false);
			if (!invertedRes.ok) {
				assert.equal(invertedRes.reason, "INVALID_CLAIMS");
			}

			// F-08: PG18 early renewal preserves remaining paid period across subscription row & signed DENTE2 token
			const order1 = await svc.createCheckoutOrder({
				clinicName: "ООО ПГ18 Ранее Продление",
				inn: "7707083893",
				contactEmail: "pg18-renew@clinic.ru",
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
			const v1 = verifyLicenseTokenV2(paid1.licenseToken, keys.publicKeyPem);
			assert.equal(v1.ok, true);

			const order2 = await svc.createCheckoutOrder(
				{
					clinicName: "ООО ПГ18 Ранее Продление",
					inn: "7707083893",
					contactEmail: "pg18-renew@clinic.ru",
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
			const v2 = verifyLicenseTokenV2(paid2.licenseToken, keys.publicKeyPem);
			assert.equal(v2.ok, true);
			if (v1.ok && v2.ok) {
				const diffMs = Date.parse(v2.claims.expiresAt) - Date.parse(v1.claims.expiresAt);
				assert.ok(
					diffMs >= 360 * 24 * 60 * 60 * 1000 && diffMs <= 370 * 24 * 60 * 60 * 1000,
					`Expected PG18 early renewal to extend by 12 months from prior expiry, got diffMs=${diffMs}`,
				);
			}
			const verifyPool = createControlPlanePool({
				connectionString: dbUrl,
				schemaName: testSchema,
				maxConnections: 2,
			});
			try {
				const subRowRes = await verifyPool.query(
					`SELECT "starts_at", "expires_at" FROM "control_plane_subscriptions" WHERE "tenant_id" = $1`,
					[order1.order.tenantId],
				);
				const subRow = subRowRes.rows[0];
				assert.ok(subRow && v1.ok && v2.ok);
				const dbStartsMs = Date.parse(String(Reflect.get(subRow, "starts_at")));
				const firstIssuedMs = Date.parse(v1.claims.issuedAt);
				assert.ok(
					Math.abs(dbStartsMs - firstIssuedMs) <= 1000,
					`Expected PG18 starts_at (${dbStartsMs}) to stay at first issuedAt (${firstIssuedMs})`,
				);
				// PostgreSQL timestamptz may round/truncate microseconds to whole seconds on driver/schema serialization; check exact match within 1s
				const dbExpiresMs = Date.parse(String(Reflect.get(subRow, "expires_at")));
				const tokenExpiresMs = Date.parse(v2.claims.expiresAt);
				assert.ok(
					Math.abs(dbExpiresMs - tokenExpiresMs) <= 1000,
					`Expected PG18 expires_at (${dbExpiresMs}) to match DENTE2 expiresAt (${tokenExpiresMs})`,
				);
			} finally {
				await verifyPool.end();
			}
		} finally {
			await svc.close();
		}
	});
});
