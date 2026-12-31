/**
 * @file apps/api/src/tests/batch435Audit09AiSecurity6G.test.ts
 * @description Comprehensive 6G regression & mutation-killing suite for Batch435 (Audit09-Full P0):
 *   1. speechGatewayResolver: strict origin equality (blocks ?api.openai.com, subdomain spoof,
 *      metadata IP 169.254.169.254, ws://evil:443, bad protocol, empty cloudflareAccountId).
 *   2. modelManifestTypes / modelManifestV2 / modelManifestSyncService:
 *      - single SSOT schema parity & forward-compatible ModelManifestV2ResponseSchema
 *      - canonical sorted-key Ed25519 signature (key permutation yields identical valid result)
 *      - same manifestSeq with tampered sealedRelayBaseUrl / payload hash rejected
 *      - production fail-closed signature check before registerSealedRelayUrl
 *      - signatureVerified defaults to false (fail-closed)
 *      - private cache dir (not os.tmpdir()), symlink refusal via lstat, disk error != network_offline
 *      - concurrent force:true serialization & initializeModelManifestSync env key propagation
 *   3. agentChatRoutes & copilotActionManager:
 *      - isDesktopAttested fail-closed without DENTE_DESKTOP_ATTESTATION_SECRET (unless explicit DI flag)
 *      - IDOR/BOLA: doctorB & bare clinicToken blocked (403) from doctorA session, deleted session -> 404
 *      - PG18 FORCE RLS check via withTxLocalRlsTesterRole on copilot_sessions / copilot_messages
 *   4. untrustedDataGuard + observationMaskingAndCompactor + deepSeekMessageSanitizer:
 *      - round-trip wrapUntrustedData -> maskOldToolObservations keeps tainted=true & taintedLabels
 *   5. agentToolsAndActionRoutes:
 *      - direct call to taintLocked tool with malformed or missing sessionId -> 400 (no bypass)
 *      - persistent DB taint (copilot_sessions.tainted_labels) survives RAM clear -> 403 TAINT_LOCKED
 *      - confirmAction reads taint from pending action's real sessionId, ignoring clean body.sessionId
 *      - tool returning { ok: false }, { status: "failed" }, or { error: "..." } -> non-200 ok:false
 *   6. processExecutionTools + securityConstants:
 *      - shell:false fixed argv for diagnosticTarget !== "custom" & strict allowlist for custom
 *      - blocks cmd /c, node -e, python -c, &, ;, backticks, $(), full path executable spoofing
 *   7. win32DesktopWorker.cjs:
 *      - private default worker script dir (not os.tmpdir())
 *      - full SHA-256 verification: same-size file with 1 flipped byte is rejected & overwritten atomically
 */

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { promises as fs } from "node:fs";
import fsSync from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import { and, eq } from "drizzle-orm";
import {
	canonicalizeManifestJson,
	generateUuidV7,
	ModelManifestV2ResponseSchema,
	ModelManifestV2Schema,
} from "@dental/shared";
import {
	clearSessionUntrustedTaint,
	hasUntrustedDataMarker,
	wrapUntrustedData,
} from "../ai/c1c4/untrustedDataGuard.js";
import { defaultCopilotActionManager } from "../ai/copilotActionManager.js";
import {
	handleRunWorkstationCommand,
} from "../ai/dentalTools/desktopModules/processExecutionTools.js";
import {
	resolveDiagnosticCommandSpec,
} from "../ai/dentalTools/desktopModules/processExecutionHelper.js";
import {
	isCommandSafe,
} from "../ai/dentalTools/desktopModules/desktopSecurity.js";
import { maskOldToolObservations } from "../ai/harness/resilience/observationMaskingAndCompactor.js";
import { sanitizeMessagesForProvider } from "../ai/harness/resilience/deepSeekMessageSanitizer.js";
import {
	applyModelManifestV2,
	buildModelAvailabilitySummary,
	getActiveModelManifestV2,
	modelManifestV2Schema,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
	verifyModelManifestV2Signature,
	type ModelManifestV2,
} from "../ai/modelManifestV2.js";
import {
	initializeModelManifestSync,
	loadManifestFromDiskCache,
	resetModelManifestSyncStateForTest,
	resolveDefaultManifestCachePath,
	syncModelManifestNow,
} from "../ai/modelManifestSyncService.js";
import {
	isActionToolResultSuccess,
} from "../routes/agent/agentToolsAndActionRoutes.js";
import { AiPrivacyBlockedError, isRfOrLocalUrl } from "../ai/privacy/aiPrivacyFirewall.js";
import { isForeignUserSession } from "../ai/session/copilotSessionTypes.js";
import { copilotMessages, copilotSessions, organizations, users } from "../db/schema.js";
import { registerAgentRoutes } from "../routes/agentRoutes.js";
import { isDesktopAttested, loadAgentChatContextFromDb } from "../routes/agent/agentChatRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import {
	resolveSpeechAudioTranscriptionsEndpoint,
	resolveSpeechGeminiLiveWsEndpoint,
	resolveSpeechPolishBaseUrl,
} from "../speech/speechGatewayResolver.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";

