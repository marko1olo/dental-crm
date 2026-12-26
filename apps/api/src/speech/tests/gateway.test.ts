import assert from "node:assert";
import { afterEach, beforeEach, describe, it } from "node:test";
import { speechGatewayHealthReportSchema } from "@dental/shared";
import {
	getSpeechGatewayHealthReport,
	getSpeechGatewayStatus,
	getSpeechProviderRuntimeStatuses,
	speechJsonBodyLimitBytes,
} from "../gateway.js";
import { speechProviders } from "../providers.js";

describe("speechJsonBodyLimitBytes", () => {
	it("should calculate correct limit based on default env value when env var is not set", () => {
		const originalEnv = process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES;
		try {
			delete process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES;

			// 6_000_000 is default * 1.4 + 4096 = 8404096
			assert.strictEqual(speechJsonBodyLimitBytes(), 8404096);
		} finally {
			if (originalEnv !== undefined) {
				process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES = originalEnv;
			}
		}
	});

	it("should calculate correct limit based on custom env value", () => {
		const originalEnv = process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES;
		try {
			process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES = "1000000";

			// 1_000_000 * 1.4 = 1_400_000. 1_400_000 + 4096 = 1404096
			assert.strictEqual(speechJsonBodyLimitBytes(), 1404096);
		} finally {
			if (originalEnv !== undefined) {
				process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES = originalEnv;
			} else {
				delete process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES;
			}
		}
	});
});

/**
 * Любой настроенный провайдер выбирается автоматически, если явный не задан
 * (resolveSpeechProvider: режимы "auto" и "fallback"). Поэтому проверять
 * «ничего не настроено» можно, только убрав ключи ВСЕХ провайдеров.
 *
 * Тесты удаляли лишь GROQ_API_KEY, а рабочий .env задаёт GROQ_API_KEYS —
 * списочный вариант того же ключа. Groq оставался настроенным, подхватывался
 * автоматически, и три проверки получали groq_whisper/manual вместо
 * none/disabled. Результат зависел от .env конкретной машины: на пустом
 * окружении тесты проходили, на рабочем — падали.
 *
 * Стираем по шаблону имён, а не списком: при добавлении провайдера в
 * providerKeySpecs герметичность не потеряется молча.
 */
const SPEECH_ENV_PATTERN =
	/^(DENTAL_SPEECH_|DENTAL_LOCAL_WHISPER_|DENTAL_VOSK_|GROQ_|OPENAI_|DEEPGRAM_|ASSEMBLYAI_|CLOUDFLARE_|AZURE_SPEECH_|GOOGLE_API_|GEMINI_|GOOGLE_APPLICATION_CREDENTIALS|HUGGINGFACE_|HF_TOKEN|VOSK_|LOCAL_VOSK_|LOCAL_WHISPER_|WHISPER_CPP_)/;

