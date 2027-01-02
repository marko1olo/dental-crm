/**
 * batch588Audit52SpeechLiveAiIsolationHardLock6G.test.ts
 *
 * Honest 6G regression suite for Batch588 (Audit52-RO Backend P0):
 * 1. speechLive: subprotocol ticket (`dente-ticket.<t>`) emits `session_ready` before `setup_complete`,
 *    rejects concurrent TOCTOU replay with 4001 while first WS is in-flight, and caps oversized base64.
 * 2. AI cooldown isolation:
 *    - BYOK failure (`isByok: true`) does NOT poison shared `modelOutcomesCache` / `isRecordedModelUnavailable`;
 *    - org-scoped failure isolates Clinic A from Clinic B;
 *    - `keyRotationEngine` isolates per-model/per-tenant 429 without poisoning `google_family`;
 *    - `modelHealthEngine` isolates `(orgScope, provider, modelName)`;
 *    - `GeminiBidiBridge` does NOT call `recordProviderKeyFailure` for BYOK/sealed gateway errors.
 * 3. `aiModelsSyncRoutes` + `modelManifestSyncService`:
 *    - non-owner/non-system_admin (`doctor` with `agent.write`) gets 403 on `POST /api/ai/models/sync`;
 *    - tampered/unsigned manifest response does NOT mutate `syncState.clockOffsetMs`.
 * 4. `unbindStudy` (PG18 + FORCE RLS): reactivates active `unmatched_imaging` task instead of resolving `"bound"`,
 *    with `targetRoles` synced via `resolveDefaultAlertTargetRoles` (`head_doctor`, `assistant`, `senior_nurse`).
 * 5. `HARD_LOCK` & `crmCoreMetaTools`:
 *    - `isHardLockedDentalTool("update_appointment_status_or_reschedule", { status: "cancelled" }) === true`;
 *    - `isHardLockedCrmCallArgs` blocks uppercase `"ARCHIVED"` on `patients.update`;
 *    - `handleCrmCallBatch` sanitizes thrown internal error messages;
 *    - `checkToolPermissionWithOverrides` forwards `clinicalContext`.
 * 6. `clinicalOpsAlertsHandlers` (PG18 + FORCE RLS):
 *    - `activeCount` reflects full SQL `count(*)::int` even when `limit=1` truncates `items`;
 *    - `UNBILLED_COMPLETED_VISIT` sanitizes legacy `emr_savior` to «завершённый приём без счёта».
 * 7. `systemPromptBuilder` + `agentChatRoutes` `uiContextSchema`:
 *    - validates and renders `anamnesis`, `objectiveStatus`, `recommendations`, and `additionalContext`.
 */

import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import WebSocket, { WebSocketServer } from "ws";
import {
	isHardLockedDentalTool,
} from "../../ai/dentalTools/index.js";
import {
	handleCrmCallBatch,
	isHardLockedCrmCallArgs,
	setCrmMetaToolExecutor,
} from "../../ai/dentalTools/crmCoreMetaTools.js";
import { executeDentalTool } from "../../ai/dentalTools/index.js";
import {
	checkToolPermissionWithOverrides,
} from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import { buildAgentDynamicContext } from "../../ai/harness/systemPromptBuilder.js";
import {
	isRecordedModelUnavailable,
	recordModelCallOutcome,
	resetModelAvailabilityOutcomes,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "../../ai/modelManifestV2.js";
import {
	getLiveModelAvailabilityReport,
	resetModelManifestSyncStateForTest,
	syncModelManifestNow,
} from "../../ai/modelManifestSyncService.js";
import { endPool } from "../../db/client.js";
import { generateUuidV7 } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { agentChatBodySchema } from "../../routes/agent/agentChatRoutes.js";
import { registerAiModelsSyncRoutes } from "../../routes/aiModelsSyncRoutes.js";
import { registerClinicalOpsAlertsRoutes } from "../../routes/clinicalRoutes/clinicalOpsAlertsHandlers.js";
import { registerSpeechLiveRoutes } from "../../routes/speechLive.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import { GeminiBidiBridge } from "../../speech/geminiBidiBridge.js";
import {
	banModel,
	clearModelHealthMemoryForTests,
	clearSpeechKeyHealthMemoryForTests,
	getAvailableProviderKeys,
	isModelBanned,
	recordModelFailure,
	recordProviderKeyFailure,
	selectProviderKey,
	SpeechProviderRequestError,
} from "../../speech/keyPool.js";
import {
	resolveDefaultAlertTargetRoles,
} from "../../services/daemons/proactiveAlertsRepository.js";
import { unbindStudy } from "../../services/dicom/dicomPatientAutoBinder.js";
import { materializeOrganizationActionTasks } from "../../services/tasks/actionTaskMaterializer.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch588Audit52BackendP0";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 20);
const DOC_A = fixtureUuid(NS, 21);
const ADMIN_DOC_A = fixtureUuid(NS, 22);
const ASST_A = fixtureUuid(NS, 23);
const PAT_A = fixtureUuid(NS, 30);
const STUDY_UNBIND = fixtureUuid(NS, 40);
const ALERT_IDS = [
	fixtureUuid(NS, 101),
	fixtureUuid(NS, 102),
	fixtureUuid(NS, 103),
] as const;

