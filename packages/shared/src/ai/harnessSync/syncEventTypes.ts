/**
 * @file packages/shared/src/ai/harnessSync/syncEventTypes.ts
 * @description Zod + TypeScript wire contracts for cross-device Copilot event log sync
 * (Browser <-> Mobile APK/PWA <-> Desktop Electron) and 3-env runtime parity.
 *
 * Reuses existing SSOT primitives: HLC (sync/hlc.ts), UUIDv7 (sync/hashing.ts),
 * outbox schema version (sync/outboxEnvelope.ts), and TaskPlan (ai/taskPlanTracker.ts).
 */

import { z } from "zod";
import { generateUuidV7, isUuidV7 } from "../../sync/hashing.js";
import { parseHlcTimestamp } from "../../sync/hlc.js";
import { CURRENT_OUTBOX_SCHEMA_VERSION } from "../../sync/outboxEnvelope.js";
import { taskPlanSchema } from "../taskPlanTracker.js";

export const RUNTIME_MODES = [
	"web_browser",
	"desktop_native",
	"android_capacitor",
] as const;

export const runtimeModeSchema = z.enum(RUNTIME_MODES);
export type RuntimeMode = z.infer<typeof runtimeModeSchema>;

/**
 * Normalizes legacy frontend runtime aliases (`chairside_tablet`, `mobile_tablet`)
 * into the canonical 3-environment contract. Unknown inputs fail safe to `web_browser`.
 */
export function normalizeLegacyRuntimeMode(raw: unknown): RuntimeMode {
	if (typeof raw !== "string") return "web_browser";
	const normalized = raw.trim().toLowerCase();
	if (normalized === "desktop_native") return "desktop_native";
	if (
		normalized === "android_capacitor" ||
		normalized === "chairside_tablet" ||
		normalized === "mobile_tablet"
	) {
		return "android_capacitor";
	}
	return "web_browser";
}

export const SESSION_RUN_STATUSES = [
	"idle",
	"running",
	"awaiting_confirmation",
	"cancelled",
	"failed",
] as const;

export const sessionRunStatusSchema = z.enum(SESSION_RUN_STATUSES);
export type SessionRunStatus = z.infer<typeof sessionRunStatusSchema>;

export const COPILOT_TRUST_LEVELS = [
	"confirm_all",
	"balanced",
	"autonomous",
] as const;

export const copilotTrustLevelSchema = z.enum(COPILOT_TRUST_LEVELS);
export type CopilotTrustLevel = z.infer<typeof copilotTrustLevelSchema>;

export const COPILOT_INTERACTION_MODES = ["agent", "chat"] as const;
export const copilotInteractionModeSchema = z.enum(COPILOT_INTERACTION_MODES);
export type CopilotInteractionMode = z.infer<typeof copilotInteractionModeSchema>;

export const COPILOT_SYNC_EVENT_TYPES = [
	"user_message",
	"assistant_message",
	"tool_call",
	"tool_result",
	"step_note",
	"turn_summary",
	"confirmation_requested",
	"confirmation_resolved",
	"plan_updated",
	"run_started",
	"run_stopped",
	"run_finished",
	"summary_checkpoint",
	"draft_saved",
	"session_meta",
] as const;

export const copilotSyncEventTypeSchema = z.enum(COPILOT_SYNC_EVENT_TYPES);
export type CopilotSyncEventType = z.infer<typeof copilotSyncEventTypeSchema>;

export const agentStepOutcomeDiffSchema = z
	.object({
		before: z.string().max(240).optional(),
		after: z.string().max(240).optional(),
	})
	.strict();

export const agentStepOutcomeDeepLinkSchema = z
	.object({
		label: z.string().min(1).max(80),
		target: z.string().min(1).max(160),
	})
	.strict();

export const agentStepOutcomeSchema = z
	.object({
		status: z.enum(["done", "awaiting_confirm", "error"]),
		whatDoneRu: z.string().min(1).max(240),
		chips: z.array(z.string().min(1).max(80)).max(8).optional(),
		diff: agentStepOutcomeDiffSchema.optional(),
		warnings: z.array(z.string().min(1).max(240)).max(5).optional(),
		sources: z.array(z.string().min(1).max(80)).max(6).optional(),
		priceBasisRu: z.string().min(1).max(180).optional(),
		deepLink: agentStepOutcomeDeepLinkSchema.optional(),
	})
	.strict();

