/**
 * clinicalTtsService6G.test.ts — 6G mutation-killing tests for Wave LLM-4 Clinical TTS backend:
 *   1. buildSpokenSummaryRu: reasoning/markdown/table/URL/UUID stripping, FDI/rubles/№/units/acronyms, <= 260 boundary.
 *   2. encodeL16PcmToWav: odd-byte guard, RIFF/WAVE header, 15ms linear fade-out, 60ms silence pad, sampleRate clamp.
 *   3. TtsKeyCooldownPool: strict isolation from shared speech GOOGLE_API_KEYS pool + per-(model, key) cooldowns.
 *   4. synthesizeWithGeminiTts & synthesizeClinicalSpeech: rf_only (0 calls to Google!), privacy downgrade blocked,
 *      thought: true part skipped, inline_data + inlineData support, synthetic key redaction in errors,
 *      Zero-PHI BoundedTtlMap cache (caches generic, refuses PII/PHI), and AsyncMutex serialization.
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials!
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProviderKeyPoolSummary } from "../../keys/keyRotationEngine.js";
import {
	AsyncMutex,
	buildSpokenSummaryRu,
	createZeroPhiTtsCache,
	encodeL16PcmToWav,
	extractGeminiTtsAudioPart,
	hasLikelyPhiForTtsCache,
	isSpeakableTtsText,
	isValidRiffWavBuffer,
	LocalTtsBusyError,
	parsePcmSampleRateFromMime,
	resolveStrictestTtsPrivacyMode,
	synthesizeClinicalSpeech,
	synthesizeWithGeminiTts,
	TtsKeyCooldownPool,
	WAV_HEADER_BYTES,
	type TtsKeyCandidate,
} from "../index.js";

const SYNTH_GEMINI_TTS_KEY_1 =
	"AQ.SyntheticTtsKeyOne0000111122223333444455556666AA";
const SYNTH_GEMINI_TTS_KEY_2 =
	"AQ.SyntheticTtsKeyTwo9999888877776666555544443333BB";

const TEST_KEYS: readonly TtsKeyCandidate[] = [
	{
		value: SYNTH_GEMINI_TTS_KEY_1,
		fingerprint: "aaaa1111bbbb",
		source: "GOOGLE_API_KEYS[1]",
	},
	{
		value: SYNTH_GEMINI_TTS_KEY_2,
		fingerprint: "cccc2222dddd",
		source: "GOOGLE_API_KEYS[2]",
	},
];

function makeSamplePcm16(sampleCount: number, amplitude = 16000): Buffer {
	const buf = Buffer.alloc(sampleCount * 2);
	for (let i = 0; i < sampleCount; i += 1) {
		buf.writeInt16LE(amplitude, i * 2);
	}
	return buf;
}

describe("Wave LLM-4 Clinical TTS Backend (6G)", () => {
	it("1. buildSpokenSummaryRu strips reasoning/markdown/UUID/URL and expands clinical Russian phonetics within maxChars", () => {
		const rawReply = [
			"<think>Внутреннее рассуждение про JSON и токены</think>",
			"## Итог по приёму",
			"Записал кариес на **зуб 1.6** — план № 3 на `12 500 ₽` (скидка 10%).",
			"Ирригация NaOCl 5 мл, EDTA 2 мл, глубина 3 мм, торк 35 Н·см, КЛКТ и ОПТГ приложены.",
			"Карта 01945000-0000-7000-8000-00000000abcd https://clinic.example/visit/123",
			"```json\n{\"secret\": 1}\n```",
			"<<<TURN_SUMMARY:{\"done\":true}>>>",
			"<<<SUGGESTIONS:[\"Открыть карту\"]>>>",
		].join("\n");

		const spoken = buildSpokenSummaryRu(rawReply, 260);

		assert.ok(spoken.length > 0 && spoken.length <= 260, `Expected <=260 chars, got ${spoken.length}: ${spoken}`);
		assert.equal(spoken.includes("<think>"), false, "Must strip reasoning tags");
		assert.equal(spoken.includes("Внутреннее рассуждение"), false, "Must strip reasoning body");
		assert.equal(spoken.includes("TURN_SUMMARY"), false, "Must strip TURN_SUMMARY marker");
		assert.equal(spoken.includes("SUGGESTIONS"), false, "Must strip SUGGESTIONS marker");
		assert.equal(spoken.includes("01945000-0000"), false, "Must strip UUID");
		assert.equal(spoken.includes("https://"), false, "Must strip URL");
		assert.equal(spoken.includes("```"), false, "Must strip fenced code");
		assert.equal(spoken.includes("₽"), false, "Must replace ₽ with рублей");
		assert.equal(spoken.includes("№"), false, "Must replace № with номер");
		assert.ok(spoken.includes("шестнадцатый зуб"), `Expected FDI expansion, got: ${spoken}`);
		assert.ok(spoken.includes("номер 3"), `Expected № expansion, got: ${spoken}`);
		assert.ok(
			spoken.includes("двенадцать тысяч пятьсот рублей"),
			`Expected rubles in words, got: ${spoken}`,
		);
		assert.ok(spoken.includes("10 процентов"), `Expected percent expansion, got: ${spoken}`);

		// Verify acronyms and units on a focused clinical sentence
		const endo = buildSpokenSummaryRu(
			"Зуб #36: NaOCl 5 мл, EDTA 2 мл, МТА, КЛКТ и ОПТГ, карман 4 мм, усилие 35 Н·см.",
			260,
		);
		assert.ok(endo.includes("тридцать шестой зуб"), endo);
		assert.ok(endo.includes("гипохлорит натрия"), endo);
		assert.ok(endo.includes("ЭДТА"), endo);
		assert.ok(endo.includes("эм-тэ-а"), endo);
		assert.ok(endo.includes("ка-эл-ка-тэ"), endo);
		assert.ok(endo.includes("о-пэ-тэ-гэ"), endo);
		assert.ok(endo.includes("4 миллиметра"), endo);
		assert.ok(endo.includes("5 миллилитров"), endo);
		assert.ok(endo.includes("35 ньютон-сантиметров"), endo);

		// Unspeakable emoji/symbol-only text returns empty
		assert.equal(buildSpokenSummaryRu("🔥✨ ... ---", 260), "");
		assert.equal(isSpeakableTtsText("..."), false);

		// Long single sentence without periods trims cleanly on word boundary <= maxChars
		const longSentence = "Добавил в план лечения реставрацию светоотверждаемым композитом ".repeat(8);
		const trimmed = buildSpokenSummaryRu(longSentence, 120);
		assert.ok(trimmed.length <= 120, `Expected <=120, got ${trimmed.length}`);
		assert.ok(trimmed.endsWith("."), `Expected clean sentence stop: ${trimmed}`);
	});

	it("2. encodeL16PcmToWav drops odd trailing byte, writes valid RIFF/WAVE header, applies 15ms fade-out and 60ms silence pad", () => {
		const sampleRate = 24000;
		const inputSamples = 1200; // 50 ms at 24 kHz
		const evenPcm = makeSamplePcm16(inputSamples, 20000);
		const oddPcm = Buffer.concat([evenPcm, Buffer.from([0x7f])]); // 2401 bytes (odd!)

		const wav = encodeL16PcmToWav(oddPcm, {
			sampleRate,
			fadeOutMs: 15,
			silencePadMs: 60,
		});

		assert.equal(isValidRiffWavBuffer(wav), true);
		assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
		assert.equal(wav.subarray(8, 12).toString("ascii"), "WAVE");
		assert.equal(wav.subarray(12, 16).toString("ascii"), "fmt ");
		assert.equal(wav.readUInt16LE(20), 1, "PCM audioFormat must be 1");
		assert.equal(wav.readUInt16LE(22), 1, "Mono channel count must be 1");
		assert.equal(wav.readUInt32LE(24), sampleRate);
		assert.equal(wav.readUInt32LE(28), sampleRate * 2);
		assert.equal(wav.readUInt16LE(32), 2);
		assert.equal(wav.readUInt16LE(34), 16);
		assert.equal(wav.subarray(36, 40).toString("ascii"), "data");

		const expectedPadSamples = Math.round((sampleRate * 60) / 1000); // 1440
		const expectedDataBytes = (inputSamples + expectedPadSamples) * 2;
		assert.equal(wav.readUInt32LE(40), expectedDataBytes);
		assert.equal(wav.readUInt32LE(4), 36 + expectedDataBytes);
		assert.equal(wav.byteLength, WAV_HEADER_BYTES + expectedDataBytes);

		// Early sample before fade-out remains full amplitude
		assert.equal(wav.readInt16LE(WAV_HEADER_BYTES), 20000);
		// Fade-out region decreases monotonically down to 0
		const fadeSamples = Math.round((sampleRate * 15) / 1000); // 360
		const fadeStartIdx = inputSamples - fadeSamples;
		const fadeMidIdx = fadeStartIdx + Math.floor(fadeSamples / 2);
		const fadeLastIdx = inputSamples - 1;
		assert.equal(wav.readInt16LE(WAV_HEADER_BYTES + fadeStartIdx * 2), 20000);
		assert.ok(
			wav.readInt16LE(WAV_HEADER_BYTES + fadeMidIdx * 2) < 12000 &&
				wav.readInt16LE(WAV_HEADER_BYTES + fadeMidIdx * 2) > 8000,
			"Mid fade sample should be ~50% amplitude",
		);
		assert.equal(wav.readInt16LE(WAV_HEADER_BYTES + fadeLastIdx * 2), 0, "Final faded sample must reach 0");

		// Trailing 60ms silence pad must be strictly all zeros
		for (let i = inputSamples; i < inputSamples + expectedPadSamples; i += 1) {
			assert.equal(
				wav.readInt16LE(WAV_HEADER_BYTES + i * 2),
				0,
				`Silence pad sample ${i} must be 0`,
			);
		}

		// Sample rate parsing and clamping
		assert.equal(parsePcmSampleRateFromMime("audio/L16;codec=pcm;rate=16000"), 16000);
		assert.equal(parsePcmSampleRateFromMime("audio/L16;rate=4000"), 24000);
		assert.equal(parsePcmSampleRateFromMime("audio/L16;rate=192000"), 24000);
		assert.throws(() => encodeL16PcmToWav(Buffer.from([0x01])), RangeError);
	});

	it("3. TtsKeyCooldownPool isolates Gemini TTS 429/403 cooldowns from main speech key pool", () => {
		const prevHealthFile = process.env.DENTAL_SPEECH_KEY_HEALTH_FILE;
		const prevGoogleKeys = process.env.GOOGLE_API_KEYS;
		process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = "off";
		process.env.GOOGLE_API_KEYS = `${SYNTH_GEMINI_TTS_KEY_1},${SYNTH_GEMINI_TTS_KEY_2}`;

		try {
			const key1 = TEST_KEYS[0];
			const key2 = TEST_KEYS[1];
			assert.ok(key1 && key2);

			let nowMs = 1_700_000_000_000;
			const ttsPool = new TtsKeyCooldownPool({ nowFn: () => nowMs });

			const speechSummaryBefore = getProviderKeyPoolSummary("gemini");
			assert.equal(speechSummaryBefore.coolingDownKeyCount, 0);

			// Cool key #1 on model A via 429 (120s)
			ttsPool.recordHttpStatusFailure("gemini-3.8-flash-tts", key1.fingerprint, 429);
			assert.equal(
				ttsPool.isKeyCoolingForModel("gemini-3.8-flash-tts", key1.fingerprint),
				true,
			);
			// Key #1 must STILL be available on model B!
			assert.equal(
				ttsPool.isKeyCoolingForModel("gemini-3.8-flash-lite-tts", key1.fingerprint),
				false,
			);
			// Picking available keys on model A skips cooled key #1 and picks key #2
			const availA = ttsPool.pickAvailableKeysForModel("gemini-3.8-flash-tts", TEST_KEYS, 2);
			assert.equal(availA.length, 1);
			assert.equal(availA[0]?.fingerprint, key2.fingerprint);

			// Shared text/STT key pool MUST remain completely unaffected (0 coolingDown)
			const speechSummaryAfter = getProviderKeyPoolSummary("gemini");
			assert.equal(speechSummaryAfter.coolingDownKeyCount, 0);

			// Advancing clock past 120s clears key #1 cooldown
			nowMs += 121_000;
			assert.equal(
				ttsPool.isKeyCoolingForModel("gemini-3.8-flash-tts", key1.fingerprint),
				false,
			);
		} finally {
			if (prevHealthFile === undefined) delete process.env.DENTAL_SPEECH_KEY_HEALTH_FILE;
			else process.env.DENTAL_SPEECH_KEY_HEALTH_FILE = prevHealthFile;
			if (prevGoogleKeys === undefined) delete process.env.GOOGLE_API_KEYS;
			else process.env.GOOGLE_API_KEYS = prevGoogleKeys;
		}
	});

	it("4. rf_only physically blocks Gemini TTS (0 network calls) and client cannot weaken server policy", async () => {
		assert.equal(resolveStrictestTtsPrivacyMode("rf_only", "anonymized_cloud"), "rf_only");
		assert.equal(resolveStrictestTtsPrivacyMode("disabled", "anonymized_cloud"), "disabled");
		assert.equal(resolveStrictestTtsPrivacyMode("anonymized_cloud", "rf_only"), "rf_only");

		let fetchCalls = 0;
		const forbiddenFetch: typeof fetch = async () => {
			fetchCalls += 1;
			throw new Error("Must never be called in rf_only mode");
		};

		const rfRes = await synthesizeClinicalSpeech(
			{
				text: "Записал кариес на зуб 16, план обновлён.",
				privacyMode: "rf_only",
			},
			{
				keys: TEST_KEYS,
				fetchFn: forbiddenFetch,
				cache: createZeroPhiTtsCache(),
			},
		);

		assert.equal(fetchCalls, 0, "rf_only MUST make zero outbound calls to Google");
		assert.equal(rfRes.kind, "client_synthesis");
		if (rfRes.kind === "client_synthesis") {
			assert.equal(rfRes.reason, "rf_only_mode");
			assert.equal(rfRes.provider, "browser_speech_synthesis");
			assert.ok(rfRes.spokenText.includes("шестнадцатый зуб"));
		}

		const disabledRes = await synthesizeClinicalSpeech(
			{
				text: "План обновлён.",
				privacyMode: "disabled",
			},
			{
				keys: TEST_KEYS,
				fetchFn: forbiddenFetch,
				cache: createZeroPhiTtsCache(),
			},
		);
		assert.equal(fetchCalls, 0);
		assert.equal(disabledRes.kind, "client_synthesis");
		if (disabledRes.kind === "client_synthesis") {
			assert.equal(disabledRes.reason, "privacy_disabled");
		}
	});

	it("5. Gemini TTS skips thought:true parts, supports snake_case inline_data, and redacts leaked API keys in errors", async () => {
		const fakeThoughtAudio = makeSamplePcm16(200, 5000).toString("base64");
		const realPcmAudio = makeSamplePcm16(600, 12000).toString("base64");

		const extracted = extractGeminiTtsAudioPart({
			candidates: [
				{
					content: {
						parts: [
							{
								thought: true,
								inlineData: { mimeType: "audio/L16;rate=24000", data: fakeThoughtAudio },
							},
							{
								inline_data: { mime_type: "audio/L16;codec=pcm;rate=24000", data: realPcmAudio },
							},
						],
					},
				},
			],
		});
		assert.ok(extracted, "Should extract non-thought inline_data audio part");
		assert.equal(extracted.dataBase64, realPcmAudio, "Must skip thought:true part");

		const loggedDetails: string[] = [];
		const pool = new TtsKeyCooldownPool();
		let attempt = 0;

		const mockFetch: typeof fetch = async (_url, init) => {
			attempt += 1;
			const headers = new Headers(init?.headers);
			assert.ok(headers.get("x-goog-api-key"), "API key must be sent in x-goog-api-key header");
			if (attempt === 1) {
				// Simulate provider error body echoing back the secret key
				return new Response(
					`Quota exceeded for key=${SYNTH_GEMINI_TTS_KEY_1} x-goog-api-key: ${SYNTH_GEMINI_TTS_KEY_1}`,
					{ status: 429, statusText: "Too Many Requests" },
				);
			}
			return new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [
									{
										thought: true,
										inlineData: { mimeType: "audio/L16;rate=24000", data: fakeThoughtAudio },
									},
									{
										inline_data: { mime_type: "audio/L16;rate=24000", data: realPcmAudio },
									},
								],
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const res = await synthesizeWithGeminiTts({
			spokenText: "План лечения обновлён.",
			voice: "calm_female",
			keys: TEST_KEYS,
			cooldownPool: pool,
			fetchFn: mockFetch,
			allowDirectFallback: true,
			logger: {
				warn: (obj) => {
					loggedDetails.push(JSON.stringify(obj));
				},
			},
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(isValidRiffWavBuffer(res.audioBuffer), true);
			assert.equal(res.voice, "Kore");
			assert.equal(res.audioBuffer.readInt16LE(WAV_HEADER_BYTES), 12000);
		}
		assert.equal(attempt, 2, "Must rotate to second key after 429 on first key");
		assert.ok(loggedDetails.length >= 1, "Must log warning on provider 429");
		for (const line of loggedDetails) {
			assert.equal(
				line.includes(SYNTH_GEMINI_TTS_KEY_1),
				false,
				`Raw API key leaked into TTS log: ${line}`,
			);
		}
	});

	it("6. Zero-PHI cache caches short generic replies but refuses to cache names, phones, dates, amounts, or UUIDs", async () => {
		assert.equal(hasLikelyPhiForTtsCache("План лечения обновлён."), false);
		assert.equal(hasLikelyPhiForTtsCache("Записал пациента Иванов Иван Петрович."), true);
		assert.equal(hasLikelyPhiForTtsCache("Перезвонить на +7 999 123-45-67."), true);
		assert.equal(hasLikelyPhiForTtsCache("Дата рождения 14.05.1988."), true);
		assert.equal(hasLikelyPhiForTtsCache("Смета обновлена на 12 500 ₽."), true);
		assert.equal(hasLikelyPhiForTtsCache("Смета обновлена на двенадцать тысяч рублей."), true);
		assert.equal(
			hasLikelyPhiForTtsCache("Карта 01945000-0000-7000-8000-00000000abcd готова."),
			true,
		);

		const cache = createZeroPhiTtsCache();
		const pool = new TtsKeyCooldownPool();
		let fetchCount = 0;
		const pcmB64 = makeSamplePcm16(480, 9000).toString("base64");
		const okFetch: typeof fetch = async () => {
			fetchCount += 1;
			return new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [
									{ inlineData: { mimeType: "audio/L16;rate=24000", data: pcmB64 } },
								],
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		// Generic phrase -> 1st call fetches, 2nd call hits cache
		const g1 = await synthesizeClinicalSpeech(
			{ text: "План лечения обновлён.", privacyMode: "anonymized_cloud" },
			{ keys: TEST_KEYS, cooldownPool: pool, cache, fetchFn: okFetch, allowDirectFallback: true },
		);
		const g2 = await synthesizeClinicalSpeech(
			{ text: "План лечения обновлён.", privacyMode: "anonymized_cloud" },
			{ keys: TEST_KEYS, cooldownPool: pool, cache, fetchFn: okFetch, allowDirectFallback: true },
		);
		assert.equal(g1.kind, "audio");
		assert.equal(g2.kind, "audio");
		if (g1.kind === "audio" && g2.kind === "audio") {
			assert.equal(g1.cached, false);
			assert.equal(g2.cached, true);
		}
		assert.equal(fetchCount, 1, "Generic phrase must be served from BoundedTtlMap cache on 2nd call");

		// rf_only MUST NOT serve foreign Gemini TTS cache entry even for the exact same generic phrase!
		const rfCacheAttempt = await synthesizeClinicalSpeech(
			{ text: "План лечения обновлён.", privacyMode: "rf_only" },
			{ keys: TEST_KEYS, cooldownPool: pool, cache, fetchFn: okFetch, allowDirectFallback: true },
		);
		assert.equal(rfCacheAttempt.kind, "client_synthesis");
		if (rfCacheAttempt.kind === "client_synthesis") {
			assert.equal(rfCacheAttempt.reason, "rf_only_mode");
		}
		assert.equal(fetchCount, 1, "rf_only must not trigger any outbound Google fetch");

		// PHI phrase -> NEVER cached (both calls fetch, cache size stays 1)
		const p1 = await synthesizeClinicalSpeech(
			{ text: "Записал пациента Иванов Иван Петрович на осмотр.", privacyMode: "anonymized_cloud" },
			{ keys: TEST_KEYS, cooldownPool: pool, cache, fetchFn: okFetch, allowDirectFallback: true },
		);
		const p2 = await synthesizeClinicalSpeech(
			{ text: "Записал пациента Иванов Иван Петрович на осмотр.", privacyMode: "anonymized_cloud" },
			{ keys: TEST_KEYS, cooldownPool: pool, cache, fetchFn: okFetch, allowDirectFallback: true },
		);
		assert.equal(p1.kind, "audio");
		assert.equal(p2.kind, "audio");
		if (p1.kind === "audio" && p2.kind === "audio") {
			assert.equal(p1.cached, false);
			assert.equal(p2.cached, false);
		}
		assert.equal(fetchCount, 3, "PHI phrase must bypass cache on every request");
		assert.equal(cache.size, 1, "PHI clip must not enter cache");
	});

	it("7. AsyncMutex strictly serializes concurrent local synthesizer calls and rejects on timeout", async () => {
		const mutex = new AsyncMutex();
		let inFlight = 0;
		let maxConcurrent = 0;

		const runTask = () =>
			mutex.runExclusive(async () => {
				inFlight += 1;
				maxConcurrent = Math.max(maxConcurrent, inFlight);
				await new Promise((r) => setTimeout(r, 20));
				inFlight -= 1;
				return "ok";
			}, 500);

		const results = await Promise.all([runTask(), runTask(), runTask()]);
		assert.deepEqual(results, ["ok", "ok", "ok"]);
		assert.equal(maxConcurrent, 1, "AsyncMutex must never allow >1 concurrent Piper/espeak-ng call");

		// Timeout test when lock is held
		const releaseHold = await mutex.acquire(200);
		try {
			await assert.rejects(
				() => mutex.acquire(30),
				(err: unknown) => err instanceof LocalTtsBusyError,
			);
		} finally {
			releaseHold();
		}
	});
});
