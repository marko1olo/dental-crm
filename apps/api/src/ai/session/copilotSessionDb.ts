/**
 * copilotSessionDb.ts — PostgreSQL session operations for DENTE Copilot (08S-SYNC).
 *
 * Supports cross-device HLC LWW metadata, soft-delete tombstones, monotonic event log
 * emission inside the same transaction, and post-commit WebSocket fan-out.
 */

import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import {
	compareHlcStringsForLww,
	draftLwwPayloadSchema,
	normalizeLegacyRuntimeMode,
} from "@dental/shared";
import {
	buildDescBooleanTimestampIdKeysetCondition,
	buildDescTimestampIdKeysetCondition,
	decodeBooleanTimestampIdCursor,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { copilotSessions } from "../../db/schema/copilot.js";
import {
	appendCopilotEventInTx,
	resolveValidHlcTs,
} from "./copilotEventLogDb.js";
import {
	type CopilotSessionRecord,
	type CreateSessionParams,
	type UpdateSessionParams,
	ensureValidUuid,
	normalizeOptionalRuntimeMode,
	normalizeStoredTaintedLabels,
	UUID_REGEX,
} from "./copilotSessionTypes.js";

function mapSessionRow(row: typeof copilotSessions.$inferSelect): CopilotSessionRecord {
	return {
		id: row.id,
		organizationId: row.organizationId,
		userId: row.userId,
		patientId: row.patientId,
		activeView: row.activeView,
		summary: row.summary,
		title: row.title ?? row.summary ?? null,
		pinned: Boolean(row.pinned),
		archivedAt: row.archivedAt ?? null,
		deletedAt: row.deletedAt ?? null,
		lastSeq: Number(row.lastSeq ?? 0),
		hlcTs: row.hlcTs ?? null,
		runStatus: row.runStatus ?? "idle",
		activeRunId: row.activeRunId ?? null,
		pendingDraftJson: row.pendingDraftJson ?? null,
		taintedLabels: normalizeStoredTaintedLabels(row.taintedLabels),
		lastDeviceId: row.lastDeviceId ?? null,
		lastRuntimeMode: normalizeOptionalRuntimeMode(row.lastRuntimeMode),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

/**
 * Creates a new persistent Copilot session in PostgreSQL with tenant isolation.
 */
export async function createSessionInDb(
	params: CreateSessionParams,
	existingTx?: TenantDb,
): Promise<CopilotSessionRecord> {
	const sessionId = ensureValidUuid(params.id);
	const orgId = params.organizationId;
	const now = new Date();
	const resolvedTitle = params.title ?? params.summary ?? null;
	const resolvedSummary = params.summary ?? params.title ?? null;
	const resolvedRuntimeMode = params.runtimeMode
		? normalizeLegacyRuntimeMode(params.runtimeMode)
		: null;
	const resolvedHlcTs = resolveValidHlcTs(params.hlcTs, params.deviceId);

	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord> => {
		const [inserted] = await tx
			.insert(copilotSessions)
			.values({
				id: sessionId,
				organizationId: orgId,
				userId: params.userId ?? null,
				patientId: params.patientId ?? null,
				activeView: params.activeView ?? null,
				summary: resolvedSummary,
				title: resolvedTitle,
				pinned: params.pinned ?? false,
				hlcTs: resolvedHlcTs,
				lastDeviceId: params.deviceId ?? null,
				lastRuntimeMode: resolvedRuntimeMode,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: copilotSessions.id,
				set: {
					userId: params.userId
						? sql`COALESCE(${copilotSessions.userId}, ${params.userId})`
						: copilotSessions.userId,
					patientId: params.patientId
						? sql`COALESCE(${copilotSessions.patientId}, ${params.patientId})`
						: copilotSessions.patientId,
					title: resolvedTitle
						? sql`COALESCE(${copilotSessions.title}, ${resolvedTitle})`
						: copilotSessions.title,
					updatedAt: now,
				},
			})
			.returning();

		let row = inserted;
		if (!row) {
			const existingRows = await tx
				.select()
				.from(copilotSessions)
				.where(
					and(
						eq(copilotSessions.id, sessionId),
						eq(copilotSessions.organizationId, orgId),
					),
				)
				.limit(1);
			row = existingRows[0];
		}

		if (!row) {
			throw new Error("Не удалось создать сессию копайлота в PostgreSQL");
		}

		if (params.emitEvent !== false && row.lastSeq === 0) {
			const metaPayload: Record<string, unknown> = {
				...(row.title ? { title: row.title } : {}),
				pinned: Boolean(row.pinned),
				...(row.activeView !== null ? { activeView: row.activeView } : {}),
			};
			const appended = await appendCopilotEventInTx(tx, {
				organizationId: orgId,
				sessionId: row.id,
				userId: row.userId ?? params.userId,
				eventType: "session_meta",
				payload: metaPayload,
				deviceId: params.deviceId,
				runtimeMode: resolvedRuntimeMode ?? undefined,
				clientMutationId: params.clientMutationId,
				hlcTs: resolvedHlcTs,
				sessionWideWs: true,
			});
			row = { ...row, lastSeq: appended.seq };
		}

		return mapSessionRow(row);
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(orgId, execute);
}

/**
 * Retrieves an existing Copilot session by ID and organizationId.
 */
export async function getSessionFromDb(
	sessionId: string,
	organizationId: string,
	existingTx?: TenantDb,
	options?: { readonly includeDeleted?: boolean | undefined },
): Promise<CopilotSessionRecord | null> {
	if (!UUID_REGEX.test(sessionId)) {
		return null;
	}

	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord | null> => {
		const conditions = [
			eq(copilotSessions.id, sessionId),
			eq(copilotSessions.organizationId, organizationId),
		];
		if (!options?.includeDeleted) {
			conditions.push(isNull(copilotSessions.deletedAt));
		}
		const rows = await tx
			.select()
			.from(copilotSessions)
			.where(and(...conditions))
			.limit(1);

		const row = rows[0];
		if (!row) return null;

		return mapSessionRow(row);
	};

	return existingTx ? execute(existingTx) : withTenantReadCtx(organizationId, execute);
}

/**
 * Retrieves an existing session or initializes a new one if not found.
 */
export async function getOrCreateSessionInDb(
	sessionId: string,
	organizationId: string,
	defaults?: Partial<CreateSessionParams>,
	existingTx?: TenantDb,
): Promise<CopilotSessionRecord> {
	return await createSessionInDb(
		{
			id: sessionId,
			organizationId,
			userId: defaults?.userId,
			patientId: defaults?.patientId,
			activeView: defaults?.activeView,
			summary: defaults?.summary,
			title: defaults?.title,
			pinned: defaults?.pinned,
			hlcTs: defaults?.hlcTs,
			deviceId: defaults?.deviceId,
			runtimeMode: defaults?.runtimeMode,
		},
		existingTx,
	);
}

/**
 * Updates session attributes (active view, patient binding, summary, title, pinned,
 * archivedAt, pendingDraftJson) with HLC LWW protection and event-log emission.
 */
export async function updateSessionInDb(
	sessionId: string,
	organizationId: string,
	updates: UpdateSessionParams,
	existingTx?: TenantDb,
): Promise<CopilotSessionRecord | null> {
	if (!UUID_REGEX.test(sessionId)) {
		return null;
	}

	const now = new Date();
	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord | null> => {
		const [existing] = await tx
			.select()
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.orderBy(asc(copilotSessions.id))
			.for("update");

		if (!existing || existing.deletedAt !== null) {
			return null;
		}

		// HLC LWW check: stale client timestamp must not clobber newer metadata
		if (
			updates.hlcTs &&
			existing.hlcTs &&
			compareHlcStringsForLww(updates.hlcTs, existing.hlcTs) < 0
		) {
			return mapSessionRow(existing);
		}

		const nextHlcTs = updates.hlcTs
			? resolveValidHlcTs(updates.hlcTs, updates.deviceId)
			: resolveValidHlcTs(null, updates.deviceId);
		const resolvedRuntimeMode = updates.runtimeMode
			? normalizeLegacyRuntimeMode(updates.runtimeMode)
			: undefined;

		const setFields: Partial<typeof copilotSessions.$inferInsert> = {
			updatedAt: now,
			hlcTs: nextHlcTs,
		};

		if (updates.activeView !== undefined) {
			setFields.activeView = updates.activeView;
		}
		if (updates.summary !== undefined) {
			setFields.summary = updates.summary;
			if (updates.title === undefined) {
				setFields.title = updates.summary;
			}
		}
		if (updates.title !== undefined) {
			setFields.title = updates.title;
			if (updates.summary === undefined) {
				setFields.summary = updates.title;
			}
		}
		if (updates.pinned !== undefined) {
			setFields.pinned = updates.pinned;
		}
		if (updates.archivedAt !== undefined) {
			setFields.archivedAt =
				updates.archivedAt === null
					? null
					: updates.archivedAt instanceof Date
						? updates.archivedAt
						: new Date(updates.archivedAt);
		}
		if (updates.pendingDraftJson !== undefined) {
			setFields.pendingDraftJson = updates.pendingDraftJson;
		}
		if (updates.patientId !== undefined) {
			setFields.patientId = updates.patientId;
		}
		if (updates.userId !== undefined) {
			setFields.userId = updates.userId;
		}
		if (updates.deviceId !== undefined) {
			setFields.lastDeviceId = updates.deviceId;
		}
		if (resolvedRuntimeMode !== undefined) {
			setFields.lastRuntimeMode = resolvedRuntimeMode;
		}

		const [row] = await tx
			.update(copilotSessions)
			.set(setFields)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.returning();

		if (!row) return null;

		let latestSeq = Number(row.lastSeq ?? 0);

		if (updates.emitEvent !== false) {
			const metaPayload: Record<string, unknown> = {};
			if (updates.title !== undefined && updates.title !== null) {
				metaPayload.title = updates.title;
			} else if (updates.summary !== undefined && updates.summary !== null) {
				metaPayload.title = updates.summary;
			}
			if (updates.pinned !== undefined) {
				metaPayload.pinned = updates.pinned;
			}
			if (updates.archivedAt !== undefined) {
				metaPayload.archivedAtIso =
					row.archivedAt instanceof Date ? row.archivedAt.toISOString() : null;
			}
			if (updates.activeView !== undefined) {
				metaPayload.activeView = updates.activeView;
			}

			if (Object.keys(metaPayload).length > 0) {
				const appended = await appendCopilotEventInTx(tx, {
					organizationId,
					sessionId,
					userId: row.userId ?? updates.userId,
					eventType: "session_meta",
					payload: metaPayload,
					deviceId: updates.deviceId,
					runtimeMode: resolvedRuntimeMode,
					clientMutationId: updates.clientMutationId,
					hlcTs: nextHlcTs,
					sessionWideWs: true,
				});
				latestSeq = appended.seq;
			}

			if (updates.pendingDraftJson !== undefined) {
				const draftCandidate =
					updates.pendingDraftJson === null
						? {
								text: "",
								updatedAtIso: now.toISOString(),
								deviceId: updates.deviceId || "server",
								hlcTs: nextHlcTs,
								cleared: true,
							}
						: updates.pendingDraftJson;
				const parsedDraft = draftLwwPayloadSchema.safeParse(draftCandidate);
				if (parsedDraft.success) {
					const appendedDraft = await appendCopilotEventInTx(tx, {
						organizationId,
						sessionId,
						userId: row.userId ?? updates.userId,
						eventType: "draft_saved",
						payload: parsedDraft.data,
						deviceId: updates.deviceId,
						runtimeMode: resolvedRuntimeMode,
						hlcTs: parsedDraft.data.hlcTs,
					});
					latestSeq = appendedDraft.seq;
				}
			}
		}

		return mapSessionRow({ ...row, lastSeq: latestSeq });
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(organizationId, execute);
}

/**
 * Soft-deletes a session (tombstone) and records a `session_meta { tombstoned: true }`
 * event in `copilot_event_log` so offline/other devices drop the thread cleanly.
 */
export async function deleteSessionFromDb(
	sessionId: string,
	organizationId: string,
	existingTx?: TenantDb,
	meta?: {
		readonly userId?: string | null | undefined;
		readonly deviceId?: string | null | undefined;
		readonly runtimeMode?: string | null | undefined;
		readonly hlcTs?: string | null | undefined;
		readonly clientMutationId?: string | undefined;
	},
): Promise<boolean> {
	if (!UUID_REGEX.test(sessionId)) {
		return false;
	}

	const execute = async (tx: TenantDb): Promise<boolean> => {
		const now = new Date();
		const hlcTs = resolveValidHlcTs(meta?.hlcTs, meta?.deviceId);
		const result = await tx
			.update(copilotSessions)
			.set({
				deletedAt: now,
				updatedAt: now,
				hlcTs,
			})
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
					isNull(copilotSessions.deletedAt),
				),
			)
			.returning({
				id: copilotSessions.id,
				userId: copilotSessions.userId,
			});

		const deletedRow = result[0];
		if (!deletedRow) {
			return false;
		}

		await appendCopilotEventInTx(tx, {
			organizationId,
			sessionId,
			userId: meta?.userId ?? deletedRow.userId,
			eventType: "session_meta",
			payload: {
				tombstoned: true,
				deletedAtIso: now.toISOString(),
			},
			deviceId: meta?.deviceId,
			runtimeMode: meta?.runtimeMode,
			clientMutationId: meta?.clientMutationId,
			hlcTs,
			sessionWideWs: true,
		});

		return true;
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(organizationId, execute);
}

/**
 * Lists recent non-deleted sessions for a given organization with optional user/patient filters.
 */
export async function listSessionsFromDb(
	organizationId: string,
	options?: {
		userId?: string | undefined;
		patientId?: string | undefined;
		limit?: number | undefined;
		cursor?: string | undefined;
	},
	existingTx?: TenantDb,
): Promise<CopilotSessionRecord[]> {
	const limit = Math.min(options?.limit ?? 50, 100);
	const pinnedCursor = decodeBooleanTimestampIdCursor(options?.cursor);
	const cursorCond = pinnedCursor
		? buildDescBooleanTimestampIdKeysetCondition(
				copilotSessions.pinned,
				copilotSessions.updatedAt,
				copilotSessions.id,
				pinnedCursor,
			)
		: buildDescTimestampIdKeysetCondition(
				copilotSessions.updatedAt,
				copilotSessions.id,
				decodeTimestampIdCursor(options?.cursor),
			);

	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord[]> => {
		const conditions = [
			eq(copilotSessions.organizationId, organizationId),
			isNull(copilotSessions.deletedAt),
		];

		if (options?.userId) {
			if (!UUID_REGEX.test(options.userId)) {
				return [];
			}
			const userMatch = or(
				eq(copilotSessions.userId, options.userId),
				isNull(copilotSessions.userId),
			);
			if (userMatch) conditions.push(userMatch);
		}
		if (options?.patientId) {
			if (!UUID_REGEX.test(options.patientId)) {
				return [];
			}
			conditions.push(eq(copilotSessions.patientId, options.patientId));
		}
		if (cursorCond) {
			conditions.push(cursorCond);
		}

		const rows = await tx
			.select()
			.from(copilotSessions)
			.where(and(...conditions))
			.orderBy(
				desc(copilotSessions.pinned),
				desc(copilotSessions.updatedAt),
				desc(copilotSessions.id),
			)
			.limit(limit);

		return rows.map(mapSessionRow);
	};

	return existingTx ? execute(existingTx) : withTenantReadCtx(organizationId, execute);
}
