/**
 * Batch423 Audit11 P0/P1 negative & boundary tests:
 *  - F2-02: deploy/rf-prod/Caddyfile relay.dentecrm.ru allowlist, separate AND-safe matchers,
 *           403 on internal/offsite-vault/admin/reserve-slug/releases, 404 catch-all.
 *  - F2-01: deploy/Caddyfile, deploy/Caddyfile.telegram-bot, deploy/docker-compose.prod.yml,
 *           deploy/docker-compose.telegram-bot.yml, deploy/deploy.sh single SSOT port 4050 & /edge.
 *  - F1-08: coredns-lan Corefile + db.lan.dentecrm.ru + real /ready & dig SOA healthcheck.
 *  - F1-12: Dockerfile.pg18-walg pinned SHA-256 digests (no remote .sha256 fetch, ubuntu-20.04-aarch64).
 *  - F2-05/F2-06/F2-09/F2-11/F2-12: orderAccessToken HMAC replay, dpaVersion/dpaTextSha256 mismatch,
 *           distinct-tenant kill-switch anti-DoS, compareReleaseVersions anti-downgrade,
 *           prod root-key fail-closed, prod APP_PAYMENT_BASE_URL fail-closed.
 *  - F1-13/F1-14/F2-07/F2-08: early in-flight nonce reservation against concurrent TOCTOU replay,
 *           sanitized lastErrorResponse body, geminiLiveProxy bad setup.model rejected with 0 upstream
 *           WS connects, usagePersistence async flush() + mode 0o600, releaseRoutes mandatory nonce 401.
 */

import assert from "node:assert/strict";
import { createHash, randomUUID, sign } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import {
	compareReleaseVersions,
	computeDefaultDpaTextSha256,
	ControlPlaneBillingError,
	ControlPlaneConfigError,
	InMemoryControlPlaneRepository,
	ReleaseManagerService,
	resolveControlPlanePaymentBaseUrl,
	signReleaseManifestEd25519,
} from "@dental/control-plane";
import { Readable } from "node:stream";
import { handleControlPlaneReleaseRoute } from "../src/controlPlane/releaseRoutes.js";
import { BoundedTtlMap } from "../src/boundedTtlMap.js";
import { createRelayLogger } from "../src/logger.js";
import {
	createCloudRelayServer,
	generateEd25519KeyPair,
	LicenseAuthGuard,
	signAiGatewayHttpRequest,
	signGatewaySessionToken,
	UsagePersistenceStore,
	type CloudRelayServer,
} from "../src/index.js";
import { inspectDeploySplitBrainContract } from "./deploySplitBrainContractScanner.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");

function extractCaddySiteBlock(caddyfile: string, siteHeader: string): string {
	const lines = caddyfile.split(/\r?\n/);
	const startIdx = lines.findIndex((line) => line.trim() === `${siteHeader} {`);
	assert.ok(startIdx >= 0, `Missing site block ${siteHeader}`);
	let depth = 0;
	const collected: string[] = [];
	for (let i = startIdx; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		for (const ch of line) {
			if (ch === "{") depth += 1;
			if (ch === "}") depth -= 1;
		}
		collected.push(line);
		if (depth === 0 && i > startIdx) break;
	}
	return collected.join("\n");
}

function signNodeWithoutNonce(
	domainPrefix: string,
	rawBody: string,
	privateKeyPem: string,
): Record<string, string> {
	const ts = String(Date.now());
	const canonical = Buffer.from(`${domainPrefix}:${ts}:${rawBody}`, "utf8");
	const sig = sign(null, canonical, privateKeyPem).toString("base64url");
	return {
		"content-type": "application/json",
		"x-dente-node-timestamp": ts,
		"x-dente-node-signature": sig,
	};
}

