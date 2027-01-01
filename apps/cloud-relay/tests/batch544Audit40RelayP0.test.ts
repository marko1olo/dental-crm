import assert from "node:assert/strict";
import { createHash, sign } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";
import { WebSocket } from "ws";
import {
	createCloudRelayServer,
	createEgressWsAgent,
	createHandshakeProof,
	EgressProxyClient,
	generateEd25519KeyPair,
	isRouteAllowedForRelay,
	loadCloudRelayServerConfigFromEnv,
	parseEgressProxyUrl,
	type CloudRelayServer,
} from "../src/index.js";
import { RELAY_ROUTE_ALLOWLIST as CANONICAL_ALLOWLIST } from "../src/relayRouteAllowlist.js";
import { RELAY_ROUTE_ALLOWLIST as MIRROR_ALLOWLIST } from "../../api/src/services/cloudRelay/relayRouteAllowlist.js";
import { inspectDeploySplitBrainContract } from "./deploySplitBrainContractScanner.js";

const require = createRequire(import.meta.url);
const lanTlsCjs: {
	ensureClinicLanTlsFiles: (opts: {
		userDataDir: string;
		clinicHex?: string;
		httpsPort?: number;
		lanIps?: string[];
	}) => {
		leafCertPath: string;
		leafKeyPath: string;
	};
} = require("../../../electron/src/lanTlsAndDiscovery.cjs");

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");

function makeEncryptedSnapshotBytes(tag: string): { readonly body: Buffer; readonly sha256: string } {
	const body = Buffer.concat([
		Buffer.from("DENTETB2", "ascii"),
		Buffer.from(`encrypted-payload-${tag}-0123456789abcdef`, "utf8"),
	]);
	const sha256 = createHash("sha256").update(body).digest("hex");
	return { body, sha256 };
}

function signOffsiteRequest(params: {
	readonly clinicId: string;
	readonly artifactKind: "snapshot" | "delta";
	readonly sha256: string;
	readonly idempotencyKey: string;
	readonly privateKeyPem: string;
	readonly nonce: string;
}): Record<string, string> {
	const ts = String(Date.now());
	const canonical = Buffer.from(
		`DENTE_OFFSITE_VAULT_INGEST:${params.clinicId}:${params.artifactKind}:${params.sha256}:${params.idempotencyKey}:${ts}:${params.nonce}`,
		"utf8",
	);
	const signature = sign(null, canonical, params.privateKeyPem).toString("base64url");
	return {
		"x-dente-clinic-id": params.clinicId,
		"x-dente-artifact-kind": params.artifactKind,
		"x-dente-payload-sha256": params.sha256,
		"idempotency-key": params.idempotencyKey,
		"x-dente-node-timestamp": ts,
		"x-dente-node-nonce": params.nonce,
		"x-dente-node-signature": signature,
	};
}

