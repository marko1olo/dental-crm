import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	ALLOWED_RELAY_ROUTES,
	createCloudRelayServer,
	evaluateRelayRouteAccess,
	generateEd25519KeyPair,
	getControlPlaneDdlSql,
	isRouteAllowedForRelay,
	loadCloudRelayServerConfigFromEnv,
	signBytesEd25519,
	verifyEd25519SaasLicense,
	type CloudRelayServer,
} from "../src/index.js";

function getField(obj: unknown, key: string): unknown {
	if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return undefined;
	return Reflect.get(obj, key);
}

describe("Cloud Relay §9.2 White-Label Routes & Zero-PHI Control Plane SaaS Billing", () => {
	const adminSecret = "test-control-plane-admin-secret-32chars";
	const licenseKeys = generateEd25519KeyPair();
	// Fail-closed (S5-P1): node keys must be pinned in config, not accepted from the body.
	const nodeKeysA = generateEd25519KeyPair();
	const nodeKeysB = generateEd25519KeyPair();
	const tenantA = randomUUID();
	const tenantB = randomUUID();
	let server: CloudRelayServer;
	let baseUrl: string;

	before(async () => {
		server = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			silentLogs: true,
			controlPlaneAllowInMemory: true,
			controlPlaneAdminSecret: adminSecret,
			saasLicensePrivateKeyPem: licenseKeys.privateKeyPem,
			controlPlaneLegalOperatorConfig: {
				fullName: "ООО «Тест Оператор»",
				inn: "7707083893",
				ogrn: "1027700132195",
				legalAddress: "123456, г. Москва, ул. Тестовая, д. 1",
				privacyEmail: "privacy@dentecrm.test",
				rknRegistryNumber: "77-00-000001",
				publishedDate: "2026-01-01",
			},
			clinicPublicKeys: {
				[tenantA]: nodeKeysA.publicKeyPem,
				[tenantB]: nodeKeysB.publicKeyPem,
			},
		});
		const info = await server.start();
		baseUrl = `http://127.0.0.1:${info.port}`;
	});

	after(async () => {
		await server.stop();
	});

	it("allows §9.2 white-label PWA, push, demo, checkout & partner routes while denying bare /api/portal and /api/settings", () => {
		assert.ok(ALLOWED_RELAY_ROUTES.some((r) => r.path === "/api/demo"));
		assert.ok(ALLOWED_RELAY_ROUTES.some((r) => r.path === "/api/checkout"));
		assert.ok(ALLOWED_RELAY_ROUTES.some((r) => r.path === "/api/partner"));

		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/manifest.webmanifest"), true);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/icon-180.png"), true);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/icon-512-maskable.png"), true);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/get-app"), true);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/push/subscribe"), true);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/push/unsubscribe"), true);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/ortho/checkins"), true);
		assert.equal(isRouteAllowedForRelay("/api/public/portal/tok123/push-subscribe"), true);
		assert.equal(isRouteAllowedForRelay("/api/demo/ephemeral-session"), true);
		assert.equal(isRouteAllowedForRelay("/api/max/webhook"), true);
		assert.equal(isRouteAllowedForRelay("/api/vk/webhook"), true);
		assert.equal(isRouteAllowedForRelay("/api/integrations/sberhealth/slots"), true);

		// Fail-closed guards MUST hold
		assert.equal(isRouteAllowedForRelay("/api/portal"), false);
		assert.equal(isRouteAllowedForRelay("/api/portal/stom-alfa/secret-admin"), false);
		assert.equal(isRouteAllowedForRelay("/api/portal/../settings/backup"), false);
		assert.equal(isRouteAllowedForRelay("/api/settings/mobile-app"), false);

		const deniedStaff = evaluateRelayRouteAccess({
			targetUrl: "/api/settings/mobile-app",
			remoteStaffAccessEnabled: false,
			hasEd25519Identity: false,
			hasStaffBearerAuth: false,
			hasTwoFactorHeader: false,
		});
		assert.equal(deniedStaff.allowed, false);
		assert.equal(deniedStaff.statusCode, 403);
	});

	it("keeps Zero-PHI control-plane DDL isolated and processes partner 20% + Trade-In + 152-FZ DPA + Ed25519 license", async () => {
		const CONTROL_PLANE_DDL_SQL = getControlPlaneDdlSql();
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("website_checkout_orders"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("b2b_clinic_referrals"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("legal_dpa_acceptances"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("trade_in_credits"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("partner_payouts"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("control_plane_tenants"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("fleet_nodes_global"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("license_tokens_v2"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("DEFAULT uuidv7()"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("ON DELETE RESTRICT"));
		assert.ok(!CONTROL_PLANE_DDL_SQL.includes("ON DELETE CASCADE"));
		assert.ok(!CONTROL_PLANE_DDL_SQL.includes("patients"));
		assert.ok(!CONTROL_PLANE_DDL_SQL.includes("diagnosis"));

		// 1. Register B2B referral partner (20% = 2000 bps)
		const partnerRes = await fetch(`${baseUrl}/api/control-plane/partner/register`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				partnerCode: "DENTPRO20",
				partnerName: "ДентПро Партнёр",
				partnerInn: "7707083893",
			}),
		});
		assert.equal(partnerRes.status, 201);
		const partnerRegJson: unknown = await partnerRes.json();
		const partnerAccessToken = String(getField(getField(partnerRegJson, "data"), "partnerAccessToken"));
		assert.ok(partnerAccessToken.startsWith("dcp_part_"));

		// 2. Create Trade-In SaaS Checkout with 152-FZ Art. 6 DPA acceptance
		const checkoutRes = await fetch(`${baseUrl}/api/control-plane/checkout`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				clinicName: "ООО Смайл Плюс",
				inn: "7700000016",
				contactEmail: "director@smileplus.ru",
				contactPhone: "+79170001122",
				planCode: "clinic",
				chairsCount: 6,
				months: 12,
				paymentMethod: "trade_in",
				referralCode: "DENTPRO20",
				tradeInSourceCrm: "IDENT",
				tradeInProofRef: "INV-2026-0891",
				dpaAccepted: true,
			}),
		});
		assert.equal(checkoutRes.status, 201);
		const checkoutJson: unknown = await checkoutRes.json();
		const data = getField(checkoutJson, "data");
		const order = getField(data, "order");
		const orderAccessToken = String(getField(data, "orderAccessToken"));
		assert.ok(orderAccessToken.startsWith("dcp_ord_"));
		const dpa = getField(data, "dpa");
		const tradeIn = getField(data, "tradeIn");

		const orderId = String(getField(order, "id"));

		// IDOR check: unauthenticated GET must return 403, valid access token returns 200
		const idorOrderRes = await fetch(`${baseUrl}/api/control-plane/checkout/${orderId}`);
		assert.equal(idorOrderRes.status, 403);
		const authOrderRes = await fetch(`${baseUrl}/api/control-plane/checkout/${orderId}`, {
			headers: { "x-control-plane-access-token": orderAccessToken },
		});
		assert.equal(authOrderRes.status, 200);

		const idorPartnerRes = await fetch(`${baseUrl}/api/control-plane/partner/DENTPRO20`);
		assert.equal(idorPartnerRes.status, 403);
		const authPartnerRes = await fetch(`${baseUrl}/api/control-plane/partner/DENTPRO20`, {
			headers: { "x-control-plane-access-token": partnerAccessToken },
		});
		assert.equal(authPartnerRes.status, 200);
		const gross = Number(getField(order, "grossAmountKopecks"));
		const tradeInDiscount = Number(getField(order, "tradeInDiscountKopecks"));
		const net = Number(getField(order, "netAmountKopecks"));
		const reward = Number(getField(order, "partnerRewardKopecks"));

		// Clinic base (790_000) + 1 extra chair (150_000) = 940_000 * 12 = 11_280_000 -> -15% annual = 9_588_000
		// Unverified Trade-In claim MUST keep tradeInDiscountKopecks = 0 (fail-closed 0-DDL guard)
		assert.equal(gross, 9_588_000);
		assert.equal(tradeInDiscount, 0);
		assert.equal(net, gross);
		assert.equal(reward, Math.floor((net * 2000) / 10_000));
		assert.equal(getField(dpa, "legalBasis"), "152-ФЗ ч. 3 ст. 6");
		assert.equal(getField(tradeIn, "sourceCrm"), "IDENT");
		assert.equal(getField(tradeIn, "discountKopecks"), 0);

		// 3. Admin confirmation fail-closed without header
		const unauthConfirm = await fetch(
			`${baseUrl}/api/control-plane/checkout/${orderId}/confirm`,
			{ method: "POST" },
		);
		assert.equal(unauthConfirm.status, 403);

		// 4. Confirm payment & issue Ed25519 license
		const confirmRes = await fetch(
			`${baseUrl}/api/control-plane/checkout/${orderId}/confirm`,
			{
				method: "POST",
				headers: { "x-control-plane-admin-secret": adminSecret },
			},
		);
		assert.equal(confirmRes.status, 200);
		const confirmJson: unknown = await confirmRes.json();
		const paidOrder = getField(confirmJson, "data");
		const licenseToken = String(getField(paidOrder, "licenseToken"));
		assert.ok(licenseToken.startsWith("DENTE2."));

		const verifiedClaims = verifyEd25519SaasLicense(
			licenseToken,
			licenseKeys.publicKeyPem,
		);
		assert.ok(verifiedClaims);
		assert.equal(verifiedClaims.orderId, orderId);
		assert.equal(verifiedClaims.inn, "7700000016");
		assert.equal(verifiedClaims.chairsLimit, 6);
		assert.ok("schemaVersion" in verifiedClaims && verifiedClaims.schemaVersion === 2);
		assert.equal(verifiedClaims.monthlyAiTokenQuota, 5_000_000);
		assert.ok(Date.parse(verifiedClaims.graceUntil) > Date.parse(verifiedClaims.expiresAt));

		// 5. Partner payout request
		const payoutRes = await fetch(`${baseUrl}/api/control-plane/partner/DENTPRO20/payout`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": adminSecret,
			},
			body: JSON.stringify({
				amountKopecks: reward,
				bankBik: "044525225",
				accountLast4: "4321",
			}),
		});
		assert.equal(payoutRes.status, 201);
		const payoutJson: unknown = await payoutRes.json();
		assert.equal(getField(getField(payoutJson, "data"), "accountMasked"), "****4321");
	});

	it("enforces anti-spoof TRUST_PROXY_CIDRS rate-limit: ignores forged X-Forwarded-For without trust, isolates clinics behind Caddy", async () => {
		// Server A: NO trusted proxies -> forged X-Forwarded-For MUST NOT bypass rate limit
		const untrustedServer = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			silentLogs: true,
			controlPlaneAllowInMemory: true,
			trustedProxyCidrs: [],
			controlPlaneRateLimitPerMinute: 2,
		});
		const infoA = await untrustedServer.start();
		const urlA = `http://127.0.0.1:${infoA.port}`;
		try {
			for (let i = 1; i <= 2; i += 1) {
				const res = await fetch(`${urlA}/api/control-plane/partner/register`, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"x-forwarded-for": `198.51.100.${i}`,
					},
					body: JSON.stringify({
						partnerCode: `UNTRUSTED_${i}`,
						partnerName: `Партнёр ${i}`,
						partnerInn: "7707083893",
					}),
				});
				assert.equal(res.status, 201);
			}
			// 3rd request spoofs another X-Forwarded-For IP -> MUST still hit 429 on socket 127.0.0.1!
			const blocked = await fetch(`${urlA}/api/control-plane/partner/register`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": "198.51.100.99",
				},
				body: JSON.stringify({
					partnerCode: "UNTRUSTED_3",
					partnerName: "Партнёр 3",
					partnerInn: "7707083893",
				}),
			});
			assert.equal(blocked.status, 429);
		} finally {
			await untrustedServer.stop();
		}

		// Server B: Trusts Caddy on 127.0.0.1/32 -> distinct clinics get separate rate-limit buckets,
		// and prepending a fake left IP in X-Forwarded-For CANNOT bypass the right-most untrusted client bucket!
		const trustedServer = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			silentLogs: true,
			controlPlaneAllowInMemory: true,
			trustedProxyCidrs: ["127.0.0.1/32", "::1/128"],
			controlPlaneRateLimitPerMinute: 2,
		});
		const infoB = await trustedServer.start();
		const urlB = `http://127.0.0.1:${infoB.port}`;
		try {
			// Clinic A consumes its 2-request bucket
			for (let i = 1; i <= 2; i += 1) {
				const res = await fetch(`${urlB}/api/control-plane/partner/register`, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"x-forwarded-for": "198.51.100.10",
					},
					body: JSON.stringify({
						partnerCode: `CLINICA_${i}`,
						partnerName: `Клиника А ${i}`,
						partnerInn: "7707083893",
					}),
				});
				assert.equal(res.status, 201);
			}
			// Clinic A tries to spoof left-most XFF -> right-most untrusted IP is still 198.51.100.10 -> 429!
			const spoofAttempt = await fetch(`${urlB}/api/control-plane/partner/register`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": "9.9.9.9, 198.51.100.10",
				},
				body: JSON.stringify({
					partnerCode: "CLINICA_SPOOF",
					partnerName: "Спуф",
					partnerInn: "7707083893",
				}),
			});
			assert.equal(spoofAttempt.status, 429);

			// Clinic B (198.51.100.20) behind the SAME Caddy 127.0.0.1 gets its own clean bucket -> 201!
			const clinicBRes = await fetch(`${urlB}/api/control-plane/partner/register`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": "198.51.100.20",
				},
				body: JSON.stringify({
					partnerCode: "CLINICB_1",
					partnerName: "Клиника Б",
					partnerInn: "7707083893",
				}),
			});
			assert.equal(clinicBRes.status, 201);
		} finally {
			await trustedServer.stop();
		}
	});

	it("reserves clinic_slug via Ed25519-signed node request and returns 409 SLUG_ALREADY_TAKEN with suggestions", async () => {
		const bodyA = JSON.stringify({
			tenantId: tenantA,
			clinicSlug: "dente-samara",
			androidPackageId: "ru.dentecrm.samara",
			deploymentMode: "desktop_relay",
			tunnelPublicKeyEd25519: nodeKeysA.publicKeyPem,
		});
		// Unsigned request -> 403 FORBIDDEN
		const unsignedRes = await fetch(`${baseUrl}/api/control-plane/tenants/reserve-slug`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: bodyA,
		});
		assert.equal(unsignedRes.status, 403);

		// Valid Ed25519-signed request -> 201 Created
		const tsA = String(Date.now());
		const nonceA = "g1-reserve-nonce-alpha-01";
		const sigA = signBytesEd25519(
			Buffer.from(`DENTE_CP_RESERVE_SLUG:${tsA}:${nonceA}:${bodyA}`, "utf8"),
			nodeKeysA.privateKeyPem,
		).toString("base64url");
		const resA = await fetch(`${baseUrl}/api/control-plane/tenants/reserve-slug`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-dente-node-timestamp": tsA,
				"x-dente-node-nonce": nonceA,
				"x-dente-node-signature": sigA,
			},
			body: bodyA,
		});
		assert.equal(resA.status, 201);

		// Collision by Tenant B -> 409 SLUG_ALREADY_TAKEN with free suggestions
		const bodyB = JSON.stringify({
			tenantId: tenantB,
			clinicSlug: "dente-samara",
			deploymentMode: "cloud_saas",
			tunnelPublicKeyEd25519: nodeKeysB.publicKeyPem,
		});
		const tsB = String(Date.now());
		const nonceB = "g1-reserve-nonce-beta-02";
		const sigB = signBytesEd25519(
			Buffer.from(`DENTE_CP_RESERVE_SLUG:${tsB}:${nonceB}:${bodyB}`, "utf8"),
			nodeKeysB.privateKeyPem,
		).toString("base64url");
		const resB = await fetch(`${baseUrl}/api/control-plane/tenants/reserve-slug`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-dente-node-timestamp": tsB,
				"x-dente-node-nonce": nonceB,
				"x-dente-node-signature": sigB,
			},
			body: bodyB,
		});
		assert.equal(resB.status, 409);
		const jsonB: unknown = await resB.json();
		assert.equal(getField(jsonB, "error"), "SLUG_ALREADY_TAKEN");
		const suggested = getField(jsonB, "suggestedSlugs");
		assert.ok(Array.isArray(suggested) && suggested.includes("dente-samara-2"));
	});

	it("fails closed by default without controlPlaneDatabaseUrl or explicit controlPlaneAllowInMemory (#781)", () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDbUrl = process.env.CONTROL_PLANE_DATABASE_URL;
		const prevAllow = process.env.CONTROL_PLANE_ALLOW_IN_MEMORY;
		const prevReq = process.env.CONTROL_PLANE_REQUIRE_DB;
		try {
			// Default constructor (even with NODE_ENV=development) must throw fail-closed
			assert.throws(
				() => createCloudRelayServer({ silentLogs: true }),
				/CONTROL_PLANE_DATABASE_URL/,
			);
			// Explicit controlPlaneAllowInMemory: false must throw fail-closed
			assert.throws(
				() => createCloudRelayServer({ silentLogs: true, controlPlaneAllowInMemory: false }),
				/CONTROL_PLANE_DATABASE_URL/,
			);
			// Env loader ignores NODE_ENV=development and requires explicit CONTROL_PLANE_ALLOW_IN_MEMORY=true
			process.env.NODE_ENV = "development";
			delete process.env.CONTROL_PLANE_DATABASE_URL;
			delete process.env.CONTROL_PLANE_ALLOW_IN_MEMORY;
			delete process.env.CONTROL_PLANE_REQUIRE_DB;
			const cfgDefault = loadCloudRelayServerConfigFromEnv();
			assert.equal(cfgDefault.controlPlaneAllowInMemory, false);
			assert.throws(() => createCloudRelayServer({ ...cfgDefault, silentLogs: true }), /CONTROL_PLANE_DATABASE_URL/);

			// CONTROL_PLANE_REQUIRE_DB=true overrides CONTROL_PLANE_ALLOW_IN_MEMORY=true
			process.env.CONTROL_PLANE_ALLOW_IN_MEMORY = "true";
			process.env.CONTROL_PLANE_REQUIRE_DB = "true";
			assert.equal(loadCloudRelayServerConfigFromEnv().controlPlaneAllowInMemory, false);

			// Explicit opt-in CONTROL_PLANE_ALLOW_IN_MEMORY=true works when DB is not required
			delete process.env.CONTROL_PLANE_REQUIRE_DB;
			assert.equal(loadCloudRelayServerConfigFromEnv().controlPlaneAllowInMemory, true);
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevDbUrl === undefined) delete process.env.CONTROL_PLANE_DATABASE_URL;
			else process.env.CONTROL_PLANE_DATABASE_URL = prevDbUrl;
			if (prevAllow === undefined) delete process.env.CONTROL_PLANE_ALLOW_IN_MEMORY;
			else process.env.CONTROL_PLANE_ALLOW_IN_MEMORY = prevAllow;
			if (prevReq === undefined) delete process.env.CONTROL_PLANE_REQUIRE_DB;
			else process.env.CONTROL_PLANE_REQUIRE_DB = prevReq;
		}
	});
});