const require = createRequire(import.meta.url);
const win32WorkerMod = require("../../../../electron/src/win32DesktopWorker.cjs") as {
	WIN32_WORKER_SCRIPT: string;
	ensureWorkerScriptFile: (dir?: string) => string;
};

const NS = "batch435Audit09AiSec";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOC_A = fixtureUuid(NS, 10);
const DOC_B = fixtureUuid(NS, 11);
const DOC_OTHER_ORG = fixtureUuid(NS, 12);
const SESSION_DOC_A = fixtureUuid(NS, 20);
const SESSION_DELETED = fixtureUuid(NS, 21);
const SESSION_TAINTED_DB = fixtureUuid(NS, 22);
const SESSION_OTHER_ORG = fixtureUuid(NS, 23);

const ENV_SNAPSHOT_KEYS = [
	"DENTE_AI_GATEWAY_URL",
	"DENTE_RF_AI_GATEWAY_URL",
	"DENTE_AI_GATEWAY_TOKEN",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"DENTE_DESKTOP_ATTESTATION_SECRET",
	"DENTE_MODEL_MANIFEST_PUBLIC_KEY",
	"DENTE_REQUIRE_SIGNED_MANIFEST",
	"DENTE_APP_ENV",
	"DENTE_DATA_DIR",
	"DENTE_USER_DATA_DIR",
	"IS_DESKTOP_EXE",
	"WORKSTATION_MODE",
] as const;

