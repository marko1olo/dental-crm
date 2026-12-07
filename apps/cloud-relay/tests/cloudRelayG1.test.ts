import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	ALLOWED_RELAY_ROUTES,
	CONTROL_PLANE_DDL_SQL,
	createCloudRelayServer,
	evaluateRelayRouteAccess,
	generateEd25519KeyPair,
	isRouteAllowedForRelay,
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
	let server: CloudRelayServer;
	let baseUrl: string;

	before(async () => {
		server = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			silentLogs: true,
			controlPlaneAdminSecret: adminSecret,
			saasLicensePrivateKeyPem: licenseKeys.privateKeyPem,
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
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("website_checkout_orders"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("b2b_clinic_referrals"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("legal_dpa_acceptances"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("trade_in_credits"));
		assert.ok(CONTROL_PLANE_DDL_SQL.includes("partner_payouts"));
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
				inn: "6316000123",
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
		assert.equal(gross, 9_588_000);
		assert.equal(tradeInDiscount, Math.floor((gross * 20) / 100));
		assert.equal(net, gross - tradeInDiscount);
		assert.equal(reward, Math.floor((net * 2000) / 10_000));
		assert.equal(getField(dpa, "legalBasis"), "152-ФЗ ч. 3 ст. 6");
		assert.equal(getField(tradeIn, "sourceCrm"), "IDENT");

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
		assert.ok(licenseToken.startsWith("DENTE1."));

		const verifiedClaims = verifyEd25519SaasLicense(
			licenseToken,
			licenseKeys.publicKeyPem,
		);
		assert.ok(verifiedClaims);
		assert.equal(verifiedClaims.orderId, orderId);
		assert.equal(verifiedClaims.inn, "6316000123");
		assert.equal(verifiedClaims.chairsLimit, 6);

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
});
