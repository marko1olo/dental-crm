/**
 * Behavioral & contract tests for RF-Prod Marketing Website Launch Gaps (G-1..G-9):
 *   - Real HTTP calls to CloudRelayServer `/api/marketing/event` (rejects PII/PHI with 400,
 *     enforces Zod `.strict()`, deduplicates sessionKey+eventName, enforces rate limit 429).
 *   - Real HTTP call to `GET /api/control-plane/plans` (SSOT BigInt kopecks prices).
 *   - Real HTTP 404 check confirming NO fake `/api/control-plane/leads` endpoint exists.
 *   - Real `check-external-cdn.mjs` execution (blocks trackers/fonts/Yandex Metrika by default,
 *     allows `--allow-yandex-metrika` opt-in, scans `apps/website/dist` cleanly).
 *   - Real `preflight-env-check.mjs` execution (G-3 insecure `RELAY_BIND_HOST=0.0.0.0` rejected,
 *     G-6 foreign AI keys rejected when `DENTE_CONTOUR=rf_phi` / `rf_cp`).
 *   - Manifest contract assertions on `Caddyfile`, `Caddyfile.website`,
 *     `docker-compose.control-plane.yml`, `control-plane-pgdump.sh`, and `alerts.yml`.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCloudRelayServer, type CloudRelayServer } from "../src/index.js";
import { inspectDeploySplitBrainContract } from "./deploySplitBrainContractScanner.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..", "..", "..");

function makeHighEntropyHex(bytes = 32): string {
	return randomBytes(bytes).toString("hex");
}

function makeBaseRfProdEnv(): Record<string, string> {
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
	};
}

interface CdnViolation {
	readonly host: string;
}

interface PreflightError {
	readonly code: string;
	readonly key: string;
}

function readErrorArray(raw: unknown): readonly PreflightError[] {
	if (typeof raw !== "object" || raw === null || !("errors" in raw)) {
		throw new Error("Expected preflight result with errors array");
	}
	const errors: unknown = Reflect.get(raw, "errors");
	if (!Array.isArray(errors)) {
		throw new Error("Expected preflight errors to be an array");
	}
	return errors.map((entry) => ({
		code: String(Reflect.get(Object(entry), "code") ?? ""),
		key: String(Reflect.get(Object(entry), "key") ?? ""),
	}));
}

describe("RF-Prod G-1..G-9 — Website Launch, Zero-PHI Marketing Telemetry & Deploy Hardening", () => {
	let server: CloudRelayServer | null = null;

	afterEach(async () => {
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("G-5: accepts clean Zero-PHI /api/marketing/event, logs only safe fields, deduplicates, and rejects PII/PHI with 400", async () => {
		const loggedEntries: Array<Record<string, unknown>> = [];
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			marketingEventRateLimitPerMinute: 20,
			onLog: (entry) => loggedEntries.push(entry),
		});
		const addr = await server.start();
		const endpoint = `http://${addr.host}:${addr.port}/api/marketing/event`;

		// Non-POST returns 405 Method Not Allowed
		const getRes = await fetch(endpoint, { method: "GET", signal: AbortSignal.timeout(5000) });
		assert.equal(getRes.status, 405);
		assert.equal(getRes.headers.get("allow"), "POST");

		// Clean event accepted (202), then duplicate sessionKey+eventName deduplicated
		const sessionKey = randomUUID();
		const validEvent = {
			eventId: randomUUID(),
			eventName: "hero_cta_click",
			sessionKey,
			variant: "b",
			landingPath: "/solo",
			deviceClass: "pc",
			utmSource: "yandex",
			utmCampaign: "solo_cabinet",
			utmTerm: "стоматологическая crm",
			ctaId: "primary",
			targetPath: "/demo",
		};
		const okRes = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(validEvent),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(okRes.status, 202);
		const okBody: unknown = await okRes.json();
		assert.equal(Reflect.get(Object(okBody), "ok"), true);
		assert.equal(Reflect.get(Object(okBody), "deduplicated"), false);
		assert.equal(Reflect.get(Object(okBody), "persisted"), false);

		const dupRes = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(validEvent),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(dupRes.status, 202);
		const dupBody: unknown = await dupRes.json();
		assert.equal(Reflect.get(Object(dupBody), "deduplicated"), true);

		const eventLog = loggedEntries.find((e) => e.kind === "marketing_funnel_event");
		assert.ok(eventLog, "Expected structured Zero-PHI marketing event log entry");
		assert.equal(eventLog.eventName, "hero_cta_click");
		assert.equal(eventLog.variant, "b");
		assert.equal(eventLog.path, "/solo");
		assert.equal(eventLog.utmSource, "yandex");
		assert.equal(eventLog.utmCampaign, "solo_cabinet");
		assert.equal(eventLog.utmTerm, "стоматологическая crm");
		assert.equal("sessionKey" in eventLog, false, "Log must not leak sessionKey");

		// Reject forbidden PII/PHI fields (email, phone, fullName, fio) and PII embedded in string values
		const forbiddenPayloads: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
			["email key", { ...validEvent, sessionKey: randomUUID(), email: "doc@clinic.ru" }],
			["phone key", { ...validEvent, sessionKey: randomUUID(), phone: "+79175551234" }],
			["fullName key", { ...validEvent, sessionKey: randomUUID(), fullName: "Иванов Иван" }],
			["fio key", { ...validEvent, sessionKey: randomUUID(), fio: "Петров П.П." }],
			["nested meta email key", { ...validEvent, sessionKey: randomUUID(), meta: { email: "x@y.ru" } }],
			["email inside utmSource value", { ...validEvent, sessionKey: randomUUID(), utmSource: "lead@clinic.ru" }],
			["phone inside landingPath value", { ...validEvent, sessionKey: randomUUID(), landingPath: "/+79175551234" }],
		];
		for (const [label, payload] of forbiddenPayloads) {
			const badRes = await fetch(endpoint, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(5000),
			});
			assert.equal(badRes.status, 400, `Expected 400 for ${label}, got ${badRes.status}`);
			const badBody: unknown = await badRes.json();
			assert.equal(Reflect.get(Object(badBody), "error"), "ZERO_PHI_VIOLATION", `Expected ZERO_PHI_VIOLATION for ${label}`);
		}

		// Unknown extra key rejected by Zod .strict()
		const unknownKeyRes = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ...validEvent, sessionKey: randomUUID(), unexpectedField: "abc" }),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(unknownKeyRes.status, 400);
		assert.equal(Reflect.get(Object(await unknownKeyRes.json()), "error"), "VALIDATION_ERROR");

		// Oversized payload (> 2 KiB) rejected with 413
		const bigRes = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ...validEvent, sessionKey: randomUUID(), utmCampaign: "x".repeat(3000) }),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(bigRes.status, 413);

		// Confirm counters tracked accurately
		const counters = server.getMarketingEventCounters();
		assert.equal(counters.accepted, 1);
		assert.equal(counters.deduplicated, 1);
		assert.equal(counters.rejectedPhi, forbiddenPayloads.length);
		assert.equal(counters.rejectedValidation, 1);
	});

	it("G-5: enforces per-IP rate limiting (429 + Retry-After) on /api/marketing/event", async () => {
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			marketingEventRateLimitPerMinute: 2,
		});
		const addr = await server.start();
		const endpoint = `http://${addr.host}:${addr.port}/api/marketing/event`;

		const statuses: number[] = [];
		let retryAfter: string | null = null;
		for (let i = 0; i < 3; i += 1) {
			const res = await fetch(endpoint, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					eventName: "lp_view",
					sessionKey: randomUUID(),
					variant: "a",
					landingPath: "/",
				}),
				signal: AbortSignal.timeout(5000),
			});
			statuses.push(res.status);
			if (res.status === 429) {
				retryAfter = res.headers.get("retry-after");
			}
		}
		assert.deepEqual(statuses, [202, 202, 429]);
		assert.equal(retryAfter, "60");
		assert.equal(server.getMarketingEventCounters().rateLimited, 1);
	});

	it("G-5: serves SSOT GET /api/control-plane/plans and keeps unbacked /api/control-plane/leads at 404", async () => {
		server = createCloudRelayServer({
			silentLogs: true,
			controlPlaneAllowInMemory: true,
		});
		const addr = await server.start();

		const plansRes = await fetch(`http://${addr.host}:${addr.port}/api/control-plane/plans`, {
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(plansRes.status, 200);
		const plansPayload: unknown = await plansRes.json();
		assert.equal(Reflect.get(Object(plansPayload), "ok"), true);
		const dataObj = Object(Reflect.get(Object(plansPayload), "data"));
		assert.equal(Reflect.get(dataObj, "partnerCommissionBps"), 2000);
		const plans: unknown = Reflect.get(dataObj, "plans");
		assert.ok(Array.isArray(plans) && plans.length === 3);

		const solo = Object(plans.find((p) => Reflect.get(Object(p), "planCode") === "solo"));
		const clinic = Object(plans.find((p) => Reflect.get(Object(p), "planCode") === "clinic"));
		const network = Object(plans.find((p) => Reflect.get(Object(p), "planCode") === "network"));
		assert.equal(Reflect.get(solo, "monthlyBaseKopecks"), 290_000);
		assert.equal(Reflect.get(solo, "includedChairs"), 3);
		assert.equal(Reflect.get(clinic, "monthlyBaseKopecks"), 790_000);
		assert.equal(Reflect.get(clinic, "includedChairs"), 5);
		assert.equal(Reflect.get(network, "monthlyBaseKopecks"), 1_990_000);
		assert.equal(Reflect.get(network, "includedChairs"), 12);

		// No fake leads endpoint may exist until backed by real control-plane PG table
		const leadsRes = await fetch(`http://${addr.host}:${addr.port}/api/control-plane/leads`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ clinicName: "Тест" }),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(leadsRes.status, 404);
	});

	it("G-8: check-external-cdn blocks trackers/fonts/Yandex Metrika by default and scans apps/website/dist", async () => {
		const cdnUrl = pathToFileURL(
			path.join(repoRoot, "deploy/rf-prod/scripts/check-external-cdn.mjs"),
		).href;
		const mod: unknown = await import(cdnUrl);
		const rawScanFn: unknown = Reflect.get(Object(mod), "scanHtmlOrAssetContent");
		assert.equal(typeof rawScanFn, "function");
		if (typeof rawScanFn !== "function") throw new Error("Missing scanHtmlOrAssetContent export");

		const dirtyHtml = [
			'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
			'<link rel="preconnect" href="https://fonts.gstatic.com">',
			'<script src="https://mc.yandex.ru/metrika/tag.js"></script>',
			'<script src="https://www.google-analytics.com/analytics.js"></script>',
			'<script src="https://connect.facebook.net/en_US/fbevents.js"></script>',
			'<script src="https://www.googletagmanager.com/gtag/js?id=G-TEST"></script>',
		].join("\n");

		const defaultHitsRaw: unknown = Reflect.apply(rawScanFn, undefined, [dirtyHtml, "index.html"]);
		assert.ok(Array.isArray(defaultHitsRaw));
		const defaultHosts = defaultHitsRaw.map((h: CdnViolation) => h.host);
		for (const host of [
			"fonts.googleapis.com",
			"fonts.gstatic.com",
			"mc.yandex.ru",
			"google-analytics.com",
			"connect.facebook.net",
			"googletagmanager.com",
		]) {
			assert.ok(
				defaultHosts.some((h) => h.includes(host)),
				`Expected default scan to catch ${host}, got ${defaultHosts.join(", ")}`,
			);
		}

		// With explicit allowYandexMetrika flag, mc.yandex.ru passes while foreign trackers still fail
		const optInHitsRaw: unknown = Reflect.apply(rawScanFn, undefined, [
			dirtyHtml,
			"index.html",
			{ allowYandexMetrika: true },
		]);
		assert.ok(Array.isArray(optInHitsRaw));
		const optInHosts = optInHitsRaw.map((h: CdnViolation) => h.host);
		assert.equal(optInHosts.includes("mc.yandex.ru"), false);
		assert.ok(optInHosts.includes("googletagmanager.com"));
		assert.ok(optInHosts.includes("connect.facebook.net"));

		// Verify real CLI run covers apps/website/dist cleanly when built
		const cliRun = spawnSync(
			process.execPath,
			[path.join(repoRoot, "deploy/rf-prod/scripts/check-external-cdn.mjs")],
			{ encoding: "utf8", timeout: 10_000 },
		);
		assert.equal(cliRun.status, 0, `check-external-cdn CLI failed: ${cliRun.stderr}`);
		assert.match(cliRun.stdout, /PASS: 0 external foreign CDN\/tracker references/);
	});

	it("G-3 / G-6: preflight-env-check rejects wildcard RELAY_BIND_HOST and foreign AI keys on RF contours", async () => {
		const preflightUrl = pathToFileURL(
			path.join(repoRoot, "deploy/rf-prod/scripts/preflight-env-check.mjs"),
		).href;
		const mod: unknown = await import(preflightUrl);
		const rawValidate: unknown = Reflect.get(Object(mod), "validateProductionEnv");
		assert.equal(typeof rawValidate, "function");
		if (typeof rawValidate !== "function") throw new Error("Missing validateProductionEnv export");

		const base = makeBaseRfProdEnv();
		const badBindRaw: unknown = Reflect.apply(rawValidate, undefined, [
			{ ...base, RELAY_BIND_HOST: "0.0.0.0" },
		]);
		assert.equal(Reflect.get(Object(badBindRaw), "ok"), false);
		assert.ok(
			readErrorArray(badBindRaw).some((e) => e.code === "INSECURE_RELAY_BIND_HOST" && e.key === "RELAY_BIND_HOST"),
		);

		const foreignOnRfCpRaw: unknown = Reflect.apply(rawValidate, undefined, [
			{
				...base,
				DENTE_CONTOUR: "rf_cp",
				RELAY_BIND_HOST: "10.8.0.2",
				GEMINI_API_KEY: `AIzaSy_${makeHighEntropyHex(16)}`,
			},
		]);
		assert.equal(Reflect.get(Object(foreignOnRfCpRaw), "ok"), false);
		assert.ok(
			readErrorArray(foreignOnRfCpRaw).some(
				(e) => e.code === "FOREIGN_AI_KEY_IN_RF_CONTOUR" && e.key === "GEMINI_API_KEY",
			),
		);

		const validRfCpRaw: unknown = Reflect.apply(rawValidate, undefined, [
			{
				...base,
				DENTE_CONTOUR: "rf_cp",
				RELAY_BIND_HOST: "10.8.0.2",
				YANDEX_API_KEY: `AQVN_${makeHighEntropyHex(16)}`,
			},
		]);
		assert.equal(Reflect.get(Object(validRfCpRaw), "ok"), true);
	});

	it("G-1 / G-2 / G-4 / G-9: validates RF-prod Caddyfile, website Caddyfile, compose sidecars & alerts", async () => {
		const report = await inspectDeploySplitBrainContract(repoRoot);
		const caddyfile = report.rfCaddyfile;
		const websiteCaddy = report.rfWebsiteCaddyfile;
		const cpCompose = report.rfControlCompose;
		const prodCompose = report.rfProdCompose;
		const pgDumpScript = report.rfCpPgDumpScript;
		const alertsYml = report.rfAlertsYml;

		// G-1: domains, www->apex 301, cookie-less A/B routing, clean routes
		assert.match(caddyfile, /^www\.dentecrm\.ru\s*\{[\s\S]*?redir https:\/\/dentecrm\.ru\{uri\} permanent/m);
		assert.match(caddyfile, /^dentecrm\.ru\s*\{/m);
		assert.match(caddyfile, /^partners\.dentecrm\.ru\s*\{/m);
		assert.match(caddyfile, /^demo\.dentecrm\.ru\s*\{/m);
		const partnerLines = caddyfile.split(/\r?\n/);
		const partnerStartIdx = partnerLines.findIndex((line) => line.trim() === "partners.dentecrm.ru {");
		assert.ok(partnerStartIdx >= 0, "Missing partners.dentecrm.ru block");
		let partnerDepth = 0;
		const partnerBlockLines: string[] = [];
		for (let i = partnerStartIdx; i < partnerLines.length; i += 1) {
			const line = partnerLines[i] ?? "";
			for (const ch of line) {
				if (ch === "{") partnerDepth += 1;
				if (ch === "}") partnerDepth -= 1;
			}
			partnerBlockLines.push(line);
			if (partnerDepth === 0 && i > partnerStartIdx) break;
		}
		const partnerBlock = partnerBlockLines.join("\n");
		const partnerAdminMatch = /@partner_admin_only\s*\{\s*path_regexp\s+(\S+)\s*\}/.exec(partnerBlock);
		assert.ok(partnerAdminMatch?.[1], "Missing @partner_admin_only path_regexp");
		const partnerAdminRe = new RegExp(partnerAdminMatch[1]);
		for (const forbiddenPath of [
			"/api/control-plane/checkout/ord-123/confirm",
			"/api/control-plane/checkout/ord-123/confirm/",
			"/api/control-plane/checkout/ord-123/trade-in/review",
			"/api/control-plane/partner/P1/payout",
			"/api/control-plane/tenants/reserve-slug",
			"/api/control-plane/releases",
			"/api/control-plane/releases/rel-1/kill-switch",
			"/api/control-plane/fleet/heartbeat",
			"/api/control-plane/updates/check",
		]) {
			assert.equal(partnerAdminRe.test(forbiddenPath), true, `Must block admin/internal path: ${forbiddenPath}`);
		}
		assert.match(partnerBlock, /@partner_cp_checkout_public\s+path\s+\/api\/control-plane\/plans\s+\/api\/control-plane\/checkout\b/);
		const partnerCheckoutItemMatch = /@partner_cp_checkout_item\s+path_regexp\s+(\S+)/.exec(partnerBlock);
		assert.ok(partnerCheckoutItemMatch?.[1], "Missing @partner_cp_checkout_item matcher");
		const partnerCheckoutItemRe = new RegExp(partnerCheckoutItemMatch[1]);
		assert.equal(partnerCheckoutItemRe.test("/api/control-plane/checkout/ord-123"), true);
		assert.equal(partnerCheckoutItemRe.test("/api/control-plane/checkout/ord-123/confirm"), false);
		assert.match(partnerBlock, /@partner_tariffs\s+path\s+\/tariffs\s+\/tariffs\//);
		assert.match(partnerBlock, /redir\s+https:\/\/dentecrm\.ru\{uri\}\s+302/);
		assert.match(partnerBlock, /handle\s+\/api\/control-plane\/\*\s*\{\s*respond\s+"Not Found"\s+404\s*\}/);
		assert.match(caddyfile, /rewrite \* \/ab\/\{ab_variant\}\/index\.html/);
		assert.match(caddyfile, /Cache-Control "private, no-store"/);
		assert.match(caddyfile, /Cache-Control "public, max-age=31536000, immutable"/);
		assert.match(caddyfile, /handle \/api\/marketing\/event/);
		assert.match(caddyfile, /handle \/api\/control-plane\/\*/);
		assert.match(caddyfile, /path_regexp \^\/api\/control-plane\/\(checkout\/\[\^\/\]\+\/\(\?:confirm\|trade-in\/review\)/);

		// G-4: narrow website CSP without third-party origins
		assert.match(
			caddyfile,
			/\(dente_website_security_headers\)[\s\S]*?Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self';/,
		);
		assert.match(caddyfile, /Referrer-Policy "strict-origin-when-cross-origin"/);
		assert.match(caddyfile, /X-Content-Type-Options "nosniff"/);
		assert.match(caddyfile, /frame-ancestors 'none'/);

		// G-2: static Caddy website container & pg_dump sidecar (zero Node-RAM, read_only, healthcheck)
		assert.match(websiteCaddy, /root \* \/srv\/website/);
		assert.match(websiteCaddy, /try_files \{path\} \{path\}\/index\.html \{path\}\.html =404/);
		assert.match(report.rfWebsiteComposeBlock, /image:\s*caddy:2\.9-alpine/);
		assert.match(report.rfWebsiteComposeBlock, /read_only:\s*true/);
		assert.match(report.rfWebsiteComposeBlock, /healthcheck:/);
		assert.match(report.rfWebsiteComposeBlock, /\$\{WEBSITE_BIND_HOST:-127\.0\.0\.1\}:8080:8080/);
		assert.match(report.rfControlComposeBlock, /\$\{RELAY_BIND_HOST:-127\.0\.0\.1\}:4050:4050/);
		assert.match(report.rfCpBackupComposeBlock, /read_only:\s*true/);
		assert.match(report.rfCpBackupComposeBlock, /healthcheck:/);
		assert.match(pgDumpScript, /pg_restore --list/);
		assert.match(pgDumpScript, /dente_control_plane_last_pg_dump_timestamp_seconds/);

		// G-6: zero foreign AI keys in RF compose files
		for (const foreignKey of ["GEMINI_API_KEY=", "OPENAI_API_KEY=", "ANTHROPIC_API_KEY=", "GROQ_API_KEY="]) {
			assert.equal(cpCompose.includes(foreignKey), false, `CP compose must not declare ${foreignKey}`);
			assert.equal(prodCompose.includes(foreignKey), false, `PHI prod compose must not declare ${foreignKey}`);
		}

		// G-9: honest Prometheus alerts for website, checkout, and CP backup
		assert.match(alertsYml, /alert:\s*WebsiteDown/);
		assert.match(alertsYml, /alert:\s*DenteCheckoutErrorsHigh/);
		assert.match(alertsYml, /alert:\s*DenteControlPlanePgBackupStale/);
		assert.match(alertsYml, /alert:\s*DenteControlPlanePgBackupFailed/);
	});
});