describe("getSpeechGatewayStatus", () => {
	beforeEach(() => {
		for (const name of Object.keys(process.env)) {
			if (SPEECH_ENV_PATTERN.test(name)) delete process.env[name];
		}
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = "off";
		process.env.DENTAL_MODEL_HEALTH_FILE = "off";
	});

	afterEach(() => {
		for (const name of Object.keys(process.env)) {
			if (SPEECH_ENV_PATTERN.test(name)) delete process.env[name];
		}
	});

	it("should return default state when no environment variables are set", () => {
		const status = getSpeechGatewayStatus();
		assert.strictEqual(status.providerId, "none");
		assert.strictEqual(status.requestedProviderId, "none");
		assert.strictEqual(status.providerSelectionMode, "disabled");
		assert.strictEqual(status.serverTranscriptionEnabled, false);
		assert.strictEqual(status.keyConfigured, false);
	});

	it("should handle external provider groq_whisper with keys configured", () => {
		process.env.DENTAL_SPEECH_PROVIDER = "groq_whisper";
		process.env.GROQ_API_KEY = "test_key";
		const status = getSpeechGatewayStatus();
		assert.strictEqual(status.providerId, "groq_whisper");
		assert.strictEqual(status.requestedProviderId, "groq_whisper");
		assert.strictEqual(status.providerSelectionMode, "manual");
		assert.strictEqual(status.serverTranscriptionEnabled, true);
		assert.strictEqual(status.keyConfigured, true);
	});

	it("should handle external provider groq_whisper with missing config", () => {
		process.env.DENTAL_SPEECH_PROVIDER = "groq_whisper";
		// Missing GROQ_API_KEY
		const status = getSpeechGatewayStatus();
		assert.strictEqual(status.providerId, "groq_whisper");
		assert.strictEqual(status.requestedProviderId, "groq_whisper");
		assert.strictEqual(status.providerSelectionMode, "disabled"); // Because not configured
		assert.strictEqual(status.serverTranscriptionEnabled, false);
		assert.strictEqual(status.keyConfigured, false);
	});

	it("should handle local provider local_whisper with URL configured", () => {
		process.env.DENTAL_SPEECH_PROVIDER = "local_whisper";
		process.env.DENTAL_LOCAL_WHISPER_URL = "http://localhost:1234";
		process.env.DENTAL_LOCAL_WHISPER_TRANSCRIBE_URL =
			"http://localhost:1234/transcribe";
		const status = getSpeechGatewayStatus();
		assert.strictEqual(status.providerId, "local_whisper");
		assert.strictEqual(status.requestedProviderId, "local_whisper");
		assert.strictEqual(status.providerSelectionMode, "manual");
		assert.strictEqual(status.serverTranscriptionEnabled, true);
		assert.strictEqual(status.keyConfigured, true);
	});

	it("should handle local provider local_whisper with missing config", () => {
		process.env.DENTAL_SPEECH_PROVIDER = "local_whisper";
		// Missing URLs
		const status = getSpeechGatewayStatus();
		assert.strictEqual(status.providerId, "local_whisper");
		assert.strictEqual(status.requestedProviderId, "local_whisper");
		assert.strictEqual(status.providerSelectionMode, "disabled");
		assert.strictEqual(status.serverTranscriptionEnabled, false);
		// When config is missing, providerReady is false, so keyConfigured is false for local providers
		assert.strictEqual(status.keyConfigured, false);
	});

	it("should apply threshold environment variables", () => {
		process.env.DENTAL_SPEECH_MAX_CHUNK_BYTES = "1234567";
		process.env.DENTAL_SPEECH_RECOMMENDED_CHUNK_MS = "23456";
		process.env.DENTAL_SPEECH_MIN_CHUNK_MS = "12345";

		const status = getSpeechGatewayStatus();

		assert.strictEqual(status.maxChunkBytes, 1234567);
		assert.strictEqual(status.recommendedChunkMs, 23456);
		assert.strictEqual(status.chunkingPolicy.minChunkMs, 12345);
	});

	it("should reflect GEMINI_API_KEY in google_speech and gemini_transcribe_live runtime & health without unsupported-gateway warning", () => {
		const prevGeminiKey = process.env.GEMINI_API_KEY;
		process.env.GEMINI_API_KEY = "AIzaSySyntheticGeminiTestKey12345";
		try {
			const runtimeStatuses = getSpeechProviderRuntimeStatuses();
			const googleSpeechRuntime = runtimeStatuses.find((p) => p.providerId === "google_speech");
			const geminiLiveRuntime = runtimeStatuses.find((p) => p.providerId === "gemini_transcribe_live");

			assert.ok(googleSpeechRuntime, "google_speech must be present in speech providers runtime");
			assert.strictEqual(googleSpeechRuntime.configured, true);
			assert.strictEqual(googleSpeechRuntime.canTranscribeChunks, true);
			assert.strictEqual(googleSpeechRuntime.connector, "server_wired");

			assert.ok(geminiLiveRuntime, "gemini_transcribe_live must be present in speech providers runtime");
			assert.strictEqual(geminiLiveRuntime.configured, true);
			assert.strictEqual(geminiLiveRuntime.canTranscribeChunks, true);

			const health = speechGatewayHealthReportSchema.parse(
				getSpeechGatewayHealthReport(),
			);
			const googleHealth = health.providers.find((p) => p.providerId === "google_speech");
			assert.ok(googleHealth, "google_speech must be included in gateway-health report");
			assert.strictEqual(googleHealth.configured, true);
			assert.strictEqual(
				googleHealth.warnings.some((w) => w.includes("пока не включено в текущий шлюз")),
				false,
				"google_speech must not emit unsupported-gateway warning",
			);
		} finally {
			if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
			else delete process.env.GEMINI_API_KEY;
		}
	});

	it("should prioritize Gemini/Whisper cloud providers before browser_speech fallback", () => {
		assert.strictEqual(speechProviders[0]?.id, "gemini_transcribe_live");
		assert.strictEqual(speechProviders[1]?.id, "google_speech");
		assert.strictEqual(speechProviders[2]?.id, "groq_whisper");
		assert.strictEqual(speechProviders[speechProviders.length - 1]?.id, "browser_speech");
	});
});
