import {
	type FieldConflictDetail,
	type MutationVector,
	type SyncMutationEnvelope,
	type SyncMutationResult,
	type SyncMutationStatus,
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
	mutationVectorSchema,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

export type {
	FieldConflictDetail,
	MutationVector,
	SyncMutationEnvelope,
	SyncMutationResult,
	SyncMutationStatus,
	SyncPushBatchRequest,
	SyncPushBatchResponse,
};

import type { FastifyBaseLogger } from "fastify";
import { serializeBigIntValue } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";

/**
 * Standard replication logger contract for audit and telemetry.
 */
export interface SyncLogger {
	info(...args: unknown[]): void;
	warn(...args: unknown[]): void;
	error(...args: unknown[]): void;
}

/**
 * Execution options for batch push operations.
 */
export interface SyncProcessOptions {
	logger?: SyncLogger | FastifyBaseLogger | undefined;
	tx?: TenantDb | undefined;
}

/**
 * Replication node status for multi-branch sync topology.
 */
export type SyncNodeStatus =
	| "online"
	| "offline"
	| "syncing"
	| "conflicted"
	| "degraded";

/**
 * Node metadata and heartbeat tracking.
 */
export interface SyncNodeInfo {
	nodeId: string;
	organizationId: string;
	status: SyncNodeStatus;
	lastSeenAt: string;
	pendingMutationsCount: number;
	clientVersion?: string;
}

/**
 * Offline queued mutation task representation.
 */
export interface SyncQueueItem {
	queueId: string;
	organizationId: string;
	mutation: SyncMutationEnvelope;
	enqueuedAt: string;
	retryCount: number;
	lastError?: string;
}

/**
 * Replication queue telemetry metrics.
 */
export interface SyncQueueStats {
	organizationId: string;
	pendingCount: number;
	processingCount: number;
	deadLetterCount: number;
	oldestEnqueuedAt?: string | undefined;
}

/**
 * Security validation result for cryptographic/hash integrity checks.
 */
export interface SyncSecurityValidationResult {
	isValid: boolean;
	error?: string;
}

/**
 * Normalized tooth item structure parsed from odontogram mutation payloads.
 */
export interface OdontogramParsedTooth {
	toothNumber: number;
	state: string;
	surfaces: unknown;
	notes: string | null;
	visitId?: string | null;
}

/**
 * Generic handler result for entity-specific mutation handlers.
 */
export interface EntityMutationHandlerResult {
	status: SyncMutationStatus;
	entity: Record<string, unknown>;
	mergedFields?: string[];
	conflicts?: FieldConflictDetail[];
}

/**
 * Options for paginated catch-up pull synchronization.
 */
export interface SyncPullOptions {
	limit?: number | undefined;
	cursor?: string | undefined;
	sinceSeq?: number | undefined;
	tx?: TenantDb | undefined;
}

/**
 * Comprehensive result of pulling changed records for offline catch-up.
 */
export interface SyncPullResult {
	serverTime: string;
	serverTimeMs?: number | undefined;
	nextCursor: string | null;
	nextSeqId?: number | undefined;
	latestSeqId?: number | undefined;
	latestSeq?: number | undefined;
	hasMore: boolean;
	limit: number;
	patients: unknown[];
	visits: unknown[];
	visitDiaries: unknown[];
	payments: unknown[];
	appointments: unknown[];
	toothStates: unknown[];
	vectors: unknown[];
	tombstones: unknown[];
	invoices?: unknown[] | undefined;
	treatmentPlans?: unknown[] | undefined;
	treatmentItems?: unknown[] | undefined;
	clinicalTasks?: unknown[] | undefined;
	serviceCatalogItems?: unknown[] | undefined;
	chairs?: unknown[] | undefined;
	users?: unknown[] | undefined;
	familyGroups?: unknown[] | undefined;
	dmsGuaranteeLetters?: unknown[] | undefined;
}

function sanitizeBigIntForRecord(value: unknown): unknown {
	if (typeof value === "bigint") {
		return serializeBigIntValue(value);
	}
	if (Array.isArray(value)) {
		return value.map(sanitizeBigIntForRecord);
	}
	if (value && typeof value === "object" && !(value instanceof Date)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = sanitizeBigIntForRecord(v);
		}
		return out;
	}
	return value;
}

/**
 * Safely converts an entity model to a Record<string, unknown> without double casting.
 */
export function toEntityRecord(entity: unknown): Record<string, unknown> | null {
	if (!entity || typeof entity !== "object" || Array.isArray(entity)) return null;
	const record: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(entity)) {
		record[key] = sanitizeBigIntForRecord(value);
	}
	return record;
}

/**
 * Safely ensures an entity model is returned as a plain Record<string, unknown>.
 */
export function ensureEntityRecord(entity: unknown): Record<string, unknown> {
	return toEntityRecord(entity) ?? {};
}

/**
 * Safely validates and normalizes a JSONB mutation vector without blind type casts.
 */
export function toMutationVector(value: unknown): MutationVector {
	if (!isPlainRecord(value)) return {};
	const parsed = mutationVectorSchema.safeParse(value);
	if (parsed.success) return parsed.data;
	const out: MutationVector = {};
	for (const [k, v] of Object.entries(value)) {
		if (isPlainRecord(v) && typeof v.updatedAt === "string") {
			out[k] = {
				updatedAt: v.updatedAt,
				...(typeof v.version === "number" && Number.isInteger(v.version) && v.version >= 0
					? { version: v.version }
					: {}),
				...(typeof v.authorId === "string" ? { authorId: v.authorId } : {}),
				...(typeof v.clientId === "string" ? { clientId: v.clientId } : {}),
			};
		}
	}
	return out;
}

