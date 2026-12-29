/**
 * @file apps/api/src/speech/__tests__/hotReloadManifestModels6G.test.ts
 * @description 6G dynamic hot-reload regression suite proving that updating
 * `ModelManifestV2` immediately updates model selection (zero server restart) across:
 *   - `polishSpeechTranscript` & `getSpeechPolishPolicy` (`speech/polish.ts`)
 *   - `transcribeGeminiBatch` (`speech/geminiBatchTranscribe.ts`)
 *   - `synthesizeWithGeminiTts` (`speech/tts/geminiTtsAdapter.ts`)
 *   - `getGeminiLiveTranslateModel` (`speech/geminiLiveTranslate.ts`)
 *   - `getActiveGeminiBidiModelCascade` / `buildBidiSetupFrame` / `GeminiBidiBridge` (`speech/geminiBidi/*`)
 *   - `buildGeminiLiveSetupFrame` / `GeminiLiveSession` (`speech/geminiLiveStt.ts`)
 *   - `GroqWhisperProvider` / `transcribeWithGroqWhisper` (`services/speech/groqWhisperProvider.ts`)
 *   - `transcribeGeminiMultimodal` (`speech/gateway/transcriptionEngine.ts`)
 *   - `groqPricelistModelName` / `callGroqPricelist` (`pricelist/analyzer/aiParser.ts`)
 *   - `requestLlmJson` (`migration/llmClient.ts`)
 *   - `classifyDirectCascadeProvider` (`ai/router/manifestCascadeHelper.ts`)
 *   - `isCloptimaModel` / `isModularModel` (`ai/router/modelAdapters.ts`)
 *
 * SECURITY (Mandate 8af): 100% synthetic test-only credentials.
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, it } from "node:test";
import fastify from "fastify";
import { z } from "zod";
import {
	applyModelManifestV2,
	buildModelAvailabilitySummary,
	modelManifestV2Schema,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
} from "../../ai/modelManifestV2.js";
import {
	classifyDirectCascadeProvider,
	resolveActiveCloudflareWhisperModel,
	resolveActiveDeepgramSttModel,
	resolveActiveGeminiSpeechMultimodalModel,
	resolveActiveGeminiTtsModels,
	resolveActiveGroqWhisperModel,
	resolveActiveLiveTranslateModel,
	resolveActiveOpenAiSttModel,
	resolveActivePreferredModelForProvider,
} from "../../ai/router/manifestCascadeHelper.js";
import { registerSpeechLiveRoutes } from "../../routes/speechLive.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	isCloptimaModel,
	isModularModel,
} from "../../ai/router/modelAdapters.js";
import { runWithAiPrivacyContext } from "../../ai/privacy/index.js";
import {
	clearMigrationLlmCache,
	requestLlmJson,
} from "../../migration/llmClient.js";
import {
	callGroqPricelist,
	groqPricelistModelName,
} from "../../pricelist/analyzer/aiParser.js";
import type { PricelistCalendar } from "../../pricelist/analyzer/types.js";
import {
	GroqWhisperProvider,
	transcribeWithGroqWhisper,
} from "../../services/speech/groqWhisperProvider.js";
import {
	buildBidiSetupFrame,
	GEMINI_BIDI_MODEL_CASCADE,
	GeminiBidiBridge,
	getActiveGeminiBidiModelCascade,
} from "../geminiBidi/index.js";
import { transcribeGeminiBatch } from "../geminiBatchTranscribe.js";
import { buildGeminiLiveSetupFrame } from "../geminiLiveStt.js";
import { getGeminiLiveTranslateModel } from "../geminiLiveTranslate.js";
import { transcribeGeminiMultimodal } from "../gateway/transcriptionEngine.js";
import { clearSpeechKeyHealthMemoryForTests } from "../keyPool.js";
import {
	getSpeechPolishPolicy,
	polishSpeechTranscript,
} from "../polish.js";
import { synthesizeWithGeminiTts } from "../tts/geminiTtsAdapter.js";
import { TtsKeyCooldownPool } from "../tts/ttsKeyCooldownPool.js";

const SYNTH_KEY = "synth-test-only-key-0000111122223333";
const SYNTH_GROQ_KEY = "gsk_synth_test_only_0000111122223333";
const SYNTH_ORG_ID = "11111111-1111-4111-8111-111111111111";

const TEST_ENV_KEYS = [
	"DENTAL_SPEECH_NEURAL_POLISH",
	"DENTAL_SPEECH_POLISH_PROVIDER",
	"DENTAL_SPEECH_POLISH_API_KEY",
	"DENTAL_SPEECH_POLISH_GEMINI_MODEL",
	"DENTAL_SPEECH_POLISH_GROQ_MODEL",
	"DENTAL_SPEECH_POLISH_OPENAI_MODEL",
	"DENTAL_SPEECH_POLISH_MODEL",
	"DENTAL_SPEECH_KEY_HEALTH_FILE",
	"DENTAL_MODEL_HEALTH_FILE",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"DENTE_AI_PRIVACY_MODE",
	"GOOGLE_SPEECH_MODEL",
	"GOOGLE_SPEECH_BATCH_MODEL",
	"GEMINI_BATCH_MODEL",
	"GEMINI_BIDI_MODEL",
	"GEMINI_LIVE_STT_MODEL",
	"GEMINI_TTS_MODEL",
	"GEMINI_TTS_MODELS",
	"GEMINI_LIVE_TRANSLATE_MODEL",
	"GOOGLE_LIVE_TRANSLATE_MODEL",
	"GROQ_WHISPER_MODEL",
	"GROQ_STT_MODEL",
	"GROQ_PRICELIST_MODEL",
	"DENTAL_PRICELIST_GROQ_MODEL",
	"GROQ_API_KEY",
	"GROQ_API_KEYS",
	"GOOGLE_API_KEY",
	"GOOGLE_API_KEYS",
	"GEMINI_API_KEY",
	"OPENAI_STT_MODEL",
] as const;

function makeMinimalPcm16(sampleCount = 480): Buffer {
	const buf = Buffer.alloc(sampleCount * 2);
	for (let i = 0; i < sampleCount; i += 1) {
		buf.writeInt16LE(1200, i * 2);
	}
	return buf;
}

describe("Hot-reload ModelManifestV2 across speech, pricelist, migration, and router (6G)", () => {
	let savedEnv: Record<string, string | undefined>;
	let savedFetch: typeof globalThis.fetch;

	beforeEach(() => {
		savedEnv = {};
		for (const key of TEST_ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = "off";
		process.env.DENTAL_MODEL_HEALTH_FILE = "off";
		clearSpeechKeyHealthMemoryForTests();
		clearMigrationLlmCache();
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
		savedFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = savedFetch;
		clearSpeechKeyHealthMemoryForTests();
		clearMigrationLlmCache();
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
		for (const key of TEST_ENV_KEYS) {
			const val = savedEnv[key];
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
	});

	it("1. polishSpeechTranscript hot-reloads model from manifest, reports real fallback model, and disables honestly when slot has no Gemini model", async () => {
		process.env.DENTAL_SPEECH_NEURAL_POLISH = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "gemini";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = SYNTH_KEY;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.DENTE_AI_PRIVACY_MODE = "anonymized_cloud";

		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 101,
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["gemini-9-polish-primary", "gemini-9-polish-fallback"],
					provider: "gemini",
					maxOutputTokens: 4096,
				},
			},
		});

		assert.equal(getSpeechPolishPolicy().modelName, "gemini-9-polish-primary");

		const requestedModels: string[] = [];
		globalThis.fetch = async (_url, init) => {
			const parsedBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
			const model = parsedBody.model ?? "";
			requestedModels.push(model);
			if (model === "gemini-9-polish-primary") {
				return new Response(JSON.stringify({ error: { message: "overloaded" } }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					id: "chatcmpl-polish-1",
					object: "chat.completion",
					created: 1700000000,
					model,
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: JSON.stringify({
									normalizedTranscript: "Жалобы: боль в зубе 36. Проведено: изоляция коффердамом.",
									warnings: [],
								}),
							},
							finish_reason: "stop",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const result = await runWithAiPrivacyContext(
			{
				organizationId: SYNTH_ORG_ID,
				privacyMode: "anonymized_cloud",
				feature: "speech_polish",
			},
			() =>
				polishSpeechTranscript(
					{
						transcript: "жалобы боль в зубе три шесть проведено изоляция кофе дам",
						specialty: "therapist",
						source: "voice",
					},
					{ organizationId: SYNTH_ORG_ID },
				),
		);

		assert.equal(requestedModels[0], "gemini-9-polish-primary");
		assert.equal(requestedModels[1], "gemini-9-polish-fallback");
		assert.equal(result.polishMode, "deterministic_neural");
		assert.equal(result.modelName, "gemini-9-polish-fallback");

		// Security negative: cross-provider fallback (gemini -> groq) must NEVER reuse explicitApiKey
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 1011,
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["gemini-9-polish-primary", "openai/gpt-oss-999b"],
					provider: "gemini",
					maxOutputTokens: 4096,
				},
				clinical_reasoning: {
					models: ["custom-non-gemini"],
					provider: "custom_vendor",
				},
				clinical_vision: {
					models: ["custom-non-gemini"],
					provider: "custom_vendor",
				},
			},
		});
		const crossProviderCalls: Array<{ url: string; auth: string | null; model: string }> = [];
		globalThis.fetch = async (url, init) => {
			const parsedBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
			const auth = new Headers(init?.headers).get("Authorization");
			const model = parsedBody.model ?? "";
			crossProviderCalls.push({ url: String(url), auth, model });
			if (model === "gemini-9-polish-primary") {
				return new Response(JSON.stringify({ error: { message: "overloaded" } }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					id: "chatcmpl-cross-1",
					object: "chat.completion",
					created: 1700000000,
					model,
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: JSON.stringify({
									normalizedTranscript: "Жалобы: боль в зубе 36. Проведено: изоляция коффердамом.",
									warnings: [],
								}),
							},
							finish_reason: "stop",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		// Without GROQ_API_KEY: Groq fallback must NOT fire and SYNTH_KEY must never reach api.groq.com
		const crossNoGroqKey = await runWithAiPrivacyContext(
			{
				organizationId: SYNTH_ORG_ID,
				privacyMode: "anonymized_cloud",
				feature: "speech_polish",
			},
			() =>
				polishSpeechTranscript(
					{
						transcript: "жалобы боль в зубе три шесть проведено изоляция кофе дам",
						specialty: "therapist",
						source: "voice",
					},
					{ organizationId: SYNTH_ORG_ID },
				),
		);
		assert.equal(crossNoGroqKey.polishMode, "deterministic");
		assert.equal(
			crossProviderCalls.some((c) => c.url.includes("groq.com")),
			false,
			"Cross-provider Groq fallback must not be called with Gemini BYOK key",
		);

		// With GROQ_API_KEY: Groq fallback uses ONLY SYNTH_GROQ_KEY, never SYNTH_KEY
		process.env.GROQ_API_KEY = SYNTH_GROQ_KEY;
		crossProviderCalls.length = 0;
		const crossWithGroqKey = await runWithAiPrivacyContext(
			{
				organizationId: SYNTH_ORG_ID,
				privacyMode: "anonymized_cloud",
				feature: "speech_polish",
			},
			() =>
				polishSpeechTranscript(
					{
						transcript: "жалобы боль в зубе три шесть проведено изоляция кофе дам",
						specialty: "therapist",
						source: "voice",
					},
					{ organizationId: SYNTH_ORG_ID },
				),
		);
		const groqCall = crossProviderCalls.find((c) => c.url.includes("groq.com"));
		assert.ok(groqCall, "Expected Groq fallback call when GROQ_API_KEY is configured");
		assert.equal(groqCall.auth, `Bearer ${SYNTH_GROQ_KEY}`);
		assert.equal(groqCall.auth?.includes(SYNTH_KEY) ?? false, false);
		assert.equal(crossWithGroqKey.polishMode, "deterministic_neural");
		assert.equal(crossWithGroqKey.modelName, "openai/gpt-oss-999b");
		delete process.env.GROQ_API_KEY;

		// Empty eligible Gemini set -> honest neuralEnabled=false without hardcoded fallback leak
		resetModelManifestV2Cache();
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 102,
			modelProviders: { "custom-non-gemini": "custom_vendor" },
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: { models: ["custom-non-gemini"], provider: "custom_vendor" },
				clinical_reasoning: { models: ["custom-non-gemini"], provider: "custom_vendor" },
				clinical_vision: { models: ["custom-non-gemini"], provider: "custom_vendor" },
			},
		});

		const emptyPolicy = getSpeechPolishPolicy();
		assert.equal(emptyPolicy.modelName, null);
		assert.equal(emptyPolicy.neuralEnabled, false);
	});

	it("2. geminiBatchTranscribe hot-reloads stt_cloud_live and detects future versioned dedicated transcribe models", async () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 103,
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				stt_cloud_live: {
					models: [
						"gemini-transcribe-live-9",
						"gemini-9-transcribe",
						"gemini-9-flash-stt",
					],
					provider: "gemini",
					maxOutputTokens: 2048,
				},
			},
		});

		const seen: Array<{ model: string; hasJsonMime: boolean }> = [];
		globalThis.fetch = async (input, init) => {
			const match = /\/models\/([^:?]+):generateContent/.exec(String(input));
			const model = decodeURIComponent(match?.[1] ?? "");
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				generationConfig?: { responseMimeType?: string };
			};
			seen.push({
				model,
				hasJsonMime: Boolean(body.generationConfig?.responseMimeType),
			});
			if (model === "gemini-9-transcribe") {
				return new Response(
					JSON.stringify({ error: { code: 404, message: "Model not found" } }),
					{ status: 404, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [{ text: JSON.stringify({ text: "Зуб 46, пломба.", language: "ru", segments: [] }) }],
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const res = await transcribeGeminiBatch({
			audio: Buffer.from("RIFFtest"),
			apiKey: SYNTH_KEY,
			skipOutboundGuard: true,
		});

		assert.equal(res.model, "gemini-9-flash-stt");
		assert.deepEqual(seen, [
			{ model: "gemini-9-transcribe", hasJsonMime: false },
			{ model: "gemini-9-flash-stt", hasJsonMime: true },
		]);
	});

	it("3. synthesizeWithGeminiTts hot-reloads model cascade from modelProviders without restart", async () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 104,
			modelProviders: {
				"gemini-9-flash-tts": "gemini_tts",
				"gemini-9-lite-tts": "gemini_tts",
			},
		});

		const tried: string[] = [];
		const res = await synthesizeWithGeminiTts({
			spokenText: "Записал кариес на шестнадцатый зуб.",
			isByok: true,
			keys: [{ value: SYNTH_KEY, fingerprint: "tts-hot-1", source: "test" }],
			cooldownPool: new TtsKeyCooldownPool(),
			fetchFn: async (input) => {
				const match = /\/models\/([^:?]+):generateContent/.exec(String(input));
				const model = decodeURIComponent(match?.[1] ?? "");
				tried.push(model);
				if (model === "gemini-9-flash-tts") {
					return new Response("not found", { status: 404 });
				}
				return new Response(
					JSON.stringify({
						candidates: [
							{
								content: {
									parts: [
										{
											inlineData: {
												mimeType: "audio/L16;rate=24000",
												data: makeMinimalPcm16(240).toString("base64"),
											},
										},
									],
								},
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.model, "gemini-9-lite-tts");
		}
		assert.deepEqual(tried, ["gemini-9-flash-tts", "gemini-9-lite-tts"]);
	});

	it("4. BiDi STT, Live STT, Live Translate, Groq Whisper, and Gemini multimodal STT all hot-reload live", async () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 105,
			modelProviders: {
				"gemini-9-live-translate": "gemini_live_translate",
				"whisper-v9-turbo": "groq_whisper",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				clinical_vision: {
					models: ["gemini-9-vision-stt"],
					provider: "gemini",
					maxOutputTokens: 4096,
				},
				stt_cloud_live: {
					models: ["gemini-transcribe-live-99", "gemini-transcribe-99"],
					provider: "gemini",
					maxOutputTokens: 2048,
				},
			},
		});

		assert.equal(getGeminiLiveTranslateModel(), "models/gemini-9-live-translate");
		assert.deepEqual(getActiveGeminiBidiModelCascade(), ["models/gemini-transcribe-live-99"]);
		assert.deepEqual([...GEMINI_BIDI_MODEL_CASCADE], ["models/gemini-transcribe-live-99"]);
		assert.equal(buildBidiSetupFrame({}).setup.model, "models/gemini-transcribe-live-99");
		assert.equal(buildGeminiLiveSetupFrame({}).setup.model, "models/gemini-transcribe-live-99");
		assert.equal(new GeminiBidiBridge({}).activeModel, "models/gemini-transcribe-live-99");

		const groqProvider = new GroqWhisperProvider();
		assert.equal(groqProvider.defaultModel, "whisper-v9-turbo");
		let capturedGroqModel: unknown = null;
		const groqRes = await transcribeWithGroqWhisper({
			audio: Buffer.alloc(64, 0x33),
			explicitApiKey: SYNTH_GROQ_KEY,
			fetchFn: async (_url, init) => {
				if (init?.body instanceof FormData) {
					capturedGroqModel = init.body.get("model");
				}
				return new Response(JSON.stringify({ text: "коффердам" }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});
		assert.equal(capturedGroqModel, "whisper-v9-turbo");
		assert.equal(groqRes.model, "whisper-v9-turbo");

		let capturedGeminiUrl = "";
		globalThis.fetch = async (input) => {
			capturedGeminiUrl = String(input);
			return new Response(
				JSON.stringify({
					candidates: [{ content: { parts: [{ text: "Пульпит зуба 24." }] } }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		const multiRes = await transcribeGeminiMultimodal({
			apiKey: SYNTH_KEY,
			audio: Buffer.from("audio-bytes"),
			mimeType: "audio/webm",
			language: "ru",
			isByok: true,
		});
		assert.match(capturedGeminiUrl, /\/models\/gemini-9-vision-stt:generateContent/);
		assert.equal(multiRes.text, "Пульпит зуба 24.");

		// Empty eligible Gemini set -> explicit throw (never silently falls back to hardcoded literal)
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 106,
			modelProviders: { "other-only": "other_vendor" },
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: { models: ["other-only"], provider: "other_vendor" },
				clinical_reasoning: { models: ["other-only"], provider: "other_vendor" },
				clinical_vision: { models: ["other-only"], provider: "other_vendor" },
				stt_cloud_live: { models: ["other-only"], provider: "other_vendor" },
			},
		});
		assert.throws(
			() => resolveActiveGeminiSpeechMultimodalModel(),
			/отсутствует модель Gemini/,
		);
	});

	it("5. aiParser, llmClient, classifyDirectCascadeProvider, and modelAdapters honor hot-reloaded manifest", async () => {
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GROQ_API_KEY = SYNTH_GROQ_KEY;
		process.env.DENTE_AI_PRIVACY_MODE = "anonymized_cloud";

		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 107,
			modelProviders: {
				"qwen/qwen4-27b": "openrouter",
				"gemini-3.7-flash": "gemini",
				"synth-cloptima-next": "cloptima",
				"synth-modular-next": "modular",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["openai/gpt-oss-999b", "synth-fast-9"],
					provider: "groq",
					maxOutputTokens: 4096,
				},
				clinical_reasoning: {
					models: ["synth-migration-model-9"],
					provider: "agentrouter",
					maxOutputTokens: 8192,
				},
				photo_triage_vision: {
					models: ["gemini-9-photo-vision"],
					provider: "gemini",
					maxOutputTokens: 1024,
				},
			},
		});

		assert.equal(groqPricelistModelName(), "openai/gpt-oss-999b");
		assert.equal(classifyDirectCascadeProvider("qwen/qwen3-vl-7b"), null);
		assert.equal(classifyDirectCascadeProvider("qwen/qwen4-27b"), null);
		assert.equal(classifyDirectCascadeProvider("qwen/qwen4-flash"), "groq");
		assert.equal(isCloptimaModel("gemini-3.7-flash"), false);
		assert.equal(isCloptimaModel("synth-cloptima-next"), true);
		assert.equal(isModularModel("synth-modular-next"), true);

		let capturedParserModel = "";
		globalThis.fetch = async (_url, init) => {
			const parsedBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
			capturedParserModel = parsedBody.model ?? "";
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									items: [
										{
											sourceLine: 1,
											sourceText: "Осмотр полости рта 1500 руб",
											title: "Осмотр полости рта",
											normalizedTitle: "осмотр полости рта",
											category: "consultation",
											specialty: "therapist",
											treatmentKind: "consultation",
											materialKind: "none",
											restorationType: "none",
											crownType: null,
											brand: null,
											toothScope: null,
											unit: "visit",
											priceRub: 1500,
											priceMaxRub: null,
											durationMinutes: 30,
											confidence: 0.9,
											warnings: [],
										},
									],
									warnings: [],
								}),
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const testCalendar: PricelistCalendar = { currentYear: 2026 };
		const parsedPhoto = await runWithAiPrivacyContext(
			{
				organizationId: SYNTH_ORG_ID,
				privacyMode: "anonymized_cloud",
				feature: "pricelist_ai_parser",
			},
			() =>
				callGroqPricelist(
					{
						sourceName: "test-pricelist.png",
						sourceKind: "photo_ocr",
						rawText: "",
						imageBase64: "AAAA",
						imageMimeType: "image/png",
						preferredSpecialty: "therapist",
						useServerAi: true,
					},
					[],
					testCalendar,
				),
		);
		assert.equal(capturedParserModel, "gemini-9-photo-vision");
		assert.equal(parsedPhoto.items.length, 1);

		let capturedMigrationModel = "";
		const llmRes = await requestLlmJson({
			systemPrompt: "Return JSON",
			userPrompt: "Schema fields: id, code",
			schema: z.object({ mapped: z.boolean() }),
			tier: "smart",
			gateway: {
				async generateStructuredJson(schema, _messages, options) {
					capturedMigrationModel = options?.modelId ?? options?.model ?? "";
					return { data: schema.parse({ mapped: true }), rawText: '{"mapped":true}' };
				},
			},
		});
		assert.equal(llmRes.ok, true);
		assert.equal(capturedMigrationModel, "synth-migration-model-9");
		assert.equal(llmRes.model, "synth-migration-model-9");

		// Missing Groq model in manifest -> groqPricelistModelName returns "" and callGroqPricelist fails explicitly
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 108,
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: { models: ["synth-only"], provider: "custom" },
				clinical_reasoning: { models: ["synth-only"], provider: "custom" },
			},
		});
		assert.equal(groqPricelistModelName(), "");
		await assert.rejects(
			() =>
				callGroqPricelist(
					{
						sourceName: "test-pricelist.txt",
						sourceKind: "text",
						rawText: "Консультация 1000 руб",
						imageMimeType: "image/png",
						preferredSpecialty: "therapist",
						useServerAi: true,
					},
					[],
					testCalendar,
				),
			/отсутствует модель Groq/,
		);
	});

	it("6. speechLive /status, tts_cloud, stt_live_translate, thirdPartyStt, and providerDefaults hot-reload live with strict schema validation", async () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevAllowReads = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		process.env.NODE_ENV = "development";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		delete process.env.DEEPGRAM_STT_MODEL;
		delete process.env.CLOUDFLARE_WHISPER_MODEL;

		const app = fastify({ logger: false });
		try {
			await registerSpeechLiveRoutes(app);
			const clinicToken = signToken(
				{ organizationId: "org-hot-speech-live" },
				authTokenSecret(),
			);

			const beforeRes = await app.inject({
				method: "GET",
				url: "/api/v1/speech/live/status",
				headers: { "x-dente-clinic-token": clinicToken },
			});
			assert.equal(beforeRes.statusCode, 200);
			assert.equal(
				(beforeRes.json() as { model: string }).model,
				"models/gemini-transcribe-live-1",
			);

			// Seed thirdPartyStt defaults apply without inline seedFallback overrides
			assert.equal(resolveActiveGroqWhisperModel(), "whisper-large-v3-turbo");
			assert.equal(resolveActiveOpenAiSttModel(), "gpt-4o-mini-transcribe");
			assert.equal(resolveActiveDeepgramSttModel(), "nova-3");
			assert.equal(resolveActiveCloudflareWhisperModel(), "@cf/openai/whisper");

			applyModelManifestV2({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 201,
				thirdPartyStt: {
					groq_whisper: "whisper-v10-turbo",
					openai_transcribe: "gpt-10-transcribe",
					deepgram_streaming: "nova-10",
					cloudflare_whisper: "@cf/openai/whisper-v10",
				},
				providerDefaults: {
					...SEED_MODEL_MANIFEST_V2.providerDefaults,
					anthropic: "claude-10-sonnet",
					openrouter: "qwen/qwen10-flash",
				},
				slots: {
					...SEED_MODEL_MANIFEST_V2.slots,
					stt_cloud_live: {
						models: ["gemini-transcribe-live-2027"],
						provider: "gemini",
						maxOutputTokens: 2048,
					},
					tts_cloud: {
						models: ["gemini-deprecated-tts", "gemini-10-flash-tts"],
						provider: "gemini",
						maxOutputTokens: 4096,
						deprecatedModels: ["gemini-deprecated-tts"],
					},
					stt_live_translate: {
						models: ["gemini-10-live-translate"],
						provider: "gemini",
						maxOutputTokens: 2048,
					},
				},
			});

			// Same Fastify instance serves hot-reloaded BiDi model immediately
			const afterRes = await app.inject({
				method: "GET",
				url: "/api/v1/speech/live/status",
				headers: { "x-dente-clinic-token": clinicToken },
			});
			assert.equal(afterRes.statusCode, 200);
			assert.equal(
				(afterRes.json() as { model: string }).model,
				"models/gemini-transcribe-live-2027",
			);

			assert.deepEqual(resolveActiveGeminiTtsModels(), ["gemini-10-flash-tts"]);
			assert.equal(resolveActiveLiveTranslateModel(), "models/gemini-10-live-translate");
			assert.equal(resolveActiveGroqWhisperModel(), "whisper-v10-turbo");
			assert.equal(resolveActiveOpenAiSttModel(), "gpt-10-transcribe");
			assert.equal(resolveActiveDeepgramSttModel(), "nova-10");
			assert.equal(resolveActiveCloudflareWhisperModel(), "@cf/openai/whisper-v10");
			assert.equal(resolveActivePreferredModelForProvider("anthropic"), "claude-10-sonnet");
			assert.equal(resolveActivePreferredModelForProvider("openrouter"), "qwen/qwen10-flash");

			const summary = buildModelAvailabilitySummary({ privacyMode: "anonymized_cloud" });
			assert.equal(
				summary.activeSlots.find((s) => s.slot === "tts_cloud")?.modelId,
				"gemini-10-flash-tts",
			);
			assert.equal(
				summary.activeSlots.find((s) => s.slot === "stt_live_translate")?.modelId,
				"gemini-10-live-translate",
			);

			// Strict rejection on unknown fields inside new API schema sections
			assert.equal(
				modelManifestV2Schema.safeParse({
					...SEED_MODEL_MANIFEST_V2,
					manifestSeq: 202,
					thirdPartyStt: { groq_whisper: "ok", extra: "bad" },
				}).success,
				false,
			);
			assert.equal(
				modelManifestV2Schema.safeParse({
					...SEED_MODEL_MANIFEST_V2,
					manifestSeq: 202,
					providerDefaults: { anthropic: "ok", extra: "bad" },
				}).success,
				false,
			);

			// Backward compatibility with legacy manifest omitting all 4 new optional fields
			const {
				thirdPartyStt: _t,
				providerDefaults: _p,
				slots: fullSlots,
				...restManifest
			} = SEED_MODEL_MANIFEST_V2;
			const {
				tts_cloud: _tts,
				stt_live_translate: _tr,
				...legacySlots
			} = fullSlots;
			assert.equal(
				modelManifestV2Schema.safeParse({
					...restManifest,
					manifestSeq: 203,
					slots: legacySlots,
				}).success,
				true,
			);
		} finally {
			await app.close();
			if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
			else delete process.env.NODE_ENV;
			if (prevAllowReads !== undefined) process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = prevAllowReads;
			else delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		}
	});
});
