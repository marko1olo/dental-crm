/**
 * batch616ScopedKeysSberNullRefundRuGate6G.test.ts
 *
 * Batch616 real PG18 + Fastify HTTP + FORCE RLS verification suite:
 * 1. Scoped 429 isolation (`{ model, orgScope }`) across all 7 AI/speech call sites:
 *    - geminiLiveStt.ts (GeminiLiveSession)
 *    - transcriptionEngine.ts (transcribeWithProvider)
 *    - geminiBatchTranscribe.ts (transcribeGeminiBatch)
 *    - visionCascadeClient.ts (runCascade)
 *    - visitDraft.ts (buildVisitDraftFromTranscript)
 *    - treatmentPlanPersonalize.ts (personalizeTreatmentPlan)
 *    - pricelist/analyzer/aiParser.ts (callGroqPricelist)
 * 2. sberPosTypes + idempotencyHandler.ts return `null` (not `""`) for absent/blank cardIssuer/aid/tvr.
 * 3. partialRefundEngine.generateThermalRefundReceiptText gates RF markers (ИНН/КПП, шт, ₽, ст. 149 НК РФ, ФФД 1.2)
 *    strictly to countryCode === "RU" (tested for RU, DE/EUR, KZ/ru-RU/KZT, KW/KWD).
 * 4. Last 2 scheduleTimeReservations sites use buildReservationDateWindowCondition:
 *    - GET /api/schedule/time-reservations (spaced, leading-space, UTC midnight rollover, >2000 stale rows)
 *    - GET /api/appointments/next-free-slots (leading-space/spaced + non-T reservation skipping)
 * 5. Vault fail-closed 501 vs configured Vault path for SBP QR and Sberbank pay.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
	calculatePartialRefund,
	generateThermalRefundReceiptText,
	generateUuidV7,
	type PartialRefundCalculationInput,
	type TreatmentPlanPayload,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { runWithAiPrivacyContext } from "../../ai/privacy/index.js";
import { resolveActiveGroqWhisperModel } from "../../ai/router/manifestCascadeHelper.js";
import { personalizeTreatmentPlan } from "../../ai/treatmentPlanPersonalize.js";
import { runCascade } from "../../ai/vision/visionCascadeClient.js";
import { buildVisitDraftFromTranscript } from "../../ai/visitDraft.js";
import { SCHEDULE_RESERVATIONS_QUERY_LIMIT } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { endPool } from "../../db/client.js";
import {
	chairs,
	clinics,
	organizations,
	patientInvoices,
	patients,
	scheduleTimeReservations,
	users,
} from "../../db/schema.js";
import { callGroqPricelist, groqPricelistModelName } from "../../pricelist/analyzer/aiParser.js";
import { calendarFromClock } from "../../pricelist/analyzer/types.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { registerSbpRoutes } from "../../routes/sbp/sbpRouteHandlers.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { transcribeWithProvider } from "../../speech/gateway/transcriptionEngine.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { GeminiLiveSession } from "../../speech/geminiLiveStt.js";
import {
	clearModelHealthMemoryForTests,
	clearSpeechKeyHealthMemoryForTests,
	getAvailableProviderKeys,
	recordProviderKeyFailure,
	SpeechProviderRequestError,
} from "../../speech/keyPool.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch616_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SCHED = fixtureUuid(NS, 3);
const OWNER_A = fixtureUuid(NS, 11);
const OWNER_B = fixtureUuid(NS, 12);
const PAT_A = fixtureUuid(NS, 21);
const PAT_B = fixtureUuid(NS, 22);
const INV_A = fixtureUuid(NS, 31);
const CLINIC_VLAD = fixtureUuid(NS, 41);
const CHAIR_VLAD = fixtureUuid(NS, 42);
const DOC_VLAD = fixtureUuid(NS, 43);

class FakeWs extends EventEmitter {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;
	readyState = FakeWs.CONNECTING;
	readonly url: string;
	readonly sent: string[] = [];

	constructor(url: string) {
		super();
		this.url = url;
		process.nextTick(() => {
			if (this.readyState === FakeWs.CONNECTING) {
				this.readyState = FakeWs.OPEN;
				this.emit("open");
			}
		});
	}

	send(data: string): void {
		this.sent.push(data);
	}

	close(): void {
		this.readyState = FakeWs.CLOSED;
		this.emit("close", 1000, Buffer.from("ok"));
	}

	emitServer(payload: Record<string, unknown>): void {
		this.emit("message", Buffer.from(JSON.stringify(payload), "utf8"));
	}
}

function getHeader(headers: HeadersInit | undefined, name: string): string {
	if (!headers) return "";
	const lower = name.toLowerCase();
	if (headers instanceof Headers) return headers.get(name) ?? "";
	if (Array.isArray(headers)) {
		const hit = headers.find(([k]) => k.toLowerCase() === lower);
		return hit?.[1] ?? "";
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === lower && typeof v === "string") return v;
	}
	return "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

describe("Batch616 — Scoped selectProviderKey, sberPos null, RU receipt gate, reservations, Vault 501", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let tokenA = "";
	let tokenB = "";
	let tokenVlad = "";
	const origEnv = { ...process.env };
	const origFetch = globalThis.fetch;

	const KEY_G1 = "AIzaSyntheticB616GoogleKeyOne000000000001";
	const KEY_G2 = "AIzaSyntheticB616GoogleKeyTwo000000000002";
	const KEY_Q1 = "gsk_synthetic_b616_groq_key_one_000000001";
	const KEY_Q2 = "gsk_synthetic_b616_groq_key_two_000000002";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SCHED]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "B616 Clinic A",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец B616 А",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент B616 А",
			});
			await tx.insert(patientInvoices).values({
				id: INV_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				status: "issued",
				totalPriceKopecks: 200_000n,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "B616 Clinic B",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец B616 Б",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент B616 Б",
			});
		});

		const allWeek = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
			weekday,
			enabled: true,
			start: "06:00",
			end: "18:00",
		}));
		const fullSchedule = {
			workdayStart: "06:00",
			workdayEnd: "18:00",
			workingDays: [0, 1, 2, 3, 4, 5, 6],
			appointmentBufferMinutes: 0,
			days: Object.fromEntries(
				[0, 1, 2, 3, 4, 5, 6].map((d) => [
					String(d),
					{ enabled: true, start: "06:00", end: "18:00" },
				]),
			),
		};

		await withFixtureTenant(ORG_SCHED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SCHED,
				name: "B616 Vladivostok",
				clinicMode: "small_clinic",
				clinicSchedule: fullSchedule,
			});
			await tx.insert(clinics).values({
				id: CLINIC_VLAD,
				organizationId: ORG_SCHED,
				name: "Филиал Владивосток B616",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(chairs).values({
				id: CHAIR_VLAD,
				organizationId: ORG_SCHED,
				clinicId: CLINIC_VLAD,
				name: "Кресло V1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: DOC_VLAD,
				organizationId: ORG_SCHED,
				fullName: "Врач Владивосток B616",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
				workingHours: allWeek,
			});
		});

		// >2000 stale 2024 rows to ensure date-window SQL filters cleanly without truncation
		const staleRows = Array.from({ length: SCHEDULE_RESERVATIONS_QUERY_LIMIT + 25 }, (_, i) => ({
			organizationId: ORG_SCHED,
			chairName: "Кресло V1",
			reservationType: "maintenance",
			startTime: "2024-02-01T01:00:00.000Z",
			endTime: "2024-02-01T02:00:00.000Z",
			bookingLocked: true,
			note: `stale-b616-${i}`,
		}));
		await withFixtureTenant(ORG_SCHED, async (tx) => {
			for (let offset = 0; offset < staleRows.length; offset += 250) {
				await tx.insert(scheduleTimeReservations).values(staleRows.slice(offset, offset + 250));
			}
			// Target date rows for GET /api/schedule/time-reservations?date=2027-07-10 in Asia/Vladivostok (+10)
			const dayAhead = new Intl.DateTimeFormat("en-CA", {
				timeZone: "Asia/Vladivostok",
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
			}).format(new Date(Date.now() + 5 * 86_400_000));

			await tx.insert(scheduleTimeReservations).values([
				// 1) Spaced timestamp (ASCII ' ' < 'T' broke naive string gte/lte!)
				{
					organizationId: ORG_SCHED,
					chairName: "Кресло V1",
					reservationType: "maintenance",
					startTime: "2027-07-10 10:00",
					endTime: "2027-07-10 11:00",
					bookingLocked: true,
					note: "b616-spaced",
				},
				// 2) Leading-space timestamp
				{
					organizationId: ORG_SCHED,
					chairName: "Кресло V1",
					reservationType: "lunch",
					startTime: " 2027-07-10T11:30:00+10:00",
					endTime: " 2027-07-10T12:30:00+10:00",
					bookingLocked: true,
					note: "b616-leading-space",
				},
				// 3) Previous UTC calendar day (2027-07-09T20:00Z = 2027-07-10 06:00 Vladivostok)
				{
					organizationId: ORG_SCHED,
					chairName: "*",
					reservationType: "sanitation",
					startTime: "2027-07-09T20:00:00.000Z",
					endTime: "2027-07-09T21:00:00.000Z",
					bookingLocked: true,
					note: "b616-prev-utc-day",
				},
				// 4) Blocking early morning window on +5 days in Vladivostok with non-ISO space + leading space
				{
					organizationId: ORG_SCHED,
					chairName: "Кресло V1",
					reservationType: "maintenance",
					startTime: ` ${dayAhead} 06:00`,
					endTime: ` ${dayAhead} 08:00`,
					bookingLocked: true,
					note: "b616-next-slot-block",
				},
			]);
		});

		const secret = authTokenSecret();
		tokenA = signToken({ organizationId: ORG_A, userId: OWNER_A, role: "owner" }, secret, 3600);
		tokenB = signToken({ organizationId: ORG_B, userId: OWNER_B, role: "owner" }, secret, 3600);
		tokenVlad = signToken({ organizationId: ORG_SCHED, userId: DOC_VLAD, role: "doctor" }, secret, 3600);

		app = await createIdempotentTenantTestApp();
		await registerSberPosWebhookRoutes(app);
		await registerSbpRoutes(app);
		await registerSberbankRoutes(app);
		await registerScheduleRoutes(app);
		await app.ready();
	});

	beforeEach(() => {
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = "off";
		process.env.DENTAL_MODEL_HEALTH_FILE = "off";
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		delete process.env.DENTE_AI_GATEWAY_URL;
		delete process.env.DENTE_AI_GATEWAY_TOKEN;
		delete process.env.GEMINI_LIVE_WS_ENDPOINT;
		delete process.env.GOOGLE_API_KEY;
		delete process.env.GROQ_API_KEY;
		process.env.GEMINI_API_KEYS = `${KEY_G1},${KEY_G2}`;
		process.env.GOOGLE_API_KEYS = `${KEY_G1},${KEY_G2}`;
		process.env.GROQ_API_KEYS = `${KEY_Q1},${KEY_Q2}`;
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		for (const key of Object.keys(process.env)) {
			if (!(key in origEnv)) delete process.env[key];
		}
		for (const [k, v] of Object.entries(origEnv)) {
			if (v !== undefined) process.env[k] = v;
		}
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();
	});

	after(async () => {
		await app?.close();
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SCHED]);
		} catch (cleanupErr) {
			const msg = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
			if (!msg.includes("23503") && !msg.includes("foreign key")) {
				throw cleanupErr;
			}
		}
		await endPool();
	});

	it("1a. GeminiLiveSession isolates 429 cooldowns per (orgScope, model)", async () => {
		const cands = getAvailableProviderKeys("google_speech").available;
		assert.ok(cands[0] && cands[1]);
		recordProviderKeyFailure(
			"google_speech",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: "gemini-b616-live", orgScope: ORG_A },
		);

		const makeSession = (orgId: string, model: string) =>
			new GeminiLiveSession({
				providerId: "google_speech",
				organizationId: orgId,
				model,
				wsFactory: (url) => new FakeWs(url),
			});

		// ORG_A + same model must skip key 1
		const sA = makeSession(ORG_A, "gemini-b616-live");
		await sA.connect();
		assert.equal(sA.getCurrentKeyFingerprint(), cands[1].fingerprint);
		sA.close();

		// ORG_B + same model must still see key 1
		const sB = makeSession(ORG_B, "gemini-b616-live");
		await sB.connect();
		assert.equal(sB.getCurrentKeyFingerprint(), cands[0].fingerprint);
		sB.close();

		// ORG_A + different model must still see key 1 (reset RR cursor so assertion proves key 1 is uncooled, not just next RR slot)
		clearSpeechKeyHealthMemoryForTests();
		recordProviderKeyFailure(
			"google_speech",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: "gemini-b616-live", orgScope: ORG_A },
		);
		const sOtherModel = makeSession(ORG_A, "gemini-b616-live-other");
		await sOtherModel.connect();
		assert.equal(sOtherModel.getCurrentKeyFingerprint(), cands[0].fingerprint);
		sOtherModel.close();
	});

	it("1b. transcribeWithProvider (groq_whisper) isolates 429 cooldowns per (orgScope, model)", async () => {
		const groqModel = resolveActiveGroqWhisperModel({
			preferEnvVars: ["GROQ_STT_MODEL", "GROQ_WHISPER_MODEL"],
		});
		const cands = getAvailableProviderKeys("groq_whisper").available;
		assert.ok(cands[0] && cands[1]);
		recordProviderKeyFailure(
			"groq_whisper",
			cands[0],
			new SpeechProviderRequestError("429 rate limit", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: groqModel, orgScope: ORG_A },
		);

		const seenAuth: string[] = [];
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			seenAuth.push(getHeader(init?.headers, "authorization"));
			return new Response(JSON.stringify({ text: "Зуб 36 здоров" }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		await transcribeWithProvider({
			providerId: "groq_whisper",
			audio: Buffer.alloc(64, 1),
			mimeType: "audio/webm",
			language: "ru",
			isByok: true,
			organizationId: ORG_A,
			warnings: [],
		});
		await transcribeWithProvider({
			providerId: "groq_whisper",
			audio: Buffer.alloc(64, 1),
			mimeType: "audio/webm",
			language: "ru",
			isByok: true,
			organizationId: ORG_B,
			warnings: [],
		});

		assert.equal(seenAuth[0], `Bearer ${cands[1].value}`);
		assert.equal(seenAuth[1], `Bearer ${cands[0].value}`);
	});

	it("1c. transcribeGeminiBatch isolates 429 cooldowns per (orgScope, model)", async () => {
		const batchModel = "gemini-b616-batch";
		process.env.GOOGLE_SPEECH_BATCH_MODEL = batchModel;
		const cands = getAvailableProviderKeys("google_speech").available;
		assert.ok(cands[0] && cands[1]);
		recordProviderKeyFailure(
			"google_speech",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: batchModel, orgScope: ORG_A },
		);

		const seenKeys: string[] = [];
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			seenKeys.push(getHeader(init?.headers, "x-goog-api-key"));
			return new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [
									{
										text: JSON.stringify({
											text: "Осмотр завершён",
											language: "ru",
											segments: [],
											words: [],
											speakers: [],
										}),
									},
								],
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		await transcribeGeminiBatch({
			audio: Buffer.alloc(64, 2),
			mimeType: "audio/wav",
			language: "ru",
			organizationId: ORG_A,
			skipOutboundGuard: true,
		});
		await transcribeGeminiBatch({
			audio: Buffer.alloc(64, 2),
			mimeType: "audio/wav",
			language: "ru",
			organizationId: ORG_B,
			skipOutboundGuard: true,
		});

		assert.equal(seenKeys[0], cands[1].value);
		assert.equal(seenKeys[1], cands[0].value);
	});

	it("1d. visionCascadeClient.runCascade isolates 429 cooldowns per (orgScope, model)", async () => {
		const visionModel = "llama-b616-vision";
		const cands = getAvailableProviderKeys("groq_whisper").available;
		assert.ok(cands[0] && cands[1]);
		recordProviderKeyFailure(
			"groq_whisper",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: visionModel, orgScope: ORG_A },
		);

		const seenAuth: string[] = [];
		const longReply = "Структурированное описание клинического снимка зуба 36 без признаков перфорации корня и с чётким контуром.";
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			seenAuth.push(getHeader(init?.headers, "authorization"));
			return new Response(
				JSON.stringify({ choices: [{ message: { content: longReply } }] }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		const makeSlot = (orgId: string) => ({
			provider: "groq" as const,
			model: visionModel,
			organizationId: orgId,
			isByok: true,
			prepareGuardFn: async () => ({
				organizationId: orgId,
				userId: null,
				provider: "groq" as const,
				isByok: true,
				policy: { privacyMode: "anonymized_cloud" as const },
				session: {
					sanitizeText: (t: string) => t,
					restoreText: (t: string) => t,
					restoreUnknownValue: <T>(v: T) => v,
				},
			}),
			recordUsageFn: async () => {},
		});

		const resA = await runCascade([makeSlot(ORG_A)], "Опиши снимок", "data:image/png;base64,iVBORw0KGgo=", undefined, 20);
		const resB = await runCascade([makeSlot(ORG_B)], "Опиши снимок", "data:image/png;base64,iVBORw0KGgo=", undefined, 20);
		assert.ok(resA && resB);
		assert.equal(seenAuth[0], `Bearer ${cands[1].value}`);
		assert.equal(seenAuth[1], `Bearer ${cands[0].value}`);
	});

	it("1e. visitDraft, treatmentPlanPersonalize & pricelist aiParser isolate 429 cooldowns per (orgScope, model)", async () => {
		const groqModel = "llama-b616-shared";
		process.env.DENTAL_AI_NEURAL_DRAFT = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "groq";
		process.env.DENTAL_SPEECH_POLISH_GROQ_MODEL = groqModel;
		process.env.GROQ_PRICELIST_MODEL = groqModel;
		delete process.env.DENTAL_SPEECH_POLISH_API_KEY;

		const cands = getAvailableProviderKeys("groq_whisper").available;
		assert.ok(cands[0] && cands[1]);
		recordProviderKeyFailure(
			"groq_whisper",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: groqModel, orgScope: ORG_A },
		);

		const seenAuth: string[] = [];
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			seenAuth.push(getHeader(init?.headers, "authorization"));
			const bodyText = typeof init?.body === "string" ? init.body : "";
			let content = "{}";
			if (bodyText.includes("patientFriendlyExplanation")) {
				content = JSON.stringify({
					patientFriendlyExplanation: "Объяснение для пациента",
					patientHygieneAdvice: "Гигиена",
				});
			} else if (bodyText.includes("toothStates")) {
				content = JSON.stringify({
					complaint: "Боль зуба 36",
					diagnosis: "K02.1 Кариес дентина 36",
				});
			} else {
				content = JSON.stringify({
					items: [
						{
							sourceLine: 1,
							sourceText: "Осмотр полости рта 1500 руб",
							title: "Осмотр полости рта",
							priceRub: 1500,
						},
					],
					warnings: [],
				});
			}
			return new Response(
				JSON.stringify({ choices: [{ message: { content } }] }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		const withCtx = <T>(orgId: string, fn: () => Promise<T>) =>
			runWithAiPrivacyContext(
				{ organizationId: orgId, privacyMode: "anonymized_cloud" },
				fn,
			);

		// visitDraft (reset RR + cool key 1 strictly for (ORG_A, groqModel))
		clearSpeechKeyHealthMemoryForTests();
		recordProviderKeyFailure(
			"groq_whisper",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: groqModel, orgScope: ORG_A },
		);
		await withCtx(ORG_A, () => buildVisitDraftFromTranscript("Жалобы на боль зуба 36", "therapist"));
		await withCtx(ORG_B, () => buildVisitDraftFromTranscript("Жалобы на боль зуба 36", "therapist"));
		assert.equal(seenAuth[0], `Bearer ${cands[1].value}`, "visitDraft ORG_A must skip cooled key 1");
		assert.equal(seenAuth[1], `Bearer ${cands[0].value}`, "visitDraft ORG_B must still use key 1");

		// treatmentPlanPersonalize (reset RR so mutation dropping scope immediately picks cooled key 1)
		const planPayload: TreatmentPlanPayload = {
			clinicalToothRows: [],
			clinicalReason: "Кариес",
			diagnosisSummary: "K02.1",
			teethOrArea: "36",
			treatmentGoals: [],
			plannedStages: [],
			estimatedTotalRub: 5000,
			alternatives: [],
			risksAndLimitations: [],
			plannedAt: "2026-12-26T00:00:00.000Z",
			patientQuestionsAnswered: true,
			planRequiresSeparateConsent: true,
			planRequiresNewApprovalOnChange: true,
			prognosisAndLimits: "",
		};
		clearSpeechKeyHealthMemoryForTests();
		recordProviderKeyFailure(
			"groq_whisper",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: groqModel, orgScope: ORG_A },
		);
		seenAuth.length = 0;
		await withCtx(ORG_A, () => personalizeTreatmentPlan(planPayload));
		await withCtx(ORG_B, () => personalizeTreatmentPlan(planPayload));
		assert.equal(seenAuth[0], `Bearer ${cands[1].value}`, "personalizeTreatmentPlan ORG_A must skip cooled key 1");
		assert.equal(seenAuth[1], `Bearer ${cands[0].value}`, "personalizeTreatmentPlan ORG_B must still use key 1");

		// pricelist aiParser (reset RR so mutation dropping scope immediately picks cooled key 1)
		assert.equal(groqPricelistModelName(), groqModel);
		clearSpeechKeyHealthMemoryForTests();
		recordProviderKeyFailure(
			"groq_whisper",
			cands[0],
			new SpeechProviderRequestError("429 quota", { statusCode: 429, rateLimited: true, retryable: true }),
			{ model: groqModel, orgScope: ORG_A },
		);
		seenAuth.length = 0;
		await withCtx(ORG_A, () =>
			callGroqPricelist(
				{
					sourceKind: "text",
					preferredSpecialty: "therapist",
					rawText: "Осмотр полости рта 1500 руб",
					useServerAi: true,
				},
				[],
				calendarFromClock(),
			),
		);
		await withCtx(ORG_B, () =>
			callGroqPricelist(
				{
					sourceKind: "text",
					preferredSpecialty: "therapist",
					rawText: "Осмотр полости рта 1500 руб",
					useServerAi: true,
				},
				[],
				calendarFromClock(),
			),
		);
		assert.equal(seenAuth[0], `Bearer ${cands[1].value}`, "callGroqPricelist ORG_A must skip cooled key 1");
		assert.equal(seenAuth[1], `Bearer ${cands[0].value}`, "callGroqPricelist ORG_B must still use key 1");
	});

	it("2. sberPos transaction returns honest null for missing/blank cardIssuer, aid, tvr and echoes real values", async () => {
		const missingRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				[STAFF_TOKEN_HEADER]: tokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				operation: "sale",
				amountKopecks: 15000,
				patientId: PAT_A,
				originalRrn: "112233445566",
				originalAuthCode: "AB12CD",
				cardIssuer: "   ",
				aid: " ",
			},
		});
		assert.equal(missingRes.statusCode, 200, missingRes.body);
		const missingBody = missingRes.json();
		assert.equal(missingBody.cardIssuer, null);
		assert.equal(missingBody.aid, null);
		assert.equal(missingBody.tvr, null);
		assert.equal(String(missingBody.customerSlip).includes("null"), false);
		assert.equal(String(missingBody.customerSlip).includes("—"), true);

		const presentRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				[STAFF_TOKEN_HEADER]: tokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				operation: "sale",
				amountKopecks: 15000,
				patientId: PAT_A,
				originalRrn: "223344556677",
				originalAuthCode: "EF34GH",
				cardIssuer: "МИР",
				aid: "A0000006581010",
				tvr: "0000008000",
			},
		});
		assert.equal(presentRes.statusCode, 200, presentRes.body);
		const presentBody = presentRes.json();
		assert.equal(presentBody.cardIssuer, "МИР");
		assert.equal(presentBody.aid, "A0000006581010");
		assert.equal(presentBody.tvr, "0000008000");
	});

	it("3. generateThermalRefundReceiptText gates RF markers strictly to countryCode === 'RU'", () => {
		const baseInput: PartialRefundCalculationInput = {
			invoiceId: "inv-616",
			invoiceNumber: "INV-616",
			patientId: "pat-616",
			patientName: "Тест Пациент",
			cashierFullName: "Кассир",
			paymentMethod: "card",
			reasonCategory: "patient_refusal",
			items: [
				{
					id: "it-1",
					name: "Консультация",
					unitPriceKop: 12345,
					quantity: 1,
					grossAmountKop: 12345,
					netAmountKop: 12345,
					commissionPct: 20,
				},
			],
			refundRequests: [{ itemId: "it-1", quantityToRefund: 1 }],
		};

		// RU keeps statutory markers
		const ruText = generateThermalRefundReceiptText(calculatePartialRefund(baseInput), {
			name: "Клиника РФ",
			inn: "7701234567",
			kpp: "770101001",
			countryCode: "RU",
			locale: "ru-RU",
		});
		assert.ok(ruText.includes("ИНН 7701234567 КПП 770101001"));
		assert.ok(ruText.includes("КАССОВЫЙ ЧЕК / ВОЗВРАТ ПРИХОДА"));
		assert.ok(ruText.includes("1 шт x 123.45 = 123.45 ₽"));
		assert.ok(ruText.includes("КАССОВЫЙ ЧЕК • ВОЗВРАТ ПРИХОДА (ПРИЗНАК РАСЧЕТА = 2)"));
		assert.equal(ruText.includes("ФФД 1.2"), false, "Thermal UI preview must not leak raw 'ФФД 1.2' code");
		assert.ok(ruText.includes("ст. 149 НК РФ"));

		// DE (inferred from locale de-DE + EUR currency) strips all RF markers
		const eurResult = calculatePartialRefund({ ...baseInput, currencyCode: "EUR", locale: "de-DE" });
		const deText = generateThermalRefundReceiptText(eurResult, {
			name: "Zahnklinik Berlin",
			inn: "DE123456789",
			locale: "de-DE",
		});
		for (const forbidden of ["₽", "шт", "ИНН", "КПП", "ФФД 1.2", "ст. 149", "ВОЗВРАТ ПРИХОДА"]) {
			assert.equal(deText.includes(forbidden), false, `DE receipt leaked RF marker '${forbidden}':\n${deText}`);
		}
		assert.ok(deText.replace(/\u00a0/g, " ").includes("123,45 €"), deText);
		assert.ok(deText.includes("Tax ID DE123456789"), deText);
		assert.ok(deText.includes("Дата: "), deText);
		assert.ok(deText.includes("ОПЕРАЦИЯ: ВОЗВРАТ"), deText);

		// KZ with Russian UI locale: explicit countryCode overrides locale
		const kzResult = calculatePartialRefund({ ...baseInput, currencyCode: "KZT", locale: "ru-RU" });
		const kzText = generateThermalRefundReceiptText(kzResult, {
			name: "Клиника Алматы",
			inn: "990123456789",
			countryCode: "KZ",
			locale: "ru-RU",
		});
		for (const forbidden of ["₽", "шт", "ИНН", "КПП", "ФФД 1.2", "ст. 149", "ВОЗВРАТ ПРИХОДА"]) {
			assert.equal(kzText.includes(forbidden), false, `KZ receipt leaked RF marker '${forbidden}':\n${kzText}`);
		}
		assert.ok(kzText.includes("₸") || kzText.includes("KZT"), kzText);
		assert.ok(kzText.includes("Tax ID 990123456789"), kzText);

		// KWD 3 decimal digits
		const kwResult = calculatePartialRefund({ ...baseInput, currencyCode: "KWD" });
		const kwText = generateThermalRefundReceiptText(kwResult, {
			name: "Kuwait Dental",
			inn: "KW-9988",
			countryCode: "KW",
		});
		assert.ok(kwText.includes("12.345"), kwText);
		assert.equal(kwText.includes("₽"), false);
		assert.equal(kwText.includes("ФФД 1.2"), false);
	});

	it("4. scheduleTimeReservationsRoutes & appointmentsNextFreeSlotsRoutes handle spaced, leading-space, UTC rollover, and >2000 stale rows", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: "/api/schedule/time-reservations?date=2027-07-10",
			headers: { [STAFF_TOKEN_HEADER]: tokenVlad },
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const listJson = listRes.json();
		assert.equal(listJson.success, true);
		const notes = (listJson.data as Array<{ note?: string }>).map((r) => r.note);
		assert.ok(notes.includes("b616-spaced"), `Missing spaced row; got ${JSON.stringify(notes)}`);
		assert.ok(notes.includes("b616-leading-space"), `Missing leading-space row; got ${JSON.stringify(notes)}`);
		assert.ok(notes.includes("b616-prev-utc-day"), `Missing prev-UTC-day row; got ${JSON.stringify(notes)}`);

		const slotsRes = await app.inject({
			method: "GET",
			url: `/api/appointments/next-free-slots?doctorId=${DOC_VLAD}&offsetsDays=5&durationMinutes=30`,
			headers: { [STAFF_TOKEN_HEADER]: tokenVlad },
		});
		assert.equal(slotsRes.statusCode, 200, slotsRes.body);
		const slots = slotsRes.json().slots as Array<{ localTime: string; offsetDays: number }>;
		const slot5 = slots.find((s) => s.offsetDays === 5);
		assert.ok(slot5, "Expected slot for offsetDays=5");
		assert.equal(
			slot5.localTime,
			"08:00",
			`Expected 06:00-08:00 spaced+leading-space block to push first free slot to 08:00, got ${slot5.localTime}`,
		);
	});

	it("5. SBP generate-qr and Sberbank pay fail closed (501) without Vault creds even when env vars are present", async () => {
		process.env.APP_URL = "https://clinic.example.test";
		process.env.SBERBANK_TERMINAL_TOKEN = "env-should-be-ignored-b616";
		delete process.env.SBP_MERCHANT_ID;
		delete process.env.SBP_API_ENDPOINT;

		// ORG_A has no SBP Vault secret -> 501 SbpNotConfiguredError
		const sbpNoVault = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: {
				[STAFF_TOKEN_HEADER]: tokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				operationId: `B616-SBP-NO-${crypto.randomUUID().slice(0, 6)}`,
				patientId: PAT_A,
				invoiceId: INV_A,
				amountKopecks: 100_000,
			},
		});
		assert.equal(sbpNoVault.statusCode, 501, sbpNoVault.body);
		assert.equal(sbpNoVault.json().error, "SbpNotConfiguredError");

		// ORG_B has no Sberbank Vault token -> 501 PaymentGatewayNotConfigured even with env var set
		const sberNoVault = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				[STAFF_TOKEN_HEADER]: tokenB,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PAT_B,
				amountKopecks: 100_000,
			},
		});
		assert.equal(sberNoVault.statusCode, 501, sberNoVault.body);
		assert.equal(sberNoVault.json().error, "PaymentGatewayNotConfigured");

		// Configure SBP merchant_id via Vault for ORG_A -> 201
		await withFixtureTenant(ORG_A, async (tx) => {
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.sbp.merchant_id",
				providerGroup: "acquiring",
				plaintextValue: "MS6160000123",
				changeSource: "api",
				tx,
			});
		});
		const sbpOk = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: {
				[STAFF_TOKEN_HEADER]: tokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				operationId: `B616-SBP-OK-${crypto.randomUUID().slice(0, 6)}`,
				patientId: PAT_A,
				invoiceId: INV_A,
				amountKopecks: 100_000,
			},
		});
		assert.equal(sbpOk.statusCode, 201, sbpOk.body);
		assert.equal(isRecord(sbpOk.json()) && sbpOk.json().success, true);

		// Confirm ORG_A organizations.sbpWebhookSecret remained null (Vault drove success)
		await withFixtureTenant(ORG_A, async (tx) => {
			const [row] = await tx
				.select({ sbpWebhookSecret: organizations.sbpWebhookSecret })
				.from(organizations)
				.where(eq(organizations.id, ORG_A))
				.limit(1);
			assert.equal(row?.sbpWebhookSecret, null);
		});
	});
});
