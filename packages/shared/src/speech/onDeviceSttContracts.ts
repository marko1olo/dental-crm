/**
 * @file packages/shared/src/speech/onDeviceSttContracts.ts
 * @description Telegram-style On-Demand On-Device STT model catalog, SHA-256 verification,
 * hardware/RAM cap guards (4 GB potato tier & Android Capacitor APK), and local status contracts.
 */

import { z } from "zod";

export const ON_DEVICE_STT_ENGINES = [
	"sherpa_onnx_zipformer",
	"whisper_cpp_tiny",
	"whisper_cpp_base",
	"vosk_small_ru",
	"gigaam_v3_onnx",
] as const;

export const onDeviceSttEngineKindSchema = z.enum(ON_DEVICE_STT_ENGINES);
export type OnDeviceSttEngineKind = z.infer<
	typeof onDeviceSttEngineKindSchema
>;

export const ON_DEVICE_STT_HARDWARE_TIERS = [
	"potato_4gb",
	"standard_8gb",
	"workstation_16gb",
	"mobile_apk",
] as const;

export const onDeviceSttHardwareTierSchema = z.enum(
	ON_DEVICE_STT_HARDWARE_TIERS,
);
export type OnDeviceSttHardwareTier = z.infer<
	typeof onDeviceSttHardwareTierSchema
>;

export const ON_DEVICE_STT_MODEL_STATUSES = [
	"not_downloaded",
	"downloading",
	"verifying",
	"ready",
	"corrupted",
	"paused_low_ram",
	"unsupported_device",
] as const;

export const onDeviceSttModelStatusSchema = z.enum(
	ON_DEVICE_STT_MODEL_STATUSES,
);
export type OnDeviceSttModelStatus = z.infer<
	typeof onDeviceSttModelStatusSchema
>;

export const onDeviceSttModelCatalogEntrySchema = z
	.object({
		modelId: z.string().min(1).max(120),
		engineKind: onDeviceSttEngineKindSchema,
		title: z.string().min(1).max(160),
		language: z.string().min(2).max(16),
		diskSizeMb: z.number().positive(),
		archiveSizeMb: z.number().positive(),
		estimatedRamMb: z.number().positive(),
		cpuRtfEstimate: z.number().positive(),
		minSystemRamGb: z.number().positive(),
		recommendedForMobileApk: z.boolean(),
		recommendedForLowSpec4Gb: z.boolean(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/i).nullable(),
		archiveFormat: z.enum(["raw", "tar_gz", "zip"]).default("raw"),
		manifestVerified: z.boolean().default(false),
		downloadUrl: z.string().url().max(600),
		relativeSubdir: z.string().min(1).max(120),
		entryFileName: z.string().min(1).max(120),
		descriptionRu: z.string().min(1).max(400),
	})
	.strict();

export type OnDeviceSttModelCatalogEntry = z.infer<
	typeof onDeviceSttModelCatalogEntrySchema
>;

export const onDeviceSttModelRuntimeStateSchema = z
	.object({
		modelId: z.string().min(1).max(120),
		engineKind: onDeviceSttEngineKindSchema,
		title: z.string().min(1).max(160),
		language: z.string().min(2).max(16),
		diskSizeMb: z.number().positive(),
		archiveSizeMb: z.number().positive(),
		estimatedRamMb: z.number().positive(),
		cpuRtfEstimate: z.number().positive(),
		minSystemRamGb: z.number().positive(),
		recommendedForMobileApk: z.boolean(),
		recommendedForLowSpec4Gb: z.boolean(),
		status: onDeviceSttModelStatusSchema,
		downloadedBytes: z.number().int().nonnegative(),
		totalBytes: z.number().int().nonnegative(),
		progressPct: z.number().min(0).max(100),
		localPath: z.string().nullable(),
		verifiedSha256: z.string().nullable(),
		binaryAvailable: z.boolean(),
		binaryPath: z.string().nullable(),
		errorMessage: z.string().nullable(),
		lastUsedAt: z.string().nullable(),
	})
	.strict();

export type OnDeviceSttModelRuntimeState = z.infer<
	typeof onDeviceSttModelRuntimeStateSchema
>;

export const onDeviceSttDownloadRequestSchema = z
	.object({
		modelId: z.string().min(1).max(120),
		forceRedownload: z.boolean().default(false),
	})
	.strict();

export type OnDeviceSttDownloadRequest = z.infer<
	typeof onDeviceSttDownloadRequestSchema
>;

export const onDeviceSttStatusResponseSchema = z
	.object({
		storageRootPath: z.string().min(1).max(500),
		excludedFromBackup: z.boolean(),
		hardwareTier: onDeviceSttHardwareTierSchema,
		systemRamMb: z.number().int().positive(),
		activeMutexHolder: z.string().nullable(),
		readyEngineCount: z.number().int().nonnegative(),
		models: z.array(onDeviceSttModelRuntimeStateSchema),
		warnings: z.array(z.string()),
	})
	.strict();

export type OnDeviceSttStatusResponse = z.infer<
	typeof onDeviceSttStatusResponseSchema
>;
