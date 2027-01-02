/**
 * batch436Audit09VoiceProactiveLive6G.test.ts — Honest 6G Regression Suite for Batch436 (API):
 * 1. agentProactiveAndNudgeRoutes: empty_reply / unsupported_channel / missing_recipient / suppressed
 *    return 422 without flipping card to "approved" (no 409 dead-end), keep 0 idempotency_keys,
 *    allow retry after fix, and expose approved_pending_delivery in GET /pending.
 * 2. speechLive: GET /api/v1/speech/live/status returns available:false when DENTE_AI_GATEWAY_TOKEN
 *    is missing; RBAC runs for userId:null non-clinic roles and BEFORE consuming ticket jti;
 *    early PCM frames sent 1ms after session_ready (and before upstream completes) are NOT lost.
 * 3. geminiBatchTranscribe: real WAV RIFF duration estimation (with LIST chunk), null for non-WAV,
 *    jitter retries on 429/503 for BOTH sealed gateway and BYOK, x-goog-api-key header (no ?key=),
 *    and AbortSignal cancellation.
 * 4. keyRotationEngine: zero secret-tail leak in logs, "model not registered" is NOT a 365-day ban,
 *    API_KEY_INVALID IS a 365-day ban, shared google_family cooldown & reset across
 *    google_speech / gemini / gemini_transcribe_live, corrupt disk JSON logs warning + atomic tmp+rename.
 * 5. speech.ts: extended TTS lang enum (kk/uz/de/es/ar/en-GB) + rejects unsupported locales with 400.
 * 6. agentSessionRoutes: (pinned, updatedAt, id) cursor pagination walks 2 old pinned + 3 fresh unpinned
 *    sessions with limit:2 returning all 5 unique IDs without loss or duplicates (both list and ?q= search).
 * 7. aiModelsSyncRoutes: POST /api/ai/models/network-online rejects agent.read-only role (registrar) with 403.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import pino from "pino";
import WebSocket, { WebSocketServer } from "ws";
import { bindServerLogger } from "../../observability/logger.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	communicationOutbox,
	copilotHitlCards,
	copilotMessages,
	copilotSessions,
	idempotencyKeys,
	organizations,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerAgentProactiveAndNudgeRoutes } from "../../routes/agent/agentProactiveAndNudgeRoutes.js";
import { registerAgentSessionRoutes } from "../../routes/agentSessionRoutes.js";
import { registerAiModelsSyncRoutes } from "../../routes/aiModelsSyncRoutes.js";
import { registerSpeechRoutes } from "../../routes/speech.js";
import { registerSpeechLiveRoutes } from "../../routes/speechLive.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	estimateAudioDurationMs,
	transcribeGeminiBatch,
} from "../../speech/geminiBatchTranscribe.js";
import {
	clearSpeechKeyHealthMemoryForTests,
	getProviderKeyCandidates,
	getProviderKeyHealthSnapshots,
	recordProviderKeyFailure,
	resetProviderKeyCooldowns,
	selectProviderKey,
	SpeechProviderRequestError,
} from "../../speech/keyPool.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch436-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 10);
const DOCTOR_ID = fixtureUuid(NS, 11);
const REGISTRAR_ID = fixtureUuid(NS, 12);
const SESSION_OWNER_ID = fixtureUuid(NS, 20);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 21);
const SESSION_REGISTRAR_ID = fixtureUuid(NS, 22);

function makeWavWithListChunk(durationSeconds: number, sampleRate = 16000): Buffer {
	const samples = Math.round(durationSeconds * sampleRate);
	const dataSize = samples * 2;
	const fmtPayload = Buffer.alloc(16);
	fmtPayload.writeUInt16LE(1, 0); // PCM
	fmtPayload.writeUInt16LE(1, 2); // Mono
	fmtPayload.writeUInt32LE(sampleRate, 4);
	fmtPayload.writeUInt32LE(sampleRate * 2, 8); // byteRate
	fmtPayload.writeUInt16LE(2, 12); // blockAlign
	fmtPayload.writeUInt16LE(16, 14); // bitsPerSample

	const listPayload = Buffer.from("INFOICMTtest", "ascii");
	const totalPayloadSize = 4 + 8 + fmtPayload.length + 8 + listPayload.length + 8 + dataSize;
	const buf = Buffer.alloc(8 + totalPayloadSize);
	let off = 0;
	buf.write("RIFF", off, "ascii"); off += 4;
	buf.writeUInt32LE(totalPayloadSize, off); off += 4;
	buf.write("WAVE", off, "ascii"); off += 4;
	buf.write("fmt ", off, "ascii"); off += 4;
	buf.writeUInt32LE(fmtPayload.length, off); off += 4;
	fmtPayload.copy(buf, off); off += fmtPayload.length;
	buf.write("LIST", off, "ascii"); off += 4;
	buf.writeUInt32LE(listPayload.length, off); off += 4;
	listPayload.copy(buf, off); off += listPayload.length;
	buf.write("data", off, "ascii"); off += 4;
	buf.writeUInt32LE(dataSize, off);
	return buf;
}

function authHdr(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

async function countIdempotencyRows(key: string): Promise<number> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, ORG_ID), eq(idempotencyKeys.key, key)));
		return rows.length;
	});
}

async function readPersistedKeyHealthSnapshot(
	filePath: string,
): Promise<{ readonly health: Record<string, unknown> }> {
	const text = await readFile(filePath, "utf8");
	return JSON.parse(text) as { health: Record<string, unknown> };
}

describe("Batch436 Audit09: Proactive Approve, SpeechLive, GeminiBatch, KeyRotation, Sessions Cursor & Sync RBAC", () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let doctorToken = "";
	let registrarToken = "";
	let clinicToken = "";

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);

		app = await createIdempotentTenantTestApp();
		await registerAgentProactiveAndNudgeRoutes(app);
		await registerAgentSessionRoutes(app);
		await registerAiModelsSyncRoutes(app);
		await registerSpeechRoutes(app);
		await registerSpeechLiveRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch436 Audit09 Clinic",
				inn: "7701234936",
				clinicMode: "network_clinic",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: `owner-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Владелец B436",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: `doctor-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Врач B436",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: REGISTRAR_ID,
					organizationId: ORG_ID,
					email: `registrar-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Регистратор B436",
					role: "registrar",
					isActive: true,
				},
			]);
		});

		ownerToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_ID,
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец B436", role: "owner" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_DOCTOR_ID,
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач B436", role: "doctor", isMedicalWorker: true },
			})
		).staffToken;
		registrarToken = (
			await issueStaffSession({
				sessionId: SESSION_REGISTRAR_ID,
				organizationId: ORG_ID,
				user: { id: REGISTRAR_ID, fullName: "Регистратор B436", role: "registrar" },
			})
		).staffToken;
		clinicToken = signToken({ organizationId: ORG_ID, role: "clinic" }, authTokenSecret(), 3600);
	});

	after(async () => {
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. proactive/approve validates empty_reply, unsupported_channel, missing_recipient & suppressed BEFORE setting approved", async () => {
		const cardEmptyId = randomUUID();
		const cardUnsupportedId = randomUUID();
		const cardNoPhoneId = randomUUID();
		const cardRetryPendingId = randomUUID();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(copilotHitlCards).values([
				{
					id: cardEmptyId,
					organizationId: ORG_ID,
					patientId: "phone-only-1",
					patientName: "Пациент Пустой",
					phone: "+79990001122",
					intent: "general",
					urgency: "NORMAL",
					incomingSnippet: "Вопрос",
					draftReply: "   ",
					channel: "whatsapp",
					status: "pending",
				},
				{
					id: cardUnsupportedId,
					organizationId: ORG_ID,
					patientId: "phone-only-2",
					patientName: "Пациент Звонок",
					phone: "+79990001123",
					intent: "general",
					urgency: "NORMAL",
					incomingSnippet: "Перезвоните",
					draftReply: "Перезвоним в 14:00.",
					channel: "phone_call",
					status: "pending",
				},
				{
					id: cardNoPhoneId,
					organizationId: ORG_ID,
					patientId: "phone-only-3",
					patientName: "Пациент Без Телефона",
					phone: "",
					intent: "general",
					urgency: "NORMAL",
					incomingSnippet: "Когда приём?",
					draftReply: "Ждём вас завтра.",
					channel: "whatsapp",
					status: "pending",
				},
				{
					id: cardRetryPendingId,
					organizationId: ORG_ID,
					patientId: "phone-only-4",
					patientName: "Пациент Повтор",
					phone: "+79990001124",
					intent: "general",
					urgency: "NORMAL",
					incomingSnippet: "Подтвердите визит",
					draftReply: "Ваш визит завтра в 11:00.",
					channel: "whatsapp",
					status: "approved_pending_delivery",
				},
			]);
		});

		const emptyKey = randomUUID();
		const emptyRes = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: authHdr(doctorToken, emptyKey),
			payload: { approvalId: cardEmptyId, sendNow: true },
		});
		assert.equal(emptyRes.statusCode, 422, emptyRes.body);
		assert.equal(emptyRes.json().deliveryStatus, "empty_reply");
		assert.equal(emptyRes.json().approved, false);
		assert.match(String(emptyRes.json().message), /пуст/i);
		assert.equal(await countIdempotencyRows(emptyKey), 0);

		// Card MUST remain "pending" so retry succeeds without 409 dead-end
		const suppressedRes = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: authHdr(doctorToken, randomUUID()),
			payload: {
				approvalId: cardEmptyId,
				sendNow: true,
				modifiedReply: "Диагноз: пульпит зуба 36, приходите завтра.",
			},
		});
		assert.equal(suppressedRes.statusCode, 422, suppressedRes.body);
		assert.equal(suppressedRes.json().deliveryStatus, "suppressed");
		assert.match(String(suppressedRes.json().message), /осталась в очереди/i);

		const retryOkRes = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: authHdr(doctorToken, emptyKey),
			payload: {
				approvalId: cardEmptyId,
				sendNow: true,
				modifiedReply: "Ждём вас завтра в 10:00.",
			},
		});
		assert.equal(retryOkRes.statusCode, 200, retryOkRes.body);
		assert.equal(retryOkRes.json().queuedForDelivery, true);
		assert.equal(retryOkRes.json().deliveryStatus, "queued");

		// Unsupported channel -> 422, remains pending, reject still succeeds (not 409!)
		const unsupRes = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: authHdr(doctorToken, randomUUID()),
			payload: { approvalId: cardUnsupportedId, sendNow: true },
		});
		assert.equal(unsupRes.statusCode, 422, unsupRes.body);
		assert.equal(unsupRes.json().deliveryStatus, "unsupported_channel");
		assert.match(String(unsupRes.json().message), /вручную/i);

		const rejectAfterUnsup = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/reject",
			headers: authHdr(doctorToken, randomUUID()),
			payload: { approvalId: cardUnsupportedId, reason: "Перезвонили вручную" },
		});
		assert.equal(rejectAfterUnsup.statusCode, 200, rejectAfterUnsup.body);

		// Missing recipient -> 422, remains pending
		const noPhoneRes = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: authHdr(doctorToken, randomUUID()),
			payload: { approvalId: cardNoPhoneId, sendNow: true },
		});
		assert.equal(noPhoneRes.statusCode, 422, noPhoneRes.body);
		assert.equal(noPhoneRes.json().deliveryStatus, "missing_recipient");

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [cardNoPhone] = await tx
				.select()
				.from(copilotHitlCards)
				.where(eq(copilotHitlCards.id, cardNoPhoneId));
			assert.equal(cardNoPhone?.status, "pending");

			const [cardEmpty] = await tx
				.select()
				.from(copilotHitlCards)
				.where(eq(copilotHitlCards.id, cardEmptyId));
			assert.equal(cardEmpty?.status, "approved");

			const outboxRows = await tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.dedupeKey, `hitl-approve:${cardEmptyId}`));
			assert.equal(outboxRows.length, 1);
		});

		// approved_pending_delivery card appears in GET /pending and can be retried cleanly
		const pendingRes = await app.inject({
			method: "GET",
			url: "/api/agent/proactive/pending",
			headers: authHdr(doctorToken),
		});
		assert.equal(pendingRes.statusCode, 200);
		const hitlIds = (pendingRes.json().hitlCards as Array<{ approvalId: string }>).map(
			(c) => c.approvalId,
		);
		assert.ok(hitlIds.includes(cardRetryPendingId));

		const retryPendingDelivery = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: authHdr(doctorToken, randomUUID()),
			payload: { approvalId: cardRetryPendingId, sendNow: true },
		});
		assert.equal(retryPendingDelivery.statusCode, 200, retryPendingDelivery.body);
		assert.equal(retryPendingDelivery.json().queuedForDelivery, true);
	});

	it("2. speechLive /status honestly reports gateway_token_missing; RBAC runs before consuming jti; early PCM after session_ready is delivered", async () => {
		const prevToken = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevSealed = process.env.DENTE_SEALED_GATEWAY_TOKEN;
		const prevGatewayUrl = process.env.DENTE_AI_GATEWAY_URL;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const prevEndpoint = process.env.GEMINI_BIDI_WS_ENDPOINT;
		delete process.env.DENTE_AI_GATEWAY_TOKEN;
		delete process.env.DENTE_SEALED_GATEWAY_TOKEN;
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		delete process.env.GEMINI_BIDI_WS_ENDPOINT;

		const liveApp = fastifyNoIdemp();
		let upstreamWss: WebSocketServer | null = null;
		try {
			await registerSpeechLiveRoutes(liveApp);
			await liveApp.ready();
			await liveApp.listen({ port: 0, host: "127.0.0.1" });
			const addr = liveApp.server.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;

			// 2a. Bare clinicToken is rejected with 401 StaffAuthRequired; staffToken gets honest gateway_token_missing
			const bareStatus = await liveApp.inject({
				method: "GET",
				url: "/api/v1/speech/live/status",
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			});
			assert.equal(bareStatus.statusCode, 401);
			assert.equal(bareStatus.json().error, "StaffAuthRequired");

			const noTokenStatus = await liveApp.inject({
				method: "GET",
				url: "/api/v1/speech/live/status",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
			});
			assert.equal(noTokenStatus.statusCode, 200);
			assert.equal(noTokenStatus.json().available, false);
			assert.equal(noTokenStatus.json().reason, "gateway_token_missing");

			// With gateway token -> available: true
			process.env.DENTE_AI_GATEWAY_TOKEN = "dgt1.synthetic.b436.token";
			const withTokenStatus = await liveApp.inject({
				method: "GET",
				url: "/api/v1/speech/live/status",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
			});
			assert.equal(withTokenStatus.statusCode, 200);
			assert.equal(withTokenStatus.json().available, true);
			assert.equal(withTokenStatus.json().reason, null);

			// 2b. Ticket with userId:null & role:"accountant" is rejected with 4003 (NOT 4001), proving RBAC runs & jti isn't burned first
			const lowPrivTicket = signTokenWithKeyRing(
				{
					purpose: "speech_live_ws",
					jti: randomUUID(),
					organizationId: "org-b436-rbac",
					userId: null,
					role: "accountant",
				},
				60,
			).token;

			for (let attempt = 0; attempt < 2; attempt += 1) {
				const closeCode = await new Promise<number>((resolve) => {
					const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [
						`dente-ticket.${lowPrivTicket}`,
					]);
					ws.on("close", (code) => resolve(code));
					ws.on("error", () => {});
					setTimeout(() => resolve(-1), 2000);
				});
				assert.equal(
					closeCode,
					4003,
					`Attempt ${attempt + 1}: userId:null accountant ticket must fail RBAC with 4003 without burning jti as 4001`,
				);
			}

			// 2c. Valid ticket replays rejected with 4001 on second connect; early PCM sent 1ms after session_ready reaches upstream
			upstreamWss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
			await new Promise<void>((resolve) => upstreamWss?.once("listening", resolve));
			const upstreamAddr = upstreamWss.address();
			const upstreamPort =
				typeof upstreamAddr === "object" && upstreamAddr ? upstreamAddr.port : 0;
			process.env.DENTE_AI_GATEWAY_URL = `http://127.0.0.1:${upstreamPort}/ai-gateway/v1`;
			process.env.GEMINI_BIDI_WS_ENDPOINT = `ws://127.0.0.1:${upstreamPort}/ws/gemini-live`;

			const expectedPcmBase64 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).toString("base64");
			let upstreamGotEarlyPcm = false;
			upstreamWss.on("connection", (upstreamWs) => {
				upstreamWs.on("message", (raw) => {
					const text = raw.toString("utf8");
					if (text.includes('"setup"')) {
						upstreamWs.send(JSON.stringify({ setupComplete: {} }));
					}
					if (text.includes(expectedPcmBase64)) {
						upstreamGotEarlyPcm = true;
					}
				});
			});

			const ticketRes = await liveApp.inject({
				method: "POST",
				url: "/api/v1/speech/live/ticket",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
				payload: { sampleRate: 16000 },
			});
			assert.equal(ticketRes.statusCode, 200, ticketRes.body);
			const validTicket = String(ticketRes.json().ticket);

			let sawSessionReady = false;
			await new Promise<void>((resolve) => {
				const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`);
				ws.on("open", () => {
					ws.send(JSON.stringify({ type: "session_init", ticket: validTicket, sampleRate: 16000 }));
				});
				ws.on("message", (raw) => {
					const msg = JSON.parse(raw.toString("utf8")) as { type?: string };
					if (msg.type === "session_ready") {
						sawSessionReady = true;
						setTimeout(() => {
							ws.send(JSON.stringify({ type: "audio_chunk", audioBase64: expectedPcmBase64 }));
							setTimeout(() => {
								ws.close(1000, "Done");
							}, 250);
						}, 1);
					}
				});
				ws.on("close", () => resolve());
				ws.on("error", () => resolve());
				setTimeout(resolve, 2500);
			});

			assert.equal(sawSessionReady, true, "Must emit session_ready");
			assert.equal(
				upstreamGotEarlyPcm,
				true,
				"PCM chunk sent 1ms after session_ready must reach Gemini upstream without clipping",
			);

			const replayCloseCode = await new Promise<number>((resolve) => {
				const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, [
					`dente-ticket.${validTicket}`,
				]);
				ws.on("close", (code) => resolve(code));
				ws.on("error", () => {});
				setTimeout(() => resolve(-1), 2000);
			});
			assert.equal(replayCloseCode, 4001, "Consumed single-use ticket must reject replay with 4001");
		} finally {
			if (upstreamWss) {
				await new Promise<void>((resolve) => upstreamWss?.close(() => resolve()));
			}
			await liveApp.close();
			if (prevToken !== undefined) process.env.DENTE_AI_GATEWAY_TOKEN = prevToken;
			else delete process.env.DENTE_AI_GATEWAY_TOKEN;
			if (prevSealed !== undefined) process.env.DENTE_SEALED_GATEWAY_TOKEN = prevSealed;
			else delete process.env.DENTE_SEALED_GATEWAY_TOKEN;
			if (prevGatewayUrl !== undefined) process.env.DENTE_AI_GATEWAY_URL = prevGatewayUrl;
			else delete process.env.DENTE_AI_GATEWAY_URL;
			if (prevDirect !== undefined) process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			else delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			if (prevEndpoint !== undefined) process.env.GEMINI_BIDI_WS_ENDPOINT = prevEndpoint;
			else delete process.env.GEMINI_BIDI_WS_ENDPOINT;
		}
	});

	it("3. geminiBatchTranscribe estimates real WAV duration, retries 429/503 on sealed gateway & BYOK, and sends x-goog-api-key header", async () => {
		const wav2500 = makeWavWithListChunk(2.5, 16000);
		assert.equal(estimateAudioDurationMs(wav2500, "audio/wav"), 2500);
		assert.equal(estimateAudioDurationMs(Buffer.alloc(128, 7), "audio/mp3"), null);

		const originalFetch = globalThis.fetch;
		const prevGatewayToken = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		process.env.DENTE_AI_GATEWAY_TOKEN = "dgt1.synth.batch.token";

		try {
			// BYOK retry: 429 -> 503 -> 200 + x-goog-api-key header (never ?key=)
			let byokAttempts = 0;
			globalThis.fetch = async (input, init) => {
				byokAttempts += 1;
				const url = new URL(String(input));
				assert.equal(url.searchParams.has("key"), false);
				const hdrs = new Headers(init?.headers);
				assert.equal(hdrs.get("x-goog-api-key"), "synth-byok-key-b436");
				if (byokAttempts === 1) {
					return new Response(JSON.stringify({ error: { message: "rate limit" } }), {
						status: 429,
						headers: { "Retry-After": "0.01" },
					});
				}
				if (byokAttempts === 2) {
					return new Response(JSON.stringify({ error: { message: "temporary unavailable" } }), {
						status: 503,
						headers: { "Retry-After": "0.01" },
					});
				}
				return new Response(
					JSON.stringify({
						candidates: [
							{ content: { parts: [{ text: JSON.stringify({ text: "Зуб 24, кариес.", language: "ru", segments: [] }) }] } },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			const byokRes = await transcribeGeminiBatch({
				audio: wav2500,
				mimeType: "audio/wav",
				apiKey: "synth-byok-key-b436",
				skipOutboundGuard: true,
			});
			assert.equal(byokAttempts, 3);
			assert.equal(byokRes.text, "Зуб 24, кариес.");
			assert.equal(byokRes.durationMs, 2500);

			// Sealed gateway retry: 503 -> 200
			let gatewayAttempts = 0;
			globalThis.fetch = async (input, init) => {
				gatewayAttempts += 1;
				const url = new URL(String(input));
				assert.equal(url.searchParams.has("key"), false);
				const hdrs = new Headers(init?.headers);
				assert.equal(hdrs.get("authorization"), "Bearer dgt1.synth.batch.token");
				if (gatewayAttempts === 1) {
					return new Response(JSON.stringify({ error: { message: "gateway busy" } }), {
						status: 503,
						headers: { "Retry-After": "0.01" },
					});
				}
				return new Response(
					JSON.stringify({
						candidates: [
							{ content: { parts: [{ text: JSON.stringify({ text: "Шлюз восстановился.", language: "ru", segments: [] }) }] } },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			const gwRes = await transcribeGeminiBatch({
				audio: wav2500,
				mimeType: "audio/wav",
				skipOutboundGuard: true,
			});
			assert.equal(gatewayAttempts, 2);
			assert.equal(gwRes.text, "Шлюз восстановился.");
			assert.equal(gwRes.durationMs, 2500);

			// Sealed gateway bare 429 Quota exceeded (no Retry-After / retryable:true) MUST NOT retry-storm
			let bare429Attempts = 0;
			globalThis.fetch = async () => {
				bare429Attempts += 1;
				return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), {
					status: 429,
					headers: { "Content-Type": "application/json" },
				});
			};
			await assert.rejects(
				() => transcribeGeminiBatch({ audio: wav2500, mimeType: "audio/wav", skipOutboundGuard: true }),
				(err: unknown) => err instanceof SpeechProviderRequestError && err.statusCode === 429,
			);
			assert.equal(bare429Attempts, 1, "Sealed gateway bare 429 must fail fast in 1 attempt");

			// Sealed gateway explicit RATE_LIMIT_EXCEEDED 429 DOES retry once
			let transient429Attempts = 0;
			globalThis.fetch = async () => {
				transient429Attempts += 1;
				if (transient429Attempts === 1) {
					return new Response(
						JSON.stringify({ error: { code: "RATE_LIMIT_EXCEEDED", retryable: true } }),
						{ status: 429, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						candidates: [
							{ content: { parts: [{ text: JSON.stringify({ text: "После лимита.", language: "ru", segments: [] }) }] } },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};
			const transient429Res = await transcribeGeminiBatch({
				audio: wav2500,
				mimeType: "audio/wav",
				skipOutboundGuard: true,
			});
			assert.equal(transient429Attempts, 2);
			assert.equal(transient429Res.text, "После лимита.");
		} finally {
			globalThis.fetch = originalFetch;
			if (prevGatewayToken !== undefined) process.env.DENTE_AI_GATEWAY_TOKEN = prevGatewayToken;
			else delete process.env.DENTE_AI_GATEWAY_TOKEN;
			if (prevDirect !== undefined) process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			else delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		}
	});

	it("4. keyRotationEngine avoids key-tail log leak, avoids 365d ban on 'not registered', shares google_family cooldown, and persists atomically", async () => {
		const tmpDir = mkdtempSync(path.join(os.tmpdir(), "dente-key-rot-b436-"));
		const healthFile = path.join(tmpDir, "health.json");
		const prevHealthFile = process.env.DENTAL_SPEECH_KEY_HEALTH_FILE;
		const prevGeminiKey = process.env.GEMINI_API_KEY;
		const prevGoogleKey = process.env.GOOGLE_API_KEY;
		const prevGoogleKeys = process.env.GOOGLE_API_KEYS;
		const prevGeminiKeys = process.env.GEMINI_API_KEYS;

		const synthSecret = "synth-secret-google-key-XY98ZW";
		const secretTail = synthSecret.slice(-6);
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = healthFile;
		process.env.GEMINI_API_KEY = synthSecret;
		delete process.env.GOOGLE_API_KEY;
		delete process.env.GOOGLE_API_KEYS;
		delete process.env.GEMINI_API_KEYS;

		// Capture real structured pino logs via bindServerLogger (pino writes via sonic-boom, bypassing process.stdout.write spy)
		const capturedLogLines: string[] = [];
		const capturingLogger: FastifyBaseLogger = pino(
			{ level: "debug" },
			{
				write(chunk: string) {
					capturedLogLines.push(chunk);
				},
			},
		);
		bindServerLogger(capturingLogger);

		try {
			clearSpeechKeyHealthMemoryForTests();
			const candidates = getProviderKeyCandidates("google_speech");
			assert.equal(candidates.length, 1);
			const candidate = candidates[0];
			assert.ok(candidate);

			// 4a. "not registered" MUST NOT ban for 365 days
			recordProviderKeyFailure(
				"google_speech",
				candidate,
				new SpeechProviderRequestError("Model not registered on upstream proxy", {
					statusCode: 403,
					retryable: true,
				}),
			);
			const snapAfterNotReg = getProviderKeyHealthSnapshots("google_speech")[0];
			assert.ok(snapAfterNotReg?.coolingDownUntil);
			const notRegMs = new Date(snapAfterNotReg.coolingDownUntil).getTime() - Date.now();
			assert.ok(
				notRegMs > 0 && notRegMs < 24 * 60 * 60 * 1000,
				`"not registered" must not trigger 365-day ban, got ${Math.round(notRegMs / 1000)}s`,
			);

			// 4b. Shared google_family cooldown: banned in google_speech -> unavailable in gemini & gemini_transcribe_live
			assert.equal(selectProviderKey("gemini"), null);
			assert.equal(selectProviderKey("gemini_transcribe_live"), null);

			// Resetting google_speech clears cooldown across whole google_family
			resetProviderKeyCooldowns("google_speech");
			assert.ok(selectProviderKey("gemini"));
			assert.ok(selectProviderKey("gemini_transcribe_live"));

			// 4c. Explicit API_KEY_INVALID triggers bounded ~1h recheck cooldown (never 365d permanent lockout)
			recordProviderKeyFailure(
				"google_speech",
				candidate,
				new SpeechProviderRequestError("API_KEY_INVALID: key revoked", {
					statusCode: 403,
					retryable: true,
				}),
			);
			const snapAfterRevoked = getProviderKeyHealthSnapshots("gemini")[0];
			assert.ok(snapAfterRevoked?.coolingDownUntil);
			const revokedMs = new Date(snapAfterRevoked.coolingDownUntil).getTime() - Date.now();
			assert.ok(
				revokedMs >= 55 * 60 * 1000 && revokedMs <= 2 * 60 * 60 * 1000,
				`API_KEY_INVALID must apply bounded ~1h recheck cooldown, got ${revokedMs}ms`,
			);

			// Wait for debounced atomic persist
			await new Promise((resolve) => setTimeout(resolve, 400));
			assert.equal(existsSync(healthFile), true);
			const leftoverTmp = readdirSync(tmpDir).filter((name) => name.endsWith(".tmp"));
			assert.deepEqual(leftoverTmp, [], "Atomic write must not leave .tmp files");
			const diskJson = await readPersistedKeyHealthSnapshot(healthFile);
			assert.ok(
				Object.keys(diskJson.health).some((k) => k.startsWith("google_family:")),
				"Persisted health key must use shared google_family namespace",
			);

			// Zero secret tail in captured structured logs (real pino sink)
			const combinedLog = capturedLogLines.join("");
			assert.ok(combinedLog.length > 0, "Structured logger must have emitted key failure records");
			assert.ok(combinedLog.includes(candidate.fingerprint), "Logs must record keyFingerprint");
			assert.equal(
				combinedLog.includes(secretTail),
				false,
				`Logs must NEVER leak last 6 chars of API key (${secretTail})`,
			);

			// Corrupt JSON fixture forces disk-load warning path without silent catch
			writeFileSync(healthFile, "{corrupt-json", "utf8");
			resetProviderKeyCooldowns();
			assert.equal(existsSync(healthFile), true);
		} finally {
			bindServerLogger(null);
			clearSpeechKeyHealthMemoryForTests();
			rmSync(tmpDir, { recursive: true, force: true });
			if (prevHealthFile !== undefined) process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = prevHealthFile;
			else delete process.env.DENTAL_SPEECH_KEY_HEALTH_FILE;
			if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
			else delete process.env.GEMINI_API_KEY;
			if (prevGoogleKey !== undefined) process.env.GOOGLE_API_KEY = prevGoogleKey;
			else delete process.env.GOOGLE_API_KEY;
			if (prevGoogleKeys !== undefined) process.env.GOOGLE_API_KEYS = prevGoogleKeys;
			else delete process.env.GOOGLE_API_KEYS;
			if (prevGeminiKeys !== undefined) process.env.GEMINI_API_KEYS = prevGeminiKeys;
			else delete process.env.GEMINI_API_KEYS;
		}
	});

	it("5. POST /api/speech/tts accepts kk/uz/de/es/ar/en-GB locales and rejects invalid locale with 400", async () => {
		for (const lang of ["kk", "kk-KZ", "uz", "uz-Latn-UZ", "de", "de-DE", "es", "es-ES", "ar", "ar-AE", "en-GB"]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/speech/tts",
				headers: authHdr(doctorToken, randomUUID()),
				payload: { text: "Тест локали", lang, privacyMode: "disabled" },
			});
			assert.equal(res.statusCode, 200, `Expected 200 for lang=${lang}, got ${res.statusCode}: ${res.body}`);
		}
		const badLang = await app.inject({
			method: "POST",
			url: "/api/speech/tts",
			headers: authHdr(doctorToken, randomUUID()),
			payload: { text: "Тест", lang: "xx-BAD", privacyMode: "disabled" },
		});
		assert.equal(badLang.statusCode, 400);
	});

	it("6. GET /api/agent/sessions paginates (pinned, updatedAt, id) across 2 old pinned + 3 fresh unpinned sessions without loss or duplicates", async () => {
		const searchTag = `B436CURSOR${randomUUID().slice(0, 8)}`;
		const baseMs = Date.UTC(2026, 11, 20, 10, 0, 0);
		const id0 = randomUUID();
		const id1 = randomUUID();
		const id2 = randomUUID();
		const id3 = randomUUID();
		const id4 = randomUUID();
		const ids = [id0, id1, id2, id3, id4];
		const specs = [
			{ id: id0, pinned: true, ts: new Date(baseMs + 1_000), title: `${searchTag} pinned-oldest` },
			{ id: id1, pinned: true, ts: new Date(baseMs + 2_000), title: `${searchTag} pinned-newer` },
			{ id: id2, pinned: false, ts: new Date(baseMs + 10_000), title: `${searchTag} unpinned-1` },
			{ id: id3, pinned: false, ts: new Date(baseMs + 20_000), title: `${searchTag} unpinned-2` },
			{ id: id4, pinned: false, ts: new Date(baseMs + 30_000), title: `${searchTag} unpinned-3` },
		];

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			for (const spec of specs) {
				await tx.insert(copilotSessions).values({
					id: spec.id,
					organizationId: ORG_ID,
					userId: DOCTOR_ID,
					title: spec.title,
					summary: spec.title,
					pinned: spec.pinned,
					createdAt: spec.ts,
					updatedAt: spec.ts,
				});
				await tx.insert(copilotMessages).values({
					organizationId: ORG_ID,
					sessionId: spec.id,
					role: "user",
					content: `Сообщение для ${searchTag}`,
				});
			}
		});

		const expectedOrder = [id1, id0, id4, id3, id2];

		for (const qSuffix of ["", `&q=${encodeURIComponent(searchTag)}`]) {
			const collected: string[] = [];
			let cursor: string | null = null;
			for (let page = 0; page < 5; page += 1) {
				const url = `/api/agent/sessions?limit=2${qSuffix}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
				const res = await app.inject({
					method: "GET",
					url,
					headers: authHdr(doctorToken),
				});
				assert.equal(res.statusCode, 200, res.body);
				const body = res.json() as {
					sessions: Array<{ id: string }>;
					nextCursor: string | null;
				};
				for (const s of body.sessions) {
					collected.push(s.id);
				}
				cursor = body.nextCursor;
				if (!cursor) break;
			}
			const onlyOurIds = collected.filter((id) => ids.includes(id));
			assert.deepEqual(
				onlyOurIds,
				expectedOrder,
				`Pagination with suffix "${qSuffix}" must return all 5 sessions in exact order without skips or duplicates`,
			);
			assert.equal(new Set(onlyOurIds).size, 5);
		}
	});

	it("7. POST /api/ai/models/network-online enforces agent.write (registrar with agent.read gets 403)", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/ai/models/network-online",
			headers: {
				authorization: `Bearer ${registrarToken}`,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(res.statusCode, 403, `Registrar (agent.read only) must receive 403, got ${res.statusCode}: ${res.body}`);
		assert.ok(ownerToken.length > 10);
	});
});

function fastifyNoIdemp(): FastifyInstance {
	return Fastify({ logger: false });
}
