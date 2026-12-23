/**
 * agentSessionRoutes.ts — Fastify Endpoints for Copilot Sessions, Dialogue History & 08S-SYNC
 *
 * Implements:
 * - GET    /api/agent/sessions                     — List dialogue sessions with patient & search filters
 * - POST   /api/agent/sessions                     — Create new dialogue session
 * - GET    /api/agent/sessions/:id                 — Get single session details
 * - PATCH  /api/agent/sessions/:id                 — Update session metadata (HLC LWW: title, pinned, archivedAt, pendingDraftJson)
 * - DELETE /api/agent/sessions/:id                 — Soft-delete session (tombstone) and broadcast sync event
 * - GET    /api/agent/sessions/:id/messages        — Get message history for session (with runtimeMode/seq)
 * - POST   /api/agent/sessions/:id/messages        — Append message to session + monotonic event log
 * - GET    /api/agent/sessions/:id/events          — Keyset delta events (`?afterSeq=0&limit=100`)
 * - POST   /api/agent/sessions/:id/runs/:runId/stop — Stop active run + broadcast `run_stopped`
 */

import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, desc, eq, exists, ilike, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { hlcTimestampStringSchema, normalizeLegacyRuntimeMode } from "@dental/shared";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../db/keysetPagination.js";
import { copilotMessages, copilotSessions } from "../db/schema/copilot.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import {
	listCopilotEventsAfterSeq,
	stopCopilotRunInTx,
} from "../ai/session/copilotEventLogDb.js";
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
	normalizeOptionalRuntimeMode,
	normalizeStoredTaintedLabels,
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

const runtimeModeInputSchema = z.enum([
	"web_browser",
	"desktop_native",
	"android_capacitor",
	"chairside_tablet",
	"mobile_tablet",
]);

const createSessionBodySchema = z
	.object({
		id: z.string().optional(),
		patientId: z.string().uuid().nullable().optional(),
		activeView: z.string().nullable().optional(),
		summary: z.string().nullable().optional(),
		title: z.string().max(300).optional(),
		pinned: z.boolean().optional(),
		hlcTs: hlcTimestampStringSchema.optional(),
		deviceId: z.string().min(1).max(128).optional(),
		runtimeMode: runtimeModeInputSchema.optional(),
	})
	.strict();

const updateSessionBodySchema = z
	.object({
		patientId: z.string().uuid().nullable().optional(),
		activeView: z.string().nullable().optional(),
		summary: z.string().nullable().optional(),
		title: z.string().max(300).nullable().optional(),
		pinned: z.boolean().optional(),
		archivedAt: z.string().datetime().nullable().optional(),
		pendingDraftJson: z.record(z.string(), z.unknown()).nullable().optional(),
		hlcTs: hlcTimestampStringSchema.optional(),
		deviceId: z.string().min(1).max(128).optional(),
		runtimeMode: runtimeModeInputSchema.optional(),
	})
	.strict();

