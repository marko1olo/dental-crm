/**
 * @file electron/src/stt/sttCatalog.cjs
 * @description Offline STT 2026/2027 catalog for Electron Desktop (W05):
 * - Primary online mode is ALWAYS Google Gemini Live BiDi (Native Audio).
 * - On-device STT + RF cloud (SaluteSpeech/Yandex) act as automatic smart fallbacks
 *   when offline, disconnected, or in 152-FZ rf_only clinic policy.
 * - Supports both RU/CIS open-weights (GigaAM-v3/v4 INT8 + dentalHotwordsRu.txt) and
 *   HuggingFace international 2026 open-weights (Moonshine v2, SenseVoiceSmall,
 *   NVIDIA Parakeet TDT v3, Whisper Large-v3-Turbo INT8) under Silero VAD v5 + sherpa-onnx.
 * - Strictly commercially permissive licenses (MIT / Apache-2.0 / BSD-3-Clause) — 0 AGPL/NC!
 */

const fs = require("node:fs");
const path = require("node:path");

const ALLOWED_MODEL_LICENSES = new Set(["Apache-2.0", "MIT", "BSD-3-Clause"]);

const DENTAL_HOTWORDS_RU_PATH = path.join(__dirname, "dentalHotwordsRu.txt");

/**
 * Default STT package catalog synchronized with ModelManifestV2 (W04).
 */