describe("Batch544 Audit40 — Cloud Relay P0 Security & Deploy Hardening", () => {
	let server: CloudRelayServer | null = null;
	const sockets: WebSocket[] = [];
	const tempDirs: string[] = [];

	afterEach(async () => {
		for (const ws of sockets) {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.close();
			}
		}
		sockets.length = 0;
		if (server) {
			await server.stop();
			server = null;
		}
		while (tempDirs.length > 0) {
			const dir = tempDirs.pop();
			if (dir) fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("A40-12: offsite-vault rejects shared CLOUD_RELAY_TOKEN, accepts dedicated token & clinic-bound Ed25519, blocks symlinks and invalid clinicId", async () => {
		const storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b544-vault-"));
		tempDirs.push(storageDir);
		const clinicA = generateEd25519KeyPair();
		const clinicB = generateEd25519KeyPair();
		const sharedToken = "shared-relay-bearer-secret-0123456789";
		const dedicatedVaultToken = "dedicated-offsite-vault-token-9876543210";

		// Env loader MUST NOT fall back to CLOUD_RELAY_TOKEN
		const savedDir = process.env.CLOUD_RELAY_OFFSITE_VAULT_DIR;
		const savedVaultTok = process.env.CLOUD_RELAY_OFFSITE_VAULT_TOKEN;
		const savedRelayTok = process.env.CLOUD_RELAY_TOKEN;
		try {
			process.env.CLOUD_RELAY_OFFSITE_VAULT_DIR = storageDir;
			delete process.env.CLOUD_RELAY_OFFSITE_VAULT_TOKEN;
			process.env.CLOUD_RELAY_TOKEN = sharedToken;
			const loaded = loadCloudRelayServerConfigFromEnv();
			assert.equal(loaded.offsiteVault?.authToken, undefined);
		} finally {
			if (savedDir === undefined) delete process.env.CLOUD_RELAY_OFFSITE_VAULT_DIR;
			else process.env.CLOUD_RELAY_OFFSITE_VAULT_DIR = savedDir;
			if (savedVaultTok === undefined) delete process.env.CLOUD_RELAY_OFFSITE_VAULT_TOKEN;
			else process.env.CLOUD_RELAY_OFFSITE_VAULT_TOKEN = savedVaultTok;
			if (savedRelayTok === undefined) delete process.env.CLOUD_RELAY_TOKEN;
			else process.env.CLOUD_RELAY_TOKEN = savedRelayTok;
		}

		// Misconfigured offsiteVault.authToken === authToken with no clinic keys -> fail-closed 503
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: sharedToken,
			offsiteVault: { storageDir, authToken: sharedToken },
			silentLogs: true,
		});
		const misAddr = await server.start();
		const snap = makeEncryptedSnapshotBytes("misconfig");
		const misRes = await fetch(`http://${misAddr.host}:${misAddr.port}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${sharedToken}`,
				"x-dente-clinic-id": "clinic-a",
				"x-dente-artifact-kind": "snapshot",
				"x-dente-payload-sha256": snap.sha256,
				"idempotency-key": "idem-mis-1",
			},
			body: snap.body,
		});
		assert.equal(misRes.status, 503);
		await server.stop();

		// Proper config: distinct vault token + clinicPublicKeys
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: sharedToken,
			clinicPublicKeys: {
				"clinic-a": clinicA.publicKeyPem,
				"clinic-b": clinicB.publicKeyPem,
			},
			offsiteVault: { storageDir, authToken: dedicatedVaultToken },
			silentLogs: true,
		});
		const addr = await server.start();
		const ingestUrl = `http://${addr.host}:${addr.port}/api/offsite-vault/ingest`;

		// Shared CLOUD_RELAY_TOKEN MUST be rejected with 401
		const sharedRes = await fetch(ingestUrl, {
			method: "POST",
			headers: {
				authorization: `Bearer ${sharedToken}`,
				"x-dente-clinic-id": "clinic-a",
				"x-dente-artifact-kind": "snapshot",
				"x-dente-payload-sha256": snap.sha256,
				"idempotency-key": "idem-shared-1",
			},
			body: snap.body,
		});
		assert.equal(sharedRes.status, 401);

		// Cross-clinic Ed25519 signature (clinicB signing clinicA upload) MUST fail 401
		const crossSigRes = await fetch(ingestUrl, {
			method: "POST",
			headers: signOffsiteRequest({
				clinicId: "clinic-a",
				artifactKind: "snapshot",
				sha256: snap.sha256,
				idempotencyKey: "idem-cross-1",
				privateKeyPem: clinicB.privateKeyPem,
				nonce: "vault-nonce-cross-0001",
			}),
			body: snap.body,
		});
		assert.equal(crossSigRes.status, 401);

		// Valid clinic-bound Ed25519 signature -> 200; replay -> 401
		const validSigHeaders = signOffsiteRequest({
			clinicId: "clinic-a",
			artifactKind: "snapshot",
			sha256: snap.sha256,
			idempotencyKey: "idem-ed-1",
			privateKeyPem: clinicA.privateKeyPem,
			nonce: "vault-nonce-valid-0001",
		});
		const validEdRes = await fetch(ingestUrl, {
			method: "POST",
			headers: validSigHeaders,
			body: snap.body,
		});
		assert.equal(validEdRes.status, 200);
		const replayEdRes = await fetch(ingestUrl, {
			method: "POST",
			headers: validSigHeaders,
			body: snap.body,
		});
		assert.equal(replayEdRes.status, 401);

		// Dedicated vault token succeeds and writes artifact cleanly
		const snap2 = makeEncryptedSnapshotBytes("dedicated");
		const dedicatedRes = await fetch(ingestUrl, {
			method: "POST",
			headers: {
				authorization: `Bearer ${dedicatedVaultToken}`,
				"x-dente-clinic-id": "clinic-b",
				"x-dente-artifact-kind": "snapshot",
				"x-dente-payload-sha256": snap2.sha256,
				"idempotency-key": "idem-ded-1",
			},
			body: snap2.body,
		});
		assert.equal(dedicatedRes.status, 200);

		// Invalid clinicId containing ".." rejected with 400
		const badClinicRes = await fetch(ingestUrl, {
			method: "POST",
			headers: {
				authorization: `Bearer ${dedicatedVaultToken}`,
				"x-dente-clinic-id": "clinic..escape",
				"x-dente-artifact-kind": "snapshot",
				"x-dente-payload-sha256": snap2.sha256,
				"idempotency-key": "idem-bad-1",
			},
			body: snap2.body,
		});
		assert.equal(badClinicRes.status, 400);

		// Symlink directory inside storageDir rejected with 400 (no write outside root)
		const outsideDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b544-outside-"));
		tempDirs.push(outsideDir);
		const symlinkClinicPath = path.join(storageDir, "clinic-sym");
		const linkType = process.platform === "win32" ? "junction" : "dir";
		await fsp.symlink(outsideDir, symlinkClinicPath, linkType);
		const symRes = await fetch(ingestUrl, {
			method: "POST",
			headers: {
				authorization: `Bearer ${dedicatedVaultToken}`,
				"x-dente-clinic-id": "clinic-sym",
				"x-dente-artifact-kind": "snapshot",
				"x-dente-payload-sha256": snap2.sha256,
				"idempotency-key": "idem-sym-1",
			},
			body: snap2.body,
		});
		assert.equal(symRes.status, 400);
		assert.deepEqual(await fsp.readdir(outsideDir), []);
	});

	it("A40-13 / A40-24: /edge WS enforces SAFE_SEGMENT_RE, blocks shared-bearer takeover (409), enforces 4 MiB maxPayload, and hardens parseForwardTarget", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const sharedToken = "b544-shared-edge-bearer-secret-123456";
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: sharedToken,
			clinicPublicKeys: { "clinic-ed": clinicKeys.publicKeyPem },
			silentLogs: true,
		});
		const addr = await server.start();

		const upgradeStatus = async (headers: Record<string, string>): Promise<{ status: number; ws: WebSocket | null }> => {
			const ws = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, { headers });
			return await new Promise((resolve) => {
				ws.once("unexpected-response", (_req, res) => {
					resolve({ status: res.statusCode ?? 0, ws: null });
				});
				ws.once("open", () => {
					sockets.push(ws);
					resolve({ status: 101, ws });
				});
				ws.once("error", () => {
					// Expected on rejected HTTP upgrade
				});
			});
		};

		// Invalid clinic IDs (including "a..b", ".", "/", encoded chars) rejected 400
		for (const badId of ["..", "clinic..evil", ".", "clinic/sub", "clinic%2e%2e"]) {
			const res = await upgradeStatus({
				authorization: `Bearer ${sharedToken}`,
				"x-dente-clinic-id": badId,
			});
			assert.equal(res.status, 400, `Expected 400 for clinicId=${badId}`);
		}

		// Shared bearer clinic connects first -> 101
		const firstShared = await upgradeStatus({
			authorization: `Bearer ${sharedToken}`,
			"x-dente-clinic-id": "clinic-shared",
		});
		assert.equal(firstShared.status, 101);
		assert.ok(firstShared.ws);

		// Second shared-bearer client attempting takeover of active clinic-shared -> 409 Conflict; first stays OPEN
		const hijackAttempt = await upgradeStatus({
			authorization: `Bearer ${sharedToken}`,
			"x-dente-clinic-id": "clinic-shared",
		});
		assert.equal(hijackAttempt.status, 409);
		assert.equal(firstShared.ws.readyState, WebSocket.OPEN);

		// Direct registry guard: registerClinic refuses shared-bearer overwrite of active socket
		const probeSocket = new WebSocket(`ws://${addr.host}:${addr.port}/edge`, {
			headers: {
				authorization: `Bearer ${sharedToken}`,
				"x-dente-clinic-id": "clinic-probe-registry",
			},
		});
		sockets.push(probeSocket);
		await new Promise<void>((resolve, reject) => {
			probeSocket.once("open", () => resolve());
			probeSocket.once("error", reject);
		});
		assert.equal(
			server.getRegistry().registerClinic({
				clinicId: "clinic-shared",
				ws: probeSocket,
				connectedAtMs: Date.now(),
				protocolVersion: 1,
				authMode: "shared_bearer",
				lastHeartbeatAtMs: Date.now(),
			}),
			false,
		);
		assert.equal(firstShared.ws.readyState, WebSocket.OPEN);

		// Ed25519-pinned clinic reconnect CAN supersede its own previous socket cleanly
		const proof1 = createHandshakeProof("clinic-ed", clinicKeys.privateKeyPem);
		const ed1 = await upgradeStatus({
			authorization: `Bearer ${sharedToken}`,
			"x-dente-clinic-id": "clinic-ed",
			"x-dente-ed25519-key-id": proof1.keyId,
			"x-dente-ed25519-timestamp": String(proof1.timestampMs),
			"x-dente-ed25519-nonce": proof1.nonce,
			"x-dente-ed25519-signature": proof1.signatureBase64Url,
		});
		assert.equal(ed1.status, 101);
		const proof2 = createHandshakeProof("clinic-ed", clinicKeys.privateKeyPem);
		const ed2 = await upgradeStatus({
			authorization: `Bearer ${sharedToken}`,
			"x-dente-clinic-id": "clinic-ed",
			"x-dente-ed25519-key-id": proof2.keyId,
			"x-dente-ed25519-timestamp": String(proof2.timestampMs),
			"x-dente-ed25519-nonce": proof2.nonce,
			"x-dente-ed25519-signature": proof2.signatureBase64Url,
		});
		assert.equal(ed2.status, 101);

		// Oversized WS payload (5 MiB > 4 MiB maxPayload) closes socket with 1009
		const oversizedCloseCode = await new Promise<number>((resolve, reject) => {
			assert.ok(ed2.ws);
			ed2.ws.once("close", (code) => resolve(code));
			ed2.ws.once("error", () => {
				// ws emits close after 1009 error
			});
			ed2.ws.send(Buffer.alloc(5 * 1024 * 1024, 0x41), { binary: true }, (err) => {
				if (err) reject(err);
			});
		});
		assert.equal(oversizedCloseCode, 1009);

		// parseForwardTarget rejects encoded traversal / dotted clinicId
		for (const badPath of ["/portal/clinic%2e%2eevil/api/health", "/portal/clinic..evil/api/health"]) {
			const fwdRes = await fetch(`http://${addr.host}:${addr.port}${badPath}`);
			assert.equal(fwdRes.status, 404, `Expected 404 for ${badPath}`);
		}
	});

	it("A40-15: egressProxy rejects socks4/socks4a, enforces rejectUnauthorized on TLS CONNECT proxy, and exposes destroy()/close()", async () => {
		assert.equal(parseEgressProxyUrl("socks4://127.0.0.1:1080"), null);
		assert.equal(parseEgressProxyUrl("socks4a://127.0.0.1:1080"), null);
		assert.throws(() => createEgressWsAgent({ proxyUrl: "socks4://127.0.0.1:1080" }), /Unsupported/);
		assert.throws(() => createEgressWsAgent({ proxyUrl: "socks4a://127.0.0.1:1080" }), /Unsupported/);
		assert.throws(() => new EgressProxyClient({ proxyUrl: "socks4://127.0.0.1:1080" }), /Unsupported/);

		// Real self-signed HTTPS proxy server: rejectUnauthorized=true MUST fail handshake, while false connects
		const tlsDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b544-tls-"));
		tempDirs.push(tlsDir);
		const tlsFiles = lanTlsCjs.ensureClinicLanTlsFiles({
			userDataDir: tlsDir,
			clinicHex: "b544proxy",
			httpsPort: 4443,
			lanIps: ["127.0.0.1"],
		});
		const certPair = {
			key: await fsp.readFile(tlsFiles.leafKeyPath),
			cert: await fsp.readFile(tlsFiles.leafCertPath),
		};
		const proxyServer = https.createServer({ key: certPair.key, cert: certPair.cert });
		proxyServer.on("connect", (_req, clientSocket) => {
			clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
			clientSocket.end();
		});
		await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
		const proxyPort = (proxyServer.address() as { port: number }).port;
		const strictClient = new EgressProxyClient({
			proxyUrl: `https://127.0.0.1:${proxyPort}`,
			rejectUnauthorized: true,
			timeoutMs: 3000,
		});
		const relaxedClient = new EgressProxyClient({
			proxyUrl: `https://127.0.0.1:${proxyPort}`,
			rejectUnauthorized: false,
			timeoutMs: 3000,
		});
		try {
			await assert.rejects(
				() =>
					strictClient.fetch("https://example.invalid/ping", {
						method: "GET",
						headers: {},
						body: null,
						signal: AbortSignal.timeout(3000),
					}),
				/certificate|self[- ]signed|unable to verify/i,
			);
			await assert.rejects(
				() =>
					relaxedClient.fetch("https://example.invalid/ping", {
						method: "GET",
						headers: {},
						body: null,
						signal: AbortSignal.timeout(3000),
					}),
				/CONNECT failed with HTTP 502/,
			);
			strictClient.destroy();
			relaxedClient.close();
			assert.equal(strictClient.getStatus().enabled, true);
			assert.equal(relaxedClient.getStatus().protocol, "https");
		} finally {
			strictClient.destroy();
			relaxedClient.destroy();
			await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
		}
	});

	it("A40-13: WS handshake & offsite-vault reject prototype-pollution clinicId like constructor/toString", async () => {
		const storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b544-proto-"));
		tempDirs.push(storageDir);
		const clinicKeys = generateEd25519KeyPair();
		const sharedToken = "b544-shared-edge-proto-token-123456";
		const dedicatedVaultToken = "b544-dedicated-vault-proto-987654";
		server = createCloudRelayServer({
			controlPlaneEnabled: false,
			authToken: sharedToken,
			clinicPublicKeys: { "clinic-real": clinicKeys.publicKeyPem },
			offsiteVault: { storageDir, authToken: dedicatedVaultToken },
			silentLogs: true,
		});
		const addr = await server.start();
		const snap = makeEncryptedSnapshotBytes("proto");
		for (const protoClinic of ["constructor", "__proto__", "toString"]) {
			const res = await fetch(`http://${addr.host}:${addr.port}/api/offsite-vault/ingest`, {
				method: "POST",
				headers: signOffsiteRequest({
					clinicId: protoClinic,
					artifactKind: "snapshot",
					sha256: snap.sha256,
					idempotencyKey: `idem-${protoClinic}`,
					privateKeyPem: clinicKeys.privateKeyPem,
					nonce: `nonce-proto-${protoClinic}`,
				}),
				body: snap.body,
			});
			assert.equal(res.status, 401, `Expected 401 for prototype clinicId=${protoClinic}`);
		}
	});

	it("A40-22 / A40-17: removes /api/offsite-vault from both allowlists and hardens deploy manifests", async () => {
		assert.equal(CANONICAL_ALLOWLIST.some((e) => e.path === "/api/offsite-vault"), false);
		assert.equal(MIRROR_ALLOWLIST.some((e) => e.path === "/api/offsite-vault"), false);
		assert.equal(isRouteAllowedForRelay("/api/offsite-vault/ingest"), false);

		const report = await inspectDeploySplitBrainContract(repoRoot);
		const rfCaddy = report.rfCaddyfile;
		assert.match(rfCaddy, /connect-src[^"]*wss:\/\/portal\.dentecrm\.ru/);
		assert.match(
			rfCaddy,
			/reverse_proxy \{\$UPDATES_S3_UPSTREAM:https:\/\/s3\.ru-1\.storage\.selcloud\.ru\}[\s\S]*?transport http \{\s*tls\s*\}/,
		);

		const rootCaddy = report.cloudCaddyfile;
		assert.match(rootCaddy, /\(dente_public_security_headers\)/);
		assert.match(rootCaddy, /Strict-Transport-Security/);
		assert.match(rootCaddy, /Content-Security-Policy/);
		assert.match(rootCaddy, /booking\.\{\$DOMAIN\}, my\.\{\$DOMAIN\}, lab\.\{\$DOMAIN\} \{\s*import dente_public_security_headers/);

		const prodCompose = report.cloudCompose;
		assert.equal(prodCompose.includes("admin@dente.pro"), false);
		assert.match(prodCompose, /ACME_EMAIL=\$\{ACME_EMAIL:-ops@dentecrm\.ru\}/);
		for (const requiredEnv of [
			"CLINIC_ORG_ID=",
			"CLINIC_RELAY_CLINIC_ID=",
			"CLINIC_PORTAL_DATA_PATH=",
			"CLINIC_LAB_ORDERS_PATH=",
			"LAB_API_TOKEN=",
		]) {
			assert.equal(prodCompose.includes(requiredEnv), true, `Missing ${requiredEnv} in docker-compose.prod.yml`);
		}
		assert.match(prodCompose, /dente-booking-server[\s\S]*?read_only:\s*true[\s\S]*?cap_drop:[\s\S]*?- ALL[\s\S]*?no-new-privileges:true/);

		const cpCompose = report.rfControlCompose;
		assert.match(cpCompose, /CLOUD_RELAY_TRUSTED_PROXY_CIDRS=\$\{CLOUD_RELAY_TRUSTED_PROXY_CIDRS:-127\.0\.0\.1\/32,10\.0\.0\.0\/8,172\.16\.0\.0\/12\}/);
		assert.match(cpCompose, /DENTE_RELEASE_ALLOWED_ARTIFACT_HOSTS=\$\{DENTE_RELEASE_ALLOWED_ARTIFACT_HOSTS:-updates\.dentecrm\.ru\}/);

		const zoneFile = report.coreDnsZonefile;
		assert.match(zoneFile, /^ns1\s+IN\s+A\s+\d{1,3}(?:\.\d{1,3}){3}$/m);

		const rfProdCompose = report.rfProdCompose;
		for (const envName of [
			"CLOUD_RELAY_TOKEN=",
			"CLOUD_RELAY_CLINIC_ID=",
			"CLOUD_RELAY_PRIVATE_KEY_PEM=",
			"CLOUD_RELAY_PUBLIC_KEY_PEM=",
			"CLOUD_RELAY_REQUIRE_ED25519=",
		]) {
			const matches = rfProdCompose.match(new RegExp(envName, "g")) ?? [];
			assert.equal(matches.length, 2, `Expected ${envName} on both api-1 and api-2 in rf-prod/docker-compose.prod.yml`);
		}

		assert.match(
			report.sealedCompose,
			/CLOUD_RELAY_TRUSTED_PROXY_CIDRS=\$\{CLOUD_RELAY_TRUSTED_PROXY_CIDRS:-127\.0\.0\.1\/32,10\.0\.0\.0\/8,172\.16\.0\.0\/12\}/,
		);
	});
});
