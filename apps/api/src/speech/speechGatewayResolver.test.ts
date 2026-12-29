import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ClientOptions } from "ws";
import { AiPrivacyBlockedError } from "../ai/privacy/index.js";
import {
	applyModelManifestV2,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
} from "../ai/modelManifestV2.js";
import { transcribeWithGroqWhisper } from "../services/speech/groqWhisperProvider.js";
import { transcribeWithProvider } from "./gateway/transcriptionEngine.js";
import { transcribeGeminiBatch } from "./geminiBatchTranscribe.js";
import { GeminiBidiBridge } from "./geminiBidiBridge.js";
import { GeminiLiveSession } from "./geminiLiveStt.js";
import { GeminiLiveTranslateSession } from "./geminiLiveTranslate.js";
import { clearSpeechKeyHealthMemoryForTests, SpeechProviderRequestError } from "./keyPool.js";
import {
	buildSealedSpeechAuthHeaders,
	parseGatewayBaseUrl,
	resolveSpeechAudioTranscriptionsEndpoint,
	resolveSpeechGeminiBatchEndpoint,
	resolveSpeechGeminiLiveWsEndpoint,
	resolveSpeechPolishBaseUrl,
	sanitizeUrlForLog,
} from "./speechGatewayResolver.js";
import { transcribeWhisperCascade } from "./whisperCascade.js";

class CapturingMockWs extends EventEmitter {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;

	readyState = CapturingMockWs.CONNECTING;
	readonly url: string;
	readonly options: ClientOptions | undefined;
	readonly sent: string[] = [];

	constructor(url: string | URL, options?: ClientOptions) {
		super();
		this.url = typeof url === "string" ? url : url.toString();
		this.options = options;
		process.nextTick(() => {
			if (this.readyState === CapturingMockWs.CONNECTING) {
				this.readyState = CapturingMockWs.OPEN;
				this.emit("open");
			}
		});
	}

	send(data: string): void {
		this.sent.push(data);
		if (data.includes('"setup"')) {
			process.nextTick(() => {
				this.emit("message", Buffer.from(JSON.stringify({ setupComplete: {} })));
			});
		}
	}

	close(code = 1000, reason = ""): void {
		this.readyState = CapturingMockWs.CLOSED;
		this.emit("close", code, Buffer.from(reason));
	}
}

const ENV_KEYS = [
	"DENTE_AI_GATEWAY_URL",
	"DENTE_RF_AI_GATEWAY_URL",
	"DENTE_AI_GATEWAY_TOKEN",
	"DENTE_SEALED_GATEWAY_TOKEN",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"DENTE_AI_PRIVACY_MODE",
	"GEMINI_BIDI_WS_ENDPOINT",
	"GEMINI_LIVE_WS_ENDPOINT",
	"DENTAL_SPEECH_POLISH_BASE_URL",
	"GOOGLE_API_KEY",
	"GOOGLE_API_KEYS",
	"GEMINI_API_KEY",
	"GROQ_API_KEY",
	"GROQ_API_KEYS",
	"OPENAI_API_KEY",
	"OPENAI_API_KEYS",
	"DENTAL_SPEECH_KEY_HEALTH_FILE",
	"CLOUDFLARE_WHISPER_MODEL",
] as const;

