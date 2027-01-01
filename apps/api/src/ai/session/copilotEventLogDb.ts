/**
 * @file apps/api/src/ai/session/copilotEventLogDb.ts
 * @description Atomic PostgreSQL 18 event log persistence, keyset delta sync,
 * persistent monotonic taint_labels, active run AbortController registry,
 * and post-commit WebSocket fan-out for 08S-SYNC (Browser <-> Desktop <-> Android).
 */

import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import {
	CURRENT_OUTBOX_SCHEMA_VERSION,
	compareHlcStringsForLww,
	copilotSyncEventSchema,
	generateUuidV7,
	normalizeLegacyRuntimeMode,
	parseHlcTimestamp,
	type CopilotSyncEvent,
	type CopilotSyncEventType,
	type DeltaSyncResponse,
	type RuntimeMode,
} from "@dental/shared";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import { copilotEventLog, copilotSessions } from "../../db/schema/copilot.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	UUID_REGEX,
	normalizeOptionalRuntimeMode,
	normalizeStoredTaintedLabels,
} from "./copilotSessionTypes.js";

const eventLogLogger = createApiLogger("copilotEventLogDb");

const MAX_PAYLOAD_BYTES = 30_000;
export const MAX_PERSISTED_TAINT_LABELS = 64;
export const MAX_TAINT_LABEL_LENGTH = 128;
export const TAINT_OVERFLOW_LOCK_LABEL = "taint_overflow_locked";
const DEFAULT_DEVICE_ID = "server";
const SESSION_WIDE_EVENT_TYPES: ReadonlySet<CopilotSyncEventType> = new Set([
	"session_meta",
	"run_started",
	"run_stopped",
	"run_finished",
]);

interface ActiveRunEntry {
	readonly organizationId: string;
	readonly sessionId: string;
	readonly runId: string;
	readonly controller: AbortController;
	readonly registeredAtMs: number;
}

const activeCopilotRuns = new BoundedTtlMap<string, ActiveRunEntry>({
	maxEntries: 500,
	ttlMs: 30 * 60 * 1000,
	touchOnGet: false,
});

function buildRunKey(sessionId: string, runId: string): string {
	return `${sessionId.toLowerCase()}:${runId.toLowerCase()}`;
}

export function registerActiveCopilotRun(
	organizationId: string,
	sessionId: string,
	runId: string,
	controller: AbortController,
): void {
	activeCopilotRuns.set(buildRunKey(sessionId, runId), {
		organizationId,
		sessionId,
		runId,
		controller,
		registeredAtMs: Date.now(),
	});
}

export function unregisterActiveCopilotRun(sessionId: string, runId: string): void {
	activeCopilotRuns.delete(buildRunKey(sessionId, runId));
}

export function abortActiveCopilotRun(
	organizationId: string,
	sessionId: string,
	runId: string,
	reason?: string,
): boolean {
	const key = buildRunKey(sessionId, runId);
	const entry = activeCopilotRuns.get(key);
	if (!entry || entry.organizationId !== organizationId) {
		return false;
	}
	activeCopilotRuns.delete(key);
	if (!entry.controller.signal.aborted) {
		try {
			entry.controller.abort(reason ? new Error(reason) : undefined);
		} catch (err: unknown) {
			eventLogLogger.warn(
				{ err: safeLogError(err), sessionId, runId },
				"Failed to abort active Copilot run controller",
			);
		}
	}
	return true;
}

export function clearActiveCopilotRunsForTesting(): void {
	activeCopilotRuns.clear();
}

export function createServerHlcTs(deviceId?: string | null): string {
	const cleanNode =
		typeof deviceId === "string" && deviceId.trim().length > 0
			? deviceId.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 48)
			: DEFAULT_DEVICE_ID;
	return `H${Date.now()}:0@${cleanNode}`;
}

