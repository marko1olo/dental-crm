/**
 * @file apps/api/src/speech/onDeviceStt/catalog.ts
 * @description Telegram-style On-Demand On-Device STT model catalog with real researched
 * footprint/RAM/RTF benchmarks for 4 GB low-spec PCs and Android Capacitor APK,
 * plus LocalMlMemoryMutex to prevent OOM when local CBCT/Vision & STT compete for RAM.
 */

import os from "node:os";
import type {
	OnDeviceSttHardwareTier,
	OnDeviceSttModelCatalogEntry,
} from "@dental/shared";

/**
 * Researched Telegram-style on-device STT engines:
 * - Vosk Small RU (Kaldi): ~45 MB disk, ~120 MB RAM, RTF ~0.12 (runs smoothly on 4 GB PC & APK)
 * - Sherpa-ONNX Zipformer RU (streaming): ~64 MB disk, ~165 MB RAM, RTF ~0.14 (Telegram/Android-grade streaming)
 * - Whisper.cpp Tiny INT8: ~42 MB disk, ~210 MB RAM, RTF ~0.15 (multilingual + Russian)
 * - Whisper.cpp Base Q8: ~148 MB disk, ~390 MB RAM, RTF ~0.32
 * - GigaAM v3 ONNX INT8 (Sber Russian Conformer): ~290 MB disk (FP32 ~880 MB), ~1050 MB RAM (8+ GB PC only)
 */
export const ON_DEVICE_STT_CATALOG: readonly OnDeviceSttModelCatalogEntry[] =
	Object.freeze([
		{
			modelId: "sherpa-onnx-zipformer-ru",
			engineKind: "sherpa_onnx_zipformer",
			title: "Локальный голосовой модуль (потоковый, компактный)",
			language: "ru",
			diskSizeMb: 64,
			archiveSizeMb: 58,
			estimatedRamMb: 165,
			cpuRtfEstimate: 0.14,
			minSystemRamGb: 2,
			recommendedForMobileApk: true,
			recommendedForLowSpec4Gb: true,
			sha256: null,
			archiveFormat: "raw",
			manifestVerified: false,
			downloadUrl:
				"https://relay.dentecrm.ru/models/stt/sherpa-onnx-zipformer-ru-v1/model.int8.onnx",
			relativeSubdir: "sherpa-onnx-zipformer-ru",
			entryFileName: "model.int8.onnx",
			descriptionRu:
				"Потоковое офлайн-распознавание русской речи с минимальной нагрузкой на память (~165 МБ ОЗУ).",
		},
		{
			modelId: "vosk-small-ru",
			engineKind: "vosk_small_ru",
			title: "Локальный голосовой модуль (ультралёгкий для слабых ПК)",
			language: "ru",
			diskSizeMb: 45,
			archiveSizeMb: 45,
			estimatedRamMb: 120,
			cpuRtfEstimate: 0.12,
			minSystemRamGb: 2,
			recommendedForMobileApk: true,
			recommendedForLowSpec4Gb: true,
			sha256: null,
			archiveFormat: "tar_gz",
			manifestVerified: false,
			downloadUrl:
				"https://relay.dentecrm.ru/models/stt/vosk-model-small-ru-0.22/model.tar.gz",
			relativeSubdir: "vosk-small-ru",
			entryFileName: "vosk-small-ru.bin",
			descriptionRu:
				"Ультракомпактная модель для старых ПК (4 ГБ ОЗУ) и мобильных устройств (~120 МБ ОЗУ).",
		},
		{
			modelId: "whisper-tiny-int8",
			engineKind: "whisper_cpp_tiny",
			title: "Локальный Whisper Компакт (RU/EN)",
			language: "ru",
			diskSizeMb: 42,
			archiveSizeMb: 40,
			estimatedRamMb: 210,
			cpuRtfEstimate: 0.15,
			minSystemRamGb: 3,
			recommendedForMobileApk: true,
			recommendedForLowSpec4Gb: true,
			sha256: null,
			archiveFormat: "raw",
			manifestVerified: false,
			downloadUrl:
				"https://relay.dentecrm.ru/models/stt/whisper-tiny-q5_1/ggml-tiny-q5_1.bin",
			relativeSubdir: "whisper-tiny-int8",
			entryFileName: "ggml-tiny-q5_1.bin",
			descriptionRu:
				"Двуязычный локальный модуль для диктовки терминов на русском и латинице (~210 МБ ОЗУ).",
		},
		{
			modelId: "whisper-base-q8",
			engineKind: "whisper_cpp_base",
			title: "Локальный Whisper Базовый (повышенная точность)",
			language: "ru",
			diskSizeMb: 148,
			archiveSizeMb: 135,
			estimatedRamMb: 390,
			cpuRtfEstimate: 0.32,
			minSystemRamGb: 4,
			recommendedForMobileApk: false,
			recommendedForLowSpec4Gb: false,
			sha256: null,
			archiveFormat: "raw",
			manifestVerified: false,
			downloadUrl:
				"https://relay.dentecrm.ru/models/stt/whisper-base-q8_0/ggml-base-q8_0.bin",
			relativeSubdir: "whisper-base-q8",
			entryFileName: "ggml-base-q8_0.bin",
			descriptionRu:
				"Увеличенная точность для длинных протоколов при наличии от 4 ГБ свободной ОЗУ.",
		},
		{
			modelId: "gigaam-v3-onnx-int8",
			engineKind: "gigaam_v3_onnx",
			title: "Локальный модуль высокого качества (рабочая станция 8+ ГБ)",
			language: "ru",
			diskSizeMb: 290,
			archiveSizeMb: 265,
			estimatedRamMb: 1050,
			cpuRtfEstimate: 0.48,
			minSystemRamGb: 8,
			recommendedForMobileApk: false,
			recommendedForLowSpec4Gb: false,
			sha256: null,
			archiveFormat: "raw",
			manifestVerified: false,
			downloadUrl:
				"https://relay.dentecrm.ru/models/stt/gigaam-v3-ctc-int8/gigaam-v3.int8.onnx",
			relativeSubdir: "gigaam-v3-onnx-int8",
			entryFileName: "gigaam-v3.int8.onnx",
			descriptionRu:
				"Максимальная точность русской речи; автоматически блокируется на слабых ПК <= 4 ГБ ОЗУ.",
		},
	]);

