/**
 * agentSessionRoutes.ts — Fastify Endpoints for Copilot Sessions & Dialogue History
 *
 * Implements:
 * - GET    /api/agent/sessions              — List dialogue sessions with patient & search filters
 * - POST   /api/agent/sessions              — Create new dialogue session
 * - GET    /api/agent/sessions/:id          — Get single session details
 * - PATCH  /api/agent/sessions/:id          — Update session metadata (activeView, summary, patientId)
 * - DELETE /api/agent/sessions/:id          — Delete session and cascade its messages
 * - GET    /api/agent/sessions/:id/messages — Get message history for session
 * - POST   /api/agent/sessions/:id/messages — Append message to session
 */

import type { FastifyInstance } from "fastify";
import { and, desc, eq, exists, ilike, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../db/keysetPagination.js";
import { copilotMessages, copilotSessions } from "../db/schema/copilot.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import {
	createSessionInDb,
	deleteSessionFromDb,
	getSessionFromDb,
	listSessionsFromDb,
	updateSessionInDb,
} from "../ai/session/copilotSessionDb.js";
import {
	addMessageToDb,
	getMessagesFromDb,
} from "../ai/session/copilotMessageDb.js";
import {
	ensureValidUuid,
	UUID_REGEX,
	type CopilotRole,
	type CopilotSessionRecord,
	type CopilotMessageRecord,
} from "../ai/session/copilotSessionTypes.js";

// Resilient in-memory fallback store when PostgreSQL constraint fails or during synthetic unit testing
interface MemorySession {
	id: string;
	organizationId: string;
	userId: string | null;
	patientId: string | null;
	activeView: string | null;
	summary: string | null;
	createdAt: Date;
	updatedAt: Date;
}

interface MemoryMessage {
	id: string;
	sessionId: string;
	role: CopilotRole;
	content: string;
	toolCalls: Record<string, unknown>[] | null;
	createdAt: Date;
}

export const MAX_FALLBACK_SESSIONS = 500;
export const MAX_FALLBACK_MESSAGES_PER_SESSION = 100;
export const FALLBACK_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const fallbackMessages = new BoundedTtlMap<string, MemoryMessage[]>({
	maxEntries: MAX_FALLBACK_SESSIONS,
	ttlMs: FALLBACK_SESSION_TTL_MS,
	touchOnGet: true,
});

const fallbackSessions = new BoundedTtlMap<string, MemorySession>({
	maxEntries: MAX_FALLBACK_SESSIONS,
	ttlMs: FALLBACK_SESSION_TTL_MS,
	touchOnGet: true,
	onEvict: (id) => {
		if (typeof id === "string") {
			fallbackMessages.delete(id);
		}
	},
});

export function cleanupExpiredFallbackSessions(currentTime?: number): number {
	const now = currentTime ?? Date.now();
	let evicted = fallbackSessions.pruneExpired(now);
	evicted += fallbackMessages.pruneExpired(now);

	for (const [id, session] of fallbackSessions.entries()) {
		if (now - session.updatedAt.getTime() > FALLBACK_SESSION_TTL_MS) {
			fallbackSessions.delete(id);
			fallbackMessages.delete(id);
			evicted++;
		}
	}

	return evicted;
}

export function saveFallbackSession(session: MemorySession): void {
	cleanupExpiredFallbackSessions();
	fallbackSessions.set(session.id, session);
}

export function appendFallbackMessage(sessionId: string, message: MemoryMessage): void {
	const existingList = fallbackMessages.get(sessionId) || [];
	existingList.push(message);
	while (existingList.length > MAX_FALLBACK_MESSAGES_PER_SESSION) {
		existingList.shift();
	}
	fallbackMessages.set(sessionId, existingList);

	const session = fallbackSessions.get(sessionId);
	if (session) {
		session.updatedAt = message.createdAt;
		fallbackSessions.set(sessionId, session);
	}
}

export function clearFallbackSessionsForTesting(): void {
	fallbackSessions.clear();
	fallbackMessages.clear();
}

export function getFallbackSessionsCountForTesting(): number {
	return fallbackSessions.size;
}

