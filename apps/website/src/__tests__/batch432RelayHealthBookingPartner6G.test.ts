import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WebSocket } from "ws";
import { CloudRelayServer, createCloudRelayServer } from "../../../cloud-relay/src/server";
import { relayHealthIndicatesOnline } from "../../../../deploy/services/booking-server/relayClient.js";
import {
	generateSecureOtp,
	normalizeRelayBaseUrl,
	renderLandingHtml,
} from "../../../../deploy/services/booking-server/utils.js";
import {
	PartnerCabinetIsland,
	PartnerRegisterFormSchema,
} from "../islands/PartnerCabinetIsland";
import {
	PARTNER_ACCESS_STORAGE_KEY,
	buildPartnerRegisterPayload,
	clearSavedPartnerAccess,
	fetchPartnerDashboard,
	formatPartnerPayoutStatusRu,
	formatReferredClinicsRu,
	normalizePartnerCode,
	readSavedPartnerAccess,
	registerPartnerAccount,
	savePartnerAccess,
} from "../lib/partnerClient";
import { PartnerPage } from "../pages/TariffsAndDemoPages";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { COMPETITOR_COMPARISONS } from "../data/competitorPricingAtlas";
import { CHANGELOG_ENTRIES } from "../data/siteCatalog";
import { VariantCPage } from "../pages/AbVariantPages";
import { HomePage } from "../pages/HomePage";
import { CompetitorMigrationView } from "../pages/SeoClusterPages";
import { TariffsPage } from "../pages/TariffsAndDemoPages";

function makeMemoryStorage() {
	const map = new Map<string, string>();
	return {
		map,
		storage: {
			getItem: (key: string) => map.get(key) ?? null,
			setItem: (key: string, val: string) => {
				map.set(key, val);
			},
			removeItem: (key: string) => {
				map.delete(key);
			},
		},
	};
}