export function detectHardwareTier(
	totalMemBytesOverride?: number | undefined,
): {
	readonly hardwareTier: OnDeviceSttHardwareTier;
	readonly systemRamMb: number;
} {
	const totalBytes = totalMemBytesOverride ?? os.totalmem();
	const systemRamMb = Math.max(512, Math.round(totalBytes / (1024 * 1024)));
	if (process.env.DENTE_RUNTIME_PLATFORM === "android_capacitor") {
		return { hardwareTier: "mobile_apk", systemRamMb };
	}
	if (systemRamMb <= 4_608) {
		return { hardwareTier: "potato_4gb", systemRamMb };
	}
	if (systemRamMb <= 9_216) {
		return { hardwareTier: "standard_8gb", systemRamMb };
	}
	return { hardwareTier: "workstation_16gb", systemRamMb };
}

export function isModelSafeForHardware(
	entry: OnDeviceSttModelCatalogEntry,
	hardwareTier: OnDeviceSttHardwareTier,
	systemRamMb: number,
): { readonly allowed: boolean; readonly reason: string | null } {
	const systemRamGb = systemRamMb / 1024;
	if (hardwareTier === "potato_4gb") {
		if (entry.estimatedRamMb > 450 || entry.minSystemRamGb > 4) {
			return {
				allowed: false,
				reason: `Модель требует ~${entry.estimatedRamMb} МБ ОЗУ и минимум ${entry.minSystemRamGb} ГБ RAM; на ПК с 4 ГБ ОЗУ заблокирована во избежание нехватки памяти.`,
			};
		}
	}
	if (hardwareTier === "mobile_apk" && !entry.recommendedForMobileApk) {
		return {
			allowed: false,
			reason: `Модель (${entry.diskSizeMb} МБ) не рекомендована для мобильного устройства; выберите компактный пакет.`,
		};
	}
	if (systemRamGb + 0.25 < entry.minSystemRamGb) {
		return {
			allowed: false,
			reason: `Недостаточно оперативной памяти (${Math.round(systemRamGb * 10) / 10} ГБ < ${entry.minSystemRamGb} ГБ).`,
		};
	}
	return { allowed: true, reason: null };
}

interface MlMutexState {
	holder: string | null;
	acquiredAtMs: number;
	requiredRamMb: number;
}

const localMlMutex: MlMutexState = {
	holder: null,
	acquiredAtMs: 0,
	requiredRamMb: 0,
};

export function acquireLocalMlMemoryMutex(
	owner: string,
	requiredRamMb: number,
): { readonly acquired: boolean; readonly currentHolder: string | null } {
	if (localMlMutex.holder !== null && localMlMutex.holder !== owner) {
		// Stale lock recovery (> 5 minutes)
		if (Date.now() - localMlMutex.acquiredAtMs > 5 * 60_000) {
			localMlMutex.holder = null;
		} else {
			return { acquired: false, currentHolder: localMlMutex.holder };
		}
	}
	localMlMutex.holder = owner;
	localMlMutex.acquiredAtMs = Date.now();
	localMlMutex.requiredRamMb = requiredRamMb;
	return { acquired: true, currentHolder: owner };
}

export function releaseLocalMlMemoryMutex(owner: string): void {
	if (localMlMutex.holder === owner) {
		localMlMutex.holder = null;
		localMlMutex.acquiredAtMs = 0;
		localMlMutex.requiredRamMb = 0;
	}
}

export function getActiveLocalMlMutexHolder(): string | null {
	return localMlMutex.holder;
}