export function getFallbackMessagesForTesting(sessionId: string): readonly MemoryMessage[] {
	return fallbackMessages.get(sessionId) ?? [];
}

const createSessionBodySchema = z
	.object({
		id: z.string().optional(),
		patientId: z.string().uuid().nullable().optional(),
		activeView: z.string().nullable().optional(),
		summary: z.string().nullable().optional(),
		title: z.string().optional(),
	})
	.strict();

const updateSessionBodySchema = z
	.object({
		patientId: z.string().uuid().nullable().optional(),
		activeView: z.string().nullable().optional(),
		summary: z.string().nullable().optional(),
	})
	.strict();

const addMessageBodySchema = z
	.object({
		role: z.enum(["user", "assistant", "system", "tool"]),
		content: z.string().min(1, "Содержимое сообщения не может быть пустым"),
		toolCalls: z.array(z.record(z.unknown())).nullable().optional(),
		autoCompact: z.boolean().optional(),
	})
	.strict();

const listSessionsQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
		cursor: z.string().trim().max(120).optional(),
		q: z.string().max(200).optional(),
	})
	.strict();

const sessionMessagesQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).default(100),
		cursor: z.string().trim().max(120).optional(),
		order: z.enum(["asc", "desc"]).default("asc"),
	})
	.strict();

const sessionIdParamsSchema = z
	.object({
		id: z.string(),
	})
	.strict();

const SESSION_PREFIXES = [
	"/api/agent/sessions",
] as const;