describe("08R Batch 4: Speech Sealed VPS Gateway Routing", () => {
	const savedEnv: Record<string, string | undefined> = {};
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = "off";
		resetModelManifestV2Cache();
		clearSpeechKeyHealthMemoryForTests();
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetModelManifestV2Cache();
		clearSpeechKeyHealthMemoryForTests();
		globalThis.fetch = originalFetch;
	});

	it("preserves port, path prefix, ws/wss scheme and avoids double slashes", () => {
		const local = parseGatewayBaseUrl("http://127.0.0.1:4050/ai-gateway/v1/");
		assert.equal(local.origin, "http://127.0.0.1:4050");
		assert.equal(local.wsOrigin, "ws://127.0.0.1:4050");
		assert.equal(local.prefix, "");

		const prefixed = parseGatewayBaseUrl("https://gw.clinic.ru:8443/proxy/ai-gateway/v1/");
		assert.equal(prefixed.origin, "https://gw.clinic.ru:8443");
		assert.equal(prefixed.wsOrigin, "wss://gw.clinic.ru:8443");
		assert.equal(prefixed.prefix, "/proxy");

		process.env.DENTE_AI_GATEWAY_URL = "https://gw.clinic.ru:8443/proxy/ai-gateway/v1/";
		assert.equal(
			resolveSpeechGeminiLiveWsEndpoint().url,
			"wss://gw.clinic.ru:8443/proxy/ws/gemini-live",
		);
		assert.equal(
			resolveSpeechGeminiBatchEndpoint({ model: "gemini-3.5-transcribe" }).url,
			"https://gw.clinic.ru:8443/proxy/ai-gateway/gemini/v1beta/models/gemini-3.5-transcribe:generateContent",
		);
		assert.equal(
			resolveSpeechAudioTranscriptionsEndpoint({ provider: "groq_whisper" }).url,
			"https://gw.clinic.ru:8443/proxy/ai-gateway/v1/audio/transcriptions",
		);
		assert.equal(
			resolveSpeechPolishBaseUrl({ provider: "openai" })?.url,
			"https://gw.clinic.ru:8443/proxy/ai-gateway/v1",
		);

		process.env.DENTE_RF_AI_GATEWAY_URL = "https://rf.clinic.ru:9443/rf-gateway/v1/";
		assert.equal(
			resolveSpeechAudioTranscriptionsEndpoint({
				provider: "groq_whisper",
				privacyMode: "rf_only",
			}).url,
			"https://rf.clinic.ru:9443/rf-gateway/v1/audio/transcriptions",
		);
		assert.equal(
			resolveSpeechPolishBaseUrl({
				provider: "yandexgpt",
				privacyMode: "rf_only",
			})?.url,
			"https://rf.clinic.ru:9443/rf-gateway/v1",
		);
	});

	it("defaults to manifest sealedRelayBaseUrl when DENTE_AI_GATEWAY_URL is unset and only allows direct on isByok or explicit flag", () => {
		const liveDefault = resolveSpeechGeminiLiveWsEndpoint();
		assert.equal(liveDefault.usesSealedGateway, true);
		assert.equal(liveDefault.url, "wss://relay.dentecrm.ru/ws/gemini-live");
		assert.equal(liveDefault.allowsQueryApiKey, false);

		const audioDefault = resolveSpeechAudioTranscriptionsEndpoint({ provider: "groq_whisper" });
		assert.equal(audioDefault.usesSealedGateway, true);
		assert.equal(audioDefault.url, "https://relay.dentecrm.ru/ai-gateway/v1/audio/transcriptions");

		const batchDefault = resolveSpeechGeminiBatchEndpoint({ model: "gemini-3.5-transcribe" });
		assert.equal(batchDefault.usesSealedGateway, true);
		assert.ok(batchDefault.url.startsWith("https://relay.dentecrm.ru/ai-gateway/gemini/v1beta/models/"));

		// Explicit BYOK switches to direct provider endpoint
		const liveByok = resolveSpeechGeminiLiveWsEndpoint({ isByok: true });
		assert.equal(liveByok.usesSealedGateway, false);
		assert.equal(liveByok.allowsQueryApiKey, true);
		assert.ok(liveByok.url.startsWith("wss://generativelanguage.googleapis.com/"));

		const groqByok = resolveSpeechAudioTranscriptionsEndpoint({ provider: "groq_whisper", isByok: true });
		assert.equal(groqByok.usesSealedGateway, false);
		assert.equal(groqByok.url, "https://api.groq.com/openai/v1/audio/transcriptions");

		// Explicit fallback env enables direct routing without BYOK
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		assert.equal(resolveSpeechGeminiLiveWsEndpoint().mode, "direct");
		assert.equal(resolveSpeechAudioTranscriptionsEndpoint({ provider: "openai_transcribe" }).url, "https://api.openai.com/v1/audio/transcriptions");
	});

	it("routes GeminiLiveSession, GeminiLiveTranslateSession and GeminiBidiBridge to wss://.../ws/gemini-live with NO ?key= and NO local keyPool required", async () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://vps.dentecrm.test:8443/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "DGT1.test.token";

		let liveWs: CapturingMockWs | null = null;
		const liveSession = new GeminiLiveSession({
			wsFactory: (url, _protocols, opts) => {
				liveWs = new CapturingMockWs(url, opts);
				return liveWs;
			},
		});
		await liveSession.connect();
		const capturedLiveWs = liveWs as CapturingMockWs | null;
		assert.ok(capturedLiveWs);
		assert.equal(capturedLiveWs.url, "wss://vps.dentecrm.test:8443/ws/gemini-live");
		assert.equal(capturedLiveWs.url.includes("key="), false);
		assert.equal(capturedLiveWs.options?.headers?.Authorization, "Bearer DGT1.test.token");
		liveSession.close();

		let bidiWs: CapturingMockWs | null = null;
		const bridge = new GeminiBidiBridge({
			wsFactory: (url, _protocols, opts) => {
				bidiWs = new CapturingMockWs(url, opts);
				return bidiWs;
			},
		});
		await bridge.connect();
		const capturedBidiWs = bidiWs as CapturingMockWs | null;
		assert.ok(capturedBidiWs);
		assert.equal(capturedBidiWs.url, "wss://vps.dentecrm.test:8443/ws/gemini-live");
		assert.equal(capturedBidiWs.url.includes("key="), false);
		assert.equal(capturedBidiWs.options?.headers?.Authorization, "Bearer DGT1.test.token");
		bridge.close();

		let translateWs: CapturingMockWs | null = null;
		class TranslateWs extends CapturingMockWs {
			constructor(url: string | URL, opts?: ClientOptions) {
				super(url, opts);
				translateWs = this;
			}
		}
		const translate = new GeminiLiveTranslateSession({
			sourceLanguageCode: "ru",
			targetLanguageCode: "en",
			WebSocketClass: TranslateWs,
		});
		await translate.connect();
		const capturedTranslateWs = translateWs as CapturingMockWs | null;
		assert.ok(capturedTranslateWs);
		assert.equal(capturedTranslateWs.url, "wss://vps.dentecrm.test:8443/ws/gemini-live");
		assert.equal(capturedTranslateWs.url.includes("key="), false);
		assert.equal(capturedTranslateWs.options?.headers?.Authorization, "Bearer DGT1.test.token");
		translate.close();
	});

	it("routes HTTP batch, whisperCascade, transcriptionEngine and groqWhisperProvider through VPS gateway without leaking provider keys", async () => {
		process.env.DENTE_AI_GATEWAY_URL = "http://127.0.0.1:4050/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "DGT1.http.token";
		process.env.GROQ_API_KEY = "gsk_must_not_be_sent_to_gateway";
		process.env.GOOGLE_API_KEY = "AIza_must_not_be_sent_to_gateway";

		const capturedCalls: Array<{ url: string; auth: string | null }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			capturedCalls.push({ url, auth: headers.get("authorization") });
			if (url.includes("/gemini/v1beta/models/")) {
				return new Response(
					JSON.stringify({
						candidates: [
							{ content: { parts: [{ text: JSON.stringify({ text: "Зуб 36 осмотрен.", language: "ru", segments: [] }) }] } },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ text: "Кариес зуба 46." }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const fakeAudio = Buffer.alloc(64, 0x42);

		await transcribeGeminiBatch({ audio: fakeAudio });
		await transcribeWhisperCascade({ audio: fakeAudio, preferredProviders: ["groq_whisper"] });
		await transcribeWithGroqWhisper({ audio: fakeAudio });
		await transcribeWithProvider({
			providerId: "openai_transcribe",
			audio: fakeAudio,
			mimeType: "audio/wav",
			language: "ru",
			warnings: [],
		});

		assert.equal(capturedCalls.length, 4);
		assert.ok(capturedCalls[0]?.url.startsWith("http://127.0.0.1:4050/ai-gateway/gemini/v1beta/models/"));
		assert.equal(capturedCalls[0]?.url.includes("key="), false);
		assert.equal(capturedCalls[0]?.auth, "Bearer DGT1.http.token");

		for (let i = 1; i < 4; i += 1) {
			assert.equal(capturedCalls[i]?.url, "http://127.0.0.1:4050/ai-gateway/v1/audio/transcriptions");
			assert.equal(capturedCalls[i]?.auth, "Bearer DGT1.http.token");
			assert.equal(capturedCalls[i]?.auth?.includes("gsk_"), false);
		}
	});

	it("blocks rf_only BEFORE opening WS and surfaces 429 honestly without silent rotation on sealed gateway", async () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://vps.dentecrm.test/ai-gateway/v1";
		process.env.DENTE_AI_PRIVACY_MODE = "rf_only";

		let wsCreated = false;
		const bridge = new GeminiBidiBridge({
			wsFactory: (url, _protocols, opts) => {
				wsCreated = true;
				return new CapturingMockWs(url, opts);
			},
		});
		await assert.rejects(
			() => bridge.connect(),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);
		assert.equal(wsCreated, false);

		delete process.env.DENTE_AI_PRIVACY_MODE;
		let fetchCalls = 0;
		globalThis.fetch = async () => {
			fetchCalls += 1;
			return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), {
				status: 429,
				headers: { "Content-Type": "application/json" },
			});
		};
		await assert.rejects(
			() => transcribeGeminiBatch({ audio: Buffer.alloc(64, 1) }),
			(err: unknown) => err instanceof SpeechProviderRequestError && err.statusCode === 429,
		);
		assert.equal(fetchCalls, 1);

		const headers = buildSealedSpeechAuthHeaders({
			url: "https://rf.clinic.ru/rf-gateway/v1/audio/transcriptions",
			mode: "rf_gateway",
			usesSealedGateway: true,
			allowsQueryApiKey: false,
			providerHost: "rf.clinic.ru",
		});
		assert.equal(headers["X-Dente-Data-Residency"], "rf_only");
	});

	it("redacts credentials and query keys in sanitizeUrlForLog", () => {
		assert.equal(
			sanitizeUrlForLog("https://user:secret@proxy.example.com:1080/path?key=AIza123#frag"),
			"https://proxy.example.com:1080/path",
		);
	});

	it("fails closed on privacyMode rf_only and disabled across WS, Batch, Audio and Polish resolvers", () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://vps.dentecrm.test/ai-gateway/v1";
		process.env.DENTE_RF_AI_GATEWAY_URL = "https://rf.clinic.ru/rf-gateway/v1";

		// anonymized_cloud routes through sealed gateway for Gemini WS & Batch
		const liveCloud = resolveSpeechGeminiLiveWsEndpoint({ privacyMode: "anonymized_cloud" });
		assert.equal(liveCloud.url, "wss://vps.dentecrm.test/ws/gemini-live");
		assert.equal(liveCloud.usesSealedGateway, true);
		const batchCloud = resolveSpeechGeminiBatchEndpoint({
			model: "gemini-3.5-transcribe",
			privacyMode: "anonymized_cloud",
		});
		assert.equal(
			batchCloud.url,
			"https://vps.dentecrm.test/ai-gateway/gemini/v1beta/models/gemini-3.5-transcribe:generateContent",
		);
		assert.equal(batchCloud.usesSealedGateway, true);

		// rf_only MUST block Gemini Live WS & Gemini Batch even with isByok / allowDirectFallback / explicitEndpoint
		for (const extra of [
			{},
			{ isByok: true },
			{ allowDirectFallback: true },
			{ explicitEndpoint: "wss://generativelanguage.googleapis.com/ws/live" },
		]) {
			assert.throws(
				() => resolveSpeechGeminiLiveWsEndpoint({ privacyMode: "rf_only", ...extra }),
				(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
		}
		for (const extra of [{}, { isByok: true }, { allowDirectFallback: true }]) {
			assert.throws(
				() =>
					resolveSpeechGeminiBatchEndpoint({
						model: "gemini-3.5-transcribe",
						privacyMode: "rf_only",
						...extra,
					}),
				(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
		}

		// rf_only MUST block direct foreign audio & polish calls
		assert.throws(
			() =>
				resolveSpeechAudioTranscriptionsEndpoint({
					provider: "groq_whisper",
					privacyMode: "rf_only",
					isByok: true,
				}),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);
		assert.throws(
			() =>
				resolveSpeechPolishBaseUrl({
					provider: "openai",
					privacyMode: "rf_only",
					isByok: true,
				}),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);
		assert.throws(
			() =>
				resolveSpeechPolishBaseUrl({
					provider: "custom",
					explicitBaseUrl: "https://api.groq.com/openai/v1",
					privacyMode: "rf_only",
				}),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);

		// rf_only server-managed audio & polish stay on /rf-gateway/v1
		assert.equal(
			resolveSpeechAudioTranscriptionsEndpoint({
				provider: "groq_whisper",
				privacyMode: "rf_only",
			}).url,
			"https://rf.clinic.ru/rf-gateway/v1/audio/transcriptions",
		);
		assert.equal(
			resolveSpeechPolishBaseUrl({
				provider: "yandexgpt",
				privacyMode: "rf_only",
			})?.url,
			"https://rf.clinic.ru/rf-gateway/v1",
		);

		// disabled MUST fail closed across all 4 resolvers
		assert.throws(
			() => resolveSpeechGeminiLiveWsEndpoint({ privacyMode: "disabled" }),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_DISABLED",
		);
		assert.throws(
			() => resolveSpeechGeminiBatchEndpoint({ model: "gemini-3.5-transcribe", privacyMode: "disabled" }),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_DISABLED",
		);
		assert.throws(
			() =>
				resolveSpeechAudioTranscriptionsEndpoint({
					provider: "groq_whisper",
					privacyMode: "disabled",
				}),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_DISABLED",
		);
		assert.throws(
			() => resolveSpeechPolishBaseUrl({ provider: "openai", privacyMode: "disabled" }),
			(err: unknown) => err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_DISABLED",
		);
	});

	it("resolves cloudflare_whisper model dynamically from active ModelManifestV2 without hardcoded fallback literal", () => {
		const seedEndpoint = resolveSpeechAudioTranscriptionsEndpoint({
			provider: "cloudflare_whisper",
			isByok: true,
			cloudflareAccountId: "acct-42",
		});
		assert.equal(
			seedEndpoint.url,
			"https://api.cloudflare.com/client/v4/accounts/acct-42/ai/run/@cf/openai/whisper",
		);

		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 305,
			thirdPartyStt: {
				...SEED_MODEL_MANIFEST_V2.thirdPartyStt,
				cloudflare_whisper: "@cf/openai/whisper-v11-live",
			},
		});
		const hotEndpoint = resolveSpeechAudioTranscriptionsEndpoint({
			provider: "cloudflare_whisper",
			isByok: true,
			cloudflareAccountId: "acct-42",
		});
		assert.equal(
			hotEndpoint.url,
			"https://api.cloudflare.com/client/v4/accounts/acct-42/ai/run/@cf/openai/whisper-v11-live",
		);

		// Whitespace-only cloudflareModel must fall back to active manifest model instead of empty path
		const wsEndpoint = resolveSpeechAudioTranscriptionsEndpoint({
			provider: "cloudflare_whisper",
			isByok: true,
			cloudflareAccountId: "acct-42",
			cloudflareModel: "   ",
		});
		assert.equal(
			wsEndpoint.url,
			"https://api.cloudflare.com/client/v4/accounts/acct-42/ai/run/@cf/openai/whisper-v11-live",
		);

		// Explicit cloudflareModel overrides active manifest
		const explicitEndpoint = resolveSpeechAudioTranscriptionsEndpoint({
			provider: "cloudflare_whisper",
			isByok: true,
			cloudflareAccountId: "acct-42",
			cloudflareModel: "@cf/openai/whisper-explicit",
		});
		assert.equal(
			explicitEndpoint.url,
			"https://api.cloudflare.com/client/v4/accounts/acct-42/ai/run/@cf/openai/whisper-explicit",
		);
	});
});