export function resolveValidHlcTs(rawHlc: string | null | undefined, deviceId?: string | null): string {
	if (typeof rawHlc === "string" && parseHlcTimestamp(rawHlc) !== null) {
		return rawHlc;
	}
	return createServerHlcTs(deviceId);
}

/**
 * Bounded monotonic G-Set union for persisted `tainted_labels` JSONB (`Audit41-RO` §2.9).
 * Once the set exceeds `MAX_PERSISTED_TAINT_LABELS`, the sentinel
 * `TAINT_OVERFLOW_LOCK_LABEL` is pinned permanently so JSONB can never grow unbounded
 * while fail-closed taint lock remains enforced forever.
 */
export function mergeTaintedLabelSets(
	existing: readonly string[],
	incoming: readonly string[],
): string[] {
	const merged = new Set<string>();
	let overflowed = false;
	for (const label of [...existing, ...incoming]) {
		const clean = label.trim().slice(0, MAX_TAINT_LABEL_LENGTH);
		if (!clean) continue;
		if (clean === TAINT_OVERFLOW_LOCK_LABEL) {
			overflowed = true;
			continue;
		}
		if (merged.size < MAX_PERSISTED_TAINT_LABELS - 1) {
			merged.add(clean);
		} else if (!merged.has(clean)) {
			overflowed = true;
		}
	}
	if (overflowed) {
		merged.add(TAINT_OVERFLOW_LOCK_LABEL);
	}
	return [...merged].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function clampPayloadForPgLimit(payload: Record<string, unknown>): Record<string, unknown> {
	const serialized = JSON.stringify(payload);
	if (Buffer.byteLength(serialized, "utf8") <= MAX_PAYLOAD_BYTES) {
		return payload;
	}
	const cloned: Record<string, unknown> = { ...payload };
	for (const field of ["content", "summary", "text"]) {
		const val = cloned[field];
		if (typeof val === "string" && val.length > 8000) {
			cloned[field] = `${val.slice(0, 8000)}…`;
		}
	}
	if (Buffer.byteLength(JSON.stringify(cloned), "utf8") <= MAX_PAYLOAD_BYTES) {
		return cloned;
	}
	return {
		content: typeof payload.content === "string" ? payload.content.slice(0, 4000) : "[truncated]",
	};
}

interface RawEventRow {
	readonly id: string;
	readonly organizationId: string;
	readonly sessionId: string;
	readonly userId: string | null;
	readonly seq: number;
	readonly eventType: string;
	readonly payload: unknown;
	readonly deviceId: string | null;
	readonly runtimeMode: string | null;
	readonly clientMutationId: string | null;
	readonly runId: string | null;
	readonly hlcTs: string | null;
	readonly taintedLabels: unknown;
	readonly createdAt: Date;
}

function toCopilotSyncEvent(row: RawEventRow): CopilotSyncEvent | null {
	const runtimeMode: RuntimeMode = normalizeLegacyRuntimeMode(row.runtimeMode ?? "web_browser");
	const deviceId =
		typeof row.deviceId === "string" && row.deviceId.trim().length > 0
			? row.deviceId.trim()
			: DEFAULT_DEVICE_ID;
	const createdAtIso =
		row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date().toISOString();
	const hlcTs = resolveValidHlcTs(row.hlcTs, deviceId);
	const taintedLabels = normalizeStoredTaintedLabels(row.taintedLabels);

	const candidate: Record<string, unknown> = {
		id: row.id,
		organizationId: row.organizationId,
		sessionId: row.sessionId,
		seq: Number(row.seq),
		deviceId,
		runtimeMode,
		hlcTs,
		createdAtIso,
		schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
		taintedLabels,
		eventType: row.eventType,
		payload: row.payload,
		...(row.clientMutationId ? { clientMutationId: row.clientMutationId } : {}),
		...(row.runId ? { runId: row.runId } : {}),
	};

	const parsed = copilotSyncEventSchema.safeParse(candidate);
	if (parsed.success) {
		return parsed.data;
	}
	eventLogLogger.warn(
		{
			eventId: row.id,
			sessionId: row.sessionId,
			eventType: row.eventType,
			issues: parsed.error.issues.slice(0, 3),
		},
		"Stored copilot_event_log row did not match strict CopilotSyncEvent schema",
	);
	return null;
}

export interface AppendCopilotEventParams {
	readonly organizationId: string;
	readonly sessionId: string;
	readonly userId?: string | null | undefined;
	readonly eventType: CopilotSyncEventType;
	readonly payload: Record<string, unknown>;
	readonly deviceId?: string | null | undefined;
	readonly runtimeMode?: string | null | undefined;
	readonly clientMutationId?: string | null | undefined;
	readonly runId?: string | null | undefined;
	readonly hlcTs?: string | null | undefined;
	readonly taintedLabels?: readonly string[] | undefined;
	readonly publishWs?: boolean | undefined;
	readonly sessionWideWs?: boolean | undefined;
	readonly onAfterCommit?: ((event: CopilotSyncEvent) => void) | undefined;
}

export interface AppendCopilotEventResult {
	readonly id: string;
	readonly seq: number;
	readonly duplicate: boolean;
	readonly runtimeMode: RuntimeMode;
	readonly event: CopilotSyncEvent | null;
	readonly taintedLabels: readonly string[];
}

/**
 * Atomically increments `copilot_sessions.last_seq` under `FOR UPDATE` row lock
 * and appends the event to `copilot_event_log` in the SAME PostgreSQL transaction.
 * WebSocket fan-out is scheduled strictly in `onTenantTxCommit` (never inside open TX).
 */
export async function appendCopilotEventInTx(
	tx: TenantDb,
	params: AppendCopilotEventParams,
): Promise<AppendCopilotEventResult> {
	const { organizationId, sessionId } = params;
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(sessionId)) {
		throw new Error("Invalid organizationId or sessionId UUID for appendCopilotEventInTx");
	}

	const cleanClientMutationId =
		typeof params.clientMutationId === "string" && UUID_REGEX.test(params.clientMutationId)
			? params.clientMutationId.toLowerCase()
			: null;

	// Idempotent replay fast-path before bumping last_seq
	if (cleanClientMutationId) {
		const [existingDup] = await tx
			.select()
			.from(copilotEventLog)
			.where(
				and(
					eq(copilotEventLog.organizationId, organizationId),
					eq(copilotEventLog.clientMutationId, cleanClientMutationId),
				),
			)
			.limit(1);
		if (existingDup) {
			const wire = toCopilotSyncEvent(existingDup);
			return {
				id: existingDup.id,
				seq: Number(existingDup.seq),
				duplicate: true,
				runtimeMode: normalizeLegacyRuntimeMode(existingDup.runtimeMode ?? "web_browser"),
				event: wire,
				taintedLabels: normalizeStoredTaintedLabels(existingDup.taintedLabels),
			};
		}
	}

	// Lock session row with FOR UPDATE so concurrent devices get strictly monotonic seq without races
	const lockedRows = await tx
		.select({
			id: copilotSessions.id,
			userId: copilotSessions.userId,
			lastSeq: copilotSessions.lastSeq,
			taintedLabels: copilotSessions.taintedLabels,
		})
		.from(copilotSessions)
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
			),
		)
		.orderBy(asc(copilotSessions.id))
		.for("update");

	const locked = lockedRows[0];
	if (!locked) {
		throw new Error(`Copilot session ${sessionId} not found in organization ${organizationId}`);
	}

	const runtimeMode: RuntimeMode = normalizeLegacyRuntimeMode(params.runtimeMode ?? "web_browser");
	const deviceId =
		typeof params.deviceId === "string" && params.deviceId.trim().length > 0
			? params.deviceId.trim().slice(0, 128)
			: DEFAULT_DEVICE_ID;
	const hlcTs = resolveValidHlcTs(params.hlcTs, deviceId);
	const cleanRunId =
		typeof params.runId === "string" && UUID_REGEX.test(params.runId)
			? params.runId.toLowerCase()
			: null;
	const existingTainted = normalizeStoredTaintedLabels(locked.taintedLabels);
	const incomingTainted = normalizeStoredTaintedLabels(params.taintedLabels ?? []);
	const mergedTainted = mergeTaintedLabelSets(existingTainted, incomingTainted);
	const now = new Date();

	const [updatedSession] = await tx
		.update(copilotSessions)
		.set({
			lastSeq: sql`${copilotSessions.lastSeq} + 1`,
			updatedAt: now,
			lastDeviceId: deviceId,
			lastRuntimeMode: runtimeMode,
			taintedLabels: mergedTainted,
		})
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
			),
		)
		.returning({
			lastSeq: copilotSessions.lastSeq,
			userId: copilotSessions.userId,
		});

	if (!updatedSession) {
		throw new Error(`Failed to increment last_seq for Copilot session ${sessionId}`);
	}

	const nextSeq = Number(updatedSession.lastSeq);
	const eventId = generateUuidV7();
	const safePayload = clampPayloadForPgLimit(params.payload);

	const [inserted] = await tx
		.insert(copilotEventLog)
		.values({
			id: eventId,
			organizationId,
			sessionId,
			userId: params.userId ?? updatedSession.userId ?? null,
			seq: nextSeq,
			eventType: params.eventType,
			payload: safePayload,
			deviceId,
			runtimeMode,
			clientMutationId: cleanClientMutationId,
			runId: cleanRunId,
			hlcTs,
			taintedLabels: mergedTainted,
			createdAt: now,
		})
		.returning();

	if (!inserted) {
		throw new Error(`Failed to insert copilot_event_log row for session ${sessionId}`);
	}

	const wireEvent = toCopilotSyncEvent(inserted);
	const ownerUserId = updatedSession.userId ?? params.userId ?? null;
	const sessionWide =
		params.sessionWideWs ?? SESSION_WIDE_EVENT_TYPES.has(params.eventType);

	if (params.publishWs !== false && wireEvent) {
		onTenantTxCommit(() => {
			wsBroker.broadcastCopilotEvent(organizationId, ownerUserId, sessionId, wireEvent, {
				sessionWide,
			});
			params.onAfterCommit?.(wireEvent);
		});
	} else if (params.onAfterCommit && wireEvent) {
		const cb = params.onAfterCommit;
		onTenantTxCommit(() => {
			cb(wireEvent);
		});
	}

	return {
		id: inserted.id,
		seq: nextSeq,
		duplicate: false,
		runtimeMode,
		event: wireEvent,
		taintedLabels: mergedTainted,
	};
}