describe("Batch432 6G — Relay /health?clinicId, Booking OTP-6/SSRF/Landing, Website Partner UI", () => {
	let relayServer: CloudRelayServer | null = null;
	const sockets: WebSocket[] = [];

	afterEach(async () => {
		for (const ws of sockets) {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.close();
			}
		}
		sockets.length = 0;
		if (relayServer) {
			await relayServer.stop();
			relayServer = null;
		}
	});

	it("1. CloudRelay GET /health?clinicId matches relayClient.js contract without leaking clinic list", async () => {
		relayServer = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: "b432-relay-health-secret-token",
			silentLogs: true,
		});
		const addr = await relayServer.start();
		const baseUrl = `http://${addr.host}:${addr.port}`;

		// Connect clinic-alpha only
		const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
			headers: {
				authorization: "Bearer b432-relay-health-secret-token",
				"x-dente-clinic-id": "clinic-alpha",
			},
		});
		sockets.push(ws);
		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});

		// Wait briefly for server onEdgeConnection registration
		for (let i = 0; i < 30 && relayServer.getRegistry().clinics.size === 0; i += 1) {
			await new Promise((r) => setTimeout(r, 15));
		}

		// Aggregate /health omits clinicId, clinicConnected, and connectedClinicIds
		const aggRes = await fetch(`${baseUrl}/health`);
		assert.equal(aggRes.status, 200);
		const aggBody = (await aggRes.json()) as Record<string, unknown>;
		assert.equal(aggBody.ok, true);
		assert.equal(aggBody.activeClinics, 1);
		assert.equal("connectedClinicIds" in aggBody, false);
		assert.equal("clinicId" in aggBody, false);
		assert.equal("clinicConnected" in aggBody, false);
		assert.deepEqual(
			relayHealthIndicatesOnline(aggBody, "clinic-alpha"),
			{ online: false, reason: "relay_missing_per_clinic_status" },
		);

		// Per-clinic connected query returns clinicConnected: true and never lists all clinics
		const alphaRes = await fetch(`${baseUrl}/health?clinicId=clinic-alpha`);
		assert.equal(alphaRes.status, 200);
		const alphaBody = (await alphaRes.json()) as Record<string, unknown>;
		assert.equal(alphaBody.ok, true);
		assert.equal(alphaBody.clinicId, "clinic-alpha");
		assert.equal(alphaBody.clinicConnected, true);
		assert.equal("connectedClinicIds" in alphaBody, false);
		assert.deepEqual(relayHealthIndicatesOnline(alphaBody, "clinic-alpha"), { online: true });
		assert.deepEqual(
			relayHealthIndicatesOnline(alphaBody, "clinic-beta"),
			{ online: false, reason: "clinic_offline" },
		);

		// Per-clinic offline query returns clinicConnected: false
		const betaRes = await fetch(`${baseUrl}/health?clinicId=clinic-beta`);
		assert.equal(betaRes.status, 200);
		const betaBody = (await betaRes.json()) as Record<string, unknown>;
		assert.equal(betaBody.clinicId, "clinic-beta");
		assert.equal(betaBody.clinicConnected, false);
		assert.equal("connectedClinicIds" in betaBody, false);
		assert.deepEqual(
			relayHealthIndicatesOnline(betaBody, "clinic-beta"),
			{ online: false, reason: "clinic_offline" },
		);

		// Invalid, empty, traversal, and duplicate clinicId fail closed with 400
		for (const badQuery of [
			"?clinicId=",
			"?clinicId=..",
			"?clinicId=clinic%2Falpha",
			"?clinicId=clinic-alpha&clinicId=clinic-beta",
			`?clinicId=${"a".repeat(129)}`,
		]) {
			const badRes = await fetch(`${baseUrl}/health${badQuery}`);
			assert.equal(badRes.status, 400, `Expected 400 for /health${badQuery}`);
			const badBody = (await badRes.json()) as Record<string, unknown>;
			assert.equal(badBody.error, "INVALID_CLINIC_ID");
		}

		// Disconnect clinic-alpha -> immediately reports offline
		ws.close();
		for (let i = 0; i < 40 && relayServer.getRegistry().clinics.size > 0; i += 1) {
			await new Promise((r) => setTimeout(r, 15));
		}
		const alphaAfterRes = await fetch(`${baseUrl}/health?clinicId=clinic-alpha`);
		const alphaAfterBody = (await alphaAfterRes.json()) as Record<string, unknown>;
		assert.equal(alphaAfterBody.clinicConnected, false);
		assert.deepEqual(
			relayHealthIndicatesOnline(alphaAfterBody, "clinic-alpha"),
			{ online: false, reason: "clinic_offline" },
		);
	});

	it("2. booking-server generateSecureOtp produces cryptographically random 6-digit OTPs", () => {
		const seen = new Set<string>();
		for (let i = 0; i < 200; i += 1) {
			const code = generateSecureOtp();
			assert.match(code, /^[1-9]\d{5}$/, `Expected 6-digit OTP, got ${code}`);
			seen.add(code);
		}
		assert.ok(seen.size >= 150, `Expected high entropy across 200 samples, got ${seen.size} unique`);
	});

	it("3. booking-server normalizeRelayBaseUrl enforces HTTPS in prod and blocks metadata/private SSRF", () => {
		// Production: forbid http:// everywhere (even loopback or internal service DNS)
		assert.equal(normalizeRelayBaseUrl("http://relay.dentecrm.ru", { isProduction: true }), "");
		assert.equal(normalizeRelayBaseUrl("http://cloud-relay:4000", { isProduction: true }), "");
		assert.equal(normalizeRelayBaseUrl("http://127.0.0.1:4050", { isProduction: true }), "");
		assert.equal(
			normalizeRelayBaseUrl("https://relay.dentecrm.ru/edge/", { isProduction: true }),
			"https://relay.dentecrm.ru/edge",
		);

		// Env fallback when options omitted
		const prevNodeEnv = process.env.NODE_ENV;
		try {
			process.env.NODE_ENV = "production";
			assert.equal(normalizeRelayBaseUrl("http://relay.dentecrm.ru"), "");
			assert.equal(normalizeRelayBaseUrl("https://relay.dentecrm.ru"), "https://relay.dentecrm.ru");
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
		}

		// Non-production: allow loopback and DNS hostnames over http://
		assert.equal(normalizeRelayBaseUrl("http://cloud-relay:4000/", { isProduction: false }), "http://cloud-relay:4000");
		assert.equal(normalizeRelayBaseUrl("http://127.0.0.1:4050", { isProduction: false }), "http://127.0.0.1:4050");
		assert.equal(normalizeRelayBaseUrl("http://localhost:4050", { isProduction: false }), "http://localhost:4050");
		assert.equal(normalizeRelayBaseUrl("http://[::1]:4050", { isProduction: false }), "http://[::1]:4050");

		// Block metadata and private/link-local/unspecified SSRF targets in both dev and prod
		const blockedUrls = [
			"http://169.254.169.254/latest/meta-data",
			"https://169.254.169.254",
			"https://2852039166",
			"https://metadata.google.internal",
			"https://metadata.goog",
			"https://metadata",
			"https://10.0.0.1:4050",
			"https://172.16.0.1:4050",
			"https://172.31.255.254:4050",
			"https://192.168.1.10:4050",
			"https://100.64.0.1:4050",
			"https://0.0.0.0:4050",
			"https://[::]:4050",
			"https://[fc00::1]:4050",
			"https://[fd12:3456::1]:4050",
			"https://[fe80::1]:4050",
			"https://[::ffff:169.254.169.254]",
			"https://[::ffff:a9fe:a9fe]",
			"https://[::ffff:10.0.0.1]",
		];
		for (const url of blockedUrls) {
			assert.equal(normalizeRelayBaseUrl(url, { isProduction: false }), "", `Dev should block ${url}`);
			assert.equal(normalizeRelayBaseUrl(url, { isProduction: true }), "", `Prod should block ${url}`);
		}

		// Public boundary IPs outside RFC1918/CGNAT remain allowed over HTTPS
		assert.equal(normalizeRelayBaseUrl("https://172.15.255.1", { isProduction: true }), "https://172.15.255.1");
		assert.equal(normalizeRelayBaseUrl("https://172.32.0.1", { isProduction: true }), "https://172.32.0.1");
		assert.equal(normalizeRelayBaseUrl("https://100.63.255.1", { isProduction: true }), "https://100.63.255.1");
		assert.equal(normalizeRelayBaseUrl("https://100.128.0.1", { isProduction: true }), "https://100.128.0.1");
		assert.equal(normalizeRelayBaseUrl("https://192.169.0.1", { isProduction: true }), "https://192.169.0.1");
	});

	it("4. booking-server renderLandingHtml uses DENTE #0d9488 palette, env URLs, XSS escaping, and clean copy", () => {
		const htmlDefault = renderLandingHtml("Клиника <script>alert(1)</script>", "clinic.example.ru", { env: {} });
		assert.equal(htmlDefault.includes("#0d9488"), true);
		assert.equal(/#0f172a|#0284c7|#1e293b|#334155/i.test(htmlDefault), false);
		assert.equal(/📅|📱|🔬|\(PWA\)|24\/7/.test(htmlDefault), false);
		assert.equal(htmlDefault.includes("<script>alert(1)</script>"), false);
		assert.equal(htmlDefault.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true);
		assert.equal(htmlDefault.includes('href="https://booking.clinic.example.ru"'), true);
		assert.equal(htmlDefault.includes('href="https://my.clinic.example.ru"'), true);
		assert.equal(htmlDefault.includes('href="https://lab.clinic.example.ru"'), true);

		const htmlCustomEnv = renderLandingHtml("Моя клиника", "fallback.example.ru", {
			env: {
				BOOKING_PUBLIC_URL: "https://book.custom.ru/",
				PATIENT_PORTAL_PUBLIC_URL: "javascript:alert(1)",
				LAB_PORTAL_PUBLIC_URL: "http://evil.example/lab",
			},
		});
		assert.equal(htmlCustomEnv.includes('href="https://book.custom.ru"'), true);
		assert.equal(htmlCustomEnv.includes("javascript:"), false);
		assert.equal(htmlCustomEnv.includes("evil.example"), false);
		assert.equal(htmlCustomEnv.includes("fallback.example.ru"), false);

		const htmlLoopbackEnv = renderLandingHtml("Локальный стенд", "", {
			env: {
				BOOKING_PUBLIC_URL: "http://127.0.0.1:4100/",
			},
		});
		assert.equal(htmlLoopbackEnv.includes('href="http://127.0.0.1:4100"'), true);

		const htmlEmpty = renderLandingHtml("", "invalid domain/path", { env: {} });
		assert.equal(htmlEmpty.includes("https://booking."), false);
		assert.equal(htmlEmpty.includes("Адреса онлайн-сервисов ещё не настроены"), true);
	});

	it("5. Website Partner client integrates end-to-end with real CloudRelayServer control-plane routes and handles errors honestly", async () => {
		relayServer = createCloudRelayServer({
			controlPlaneEnabled: true,
			controlPlaneAllowInMemory: true,
			controlPlaneRateLimitPerMinute: 60,
			silentLogs: true,
		});
		const addr = await relayServer.start();
		const registerUrl = `http://${addr.host}:${addr.port}/api/control-plane/partner/register`;
		const dashBaseUrl = `http://${addr.host}:${addr.port}/api/control-plane/partner`;

		// Form validation & normalization
		assert.equal(normalizePartnerCode(" partner_01 "), "PARTNER_01");
		assert.deepEqual(
			buildPartnerRegisterPayload({
				partnerCode: "  med_tech-1 ",
				partnerName: "  Медтехника Проба  ",
				partnerInn: "7700-000-016",
			}),
			{
				partnerCode: "MED_TECH-1",
				partnerName: "Медтехника Проба",
				partnerInn: "7700000016",
			},
		);
		assert.equal(
			PartnerRegisterFormSchema.safeParse({
				partnerName: "Медтехника",
				partnerInn: "7700000017",
				partnerCode: "VALID-1",
			}).success,
			false,
		);
		assert.equal(
			PartnerRegisterFormSchema.safeParse({
				partnerName: "Медтехника",
				partnerInn: "7700000016",
				partnerCode: "x",
			}).success,
			false,
		);
		assert.equal(
			PartnerRegisterFormSchema.safeParse({
				partnerName: "Медтехника",
				partnerInn: "770000000156",
				partnerCode: "partner_12",
			}).success,
			true,
		);

		// End-to-end register against REAL CloudRelayServer (.strict() schema check)
		const payload = buildPartnerRegisterPayload({
			partnerCode: "b432_partner",
			partnerName: "Лаборатория Проба",
			partnerInn: "7700000016",
		});
		const regOk = await registerPartnerAccount({ payload, endpoint: registerUrl });
		assert.equal(regOk.ok, true);
		if (!regOk.ok) throw new Error("expected partner register ok");
		assert.equal(regOk.partner.partnerCode, "B432_PARTNER");
		assert.equal(regOk.partner.commissionBps, 2000);
		assert.ok(regOk.partnerAccessToken.startsWith("dcp_part_"));

		// Duplicate code -> honest 409 PARTNER_ALREADY_EXISTS
		const regDup = await registerPartnerAccount({ payload, endpoint: registerUrl });
		assert.equal(regDup.ok, false);
		if (!regDup.ok) {
			assert.equal(regDup.code, "PARTNER_ALREADY_EXISTS");
			assert.equal(regDup.retryable, false);
			assert.ok(regDup.message.includes("уже занят"));
		}

		// End-to-end dashboard GET: wrong token -> 403, valid token -> 200
		const dashBad = await fetchPartnerDashboard({
			partnerCode: "B432_PARTNER",
			partnerAccessToken: "dcp_part_wrong_key",
			endpointBase: dashBaseUrl,
		});
		assert.equal(dashBad.ok, false);
		if (!dashBad.ok) {
			assert.equal(dashBad.code, "FORBIDDEN");
			assert.equal(dashBad.retryable, false);
		}

		const dashOk = await fetchPartnerDashboard({
			partnerCode: "b432_partner",
			partnerAccessToken: regOk.partnerAccessToken,
			endpointBase: dashBaseUrl,
		});
		assert.equal(dashOk.ok, true);
		if (!dashOk.ok) throw new Error("expected dashboard ok");
		assert.equal(dashOk.dashboard.partner.partnerName, "Лаборатория Проба");
		assert.equal(dashOk.dashboard.availableBalanceKopecks, 0);
		assert.deepEqual(dashOk.dashboard.payouts, []);

		// Client validation & error envelopes
		const badCode = await fetchPartnerDashboard({ partnerCode: "!", partnerAccessToken: "abc" });
		assert.equal(badCode.ok, false);
		if (!badCode.ok) assert.equal(badCode.code, "INVALID_PARTNER_CODE");

		const missingKey = await fetchPartnerDashboard({ partnerCode: "GOOD-1", partnerAccessToken: "  " });
		assert.equal(missingKey.ok, false);
		if (!missingKey.ok) assert.equal(missingKey.code, "MISSING_ACCESS");

		const html502 = await registerPartnerAccount({
			payload,
			fetchFn: async () => new Response("<html>Bad Gateway</html>", { status: 502 }),
		});
		assert.equal(html502.ok, false);
		if (!html502.ok) {
			assert.equal(html502.code, "INVALID_RESPONSE");
			assert.equal(html502.retryable, true);
		}

		const badEnvelope = await fetchPartnerDashboard({
			partnerCode: "GOOD-1",
			partnerAccessToken: "tok",
			fetchFn: async () => new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }),
		});
		assert.equal(badEnvelope.ok, false);
		if (!badEnvelope.ok) assert.equal(badEnvelope.code, "INVALID_ENVELOPE");

		const netErr = await registerPartnerAccount({
			payload,
			fetchFn: async () => {
				throw new TypeError("Failed to fetch");
			},
		});
		assert.equal(netErr.ok, false);
		if (!netErr.ok) {
			assert.equal(netErr.code, "NETWORK_ERROR");
			assert.ok(!/Failed to fetch/i.test(netErr.message));
		}

		// sessionStorage persistence helpers
		const mem = makeMemoryStorage();
		assert.equal(
			savePartnerAccess(
				{ partnerCode: "b432_partner", partnerAccessToken: regOk.partnerAccessToken },
				mem.storage,
			),
			true,
		);
		assert.equal(mem.map.has(PARTNER_ACCESS_STORAGE_KEY), true);
		assert.deepEqual(readSavedPartnerAccess(mem.storage), {
			partnerCode: "B432_PARTNER",
			partnerAccessToken: regOk.partnerAccessToken,
		});
		clearSavedPartnerAccess(mem.storage);
		assert.equal(readSavedPartnerAccess(mem.storage), null);

		// Russian formatters
		assert.equal(formatPartnerPayoutStatusRu("requested"), "Запрошена");
		assert.equal(formatPartnerPayoutStatusRu("paid"), "Выплачена");
		assert.equal(formatPartnerPayoutStatusRu("rejected"), "Отклонена");
		assert.equal(formatReferredClinicsRu(0), "0 клиник");
		assert.equal(formatReferredClinicsRu(1), "1 клиника");
		assert.equal(formatReferredClinicsRu(2), "2 клиники");
		assert.equal(formatReferredClinicsRu(5), "5 клиник");
		assert.equal(formatReferredClinicsRu(11), "11 клиник");
		assert.equal(formatReferredClinicsRu(21), "21 клиника");
	});

	it("6. PartnerPage SSR mounts PartnerCabinetIsland with single Primary CTA and clean editorial copy", () => {
		const html = renderToStaticMarkup(React.createElement(PartnerPage));
		assert.ok(html.includes('data-island="PartnerCabinetIsland"'));
		assert.ok(html.includes('data-testid="partner-cabinet-island"'));
		assert.ok(html.includes('data-testid="partner-register-form"'));
		assert.ok(html.includes('data-testid="partner-status-form"'));
		assert.equal(
			(html.match(/class="[^"]*dente-btn-primary[^"]*"/g) ?? []).length,
			1,
			"На /partner должна быть ровно 1 Primary CTA (регистрация партнёра)",
		);
		const islandOnly = renderToStaticMarkup(React.createElement(PartnerCabinetIsland));
		const visible = islandOnly.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
		for (const banned of [
			/\bAPI\b/,
			/\bUUID\b/i,
			/токен/i,
			/\btoken\b/i,
			/успешно/i,
			/данный/i,
			/осуществля/i,
			/\.\.\./,
			/ИНН\s*[:№]?\s*\d{10,12}/i,
		]) {
			assert.equal(banned.test(visible), false, `Запрещённый паттерн ${banned} в PartnerCabinetIsland`);
		}
		// F-13: pre-launch gate notice & honest RU INN scope
		assert.ok(islandOnly.includes('data-testid="partner-prelaunch-notice"'));
		assert.ok(visible.includes("ИНН (ООО или ИП РФ)"));
		assert.ok(visible.includes("юрлиц и ИП в РФ"));
	});

	it("7. F-16: Trade-In -20% wording, StomX migration duration, and changelog 2026.10 date stay honest & consistent", () => {
		const abC = renderToStaticMarkup(React.createElement(VariantCPage));
		assert.equal(abC.includes("сервер применит скидку 20%"), false);
		assert.ok(abC.includes("после подтверждения документа"));

		const home = renderToStaticMarkup(React.createElement(HomePage));
		assert.ok(home.includes("Скидка 20% после проверки"));

		const tariffs = renderToStaticMarkup(React.createElement(TariffsPage));
		assert.ok(tariffs.includes("после подтверждения договора или счёта прежней программы"));

		const stomxMigration = COMPETITOR_MIGRATIONS.find((item) => item.slug === "stomx");
		assert.ok(stomxMigration);
		const seoHtml = renderToStaticMarkup(React.createElement(CompetitorMigrationView, { page: stomxMigration }));
		assert.ok(seoHtml.includes("Скидка 20% после проверки"));
		assert.equal(stomxMigration.matrix[0]?.status.includes("15 минут"), false);
		assert.ok(stomxMigration.matrix[0]?.status.includes("до 2 часов"));

		const stomxComparison = COMPETITOR_COMPARISONS.find((item) => item.slug === "stomx");
		assert.ok(stomxComparison);
		const speedRow = stomxComparison.axes.find((row) => row.axis === "Скорость перехода");
		assert.ok(speedRow?.dente.includes("до 2 часов"));

		const octEntry = CHANGELOG_ENTRIES.find((entry) => entry.version === "2026.10");
		assert.equal(octEntry?.date, "12 октября 2026");
	});
});