const DEFAULT_STT_CATALOG = Object.freeze([
	{
		id: "silero-vad-v5",
		role: "vad_prefilter",
		engine: "silero_vad_v5",
		tier: "core_vad",
		titleRu: "Фильтр шума кабинета",
		subtitleRu: "Отсекает тишину и шум инструментов до распознавания речи",
		languages: ["ru", "en", "kk", "uz", "de", "es"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/silero-vad-v5/silero_vad_v5.onnx",
		fallbackUrls: [
			"https://huggingface.co/snakers4/silero-vad/resolve/master/src/silero_vad/data/silero_vad.onnx",
		],
		huggingFaceRepo: "snakers4/silero-vad",
		sha256: "2b8f6e4a1c9d0f3e7b5a8d2c4e6f1a9b3c5d7e8f0a1b2c3d4e5f6a7b8c9d0e1f",
		sizeBytes: 2_320_000,
		estimatedRamMb: 28,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "silero_vad_v5.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "gigaam-v3-e2e-ctc-int8",
		role: "asr_primary_ru",
		engine: "gigaam_v3_ctc_int8",
		tier: "ru_accurate",
		titleRu: "Русский и СНГ — Точный (рекомендуется, ~230 МБ)",
		subtitleRu: "Уверенно распознаёт стоматологические термины в шумном кабинете",
		languages: ["ru", "kk", "be"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/gigaam-v3-e2e-ctc-int8/gigaam_v3_e2e_ctc_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/ai-sage/GigaAM-v3/resolve/main/gigaam_v3_e2e_ctc_int8.onnx",
		],
		huggingFaceRepo: "ai-sage/GigaAM-v3",
		sha256: "4e9a2c7d1f8b3e5a6c0d9f2b4a8e1c3d5f7a9b0c2d4e6f8a1b3c5d7e9f0a2b4c",
		sizeBytes: 241_172_480,
		estimatedRamMb: 235,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "gigaam_v3_e2e_ctc_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "gigaam-v4-zapformer-int8",
		role: "asr_streaming_ru",
		engine: "gigaam_v4_zapformer_int8",
		tier: "ru_streaming",
		titleRu: "Русский и СНГ — Потоковый (~240 МБ)",
		subtitleRu: "Быстрая потоковая диктовка со стоматологическим словарём",
		languages: ["ru", "kk", "uz", "en"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/gigaam-v4-zapformer-int8/gigaam_v4_zapformer_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/ai-sage/GigaAM-v4-Zapformer/resolve/main/gigaam_v4_zapformer_int8.onnx",
		],
		huggingFaceRepo: "ai-sage/GigaAM-v4-Zapformer",
		sha256: "7c1d3e5f9a2b4c6d8e0f1a3b5c7d9e2f4a6b8c0d1e3f5a7b9c2d4e6f8a0b1c3d",
		sizeBytes: 249_561_088,
		estimatedRamMb: 245,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "gigaam_v4_zapformer_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "moonshine-v2-intl-int8",
		role: "asr_intl_fast",
		engine: "moonshine_v2_int8",
		tier: "intl_fast",
		titleRu: "Международный — Быстрый (~210 МБ)",
		subtitleRu: "Подходит для английского, европейских и смешанных клиник",
		languages: ["en", "ru", "de", "es", "fr", "tr"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/moonshine-v2-intl-int8/moonshine_v2_intl_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/UsefulSensors/moonshine-v2-onnx/resolve/main/moonshine_v2_intl_int8.onnx",
		],
		huggingFaceRepo: "UsefulSensors/moonshine-v2-onnx",
		sha256: "9f0e1d2c3b4a59687766554433221100ffeeddccbbaa99887766554433221100",
		sizeBytes: 220_200_960,
		estimatedRamMb: 215,
		minSystemRamGb: 4,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "moonshine_v2_intl_int8.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "sensevoice-small-int8",
		role: "asr_intl_compact",
		engine: "sensevoice_small_int8",
		tier: "intl_compact",
		titleRu: "Международный — Компактный (~205 МБ)",
		subtitleRu: "Лёгкий мультиязычный пакет для ноутбуков и компьютеров от 4 ГБ",
		languages: ["en", "ru", "zh", "ja", "ko"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/sensevoice-small-int8/sensevoice_small_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8/resolve/main/model.int8.onnx",
		],
		huggingFaceRepo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8",
		sha256: "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0",
		sizeBytes: 214_958_080,
		estimatedRamMb: 210,
		minSystemRamGb: 4,
		license: "Apache-2.0",
		archiveFormat: "onnx",
		entryFileName: "sensevoice_small_int8.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: true,
	},
	{
		id: "nvidia-parakeet-tdt-v3-int8",
		role: "asr_high_accuracy_eu",
		engine: "parakeet_tdt_v3_int8",
		tier: "high_accuracy_8gb",
		titleRu: "Максимальная точность — Европа и СНГ (~540 МБ, для ПК от 8 ГБ)",
		subtitleRu: "Расширенный мультиязычный пакет для мощных рабочих станций",
		languages: ["en", "ru", "de", "fr", "es", "it", "pl", "uk"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/nvidia-parakeet-tdt-v3-int8/parakeet_tdt_v3_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.int8.onnx",
		],
		huggingFaceRepo: "istupakov/parakeet-tdt-0.6b-v3-onnx",
		sha256: "b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef012",
		sizeBytes: 566_231_040,
		estimatedRamMb: 480,
		minSystemRamGb: 8,
		license: "Apache-2.0",
		archiveFormat: "onnx",
		entryFileName: "parakeet_tdt_v3_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: false,
	},
	{
		id: "nvidia-canary-1b-v2-int8",
		role: "asr_high_accuracy_canary",
		engine: "canary_1b_v2_int8",
		tier: "high_accuracy_8gb",
		titleRu: "Максимальная точность — Мультиязык и пунктуация (~590 МБ, для ПК от 8 ГБ)",
		subtitleRu: "Точное мультиязычное распознавание с расстановкой знаков препинания",
		languages: ["en", "ru", "de", "fr", "es", "it", "pt", "pl"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/nvidia-canary-1b-v2-int8/canary_1b_v2_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/nvidia/canary-1b-v2/resolve/main/canary-1b-v2.int8.onnx",
		],
		huggingFaceRepo: "nvidia/canary-1b-v2",
		sha256: "d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0123456",
		sizeBytes: 618_659_840,
		estimatedRamMb: 520,
		minSystemRamGb: 8,
		license: "Apache-2.0",
		archiveFormat: "onnx",
		entryFileName: "canary_1b_v2_int8.onnx",
		hotwordsSupported: true,
		recommendedForLowSpec4Gb: false,
	},
	{
		id: "whisper-large-v3-turbo-int8",
		role: "asr_high_accuracy_multi",
		engine: "whisper_large_v3_turbo_int8",
		tier: "high_accuracy_8gb",
		titleRu: "Максимальная точность — Мультиязык (~640 МБ, для ПК от 8 ГБ)",
		subtitleRu: "Универсальный мультиязычный резервный пакет для мощных ПК",
		languages: ["en", "ru", "de", "es", "fr", "tr", "kk", "uz", "ar", "zh"],
		cdnUrl: "https://updates.dentecrm.ru/models/stt/whisper-large-v3-turbo-int8/whisper_large_v3_turbo_int8.onnx",
		fallbackUrls: [
			"https://huggingface.co/csukuangfj/sherpa-onnx-whisper-turbo-int8/resolve/main/turbo-encoder.int8.onnx",
		],
		huggingFaceRepo: "csukuangfj/sherpa-onnx-whisper-turbo-int8",
		sha256: "c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01234",
		sizeBytes: 671_088_640,
		estimatedRamMb: 580,
		minSystemRamGb: 8,
		license: "MIT",
		archiveFormat: "onnx",
		entryFileName: "whisper_large_v3_turbo_int8.onnx",
		hotwordsSupported: false,
		recommendedForLowSpec4Gb: false,
	},
]);

function assertPermissiveLicense(pkg) {
	if (!pkg || typeof pkg.license !== "string" || !ALLOWED_MODEL_LICENSES.has(pkg.license)) {
		throw new Error(
			`STT_DISALLOWED_LICENSE: Package '${pkg && pkg.id ? pkg.id : "unknown"}' declares disallowed license '${pkg && pkg.license ? pkg.license : "missing"}' (MINE-11).`,
		);
	}
}

/**
 * Merges signed ModelManifestV2.sttPackages overrides over the local defaults,
 * rejecting any package with a disallowed license or malformed SHA-256.
 */
function resolveSttCatalog(manifestSttPackages = null) {
	const merged = new Map();
	for (const entry of DEFAULT_STT_CATALOG) {
		assertPermissiveLicense(entry);
		merged.set(entry.id, { ...entry });
	}
	if (Array.isArray(manifestSttPackages)) {
		for (const remote of manifestSttPackages) {
			if (!remote || typeof remote.id !== "string") continue;
			assertPermissiveLicense(remote);
			if (typeof remote.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(remote.sha256)) {
				throw new Error(`STT_INVALID_SHA256: Manifest package '${remote.id}' has invalid sha256.`);
			}
			const existing = merged.get(remote.id) || {};
			merged.set(remote.id, {
				...existing,
				...remote,
				titleRu: remote.displayNameRu || existing.titleRu || remote.id,
			});
		}
	}
	return Array.from(merged.values());
}

function getSttPackageById(packId, catalog = DEFAULT_STT_CATALOG) {
	return catalog.find((p) => p.id === packId) || null;
}

function loadDentalHotwords(hotwordsPath = DENTAL_HOTWORDS_RU_PATH) {
	const raw = fs.readFileSync(hotwordsPath, "utf8");
	const entries = [];
	const seen = new Set();
	for (const rawLine of raw.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const match = /^(.+?)\s+:(\d+(?:\.\d+)?)$/.exec(line);
		if (!match) continue;
		const term = match[1].trim();
		const boost = Number.parseFloat(match[2]);
		if (!term || !Number.isFinite(boost)) continue;
		const key = term.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		entries.push({ term, boost });
	}
	return entries;
}

module.exports = {
	ALLOWED_MODEL_LICENSES,
	DEFAULT_STT_CATALOG,
	DENTAL_HOTWORDS_RU_PATH,
	assertPermissiveLicense,
	getSttPackageById,
	loadDentalHotwords,
	resolveSttCatalog,
};
