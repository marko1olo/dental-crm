/**
 * B6 / S4-1+S4-2 — relay allowlist SSOT and fail-closed channel authentication.
 *
 * S4-1: the relay-server allowlist (chunkProtocol.ts) and the API tunnel allowlist
 * (relaySecurity.ts) are two independent literals that drifted apart; any divergence
 * between them must fail this test (SSOT equality gate).
 *
 * S4-2: when a clinic Ed25519 public key is configured on the relay, a connection
 * that fails to present a verifiable handshake must be REJECTED (fail-closed),
 * not accepted on the bearer token alone.
 */

import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";
import { WebSocket } from "ws";
import {
	createCloudRelayServer,
	createHandshakeProof,
	generateEd25519KeyPair,
	type CloudRelayServer,
} from "../src/index.js";
// B6 / S4-1 SSOT gate: canonical list, edge-side mirror, and the public alias.
import { RELAY_ROUTE_ALLOWLIST as CANONICAL_ALLOWLIST } from "../src/relayRouteAllowlist.js";
import { RELAY_ROUTE_ALLOWLIST as MIRROR_ALLOWLIST } from "../../api/src/services/cloudRelay/relayRouteAllowlist.js";
import { ALLOWED_RELAY_ROUTES } from "../src/chunkProtocol.js";

describe("B6 / S4 — relay allowlist SSOT & fail-closed channel auth", () => {
	let server: CloudRelayServer | null = null;
	const openSockets: WebSocket[] = [];

	afterEach(async () => {
		for (const ws of openSockets) {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.close();
			}
		}
		openSockets.length = 0;
		if (server) {
			await server.stop();
			server = null;
		}
	});

	it("S4-1 SSOT: relay-server and tunnel allowlists are exactly equal — any drift fails the test", () => {
		const canonicalPaths = CANONICAL_ALLOWLIST.map((r) => `${r.path}${r.exact ? " (exact)" : ""}`);
		const mirrorPaths = MIRROR_ALLOWLIST.map((r) => `${r.path}${r.exact ? " (exact)" : ""}`);
		assert.deepEqual(
			mirrorPaths,
			canonicalPaths,
			"Edge-side mirror (apps/api/src/services/cloudRelay/relayRouteAllowlist.ts) must equal the canonical " +
				"SSOT (apps/cloud-relay/src/relayRouteAllowlist.ts). " +
				`Canonical-only entries: ${canonicalPaths.filter((p) => !mirrorPaths.includes(p)).join(", ") || "none"}. ` +
				`Mirror-only entries: ${mirrorPaths.filter((p) => !canonicalPaths.includes(p)).join(", ") || "none"}. ` +
				"Update both modules in the same commit, never one list alone.",
		);
		// Guard against a literal reintroduced at the alias site.
		assert.strictEqual(ALLOWED_RELAY_ROUTES, CANONICAL_ALLOWLIST);
	});

	it("S4-1 SSOT: payment/messenger webhook routes are present in both allowlists", () => {
		const criticalRoutes = [
			"/api/webhooks/sbp",
			"/api/webhooks/whatsapp",
			"/api/sbp/webhook",
			"/api/whatsapp/webhook",
			"/api/telegram/webhook",
			"/api/max/webhook",
			"/api/vk/webhook",
		];
		for (const route of criticalRoutes) {
			assert.ok(
				CANONICAL_ALLOWLIST.some((r) => r.path === route),
				`Canonical relay allowlist must contain ${route}`,
			);
			assert.ok(
				MIRROR_ALLOWLIST.some((r) => r.path === route),
				`Edge tunnel allowlist must contain ${route} — its absence silently drops payment/messenger webhooks`,
			);
		}
	});

	async function upgradeStatusCode(config: {
		authToken?: string;
		clinicPublicKeys?: Record<string, string>;
		headers: Record<string, string>;
	}): Promise<{ status: number; opened: boolean }> {
		server = createCloudRelayServer({
			// S09-2: explicit RAM opt-in — these tests exercise relay logic, not PG wiring.
			controlPlaneAllowInMemory: true,
			authToken: config.authToken,
			clinicPublicKeys: config.clinicPublicKeys,
			silentLogs: true,
		});
		const addr = await server.start();
		const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, { headers: config.headers });
		openSockets.push(ws);
		return await new Promise<{ status: number; opened: boolean }>((resolve, reject) => {
			const timeout = setTimeout(() => reject(new Error("Upgrade handshake timed out")), 5000);
			ws.on("unexpected-response", (_req, res) => {
				clearTimeout(timeout);
				resolve({ status: res.statusCode ?? 0, opened: false });
			});
			ws.on("open", () => {
				clearTimeout(timeout);
				ws.close();
				resolve({ status: 101, opened: true });
			});
			ws.on("error", (err) => {
				clearTimeout(timeout);
				reject(err);
			});
		});
	}

	it("S4-2 fail-closed: configured clinic key + missing Ed25519 handshake → channel rejected (no auth token)", async () => {
		const keys = generateEd25519KeyPair();
		const result = await upgradeStatusCode({
			clinicPublicKeys: { "clinic-fc": keys.publicKeyPem },
			headers: { "x-dente-clinic-id": "clinic-fc" },
		});
		assert.equal(result.opened, false, "fail-open: channel was accepted without any Ed25519 handshake");
		assert.equal(result.status, 401);
	});

	it("S4-2 fail-closed: valid bearer alone is not enough when a clinic key is configured", async () => {
		const keys = generateEd25519KeyPair();
		const result = await upgradeStatusCode({
			authToken: "relay-bearer-secret",
			clinicPublicKeys: { "clinic-fc": keys.publicKeyPem },
			headers: {
				authorization: "Bearer relay-bearer-secret",
				"x-dente-clinic-id": "clinic-fc",
			},
		});
		assert.equal(result.opened, false, "fail-open: bearer leaked → tunnel intercepted without Ed25519");
		assert.equal(result.status, 401);
	});

	it("fail-closed guard: valid bearer + valid Ed25519 handshake is still accepted", async () => {
		const keys = generateEd25519KeyPair();
		const proof = createHandshakeProof("clinic-fc", keys.privateKeyPem);
		const result = await upgradeStatusCode({
			authToken: "relay-bearer-secret",
			clinicPublicKeys: { "clinic-fc": keys.publicKeyPem },
			headers: {
				authorization: "Bearer relay-bearer-secret",
				"x-dente-clinic-id": "clinic-fc",
				"x-dente-ed25519-key-id": proof.keyId,
				"x-dente-ed25519-timestamp": String(proof.timestampMs),
				"x-dente-ed25519-nonce": proof.nonce,
				"x-dente-ed25519-signature": proof.signatureBase64Url,
			},
		});
		assert.equal(result.opened, true);
	});

	it("fail-closed guard: forged Ed25519 signature is rejected", async () => {
		const keys = generateEd25519KeyPair();
		const other = generateEd25519KeyPair();
		const proof = createHandshakeProof("clinic-fc", other.privateKeyPem);
		const result = await upgradeStatusCode({
			authToken: "relay-bearer-secret",
			clinicPublicKeys: { "clinic-fc": keys.publicKeyPem },
			headers: {
				authorization: "Bearer relay-bearer-secret",
				"x-dente-clinic-id": "clinic-fc",
				"x-dente-ed25519-key-id": proof.keyId,
				"x-dente-ed25519-timestamp": String(proof.timestampMs),
				"x-dente-ed25519-nonce": proof.nonce,
				"x-dente-ed25519-signature": proof.signatureBase64Url,
			},
		});
		assert.equal(result.status, 401);
	});
});
