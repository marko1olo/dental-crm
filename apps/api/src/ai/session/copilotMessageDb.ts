/**
 * copilotMessageDb.ts — PostgreSQL message operations and context compaction for DENTE Copilot.
 *
 * Sweet Spot: ~210 lines.
 */

import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import {
	buildAscTimestampIdKeysetCondition,
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { copilotMessages, copilotSessions } from "../../db/schema/copilot.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	compactMessageHistory,
	normalizeLegacyRuntimeMode,
	type CompactorOptions,
} from "@dental/shared";
import { appendCopilotEventInTx } from "./copilotEventLogDb.js";
import { getOrCreateSessionInDb } from "./copilotSessionDb.js";

const DB_SESSION_AUTO_COMPACT_THRESHOLD = 100;
import {
	type AddMessageParams,
	type CopilotMessageRecord,
	type CopilotRole,
	type CopilotSessionRecord,
	ensureValidUuid,
	normalizeOptionalRuntimeMode,
	UUID_REGEX,
} from "./copilotSessionTypes.js";

function mapMessageRow(row: typeof copilotMessages.$inferSelect): CopilotMessageRecord {
	return {
		id: row.id,
		organizationId: row.organizationId,
		sessionId: row.sessionId,
		seq: row.seq !== null && row.seq !== undefined ? Number(row.seq) : null,
		deviceId: row.deviceId ?? null,
		runtimeMode: normalizeOptionalRuntimeMode(row.runtimeMode),
		role: normalizeCopilotRole(row.role),
		content: row.content,
		toolCalls: normalizeToolCalls(row.toolCalls),
		createdAt: row.createdAt,
	};
}

function normalizeCopilotRole(value: unknown): CopilotRole {
	if (value === "user" || value === "assistant" || value === "system" || value === "tool") {
		return value;
	}
	throw new Error(`Некорректная роль сообщения Copilot в БД: ${String(value)}`);
}

function normalizeToolCalls(value: unknown): Record<string, unknown>[] | null {
	if (!Array.isArray(value)) {
		return null;
	}
	const valid = value.filter(isPlainRecord);
	if (valid.length === 0) {
		return value.length === 0 ? [] : null;
	}
	return valid;
}

/**
 * Appends a message to the persistent PostgreSQL store and optionally auto-compacts context when > 15 messages.
 */
export async function addMessageToDb(
	params: AddMessageParams,
	existingTx?: TenantDb,
): Promise<CopilotMessageRecord> {
	const sessionId = ensureValidUuid(params.sessionId);
	const orgId = params.organizationId;
	const now = new Date();
	const resolvedRuntimeMode = params.runtimeMode
		? normalizeLegacyRuntimeMode(params.runtimeMode)
		: "web_browser";
	const resolvedDeviceId = params.deviceId ?? null;

	const execute = async (tx: TenantDb): Promise<CopilotMessageRecord> => {
		await tx
			.insert(copilotSessions)
			.values({
				id: sessionId,
				organizationId: orgId,
				userId: params.userId ?? null,
				patientId: null,
				activeView: null,
				summary: null,
				lastDeviceId: resolvedDeviceId,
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
					updatedAt: now,
				},
			});

		let assignedSeq: number | null = null;
		if (
			params.emitEvent !== false &&
			(params.role === "user" || params.role === "assistant")
		) {
			const eventType = params.role === "user" ? "user_message" : "assistant_message";
			const eventPayload: Record<string, unknown> =
				params.role === "user"
					? { content: params.content, source: "text" }
					: {
							content: params.content,
							...(params.turnSummary ? { turnSummary: params.turnSummary } : {}),
						};
			const appended = await appendCopilotEventInTx(tx, {
				organizationId: orgId,
				sessionId,
				userId: params.userId,
				eventType,
				payload: eventPayload,
				deviceId: resolvedDeviceId,
				runtimeMode: resolvedRuntimeMode,
				clientMutationId: params.clientMutationId,
				runId: params.runId,
				hlcTs: params.hlcTs,
			});
			assignedSeq = appended.seq;
		}

		const [row] = await tx
			.insert(copilotMessages)
			.values({
				organizationId: orgId,
				sessionId,
				seq: assignedSeq,
				deviceId: resolvedDeviceId,
				runtimeMode: resolvedRuntimeMode,
				role: params.role,
				content: params.content,
				toolCalls: params.toolCalls ?? null,
				createdAt: now,
			})
			.onConflictDoNothing()
			.returning();

		let finalRow = row;
		if (!finalRow && assignedSeq !== null) {
			const [existingBySeq] = await tx
				.select()
				.from(copilotMessages)
				.where(
					and(
						eq(copilotMessages.organizationId, orgId),
						eq(copilotMessages.sessionId, sessionId),
						eq(copilotMessages.seq, assignedSeq),
					),
				)
				.limit(1);
			finalRow = existingBySeq;
		}

		if (!finalRow) {
			throw new Error("Не удалось сохранить сообщение копайлота в PostgreSQL");
		}

		// Touch session updatedAt
		await tx
			.update(copilotSessions)
			.set({ updatedAt: now })
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, orgId),
				),
			);

		if (params.autoCompact !== false) {
			const [countRes] = await tx
				.select({ total: count() })
				.from(copilotMessages)
				.where(
					and(
						eq(copilotMessages.organizationId, orgId),
						eq(copilotMessages.sessionId, sessionId),
					),
				);
			const messageCount = Number(countRes?.total ?? 0);
			if (messageCount > DB_SESSION_AUTO_COMPACT_THRESHOLD) {
				await compactSessionInDb(sessionId, orgId, undefined, tx);
			}
		}

		return mapMessageRow(finalRow);
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(orgId, execute);
}