export interface AgentStepOutcome {
	readonly status: "done" | "awaiting_confirm" | "error";
	readonly whatDoneRu: string;
	readonly chips?: readonly string[] | undefined;
	readonly diff?: {
		readonly before?: string | undefined;
		readonly after?: string | undefined;
	} | undefined;
	readonly warnings?: readonly string[] | undefined;
	readonly sources?: readonly string[] | undefined;
	readonly priceBasisRu?: string | undefined;
	readonly deepLink?: {
		readonly label: string;
		readonly target: string;
	} | undefined;
}

export const agentTurnSummarySchema = z
	.object({
		findings: z.array(z.string().min(1).max(280)).max(6).optional(),
		results: z.array(z.string().min(1).max(280)).max(6).optional(),
		attention: z.array(z.string().min(1).max(280)).max(6).optional(),
		sources: z.array(z.string().min(1).max(80)).max(8).optional(),
		nextSteps: z.array(z.string().min(1).max(160)).max(5).optional(),
	})
	.strict();

export interface AgentTurnSummary {
	readonly findings?: readonly string[] | undefined;
	readonly results?: readonly string[] | undefined;
	readonly attention?: readonly string[] | undefined;
	readonly sources?: readonly string[] | undefined;
	readonly nextSteps?: readonly string[] | undefined;
}

export const hlcTimestampStringSchema = z
	.string()
	.min(5)
	.max(180)
	.refine((raw) => parseHlcTimestamp(raw) !== null, {
		message: "Expected HLC format H<physicalMs>:<logical>@<nodeId>",
	});

export const uuidV7StringSchema = z
	.string()
	.refine((raw) => isUuidV7(raw), {
		message: "Expected RFC 9562 UUIDv7 identifier",
	});

export const nonNegativeSafeIntSchema = z
	.number()
	.int()
	.min(0)
	.max(Number.MAX_SAFE_INTEGER);

/**
 * Generates a monotonic UUIDv7 for offline outbox `clientMutationId` / `Idempotency-Key`.
 */
export function createClientEventMutationId(timestampMs?: number): string {
	return generateUuidV7(timestampMs);
}

export const tokenUsageMetaSchema = z
	.object({
		promptTokens: nonNegativeSafeIntSchema,
		cachedPromptTokens: nonNegativeSafeIntSchema.default(0),
		cacheWriteTokens: nonNegativeSafeIntSchema.default(0),
		completionTokens: nonNegativeSafeIntSchema,
		reasoningTokens: nonNegativeSafeIntSchema.default(0),
		costMicroUsd: nonNegativeSafeIntSchema.default(0),
		modelId: z.string().min(1).max(160).optional(),
		reasoningIncludedInCompletion: z.boolean().default(true),
	})
	.strict();

export type TokenUsageMeta = z.infer<typeof tokenUsageMetaSchema>;

export const draftLwwPayloadSchema = z
	.object({
		text: z.string().max(100_000),
		dictationTranscript: z.string().max(100_000).optional(),
		activeTooth: z
			.number()
			.int()
			.refine((n) => (n >= 11 && n <= 48) || (n >= 51 && n <= 85), {
				message: "Tooth number must follow FDI notation (11-48 or 51-85)",
			})
			.nullable()
			.optional(),
		activeVisitId: z.string().uuid().nullable().optional(),
		soapPatch: z.record(z.string(), z.string()).optional(),
		updatedAtIso: z.string().min(1),
		deviceId: z.string().min(1).max(128),
		hlcTs: hlcTimestampStringSchema,
		cleared: z.boolean().optional(),
	})
	.strict();

export type DraftLwwPayload = z.infer<typeof draftLwwPayloadSchema>;

export const devicePresenceSchema = z
	.object({
		deviceId: z.string().min(1).max(128),
		runtimeMode: runtimeModeSchema,
		userId: z.string().uuid().optional(),
		connectedAtIso: z.string().min(1),
		lastHeartbeatAtIso: z.string().min(1),
		activeView: z.string().max(160).optional(),
	})
	.strict();

export type DevicePresence = z.infer<typeof devicePresenceSchema>;

export const stopRunCommandSchema = z
	.object({
		sessionId: z.string().uuid(),
		runId: z.string().uuid(),
		requestedByDeviceId: z.string().min(1).max(128),
		requestedByUserId: z.string().uuid().optional(),
		reason: z.string().max(400).optional(),
		hlcTs: hlcTimestampStringSchema,
		clientMutationId: uuidV7StringSchema,
	})
	.strict();

export type StopRunCommand = z.infer<typeof stopRunCommandSchema>;

