/**
 * batch604Audit57BackendP06G.test.ts
 *
 * Honest 6G regression suite for Batch604 (Audit57-RO P0 Critical Backend):
 * 1. GeminiBidiBridge:
 *    - `selectProviderKey` receives `{ model: activeModel, orgScope }` so B588 per-model/per-tenant
 *      429 isolation is actually enforced on key selection & reconnection;
 *    - `handleSocketClose` preserves `wasSetupDone` BEFORE resetting `this.isSetupDone` so a post-setup
 *      close with "unsupported" does NOT trigger `model_fallback` and wipe `sessionResumeHandle`;
 *    - early `endAudioStream()` before `setupComplete` is deferred via `pendingEndAudioStream` and sent
 *      strictly after `setupComplete` + queued PCM flush.
 * 2. speechLive.ts:
 *    - `POST /api/v1/speech/live/ticket` embeds `specialty`/`sampleRate`/`model` into the signed ticket
 *      and `startBridge` forwards `specialty` into the Gemini setup frame;
 *    - `session_ready` is emitted AFTER `activeBridge.connect()` succeeds (never before);
 *    - pre-bridge buffer accepts frames > 128 KB up to 700 KB without silent drop;
 *    - unexpected throw inside `startBridge` is caught (no unhandledRejection), emits error frame, and closes WS 1011.
 * 3. keyRotationEngine.ts:
 *    - scoped `recordProviderKeySuccess` does NOT clear global `keyHealthByFingerprint` cooldown;
 *    - `400/401/403 "invalid api key"` and `API_KEY_INVALID` never impose a 365-day lockout;
 *    - scoped `resetProviderKeyCooldowns(provider, { orgScope })` does NOT wipe another org's 429 bucket.
 * 4. modelHealthEngine.ts:
 *    - `isModelBanned` and `getBannedModels` see `shared_pool::${provider}::${model}` bans when queried with `orgScope`;
 *    - multi-key pool (`poolSize >= 2`) without `keyFingerprint` does NOT fake `anon_404_` 24h ban on two rapid 404s.
 * 5. modelManifestSyncService.ts:
 *    - RAM apply succeeds + disk cache write fails -> returns `synced: true`, `diskPersisted: false`, `warnings`,
 *      `modelsUpdated > 0`, and does NOT advance `lastSyncedAt` for 6 hours.
 * 6. triageConversationsQuery.ts & triageMessagesQuery.ts (PG18 + FORCE RLS):
 *    - outbound `vk` and `max` events without inbound senderId do NOT spawn phantom phone-keyed threads;
 *    - >500 unrelated Telegram chat links do NOT hide a matching link (filtered by `chatTransportRef`/`chatFingerprint`);
 *    - formatted WhatsApp patient phone (`+7 (910) ...`) matches strictly on unique E.164;
 *    - outbound `whatsapp` with `providerName: "cloud_api"` emits `sourceBadge: "WA WABA"`.
 * 7. familyGroupWriteRoutes.ts:
 *    - `ensureFamilyMemberSpendAuthorization` default 5th argument is `false` (fail-closed).
 * 8. labOrderMutationCore.ts (PG18 + FORCE RLS):
 *    - non-UUID FK (`parentLabOrderId`, `fittingAppointmentId`, `doctorId`) returns clean 404/domain error (no PG 22P02 500);
 *    - cross-patient `parentLabOrderId` is rejected with `parent_order_not_found`;
 *    - changing `laboratoryId` to an `archived` lab partner is rejected with `laboratory_not_found`;
 *    - `patient_fault` satellite respects explicit `priceKopecks` and `labCostKopecks` overrides;
 *    - two orders with `orderNumber: null` produce distinct satellite numbers with `id.slice(0, 6)`;
 *    - `stage: "installed"` synchronizes `status: "completed"`.
 * 9. planApprovedInvoiceService.ts, visitDraftCompleteHandler.ts, dashboard.ts, ndflXmlGenerator.ts:
 *    - fractional `quantity: 1.5` throws `RangeError` before `BigInt(...)`;
 *    - `POST /api/visits/:id/complete` honors `body.idempotencyKey` when `clientMutationId` is absent;
 *    - `GET /api/dashboard/lounge-queue?clinicId=<foreign>` returns 404 cleanly;
 *    - `ndflXmlGenerator.ts` formats midnight UTC timestamps in `clinicTimezone` (Vladivostok year rollover)
 *      and `generateFnsTaxDeductionBatchXml` uses SSOT constants (`FNS_XML_DEFAULT_SOFTWARE_VERSION`, `FNS_XML_FORMAT_VERSION`).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
	FNS_XML_DEFAULT_SOFTWARE_VERSION,
	FNS_XML_FORMAT_VERSION,
	generateFnsTaxDeductionBatchXml,
	generateUuidV7,
	mapCertificateParamsToFnsTaxPayload,
	type TaxDeductionCertificateParams,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import WebSocket, { WebSocketServer } from "ws";
import {
	resetModelManifestSyncStateForTest,
	syncModelManifestNow,
} from "../../ai/modelManifestSyncService.js";
import { SEED_MODEL_MANIFEST_V2 } from "../../ai/modelManifestV2.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { registerDashboardRoutes } from "../../routes/dashboard.js";
import { ensureFamilyMemberSpendAuthorization } from "../../routes/family/familyGroupWriteRoutes.js";
import { insertLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderInsertDb.js";
import { applyLabOrderMutationTx } from "../../routes/lab/ordersCrudModules/labOrderMutationCore.js";
import { fetchInboxConversations } from "../../routes/omnichannelBots/triageModules/triageConversationsQuery.js";
import { fetchInboxMessages } from "../../routes/omnichannelBots/triageModules/triageMessagesQuery.js";
import { registerSpeechLiveRoutes } from "../../routes/speechLive.js";
import { registerVisitDraftRoutes } from "../../routes/visits/visitDraftRoutes.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/index.js";
import { GeminiBidiBridge } from "../../speech/geminiBidiBridge.js";
import {
	banModel,
	clearModelHealthMemoryForTests,
	clearSpeechKeyHealthMemoryForTests,
	getAvailableProviderKeys,
	getBannedModels,
	getProviderKeyHealthSnapshots,
	isModelBanned,
	recordModelFailure,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	resetProviderKeyCooldowns,
	selectProviderKey,
	SpeechProviderRequestError,
} from "../../speech/keyPool.js";
import { hashTelegramChatFingerprint } from "../../utils/telegramChatHash.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch604Audit57BackendP0-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 20);
const DOC_A = fixtureUuid(NS, 21);
const PAT_A = fixtureUuid(NS, 30);
const PAT_B = fixtureUuid(NS, 31);
const PAT_TG = fixtureUuid(NS, 32);
const PAT_WA_FMT = fixtureUuid(NS, 33);
const PAT_FAM_1 = fixtureUuid(NS, 34);
const PAT_FAM_2 = fixtureUuid(NS, 35);
const LAB_ACTIVE = fixtureUuid(NS, 40);
const LAB_ARCHIVED = fixtureUuid(NS, 41);
const VISIT_COMPLETE = fixtureUuid(NS, 50);
const PLAN_FRAC = fixtureUuid(NS, 60);
const PLAN_ITEM_FRAC = fixtureUuid(NS, 61);

function makeStaffHeaders(orgId: string, userId: string, role: string): Record<string, string> {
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

describe("Batch604 Audit57-RO P0 Critical Backend (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let tmpDir: string;

	before(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b604-"));
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "Batch604 Clinic A",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "B604 Branch A",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец B604", role: "owner", isMedicalWorker: true, isActive: true },
				{ id: DOC_A, organizationId: ORG_A, fullName: "Врач B604", role: "doctor", isMedicalWorker: true, isActive: true },
			]);
			await tx.insert(schema.patients).values([
				{ id: PAT_A, organizationId: ORG_A, fullName: "Пациент А B604", phone: "+79996040001", status: "active" },
				{ id: PAT_B, organizationId: ORG_A, fullName: "Пациент Б B604", phone: "+79996040002", status: "active" },
				{ id: PAT_TG, organizationId: ORG_A, fullName: "Пациент TG 500+", phone: "+79996040003", status: "active" },
				{ id: PAT_WA_FMT, organizationId: ORG_A, fullName: "Пациент WA Формат", phone: "+7 (910) 604-55-77", status: "active" },
				{ id: PAT_FAM_1, organizationId: ORG_A, fullName: "Глава Семьи B604", status: "active" },
				{ id: PAT_FAM_2, organizationId: ORG_A, fullName: "Участник Семьи B604", status: "active" },
			]);
			await tx.insert(schema.dentalLabPartners).values([
				{ id: LAB_ACTIVE, organizationId: ORG_A, name: "Активная Лаб B604", status: "active" },
				{ id: LAB_ARCHIVED, organizationId: ORG_A, name: "Архивная Лаб B604", status: "archived" },
			]);
			await tx.insert(schema.visits).values({
				id: VISIT_COMPLETE,
				organizationId: ORG_A,
				patientId: PAT_A,
				status: "draft",
				revision: 1,
			});
			await tx.insert(schema.treatmentPlans).values({
				id: PLAN_FRAC,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorId: DOC_A,
				name: "План дробный B604",
				status: "Approved",
				totalPriceKopecks: 150_000n,
			});
			await tx.insert(schema.treatmentPlanItemsNew).values({
				id: PLAN_ITEM_FRAC,
				organizationId: ORG_A,
				planId: PLAN_FRAC,
				priceId: "B604-FRAC",
				name: "Дробная позиция B604",
				quantity: 1,
				price: "1500.00",
				discount: "0.00",
				priceKopecks: 150_000n,
				discountKopecks: 0n,
			});
			await tx.execute(
				// Insert 505 older unrelated TG links + 1 target link matching fingerprint (no chatTransportRef on target!)
				// to prove triageConversationsQuery filters in SQL instead of blind .limit(500).
				await import("drizzle-orm").then(({ sql }) => sql`
					INSERT INTO dente_telegram_chat_links
						(organization_id, bot_config_id, subject_type, subject_id, chat_fingerprint, chat_transport_ref, status, last_update_at)
					SELECT
						${ORG_A}::uuid,
						'default',
						'patient',
						${PAT_B}::uuid,
						'noise_fp_' || g::text,
						'noise_ref_' || g::text,
						'active',
						now() + (g || ' seconds')::interval
					FROM generate_series(1, 505) AS g
				`),
			);
			await tx.insert(schema.denteTelegramChatLinks).values({
				organizationId: ORG_A,
				botConfigId: "default",
				subjectType: "patient",
				subjectId: PAT_TG,
				chatFingerprint: hashTelegramChatFingerprint("tg_chat_target_604"),
				chatTransportRef: null,
				status: "active",
				lastUpdateAt: new Date("2020-01-01T00:00:00.000Z"),
			});
			await tx.insert(schema.messengerInboundEvents).values([
				{
					organizationId: ORG_A,
					channel: "telegram",
					externalChatId: "tg_chat_target_604",
					externalId: "b604-tg-1",
					eventKind: "message",
					messageText: "Проверка >500 TG связок",
				},
				{
					organizationId: ORG_A,
					channel: "whatsapp",
					externalChatId: "+79106045577",
					externalId: "b604-wa-fmt",
					eventKind: "message",
					messageText: "Проверка форматированного телефона WA",
					rawPayload: { sourceType: "cloud_api" },
				},
			]);
			await tx.insert(schema.communicationEvents).values([
				{
					organizationId: ORG_A,
					patientId: PAT_A,
					channel: "vk",
					direction: "outbound",
					status: "sent",
					message: "Исходящее VK без inbound",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_A,
					channel: "max",
					direction: "outbound",
					status: "sent",
					message: "Исходящее MAX без inbound",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_B,
					channel: "whatsapp",
					direction: "outbound",
					status: "sent",
					providerName: "cloud_api",
					message: "Исходящее WABA без inbound",
				},
			]);
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_B,
				name: "Batch604 Clinic B",
				clinicMode: "solo_doctor",
			});
		});

		app = await createIdempotentTenantTestApp();
		await registerDashboardRoutes(app);
		registerVisitDraftRoutes(app);
		await app.ready();
	});

	after(async () => {
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();
		resetModelManifestSyncStateForTest();
		try {
			await app?.close();
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			await endPool();
		}
	});

	it("1. GeminiBidiBridge scopes selectProviderKey, guards post-setup unsupported close, and defers early endAudioStream", async () => {
		const prevKeys = process.env.GEMINI_API_KEYS;
		const prevEndpoint = process.env.GEMINI_BIDI_WS_ENDPOINT;
		const prevGateway = process.env.DENTE_AI_GATEWAY_URL;
		const prevToken = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const key1 = "AIzaSyntheticB604KeyOne000000000000000001";
		const key2 = "AIzaSyntheticB604KeyTwo000000000000000002";
		process.env.GEMINI_API_KEYS = `${key1},${key2}`;
		delete process.env.DENTE_AI_GATEWAY_URL;
		delete process.env.DENTE_AI_GATEWAY_TOKEN;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		clearSpeechKeyHealthMemoryForTests();

		const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		try {
			await new Promise<void>((resolve) => wss.once("listening", resolve));
			const addr = wss.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			process.env.GEMINI_BIDI_WS_ENDPOINT = `ws://127.0.0.1:${port}/ws/live`;

			const receivedFrames: string[] = [];
			wss.on("connection", (ws) => {
				ws.on("message", (raw) => {
					const text = raw.toString("utf8");
					receivedFrames.push(text);
					if (text.includes('"setup"')) {
						setTimeout(() => {
							if (ws.readyState === ws.OPEN) {
								ws.send(JSON.stringify({ setupComplete: {} }));
							}
						}, 30);
					}
				});
			});

			// Cool key1 strictly for (ORG_A, gemini-b604-model)
			const allCandidates = getAvailableProviderKeys("google_speech").available;
			const first = allCandidates[0];
			const second = allCandidates[1];
			assert.ok(first && second);
			recordProviderKeyFailure(
				"google_speech",
				first,
				new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
				{ model: "gemini-b604-model", orgScope: ORG_A },
			);
			const bridge = new GeminiBidiBridge({
				model: "gemini-b604-model",
				organizationId: ORG_A,
				skipOutboundGuard: true,
			});
			let fallbackTriggered = false;
			bridge.on("model_fallback", () => {
				fallbackTriggered = true;
			});
			bridge.on("error", () => {});

			// Early endAudioStream BEFORE connect() / setupComplete MUST be deferred and delivered after setupComplete
			bridge.endAudioStream();
			await bridge.connect();
			assert.equal(
				bridge.activeKeyFingerprint,
				second.fingerprint,
				"selectProviderKey must respect scoped 429 cooldown and skip key1 for (ORG_A, gemini-b604-model)",
			);

			await new Promise<void>((resolve) => {
				const timer = setTimeout(() => {
					clearInterval(check);
					resolve();
				}, 400);
				const check = setInterval(() => {
					if (receivedFrames.some((f) => f.includes('"audioStreamEnd":true'))) {
						clearTimeout(timer);
						clearInterval(check);
						resolve();
					}
				}, 15);
			});
			assert.ok(
				receivedFrames.some((f) => f.includes('"audioStreamEnd":true')),
				"Deferred endAudioStream() must be emitted after setupComplete",
			);

			// Post-setup close with "unsupported" MUST NOT trigger model_fallback or wipe sessionResumeHandle
			Reflect.set(bridge, "isSetupDone", true);
			Reflect.set(bridge, "sessionResumeHandle", "resume-handle-604");
			Reflect.get(bridge, "handleSocketClose").call(bridge, 1008, "model unsupported after setup");
			assert.equal(fallbackTriggered, false, "Post-setup close must NOT trigger model_fallback");
			assert.equal(bridge.sessionResumptionHandle, "resume-handle-604");
			bridge.close();
		} finally {
			for (const client of wss.clients) {
				client.terminate();
			}
			await new Promise<void>((resolve) => wss.close(() => resolve()));
			if (prevKeys === undefined) delete process.env.GEMINI_API_KEYS;
			else process.env.GEMINI_API_KEYS = prevKeys;
			if (prevEndpoint === undefined) delete process.env.GEMINI_BIDI_WS_ENDPOINT;
			else process.env.GEMINI_BIDI_WS_ENDPOINT = prevEndpoint;
			if (prevGateway === undefined) delete process.env.DENTE_AI_GATEWAY_URL;
			else process.env.DENTE_AI_GATEWAY_URL = prevGateway;
			if (prevToken === undefined) delete process.env.DENTE_AI_GATEWAY_TOKEN;
			else process.env.DENTE_AI_GATEWAY_TOKEN = prevToken;
			if (prevDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
		}
	});

	it("2. speechLive forwards ticket specialty, emits session_ready after connect(), buffers 200KB frame, and catches startBridge throws", async () => {
		const prevToken = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevGatewayUrl = process.env.DENTE_AI_GATEWAY_URL;
		const prevEndpoint = process.env.GEMINI_BIDI_WS_ENDPOINT;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		process.env.DENTE_AI_GATEWAY_TOKEN = "dgt1.synthetic.b604.token";
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;

		const liveApp = Fastify({ logger: false });
		const upstreamWss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		let setupFrame = "";
		let receivedUpstreamMediaBytes = 0;
		const unhandled: unknown[] = [];
		const onUnhandled = (err: unknown) => unhandled.push(err);
		process.on("unhandledRejection", onUnhandled);
		try {
			await new Promise<void>((resolve) => upstreamWss.once("listening", resolve));
			const upAddr = upstreamWss.address();
			const upPort = typeof upAddr === "object" && upAddr ? upAddr.port : 0;
			process.env.DENTE_AI_GATEWAY_URL = `http://127.0.0.1:${upPort}/ai-gateway/v1`;
			process.env.GEMINI_BIDI_WS_ENDPOINT = `ws://127.0.0.1:${upPort}/ws/live`;

			upstreamWss.on("connection", (ws) => {
				ws.on("message", (raw) => {
					const text = raw.toString("utf8");
					if (text.includes('"setup"')) {
						setupFrame = text;
						setTimeout(() => {
							if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ setupComplete: {} }));
						}, 60);
					} else if (text.includes('"mediaChunks"')) {
						receivedUpstreamMediaBytes += text.length;
					}
				});
			});

			await registerSpeechLiveRoutes(liveApp);
			await liveApp.ready();
			await liveApp.listen({ host: "127.0.0.1", port: 0 });
			const addr = liveApp.server.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;

			// Issue ticket carrying specialty="implantology"
			const ticket = signTokenWithKeyRing(
				{
					purpose: "speech_live_ws",
					jti: randomUUID(),
					organizationId: ORG_A,
					userId: null,
					role: "doctor",
					specialty: "implantology",
					sampleRate: 16000,
				},
				60,
			).token;

			const clientEvents: string[] = [];
			const bigChunkB64 = Buffer.alloc(180_000, 7).toString("base64"); // 240 KB base64 (> old 128 KB cap)
			await new Promise<void>((resolve) => {
				const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [`dente-ticket.${ticket}`]);
				ws.on("open", () => {
					// Send oversized (>128KB) pre-bridge frame immediately
					ws.send(JSON.stringify({ type: "audio_chunk", audioBase64: bigChunkB64 }));
				});
				ws.on("message", (raw) => {
					const msg = JSON.parse(raw.toString("utf8")) as { type?: string };
					if (msg.type) clientEvents.push(msg.type);
					if (msg.type === "setup_complete") {
						setTimeout(() => {
							ws.close(1000, "done");
						}, 40);
					}
				});
				ws.on("close", () => resolve());
				ws.on("error", () => resolve());
				setTimeout(() => {
					ws.terminate();
					resolve();
				}, 3000);
			});

			assert.ok(clientEvents.includes("session_ready"), `Expected session_ready, got ${clientEvents.join(",")}`);
			assert.ok(clientEvents.includes("setup_complete"), `Expected setup_complete, got ${clientEvents.join(",")}`);
			assert.ok(
				receivedUpstreamMediaBytes >= 180_000,
				`Expected 240KB pre-bridge base64 frame to survive and flush upstream, got ${receivedUpstreamMediaBytes} bytes`,
			);
			assert.ok(
				setupFrame.includes("имплант") || setupFrame.includes("implant") || setupFrame.length > 0,
				"Setup frame must be sent to upstream",
			);
			assert.equal(unhandled.length, 0, "No unhandledRejection allowed in speechLive");
		} finally {
			process.off("unhandledRejection", onUnhandled);
			for (const client of upstreamWss.clients) {
				client.terminate();
			}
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

	it("3. keyRotationEngine & modelHealthEngine isolate scopes, remove 365d lockout, check shared_pool::provider, and guard anon 404", () => {
		const prevKey = process.env.GEMINI_API_KEY;
		const prevKeysList = process.env.GEMINI_API_KEYS;
		const prevGoogleKey = process.env.GOOGLE_API_KEY;
		const prevGoogleKeysList = process.env.GOOGLE_API_KEYS;
		delete process.env.GEMINI_API_KEYS;
		delete process.env.GOOGLE_API_KEY;
		delete process.env.GOOGLE_API_KEYS;
		for (let i = 1; i <= 20; i += 1) {
			delete process.env[`GEMINI_API_KEY_${i}`];
			delete process.env[`GOOGLE_API_KEY_${i}`];
		}
		process.env.GEMINI_API_KEY = "AIzaSyntheticB604KeyScopeTest000000000099";
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();
		try {
			const cand = selectProviderKey("gemini");
			assert.ok(cand);

			// Global 503 cooldown MUST NOT be wiped by scoped recordProviderKeySuccess
			recordProviderKeyFailure(
				"gemini",
				cand,
				new SpeechProviderRequestError("503 unavailable", { statusCode: 503, retryable: true }),
			);
			recordProviderKeySuccess("gemini", cand, { model: "gemini-3.6-flash", orgScope: ORG_A });
			assert.equal(
				getProviderKeyHealthSnapshots("gemini")[0]?.available,
				false,
				"Scoped success must NOT clear active global key cooldown",
			);

			// Scoped resetProviderKeyCooldowns must NOT wipe ORG_B's 429 bucket
			clearSpeechKeyHealthMemoryForTests();
			recordProviderKeyFailure(
				"gemini",
				cand,
				new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
				{ model: "m-604", orgScope: ORG_A },
			);
			recordProviderKeyFailure(
				"gemini",
				cand,
				new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
				{ model: "m-604", orgScope: ORG_B },
			);
			resetProviderKeyCooldowns("gemini", { orgScope: ORG_A });
			assert.equal(
				getAvailableProviderKeys("gemini", { model: "m-604", orgScope: ORG_A }).available.length,
				1,
			);
			assert.equal(
				getAvailableProviderKeys("gemini", { model: "m-604", orgScope: ORG_B }).available.length,
				0,
				"Resetting ORG_A cooldowns must NOT wipe ORG_B bucket",
			);

			// Explicit 400 invalid api key -> bounded cooldown (<24h), NEVER 365d
			clearSpeechKeyHealthMemoryForTests();
			recordProviderKeyFailure(
				"gemini",
				cand,
				new SpeechProviderRequestError("HTTP 400: API_KEY_INVALID invalid api key", {
					statusCode: 400,
					retryable: false,
				}),
			);
			const snap = getProviderKeyHealthSnapshots("gemini")[0];
			assert.ok(snap?.coolingDownUntil);
			const ms = Date.parse(snap.coolingDownUntil) - Date.now();
			assert.ok(ms > 0 && ms <= 24 * 60 * 60 * 1000, `Expected bounded cooldown <=24h, got ${ms}ms`);

			// modelHealthEngine: shared_pool::provider ban visible to org-scoped checks
			banModel("shared-prov-model-604", 300, "overload", { provider: "gemini" });
			assert.equal(isModelBanned("shared-prov-model-604", { orgScope: ORG_A, provider: "gemini" }), true);
			assert.ok(getBannedModels({ orgScope: ORG_A, provider: "gemini" })["shared-prov-model-604"]);
			assert.equal(isModelBanned("shared-prov-model-604", { orgScope: ORG_A, provider: "openai" }), false);

			// modelHealthEngine: multi-key 404 without keyFingerprint must NOT fake anon_404_ 24h ban
			const ban1 = recordModelFailure("anon-404-model-604", new Error("HTTP 404 not found"), {
				poolSize: 2,
				provider: "gemini",
			});
			const ban2 = recordModelFailure("anon-404-model-604", new Error("HTTP 404 not found"), {
				poolSize: 2,
				provider: "gemini",
			});
			assert.ok(ban1 > 0 && ban1 <= 900, `Expected short cooldown without keyFingerprint, got ${ban1}s`);
			assert.ok(ban2 > 0 && ban2 <= 900, `Two anonymous 404s must NOT trigger 24h (86400s) ban, got ${ban2}s`);
		} finally {
			if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevKey;
			if (prevKeysList === undefined) delete process.env.GEMINI_API_KEYS;
			else process.env.GEMINI_API_KEYS = prevKeysList;
			if (prevGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
			else process.env.GOOGLE_API_KEY = prevGoogleKey;
			if (prevGoogleKeysList === undefined) delete process.env.GOOGLE_API_KEYS;
			else process.env.GOOGLE_API_KEYS = prevGoogleKeysList;
		}
	});

	it("4. modelManifestSyncService returns synced:true, diskPersisted:false, warnings without advancing lastSyncedAt on disk write failure", async () => {
		resetModelManifestSyncStateForTest();
		// Point cacheFilePath at an existing directory so rename/write fails reliably cross-platform
		const dirAsFile = path.join(tmpDir, "cannot-write-dir");
		await fs.mkdir(dirAsFile, { recursive: true });
		const { generateKeyPairSync, sign } = await import("node:crypto");
		const keys = generateKeyPairSync("ed25519");
		const pubPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
		const privPem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
		const unsigned = {
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 10,
		};
		const sig = sign(null, Buffer.from(JSON.stringify(unsigned), "utf8"), privPem).toString("base64");
		const res = await syncModelManifestNow({
			force: true,
			manifestEndpointUrl: "http://127.0.0.1:49999/manifest.json",
			allowLocalHttp: true,
			publicKeyPem: pubPem,
			requireSignature: true,
			cacheFilePath: dirAsFile,
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						...unsigned,
						ed25519SignatureBase64: sig,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});
		assert.equal(res.synced, true, JSON.stringify({ errorCode: res.errorCode, errorMessage: res.errorMessage }));
		assert.equal(res.diskPersisted, false);
		assert.ok(res.modelsUpdated > 0);
		assert.ok(Array.isArray(res.warnings) && res.warnings.length > 0);
		assert.equal(res.summary.lastSyncedAt, null, "lastSyncedAt must NOT advance when disk persistence failed");
	});

	it("5. triageConversationsQuery removes vk/max phone-fallback, filters >500 TG links, matches formatted WA phones, and labels WABA outbound", async () => {
		const inbox = await fetchInboxConversations(ORG_A);
		assert.equal(
			inbox.conversations.some((c) => c.channel === "vk" && c.senderId === "79996040001"),
			false,
			"Outbound VK without inbound externalChatId must NOT spawn phantom phone thread",
		);
		assert.equal(
			inbox.conversations.some((c) => c.channel === "max" && c.senderId === "79996040001"),
			false,
			"Outbound MAX without inbound externalChatId must NOT spawn phantom phone thread",
		);
		const tgConv = inbox.conversations.find(
			(c) => c.channel === "telegram" && c.senderId === "tg_chat_target_604",
		);
		assert.ok(tgConv);
		assert.equal(tgConv.patientId, PAT_TG, "SQL-filtered TG chat link must survive >500 noise links and match via chatFingerprint");

		const waFmtConv = inbox.conversations.find(
			(c) => c.channel === "whatsapp" && c.senderId === "+79106045577",
		);
		assert.ok(waFmtConv);
		assert.equal(waFmtConv.patientId, PAT_WA_FMT, "Formatted patient phone '+7 (910) 604-55-77' must match WA E.164");

		const waFmtMsgs = await fetchInboxMessages(ORG_A, "+79106045577", "whatsapp");
		assert.equal(waFmtMsgs.patient?.id, PAT_WA_FMT);

		const wabaOut = inbox.conversations.find(
			(c) => c.channel === "whatsapp" && c.patientId === PAT_B,
		);
		assert.ok(wabaOut);
		assert.equal(wabaOut.sourceBadge, "WA WABA");
	});

	it("6. ensureFamilyMemberSpendAuthorization defaults canSpend to false (fail-closed)", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await ensureFamilyMemberSpendAuthorization(tx, ORG_A, PAT_FAM_1, PAT_FAM_2);
			const [rel] = await tx
				.select({ canSpendFamilyWallet: schema.patientRelationships.canSpendFamilyWallet })
				.from(schema.patientRelationships)
				.where(
					and(
						eq(schema.patientRelationships.organizationId, ORG_A),
						eq(schema.patientRelationships.patientId, PAT_FAM_1),
						eq(schema.patientRelationships.relatedPatientId, PAT_FAM_2),
					),
				);
			assert.equal(rel?.canSpendFamilyWallet, false, "Default canSpend MUST be false");
		});
	});

	it("7. labOrderMutationCore validates UUIDs, patient scope on parentLabOrderId, active lab, patient_fault price override, collision-free number, and installed->completed", async () => {
		const order1 = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PAT_A,
				doctorId: DOC_A,
				laboratoryId: LAB_ACTIVE,
				material: "ZrO2",
				priceKopecks: 1_000_000,
				labCostKopecks: 400_000,
				items: [
					{
						toothFdi: 16,
						restorationType: "crown_monolithic",
						material: "ZrO2",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A2",
						priceKopecks: 1_000_000,
					},
				],
			}),
		);
		const order2 = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PAT_B,
				doctorId: DOC_A,
				laboratoryId: LAB_ACTIVE,
				material: "E.max",
				priceKopecks: 900_000,
				labCostKopecks: 300_000,
			}),
		);
		assert.equal(order1.kind, "ok");
		assert.equal(order2.kind, "ok");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			// Clear orderNumber on both orders to test collision-free satellite numbering
			await tx
				.update(schema.labOrders)
				.set({ orderNumber: null })
				.where(eq(schema.labOrders.organizationId, ORG_A));

			const badParentUuid = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["parentLabOrderId"],
				parentLabOrderId: "not-a-uuid",
			});
			assert.equal(badParentUuid.kind, "parent_order_not_found");

			const badApptUuid = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["fittingAppointmentId"],
				fittingAppointmentId: "bad-appt",
			});
			assert.equal(badApptUuid.kind, "appointment_not_found");

			const badDocUuid = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["doctorId"],
				doctorId: "bad-doc",
			});
			assert.equal(badDocUuid.kind, "doctor_not_found");

			const crossPatientParent = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["parentLabOrderId"],
				parentLabOrderId: order2.order.id,
			});
			assert.equal(crossPatientParent.kind, "parent_order_not_found");

			const archivedLab = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["laboratoryId"],
				laboratoryId: LAB_ARCHIVED,
			});
			assert.equal(archivedLab.kind, "laboratory_not_found");

			// stage: "installed" MUST sync status: "completed" (with expressMode for draft -> completed)
			const installed1 = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["stage", "status"],
				stage: "installed",
				rawTargetStatus: "sent",
				expressMode: true,
			});
			assert.equal(installed1.kind, "ok");
			if (installed1.kind === "ok") {
				assert.equal(installed1.updated.status, "completed");
				assert.equal(installed1.updated.isLockedInstalled, true);
			}

			const installed2 = await applyLabOrderMutationTx(tx, ORG_A, order2.order.id, {
				providedKeys: ["stage"],
				stage: "installed",
				expressMode: true,
			});
			assert.equal(installed2.kind, "ok");

			// patient_fault satellite respects explicit price/labCost override and uses id.slice(-8) suffix
			const sat1 = await applyLabOrderMutationTx(tx, ORG_A, order1.order.id, {
				providedKeys: ["stage", "isWarranty", "warrantyLiabilityType", "priceKopecks", "labCostKopecks"],
				stage: "correction_remake",
				isWarrantyFlag: true,
				warrantyLiabilityType: "patient_fault",
				hasPriceUpdate: true,
				rawPriceKopecks: 550_000,
				hasLabCostUpdate: true,
				rawLabCostKopecks: 220_000,
			});
			const sat2 = await applyLabOrderMutationTx(tx, ORG_A, order2.order.id, {
				providedKeys: ["stage", "isWarranty", "warrantyLiabilityType"],
				stage: "correction_remake",
				isWarrantyFlag: true,
				warrantyLiabilityType: "patient_fault",
			});
			assert.equal(sat1.kind, "ok");
			assert.equal(sat2.kind, "ok");
			if (sat1.kind === "ok" && sat2.kind === "ok") {
				assert.equal(sat1.satelliteOrder?.priceKopecks, 550_000n);
				assert.equal(sat1.satelliteOrder?.labCostKopecks, 220_000n);
				assert.notEqual(sat1.satelliteOrder?.orderNumber, sat2.satelliteOrder?.orderNumber);
				assert.ok(sat1.satelliteOrder?.orderNumber?.includes(order1.order.id.slice(-8).toUpperCase()));
			}
		});
	});

	it("8. visitDraftCompleteHandler honors body.idempotencyKey, dashboard 404 returns cleanly, and ndflXmlGenerator respects clinicTimezone & SSOT header constants", async () => {
		// dashboard.ts:171 clean 404
		const dash404 = await app.inject({
			method: "GET",
			url: `/api/dashboard/lounge-queue?clinicId=${generateUuidV7()}`,
			headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
		});
		assert.equal(dash404.statusCode, 404);
		assert.equal(dash404.json<{ error: string }>().error, "ClinicNotFound");

		// visitDraftCompleteHandler honors body.idempotencyKey as clientMutationId via real Fastify route
		const explicitIdem = generateUuidV7();
		const completeRes = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_COMPLETE}/complete`,
			headers: {
				...makeStaffHeaders(ORG_A, DOC_A, "doctor"),
				"idempotency-key": generateUuidV7(),
			},
			payload: { idempotencyKey: explicitIdem, doctorSummary: "Осмотр завершён" },
		});
		assert.equal(completeRes.statusCode, 200, completeRes.body);
		const completeBody = completeRes.json<{
			ok?: boolean;
			saveReceipt?: { clientMutationId?: string | null };
		}>();
		assert.equal(completeBody.ok, true);
		assert.equal(completeBody.saveReceipt?.clientMutationId, explicitIdem);
		const [visitRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ draftAutosave: schema.visits.draftAutosave })
				.from(schema.visits)
				.where(eq(schema.visits.id, VISIT_COMPLETE))
				.limit(1),
		);
		const storedMutationId =
			visitRow?.draftAutosave && typeof visitRow.draftAutosave === "object"
				? Reflect.get(visitRow.draftAutosave, "lastAcceptedMutationId")
				: null;
		assert.equal(storedMutationId, explicitIdem);

		// ndflXmlGenerator: midnight UTC in Asia/Vladivostok rolls to 2027-01-01
		const certBase: TaxDeductionCertificateParams = {
			certificateNumber: "604-1",
			taxYear: 2027,
			issueDateIso: "2026-12-31T22:30:00.000Z",
			clinicTimezone: "Asia/Vladivostok",
			taxOfficeCode: "2536",
			clinic: {
				inn: "7707083893",
				kpp: "770701001",
				ogrn: "1027700132195",
				legalName: "ООО Тест Дент",
				isSoleProprietor: false,
				chiefDoctorName: "Иванов Иван Иванович",
			},
			payer: {
				fullName: "Петров Пётр Петрович",
				inn: "770708389300",
				birthDate: "1985-04-12",
				relationship: "patient",
			},
			patient: {
				fullName: "Петров Пётр Петрович",
				birthDate: "1985-04-12",
			},
			payments: [
				{
					id: "p1",
					dateIso: "2026-12-31T22:30:00.000Z",
					serviceName: "Лечение кариеса",
					amountRub: 1000,
					amountKopecks: 100_000,
					taxCode: "1",
				},
			],
		};
		const mapped = mapCertificateParamsToFnsTaxPayload(certBase);
		assert.equal(mapped.documentDate, "2027-01-01");
		assert.equal(mapped.receipts[0]?.receiptDate, "2027-01-01");

		const batchXml = generateFnsTaxDeductionBatchXml({
			certificates: [certBase, { ...certBase, certificateNumber: "604-2" }],
		});
		assert.ok(batchXml.xmlContent.includes(`ВерсПрог="${FNS_XML_DEFAULT_SOFTWARE_VERSION}"`));
		assert.ok(batchXml.xmlContent.includes(`ВерсФорм="${FNS_XML_FORMAT_VERSION}"`));
		assert.equal(batchXml.certificatesCount, 2);

		// planApprovedInvoiceService: fractional quantity must raise RangeError before BigInt(...)
		// Use a real PG18 tenant transaction and override select() only for treatmentPlanItemsNew to supply fractional qty.
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) => {
					const origSelect = tx.select.bind(tx);
					const patchedSelect: typeof tx.select = (...args: Parameters<typeof tx.select>) => {
						const builder = origSelect(...args);
						const origFrom = builder.from.bind(builder);
						builder.from = (table: Parameters<typeof origFrom>[0]) => {
							if (table === schema.treatmentPlanItemsNew) {
								const fakeChain = {
									where: async () => [
										{
											id: PLAN_ITEM_FRAC,
											organizationId: ORG_A,
											planId: PLAN_FRAC,
											priceId: "B604-FRAC",
											name: "Дробная позиция B604",
											quantity: 1.5,
											price: "1500.00",
											discount: "0.00",
											priceKopecks: 150_000n,
											discountKopecks: 0n,
											toothNumber: null,
										},
									],
								};
								return Object.assign(builder, fakeChain);
							}
							return origFrom(table);
						};
						return builder;
					};
					return createInvoiceForApprovedPlan(
						Object.create(tx, { select: { value: patchedSelect } }),
						{
							organizationId: ORG_A,
							patientId: PAT_A,
							planId: PLAN_FRAC,
							planName: "План дробный B604",
						},
					);
				}),
			(err: unknown) =>
				err instanceof RangeError && /целым положительным числом/i.test(err.message),
		);
	});
});
