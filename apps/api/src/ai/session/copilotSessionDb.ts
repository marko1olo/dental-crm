/**
 * copilotSessionDb.ts — PostgreSQL session operations for DENTE Copilot.
 *
 * Sweet Spot: ~180 lines.
 */

import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { copilotSessions } from "../../db/schema/copilot.js";
import {
	type CopilotSessionRecord,
	type CreateSessionParams,
	ensureValidUuid,
	UUID_REGEX,
} from "./copilotSessionTypes.js";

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

	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord> => {
		const [inserted] = await tx
			.insert(copilotSessions)
			.values({
				id: sessionId,
				organizationId: orgId,
				userId: params.userId ?? null,
				patientId: params.patientId ?? null,
				activeView: params.activeView ?? null,
				summary: params.summary ?? null,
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

		return {
			id: row.id,
			organizationId: row.organizationId,
			userId: row.userId,
			patientId: row.patientId,
			activeView: row.activeView,
			summary: row.summary,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		};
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
): Promise<CopilotSessionRecord | null> {
	if (!UUID_REGEX.test(sessionId)) {
		return null;
	}

	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord | null> => {
		const rows = await tx
			.select()
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.limit(1);

		const row = rows[0];
		if (!row) return null;

		return {
			id: row.id,
			organizationId: row.organizationId,
			userId: row.userId,
			patientId: row.patientId,
			activeView: row.activeView,
			summary: row.summary,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		};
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
		},
		existingTx,
	);
}

/**
 * Updates session attributes (active view, patient binding, summary).
 */
export async function updateSessionInDb(
	sessionId: string,
	organizationId: string,
	updates: {
		activeView?: string | null | undefined;
		summary?: string | null | undefined;
		patientId?: string | null | undefined;
		userId?: string | null | undefined;
	},
	existingTx?: TenantDb,
): Promise<CopilotSessionRecord | null> {
	if (!UUID_REGEX.test(sessionId)) {
		return null;
	}

	const now = new Date();
	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord | null> => {
		const setFields: Partial<typeof copilotSessions.$inferInsert> = {
			updatedAt: now,
		};

		if (updates.activeView !== undefined) {
			setFields.activeView = updates.activeView;
		}
		if (updates.summary !== undefined) {
			setFields.summary = updates.summary;
		}
		if (updates.patientId !== undefined) {
			setFields.patientId = updates.patientId;
		}
		if (updates.userId !== undefined) {
			setFields.userId = updates.userId;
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

		return {
			id: row.id,
			organizationId: row.organizationId,
			userId: row.userId,
			patientId: row.patientId,
			activeView: row.activeView,
			summary: row.summary,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		};
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(organizationId, execute);
}

/**
 * Deletes a session and cascades deletion of all its messages in PostgreSQL.
 */
export async function deleteSessionFromDb(
	sessionId: string,
	organizationId: string,
	existingTx?: TenantDb,
): Promise<boolean> {
	if (!UUID_REGEX.test(sessionId)) {
		return false;
	}

	const execute = async (tx: TenantDb): Promise<boolean> => {
		const result = await tx
			.delete(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.returning({ id: copilotSessions.id });

		return result.length > 0;
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(organizationId, execute);
}

/**
 * Lists recent sessions for a given organization with optional user/patient filters.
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
	const cursorCond = buildDescTimestampIdKeysetCondition(
		copilotSessions.updatedAt,
		copilotSessions.id,
		decodeTimestampIdCursor(options?.cursor),
	);

	const execute = async (tx: TenantDb): Promise<CopilotSessionRecord[]> => {
		const conditions = [eq(copilotSessions.organizationId, organizationId)];

		if (options?.userId && UUID_REGEX.test(options.userId)) {
			const userMatch = or(
				eq(copilotSessions.userId, options.userId),
				isNull(copilotSessions.userId),
			);
			if (userMatch) conditions.push(userMatch);
		}
		if (options?.patientId && UUID_REGEX.test(options.patientId)) {
			conditions.push(eq(copilotSessions.patientId, options.patientId));
		}
		if (cursorCond) {
			conditions.push(cursorCond);
		}

		const rows = await tx
			.select()
			.from(copilotSessions)
			.where(and(...conditions))
			.orderBy(desc(copilotSessions.updatedAt), desc(copilotSessions.id))
			.limit(limit);

		return rows.map((r) => ({
			id: r.id,
			organizationId: r.organizationId,
			userId: r.userId,
			patientId: r.patientId,
			activeView: r.activeView,
			summary: r.summary,
			createdAt: r.createdAt,
			updatedAt: r.updatedAt,
		}));
	};

	return existingTx ? execute(existingTx) : withTenantReadCtx(organizationId, execute);
}
