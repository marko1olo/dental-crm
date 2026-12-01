import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	sanitizeAuditPayload,
	staffActionAuditEntrySchema,
} from "@dental/shared";
import { auditFromRequest } from "../clinicalAuditService.js";
import type { TenantDb } from "../db/client.js";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
} from "../core/routeFactories.js";
import { ADMIN_ROLES } from "../security/identity.js";
import type { VerifiedPrincipal } from "../security/unifiedAuthPerimeter.js";
import { clinicalAuditLogs, auditEvents } from "../db/schema.js";
import { getMedicalAccessAuditTrailFromDb } from "../security/medicalAuditTrail.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";

const auditQuerySchema = z
	.object({
		entityType: z.string().trim().min(1).max(100).optional(),
		entityId: z.string().trim().min(1).max(255).optional(),
		actorUserId: z.string().uuid().optional(),
		action: z.string().trim().min(1).max(100).optional(),
		startDate: z.string().trim().optional(),
		endDate: z.string().trim().optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

const medicalAccessQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		actorUserId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

const ingestAuditEntrySchema = staffActionAuditEntrySchema
	.extend({
		organizationId: z.string().uuid().optional(),
	})
	.strict();

/*
 * ЗДЕСЬ СТОЯЛА ТРЕТЬЯ ФУНКЦИЯ `recordAuditEvent`, И ОНА УДАЛЕНА.
 *
 * ЧТО ЭТО БЫЛО. `export async function recordAuditEvent(params: { organizationId,
 * actorUserId?, entityType, entityId, action, reason? })` — писатель в
 * `audit_events`, единственный из четырёх, у которого автор события был
 * обязательной частью замысла, обёрнутый в `try/catch` с `console.error` и без
 * проброса.
 *
 * ПОЧЕМУ УДАЛЁН. У него НОЛЬ импортёров. Census по всему дереву (`rg`, 4977
 * файлов, скоуп без node_modules/dist/.git): строку `routes/audit.js` импортирует
 * ровно один модуль — `server.ts:47`, и берёт он оттуда `registerAuditRoutes`,
 * а не эту функцию. Ни одного вызова, ни одного теста. Это мёртвый код.
 *
 * ПОЧЕМУ ЭТО НЕ БЕЗОБИДНО, а именно опасно — прецедент лежит в соседнем файле,
 * `clinicalAuditService.ts:91-97`, где по этой же причине была удалена
 * `assertTenantMatch`: «Форма "объявлен, снабжён инструкцией по применению и не
 * вызван" — ровно та, в которой в этом дереве стояла настоящая дыра в
 * расписании... инженер, проверяющий [работает ли механизм], находит его поиском
 * и получает ложное спокойствие». Здесь ровно тот же случай, усиленный тем, что
 * функция называется так же, как две другие: инженер, ищущий «а есть ли писатель
 * журнала с автором», находил ТРИ одноимённые функции и не мог за разумное время
 * понять, какая работает. Работали две другие, обе без автора.
 *
 * ЧТО ДЕЛАТЬ ВМЕСТО НЕЁ. Писатель с автором уже есть и живой —
 * `recordAuditEventInDb` в `db/auditQuery.ts:6`. Он принимает `actorUserId`,
 * возвращает записанное событие и, в отличие от удалённой, НЕ проглатывает
 * отказ. То же указание уже дано в `routes/clinical.ts:328-330`.
 *
 * ПОВЕДЕНИЕ НЕ ИЗМЕНИЛОСЬ: удаление функции с нулём вызовов не может изменить
 * поведение, и это подтверждается компилятором (`npm run typecheck`).
 */

export async function registerAuditRoutes(app: FastifyInstance) {
	const requireAuditAdminPermission = {
		customCheck: (
			principal: VerifiedPrincipal,
			_request: FastifyRequest,
			reply: FastifyReply,
		): boolean => {
			const normalizedRole = principal.role.toLowerCase();
			const allowed = ADMIN_ROLES.some(
				(role) => role.toLowerCase() === normalizedRole,
			);
			if (!allowed) {
				reply.status(403).send({
					error: "Forbidden",
					message: "Недостаточно прав для просмотра журнала аудита.",
				});
				return false;
			}
			return true;
		},
	};

	const staffOnlyAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	};

	// GET /api/audit/logs — Read audit trail
	// Мандат 8v [SEC-08]: Журнал действий доступен СТРОГО владельцам и администраторам клиники (owner/admin/administrator).
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/audit/logs",
		permission: requireAuditAdminPermission,
		authOptions: staffOnlyAuthOptions,
		handler: async ({ organizationId, principal, runReadTx, request, reply }) => {
			if (!organizationId || !principal) {
				return reply.status(401).send({ error: "Unauthorized" });
			}
			const orgId = organizationId;
			const queryParsed = auditQuerySchema.safeParse(request.query ?? {});
			if (!queryParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса журнала аудита.",
					issues: queryParsed.error.issues,
				});
			}
			const query = queryParsed.data;
			const conditions = [eq(auditEvents.organizationId, orgId)];

			if (query.entityType) {
				conditions.push(eq(auditEvents.entityType, query.entityType));
			}
			if (query.entityId) {
				conditions.push(eq(auditEvents.entityId, query.entityId));
			}
			if (query.actorUserId) {
				conditions.push(eq(auditEvents.actorUserId, query.actorUserId));
			}
			if (query.action) {
				conditions.push(eq(auditEvents.action, query.action));
			}
			if (query.startDate) {
				const start = new Date(query.startDate);
				if (Number.isNaN(start.getTime())) {
					return reply.status(400).send({
						error: "ValidationError",
						message: "Некорректный формат startDate.",
					});
				}
				conditions.push(gte(auditEvents.createdAt, start));
			}
			if (query.endDate) {
				const end = new Date(query.endDate);
				if (Number.isNaN(end.getTime())) {
					return reply.status(400).send({
						error: "ValidationError",
						message: "Некорректный формат endDate.",
					});
				}
				conditions.push(lte(auditEvents.createdAt, end));
			}

			const logs = await runReadTx(async (tx) =>
				tx
					.select()
					.from(auditEvents)
					.where(and(...conditions))
					.orderBy(desc(auditEvents.createdAt))
					.limit(query.limit),
			);

			/*
			 * ЧТЕНИЕ ЖУРНАЛА — САМО ПО СЕБЕ СОБЫТИЕ, И ЕГО НАДО ЗАПИСАТЬ.
			 *
			 * ПП-1119 п.15 (УЗ-2) требует, чтобы доступ к содержанию электронного
			 * журнала сообщений имели только те, кому он нужен по служебным
			 * обязанностям. Ограничение доступа без записи о фактическом доступе не
			 * проверяемо: нельзя ответить на вопрос «кто читал журнал», а значит нельзя
			 * и доказать, что требование выполняется.
			 *
			 * Действие `VIEW_AUDIT_LOG` было объявлено в `clinicalAuditService.ts:23`
			 * с самого начала и не использовалось нигде — сервис целиком не имел ни
			 * одного вызова вне собственного теста. Это первый его боевой вызывающий.
			 *
			 * ПОЧЕМУ ЗДЕСЬ ОТКАЗ ЖУРНАЛА НЕ РОНЯЕТ ОТВЕТ, в отличие от `audit.ts`.
			 * Чтение не меняет ни медицинских данных, ни денег: если мета-запись не
			 * прошла, отменять нечего, а отказ в чтении журнала мешал бы разбору
			 * инцидента ровно тогда, когда журнал нужнее всего. `writeClinicalAuditLog`
			 * по построению не бросает (`clinicalAuditService.ts:39`), а её отказ уходит
			 * в аварийный канал с полным содержимым события.
			 */
			await auditFromRequest(request, {
				organizationId: orgId,
				userId: principal.userId ?? null,
				action: "VIEW_AUDIT_LOG",
				entityType: "audit_log",
				entityId: auditScopeDescriptor(query),
			});

			return reply.status(200).send({ logs });
		},
	});

	// GET /api/audit/medical-access — 152-ФЗ аудит доступа к медицинским картам и диагнозам
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/audit/medical-access",
		permission: requireAuditAdminPermission,
		authOptions: staffOnlyAuthOptions,
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId || !principal) {
				return reply.status(401).send({ error: "Unauthorized" });
			}
			const orgId = organizationId;
			const queryParsed = medicalAccessQuerySchema.safeParse(request.query ?? {});
			if (!queryParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса журнала медицинского доступа.",
					issues: queryParsed.error.issues,
				});
			}
			const query = queryParsed.data;

			const logs = await getMedicalAccessAuditTrailFromDb(orgId, {
				...(query.patientId ? { patientId: query.patientId } : {}),
				...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
				limit: query.limit,
			});

			await auditFromRequest(request, {
				organizationId: orgId,
				userId: principal.userId ?? null,
				action: "VIEW_AUDIT_LOG",
				entityType: "medical_access_audit",
				entityId: query.patientId ?? "all",
			});

			return reply.status(200).send({ logs });
		},
	});

	// POST /api/audit/events — Ingestion endpoint for staff activity & security audit events (offline-first sync)
	const handleAuditEventsIngestion = async (params: {
		tx: TenantDb;
		organizationId: string;
		principal: VerifiedPrincipal;
		idempotencyKey: string | null;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { tx, organizationId: orgId, principal, idempotencyKey, request, reply } =
			params;
		const rawIdem =
			request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
		const hasNonEmptyIdem =
			typeof rawIdem === "string"
				? rawIdem.trim().length > 0
				: Array.isArray(rawIdem) && rawIdem.length > 0;
		if (hasNonEmptyIdem && idempotencyKey === null) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			});
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const ip =
			(typeof request.headers["x-forwarded-for"] === "string"
				? request.headers["x-forwarded-for"].split(",")[0]?.trim()
				: null) ||
			request.ip ||
			null;
		const userAgent =
			typeof request.headers["user-agent"] === "string"
				? request.headers["user-agent"]
				: null;

		const body = request.body;
		let rawList: unknown[] | null = null;
		if (Array.isArray(body)) {
			rawList = body;
		} else if (body && typeof body === "object" && "events" in body) {
			if (Array.isArray(body.events)) {
				rawList = body.events;
			} else {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Поле events должно быть массивом событий аудита.",
				});
			}
		} else if (body && typeof body === "object") {
			rawList = [body];
		}

		if (!rawList || rawList.length === 0) {
			return reply.status(400).send({
				error: "EmptyEventsPayload",
				message: "Список событий аудита пуст.",
			});
		}

		if (rawList.length > 100) {
			return reply.status(400).send({
				error: "PayloadTooLarge",
				message:
					"Превышен лимит пакета событий (максимум 100 событий за один запрос).",
			});
		}

		const now = new Date();
		const authenticatedActorId = principal.userId ?? null;
		const validAuditEvents: Array<typeof auditEvents.$inferInsert> = [];
		const validClinicalAuditRows: Array<typeof clinicalAuditLogs.$inferInsert> = [];

		for (let idx = 0; idx < rawList.length; idx += 1) {
			const raw = rawList[idx];
			const parsed = ingestAuditEntrySchema.safeParse(raw);
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: `Некорректная запись события аудита (индекс ${idx}).`,
					issues: parsed.error.issues,
				});
			}

			const entry = parsed.data;
			const eventId = entry.id ?? randomUUID();
			const sanitizedDetails = sanitizeAuditPayload(entry.details ?? {});
			const reason =
				entry.reason ??
				(typeof sanitizedDetails.reason === "string"
					? sanitizedDetails.reason
					: null);
			const occurredAt = entry.clientTimestamp
				? new Date(entry.clientTimestamp)
				: now;
			const validOccurredAt = Number.isNaN(occurredAt.getTime()) ? now : occurredAt;

			validAuditEvents.push({
				id: eventId,
				organizationId: orgId,
				actorUserId: authenticatedActorId,
				entityType: entry.entityType,
				entityId: entry.entityId,
				action: entry.actionType,
				reason,
				createdAt: validOccurredAt,
			});

			validClinicalAuditRows.push({
				organizationId: orgId,
				patientId: entry.patientId ?? null,
				actorUserId: authenticatedActorId,
				userId: authenticatedActorId,
				actorLogin: principal.fullName ?? null,
				eventType: "STAFF_ACTION",
				action: entry.actionType.toUpperCase(),
				resourceType: entry.entityType,
				entityType: entry.entityType,
				entityId: entry.entityId,
				ipAddress: ip,
				userAgent,
				meta: sanitizedDetails,
				createdAt: validOccurredAt,
			});
		}

		await tx.insert(auditEvents).values(validAuditEvents);
		await tx.insert(clinicalAuditLogs).values(validClinicalAuditRows);

		return reply.status(201).send({
			success: true,
			count: validAuditEvents.length,
			insertedIds: validAuditEvents.map((e) => e.id),
		});
	};

	const ingestAuditPermission = { customCheck: () => true };

	// POST /api/audit/events & /api/audit/events/batch (Idempotency-Key, db.transaction, organizationId)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/audit/events",
		permission: ingestAuditPermission,
		authOptions: staffOnlyAuthOptions,
		idempotency: "optional_header",
		execute: async ({
			tx,
			organizationId,
			principal,
			idempotencyKey,
			request,
			reply,
		}) =>
			handleAuditEventsIngestion({
				tx,
				organizationId,
				principal,
				idempotencyKey,
				request,
				reply,
			}),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/audit/events/batch",
		permission: ingestAuditPermission,
		authOptions: staffOnlyAuthOptions,
		idempotency: "optional_header",
		execute: async ({
			tx,
			organizationId,
			principal,
			idempotencyKey,
			request,
			reply,
		}) =>
			handleAuditEventsIngestion({
				tx,
				organizationId,
				principal,
				idempotencyKey,
				request,
				reply,
			}),
	});

	// IMMUTABILITY GUARANTEE: Block any attempts to modify or delete audit logs
	/*
	 * ОБЛАСТЬ ДЕЙСТВИЯ ЭТОЙ ГАРАНТИИ — ТОЛЬКО HTTP, И ЭТО НАДО НАЗВАТЬ ВСЛУХ.
	 * 152-ФЗ Immutability Guarantee & Tenant Security:
	 * Все таблицы аудита защищены от любых попыток изменения или удаления.
	 */
	const rejectMutation = async (
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		// 152-ФЗ Immutability Guarantee:
		// Idempotency-Key & organizationId validation for audit mutation prevention
		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			});
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		return reply.status(403).send({
			error: "AuditLogImmutable",
			message:
				"Журнал аудита доступа к персональным данным 152-ФЗ не подлежит изменению или удалению.",
		});
	};

	const immutableStrictAuditPaths = [
		"/api/audit/logs",
		"/api/audit/logs/:id",
		"/api/audit/medical-access",
		"/api/audit/medical-access/:id",
		"/api/audit/events/:id",
	];
	const strictMethods = ["POST", "PUT", "PATCH", "DELETE"] as const;

	for (const url of immutableStrictAuditPaths) {
		for (const method of strictMethods) {
			definePublicRoute(app, {
				method,
				path: url,
				handler: async ({ request, reply }) => rejectMutation(request, reply),
			});
		}
	}

	const immutableEventBatchPaths = [
		"/api/audit/events",
		"/api/audit/events/batch",
	];
	const batchMethods = ["PUT", "PATCH", "DELETE"] as const;

	for (const url of immutableEventBatchPaths) {
		for (const method of batchMethods) {
			definePublicRoute(app, {
				method,
				path: url,
				handler: async ({ request, reply }) => rejectMutation(request, reply),
			});
		}
	}
}

/**
 * Что именно читали: колонка `entity_id` в `clinical_audit_logs` объявлена
 * NOT NULL, а у чтения списка нет одной сущности. Пишем сюда область выборки,
 * чтобы событие отвечало на вопрос «какой срез журнала подняли», а не на
 * бессодержательное «читали журнал».
 */
function auditScopeDescriptor(query: {
	entityType?: string | undefined;
	entityId?: string | undefined;
	limit: number;
}): string {
	const parts = [
		query.entityType ? `entityType=${query.entityType}` : null,
		query.entityId ? `entityId=${query.entityId}` : null,
		`limit=${query.limit}`,
	].filter((part): part is string => part !== null);
	return parts.join("&");
}