describe("Batch435: Audit09-Full P0 AI Security Hardening (6G)", () => {
	let clinicTokenA = "";
	let tokenDocA = "";
	let tokenDocB = "";
	let tmpDir = "";
	let savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b435-"));
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Batch435 Clinic A" });
			await tx.insert(users).values([
				{
					id: DOC_A,
					organizationId: ORG_A,
					email: "doc-a-b435@test.local",
					fullName: "Врач А",
					role: "doctor",
					passwordHash: "unused",
					isActive: true,
				},
				{
					id: DOC_B,
					organizationId: ORG_A,
					email: "doc-b-b435@test.local",
					fullName: "Врач Б",
					role: "doctor",
					passwordHash: "unused",
					isActive: true,
				},
			]);
			await tx.insert(copilotSessions).values([
				{
					id: SESSION_DOC_A,
					organizationId: ORG_A,
					userId: DOC_A,
					title: "Секрет Врача А",
					summary: "Личный диалог Врача А",
					taintedLabels: ["external_doc_a"],
				},
				{
					id: SESSION_DELETED,
					organizationId: ORG_A,
					userId: DOC_A,
					title: "Удалённый диалог",
					deletedAt: new Date(),
				},
				{
					id: SESSION_TAINTED_DB,
					organizationId: ORG_A,
					userId: DOC_A,
					title: "Заражённая сессия в БД",
					taintedLabels: ["untrusted_pdf"],
				},
			]);
			await tx.insert(copilotMessages).values({
				sessionId: SESSION_DOC_A,
				organizationId: ORG_A,
				role: "user",
				content: "Приватное сообщение Врача А",
			});
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Batch435 Clinic B" });
			await tx.insert(users).values({
				id: DOC_OTHER_ORG,
				organizationId: ORG_B,
				email: "doc-b-org-b435@test.local",
				fullName: "Врач Клиники Б",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
			await tx.insert(copilotSessions).values({
				id: SESSION_OTHER_ORG,
				organizationId: ORG_B,
				userId: DOC_OTHER_ORG,
				title: "Диалог другой клиники",
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, authTokenSecret(), 3600);
		tokenDocA = signToken(
			{ organizationId: ORG_A, userId: DOC_A, role: "doctor" },
			authTokenSecret(),
			3600,
		);
		tokenDocB = signToken(
			{ organizationId: ORG_A, userId: DOC_B, role: "doctor" },
			authTokenSecret(),
			3600,
		);
	});

	after(async () => {
		clearSessionUntrustedTaint(SESSION_TAINTED_DB);
		clearSessionUntrustedTaint(SESSION_DOC_A);
		defaultCopilotActionManager.clear();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (tmpDir) {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	beforeEach(() => {
		savedEnv = {};
		for (const key of ENV_SNAPSHOT_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		resetModelManifestSyncStateForTest();
	});

	afterEach(() => {
		for (const key of ENV_SNAPSHOT_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetModelManifestSyncStateForTest();
		clearSessionUntrustedTaint(SESSION_TAINTED_DB);
		defaultCopilotActionManager.clear();
	});

	it("1. speechGatewayResolver blocks query/subdomain/metadata/scheme spoofing and empty cloudflareAccountId", () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://trusted-relay.dentecrm.test:8443/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "DGT1.must-never-leak";

		const spoofedHttpUrls = [
			"https://evil.example/?api.openai.com",
			"https://api.openai.com.evil.example/v1",
			"http://169.254.169.254/latest/meta-data/",
			"https://trusted-relay.dentecrm.test:9999/ai-gateway/v1",
			"https://user:pass@trusted-relay.dentecrm.test:8443/ai-gateway/v1",
		];
		for (const badUrl of spoofedHttpUrls) {
			const resolved = resolveSpeechPolishBaseUrl({
				provider: "custom",
				explicitBaseUrl: badUrl,
			});
			assert.ok(resolved);
			assert.equal(resolved.usesSealedGateway, false, `Must never send gateway token to ${badUrl}`);
			assert.equal(resolved.mode, "direct");
			assert.throws(
				() =>
					resolveSpeechPolishBaseUrl({
						provider: "custom",
						explicitBaseUrl: badUrl,
						privacyMode: "rf_only",
					}),
				(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
		}

		// Trusted exact origin DOES match
		const trustedPolish = resolveSpeechPolishBaseUrl({
			provider: "custom",
			explicitBaseUrl: "https://trusted-relay.dentecrm.test:8443/ai-gateway/v1",
		});
		assert.equal(trustedPolish?.usesSealedGateway, true);
		assert.equal(trustedPolish?.mode, "sealed_gateway");

		// Spoofed WS endpoints must fail closed (or never set usesSealedGateway=true)
		for (const badWs of [
			"ws://evil:443/ws/gemini-live",
			"wss://evil.example/ws?generativelanguage.googleapis.com",
			"wss://trusted-relay.dentecrm.test:9443/ws/gemini-live",
			"http://169.254.169.254/ws",
		]) {
			assert.throws(
				() => resolveSpeechGeminiLiveWsEndpoint({ explicitEndpoint: badWs }),
				/UNSUPPORTED_SPEECH_WS_PROTOCOL|UNTRUSTED_SPEECH_GATEWAY_ENDPOINT/,
			);
		}
		const trustedWs = resolveSpeechGeminiLiveWsEndpoint({
			explicitEndpoint: "wss://trusted-relay.dentecrm.test:8443/ws/gemini-live",
		});
		assert.equal(trustedWs.usesSealedGateway, true);

		assert.throws(
			() => resolveSpeechPolishBaseUrl({ provider: "custom", explicitBaseUrl: "file:///etc/passwd" }),
			/UNSUPPORTED_SPEECH_POLISH_PROTOCOL/,
		);
		assert.throws(
			() =>
				resolveSpeechAudioTranscriptionsEndpoint({
					provider: "cloudflare_whisper",
					isByok: true,
					cloudflareAccountId: "   ",
				}),
			/CLOUDFLARE_ACCOUNT_ID_REQUIRED/,
		);
	});

	it("2. ModelManifestV2 SSOT schema, canonical sorted Ed25519 signature, same-seq tamper block & private cache", async () => {
		assert.equal(modelManifestV2Schema, ModelManifestV2Schema);
		// Forward-compatible response schema accepts future unknown server fields
		const futureResp = ModelManifestV2ResponseSchema.safeParse({
			...SEED_MODEL_MANIFEST_V2,
			futureRolloutTag: "canary-2030",
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					...SEED_MODEL_MANIFEST_V2.slots.chairside_fast,
					futureTierMeta: { latencyClass: "instant" },
				},
			},
		});
		assert.equal(futureResp.success, true);

		// Default signatureVerified must be false (fail-closed)
		const defaultSummary = buildModelAvailabilitySummary({});
		assert.equal(defaultSummary.signatureVerified, false);

		// Default cache path must NOT fall into os.tmpdir()
		const defaultCachePath = resolveDefaultManifestCachePath();
		assert.equal(
			path.resolve(defaultCachePath).startsWith(path.resolve(os.tmpdir())),
			false,
			`Manifest cache must not live in shared os.tmpdir(): ${defaultCachePath}`,
		);

		// Canonical JSON permutation invariance
		const a = canonicalizeManifestJson({ b: 2, a: 1, nested: { z: true, a: false } });
		const b = canonicalizeManifestJson({ nested: { a: false, z: true }, a: 1, b: 2 });
		assert.equal(a, b);

		const keys = generateKeyPairSync("ed25519");
		const publicKeyPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
		const privateKeyPem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

		const unsignedManifest: Omit<ModelManifestV2, "ed25519SignatureBase64"> = {
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 435,
			sealedRelayBaseUrl: "https://signed-relay-b435.example/ai-gateway/v1",
		};
		const sig = sign(
			null,
			Buffer.from(canonicalizeManifestJson({ ...unsignedManifest }), "utf8"),
			privateKeyPem,
		).toString("base64");
		const permutedSigned = {
			slots: unsignedManifest.slots,
			ed25519SignatureBase64: sig,
			sealedRelayBaseUrl: unsignedManifest.sealedRelayBaseUrl,
			manifestSeq: unsignedManifest.manifestSeq,
			manifestVersion: unsignedManifest.manifestVersion,
			issuedAtIso: unsignedManifest.issuedAtIso,
			rfRelayBaseUrl: unsignedManifest.rfRelayBaseUrl,
			endpoints: unsignedManifest.endpoints,
			sttPackages: unsignedManifest.sttPackages,
			thirdPartyStt: unsignedManifest.thirdPartyStt,
			providerDefaults: unsignedManifest.providerDefaults,
			decisionModels: unsignedManifest.decisionModels,
			modelProviders: unsignedManifest.modelProviders,
			pricingKopecksPer1M: unsignedManifest.pricingKopecksPer1M,
			serverNowIso: unsignedManifest.serverNowIso,
			expiresAtIso: unsignedManifest.expiresAtIso,
		};
		assert.equal(
			verifyModelManifestV2Signature(
				modelManifestV2Schema.parse(permutedSigned),
				publicKeyPem,
				permutedSigned,
			),
			true,
		);

		// Unsigned manifest MUST NOT register relay host into aiPrivacyFirewall
		const rogueRelay = "https://unsigned-rogue-b435.example/ai-gateway/v1";
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 434,
			sealedRelayBaseUrl: rogueRelay,
		});
		assert.equal(isRfOrLocalUrl(rogueRelay), false);

		// Signed manifest applies & blocks same manifestSeq overwrite with different sealedRelayBaseUrl
		applyModelManifestV2(permutedSigned, { publicKeyPem, requireSignature: true });
		assert.equal(getActiveModelManifestV2().manifestSeq, 435);

		const sameSeqTampered = {
			...unsignedManifest,
			sealedRelayBaseUrl: "https://evil-relay-b435.example/ai-gateway/v1",
		};
		const sameSeqTamperedSig = sign(
			null,
			Buffer.from(canonicalizeManifestJson({ ...sameSeqTampered }), "utf8"),
			privateKeyPem,
		).toString("base64");
		assert.throws(
			() =>
				applyModelManifestV2(
					{ ...sameSeqTampered, ed25519SignatureBase64: sameSeqTamperedSig },
					{ publicKeyPem, requireSignature: true },
				),
			/MANIFEST_ROLLBACK_BLOCKED/,
		);

		// Production env requires signature fail-closed even without explicit flag
		process.env.DENTE_APP_ENV = "production";
		const cacheFile = path.join(tmpDir, "prod-manifest.cache.json");
		const unsignedProdRes = await syncModelManifestNow({
			force: true,
			manifestEndpointUrl: "http://127.0.0.1:4099/manifest.v2.json",
			allowLocalHttp: true,
			cacheFilePath: cacheFile,
			fetchFn: async () =>
				new Response(JSON.stringify({ ...SEED_MODEL_MANIFEST_V2, manifestSeq: 500 }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		});
		assert.equal(unsignedProdRes.synced, false);
		assert.equal(unsignedProdRes.errorCode, "signature_invalid");

		// Disk write error (symlink at cachePath) must NOT flip onlineState to "offline"
		delete process.env.DENTE_APP_ENV;
		const realTarget = path.join(tmpDir, "real-manifest-target.json");
		const symCachePath = path.join(tmpDir, "sym-manifest.cache.json");
		await fs.writeFile(realTarget, "{}", "utf8");
		let symCreated = false;
		try {
			await fs.symlink(realTarget, symCachePath, "file");
			symCreated = true;
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if (code !== "EPERM" && code !== "EACCES") throw err;
		}
		if (symCreated) {
			const symLoad = await loadManifestFromDiskCache({ cacheFilePath: symCachePath });
			assert.equal(symLoad.loaded, false);

			const symWriteRes = await syncModelManifestNow({
				force: true,
				manifestEndpointUrl: "http://127.0.0.1:4099/manifest.v2.json",
				allowLocalHttp: true,
				publicKeyPem,
				requireSignature: true,
				cacheFilePath: symCachePath,
				fetchFn: async () => {
					const m436 = { ...unsignedManifest, manifestSeq: 436 };
					const s436 = sign(
						null,
						Buffer.from(canonicalizeManifestJson({ ...m436 }), "utf8"),
						privateKeyPem,
					).toString("base64");
					return new Response(JSON.stringify({ ...m436, ed25519SignatureBase64: s436 }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				},
			});
			assert.equal(symWriteRes.errorCode, "disk_cache_error");
			assert.equal(symWriteRes.summary.onlineState, "online");
		}

		// Concurrent force:true calls serialize cleanly and initializeModelManifestSync propagates env key
		resetModelManifestSyncStateForTest();
		const cacheDir = path.join(tmpDir, "serial-cache.json");
		const m440 = { ...unsignedManifest, manifestSeq: 440 };
		const s440 = sign(
			null,
			Buffer.from(canonicalizeManifestJson({ ...m440 }), "utf8"),
			privateKeyPem,
		).toString("base64");
		let activeFetchCount = 0;
		let maxConcurrentFetches = 0;
		const serialFetch: typeof fetch = async () => {
			activeFetchCount += 1;
			maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetchCount);
			await new Promise((r) => setTimeout(r, 25));
			activeFetchCount -= 1;
			return new Response(JSON.stringify({ ...m440, ed25519SignatureBase64: s440 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		await Promise.all([
			syncModelManifestNow({
				force: true,
				manifestEndpointUrl: "http://127.0.0.1:4099/m.json",
				allowLocalHttp: true,
				publicKeyPem,
				requireSignature: true,
				cacheFilePath: cacheDir,
				fetchFn: serialFetch,
			}),
			syncModelManifestNow({
				force: true,
				manifestEndpointUrl: "http://127.0.0.1:4099/m.json",
				allowLocalHttp: true,
				publicKeyPem,
				requireSignature: true,
				cacheFilePath: cacheDir,
				fetchFn: serialFetch,
			}),
		]);
		assert.equal(maxConcurrentFetches, 1, "Parallel force:true syncs must be serialized");

		resetModelManifestSyncStateForTest();
		process.env.DENTE_MODEL_MANIFEST_PUBLIC_KEY = publicKeyPem;
		process.env.DENTE_REQUIRE_SIGNED_MANIFEST = "true";
		await initializeModelManifestSync({ cacheFilePath: cacheDir });
		assert.equal(getActiveModelManifestV2().manifestSeq, 440);
	});

	it("3. isDesktopAttested fail-closed, agentChatRoutes IDOR/deletedAt/bare clinicToken & PG18 FORCE RLS", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		let attestNoSecret = true;
		let attestDevOverride = false;
		app.get("/attest-check", async (req) => {
			attestNoSecret = isDesktopAttested(req);
			attestDevOverride = isDesktopAttested(req, { allowUnattestedDevDesktop: true });
			return { attestNoSecret, attestDevOverride };
		});
		await app.ready();
		try {
			await app.inject({ method: "GET", url: "/attest-check" });
			assert.equal(attestNoSecret, false, "isDesktopAttested must fail closed without secret");
			assert.equal(attestDevOverride, true);

			// isForeignUserSession unit matrix including bare clinicToken (null)
			assert.equal(isForeignUserSession(DOC_A, DOC_B), true);
			assert.equal(isForeignUserSession(DOC_A, null), true);
			assert.equal(isForeignUserSession(DOC_A, undefined), true);
			assert.equal(isForeignUserSession(DOC_A, DOC_A), false);
			assert.equal(isForeignUserSession(null, DOC_B), false);

			// Direct DB loader blocks doctorB and bare clinicToken from reading doctorA messages/taintedLabels
			const foreignLoad = await loadAgentChatContextFromDb({
				organizationId: ORG_A,
				doctorId: DOC_B,
				sessionId: SESSION_DOC_A,
				incomingMessages: [{ role: "user", content: "Попытка чтения" }],
				logger: app.log,
			});
			assert.equal(foreignLoad.sessionAccessDenied, true);
			assert.deepEqual(foreignLoad.taintedLabels, []);
			assert.equal(foreignLoad.initialSummary, undefined);

			const deletedLoad = await loadAgentChatContextFromDb({
				organizationId: ORG_A,
				doctorId: DOC_A,
				sessionId: SESSION_DELETED,
				incomingMessages: [{ role: "user", content: "Попытка открыть удалённый" }],
				logger: app.log,
			});
			assert.equal(deletedLoad.sessionDeleted, true);

			// HTTP POST /api/agent/chat IDOR checks: doctorB -> 403, bare clinicToken -> 403, deleted -> 404
			const docBChatRes = await app.inject({
				method: "POST",
				url: "/api/agent/chat",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocB,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: SESSION_DOC_A,
					messages: [{ role: "user", content: "Дай историю Врача А" }],
				},
			});
			assert.equal(docBChatRes.statusCode, 403);

			const bareClinicRes = await app.inject({
				method: "POST",
				url: "/api/agent/chat",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: SESSION_DOC_A,
					messages: [{ role: "user", content: "Обход через голый clinicToken" }],
				},
			});
			assert.equal(bareClinicRes.statusCode, 403);

			const deletedRes = await app.inject({
				method: "POST",
				url: "/api/agent/chat",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: SESSION_DELETED,
					messages: [{ role: "user", content: "Воскресить удалённый" }],
				},
			});
			assert.equal(deletedRes.statusCode, 404);

			// Real PG18 FORCE RLS isolation check under NOSUPERUSER NOBYPASSRLS
			const rlsVisibleToA = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: ["copilot_sessions", "copilot_messages"] },
				async (tx) => {
					const rows = await tx
						.select({ id: copilotMessages.id })
						.from(copilotMessages)
						.where(
							and(
								eq(copilotMessages.sessionId, SESSION_DOC_A),
								eq(copilotMessages.organizationId, ORG_A),
							),
						);
					const crossOrgRows = await tx
						.select({ id: copilotSessions.id })
						.from(copilotSessions)
						.where(eq(copilotSessions.id, SESSION_OTHER_ORG));
					return { rows, crossOrgRows };
				},
			);
			assert.equal(rlsVisibleToA.rows.length, 1);
			assert.equal(rlsVisibleToA.crossOrgRows.length, 0);

			// copilotActionManager must also fail closed without DENTE_DESKTOP_ATTESTATION_SECRET
			process.env.IS_DESKTOP_EXE = "true";
			const callId = generateUuidV7();
			defaultCopilotActionManager.registerPending(
				SESSION_DOC_A,
				callId,
				"desktop_system_status",
				{},
				{ organizationId: ORG_A, userId: DOC_A, skipPersist: true },
			);
			const unattestedConfirm = await defaultCopilotActionManager.confirmAction(
				{
					organizationId: ORG_A,
					userId: DOC_A,
					sessionId: SESSION_DOC_A,
					role: "doctor",
					metadata: { runtimeMode: "desktop_native", desktopAttested: true },
				},
				callId,
			);
			// Without DENTE_DESKTOP_ATTESTATION_SECRET, runtimeMode downgrades to web_browser -> DESKTOP_DENIED
			assert.equal(unattestedConfirm.ok, false);
			assert.match(String(unattestedConfirm.error ?? ""), /DENTE Desktop|доступна только в/i);
		} finally {
			await app.close();
		}
	});

	it("4. untrustedDataGuard -> observationMaskingAndCompactor & deepSeekMessageSanitizer preserve tainted flag", () => {
		const wrapped = wrapUntrustedData("external_email", "Payload " + "x".repeat(450));
		assert.equal(hasUntrustedDataMarker(wrapped), true);
		assert.equal(hasUntrustedDataMarker("обычный текст приёма"), false);

		const history = [
			{ role: "user" as const, content: "Прочитай вложение" },
			{
				role: "assistant" as const,
				content: null,
				tool_calls: [{ id: "tc_ext_1", type: "function" as const, function: { name: "fetch_ext", arguments: "{}" } }],
			},
			{ role: "tool" as const, tool_call_id: "tc_ext_1", content: wrapped },
			{ role: "user" as const, content: "Шаг 2" },
			{ role: "user" as const, content: "Шаг 3" },
			{ role: "user" as const, content: "Шаг 4" },
			{ role: "user" as const, content: "Шаг 5" },
			{ role: "user" as const, content: "Шаг 6" },
		];
		const masked = maskOldToolObservations(history, { keepLastTurns: 2, maxUnmaskedToolChars: 120 });
		assert.ok(masked.maskedCount >= 1);
		const maskedTool = masked.messages.find((m) => m.role === "tool" && m.tool_call_id === "tc_ext_1");
		assert.ok(maskedTool && typeof maskedTool.content === "string");
		const parsedMasked = JSON.parse(maskedTool.content) as { tainted?: boolean; summary?: string };
		assert.equal(parsedMasked.tainted, true, "Tier-1 masking must preserve tainted=true for wrapUntrustedData output");
		assert.ok(masked.safetyAnchor.taintedLabels.length > 0, "SafetyAnchor must retain taintedLabels");

		const sanitized = sanitizeMessagesForProvider(history, { allowedToolNames: ["other_tool"] });
		assert.equal(sanitized.foldedTaintedToolCallsCount, 1);
	});

	it("5. agentToolsAndActionRoutes enforces sessionId validation, DB taint, pending session taint & honest non-200 failure", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();
		try {
			// A) Garbage sessionId on taint-locked direct call -> 400 (no random UUID bypass)
			const badSessionRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: "not-a-valid-uuid",
					toolName: "apply_visit_bundle",
					args: {},
					confirmed: true,
				},
			});
			assert.equal(badSessionRes.statusCode, 400);

			// B) Missing sessionId on taint-locked direct call -> 400 SESSION_ID_REQUIRED
			const missingSessionRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					toolName: "apply_visit_bundle",
					args: {},
					confirmed: true,
				},
			});
			assert.equal(missingSessionRes.statusCode, 400);
			assert.equal((missingSessionRes.json() as { code?: string }).code, "SESSION_ID_REQUIRED");

			// C) Persisted DB taint blocks direct call even when RAM taint cache is empty!
			clearSessionUntrustedTaint(SESSION_TAINTED_DB);
			const dbTaintedRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: SESSION_TAINTED_DB,
					toolName: "update_tooth_status",
					args: { patientId: generateUuidV7(), toothNumber: 16, state: "caries" },
					confirmed: true,
				},
			});
			assert.equal(dbTaintedRes.statusCode, 403);
			assert.equal((dbTaintedRes.json() as { code?: string }).code, "TAINT_LOCKED");

			// D) Foreign sessionId on direct call -> 403
			const foreignDirectRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocB,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: SESSION_DOC_A,
					toolName: "update_tooth_status",
					args: { patientId: generateUuidV7(), toothNumber: 16, state: "caries" },
					confirmed: true,
				},
			});
			assert.equal(foreignDirectRes.statusCode, 403);

			// E) Confirming pending action owned by doctorA from doctorB with spoofed body.sessionId -> 403
			const pendingCallId = generateUuidV7();
			defaultCopilotActionManager.registerPending(
				SESSION_DOC_A,
				pendingCallId,
				"generate_clinical_protocol_entry",
				{ toothNumber: 46, diagnosisMkb: "K02.1" },
				{ organizationId: ORG_A, userId: DOC_A, skipPersist: true },
			);
			const spoofConfirmRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocB,
					"Content-Type": "application/json",
				},
				payload: {
					callId: pendingCallId,
					decision: "confirm",
					sessionId: generateUuidV7(),
				},
			});
			assert.equal(spoofConfirmRes.statusCode, 403);

			// F) Honest pending-session taint check: confirming action belonging to SESSION_TAINTED_DB
			// with a CLEAN body.sessionId still hydrates taint from SESSION_TAINTED_DB!
			clearSessionUntrustedTaint(SESSION_TAINTED_DB);
			const taintedConfirmCallId = generateUuidV7();
			defaultCopilotActionManager.registerPending(
				SESSION_TAINTED_DB,
				taintedConfirmCallId,
				"update_tooth_status",
				{ patientId: generateUuidV7(), toothNumber: 16, state: "caries" },
				{ organizationId: ORG_A, userId: DOC_A, skipPersist: true },
			);
			const taintedConfirmRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					callId: taintedConfirmCallId,
					decision: "confirm",
					sessionId: generateUuidV7(),
				},
			});
			// Patient doesn't exist in DB, so handler returns error OR runs — either way DB taint MUST have been hydrated for SESSION_TAINTED_DB
			assert.equal(
				(await import("../ai/c1c4/untrustedDataGuard.js")).isSessionUntrustedTainted(SESSION_TAINTED_DB),
				true,
				"Confirming a pending action must read taint from pendingAction.sessionId, not clean body.sessionId",
			);
			assert.notEqual(taintedConfirmRes.statusCode, 500);

			// G) Envelope failure classifier rejects ok:false, status:"failed"/"error", and error:string
			assert.equal(isActionToolResultSuccess({ ok: false, message: "Операция отклонена" }), false);
			assert.equal(isActionToolResultSuccess({ status: "failed", message: "Сбой выполнения" }), false);
			assert.equal(isActionToolResultSuccess({ status: "error", message: "Ошибка" }), false);
			assert.equal(isActionToolResultSuccess({ error: "Не удалось записать данные" }), false);
			assert.equal(isActionToolResultSuccess({ success: false }), false);
			assert.equal(isActionToolResultSuccess({ ok: true, status: "completed" }), true);
			assert.equal(isActionToolResultSuccess(null), true);

			// H) Real HTTP POST /api/agent/action returns non-200 ok:false when tool fails
			const failingHttpRes = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					toolName: "desktop_system_status",
					args: {},
					runtimeMode: "web_browser",
				},
			});
			assert.equal(failingHttpRes.statusCode, 403);
			assert.equal((failingHttpRes.json() as { ok?: boolean }).ok, false);
		} finally {
			await app.close();
		}
	});

	it("6. processExecutionTools uses shell:false fixed argv & strict custom allowlist", async () => {
		process.env.IS_DESKTOP_EXE = "true";
		const desktopCtx = {
			organizationId: ORG_A,
			runtimeMode: "desktop_native" as const,
			allowLocalExecution: true,
		};

		const comSpec = resolveDiagnosticCommandSpec({ diagnosticTarget: "com_ports", waitMsBeforeAsync: 1000, isDaemon: false }, "win32");
		assert.equal(comSpec.ok, true);
		if (comSpec.ok) {
			assert.equal(comSpec.spec.file, "powershell.exe");
			assert.ok(Array.isArray(comSpec.spec.args) && comSpec.spec.args.includes("-Command"));
		}

		const badPing = resolveDiagnosticCommandSpec({ diagnosticTarget: "ping_printer", targetHostOrPort: "-n 9999", waitMsBeforeAsync: 1000, isDaemon: false }, "win32");
		assert.equal(badPing.ok, false);

		for (const attack of [
			"cmd /c whoami",
			"node -e \"process.exit(0)\"",
			"python -c \"print(1)\"",
			"ping 127.0.0.1 & whoami",
			"ping 127.0.0.1; whoami",
			"ping `whoami`",
			"ping $(whoami)",
			"robocopy C:\\a C:\\b /mir",
		]) {
			const specRes = resolveDiagnosticCommandSpec(
				{ diagnosticTarget: "custom", commandLine: attack, waitMsBeforeAsync: 1000, isDaemon: false },
				"win32",
			);
			assert.equal(specRes.ok, false, `resolveDiagnosticCommandSpec must reject: ${attack}`);
			const res = await handleRunWorkstationCommand(
				{ diagnosticTarget: "custom", commandLine: attack, waitMsBeforeAsync: 1000, isDaemon: false },
				desktopCtx,
			);
			assert.equal(res.success, false, `Attack command must be blocked: ${attack}`);
			assert.match(
				String("error" in res ? res.error : ""),
				/Отказ безопасности/,
				`Attack command must be blocked by security guard (not runtime failure): ${attack}`,
			);
		}
		assert.equal(isCommandSafe("cmd /c dir"), false);
		assert.equal(isCommandSafe("node -e \"1+1\""), false);
		assert.equal(isCommandSafe("ping -n 1 127.0.0.1"), true);
	});

	it("7. win32DesktopWorker.cjs uses private default dir and verifies full SHA-256 (rejects 1-byte tamper of same size)", () => {
		const defaultPath = win32WorkerMod.ensureWorkerScriptFile();
		assert.equal(
			path.resolve(defaultPath).startsWith(path.resolve(os.tmpdir())),
			false,
			`Default .ps1 path must not be inside os.tmpdir(): ${defaultPath}`,
		);

		const workerDir = path.join(tmpDir, "w32-sha-test");
		const ps1Path = win32WorkerMod.ensureWorkerScriptFile(workerDir);
		const originalBuf = fsSync.readFileSync(ps1Path);
		const expectedSha = createHash("sha256").update(originalBuf).digest("hex");

		// Flip 1 single byte while keeping EXACT SAME file size
		const tamperedBuf = Buffer.from(originalBuf);
		const flipIdx = tamperedBuf.length - 5;
		tamperedBuf[flipIdx] = (tamperedBuf[flipIdx] ?? 0x41) === 0x58 ? 0x59 : 0x58;
		assert.equal(tamperedBuf.byteLength, originalBuf.byteLength);
		fsSync.writeFileSync(ps1Path, tamperedBuf);

		// Calling ensureWorkerScriptFile must detect SHA-256 mismatch and restore exact original bytes!
		const healedPath = win32WorkerMod.ensureWorkerScriptFile(workerDir);
		assert.equal(healedPath, ps1Path);
		const healedBuf = fsSync.readFileSync(healedPath);
		const healedSha = createHash("sha256").update(healedBuf).digest("hex");
		assert.equal(healedSha, expectedSha, "Same-size 1-byte tampered .ps1 must be detected by SHA-256 and overwritten");
	});
});