/**
 * Retrieves messages for a session ordered chronologically.
 */
export async function getMessagesFromDb(
	sessionId: string,
	organizationId: string,
	options?: {
		limit?: number | undefined;
		cursor?: string | undefined;
		order?: ("asc" | "desc") | undefined;
	},
	existingTx?: TenantDb,
): Promise<CopilotMessageRecord[]> {
	if (!UUID_REGEX.test(sessionId)) {
		return [];
	}

	const limit = options?.limit ?? 100;
	const isDesc = options?.order === "desc";
	const orderDirection = isDesc ? desc : asc;
	const parsedCursor = decodeTimestampIdCursor(options?.cursor);
	const cursorCond = isDesc
		? buildDescTimestampIdKeysetCondition(
				copilotMessages.createdAt,
				copilotMessages.id,
				parsedCursor,
			)
		: buildAscTimestampIdKeysetCondition(
				copilotMessages.createdAt,
				copilotMessages.id,
				parsedCursor,
			);

	const execute = async (tx: TenantDb): Promise<CopilotMessageRecord[]> => {
		// Check session ownership for tenant security
		const sessionExists = await tx
			.select({ id: copilotSessions.id })
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.limit(1);

		if (sessionExists.length === 0) {
			return [];
		}

		const conditions = [
			eq(copilotMessages.organizationId, organizationId),
			eq(copilotMessages.sessionId, sessionId),
		];
		if (cursorCond) {
			conditions.push(cursorCond);
		}

		const rows = await tx
			.select()
			.from(copilotMessages)
			.where(and(...conditions))
			.orderBy(orderDirection(copilotMessages.createdAt), orderDirection(copilotMessages.id))
			.limit(limit);

		return rows.map(mapMessageRow);
	};

	return existingTx ? execute(existingTx) : withTenantReadCtx(organizationId, execute);
}

/**
 * Counts total messages in a session.
 */
export async function getMessageCountFromDb(
	sessionId: string,
	organizationId: string,
	existingTx?: TenantDb,
): Promise<number> {
	if (!UUID_REGEX.test(sessionId)) {
		return 0;
	}

	const execute = async (tx: TenantDb): Promise<number> => {
		const sessionExists = await tx
			.select({ id: copilotSessions.id })
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.limit(1);

		if (sessionExists.length === 0) {
			return 0;
		}

		const [res] = await tx
			.select({ total: count() })
			.from(copilotMessages)
			.where(eq(copilotMessages.sessionId, sessionId));

		return Number(res?.total ?? 0);
	};

	return existingTx ? execute(existingTx) : withTenantReadCtx(organizationId, execute);
}

/**
 * Compacts dialogue history for a session: compresses older messages into `session.summary`.
 */