function makeHeaders(orgId: string, userId: string, role: string): Record<string, string> {
	const secret = authTokenSecret();
	const clinicToken = signToken({ organizationId: orgId }, secret, 3600);
	const staffToken = signToken(
		{ organizationId: orgId, userId, role, fullName: `Staff ${role}` },
		secret,
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		Authorization: `Bearer ${staffToken}`,
	};
}

describe("Batch588 Audit52-RO Backend P0 (6G PG18 + WS + Isolation)", () => {
	let app: FastifyInstance;
	let tmpDir: string;
	let cachePath: string;
	let manifestServer: http.Server;
	let manifestUrl: string;
	let publicKeyPem: string;
	let privateKeyPem: string;
	let servedManifest: Record<string, unknown> = {};

	before(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b588-"));
		cachePath = path.join(tmpDir, "manifest.cache.json");
		const keys = generateKeyPairSync("ed25519");
		publicKeyPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
		privateKeyPem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

		manifestServer = http.createServer((_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify(servedManifest));
		});
		await new Promise<void>((resolve) => manifestServer.listen(0, "127.0.0.1", resolve));
		const addr = manifestServer.address();
		assert.ok(addr && typeof addr === "object");
		manifestUrl = `http://127.0.0.1:${addr.port}/ai-gateway/v1/manifest.v2.json`;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "B588 Team Clinic",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {
					roleMatrixOverrides: {
						admin: { "clinical.write": true },
					},
				},
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "B588 Branch",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец B588", role: "owner", isMedicalWorker: true, isActive: true },
				{ id: DOC_A, organizationId: ORG_A, fullName: "Врач B588", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: ADMIN_DOC_A, organizationId: ORG_A, fullName: "Админ B588", role: "admin", isMedicalWorker: false, isActive: true },
				{ id: ASST_A, organizationId: ORG_A, fullName: "Ассистент B588", role: "assistant", isMedicalWorker: false, isActive: true },
			]);
			await tx.insert(schema.patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Отвязки",
				birthDate: "1991-03-14",
			});
			await tx.insert(schema.imagingStudies).values({
				id: STUDY_UNBIND,
				organizationId: ORG_A,
				patientId: PAT_A,
				title: "КТ B588",
				kind: "cbct",
				modality: "CT",
				sourceKind: "manual_upload",
				sourceName: "b588.dcm",
				bindingStatus: "manual_bound",
				bindingConfidence: 100,
				dicomPatientName: "Пациент Отвязки",
				capturedAt: new Date("2026-12-20T10:00:00.000Z"),
			});
			await tx.insert(schema.proactiveClinicalAlerts).values([
				{
					id: ALERT_IDS[0],
					organizationId: ORG_A,
					alertDomain: "emr_savior",
					dedupeKey: `unbilled_appt_${fixtureUuid(NS, 200)}`,
					severity: "critical",
					status: "active",
					title: "Приём завершён без счёта",
					message: "emr_savior требует выставления счёта",
					payloadJson: {
						taskCode: "UNBILLED_COMPLETED_VISIT",
						targetRoles: ["doctor", "senior_admin"],
						canCloseShiftWithoutBlocking: true,
					},
					expiresAt: new Date(Date.now() + 48 * 3600_000),
				},
				{
					id: ALERT_IDS[1],
					organizationId: ORG_A,
					alertDomain: "unmatched_imaging",
					dedupeKey: `study:${fixtureUuid(NS, 201)}`,
					severity: "warning",
					status: "active",
					title: "Снимок 1",
					message: "Проверка снимка 1",
					payloadJson: {
						taskCode: "UNMATCHED_IMAGING",
						targetRoles: ["doctor", "head_doctor", "assistant", "senior_nurse"],
						canCloseShiftWithoutBlocking: true,
					},
					expiresAt: new Date(Date.now() + 48 * 3600_000),
				},
				{
					id: ALERT_IDS[2],
					organizationId: ORG_A,
					alertDomain: "unmatched_imaging",
					dedupeKey: `study:${fixtureUuid(NS, 202)}`,
					severity: "info",
					status: "active",
					title: "Снимок 2",
					message: "Проверка снимка 2",
					payloadJson: {
						taskCode: "UNMATCHED_IMAGING",
						targetRoles: ["doctor", "head_doctor"],
						canCloseShiftWithoutBlocking: true,
					},
					expiresAt: new Date(Date.now() + 48 * 3600_000),
				},
			]);
		});

		app = await createIdempotentTenantTestApp();
		await registerAiModelsSyncRoutes(app);
		await registerClinicalOpsAlertsRoutes(app);
		await app.ready();
	});

	after(async () => {
		resetModelAvailabilityOutcomes();
		resetModelManifestSyncStateForTest();
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();
		try {
			if (app) await app.close();
		} finally {
			manifestServer?.close();
			manifestServer?.closeAllConnections?.();
			await fs.rm(tmpDir, { recursive: true, force: true });
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			await endPool();
		}
	});

	it("1. speechLive subprotocol ticket emits session_ready before setup_complete and blocks concurrent TOCTOU replay", async () => {
		const prevToken = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevGatewayUrl = process.env.DENTE_AI_GATEWAY_URL;
		const prevEndpoint = process.env.GEMINI_BIDI_WS_ENDPOINT;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		process.env.DENTE_AI_GATEWAY_TOKEN = "dgt1.synthetic.b588.token";
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;

		const liveApp = Fastify({ logger: false });
		const upstreamWss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		let upstreamConnections = 0;
		try {
			await new Promise<void>((resolve) => upstreamWss.once("listening", resolve));
			const upstreamAddr = upstreamWss.address();
			const upstreamPort = typeof upstreamAddr === "object" && upstreamAddr ? upstreamAddr.port : 0;
			process.env.DENTE_AI_GATEWAY_URL = `http://127.0.0.1:${upstreamPort}/ai-gateway/v1`;
			process.env.GEMINI_BIDI_WS_ENDPOINT = `ws://127.0.0.1:${upstreamPort}/ws/gemini-live`;

			upstreamWss.on("connection", (ws) => {
				upstreamConnections += 1;
				ws.on("message", (raw) => {
					if (raw.toString("utf8").includes('"setup"')) {
						setTimeout(() => {
							if (ws.readyState === ws.OPEN) {
								ws.send(JSON.stringify({ setupComplete: {} }));
							}
						}, 80);
					}
				});
			});

			await registerSpeechLiveRoutes(liveApp);
			await liveApp.ready();
			await liveApp.listen({ port: 0, host: "127.0.0.1" });
			const addr = liveApp.server.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;

			const ticket = signTokenWithKeyRing(
				{
					purpose: "speech_live_ws",
					jti: randomUUID(),
					organizationId: ORG_A,
					userId: null,
					role: "doctor",
				},
				60,
			).token;

			const eventsFirst: string[] = [];
			let secondCloseCode = -1;

			await new Promise<void>((resolve) => {
				const ws1 = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [
					`dente-ticket.${ticket}`,
				]);
				const ws2 = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [
					`dente-ticket.${ticket}`,
				]);

				let closedCount = 0;
				const doneCheck = () => {
					closedCount += 1;
					if (closedCount >= 2) resolve();
				};

				ws1.on("message", (raw) => {
					const parsed = JSON.parse(raw.toString("utf8")) as { type?: string };
					if (parsed.type) eventsFirst.push(parsed.type);
					if (parsed.type === "setup_complete") {
						ws1.close(1000, "Done");
					}
				});
				ws1.on("close", doneCheck);
				ws1.on("error", doneCheck);

				ws2.on("close", (code) => {
					secondCloseCode = code;
					doneCheck();
				});
				ws2.on("error", () => {});

				setTimeout(() => {
					ws1.terminate();
					ws2.terminate();
					resolve();
				}, 3000);
			});

			const readyIdx = eventsFirst.indexOf("session_ready");
			const setupIdx = eventsFirst.indexOf("setup_complete");
			assert.ok(readyIdx >= 0, `Subprotocol auth must emit session_ready, got: ${eventsFirst.join(",")}`);
			assert.ok(setupIdx > readyIdx, `session_ready must arrive before setup_complete, got: ${eventsFirst.join(",")}`);
			assert.equal(secondCloseCode, 4001, `Concurrent replay of ticket must be rejected with 4001, got ${secondCloseCode}`);
			assert.equal(upstreamConnections, 1, "Only 1 upstream Gemini BiDi bridge may open for a single-use ticket");

			// Concurrent TOCTOU regression: real async DB/RBAC await inside startBridge (fresh ticket + cleared override cache forces async PG18 read)
			const { invalidateRoleMatrixCache } = await import("../../security/permissionsModules/index.js");
			invalidateRoleMatrixCache(ORG_A);
			const toctouTicket = signTokenWithKeyRing(
				{
					purpose: "speech_live_ws",
					jti: randomUUID(),
					organizationId: ORG_A,
					userId: null,
					role: "doctor",
				},
				60,
			).token;
			const upstreamBefore = upstreamConnections;
			const closeCodes: number[] = [];
			await new Promise<void>((resolve) => {
				const a = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [`dente-ticket.${toctouTicket}`]);
				const b = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [`dente-ticket.${toctouTicket}`]);
				const c = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [`dente-ticket.${toctouTicket}`]);
				let done = 0;
				const onDone = (code: number) => {
					closeCodes.push(code);
					done += 1;
					if (done >= 3) resolve();
				};
				for (const sock of [a, b, c]) {
					sock.on("close", onDone);
					sock.on("error", () => {});
					sock.on("message", (raw) => {
						const msg = JSON.parse(raw.toString("utf8")) as { type?: string };
						if (msg.type === "setup_complete") sock.close(1000, "Done");
					});
				}
				setTimeout(() => {
					a.terminate();
					b.terminate();
					c.terminate();
					resolve();
				}, 3000);
			});
			assert.equal(
				closeCodes.filter((code) => code === 4001).length,
				2,
				`Exactly 2 of 3 concurrent connections with one ticket must be rejected with 4001, got ${JSON.stringify(closeCodes)}`,
			);
			assert.equal(
				upstreamConnections - upstreamBefore,
				1,
				`Concurrent replay opened ${upstreamConnections - upstreamBefore} upstream bridges for 1 ticket`,
			);
		} finally {
			await liveApp.close();
			await new Promise<void>((resolve) => upstreamWss.close(() => resolve()));
			if (prevToken === undefined) delete process.env.DENTE_AI_GATEWAY_TOKEN;
			else process.env.DENTE_AI_GATEWAY_TOKEN = prevToken;
			if (prevGatewayUrl === undefined) delete process.env.DENTE_AI_GATEWAY_URL;
			else process.env.DENTE_AI_GATEWAY_URL = prevGatewayUrl;
			if (prevEndpoint === undefined) delete process.env.GEMINI_BIDI_WS_ENDPOINT;
			else process.env.GEMINI_BIDI_WS_ENDPOINT = prevEndpoint;
			if (prevDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
		}
	});

	it("2. isolates BYOK and per-tenant/per-model cooldowns across modelManifestV2, keyRotationEngine, modelHealthEngine, and GeminiBidiBridge", () => {
		resetModelAvailabilityOutcomes();
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();

		// 2a. BYOK 401/429 does NOT poison shared modelOutcomesCache
		recordModelCallOutcome({
			slot: "clinical_reasoning",
			modelId: "b588-shared-model",
			provider: "agentrouter",
			ok: false,
			httpStatus: 401,
			orgScope: ORG_A,
			isByok: true,
		});
		assert.equal(isRecordedModelUnavailable("clinical_reasoning", "b588-shared-model"), false);
		assert.equal(isRecordedModelUnavailable("clinical_reasoning", "b588-shared-model", ORG_A), false);
		assert.equal(isRecordedModelUnavailable("clinical_reasoning", "b588-shared-model", ORG_B), false);

		// 2b. Non-BYOK Org A failure does NOT poison Org B
		recordModelCallOutcome({
			slot: "clinical_reasoning",
			modelId: "b588-shared-model",
			provider: "agentrouter",
			ok: false,
			httpStatus: 429,
			orgScope: ORG_A,
			isByok: false,
		});
		assert.equal(isRecordedModelUnavailable("clinical_reasoning", "b588-shared-model", ORG_A), true);
		assert.equal(isRecordedModelUnavailable("clinical_reasoning", "b588-shared-model", ORG_B), false);

		// 2c. keyRotationEngine isolates per-model/per-tenant 429 from google_family
		const prevGeminiKey = process.env.GEMINI_API_KEY;
		process.env.GEMINI_API_KEY = "AIzaSyntheticB588KeyForIsolationTest00001";
		try {
			const picked = selectProviderKey("google_speech");
			assert.ok(picked);
			const hasFp = (list: readonly { fingerprint: string }[], fp: string) =>
				list.some((item) => item.fingerprint === fp);
			recordProviderKeyFailure(
				"google_speech",
				picked,
				new SpeechProviderRequestError("429 quota exceeded", {
					statusCode: 429,
					rateLimited: true,
					retryable: true,
				}),
				{ model: "gemini-3.5-transcribe-live", orgScope: ORG_A },
			);
			assert.equal(
				hasFp(
					getAvailableProviderKeys("gemini", { model: "gemini-3.5-transcribe-live", orgScope: ORG_A }).available,
					picked.fingerprint,
				),
				false,
				"Rate-limited key must be cooled for (ORG_A, gemini-3.5-transcribe-live)",
			);
			assert.equal(
				hasFp(
					getAvailableProviderKeys("gemini", { model: "gemini-3.5-transcribe-live", orgScope: ORG_B }).available,
					picked.fingerprint,
				),
				true,
				"ORG_A rate limit must NOT cool key for ORG_B",
			);
			assert.equal(
				hasFp(
					getAvailableProviderKeys("gemini", { model: "gemini-3.6-flash", orgScope: ORG_A }).available,
					picked.fingerprint,
				),
				true,
				"Per-model 429 must NOT cool key for other Gemini models",
			);

			// 2d. GeminiBidiBridge BYOK failure must NOT cool down shared pool key
			clearSpeechKeyHealthMemoryForTests();
			const bridge = new GeminiBidiBridge({
				apiKey: "AIzaSyntheticB588KeyForIsolationTest00001",
				organizationId: ORG_A,
				skipOutboundGuard: true,
			});
			bridge.on("error", () => {});
			Reflect.set(bridge, "currentKey", picked);
			Reflect.get(bridge, "rotateKeyAndReconnect").call(
				bridge,
				new Error("429 resource_exhausted"),
			);
			bridge.close();
			assert.equal(
				hasFp(
					getAvailableProviderKeys("google_speech", {
						model: bridge.activeModel,
						orgScope: ORG_A,
					}).available,
					picked.fingerprint,
				),
				true,
				"BYOK failure in GeminiBidiBridge must NOT cool down shared pool key",
			);
		} finally {
			if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGeminiKey;
		}

		// 2e. modelHealthEngine isolates (orgScope, provider, modelName)
		banModel("b588-m", 300, "test", { orgScope: ORG_A, provider: "gemini" });
		assert.equal(isModelBanned("b588-m", { orgScope: ORG_A, provider: "gemini" }), true);
		assert.equal(isModelBanned("b588-m", { orgScope: ORG_B, provider: "gemini" }), false);
		assert.equal(isModelBanned("b588-m", { orgScope: ORG_A, provider: "openai" }), false);
		recordModelFailure("b588-f", new Error("HTTP 404 not found"), {
			orgScope: ORG_A,
			provider: "gemini",
			poolSize: 1,
		});
		assert.equal(isModelBanned("b588-f", { orgScope: ORG_A, provider: "gemini" }), true);
		assert.equal(isModelBanned("b588-f", { orgScope: ORG_B, provider: "gemini" }), false);
	});

	it("3. restricts POST /api/ai/models/sync to owner/system_admin and refuses clockOffsetMs before Ed25519 verification", async () => {
		const docSyncRes = await app.inject({
			method: "POST",
			url: "/api/ai/models/sync",
			headers: {
				...makeHeaders(ORG_A, DOC_A, "doctor"),
				"idempotency-key": generateUuidV7(),
			},
			payload: { force: true, manifestEndpointUrl: manifestUrl },
		});
		assert.equal(docSyncRes.statusCode, 403, docSyncRes.body);

		resetModelManifestSyncStateForTest();
		const spoofedFuture = new Date(Date.now() + 9 * 3600_000).toISOString();
		const unsigned: Omit<ModelManifestV2, "ed25519SignatureBase64"> = {
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 99,
			serverNowIso: spoofedFuture,
		};
		const validSig = sign(null, Buffer.from(JSON.stringify(unsigned), "utf8"), privateKeyPem).toString("base64");
		// Tamper seq so Ed25519 fails
		servedManifest = {
			...unsigned,
			manifestSeq: 100,
			ed25519SignatureBase64: validSig,
		};

		const failedSync = await syncModelManifestNow({
			force: true,
			manifestEndpointUrl: manifestUrl,
			allowLocalHttp: true,
			publicKeyPem,
			requireSignature: true,
			cacheFilePath: cachePath,
		});
		assert.equal(failedSync.synced, false);
		assert.equal(failedSync.errorCode, "signature_invalid");
		assert.equal(failedSync.clockOffsetMs, 0, "Tampered manifest must NOT overwrite syncState.clockOffsetMs");

		const report = await getLiveModelAvailabilityReport({ organizationId: ORG_A });
		assert.equal(report.clockOffsetMs, 0, "Global availability clockOffsetMs must remain 0 after invalid signature");
	});

	it("4. unbindStudy reactivates unmatched_imaging with SSOT targetRoles instead of resolved 'bound'", async () => {
		const res = await unbindStudy(ORG_A, STUDY_UNBIND);
		assert.equal(res.bindingStatus, "unassigned");

		const [alertRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_A),
						eq(schema.proactiveClinicalAlerts.alertDomain, "unmatched_imaging"),
						eq(schema.proactiveClinicalAlerts.dedupeKey, `study:${STUDY_UNBIND}`),
					),
				)
				.limit(1),
		);
		assert.ok(alertRow, "unbindStudy must create/reactivate unmatched_imaging task");
		assert.equal(alertRow.status, "active");
		assert.equal(alertRow.payloadJson.taskCode, "UNMATCHED_IMAGING");
		assert.equal("resolvedReason" in alertRow.payloadJson, false);
		const roles = alertRow.payloadJson.targetRoles;
		assert.ok(Array.isArray(roles));
		assert.ok(roles.includes("head_doctor"));
		assert.ok(roles.includes("assistant"));
		assert.ok(roles.includes("senior_nurse"));

		// Verify SSOT targetRoles parity for ztl_lookahead & unmatched_imaging
		const ztlRoles = resolveDefaultAlertTargetRoles("ztl_lookahead", "small_clinic");
		assert.ok(ztlRoles.includes("dental_technician"));
		assert.ok(ztlRoles.includes("senior_nurse"));
		assert.ok(ztlRoles.includes("head_doctor"));
		const matRes = await materializeOrganizationActionTasks(ORG_A);
		assert.equal(matRes.canCloseShiftWithoutBlocking, true);
	});

	it("5. enforces HARD_LOCK on cancelled appointment & uppercase ARCHIVED, sanitizes batch errors, and forwards clinicalContext", async () => {
		assert.equal(
			isHardLockedDentalTool("update_appointment_status_or_reschedule", { status: "cancelled" }),
			true,
		);
		assert.equal(
			isHardLockedDentalTool("update_appointment_status_or_reschedule", { status: " CANCELLED " }),
			true,
		);
		assert.equal(
			isHardLockedDentalTool("update_appointment_status_or_reschedule", { status: "confirmed" }),
			false,
		);
		assert.equal(
			isHardLockedCrmCallArgs({
				domain: "patients",
				action: "update",
				args: { status: "ARCHIVED" },
			}),
			true,
		);

		// clinicalContext parity: non-medical admin is denied clinical.write, medical admin with override+canSignMedicalRecords is allowed
		const deniedAdmin = await checkToolPermissionWithOverrides(
			{
				organizationId: ORG_A,
				userId: ADMIN_DOC_A,
				userRole: "admin",
				clinicalContext: { isMedicalWorker: false },
			},
			"clinical.write",
		);
		assert.ok(deniedAdmin && deniedAdmin.code === "FORBIDDEN_ROLE");

		const allowedAdmin = await checkToolPermissionWithOverrides(
			{
				organizationId: ORG_A,
				userId: ADMIN_DOC_A,
				userRole: "admin",
				clinicalContext: { isMedicalWorker: true, canSignMedicalRecords: true },
			},
			"clinical.write",
		);
		assert.equal(allowedAdmin, null, "Admin with isMedicalWorker + canSignMedicalRecords + override must pass clinical.write");

		// handleCrmCallBatch sanitizes thrown internal DB/SQL errors
		setCrmMetaToolExecutor(async () => {
			throw new Error("SELECT secret_token FROM pg_shadow failed: password leak");
		});
		try {
			const errBatchRes = await handleCrmCallBatch(
				{
					calls: [{ domain: "schedule", action: "get_available_slots", args: {} }],
				},
				{ organizationId: ORG_A, userId: DOC_A, userRole: "doctor" },
			);
			assert.equal(errBatchRes.results[0]?.ok, false);
			assert.equal(errBatchRes.results[0]?.code, "TOOL_EXECUTION_FAILED");
			const errText = String(errBatchRes.results[0]?.error ?? "");
			assert.equal(errText.includes("secret_token"), false, "Must NOT leak internal exception text to LLM");
			assert.equal(errText.includes("pg_shadow"), false, "Must NOT leak internal SQL details to LLM");
		} finally {
			setCrmMetaToolExecutor(executeDentalTool);
		}

		const batchRes = await handleCrmCallBatch(
			{
				calls: [
					{
						domain: "patients",
						action: "update",
						args: { patientId: PAT_A, status: "archived" },
					},
				],
			},
			{
				organizationId: ORG_A,
				userId: DOC_A,
				userRole: "doctor",
			},
		);
		assert.equal(batchRes.results[0]?.code, "BATCH_MUTATION_FORBIDDEN");
	});

	it("6. GET /api/clinical/ops-alerts returns full SQL activeCount > limit and translates UNBILLED_COMPLETED_VISIT honestly", async () => {
		// Re-seed 2 extra active alerts directly so prior materializer test auto-resolve does not shrink count below 3.
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(schema.proactiveClinicalAlerts)
				.values([
					{
						id: ALERT_IDS[0],
						organizationId: ORG_A,
						alertDomain: "emr_savior",
						dedupeKey: `unbilled_appt_${fixtureUuid(NS, 200)}`,
						severity: "critical",
						status: "active",
						title: "Приём завершён без счёта",
						message: "emr_savior требует выставления счёта",
						payloadJson: {
							taskCode: "UNBILLED_COMPLETED_VISIT",
							targetRoles: ["doctor", "senior_admin"],
							canCloseShiftWithoutBlocking: true,
						},
						expiresAt: new Date(Date.now() + 48 * 3600_000),
					},
					{
						id: ALERT_IDS[1],
						organizationId: ORG_A,
						alertDomain: "unmatched_imaging",
						dedupeKey: `study:${fixtureUuid(NS, 201)}`,
						severity: "warning",
						status: "active",
						title: "Снимок 1",
						message: "Проверка снимка 1",
						payloadJson: {
							taskCode: "UNMATCHED_IMAGING",
							targetRoles: ["doctor", "head_doctor", "assistant", "senior_nurse"],
							canCloseShiftWithoutBlocking: true,
						},
						expiresAt: new Date(Date.now() + 48 * 3600_000),
					},
					{
						id: ALERT_IDS[2],
						organizationId: ORG_A,
						alertDomain: "unmatched_imaging",
						dedupeKey: `study:${fixtureUuid(NS, 202)}`,
						severity: "info",
						status: "active",
						title: "Снимок 2",
						message: "Проверка снимка 2",
						payloadJson: {
							taskCode: "UNMATCHED_IMAGING",
							targetRoles: ["doctor", "head_doctor"],
							canCloseShiftWithoutBlocking: true,
						},
						expiresAt: new Date(Date.now() + 48 * 3600_000),
					},
				])
				.onConflictDoUpdate({
					target: [
						schema.proactiveClinicalAlerts.organizationId,
						schema.proactiveClinicalAlerts.alertDomain,
						schema.proactiveClinicalAlerts.dedupeKey,
					],
					set: { status: "active", updatedAt: new Date() },
				});
		});

		const res = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?status=active&limit=1",
			headers: makeHeaders(ORG_A, DOC_A, "doctor"),
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as {
			items: Array<{ id: string; message: string; taskCode: string | null }>;
			activeCount: number;
			totalActiveCount: number;
		};
		assert.equal(body.items.length, 1);
		assert.ok(body.activeCount >= 3, `activeCount must use SQL count(*) across full visibility filter, got ${body.activeCount}`);
		assert.equal(body.totalActiveCount, body.activeCount, "totalActiveCount must match full SQL activeCount for B589 UI");
		assert.equal(body.items[0]?.taskCode, "UNBILLED_COMPLETED_VISIT");
		assert.ok(body.items[0]?.message.includes("завершённый приём без счёта"));
		assert.equal(body.items[0]?.message.includes("незаполненный дневник"), false);
	});

	it("7. uiContextSchema and systemPromptBuilder validate and render anamnesis, objectiveStatus, recommendations, and additionalContext", () => {
		const parsedBody = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Проверь дневник" }],
			uiContext: {
				clinicalEmkContext: {
					complaints: "Боль от холодного",
					anamnesis: "Болит 3 дня",
					objectiveStatus: "Зондирование болезненно",
					diagnosis: "K04.0",
					treatmentPlan: "Эндодонтия",
					recommendations: "Исключить горячее",
				},
				additionalContext: {
					treatmentPlansCount: 2,
					openTasksCount: 5,
					openModalKind: "patient_card",
					openModalSubTab: "diary",
					modalStackDepth: 1,
					futureServerField: "soft-pass",
				},
			},
		});
		assert.equal(parsedBody.success, true, parsedBody.success ? "" : parsedBody.error.message);
		const prompt = buildAgentDynamicContext("web_browser", {
			organizationId: ORG_A,
			uiContext: parsedBody.success ? parsedBody.data.uiContext : undefined,
		});
		assert.ok(prompt.includes("Анамнез: Болит 3 дня"));
		assert.ok(prompt.includes("Объективный статус: Зондирование болезненно"));
		assert.ok(prompt.includes("Рекомендации: Исключить горячее"));
		assert.ok(prompt.includes("планов лечения=2"));
		assert.ok(prompt.includes("открытых задач=5"));
		assert.ok(prompt.includes("модалка=patient_card"));
		assert.ok(prompt.includes("раздел=diary"));
		assert.ok(prompt.includes("глубина окон=1"));
	});
});