export interface SessionEventsDeltaResult {
	readonly sessionOwnerUserId: string | null;
	readonly sessionRuntimeMode: RuntimeMode | null;
	readonly runStatus: string;
	readonly activeRunId: string | null;
	readonly taintedLabels: readonly string[];
	readonly delta: DeltaSyncResponse;
}

/**
 * Keyset delta reader for `GET /api/agent/sessions/:sessionId/events?afterSeq=&limit=`.
 */
export async function listCopilotEventsAfterSeq(
	tx: TenantDb,
	organizationId: string,
	sessionId: string,
	afterSeq = 0,
	limit = 100,
): Promise<SessionEventsDeltaResult | null> {
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(sessionId)) {
		return null;
	}

	const [sessionRow] = await tx
		.select({
			id: copilotSessions.id,
			userId: copilotSessions.userId,
			lastSeq: copilotSessions.lastSeq,
			deletedAt: copilotSessions.deletedAt,
			hlcTs: copilotSessions.hlcTs,
			lastRuntimeMode: copilotSessions.lastRuntimeMode,
			runStatus: copilotSessions.runStatus,
			activeRunId: copilotSessions.activeRunId,
			taintedLabels: copilotSessions.taintedLabels,
		})
		.from(copilotSessions)
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
			),
		)
		.limit(1);

	if (!sessionRow) {
		return null;
	}

	const safeAfterSeq = Math.max(0, Math.trunc(afterSeq));
	const safeLimit = Math.min(500, Math.max(1, Math.trunc(limit)));

	const rows = await tx
		.select()
		.from(copilotEventLog)
		.where(
			and(
				eq(copilotEventLog.organizationId, organizationId),
				eq(copilotEventLog.sessionId, sessionId),
				gt(copilotEventLog.seq, safeAfterSeq),
			),
		)
		.orderBy(asc(copilotEventLog.seq))
		.limit(safeLimit + 1);

	const hasMore = rows.length > safeLimit;
	const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
	const events: CopilotSyncEvent[] = [];
	for (const row of pageRows) {
		const wire = toCopilotSyncEvent(row);
		if (wire) {
			events.push(wire);
		}
	}

	const latestSeq = Number(sessionRow.lastSeq ?? 0);
	const lastEvent = events[events.length - 1];
	const nextAfterSeq = lastEvent ? lastEvent.seq : Math.max(safeAfterSeq, latestSeq);
	const tombstoned = sessionRow.deletedAt !== null;

	let tombstoneHlcTs: string | undefined;
	if (tombstoned) {
		for (const ev of events) {
			if (
				ev.eventType === "session_meta" &&
				(ev.payload.tombstoned === true || ev.payload.deletedAtIso != null)
			) {
				if (!tombstoneHlcTs || compareHlcStringsForLww(ev.hlcTs, tombstoneHlcTs) > 0) {
					tombstoneHlcTs = ev.hlcTs;
				}
			}
		}
		if (!tombstoneHlcTs && sessionRow.hlcTs && parseHlcTimestamp(sessionRow.hlcTs)) {
			tombstoneHlcTs = sessionRow.hlcTs;
		}
	}

	const delta: DeltaSyncResponse = {
		sessionId,
		events,
		latestSeq,
		hasMore,
		nextAfterSeq,
		tombstoned,
		...(tombstoneHlcTs !== undefined ? { tombstoneHlcTs } : {}),
		serverTimeIso: new Date().toISOString(),
	};

	return {
		sessionOwnerUserId: sessionRow.userId,
		sessionRuntimeMode: normalizeOptionalRuntimeMode(sessionRow.lastRuntimeMode),
		runStatus: sessionRow.runStatus,
		activeRunId: sessionRow.activeRunId,
		taintedLabels: normalizeStoredTaintedLabels(sessionRow.taintedLabels),
		delta,
	};
}

