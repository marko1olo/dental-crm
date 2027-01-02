/**
 * @file packages/shared/src/ai/modelManifestContracts.ts
 * @description Shared contracts for live dynamic ModelManifestV2 online sync,
 * Ed25519 anti-rollback verification, clock-skew correction (MINE-24),
 * sealed key relay invariants, and honest per-model availability reporting.
 */

import { z } from "zod";

export const MODEL_ROUTE_SLOT_KINDS = [
	"chairside_fast",
	"clinical_reasoning",
	"clinical_vision",
	"flagship_vision_critic",
	"photo_triage_vision",
	"rf_chairside_fast",
	"rf_clinical_vision",
	"stt_cloud_live",
	"stt_local_on_device",
	"tts_cloud",
	"stt_live_translate",
] as const;

export const modelRouteSlotKindSchema = z.enum(MODEL_ROUTE_SLOT_KINDS);
export type ModelRouteSlotKind = z.infer<typeof modelRouteSlotKindSchema>;

export const MODEL_AVAILABILITY_STATUSES = [
	"ready",
	"degraded",
	"unavailable",
	"offline_cached",
] as const;

export const modelAvailabilityStatusSchema = z.enum(MODEL_AVAILABILITY_STATUSES);
export type ModelAvailabilityStatus = z.infer<
	typeof modelAvailabilityStatusSchema
>;

export const MODEL_UNAVAILABLE_REASONS = [
	"none",
	"offline",
	"deprecated_404_410",
	"rate_limited_429",
	"quota_exhausted_402",
	"key_invalid_401",
	"provider_5xx",
	"rf_only_blocked",
	"signature_invalid",
	"rollback_blocked",
	"endpoint_blocked",
	"not_downloaded",
] as const;

export const modelUnavailableReasonSchema = z.enum(MODEL_UNAVAILABLE_REASONS);
export type ModelUnavailableReason = z.infer<
	typeof modelUnavailableReasonSchema
>;

export const MODEL_SYNC_SOURCES = [
	"remote_network",
	"disk_cache",
	"seed_fallback",
] as const;

export const modelManifestSyncSourceSchema = z.enum(MODEL_SYNC_SOURCES);
export type ModelManifestSyncSource = z.infer<
	typeof modelManifestSyncSourceSchema
>;

export const modelAvailabilityEntrySchema = z
	.object({
		slot: modelRouteSlotKindSchema,
		modelId: z.string().min(1).max(160),
		provider: z.string().min(1).max(80),
		status: modelAvailabilityStatusSchema,
		reason: modelUnavailableReasonSchema,
		httpStatus: z.number().int().min(100).max(599).nullable(),
		lastCheckedAt: z.string().nullable(),
		lastSuccessAt: z.string().nullable(),
		consecutiveFailures: z.number().int().nonnegative(),
		coolingDownUntil: z.string().nullable(),
		fallbackActive: z.boolean(),
		fallbackModelId: z.string().min(1).max(160).nullable(),
		endpointHost: z.string().max(256).nullable(),
		userMessageRu: z.string().min(1).max(400),
		adminDetail: z.string().max(800).nullable(),
	})
	.strict();

export type ModelAvailabilityEntry = z.infer<
	typeof modelAvailabilityEntrySchema
>;

export const modelEndpointDescriptorSchema = z
	.object({
		id: z.string().min(1).max(80),
		baseUrl: z.string().url().max(500),
		rfCompliant: z.boolean(),
		requiresSealedRelay: z.boolean(),
		region: z.enum(["rf", "global", "local"]),
	})
	.strict();

export type ModelEndpointDescriptor = z.infer<
	typeof modelEndpointDescriptorSchema
>;

export const modelAvailabilitySummarySchema = z
	.object({
		manifestVersion: z.string().min(1).max(64),
		manifestSeq: z.number().int().nonnegative(),
		manifestUpdatedAt: z.string().min(1).max(80),
		lastSyncedAt: z.string().nullable(),
		syncSource: modelManifestSyncSourceSchema,
		onlineState: z.enum(["online", "offline", "degraded"]),
		clockOffsetMs: z.number().int(),
		signatureVerified: z.boolean(),
		sealedKeysConfigured: z.boolean(),
		byokKeysConfigured: z.boolean(),
		sealedRelayBaseUrl: z.string().min(1).max(500),
		rfRelayBaseUrl: z.string().min(1).max(500),
		endpoints: z.array(modelEndpointDescriptorSchema),
		activeSlots: z.array(modelAvailabilityEntrySchema),
		unavailableModels: z.array(modelAvailabilityEntrySchema),
		warnings: z.array(z.string()),
	})
	.strict();

export type ModelAvailabilitySummary = z.infer<
	typeof modelAvailabilitySummarySchema
>;

export const modelManifestSyncRequestSchema = z
	.object({
		force: z.boolean().default(false),
		trigger: z
			.enum([
				"startup",
				"network_reconnect",
				"ttl_expired",
				"manual",
				"desktop_watcher",
			])
			.default("manual"),
		manifestEndpointUrl: z.string().url().max(500).optional(),
	})
	.strict();

export type ModelManifestSyncRequest = z.infer<
	typeof modelManifestSyncRequestSchema
>;

export const modelManifestSyncResultSchema = z
	.object({
		synced: z.boolean(),
		source: modelManifestSyncSourceSchema,
		trigger: z.enum([
			"startup",
			"network_reconnect",
			"ttl_expired",
			"manual",
			"desktop_watcher",
		]),
		manifestSeq: z.number().int().nonnegative(),
		previousSeq: z.number().int().nonnegative(),
		signatureVerified: z.boolean(),
		antiRollbackPassed: z.boolean(),
		clockOffsetMs: z.number().int(),
		modelsUpdated: z.number().int().nonnegative(),
		diskPersisted: z.boolean().optional(),
		warnings: z.array(z.string().max(400)).optional(),
		errorCode: z.string().max(120).nullable(),
		errorMessage: z.string().max(600).nullable(),
		summary: modelAvailabilitySummarySchema,
	})
	.strict();

export type ModelManifestSyncResult = z.infer<
	typeof modelManifestSyncResultSchema
>;
