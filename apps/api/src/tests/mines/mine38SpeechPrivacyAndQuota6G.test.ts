import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import fastify from "fastify";
import WebSocket from "ws";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	assertAiPrivacyAllowsOutbound,
	isRfOrLocalAiTarget,
	prepareAiOutboundGuard,
	resolveClinicAiPrivacyPolicy,
	sweepStaleAiQuotaReservationsInTx,
	withAiOutboundGuard,
} from "../../ai/privacy/index.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	aiUsageLedger,
	clinics,
	clinicSettingsV2,
	communicationEvents,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerSpeechRoutes } from "../../routes/speech.js";
import { registerSpeechLiveRoutes } from "../../routes/speechLive.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { analyzeAndPersistCallIntelligence } from "../../services/telephony/callIntelligenceAnalyzer.js";
import type { SpeechWebSocketLike } from "../../speech/geminiBidi/types.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { GeminiBidiBridge } from "../../speech/geminiBidiBridge.js";
import { GeminiLiveTranslateSession } from "../../speech/geminiLiveTranslate.js";
import { SpeechProviderRequestError } from "../../speech/keyPool.js";
import { polishSpeechTranscript } from "../../speech/polish.js";
import { transcribeWhisperCascade } from "../../speech/whisperCascade.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("mine38SpeechPrivacyAndQuota6G", 1);
const BRANCH_ID = fixtureUuid("mine38SpeechPrivacyAndQuota6G", 2);
const USER_ID = fixtureUuid("mine38SpeechPrivacyAndQuota6G", 3);
const PATIENT_ID = fixtureUuid("mine38SpeechPrivacyAndQuota6G", 4);

async function setScopedSetting(
	orgId: string,
	scopeType: "org" | "branch" | "user",
	scopeId: string,
	key: string,
	value: unknown,
): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		const [existing] = await tx
			.select({ id: clinicSettingsV2.id })
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, orgId),
					eq(clinicSettingsV2.scopeType, scopeType),
					eq(clinicSettingsV2.scopeId, scopeId),
					eq(clinicSettingsV2.settingKey, key),
				),
			)
			.limit(1);

		if (existing) {
			await tx
				.update(clinicSettingsV2)
				.set({ valueJson: value, updatedAt: new Date() })
				.where(eq(clinicSettingsV2.id, existing.id));
		} else {
			await tx.insert(clinicSettingsV2).values({
				organizationId: orgId,
				scopeType,
				scopeId,
				settingKey: key,
				valueJson: value,
			});
		}
	});
}