/**
 * Persists `tainted_labels` monotonically (G-Set union) in PostgreSQL 18 so
 * `TAINT_LOCK` survives process restarts and cross-device switches.
 * Never clears or shrinks existing labels even if called with an empty array.
 */
export async function persistSessionTaintedLabels(
	tx: TenantDb,
	organizationId: string,
	sessionId: string,
	labels: readonly string[],
	meta?: {
		readonly userId?: string | null | undefined;
		readonly deviceId?: string | null | undefined;
		readonly runtimeMode?: string | null | undefined;
		readonly hlcTs?: string | null | undefined;
		readonly emitEvent?: boolean | undefined;
	},
): Promise<readonly string[]> {
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(sessionId)) {
		return [];
	}

	const lockedRows = await tx
		.select({
			id: copilotSessions.id,
			taintedLabels: copilotSessions.taintedLabels,
		})
		.from(copilotSessions)
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
				isNull(copilotSessions.deletedAt),
			),
		)
		.orderBy(asc(copilotSessions.id))
		.for("update");

	const locked = lockedRows[0];
	if (!locked) {
		return [];
	}

	const existing = normalizeStoredTaintedLabels(locked.taintedLabels);
	const incoming = normalizeStoredTaintedLabels(labels);
	const merged = mergeTaintedLabelSets(existing, incoming);
	const existingSorted = [...existing].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	const changed =
		merged.length !== existingSorted.length ||
		merged.some((label, idx) => label !== existingSorted[idx]);

	if (!changed) {
		return existing;
	}

	await tx
		.update(copilotSessions)
		.set({
			taintedLabels: merged,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
				isNull(copilotSessions.deletedAt),
			),
		);

	if (meta?.emitEvent !== false) {
		await appendCopilotEventInTx(tx, {
			organizationId,
			sessionId,
			userId: meta?.userId,
			eventType: "session_meta",
			payload: { taintedLabels: merged },
			deviceId: meta?.deviceId,
			runtimeMode: meta?.runtimeMode,
			hlcTs: meta?.hlcTs,
			taintedLabels: merged,
			sessionWideWs: true,
		});
	}

	return merged;
}