describe("Batch423 Audit11 — Deploy SSOT, Control Plane, AI Gateway & Release Hardening", () => {
	let server: CloudRelayServer | null = null;

	afterEach(async () => {
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("F2-02 / F2-01 / F1-08 / F1-12: verifies Caddyfile allowlist, single port 4050, CoreDNS Corefile & pinned WAL-G SHA-256", async () => {
		const report = await inspectDeploySplitBrainContract(repoRoot);
		const rfCaddy = report.rfCaddyfile;
		const relayBlock = extractCaddySiteBlock(rfCaddy, "relay.dentecrm.ru");

		assert.match(relayBlock, /handle \/edge\s*\{/);
		assert.match(relayBlock, /handle \/ws\/gemini-live\s*\{/);
		assert.match(relayBlock, /handle \/ai-gateway\/\*\s*\{/);
		assert.match(relayBlock, /handle \/rf-gateway\/\*\s*\{/);
		assert.match(relayBlock, /handle \/v1\/manifest\s*\{/);
		assert.match(relayBlock, /handle \/ai-gateway\/v1\/manifest\.v2\.json\s*\{/);
		assert.match(relayBlock, /handle \/manifests\/model-manifest-v2\.json\s*\{/);
		assert.match(relayBlock, /handle \/v1\/usage\s*\{/);
		assert.match(relayBlock, /handle \/health\s*\{/);
		assert.match(relayBlock, /handle \/ready\s*\{/);
		assert.match(relayBlock, /handle\s*\{\s*respond "Not Found" 404\s*\}/);

		// Separate single-directive named matchers (never AND-combined path + path_regexp!)
		const blockedPathMatch = /@relay_blocked_internal_path\s+path\s+([^\n]+)/.exec(relayBlock);
		const blockedCpMatch = /@relay_blocked_internal_cp\s+path_regexp\s+(\S+)/.exec(relayBlock);
		const allowExactMatch = /@relay_cp_public_exact\s+path\s+([^\n]+)/.exec(relayBlock);
		const allowItemMatch = /@relay_cp_item_get\s+path_regexp\s+(\S+)/.exec(relayBlock);
		assert.ok(blockedPathMatch?.[1], "Missing @relay_blocked_internal_path");
		assert.ok(blockedCpMatch?.[1], "Missing @relay_blocked_internal_cp");
		assert.ok(allowExactMatch?.[1], "Missing @relay_cp_public_exact");
		assert.ok(allowItemMatch?.[1], "Missing @relay_cp_item_get");

		const blockedCpRe = new RegExp(blockedCpMatch[1]);
		const allowItemRe = new RegExp(allowItemMatch[1]);
		for (const adminPath of [
			"/api/control-plane/checkout/ord-1/confirm",
			"/api/control-plane/checkout/ord-1/trade-in/review",
			"/api/control-plane/partner/P1/payout",
			"/api/control-plane/tenants/reserve-slug",
			"/api/control-plane/releases",
			"/api/control-plane/releases/rel-1/kill-switch",
		]) {
			assert.equal(blockedCpRe.test(adminPath), true, `Admin path must be blocked: ${adminPath}`);
			assert.equal(allowItemRe.test(adminPath), false, `Admin path must not match item allowlist: ${adminPath}`);
		}
		assert.equal(allowItemRe.test("/api/control-plane/checkout/ord-1"), true);
		assert.equal(allowItemRe.test("/api/control-plane/partner/PART1"), true);
		assert.equal(blockedPathMatch[1].includes("/internal/*"), true);
		assert.equal(blockedPathMatch[1].includes("/api/offsite-vault/ingest"), true);
		assert.equal(/handle \/api\/control-plane\/\*/.test(relayBlock), false);

		// Legacy deploy stack aligned on single SSOT port 4050 and /edge
		const cloudCaddy = report.cloudCaddyfile;
		const tgCaddy = report.telegramCaddyfile;
		const tgCompose = report.telegramCompose;
		const cloudCompose = report.cloudCompose;
		const deploySh = report.legacyDeploySh;
		assert.equal(cloudCaddy.includes("telegram-bot-api"), false);
		assert.equal(cloudCaddy.includes("/ws/clinic"), false);
		assert.match(cloudCaddy, /cloud-relay:4050/);
		assert.match(tgCaddy, /telegram-bot-api:4000/);
		assert.match(tgCompose, /Caddyfile\.telegram-bot:\/etc\/caddy\/Caddyfile:ro/);
		assert.match(cloudCompose, /CLOUD_RELAY_PORT=4050/);
		assert.match(cloudCompose, /CLOUD_RELAY_URL=http:\/\/cloud-relay:4050/);
		assert.equal(deploySh.includes("/ws/clinic"), false);
		assert.match(deploySh, /wss:\/\/relay\.\$\{DOMAIN\}\/edge/);
		assert.match(deploySh, /127\.0\.0\.1:4050\/health/);

		// CoreDNS LAN config + real readiness/DNS healthcheck
		const cpCompose = report.rfControlCompose;
		const corefile = report.coreDnsCorefile;
		const zonefile = report.coreDnsZonefile;
		assert.match(cpCompose, /coredns\/Corefile:\/etc\/coredns\/Corefile:ro/);
		assert.match(cpCompose, /command:\s*\["-conf",\s*"\/etc\/coredns\/Corefile"\]/);
		assert.equal(cpCompose.includes('"/coredns", "-version"'), false);
		assert.match(cpCompose, /127\.0\.0\.1:8181\/ready/);
		assert.match(cpCompose, /dig @127\.0\.0\.1 -p 53 SOA lan\.dentecrm\.ru/);
		assert.match(corefile, /ready :8181/);
		assert.match(zonefile, /IN\s+SOA/);

		// WAL-G pinned SHA-256 (zero remote .sha256 download, real ubuntu-20.04-aarch64 for arm64)
		const walDockerfile = report.pgWalgDockerfile;
		assert.equal(walDockerfile.includes(".sha256\""), false);
		assert.match(walDockerfile, /367ee2863f5f46fde8ab89ce289ca3a43fab3117f8d580029c502b0462580846/);
		assert.match(walDockerfile, /887fda96a1298c37ac26a9fbca47572b71a8426154f90b64993837e8cdf7af90/);
		assert.match(walDockerfile, /wal-g-pg-ubuntu-20\.04-aarch64/);
		assert.match(walDockerfile, /b09cb8955518520d48289a8dd6ac91322b6e41ff484a87e151a4317dff7054c2/);
		assert.match(walDockerfile, /c07a3ed87a4d321765078b3de5f7c7d5fea2e22a5e2d5c3a080bf3173af586e3/);
	});

	it("F2-05 / F2-06 / F2-09 / F2-11 / F2-12: verifies control-plane replay token, DPA hash check, anti-DoS kill-switch, anti-downgrade & prod payment URL", async () => {
		// F2-12: fail-closed in prod when unset & on invalid/http URL in any env
		assert.throws(
			() => resolveControlPlanePaymentBaseUrl({ NODE_ENV: "production" }),
			(err: unknown) => err instanceof ControlPlaneConfigError && err.code === "PAYMENT_BASE_URL_REQUIRED",
		);
		assert.throws(
			() => resolveControlPlanePaymentBaseUrl({ NODE_ENV: "development", APP_PAYMENT_BASE_URL: "http://insecure.local" }),
			(err: unknown) => err instanceof ControlPlaneConfigError && err.code === "INVALID_PAYMENT_BASE_URL",
		);
		assert.equal(
			resolveControlPlanePaymentBaseUrl({ NODE_ENV: "production", APP_PAYMENT_BASE_URL: "https://dentecrm.ru/pay/" }),
			"https://dentecrm.ru/pay",
		);

		// F2-05 + F2-09: deterministic HMAC orderAccessToken replay + DPA hash mismatch rejection
		const repo = new InMemoryControlPlaneRepository({
			paymentBaseUrl: "https://dentecrm.ru/pay",
			orderTokenHmacSecret: "batch423-order-token-hmac-secret-0123456789",
			legalOperatorConfig: {
				fullName: "ООО «Тест Оператор Денте»",
				inn: "7707083893",
				ogrn: "1027700132195",
				legalAddress: "123456, г. Москва, ул. Тестовая, д. 1",
				privacyEmail: "privacy@dentecrm.test",
				rknRegistryNumber: "77-00-000001",
				publishedDate: "2026-01-01",
			},
		});
		const idemKey = randomUUID();
		const canonicalDpaSha = computeDefaultDpaTextSha256("152fz-art6-2026.1");
		const baseOrderInput = {
			clinicName: "ООО Тест Прод",
			inn: "7707083893",
			contactEmail: "owner@test.ru",
			contactPhone: "+79175551234",
			planCode: "solo" as const,
			chairsCount: 2,
			months: 12,
			paymentMethod: "sbp" as const,
			dpaAccepted: true as const,
			dpaVersion: "152fz-art6-2026.1",
		};
		// Canonical hash MUST NOT equal the old dummy label string
		const oldLabelHash = createHash("sha256")
			.update("dente-dpa:152fz-art6-2026.1:152-ФЗ ч. 3 ст. 6", "utf8")
			.digest("hex");
		assert.notEqual(canonicalDpaSha, oldLabelHash);

		await assert.rejects(
			() => repo.createCheckoutOrder({ ...baseOrderInput, dpaTextSha256: "f".repeat(64) }),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.code === "DPA_TEXT_SHA256_MISMATCH",
		);

		const first = await repo.createCheckoutOrder(
			{ ...baseOrderInput, dpaTextSha256: canonicalDpaSha },
			{ idempotencyKey: idemKey },
		);
		const replay = await repo.createCheckoutOrder(
			{ ...baseOrderInput, dpaTextSha256: canonicalDpaSha },
			{ idempotencyKey: idemKey },
		);
		assert.equal(replay.idempotentReplay, true);
		assert.equal(replay.order.id, first.order.id);
		assert.equal(replay.orderAccessToken, first.orderAccessToken);
		assert.equal(await repo.verifyOrderReadToken(first.order.id, replay.orderAccessToken), true);

		// Altered dpaVersion under same idempotencyKey MUST reject 409
		await assert.rejects(
			() =>
				repo.createCheckoutOrder(
					{ ...baseOrderInput, dpaVersion: "152fz-art6-2026.2" },
					{ idempotencyKey: idemKey },
				),
			(err: unknown) =>
				err instanceof ControlPlaneBillingError && err.code === "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
		);

		// F2-11: semver comparator blocks downgrades & unparseable versions
		assert.equal(compareReleaseVersions("2026.12.2", "2026.12.10"), -1);
		assert.equal(compareReleaseVersions("2026.12.10", "2026.12.2"), 1);
		assert.equal(compareReleaseVersions("v2.0.0", "2.0.0"), 0);
		assert.equal(compareReleaseVersions("2.0.0-rc.1", "2.0.0"), -1);
		assert.equal(compareReleaseVersions("not-a-version", "2.0.0"), null);

		const rootKeys = generateEd25519KeyPair();
		const mgr = new ReleaseManagerService(repo, {
			trustedRootPublicKeys: { "k-423": rootKeys.publicKeyPem },
			canaryMinSampleSize: 3,
			canaryRollbackThresholdBps: 200,
		});
		const nowMs = Date.now();
		await mgr.publishRelease({
			manifest: signReleaseManifestEd25519(
				{
					version: "2026.10.0",
					versionSeq: 1,
					channel: "stable",
					platform: "desktop_win",
					minNativeVersionCode: 10,
					minSchemaVersion: "0358",
					artifactUrl: "https://updates.dentecrm.ru/app-2026.10.0.exe",
					sha256: "a".repeat(64),
					sizeBytes: 1000,
					isDelta: false,
					releaseNotesRu: "Тест анти-отката.",
					mandatory: false,
					keyId: "k-423",
					publishedAtIso: new Date(nowMs - 60_000).toISOString(),
					expiresAtIso: new Date(nowMs + 3600_000).toISOString(),
				},
				rootKeys.privateKeyPem,
			),
			rolloutPct: 100,
		});
		// Current node is already on newer 2026.12.0 with seq=0 -> MUST NOT downgrade!
		const noDowngrade = await mgr.evaluateUpdateForNode({
			nodeFingerprint: "node-newer-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.0",
			currentVersionSeq: 0,
			migrationHead: "0358",
			nativeVersionCode: 100,
		});
		assert.equal(noDowngrade.updateAllowed, false);
		assert.equal(noDowngrade.blockedReason, "UP_TO_DATE");

		// Production ReleaseManager with empty root keys MUST fail closed
		const prodNoKeys = new ReleaseManagerService(repo, { isProduction: true });
		const blockedNoKeys = await prodNoKeys.evaluateUpdateForNode({
			nodeFingerprint: "node-nokeys-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.9.0",
			currentVersionSeq: 0,
			migrationHead: "0358",
			nativeVersionCode: 100,
		});
		assert.equal(blockedNoKeys.updateAllowed, false);
		assert.equal(blockedNoKeys.blockedReason, "SIGNATURE_INVALID");

		// F2-06: 1 clinic reporting 5 fake canary rollbacks MUST NOT trip global kill-switch
		const singleTenant = randomUUID();
		for (let i = 1; i <= 5; i += 1) {
			await mgr.recordNodeHeartbeat({
				tenantId: singleTenant,
				nodeFingerprint: `evil-clinic-node-0${i}`,
				platform: "desktop_win",
				channel: "canary",
				currentVersion: "2026.9.0",
				migrationHead: "0358",
				nativeVersionCode: 100,
				rolledBackFromVersion: "2026.10.0",
			});
		}
		const stats1 = await mgr.computeFleetCanaryRollbackStats({ platform: "desktop_win" });
		assert.equal(stats1.activeCanaryNodes, 5);
		assert.equal(stats1.activeCanaryTenants, 1);
		assert.equal(stats1.killSwitchTriggered, false);
	});

	it("F2-07: rejects signed node release/heartbeat request missing x-dente-node-nonce with 401", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const tenantId = randomUUID();
		server = createCloudRelayServer({
			controlPlaneAllowInMemory: true,
			controlPlaneAdminSecret: "admin-423-secret-0123456789",
			clinicPublicKeys: { [tenantId]: clinicKeys.publicKeyPem },
			silentLogs: true,
		});
		const addr = await server.start();
		const body = JSON.stringify({
			tenantId,
			nodeFingerprint: "clinic-node-nonce-check",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.1",
			migrationHead: "0358",
			nativeVersionCode: 100,
		});
		const res = await fetch(`http://${addr.host}:${addr.port}/api/control-plane/fleet/heartbeat`, {
			method: "POST",
			headers: signNodeWithoutNonce("DENTE_CP_FLEET_HEARTBEAT", body, clinicKeys.privateKeyPem),
			body,
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(res.status, 401);
		const json: unknown = await res.json();
		assert.equal(Reflect.get(Object(json), "error"), "NONCE_REQUIRED");
	});

	it("F1-13: reserves nonce in-flight before body read (blocks concurrent TOCTOU) & sanitizes post-failover lastErrorResponse body", async () => {
		const clinicKeys = generateEd25519KeyPair();

		// Direct deterministic concurrency proof: second verifyRequestPreBody while first body is still streaming MUST fail 401 NONCE_REPLAYED
		const guard = new LicenseAuthGuard({
			licenses: [
				{
					licenseId: "lic-toctou",
					publicKeyPem: clinicKeys.publicKeyPem,
					planTier: "clinic_pro",
					dataResidency: "standard",
				},
			],
		});
		const probePayload = Buffer.from(JSON.stringify({ model: "gemini-3.6-flash", messages: [] }), "utf8");
		const probeHeaders = signAiGatewayHttpRequest({
			licenseId: "lic-toctou",
			privateKeyPem: clinicKeys.privateKeyPem,
			method: "POST",
			path: "/ai-gateway/v1/chat/completions",
			bodyBuffer: probePayload,
			nonce: "deterministic-toctou-423",
		});
		const pre1 = guard.verifyRequestPreBody(probeHeaders);
		assert.equal(pre1.ok, true);
		const pre2 = guard.verifyRequestPreBody(probeHeaders);
		assert.equal(pre2.ok, false);
		if (!pre2.ok) {
			assert.equal(pre2.statusCode, 401);
			assert.equal(pre2.code, "NONCE_REPLAYED");
		}
		if (pre1.ok && pre1.authMode === "ed25519_headers") {
			guard.releaseInFlightNonce(pre1.inFlightNonceKey);
		}

		// Force the post-failover lastErrorResponse branch (attempt 1 -> 500 error, attempt 2 -> network throw)
		let upstreamCalls = 0;
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-423",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					geminiApiKeys: ["AIzaSynthPrimaryKey423_1111", "AIzaSynthBackupKey423_2222"],
				},
				upstreamFetch: async () => {
					upstreamCalls += 1;
					if (upstreamCalls === 1) {
						return new Response(
							"Upstream litellm error at https://internal-proxy.example.net/v1 with sk-leak1234567890",
							{ status: 500, headers: { "content-type": "text/plain" } },
						);
					}
					throw new Error("ECONNRESET on second key");
				},
			},
		});
		const addr = await server.start();
		const baseUrl = `http://${addr.host}:${addr.port}`;
		const payload = JSON.stringify({ model: "gemini-3.6-flash", messages: [{ role: "user", content: "hi" }] });
		const buf = Buffer.from(payload, "utf8");
		const headers = signAiGatewayHttpRequest({
			licenseId: "lic-423",
			privateKeyPem: clinicKeys.privateKeyPem,
			method: "POST",
			path: "/ai-gateway/v1/chat/completions",
			bodyBuffer: buf,
			nonce: "last-error-sanitize-423",
		});

		const res = await fetch(`${baseUrl}/ai-gateway/v1/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: buf,
		});
		assert.equal(res.status, 500);
		assert.equal(upstreamCalls, 2);
		const errorBody = await res.text();
		assert.equal(errorBody.includes("internal-proxy.example.net"), false);
		assert.equal(errorBody.includes("sk-leak"), false);
		assert.equal(errorBody.includes("litellm"), false);
	});

	it("F1-13: geminiLiveProxy rejects disallowed setup.model BEFORE opening upstream WebSocket", async () => {
		const sessionKeys = generateEd25519KeyPair();
		let upstreamConnections = 0;
		const mockUpstreamServer = http.createServer();
		const mockUpstreamWss = new WebSocketServer({ server: mockUpstreamServer });
		mockUpstreamWss.on("connection", (ws) => {
			upstreamConnections += 1;
			ws.on("message", (m, b) => ws.send(m, { binary: b }));
		});
		await new Promise<void>((resolve) => mockUpstreamServer.listen(0, "127.0.0.1", resolve));
		const mockAddr = mockUpstreamServer.address() as { port: number };

		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: { sessionTokenPublicKeys: { k1: sessionKeys.publicKeyPem } },
			},
			geminiLive: {
				geminiApiKey: "AIzaSynthLiveKey423_012345",
				geminiLiveUpstreamUrl: `ws://127.0.0.1:${mockAddr.port}/bidi`,
				setupFrameTimeoutMs: 1500,
				createUpstreamWs: (url) => new WebSocket(url),
			},
		});
		const addr = await server.start();
		try {
			const token = signGatewaySessionToken({
				claims: {
					sub: "doc-bad-setup",
					orgId: "org-bad-setup",
					licenseId: "lic-bad-setup",
					deviceId: "dev-bad-setup",
					planTier: "clinic_pro",
					dataResidency: "standard",
					kid: "k1",
				},
				privateKeyPem: sessionKeys.privateKeyPem,
			});
			const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws/gemini-live`, {
				headers: { authorization: `Bearer ${token}` },
			});
			const closeRes = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
				ws.once("open", () => {
					ws.send(JSON.stringify({ setup: { model: "models/evil-unlisted-model-999" } }));
				});
				ws.once("close", (code, reason) => resolve({ code, reason: reason.toString("utf8") }));
				ws.once("error", reject);
			});
			assert.equal(closeRes.code, 1008);
			assert.equal(closeRes.reason, "MODEL_NOT_ALLOWED");
			assert.equal(upstreamConnections, 0, "Upstream WS MUST NOT open for disallowed setup.model");
		} finally {
			await new Promise<void>((resolve) => mockUpstreamWss.close(() => mockUpstreamServer.close(() => resolve())));
		}
	});

	it("F1-14: usagePersistence persists revocations synchronously with fsync+0o600 (zero resurrection on restart) and supports async flush()", async () => {
		const tmpDir = mkdtempSync(path.join(os.tmpdir(), "dente-usage-async-423-"));
		try {
			const store = await UsagePersistenceStore.open({ stateDir: tmpDir, flushDebounceMs: 5000 });
			// Revocation MUST survive immediate restart WITHOUT calling flush() manually
			store.addRevocation({ kind: "jti", value: "jti-423-durable", reason: "logout" });
			const reloadedAfterRevoke = await UsagePersistenceStore.open({ stateDir: tmpDir, flushDebounceMs: 0 });
			assert.equal(reloadedAfterRevoke.isRevoked("jti", "jti-423-durable"), true);

			// Spend counters use async flush() with fsync + 0o600
			store.addSpend({ licenseId: "lic-async", dayKey: "2026-12-31", monthKey: "2026-12", costMicroUsd: 420 });
			await store.flush();

			const statePath = store.getStateFilePath();
			assert.ok(statePath);
			if (process.platform !== "win32") {
				assert.equal(statSync(statePath).mode & 0o777, 0o600);
			}

			const reloaded = await UsagePersistenceStore.open({ stateDir: tmpDir, flushDebounceMs: 0 });
			assert.equal(reloaded.getDailyLicenseSpend("lic-async:2026-12-31"), 420);
			assert.equal(reloaded.isRevoked("jti", "jti-423-durable"), true);
			assert.equal(reloaded.isHealthy(), true);

			// removeRevocation MUST also survive immediate restart without manual flush()
			assert.equal(store.removeRevocation("jti", "jti-423-durable"), true);
			const reloadedAfterUnrevoke = await UsagePersistenceStore.open({ stateDir: tmpDir, flushDebounceMs: 0 });
			assert.equal(reloadedAfterUnrevoke.isRevoked("jti", "jti-423-durable"), false);
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("F-07: releaseRoutes rejects inherited prototype clinicPublicKeys and CloudRelayServer terminates unresponsive edge WS after 2 missed PONGs", async () => {
		const keys = generateEd25519KeyPair();
		const tenantId = randomUUID();
		const rawBody = JSON.stringify({
			tenantId,
			nodeFingerprint: "hw-proto-test-01",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.10.0",
		});
		const ts = String(Date.now());
		const nonce = `nonce-${randomUUID()}`;
		const sig = sign(
			null,
			Buffer.from(`DENTE_CP_UPDATE_CHECK:${ts}:${nonce}:${rawBody}`, "utf8"),
			keys.privateKeyPem,
		).toString("base64url");

		// Inherited prototype key MUST NOT be accepted even with a valid Ed25519 signature
		const inheritedKeys = Object.create({ [tenantId]: keys.publicKeyPem }) as Readonly<Record<string, string>>;
		const reqHeaders: Record<string, string> = {
			"content-type": "application/json",
			"x-dente-node-timestamp": ts,
			"x-dente-node-nonce": nonce,
			"x-dente-node-signature": sig,
		};
		const fakeReq = Object.assign(Readable.from([rawBody]), {
			method: "POST",
			url: "/api/control-plane/updates/check",
			headers: reqHeaders,
		}) as http.IncomingMessage;
		const fakeRes = {} as http.ServerResponse;
		let sentStatus = 0;
		let sentBody: Record<string, unknown> = {};
		const handled = await handleControlPlaneReleaseRoute({
			req: fakeReq,
			res: fakeRes,
			rawUrl: "/api/control-plane/updates/check",
			pathOnly: "/api/control-plane/updates/check",
			releaseManager: new ReleaseManagerService(new InMemoryControlPlaneRepository()),
			expectedAdminSecret: undefined,
			clinicPublicKeys: inheritedKeys,
			seenNonces: new BoundedTtlMap<string, true>({ maxEntries: 16, ttlMs: 60_000 }),
			logger: createRelayLogger({ silent: true }),
			isRateLimited: () => false,
			readLimitedBodyText: async () => rawBody,
			sendJson: (_r, code, body) => {
				sentStatus = code;
				sentBody = body;
			},
		});
		assert.equal(handled, true);
		assert.equal(sentStatus, 401);
		assert.equal(sentBody.error, "INVALID_NODE_SIGNATURE");

		// Heartbeat loop terminates unresponsive edge WS after 2 missed PONGs
		server = createCloudRelayServer({
			authToken: "hb-test-token-423",
			controlPlaneEnabled: false,
			silentLogs: true,
			heartbeatIntervalMs: 30,
		});
		const addr = await server.start();
		const edgeWs = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
			headers: {
				authorization: "Bearer hb-test-token-423",
				"x-dente-clinic-id": "clinic-hb-silent",
			},
		});
		await new Promise<void>((resolve, reject) => {
			edgeWs.once("open", () => resolve());
			edgeWs.once("error", reject);
		});
		// Do NOT send any PING/PONG responses -> server must terminate socket after ~3 ticks (~90ms)
		await new Promise<void>((resolve, reject) => {
			const timeout = setTimeout(() => reject(new Error("Expected edge WS to be terminated on missed PONGs")), 1500);
			edgeWs.once("close", () => {
				clearTimeout(timeout);
				resolve();
			});
		});
		assert.equal(server.getRegistry().clinics.get("clinic-hb-silent"), undefined);
	});
});