export const pendingConfirmationStatusSchema = z.enum([
	"pending",
	"confirmed",
	"rejected",
	"expired",
]);
export type PendingConfirmationStatus = z.infer<typeof pendingConfirmationStatusSchema>;

export const pendingConfirmationStateSchema = z
	.object({
		callId: z.string().min(1).max(160),
		toolName: z.string().min(1).max(160),
		args: z.record(z.string(), z.unknown()).default({}),
		descriptionRu: z.string().max(1_000).optional(),
		runId: z.string().uuid().optional(),
		status: pendingConfirmationStatusSchema,
		requestedByDeviceId: z.string().min(1).max(128),
		resolvedByDeviceId: z.string().min(1).max(128).optional(),
		resolvedAtIso: z.string().min(1).optional(),
		rejectionReason: z.string().max(500).optional(),
		tainted: z.boolean().default(false),
	})
	.strict();

export type PendingConfirmationState = z.infer<typeof pendingConfirmationStateSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// 13 Discriminated Event Variants for `copilot_event_log`
// ─────────────────────────────────────────────────────────────────────────────

const baseEventFields = {
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	sessionId: z.string().uuid(),
	seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
	deviceId: z.string().min(1).max(128),
	runtimeMode: runtimeModeSchema,
	clientMutationId: uuidV7StringSchema.optional(),
	hlcTs: hlcTimestampStringSchema,
	runId: z.string().uuid().optional(),
	createdAtIso: z.string().min(1),
	schemaVersion: z.number().int().min(1).default(CURRENT_OUTBOX_SCHEMA_VERSION),
	taintedLabels: z.array(z.string().min(1).max(120)).default([]),
	usage: tokenUsageMetaSchema.optional(),
};

export const copilotUserMessageEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("user_message"),
		payload: z
			.object({
				content: z.string().max(100_000),
				source: z.enum(["text", "voice", "system_trigger"]).default("text"),
				patientId: z.string().uuid().nullable().optional(),
			})
			.strict(),
	})
	.strict();

export const copilotAssistantMessageEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("assistant_message"),
		payload: z
			.object({
				content: z.string().max(200_000),
				modelId: z.string().max(160).optional(),
				finishReason: z.string().max(64).optional(),
				turnSummary: agentTurnSummarySchema.optional(),
			})
			.strict(),
	})
	.strict();

export const copilotToolCallEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("tool_call"),
		payload: z
			.object({
				callId: z.string().min(1).max(160),
				toolName: z.string().min(1).max(160),
				domain: z.string().max(80).optional(),
				action: z.string().max(80).optional(),
				narrationRu: z.string().max(240).optional(),
				args: z.record(z.string(), z.unknown()).default({}),
			})
			.strict(),
	})
	.strict();

export const copilotToolResultEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("tool_result"),
		payload: z
			.object({
				callId: z.string().min(1).max(160),
				toolName: z.string().min(1).max(160),
				ok: z.boolean(),
				summary: z.string().max(100_000).optional(),
				errorCode: z.string().max(120).optional(),
				stepOutcome: agentStepOutcomeSchema.optional(),
				untrusted: z.boolean().default(false),
				taintedLabels: z.array(z.string().min(1).max(120)).default([]),
				compacted: z.boolean().optional(),
			})
			.strict(),
	})
	.strict();

export const copilotStepNoteEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("step_note"),
		payload: z
			.object({
				text: z.string().min(1).max(300),
				iteration: nonNegativeSafeIntSchema.default(1),
			})
			.strict(),
	})
	.strict();

export const copilotTurnSummaryEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("turn_summary"),
		payload: agentTurnSummarySchema,
	})
	.strict();

export const copilotConfirmationRequestedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("confirmation_requested"),
		payload: z
			.object({
				callId: z.string().min(1).max(160),
				toolName: z.string().min(1).max(160),
				args: z.record(z.string(), z.unknown()).default({}),
				descriptionRu: z.string().max(1_000).optional(),
				tainted: z.boolean().default(false),
			})
			.strict(),
	})
	.strict();

export const copilotConfirmationResolvedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("confirmation_resolved"),
		payload: z
			.object({
				callId: z.string().min(1).max(160),
				decision: z.enum(["confirmed", "rejected", "expired"]),
				rejectionReason: z.string().max(500).optional(),
			})
			.strict(),
	})
	.strict();

export const copilotPlanUpdatedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("plan_updated"),
		payload: z
			.object({
				plan: taskPlanSchema,
			})
			.strict(),
	})
	.strict();