export async function compactSessionInDb(
	sessionId: string,
	organizationId: string,
	options?: CompactorOptions,
	existingTx?: TenantDb,
): Promise<{
	compacted: boolean;
	summary: string | null;
	totalMessages: number;
	retainedCount: number;
}> {
	if (!UUID_REGEX.test(sessionId)) {
		return {
			compacted: false,
			summary: null,
			totalMessages: 0,
			retainedCount: 0,
		};
	}

	const runCompaction = async (tx: TenantDb) => {
		const [sessionRow] = await tx
			.select()
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!sessionRow) {
			return {
				compacted: false,
				summary: null,
				totalMessages: 0,
				retainedCount: 0,
			};
		}

		const rows = await tx
			.select()
			.from(copilotMessages)
			.where(
				and(
					eq(copilotMessages.organizationId, organizationId),
					eq(copilotMessages.sessionId, sessionId),
				),
			)
			.orderBy(asc(copilotMessages.createdAt))
			.limit(500);

		const allMessages: CopilotMessageRecord[] = rows.map(mapMessageRow);

		const compactionResult = compactMessageHistory(
			allMessages,
			sessionRow.summary,
			options,
		);

		if (compactionResult.compacted) {
			await tx
				.update(copilotSessions)
				.set({
					summary: compactionResult.summary,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(copilotSessions.id, sessionId),
						eq(copilotSessions.organizationId, organizationId),
					),
				);
		}

		return {
			compacted: compactionResult.compacted,
			summary: compactionResult.summary || sessionRow.summary,
			totalMessages: compactionResult.totalMessagesCount,
			retainedCount: compactionResult.retainedMessages.length,
		};
	};

	if (existingTx) {
		return await runCompaction(existingTx);
	}
	return await withTenantWriteCtx(organizationId, runCompaction);
}

/**
 * Retrieves complete session context ready for LLM invocation:
 * Returns active session metadata, latest compacted summary, and the recent messages slice.
 */
export async function getSessionContextFromDb(
	sessionId: string,
	organizationId: string,
	options?: { maxRecentMessages?: number | undefined },
): Promise<{
	session: CopilotSessionRecord;
	summary: string | null;
	recentMessages: CopilotMessageRecord[];
	totalMessageCount: number;
}> {
	const session = await getOrCreateSessionInDb(sessionId, organizationId);
	const allMessages = await getMessagesFromDb(sessionId, organizationId, {
		order: "asc",
		limit: 500,
	});

	const maxRecent = options?.maxRecentMessages ?? 10;
	const recentMessages =
		allMessages.length > maxRecent
			? allMessages.slice(allMessages.length - maxRecent)
			: allMessages;

	return {
		session,
		summary: session.summary,
		recentMessages,
		totalMessageCount: allMessages.length,
	};
}

/**
 * Deletes specific messages or cleans up older message slices.
 */
export async function deleteMessagesFromDb(
	sessionId: string,
	organizationId: string,
	messageIds?: string[],
	existingTx?: TenantDb,
): Promise<number> {
	if (!UUID_REGEX.test(sessionId)) {
		return 0;
	}

	const execute = async (tx: TenantDb): Promise<number> => {
		const sessionExists = await tx
			.select({ id: copilotSessions.id })
			.from(copilotSessions)
			.where(
				and(
					eq(copilotSessions.id, sessionId),
					eq(copilotSessions.organizationId, organizationId),
				),
			)
			.limit(1);

		if (sessionExists.length === 0) {
			return 0;
		}

		if (messageIds && messageIds.length > 0) {
			const validIds = messageIds.filter((id) => UUID_REGEX.test(id));
			if (validIds.length === 0) return 0;

			const res = await tx
				.delete(copilotMessages)
				.where(
					and(
						eq(copilotMessages.sessionId, sessionId),
						inArray(copilotMessages.id, validIds),
					),
				)
				.returning({ id: copilotMessages.id });

			return res.length;
		}

		const res = await tx
			.delete(copilotMessages)
			.where(eq(copilotMessages.sessionId, sessionId))
			.returning({ id: copilotMessages.id });

		return res.length;
	};

	return existingTx ? execute(existingTx) : withTenantWriteCtx(organizationId, execute);
}
