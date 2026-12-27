import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import {
	applyModelManifestV2,
	getActiveModelManifestV2,
	recordModelCallOutcome,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	resolveSealedAiGatewayRoute,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "../../ai/modelManifestV2.js";
import {
	getLiveModelAvailabilityReport,
	loadManifestFromDiskCache,
	notifyNetworkOnlineRecovered,
	resetModelManifestSyncStateForTest,
	syncModelManifestNow,
} from "../../ai/modelManifestSyncService.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import { AiPrivacyBlockedError } from "../../ai/privacy/index.js";
import { pool } from "../../db/client.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerAiModelsSyncRoutes } from "../../routes/aiModelsSyncRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

function canonicalUnsignedManifest(manifest: Omit<ModelManifestV2, "ed25519SignatureBase64">): string {
	return JSON.stringify(manifest);
}

async function readDiskJsonText(target: string): Promise<string> {
	return fs.readFile(target, "utf8");
}

describe("Live ModelManifestV2 Online Sync, Sealed Keys & Honest Availability Reporting", () => {
	const ORG_ID = randomUUID();
	const USER_ID = randomUUID();
	let tmpDir: string;
	let cachePath: string;
	let server: http.Server;
	let serverUrl: string;
	let publicKeyPem: string;
	let privateKeyPem: string;
	let servedPayload: Record<string, unknown> = {};
	let serverStatusCode = 200;
	let serverOnline = true;
	let app: FastifyInstance;
	let authHeaders: Record<string, string>;

	before(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-manifest-sync-"));
		cachePath = path.join(tmpDir, "model-manifest-v2.cache.json");

		const keys = generateKeyPairSync("ed25519");
		publicKeyPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
		privateKeyPem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

		server = http.createServer((_req, res) => {
			if (!serverOnline) {
				res.destroy();
				return;
			}
			res.writeHead(serverStatusCode, { "Content-Type": "application/json" });
			res.end(JSON.stringify(servedPayload));
		});
		await new Promise<void>((resolve) => {
			server.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		serverUrl = `http://127.0.0.1:${addr.port}/ai-gateway/v1/manifest.v2.json`;

		try {
			await pool.query(
				`INSERT INTO organizations (id, name, inn) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
				[ORG_ID, "Manifest Sync Test Clinic", "7701999111"],
			);
			await pool.query(
				`INSERT INTO users (id, organization_id, full_name, role, password_hash, is_active)
				 VALUES ($1, $2, 'Доктор Тест Манифест', 'owner', 'hash', true)
				 ON CONFLICT (id) DO NOTHING`,
				[USER_ID, ORG_ID],
			);
		} catch (err) {
			console.warn("DB setup notice for manifest sync route tests:", err);
		}

		app = Fastify({ logger: false });
		await app.register(idempotencyPlugin);
		await app.register(registerAiModelsSyncRoutes);
		await app.ready();

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		const staffToken = signToken(
			{
				userId: USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				fullName: "Доктор Тест Манифест",
			},
			secret,
			3600,
		);
		authHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			Authorization: `Bearer ${staffToken}`,
		};
	});

	after(async () => {
		resetModelManifestSyncStateForTest();
		resetModelAvailabilityOutcomes();
		await app.close();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await fs.rm(tmpDir, { recursive: true, force: true });
	});

	function buildSignedManifest(
		overrides: Partial<ModelManifestV2>,
		withBogusSecret = false,
	): Record<string, unknown> {
		const unsigned: Omit<ModelManifestV2, "ed25519SignatureBase64"> = {
			...SEED_MODEL_MANIFEST_V2,
			...overrides,
		};
		const sig = sign(
			null,
			Buffer.from(canonicalUnsignedManifest(unsigned), "utf8"),
			privateKeyPem,
		).toString("base64");
		return {
			...unsigned,
			ed25519SignatureBase64: sig,
			...(withBogusSecret ? { apiKey: "sk-secret-do-not-leak-in-disk-cache" } : {}),
		};
	}

	it("1. Syncs signed ModelManifestV2 from live HTTP endpoint, strips secrets on disk, and corrects MINE-24 clock skew", async () => {
		resetModelManifestSyncStateForTest();
		resetModelAvailabilityOutcomes();
		serverStatusCode = 200;
		serverOnline = true;

		const fiveHoursAheadIso = new Date(Date.now() + 5 * 60 * 60_000).toISOString();
		const expiresFourHoursAheadIso = new Date(Date.now() + 4 * 60 * 60_000).toISOString();
		servedPayload = buildSignedManifest(
			{
				manifestSeq: 2,
				issuedAtIso: new Date().toISOString(),
				serverNowIso: fiveHoursAheadIso,
				expiresAtIso: expiresFourHoursAheadIso,
			},
			false,
		);
		const expiredSkewRes = await syncModelManifestNow({
			force: true,
			trigger: "manual",
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			requireSignature: true,
			cacheFilePath: cachePath,
		});
		assert.equal(expiredSkewRes.synced, false);
		assert.equal(expiredSkewRes.errorCode, "manifest_apply_rejected");
		assert.match(expiredSkewRes.errorMessage || "", /MANIFEST_EXPIRED/);

		const expiresSixHoursAheadIso = new Date(Date.now() + 6 * 60 * 60_000).toISOString();
		servedPayload = buildSignedManifest(
			{
				manifestSeq: 2,
				issuedAtIso: new Date().toISOString(),
				serverNowIso: fiveHoursAheadIso,
				expiresAtIso: expiresSixHoursAheadIso,
				slots: {
					...SEED_MODEL_MANIFEST_V2.slots,
					clinical_vision: {
						models: ["gpt-6.2-sol", "gemini-3.6-flash"],
						provider: "gemini",
						maxOutputTokens: 4096,
						deprecatedModels: ["gemini-1.5-pro-old"],
					},
				},
			},
			true,
		);

		const res = await syncModelManifestNow({
			force: true,
			trigger: "startup",
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			requireSignature: true,
			cacheFilePath: cachePath,
		});

		assert.equal(res.synced, true);
		assert.equal(res.source, "remote_network");
		assert.equal(res.manifestSeq, 2);
		assert.equal(res.signatureVerified, true);
		assert.equal(res.antiRollbackPassed, true);
		assert.ok(Math.abs(res.clockOffsetMs - 5 * 60 * 60_000) < 60_000);
		assert.equal(getActiveModelManifestV2().manifestSeq, 2);
		assert.equal(getActiveModelManifestV2().slots.clinical_vision.models[0], "gpt-6.2-sol");

		// Ensure API secret fields are stripped before writing cache to disk and reloadable by SUT
		const cachedDiskRaw = await readDiskJsonText(cachePath);
		const diskObj = JSON.parse(cachedDiskRaw) as Record<string, unknown>;
		assert.equal("apiKey" in diskObj, false);
		assert.equal(diskObj.manifestSeq, 2);
	});

	it("2. Rejects tampered Ed25519 signature and monotonic manifestSeq rollback", async () => {
		const validManifest = buildSignedManifest({ manifestSeq: 5 });
		applyModelManifestV2(validManifest, { publicKeyPem, requireSignature: true });

		// Tamper with payload after signing -> signature verification MUST fail
		const tamperedPayload = {
			...validManifest,
			manifestSeq: 6,
		};
		servedPayload = tamperedPayload;
		const tamperedRes = await syncModelManifestNow({
			force: true,
			trigger: "manual",
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			requireSignature: true,
			cacheFilePath: cachePath,
		});
		assert.equal(tamperedRes.synced, false);
		assert.equal(tamperedRes.errorCode, "signature_invalid");
		assert.equal(getActiveModelManifestV2().manifestSeq, 5);

		// Monotonic rollback seq=3 < active seq=5 MUST be blocked even with valid signature
		servedPayload = buildSignedManifest({ manifestSeq: 3 });
		const rollbackRes = await syncModelManifestNow({
			force: true,
			trigger: "manual",
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			requireSignature: true,
			cacheFilePath: cachePath,
		});
		assert.equal(rollbackRes.synced, false);
		assert.equal(rollbackRes.antiRollbackPassed, false);
		assert.equal(rollbackRes.errorCode, "manifest_rollback_rejected");
		assert.equal(getActiveModelManifestV2().manifestSeq, 5);
	});

	it("3. Handles offline disconnect gracefully from disk cache and auto-syncs on network recovery", async () => {
		resetModelManifestSyncStateForTest();
		servedPayload = buildSignedManifest({ manifestSeq: 7 });
		await syncModelManifestNow({
			force: true,
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			cacheFilePath: cachePath,
		});

		// Simulate cold start while offline (reset RAM cache, drop server socket)
		resetModelManifestV2Cache();
		serverOnline = false;
		const offlineRes = await syncModelManifestNow({
			force: true,
			trigger: "startup",
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			cacheFilePath: cachePath,
		});
		assert.equal(offlineRes.synced, false);
		assert.equal(offlineRes.errorCode, "network_offline");
		assert.equal(offlineRes.summary.onlineState, "offline");
		assert.equal(getActiveModelManifestV2().manifestSeq, 7);

		// Load explicitly from disk cache verifies persistence
		resetModelManifestV2Cache();
		const diskLoaded = await loadManifestFromDiskCache({ cacheFilePath: cachePath, publicKeyPem });
		assert.equal(diskLoaded.loaded, true);
		assert.equal(diskLoaded.manifest?.manifestSeq, 7);

		// Recover network with seq=8 -> notifyNetworkOnlineRecovered syncs immediately
		serverOnline = true;
		servedPayload = buildSignedManifest({ manifestSeq: 8 });
		const recoveredRes = await notifyNetworkOnlineRecovered({
			manifestEndpointUrl: serverUrl,
			allowLocalHttp: true,
			publicKeyPem,
			cacheFilePath: cachePath,
		});
		assert.equal(recoveredRes.synced, true);
		assert.equal(recoveredRes.source, "remote_network");
		assert.equal(recoveredRes.manifestSeq, 8);
		assert.equal(recoveredRes.summary.onlineState, "online");
	});

	it("4. Honestly reports unavailable/deprecated models (gpt-6.2-sol HTTP 410 / 429 / rf_only) and routes around them", async () => {
		resetModelManifestSyncStateForTest();
		resetModelAvailabilityOutcomes();

		// Record gpt-6.2-sol returning 410 Gone (deprecated/unavailable) on clinical_vision
		recordModelCallOutcome({
			slot: "clinical_vision",
			modelId: "gpt-6.2-sol",
			provider: "gemini",
			ok: false,
			httpStatus: 410,
			detail: "HTTP 410 Model gpt-6.2-sol deprecated",
			fallbackModelId: "gemini-3.6-flash",
		});

		const report = await getLiveModelAvailabilityReport({
			privacyModeOverride: "anonymized_cloud",
		});
		const badGpt = report.unavailableModels.find(
			(m) => m.slot === "clinical_vision" && m.modelId === "gpt-6.2-sol",
		);
		assert.ok(badGpt);
		assert.equal(badGpt.status, "unavailable");
		assert.equal(badGpt.reason, "deprecated_404_410");
		assert.equal(badGpt.httpStatus, 410);
		assert.equal(badGpt.fallbackActive, true);
		assert.equal(badGpt.fallbackModelId, "gemini-3.6-flash");
		// Clinician message must NOT contain dev jargon
		assert.equal(/HTTP|API|UUID|LLM/i.test(badGpt.userMessageRu), false);

		// Router automatically skips recorded unavailable model
		recordModelCallOutcome({
			slot: "clinical_reasoning",
			modelId: "gemini-3.6-flash",
			provider: "agentrouter",
			ok: false,
			httpStatus: 404,
			fallbackModelId: "gpt-6.2-sol",
		});
		const routed = routeClinicalTask({
			messages: [{ role: "user", content: "Проведи глубокий разбор сложного эндодонтического случая 46 зуба" }],
			speedMode: "deep_reasoning",
		});
		assert.notEqual(routed.model, "gemini-3.6-flash");

		// rf_only blocks foreign cloud models cleanly and reports rf_only_blocked
		const rfReport = await getLiveModelAvailabilityReport({
			privacyModeOverride: "rf_only",
		});
		const blockedVision = rfReport.unavailableModels.find(
			(m) => m.slot === "clinical_vision",
		);
		assert.ok(blockedVision);
		assert.equal(blockedVision.reason, "rf_only_blocked");
		assert.throws(
			() =>
				resolveSealedAiGatewayRoute({
					slot: "flagship_vision_critic",
					privacyMode: "rf_only",
					routingMode: "custom_byok",
					byokProvider: "openai",
					byokApiKey: "dummy-byok-test",
				}),
			AiPrivacyBlockedError,
		);
	});

	it("5. Fastify endpoints enforce tenant auth and return sanitized availability/manifest without secrets", async () => {
		const unauth = await app.inject({
			method: "GET",
			url: "/api/ai/models/availability",
		});
		assert.equal(unauth.statusCode, 401);

		const availRes = await app.inject({
			method: "GET",
			url: "/api/ai/models/availability",
			headers: authHeaders,
		});
		assert.equal(availRes.statusCode, 200);
		const body = availRes.json() as {
			ok: boolean;
			availability: { manifestVersion: string; activeSlots: unknown[] };
		};
		assert.equal(body.ok, true);
		assert.equal(body.availability.manifestVersion, "v2");
		assert.ok(Array.isArray(body.availability.activeSlots) && body.availability.activeSlots.length >= 6);

		const manifestRes = await app.inject({
			method: "GET",
			url: "/api/ai/model-manifest",
			headers: authHeaders,
		});
		assert.equal(manifestRes.statusCode, 200);
		const rawText = manifestRes.body;
		assert.equal(rawText.includes("ed25519SignatureBase64"), false);
		assert.equal(rawText.includes("sk-secret"), false);
		const etag = manifestRes.headers.etag;
		assert.equal(typeof etag, "string");
		assert.ok(etag && etag.startsWith('W/"'));
		assert.equal(
			manifestRes.headers["cache-control"],
			"private, max-age=60, must-revalidate",
		);

		const notModifiedRes = await app.inject({
			method: "GET",
			url: "/api/ai/model-manifest",
			headers: {
				...authHeaders,
				"if-none-match": etag,
			},
		});
		assert.equal(notModifiedRes.statusCode, 304);
		assert.equal(notModifiedRes.body, "");

		const staleEtagRes = await app.inject({
			method: "GET",
			url: "/api/ai/model-manifest",
			headers: {
				...authHeaders,
				"if-none-match": 'W/"stale-etag-000"',
			},
		});
		assert.equal(staleEtagRes.statusCode, 200);
	});
});