export const copilotRunStartedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("run_started"),
		runId: z.string().uuid(),
		payload: z
			.object({
				runId: z.string().uuid(),
				modelId: z.string().max(160).optional(),
				interactionMode: copilotInteractionModeSchema.optional(),
			})
			.strict(),
	})
	.strict();

export const copilotRunStoppedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("run_stopped"),
		runId: z.string().uuid(),
		payload: z
			.object({
				runId: z.string().uuid(),
				requestedByDeviceId: z.string().min(1).max(128),
				reason: z.string().max(400).optional(),
			})
			.strict(),
	})
	.strict();

export const copilotRunFinishedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("run_finished"),
		runId: z.string().uuid(),
		payload: z
			.object({
				runId: z.string().uuid(),
				status: z.enum(["completed", "failed", "cancelled"]),
				errorCode: z.string().max(120).optional(),
				errorMessage: z.string().max(1_000).optional(),
				toolCallsCount: nonNegativeSafeIntSchema.default(0),
				iterations: nonNegativeSafeIntSchema.default(0),
			})
			.strict(),
	})
	.strict();

export const copilotSummaryCheckpointEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("summary_checkpoint"),
		payload: z
			.object({
				summary: z.string().max(100_000),
				throughSeq: nonNegativeSafeIntSchema,
				compactedEventsCount: nonNegativeSafeIntSchema.default(0),
			})
			.strict(),
	})
	.strict();

export const copilotDraftSavedEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("draft_saved"),
		payload: draftLwwPayloadSchema,
	})
	.strict();

export const copilotSessionMetaEventSchema = z
	.object({
		...baseEventFields,
		eventType: z.literal("session_meta"),
		payload: z
			.object({
				title: z.string().max(300).optional(),
				pinned: z.boolean().optional(),
				archivedAtIso: z.string().min(1).nullable().optional(),
				deletedAtIso: z.string().min(1).nullable().optional(),
				tombstoned: z.boolean().optional(),
				trustLevel: copilotTrustLevelSchema.optional(),
				interactionMode: copilotInteractionModeSchema.optional(),
				activeTooth: z
					.number()
					.int()
					.refine((n) => (n >= 11 && n <= 48) || (n >= 51 && n <= 85), {
						message: "Tooth number must follow FDI notation (11-48 or 51-85)",
					})
					.nullable()
					.optional(),
				activeVisitId: z.string().uuid().nullable().optional(),
				activeView: z.string().max(160).nullable().optional(),
				/**
				 * Explicitly kept in schema so callers attempting to send `taintedLabels: []`
				 * are validated and deterministically union-merged (never clearing existing taint).
				 */
				taintedLabels: z.array(z.string().min(1).max(120)).optional(),
			})
			.strict(),
	})
	.strict();

export const copilotSyncEventSchema = z.discriminatedUnion("eventType", [
	copilotUserMessageEventSchema,
	copilotAssistantMessageEventSchema,
	copilotToolCallEventSchema,
	copilotToolResultEventSchema,
	copilotStepNoteEventSchema,
	copilotTurnSummaryEventSchema,
	copilotConfirmationRequestedEventSchema,
	copilotConfirmationResolvedEventSchema,
	copilotPlanUpdatedEventSchema,
	copilotRunStartedEventSchema,
	copilotRunStoppedEventSchema,
	copilotRunFinishedEventSchema,
	copilotSummaryCheckpointEventSchema,
	copilotDraftSavedEventSchema,
	copilotSessionMetaEventSchema,
]);

export type CopilotSyncEvent = z.infer<typeof copilotSyncEventSchema>;

export const deltaSyncRequestSchema = z
	.object({
		sessionId: z.string().uuid(),
		afterSeq: nonNegativeSafeIntSchema.default(0),
		limit: z.number().int().min(1).max(500).default(200),
		deviceId: z.string().min(1).max(128),
	})
	.strict();

export type DeltaSyncRequest = z.infer<typeof deltaSyncRequestSchema>;

export const deltaSyncResponseSchema = z
	.object({
		sessionId: z.string().uuid(),
		events: z.array(copilotSyncEventSchema),
		latestSeq: nonNegativeSafeIntSchema,
		hasMore: z.boolean(),
		nextAfterSeq: nonNegativeSafeIntSchema,
		tombstoned: z.boolean().default(false),
		tombstoneHlcTs: hlcTimestampStringSchema.optional(),
		serverTimeIso: z.string().min(1),
	})
	.strict();

export type DeltaSyncResponse = z.infer<typeof deltaSyncResponseSchema>;