const addMessageBodySchema = z
	.object({
		role: z.enum(["user", "assistant", "system", "tool"]),
		content: z.string().min(1, "Содержимое сообщения не может быть пустым"),
		toolCalls: z.array(z.record(z.unknown())).nullable().optional(),
		autoCompact: z.boolean().optional(),
		deviceId: z.string().min(1).max(128).optional(),
		runtimeMode: runtimeModeInputSchema.optional(),
		runId: z.string().uuid().optional(),
		hlcTs: hlcTimestampStringSchema.optional(),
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

const sessionEventsQuerySchema = z
	.object({
		afterSeq: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
		limit: z.coerce.number().int().min(1).max(500).default(100),
	})
	.strict();

const stopRunBodySchema = z
	.object({
		deviceId: z.string().min(1).max(128).optional(),
		runtimeMode: runtimeModeInputSchema.optional(),
		reason: z.string().max(400).optional(),
		hlcTs: hlcTimestampStringSchema.optional(),
	})
	.strict();

const sessionIdParamsSchema = z
	.object({
		id: z.string(),
	})
	.strict();

const stopRunParamsSchema = z
	.object({
		id: z.string(),
		runId: z.string(),
	})
	.strict();

function readHeaderString(request: FastifyRequest, name: string): string | undefined {
	const raw = request.headers[name];
	if (typeof raw === "string" && raw.trim().length > 0) {
		return raw.trim();
	}
	return undefined;
}

function readClientMutationIdFromRequest(request: FastifyRequest): string | undefined {
	const key = readHeaderString(request, "idempotency-key");
	return key && UUID_REGEX.test(key) ? key.toLowerCase() : undefined;
}

function resolveRequestRuntimeMode(
	request: FastifyRequest,
	bodyRuntimeMode?: string | null,
): "web_browser" | "desktop_native" | "android_capacitor" {
	const raw =
		bodyRuntimeMode ??
		readHeaderString(request, "x-agent-runtime") ??
		(readHeaderString(request, "x-capacitor-platform")?.toLowerCase() === "android"
			? "android_capacitor"
			: "web_browser");
	return normalizeLegacyRuntimeMode(raw);
}

function isForeignUserSession(
	sessionOwnerUserId: string | null | undefined,
	principalUserId: string | null | undefined,
): boolean {
	return Boolean(
		sessionOwnerUserId &&
			principalUserId &&
			sessionOwnerUserId !== principalUserId,
	);
}

export async function registerAgentSessionRoutes(server: FastifyInstance): Promise<void> {
		// ─── GET sessions ──────────────────────────────────────────────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: "/api/agent/sessions",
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
						isNull(copilotSessions.deletedAt),
						or(
							ilike(copilotSessions.title, pattern),
							ilike(copilotSessions.summary, pattern),
							ilike(copilotSessions.activeView, pattern),
							sql`${copilotSessions.id}::text ILIKE ${pattern}`,
							exists(
								tx
									.select({ id: copilotMessages.id })
									.from(copilotMessages)
									.where(
										and(
											eq(copilotMessages.organizationId, organizationId),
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
						.orderBy(
							desc(copilotSessions.pinned),
							desc(copilotSessions.updatedAt),
							desc(copilotSessions.id),
						)
						.limit(query.limit);
					sessions = rows.map((r) => ({
						id: r.id,
						organizationId: r.organizationId,
						userId: r.userId,
						patientId: r.patientId,
						activeView: r.activeView,
						summary: r.summary,
						title: r.title ?? r.summary ?? null,
						pinned: Boolean(r.pinned),
						archivedAt: r.archivedAt ?? null,
						deletedAt: r.deletedAt ?? null,
						lastSeq: Number(r.lastSeq ?? 0),
						hlcTs: r.hlcTs ?? null,
						runStatus: r.runStatus ?? "idle",
						activeRunId: r.activeRunId ?? null,
						pendingDraftJson: r.pendingDraftJson ?? null,
						taintedLabels: normalizeStoredTaintedLabels(r.taintedLabels),
						lastDeviceId: r.lastDeviceId ?? null,
						lastRuntimeMode: normalizeOptionalRuntimeMode(r.lastRuntimeMode),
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
			path: "/api/agent/sessions",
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
				const title = body.title || body.summary || "Новый клинический диалог";
				const summary = body.summary || body.title || "Новый клинический диалог";

				const session = await createSessionInDb(
					{
						id: sessionId,
						organizationId,
						userId: principal.userId ?? null,
						patientId: body.patientId ?? null,
						activeView: body.activeView ?? "Одонтограмма",
						summary,
						title,
						pinned: body.pinned ?? false,
						hlcTs: body.hlcTs,
						deviceId: body.deviceId ?? readHeaderString(request, "x-device-id"),
						runtimeMode: resolveRequestRuntimeMode(request, body.runtimeMode),
						clientMutationId: readClientMutationIdFromRequest(request),
					},
					tx,
				);

				return reply.code(201).send({ ok: true, data: session, ...session });
			},
		});

		// ─── GET session by id ─────────────────────────────────────────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: "/api/agent/sessions/:id",
			permission: "agent.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			paramsSchema: sessionIdParamsSchema,
			handler: async ({ tx, principal, organizationId, params, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const session = await getSessionFromDb(id, organizationId, tx);
				if (!session) {
					return reply.code(404).send({ error: "NotFound", message: "Сессия диалога не найдена" });
				}
				if (isForeignUserSession(session.userId, principal.userId)) {
					return reply.code(403).send({ error: "Forbidden", message: "Доступ к чужой сессии ассистента запрещён" });
				}
				return { data: session, ...session };
			},
		});

		// ─── PATCH session by id ───────────────────────────────────────────────────
		defineTenantMutation(server, {
			method: "PATCH",
			path: "/api/agent/sessions/:id",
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

				const existing = await getSessionFromDb(id, organizationId, tx);
				if (!existing) {
					return reply.code(404).send({ error: "NotFound", message: "Сессия диалога не найдена" });
				}
				if (isForeignUserSession(existing.userId, principal.userId)) {
					return reply.code(403).send({ error: "Forbidden", message: "Доступ к чужой сессии ассистента запрещён" });
				}

				const body = parseResult.data;
				const updated = await updateSessionInDb(
					id,
					organizationId,
					{
						patientId: body.patientId,
						activeView: body.activeView,
						summary: body.summary,
						title: body.title,
						pinned: body.pinned,
						archivedAt: body.archivedAt,
						pendingDraftJson: body.pendingDraftJson,
						hlcTs: body.hlcTs,
						userId: principal.userId ?? undefined,
						deviceId: body.deviceId ?? readHeaderString(request, "x-device-id"),
						runtimeMode: resolveRequestRuntimeMode(request, body.runtimeMode),
						clientMutationId: readClientMutationIdFromRequest(request),
					},
					tx,
				);
				if (updated) {
					return { data: updated, ...updated };
				}

				return reply.code(404).send({ error: "NotFound", message: "Сессия диалога не найдена" });
			},
		});

		// ─── DELETE session by id ──────────────────────────────────────────────────
		defineTenantMutation(server, {
			method: "DELETE",
			path: "/api/agent/sessions/:id",
			permission: "agent.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			paramsSchema: sessionIdParamsSchema,
			execute: async ({ tx, principal, organizationId, params, request, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const existing = await getSessionFromDb(id, organizationId, tx);
				if (existing && isForeignUserSession(existing.userId, principal.userId)) {
					return reply.code(403).send({ error: "Forbidden", message: "Доступ к чужой сессии ассистента запрещён" });
				}

				const dbDeleted = await deleteSessionFromDb(id, organizationId, tx, {
					userId: principal.userId ?? null,
					deviceId: readHeaderString(request, "x-device-id"),
					runtimeMode: resolveRequestRuntimeMode(request),
					clientMutationId: readClientMutationIdFromRequest(request),
				});
				return { ok: true, deleted: dbDeleted, success: dbDeleted, id };
			},
		});

		// ─── GET session messages ──────────────────────────────────────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: "/api/agent/sessions/:id/messages",
			permission: "agent.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			paramsSchema: sessionIdParamsSchema,
			handler: async ({ tx, principal, organizationId, params, request, reply }) => {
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

				const existing = await getSessionFromDb(id, organizationId, tx);
				if (existing && isForeignUserSession(existing.userId, principal.userId)) {
					return reply.code(403).send({ error: "Forbidden", message: "Доступ к чужой сессии ассистента запрещён" });
				}

				const messages: CopilotMessageRecord[] = await getMessagesFromDb(
					id,
					organizationId,
					query,
					tx,
				);

				return {
					sessionId: id,
					runtimeMode: existing?.lastRuntimeMode ?? null,
					messages,
					data: messages,
					total: messages.length,
				};
			},
		});

		// ─── POST append message to session ────────────────────────────────────────
		defineTenantMutation(server, {
			method: "POST",
			path: "/api/agent/sessions/:id/messages",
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
				if (isForeignUserSession(existingSession.userId, principal.userId)) {
					return reply.code(403).send({
						error: "Forbidden",
						message: "Доступ к чужой сессии ассистента запрещён",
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
						deviceId: body.deviceId ?? readHeaderString(request, "x-device-id"),
						runtimeMode: resolveRequestRuntimeMode(request, body.runtimeMode),
						clientMutationId: readClientMutationIdFromRequest(request),
						runId: body.runId,
						hlcTs: body.hlcTs,
					},
					tx,
				);

				return reply.code(201).send({ ok: true, data: message, ...message });
			},
		});

		// ─── GET session event log delta (`?afterSeq=0&limit=100`) ──────────────────
		defineTenantQuery(server, {
			method: "GET",
			path: "/api/agent/sessions/:id/events",
			permission: "agent.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			paramsSchema: sessionIdParamsSchema,
			handler: async ({ tx, principal, organizationId, params, request, reply }) => {
				const { id } = params;
				if (!UUID_REGEX.test(id)) {
					return reply.code(400).send({ error: "InvalidUUID", message: "ID сессии должен быть UUID" });
				}

				const parseResult = sessionEventsQuerySchema.safeParse(request.query ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректные параметры запроса событий сессии",
						details: parseResult.error.format(),
					});
				}

				const { afterSeq, limit } = parseResult.data;
				const result = await listCopilotEventsAfterSeq(tx, organizationId, id, afterSeq, limit);
				if (!result) {
					return reply.code(404).send({
						error: "NotFound",
						message: "Сессия диалога не найдена",
					});
				}

				if (isForeignUserSession(result.sessionOwnerUserId, principal.userId)) {
					return reply.code(403).send({
						error: "Forbidden",
						message: "Доступ к событиям чужой сессии ассистента запрещён",
					});
				}

				return {
					...result.delta,
					runtimeMode: result.sessionRuntimeMode,
					runStatus: result.runStatus,
					activeRunId: result.activeRunId,
					taintedLabels: result.taintedLabels,
					data: result.delta,
				};
			},
		});

		// ─── POST stop active run (`POST /api/agent/sessions/:id/runs/:runId/stop`) ─
		defineTenantMutation(server, {
			method: "POST",
			path: "/api/agent/sessions/:id/runs/:runId/stop",
			permission: "agent.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			paramsSchema: stopRunParamsSchema,
			execute: async ({ tx, principal, organizationId, params, request, reply }) => {
				const { id, runId } = params;
				if (!UUID_REGEX.test(id) || !UUID_REGEX.test(runId)) {
					return reply.code(400).send({
						error: "InvalidUUID",
						message: "ID сессии и запуска должны быть валидными UUID",
					});
				}

				const parseResult = stopRunBodySchema.safeParse(request.body ?? {});
				if (!parseResult.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректные параметры остановки запуска",
						details: parseResult.error.format(),
					});
				}

				const existingSession = await getSessionFromDb(id, organizationId, tx, {
					includeDeleted: true,
				});
				if (!existingSession) {
					return reply.code(404).send({
						error: "NotFound",
						message: "Сессия диалога не найдена",
					});
				}
				if (isForeignUserSession(existingSession.userId, principal.userId)) {
					return reply.code(403).send({
						error: "Forbidden",
						message: "Остановка запуска в чужой сессии запрещена",
					});
				}

				const body = parseResult.data;
				const stopped = await stopCopilotRunInTx(tx, {
					organizationId,
					sessionId: id,
					runId,
					userId: principal.userId ?? null,
					requestedByDeviceId: body.deviceId ?? readHeaderString(request, "x-device-id"),
					runtimeMode: resolveRequestRuntimeMode(request, body.runtimeMode),
					reason: body.reason,
					clientMutationId: readClientMutationIdFromRequest(request),
					hlcTs: body.hlcTs,
				});

				if (!stopped) {
					return reply.code(404).send({
						error: "NotFound",
						message: "Сессия диалога не найдена",
					});
				}

				return {
					ok: true,
					sessionId: id,
					runId,
					...stopped,
					data: stopped,
				};
			},
		});
}
