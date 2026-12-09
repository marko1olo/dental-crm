/**
 * packages/shared/src/sync/outboxEnvelope.ts
 *
 * Outbox Schema Evolution Contract (BE-01 / P0-4).
 *
 * Every mutation enqueued in the client offline queue (`dente_clinic_outbox_v1`) carries:
 * - `payloadSchemaVersion` (defaults to 1 for legacy tablets from pre-upgrade builds)
 * - `clientAppVersion` (semver string of the client that produced the mutation)
 * - `baseEntityVersion` (optimistic row version at the moment the doctor made the offline edit)
 *
 * On the server, `outboxUpcasterRegistry` upgrades legacy `v1 -> v2 -> ...` payloads BEFORE
 * running `.strict()` Zod validation so overnight `.exe` / API upgrades never brick offline queues.
 */

import { z } from "zod";
import {
	type SyncMutationEntityKind,
	syncMutationActionSchema,
	syncMutationEntityKindSchema,
} from "./types.js";

export const LEGACY_OUTBOX_SCHEMA_VERSION = 1;
export const CURRENT_OUTBOX_SCHEMA_VERSION = 2;
export const DENTE_OUTBOX_CLIENT_APP_VERSION = "2.5.0";

export const OUTBOX_ENTITY_SCHEMA_VERSIONS: Readonly<Record<SyncMutationEntityKind, number>> =
	Object.freeze({
		patient: CURRENT_OUTBOX_SCHEMA_VERSION,
		visit: CURRENT_OUTBOX_SCHEMA_VERSION,
		visit_diary: CURRENT_OUTBOX_SCHEMA_VERSION,
		payment: CURRENT_OUTBOX_SCHEMA_VERSION,
		patient_invoice: CURRENT_OUTBOX_SCHEMA_VERSION,
		appointment: CURRENT_OUTBOX_SCHEMA_VERSION,
		treatment_item: CURRENT_OUTBOX_SCHEMA_VERSION,
		clinical_task: CURRENT_OUTBOX_SCHEMA_VERSION,
		odontogram_state: CURRENT_OUTBOX_SCHEMA_VERSION,
		patient_administrative_profile: CURRENT_OUTBOX_SCHEMA_VERSION,
	});

export const outboxEnvelopeMetadataSchema = z
	.object({
		payloadSchemaVersion: z.number().int().positive().max(1000).default(LEGACY_OUTBOX_SCHEMA_VERSION),
		clientAppVersion: z.string().min(1).max(64).optional(),
		baseEntityVersion: z.number().int().nonnegative().optional(),
	})
	.strict();

export type OutboxEnvelopeMetadata = z.infer<typeof outboxEnvelopeMetadataSchema>;

export const outboxMutationEnvelopeV2Schema = z
	.object({
		mutationId: z.string().min(1).max(128),
		payloadSchemaVersion: z.number().int().positive().max(1000),
		clientAppVersion: z.string().min(1).max(64),
		entityType: syncMutationEntityKindSchema,
		entityId: z.string().min(1).max(128),
		action: syncMutationActionSchema.default("update"),
		baseEntityVersion: z.number().int().nonnegative().optional(),
		patchFields: z.record(z.string(), z.unknown()),
		idempotencyKey: z.string().min(1).max(256),
	})
	.strict();

export type OutboxMutationEnvelopeV2 = z.infer<typeof outboxMutationEnvelopeV2Schema>;

export const outboxQuarantineRecordSchema = z
	.object({
		mutationId: z.string().min(1).max(128),
		entityKind: syncMutationEntityKindSchema,
		entityId: z.string().min(1).max(128),
		payloadSchemaVersion: z.number().int().positive(),
		clientAppVersion: z.string().optional(),
		reasonCode: z.string().min(1).max(128),
		errorMessage: z.string().min(1),
		quarantinedAtIso: z.string().min(1),
		originalPayload: z.record(z.string(), z.unknown()),
	})
	.strict();

export type OutboxQuarantineRecord = z.infer<typeof outboxQuarantineRecordSchema>;

/**
 * Returns the current target payload schema version for a given entity kind or legacy client entity type.
 */
export function getCurrentOutboxSchemaVersion(entityKindOrType?: string | null): number {
	if (!entityKindOrType) {
		return CURRENT_OUTBOX_SCHEMA_VERSION;
	}
	const parsed = syncMutationEntityKindSchema.safeParse(entityKindOrType);
	if (parsed.success) {
		return OUTBOX_ENTITY_SCHEMA_VERSIONS[parsed.data];
	}
	return CURRENT_OUTBOX_SCHEMA_VERSION;
}

/**
 * Safely resolves the incoming payloadSchemaVersion; legacy clients that omitted the field
 * are deterministically treated as `LEGACY_OUTBOX_SCHEMA_VERSION` (1).
 */
export function resolveEnvelopeSchemaVersion(envelope: {
	readonly payloadSchemaVersion?: number | undefined;
}): number {
	const raw = envelope.payloadSchemaVersion;
	if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1) {
		return raw;
	}
	return LEGACY_OUTBOX_SCHEMA_VERSION;
}

/**
 * Resolves the optimistic concurrency base entity version across v2 (`baseEntityVersion`)
 * and legacy v1 (`baseVersion`) envelope shapes.
 */
export function resolveBaseEntityVersion(envelope: {
	readonly baseEntityVersion?: number | undefined;
	readonly baseVersion?: number | undefined;
}): number | undefined {
	if (
		typeof envelope.baseEntityVersion === "number" &&
		Number.isInteger(envelope.baseEntityVersion) &&
		envelope.baseEntityVersion >= 0
	) {
		return envelope.baseEntityVersion;
	}
	if (
		typeof envelope.baseVersion === "number" &&
		Number.isInteger(envelope.baseVersion) &&
		envelope.baseVersion >= 0
	) {
		return envelope.baseVersion;
	}
	return undefined;
}