export async function registerAgentSessionRoutes(server: FastifyInstance): Promise<void> {
	for (const prefix of SESSION_PREFIXES) {
		// ─── GET sessions ──────────────────────────────────────────────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: prefix,
			permission: "agent.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			handler: async ({ tx, principal, organizationId, request, reply }) => {
				const parseResult = listSessionsQuerySchema.safeParse(request.query ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректные параметры фильтрации сессий",
						details: parseResult.error.format(),
					});
				}
				const query = parseResult.data;

				let sessions: CopilotSessionRecord[];
				const searchNeedle = query.q?.trim();

				if (searchNeedle) {
					const pattern = `%${searchNeedle}%`;
					const conditions = [
						eq(copilotSessions.organizationId, organizationId),
						or(
							ilike(copilotSessions.summary, pattern),
							ilike(copilotSessions.activeView, pattern),
							sql`${copilotSessions.id}::text ILIKE ${pattern}`,
							exists(
								tx
									.select({ id: copilotMessages.id })
									.from(copilotMessages)
									.where(
										and(
											eq(copilotMessages.sessionId, copilotSessions.id),
											ilike(copilotMessages.content, pattern),
										),
									),
							),
						),
					];
					if (query.patientId) {
						conditions.push(eq(copilotSessions.patientId, query.patientId));
					}
					if (principal.userId) {
						const userCond = or(
							eq(copilotSessions.userId, principal.userId),
							isNull(copilotSessions.userId),
						);
						if (userCond) conditions.push(userCond);
					}
					const searchCursorCond = buildDescTimestampIdKeysetCondition(
						copilotSessions.updatedAt,
						copilotSessions.id,
						decodeTimestampIdCursor(query.cursor),
					);
					if (searchCursorCond) {
						conditions.push(searchCursorCond);
					}
					const rows = await tx
						.select()
						.from(copilotSessions)
						.where(and(...conditions))
						.orderBy(desc(copilotSessions.updatedAt), desc(copilotSessions.id))
						.limit(query.limit);
					sessions = rows.map((r) => ({
						id: r.id,
						organizationId: r.organizationId,
						userId: r.userId,
						patientId: r.patientId,
						activeView: r.activeView,
						summary: r.summary,
						createdAt: r.createdAt,
						updatedAt: r.updatedAt,
					}));
				} else {
					sessions = await listSessionsFromDb(
						organizationId,
						{
							userId: principal.userId ?? undefined,
							patientId: query.patientId,
							limit: query.limit,
							cursor: query.cursor,
						},
						tx,
					);
				}

				return {
					sessions,
					data: sessions,
					total: sessions.length,
				};
			},
		});

		// ─── POST sessions ─────────────────────────────────────────────────────────
		defineTenantMutation(server, {
			method: "POST",
			path: prefix,
			permission: "agent.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			execute: async ({ tx, principal, organizationId, request, reply }) => {
				const parseResult = createSessionBodySchema.safeParse(request.body ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректные параметры создания сессии",
						details: parseResult.error.format(),
					});
				}

				const body = parseResult.data;
				const sessionId = ensureValidUuid(body.id);
				const summary = body.summary || body.title || "Новый клинический диалог";

				const session = await createSessionInDb(
					{
						id: sessionId,
						organizationId,
						userId: principal.userId ?? null,
						patientId: body.patientId ?? null,
						activeView: body.activeView ?? "Одонтограмма",
						summary,
					},
					tx,
				);

				return reply.code(201).send({ ok: true, data: session, ...session });
			},
		});

		// ─── GET session by id ─────────────────────────────────────────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: `${prefix}/:id`,
			permission: "agent.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			paramsSchema: sessionIdParamsSchema,
			handler: async ({ tx, organizationId, params, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const session = await getSessionFromDb(id, organizationId, tx);
				if (session) {
					return { data: session, ...session };
				}
				return reply.code(404).send({ error: "NotFound", message: "Сессия диалога не найдена" });
			},
		});

		// ─── PATCH session by id ───────────────────────────────────────────────────
		defineTenantMutation(server, {
			method: "PATCH",
			path: `${prefix}/:id`,
			permission: "agent.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			paramsSchema: sessionIdParamsSchema,
			execute: async ({ tx, principal, organizationId, params, request, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const parseResult = updateSessionBodySchema.safeParse(request.body ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректные параметры обновления сессии",
						details: parseResult.error.format(),
					});
				}

				const body = parseResult.data;
				const updated = await updateSessionInDb(id, organizationId, body, tx);
				if (updated) {
					return { data: updated, ...updated };
				}

				return reply.code(404).send({ error: "NotFound", message: "Сессия диалога не найдена" });
			},
		});

		// ─── DELETE session by id ──────────────────────────────────────────────────
		defineTenantMutation(server, {
			method: "DELETE",
			path: `${prefix}/:id`,
			permission: "agent.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			paramsSchema: sessionIdParamsSchema,
			execute: async ({ tx, organizationId, params, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const dbDeleted = await deleteSessionFromDb(id, organizationId, tx);
				return { ok: true, deleted: dbDeleted, success: dbDeleted, id };
			},
		});

		// ─── GET session messages ──────────────────────────────────────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: `${prefix}/:id/messages`,
			permission: "agent.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			paramsSchema: sessionIdParamsSchema,
			handler: async ({ tx, organizationId, params, request, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const parseResult = sessionMessagesQuerySchema.safeParse(request.query ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректные параметры запроса сообщений",
						details: parseResult.error.format(),
					});
				}
				const query = parseResult.data;

				const messages: CopilotMessageRecord[] = await getMessagesFromDb(
					id,
					organizationId,
					query,
					tx,
				);

				return {
					sessionId: id,
					messages,
					data: messages,
					total: messages.length,
				};
			},
		});

		// ─── POST append message to session ────────────────────────────────────────
		defineTenantMutation(server, {
			method: "POST",
			path: `${prefix}/:id/messages`,
			permission: "agent.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			paramsSchema: sessionIdParamsSchema,
			execute: async ({ tx, principal, organizationId, params, request, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const parseResult = addMessageBodySchema.safeParse(request.body ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректное сообщение для сессии",
						details: parseResult.error.format(),
					});
				}

				const body = parseResult.data;
				const existingSession = await getSessionFromDb(id, organizationId, tx);
				if (!existingSession) {
					return reply.code(404).send({
						error: "NotFound",
						message: "Сессия диалога не найдена",
					});
				}

				const message = await addMessageToDb(
					{
						sessionId: id,
						organizationId,
						userId: principal?.userId ?? null,
						role: body.role,
						content: body.content,
						toolCalls: body.toolCalls,
						autoCompact: body.autoCompact,
					},
					tx,
				);

				return reply.code(201).send({ ok: true, data: message, ...message });
			},
		});
	}
}