export interface StopCopilotRunParams {
	readonly organizationId: string;
	readonly sessionId: string;
	readonly runId: string;
	readonly userId?: string | null | undefined;
	readonly requestedByDeviceId?: string | null | undefined;
	readonly runtimeMode?: string | null | undefined;
	readonly reason?: string | undefined;
	readonly clientMutationId?: string | null | undefined;
	readonly hlcTs?: string | null | undefined;
}

export interface StopCopilotRunResult {
	readonly stopped: boolean;
	readonly runStatus: "stopped";
	readonly activeRunId: null;
	readonly seq: number;
	readonly abortedLocalController: boolean;
	readonly event: CopilotSyncEvent | null;
}

/**
 * Stops an active Copilot run atomically: sets `run_status = 'stopped'`,
 * clears `active_run_id`, appends `run_stopped` to `copilot_event_log`,
 * and aborts the local `AbortController` + broadcasts WS strictly post-commit.
 */
export async function stopCopilotRunInTx(
	tx: TenantDb,
	params: StopCopilotRunParams,
): Promise<StopCopilotRunResult | null> {
	const { organizationId, sessionId, runId } = params;
	if (
		!UUID_REGEX.test(organizationId) ||
		!UUID_REGEX.test(sessionId) ||
		!UUID_REGEX.test(runId)
	) {
		return null;
	}

	const lockedRows = await tx
		.select({
			id: copilotSessions.id,
			userId: copilotSessions.userId,
		})
		.from(copilotSessions)
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
			),
		)
		.orderBy(asc(copilotSessions.id))
		.for("update");

	if (!lockedRows[0]) {
		return null;
	}

	const deviceId =
		typeof params.requestedByDeviceId === "string" && params.requestedByDeviceId.trim()
			? params.requestedByDeviceId.trim().slice(0, 128)
			: DEFAULT_DEVICE_ID;
	const now = new Date();

	await tx
		.update(copilotSessions)
		.set({
			runStatus: "stopped",
			activeRunId: null,
			updatedAt: now,
		})
		.where(
			and(
				eq(copilotSessions.id, sessionId),
				eq(copilotSessions.organizationId, organizationId),
			),
		);

	const appended = await appendCopilotEventInTx(tx, {
		organizationId,
		sessionId,
		userId: params.userId ?? lockedRows[0].userId,
		eventType: "run_stopped",
		runId,
		deviceId,
		runtimeMode: params.runtimeMode,
		clientMutationId: params.clientMutationId,
		hlcTs: params.hlcTs,
		payload: {
			runId,
			requestedByDeviceId: deviceId,
			...(params.reason ? { reason: params.reason.slice(0, 400) } : {}),
		},
		sessionWideWs: true,
	});

	const hasLocalRun = activeCopilotRuns.has(buildRunKey(sessionId, runId));
	onTenantTxCommit(() => {
		abortActiveCopilotRun(organizationId, sessionId, runId, params.reason);
	});

	return {
		stopped: true,
		runStatus: "stopped",
		activeRunId: null,
		seq: appended.seq,
		abortedLocalController: hasLocalRun,
		event: appended.event,
	};
}
