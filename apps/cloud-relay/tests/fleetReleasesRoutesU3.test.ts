import assert from "node:assert/strict";
import { randomUUID, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { signReleaseManifestEd25519 } from "@dental/control-plane";
import {
	createCloudRelayServer,
	generateEd25519KeyPair,
	type CloudRelayServer,
} from "../src/index.js";
import { RELAY_ROUTE_ALLOWLIST } from "../src/relayRouteAllowlist.js";
import { extractComposeServiceBlock } from "./deploySplitBrainContractScanner.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");
const ADMIN_SECRET = "u3-admin-secret-high-entropy-0123456789";

async function collectU3DeployConfigDefects(rootDir: string): Promise<{
	readonly defects: readonly string[];
	readonly edgeBlockRe: RegExp;
}> {
	const [nginxConf, prodCompose, caddyfile, releaseWorkflow] = await Promise.all([
		readFile(path.join(rootDir, "apps/web/nginx.conf"), "utf8"),
		readFile(path.join(rootDir, "deploy/rf-prod/docker-compose.prod.yml"), "utf8"),
		readFile(path.join(rootDir, "deploy/rf-prod/Caddyfile"), "utf8"),
		readFile(path.join(rootDir, ".github/workflows/release.yml"), "utf8"),
	]);
	const defects: string[] = [];
	const webBlock = extractComposeServiceBlock(prodCompose, "dente-web");
	if (!/web_assets_archive:/.test(prodCompose)) defects.push("missing web_assets_archive volume");
	if (!/:\/srv\/dente-web-assets\/assets:ro/.test(webBlock)) defects.push("missing /srv/dente-web-assets/assets:ro mount in dente-web");
	if (webBlock.includes(":/usr/share/nginx/html/assets")) defects.push("volume shadows /usr/share/nginx/html/assets");
	if (!/location \^~ \/assets\//.test(nginxConf)) defects.push("missing location ^~ /assets/");
	if (!/try_files \$uri @archived_assets;/.test(nginxConf)) defects.push("missing @archived_assets fallback");
	if (!/root \/srv\/dente-web-assets;/.test(nginxConf)) defects.push("missing archived assets root");
	const edgeMatch = /@cp_admin_only\s*\{\s*path_regexp\s+(\S+)/.exec(caddyfile);
	const edgePattern = edgeMatch?.[1] ?? "";
	if (!edgePattern) defects.push("Caddyfile missing @cp_admin_only path_regexp");
	if (!/workflow_dispatch:/.test(releaseWorkflow)) defects.push("release.yml missing workflow_dispatch");
	if (!/tags:\s*\n\s*- "v\*"/.test(releaseWorkflow)) defects.push("release.yml missing v* tag trigger");
	for (const requiredSecret of [
		"DENTE_RELEASE_ED25519_PRIVATE_KEY_PEM",
		"WIN_CSC_LINK",
		"WIN_PUBLISHER_NAME",
		"exit 1",
	]) {
		if (!releaseWorkflow.includes(requiredSecret)) {
			defects.push(`release.yml missing fail-closed guard: ${requiredSecret}`);
		}
	}
	return { defects, edgeBlockRe: new RegExp(edgePattern || "^$") };
}

function signNodeRequest(
	domainPrefix: string,
	rawBody: string,
	privateKeyPem: string,
	nonce: string,
): Record<string, string> {
	const ts = String(Date.now());
	const canonical = Buffer.from(`${domainPrefix}:${ts}:${nonce}:${rawBody}`, "utf8");
	const sig = sign(null, canonical, privateKeyPem).toString("base64url");
	return {
		"content-type": "application/json",
		"x-dente-node-timestamp": ts,
		"x-dente-node-nonce": nonce,
		"x-dente-node-signature": sig,
	};
}

describe("RemoteUpdate U3 — cloud-relay release HTTP routes, admin auth & nginx/CI contracts", () => {
	let server: CloudRelayServer | null = null;

	afterEach(async () => {
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("keeps control-plane release routes out of clinic tunnel allowlist and enforces 401/403 timingSafeEqual admin auth", async () => {
		for (const forbiddenPrefix of [
			"/api/control-plane/releases",
			"/api/control-plane/fleet",
			"/api/control-plane/updates",
		]) {
			assert.equal(
				RELAY_ROUTE_ALLOWLIST.some((r) => r.path.startsWith(forbiddenPrefix)),
				false,
				`${forbiddenPrefix} must NEVER be exposed through clinic tunnel allowlist`,
			);
		}

		const releaseRootKeys = generateEd25519KeyPair();
		const clinicAKeys = generateEd25519KeyPair();
		const clinicBKeys = generateEd25519KeyPair();
		const tenantA = randomUUID();
		const tenantB = randomUUID();

		server = createCloudRelayServer({
			controlPlaneAllowInMemory: true,
			controlPlaneAdminSecret: ADMIN_SECRET,
			controlPlaneRateLimitPerMinute: 100,
			releaseRootPublicKeys: { "root-u3": releaseRootKeys.publicKeyPem },
			releaseCanaryMinSampleSize: 2,
			releaseCanaryRollbackThresholdBps: 200,
			clinicPublicKeys: {
				[tenantA]: clinicAKeys.publicKeyPem,
				[tenantB]: clinicBKeys.publicKeyPem,
			},
			silentLogs: true,
		});
		const addr = await server.start();
		const base = `http://${addr.host}:${addr.port}`;

		// Missing admin header -> 401 on GET /releases, POST /releases, POST /kill-switch
		for (const [method, url] of [
			["GET", `${base}/api/control-plane/releases`],
			["POST", `${base}/api/control-plane/releases`],
			["POST", `${base}/api/control-plane/releases/${randomUUID()}/kill-switch`],
		] as const) {
			const missingRes = await fetch(url, { method, signal: AbortSignal.timeout(5000) });
			assert.equal(missingRes.status, 401, `${method} ${url} without secret must return 401`);

			const wrongRes = await fetch(url, {
				method,
				headers: { "x-control-plane-admin-secret": "wrong-secret-0123456789" },
				signal: AbortSignal.timeout(5000),
			});
			assert.equal(wrongRes.status, 403, `${method} ${url} with wrong secret must return 403`);
		}

		// Publish signed release via admin POST
		const nowMs = Date.now();
		const manifest = signReleaseManifestEd25519(
			{
				version: "2026.12.2",
				versionSeq: 2,
				channel: "stable",
				platform: "desktop_win",
				minNativeVersionCode: 100,
				minSchemaVersion: "0358_egisz_outbox_rls",
				artifactUrl: "https://updates.example.test/DENTE-2026.12.2.exe",
				sha256: "c".repeat(64),
				sizeBytes: 25_000_000,
				isDelta: true,
				releaseNotesRu: "Плановое обновление.",
				mandatory: false,
				keyId: "root-u3",
				publishedAtIso: new Date(nowMs - 60_000).toISOString(),
				expiresAtIso: new Date(nowMs + 24 * 60 * 60_000).toISOString(),
			},
			releaseRootKeys.privateKeyPem,
		);
		const pubRes = await fetch(`${base}/api/control-plane/releases`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": ADMIN_SECRET,
			},
			body: JSON.stringify({ manifest, rolloutPct: 100 }),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(pubRes.status, 201);
		const pubJson: unknown = await pubRes.json();
		const releaseId = String(Reflect.get(Object(Reflect.get(Object(Reflect.get(Object(pubJson), "data")), "artifact")), "id"));

		// Unsigned update check -> 401
		const unsignedCheck = await fetch(`${base}/api/control-plane/updates/check`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				tenantId: tenantB,
				nodeFingerprint: "clinic-b-node-01",
				platform: "desktop_win",
				channel: "stable",
				currentVersion: "2026.12.1",
				currentVersionSeq: 1,
				migrationHead: "0358_egisz_outbox_rls",
				nativeVersionCode: 100,
			}),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(unsignedCheck.status, 401);

		// Signed heartbeat from Clinic A with rollback + 1 healthy canary node => global kill-switch active
		const hb1Body = JSON.stringify({
			tenantId: tenantA,
			nodeFingerprint: "clinic-a-canary-01",
			platform: "desktop_win",
			channel: "canary",
			currentVersion: "2026.12.1",
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
			rolledBackFromVersion: "2026.12.2",
		});
		const hb1Res = await fetch(`${base}/api/control-plane/fleet/heartbeat`, {
			method: "POST",
			headers: signNodeRequest("DENTE_CP_FLEET_HEARTBEAT", hb1Body, clinicAKeys.privateKeyPem, "hb-nonce-0001"),
			body: hb1Body,
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(hb1Res.status, 200);

		// Replaying the exact same nonce -> 401
		const replayRes = await fetch(`${base}/api/control-plane/fleet/heartbeat`, {
			method: "POST",
			headers: signNodeRequest("DENTE_CP_FLEET_HEARTBEAT", hb1Body, clinicAKeys.privateKeyPem, "hb-nonce-0001"),
			body: hb1Body,
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(replayRes.status, 401);

		const hb2Body = JSON.stringify({
			tenantId: tenantB,
			nodeFingerprint: "clinic-b-canary-02",
			platform: "desktop_win",
			channel: "canary",
			currentVersion: "2026.12.2",
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
		});
		const hb2Res = await fetch(`${base}/api/control-plane/fleet/heartbeat`, {
			method: "POST",
			headers: signNodeRequest("DENTE_CP_FLEET_HEARTBEAT", hb2Body, clinicBKeys.privateKeyPem, "hb-nonce-0002"),
			body: hb2Body,
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(hb2Res.status, 200);
		assert.equal(
			Reflect.get(Object(Reflect.get(Object(await hb2Res.json()), "data")), "globalCanaryKillSwitchActive"),
			true,
		);

		// Clinic B update check is blocked globally with ZERO tenantA leak
		const checkBBody = JSON.stringify({
			tenantId: tenantB,
			nodeFingerprint: "clinic-b-stable-09",
			platform: "desktop_win",
			channel: "stable",
			currentVersion: "2026.12.1",
			currentVersionSeq: 1,
			migrationHead: "0358_egisz_outbox_rls",
			nativeVersionCode: 100,
		});
		const checkBRes = await fetch(`${base}/api/control-plane/updates/check`, {
			method: "POST",
			headers: signNodeRequest("DENTE_CP_UPDATE_CHECK", checkBBody, clinicBKeys.privateKeyPem, "chk-nonce-0001"),
			body: checkBBody,
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(checkBRes.status, 200);
		const checkBText = await checkBRes.text();
		assert.equal(checkBText.includes(tenantA), false);
		assert.equal(Reflect.get(Object(Reflect.get(Object(JSON.parse(checkBText)), "data")), "killSwitchActive"), true);

		// Admin kill-switch toggle returns 200
		const ksRes = await fetch(`${base}/api/control-plane/releases/${releaseId}/kill-switch`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": ADMIN_SECRET,
			},
			body: JSON.stringify({ active: true, reason: "Проверка ручной остановки." }),
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(ksRes.status, 200);

		// Admin GET /releases returns both releases and aggregate canaryStats
		const listRes = await fetch(`${base}/api/control-plane/releases?platform=desktop_win`, {
			headers: { "x-control-plane-admin-secret": ADMIN_SECRET },
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(listRes.status, 200);
		const listData = Reflect.get(Object(await listRes.json()), "data");
		assert.equal(Reflect.get(Object(Reflect.get(Object(listData), "canaryStats")), "killSwitchTriggered"), true);

		// Verify real deploy/nginx/Caddyfile/release.yml contracts against live parsed edge regex
		const { defects, edgeBlockRe } = await collectU3DeployConfigDefects(repoRoot);
		assert.deepEqual(defects, []);
		assert.equal(edgeBlockRe.test("/api/control-plane/releases"), true);
		assert.equal(edgeBlockRe.test("/api/control-plane/releases/abc/kill-switch"), true);
		assert.equal(edgeBlockRe.test("/api/control-plane/fleet/heartbeat"), true);
		assert.equal(edgeBlockRe.test("/api/control-plane/updates/check"), true);
		assert.equal(edgeBlockRe.test("/api/control-plane/plans"), false);
	});
});
