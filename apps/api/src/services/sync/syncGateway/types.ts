import {
	type FieldConflictDetail,
	type MutationVector,
	type SyncMutationEnvelope,
	type SyncMutationResult,
	type SyncMutationStatus,
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
	assertIntegerKopecks,
	mutationVectorSchema,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

const STRICT_KOPECKS_INT_RE = /^-?\d+$/;

export type StrictSyncKopecksResult =
	| { readonly ok: true; readonly value: bigint }
	| { readonly ok: false; readonly error: string };

/**
 * Parses integer kopecks from sync payloads strictly without silent `0n` fallback,
 * float coercion, or raw `BigInt()` SyntaxError.
 */
export function parseStrictSyncKopecks(raw: unknown, fieldName: string): StrictSyncKopecksResult {
	if (raw === undefined || raw === null) {
		return { ok: false, error: `Отсутствует целочисленное значение в копейках (${fieldName})` };
	}
	if (typeof raw === "bigint") {
		try {
			assertIntegerKopecks(raw);
			return { ok: true, value: raw };
		} catch (err: unknown) {
			return {
				ok: false,
				error: `Некорректное значение в копейках (${fieldName}): ${err instanceof Error ? err.message : String(err)}`,
			};
		}
	}
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || !Number.isSafeInteger(raw)) {
			return { ok: false, error: `Сумма ${fieldName} должна быть целым числом копеек` };
		}
		return { ok: true, value: BigInt(raw) };
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!STRICT_KOPECKS_INT_RE.test(trimmed)) {
			return { ok: false, error: `Сумма ${fieldName} должна быть целым числом копеек без дробной части` };
		}
		const parsed = BigInt(trimmed);
		try {
			assertIntegerKopecks(parsed);
			return { ok: true, value: parsed };
		} catch (err: unknown) {
			return {
				ok: false,
				error: `Некорректное значение в копейках (${fieldName}): ${err instanceof Error ? err.message : String(err)}`,
			};
		}
	}
	return { ok: false, error: `Недопустимый тип поля ${fieldName} (ожидалось целое число копеек)` };
}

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
	requiresFullSnapshot?: boolean | undefined;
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