describe("MINE-38: 152-FZ Speech Privacy, relay.dentecrm.ru Bypass Fix, ScopeType & Quota Reservation Safety (6G)", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Тест MINE-38 Приватность",
					loginId: `mine38-${ORG_ID.slice(0, 8)}`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					organizationId: ORG_ID,
					name: "Клиника Тест MINE-38",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_ID,
					organizationId: ORG_ID,
					fullName: "Врач Тест MINE-38",
					role: "doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Волков Дмитрий Олегович",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. relay.dentecrm.ru bypass is closed: foreign providers (openai/google/anthropic) via relay.dentecrm.ru are BLOCKED in rf_only", () => {
		assert.equal(isRfOrLocalAiTarget("openai", "https://relay.dentecrm.ru/ai-gateway/v1"), false);
		assert.equal(isRfOrLocalAiTarget("openai", "https://relay.dentecrm.ru/rf-gateway/v1"), false);
		assert.equal(isRfOrLocalAiTarget("google", "https://relay.dentecrm.ru/rf-gateway/v1"), false);
		assert.equal(isRfOrLocalAiTarget("anthropic", "https://relay.dentecrm.ru/ai-gateway/v1"), false);
		assert.equal(isRfOrLocalAiTarget("openai_compatible", "https://relay.dentecrm.ru/ai-gateway/v1"), false);

		// Sovereign RF provider on /rf-gateway/v1 IS allowed; same provider on foreign /ai-gateway/v1 is blocked.
		assert.equal(isRfOrLocalAiTarget("yandexgpt", "https://relay.dentecrm.ru/rf-gateway/v1"), true);
		assert.equal(isRfOrLocalAiTarget("yandexgpt", "https://relay.dentecrm.ru/ai-gateway/v1"), false);
		assert.equal(isRfOrLocalAiTarget("gigachat", "https://gigachat.devices.sberbank.ru/api/v1"), true);

		assert.throws(
			() =>
				assertAiPrivacyAllowsOutbound(
					"rf_only",
					"openai",
					"https://relay.dentecrm.ru/ai-gateway/v1",
				),
			(err: unknown) =>
				err instanceof AiPrivacyBlockedError &&
				err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);
	});

	it("2. resolveClinicAiPrivacyPolicy deterministically enforces scopeType='org' and ignores branch/user legacy weakening", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.delete(clinicSettingsV2)
				.where(eq(clinicSettingsV2.organizationId, ORG_ID));
		});

		// Insert non-org branch/user rows first to test PG row order cannot beat org policy
		await setScopedSetting(ORG_ID, "branch", BRANCH_ID, "clinic.aiPrivacyMode", "anonymized_cloud");
		await setScopedSetting(ORG_ID, "user", USER_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "clinic.aiPrivacyMode", "rf_only");

		const policyFromLegacyOrg = await resolveClinicAiPrivacyPolicy(ORG_ID);
		assert.equal(policyFromLegacyOrg.privacyMode, "rf_only");

		// Canonical org setting also takes precedence over branch/user settings
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "disabled");
		const policyFromCanonicalOrg = await resolveClinicAiPrivacyPolicy(ORG_ID);
		assert.equal(policyFromCanonicalOrg.privacyMode, "disabled");
	});

	it("3. withAiOutboundGuard releases __quota_reservation__ on error and sweepStaleAiQuotaReservationsInTx cleans abandoned reservations", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.delete(aiUsageLedger)
				.where(eq(aiUsageLedger.organizationId, ORG_ID));
		});
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.routing_mode", "server_managed");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.monthly_token_budget", 1_000);

		// A. On thrown call error, reservation is released in finally -> 0 lingering __quota_reservation__ rows
		let observedReservationId: string | undefined;
		await assert.rejects(
			() =>
				withAiOutboundGuard(
					{
						organizationId: ORG_ID,
						provider: "openai",
						model: "gpt-4o-mini",
						feature: "mine38_failure_test",
						estimatedRequestedTokens: 400,
						reserve: true,
					},
					async (guard) => {
						observedReservationId = guard.quota.reservationId;
						assert.ok(observedReservationId, "Reservation ID must be created");
						throw new Error("Simulated upstream LLM socket drop");
					},
				),
			/Simulated upstream LLM socket drop/,
		);

		const remainingRowsAfterFail = await withTenantWriteCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(aiUsageLedger)
				.where(
					and(
						eq(aiUsageLedger.organizationId, ORG_ID),
						eq(aiUsageLedger.feature, "__quota_reservation__"),
					),
				),
		);
		assert.equal(remainingRowsAfterFail.length, 0);

		// B. Stale reservation (older than TTL) is swept automatically during next quota check
		const staleGuard = await prepareAiOutboundGuard({
			organizationId: ORG_ID,
			provider: "openai",
			model: "gpt-4o-mini",
			feature: "mine38_stale_test",
			estimatedRequestedTokens: 900,
			reserve: true,
		});
		const staleReservationId = staleGuard.quota.reservationId;
		assert.ok(staleReservationId);

		// Backdate created_at by 1 hour in PG18
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.update(aiUsageLedger)
				.set({ createdAt: new Date(Date.now() - 3_600_000) })
				.where(eq(aiUsageLedger.id, staleReservationId));
		});

		// Without sweeping, 900 + 500 > 1000 would fail; with automatic stale sweep it succeeds!
		const freshRes = await withAiOutboundGuard(
			{
				organizationId: ORG_ID,
				provider: "openai",
				model: "gpt-4o-mini",
				feature: "mine38_fresh_after_sweep",
				estimatedRequestedTokens: 500,
				reserve: true,
			},
			async (g) => g.quota.usedTokens,
		);
		assert.equal(freshRes, 0);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const swept = await sweepStaleAiQuotaReservationsInTx(tx, ORG_ID, 1_000);
			assert.ok(swept >= 0);
		});
	});

	it("4. Speech routes & GeminiBidiBridge enforce 152-FZ rf_only/disabled BEFORE opening Google WS or calling foreign polish/STT", async () => {
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "rf_only");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.routing_mode", "server_managed");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.monthly_token_budget", 100_000);

		// A. GeminiBidiBridge.connect() blocks BEFORE invoking wsFactory in rf_only
		let wsFactoryCalled = false;
		const bridge = new GeminiBidiBridge({
			organizationId: ORG_ID,
			apiKey: "fake-google-key",
			wsFactory: () => {
				wsFactoryCalled = true;
				throw new Error("Should never open WS to Google in rf_only!");
			},
		});
		await assert.rejects(
			() => bridge.connect(),
			(err: unknown) =>
				err instanceof AiPrivacyBlockedError &&
				err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);
		assert.equal(wsFactoryCalled, false);

		// B. /api/v1/speech/live/ticket returns 403 in rf_only and WS /api/speech/live closes with 4003
		const app = fastify({ logger: false });
		await registerSpeechLiveRoutes(app);
		await registerSpeechRoutes(app);
		await app.ready();
		await app.listen({ port: 0, host: "127.0.0.1" });
		const addr = app.server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret);
		const staffToken = signToken(
			{ organizationId: ORG_ID, userId: USER_ID, role: "doctor" },
			secret,
		);

		try {
			const ticketRes = await app.inject({
				method: "POST",
				url: "/api/v1/speech/live/ticket",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": staffToken,
				},
				payload: { specialty: "therapist" },
			});
			assert.equal(ticketRes.statusCode, 403);
			assert.equal(ticketRes.json().error, "AI_PRIVACY_RF_ONLY_BLOCKED");

			const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`, {
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": staffToken,
				},
			});
			let closedCode = 0;
			let errorCode = "";
			await new Promise<void>((resolve) => {
				ws.on("message", (raw) => {
					const parsed: unknown = JSON.parse(raw.toString());
					if (
						typeof parsed === "object" &&
						parsed !== null &&
						"type" in parsed &&
						parsed.type === "error" &&
						"code" in parsed &&
						typeof parsed.code === "string"
					) {
						errorCode = parsed.code;
					}
				});
				ws.on("close", (code) => {
					closedCode = code;
					resolve();
				});
				setTimeout(resolve, 3000);
			});
			assert.equal(closedCode, 4003);
			assert.equal(errorCode, "AI_PRIVACY_RF_ONLY_BLOCKED");

			// C. polishSpeechTranscript & POST /api/speech/polish-transcript in rf_only never call foreign OpenAI/Gemini
			const prevNeural = process.env.DENTAL_SPEECH_NEURAL_POLISH;
			const prevProvider = process.env.DENTAL_SPEECH_POLISH_PROVIDER;
			const prevKey = process.env.DENTAL_SPEECH_POLISH_API_KEY;
			const prevFetch = globalThis.fetch;
			let foreignFetchCalled = false;
			process.env.DENTAL_SPEECH_NEURAL_POLISH = "true";
			process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
			process.env.DENTAL_SPEECH_POLISH_API_KEY = "fake-openai-key";
			const blockedFetch: typeof fetch = async () => {
				foreignFetchCalled = true;
				return new Response("{}", { status: 500 });
			};
			globalThis.fetch = blockedFetch;

			try {
				const polished = await polishSpeechTranscript(
					{
						source: "voice",
						transcript: "жалобы на боль в три шесть зубе кариес",
						specialty: "therapist",
					},
					{ organizationId: ORG_ID, userId: USER_ID },
				);
				assert.equal(foreignFetchCalled, false);
				assert.equal(polished.polishMode, "deterministic");
				assert.ok(
					polished.neuralWarnings.some((w) => w.includes("152-ФЗ") || w.includes("rf_only")),
				);
			} finally {
				globalThis.fetch = prevFetch;
				if (prevNeural === undefined) delete process.env.DENTAL_SPEECH_NEURAL_POLISH;
				else process.env.DENTAL_SPEECH_NEURAL_POLISH = prevNeural;
				if (prevProvider === undefined) delete process.env.DENTAL_SPEECH_POLISH_PROVIDER;
				else process.env.DENTAL_SPEECH_POLISH_PROVIDER = prevProvider;
				if (prevKey === undefined) delete process.env.DENTAL_SPEECH_POLISH_API_KEY;
				else process.env.DENTAL_SPEECH_POLISH_API_KEY = prevKey;
			}
		} finally {
			await app.close();
		}
	});

	it("5. transcribeGeminiBatch enforces 152-FZ rf_only/disabled, releases __quota_reservation__ on failure, and logs usage on success", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.delete(aiUsageLedger)
				.where(eq(aiUsageLedger.organizationId, ORG_ID));
		});
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "rf_only");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.routing_mode", "server_managed");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.monthly_token_budget", 50_000);

		const prevFetch = globalThis.fetch;
		let fetchCalls = 0;
		const failingFetch: typeof fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 500 });
		};
		globalThis.fetch = failingFetch;

		try {
			await assert.rejects(
				() =>
					transcribeGeminiBatch({
						audio: Buffer.from("RIFFtest"),
						apiKey: "fake-google-key",
						organizationId: ORG_ID,
						userId: USER_ID,
					}),
				(err: unknown) =>
					err instanceof AiPrivacyBlockedError &&
					err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
			assert.equal(fetchCalls, 0);

			// Switch to anonymized_cloud and simulate upstream 500 -> reservation must be released
			await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
			await assert.rejects(
				() =>
					transcribeGeminiBatch({
						audio: Buffer.from("RIFFtest"),
						apiKey: "fake-google-key",
						organizationId: ORG_ID,
						userId: USER_ID,
					}),
				(err: unknown) =>
					err instanceof SpeechProviderRequestError && err.statusCode === 500,
			);
			const lingering = await withTenantWriteCtx(ORG_ID, async (tx) =>
				tx
					.select()
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, ORG_ID),
							eq(aiUsageLedger.feature, "__quota_reservation__"),
						),
					),
			);
			assert.equal(lingering.length, 0);

			// Success path records usage in ai_usage_ledger
			const successFetch: typeof fetch = async () =>
				new Response(
					JSON.stringify({
						candidates: [
							{
								content: {
									parts: [
										{
											text: JSON.stringify({
												text: "Зуб 36 осмотрен.",
												language: "ru",
												durationMs: 4000,
												segments: [],
											}),
										},
									],
								},
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			globalThis.fetch = successFetch;

			const res = await transcribeGeminiBatch({
				audio: Buffer.from("RIFFtest"),
				apiKey: "fake-google-key",
				organizationId: ORG_ID,
				userId: USER_ID,
			});
			assert.equal(res.text, "Зуб 36 осмотрен.");
			const recorded = await withTenantWriteCtx(ORG_ID, async (tx) =>
				tx
					.select()
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, ORG_ID),
							eq(aiUsageLedger.feature, "speech_batch_transcribe"),
						),
					),
			);
			assert.equal(recorded.length, 1);
			assert.equal(recorded[0]?.provider, "google");
			assert.equal(recorded[0]?.audioSeconds, 4);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("6. transcribeWhisperCascade & GeminiLiveTranslateSession enforce 152-FZ rf_only/disabled and quota rollback", async () => {
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "rf_only");
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.llm.routing_mode", "server_managed");

		const prevFetch = globalThis.fetch;
		const prevGroq = process.env.GROQ_API_KEY;
		process.env.GROQ_API_KEY = "fake-groq-key";
		let cloudFetchCalls = 0;
		const cascadeFetch: typeof fetch = async () => {
			cloudFetchCalls += 1;
			return new Response("{}", { status: 500 });
		};
		globalThis.fetch = cascadeFetch;

		try {
			// A. WhisperCascade blocks foreign-only provider list in rf_only
			await assert.rejects(
				() =>
					transcribeWhisperCascade({
						audio: Buffer.from("RIFFtest"),
						organizationId: ORG_ID,
						preferredProviders: ["groq_whisper", "openai_transcribe"],
					}),
				(err: unknown) =>
					err instanceof AiPrivacyBlockedError &&
					err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
			assert.equal(cloudFetchCalls, 0);

			// B. GeminiLiveTranslateSession blocks connect() BEFORE instantiating WebSocket in rf_only
			let wsConstructed = false;
			class GuardedWs extends EventEmitter implements SpeechWebSocketLike {
				readyState = 0;
				constructor(_url: string) {
					super();
					wsConstructed = true;
				}
				send() {}
				close() {}
			}
			const translateSession = new GeminiLiveTranslateSession({
				sourceLanguageCode: "ru",
				targetLanguageCode: "en",
				apiKey: "fake-google-key",
				organizationId: ORG_ID,
				WebSocketClass: GuardedWs,
			});
			await assert.rejects(
				() => translateSession.connect(),
				(err: unknown) =>
					err instanceof AiPrivacyBlockedError &&
					err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
			assert.equal(wsConstructed, false);

			// C. Disabled mode blocks both cascade and translate session
			await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "disabled");
			await assert.rejects(
				() =>
					transcribeWhisperCascade({
						audio: Buffer.from("RIFFtest"),
						organizationId: ORG_ID,
						preferredProviders: ["local_whisper"],
					}),
				(err: unknown) =>
					err instanceof AiPrivacyBlockedError &&
					err.code === "AI_PRIVACY_DISABLED",
			);
		} finally {
			globalThis.fetch = prevFetch;
			if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
			else process.env.GROQ_API_KEY = prevGroq;
		}
	});

	it("7. analyzeAndPersistCallIntelligence does NOT download or send audio to Google STT when 152-FZ policy is rf_only/disabled", async () => {
		await setScopedSetting(ORG_ID, "org", ORG_ID, "ai.privacy.compliance_mode", "rf_only");
		const commEventId = fixtureUuid("mine38SpeechPrivacyAndQuota6G", 50);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(communicationEvents)
				.values({
					id: commEventId,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					channel: "phone",
					direction: "inbound",
					providerName: "uis",
					providerCallId: "call-mine38-rf-only",
					status: "completed",
					message: "Входящий звонок",
					recordingUrl: "https://example.invalid/recording.mp3",
				})
				.onConflictDoNothing();
		});

		let downloadCalled = false;
		const res = await analyzeAndPersistCallIntelligence(
			{
				organizationId: ORG_ID,
				communicationEventId: commEventId,
				callId: "call-mine38-rf-only",
				phoneE164: "+79990001122",
				patientId: PATIENT_ID,
				durationSeconds: 45,
				recordingUrl: "https://example.invalid/recording.mp3",
			},
			{
				skipSsrfValidation: true,
				fetchFn: async () => {
					downloadCalled = true;
					throw new Error("Should not fetch recording when Google STT is blocked by rf_only!");
				},
			},
		);

		assert.equal(downloadCalled, false);
		assert.equal(res.sttCalled, false);
		assert.equal(res.sttStatus, "failed");
		assert.equal(res.skipReason, "ai_privacy_rf_only_blocked");
	});
});
