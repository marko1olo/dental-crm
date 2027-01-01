import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	generateUuidV7,
	isValidDateParts,
	sanitizeAuditPayload,
	staffActionAuditEntrySchema,
} from "@dental/shared";
import { auditFromRequest } from "../clinicalAuditService.js";
import type { TenantDb } from "../db/client.js";
import { withSavepoint } from "../db/rls.js";
import {
	definePublicRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { withTenantReadCtx } from "../db/rls.js";
import type { VerifiedPrincipal } from "../security/unifiedAuthPerimeter.js";
import { clinicalAuditLogs, auditEvents, organizations, users } from "../db/schema.js";
import { getMedicalAccessAuditTrailFromDb } from "../security/medicalAuditTrail.js";
import { getRequestIdentity } from "../security/identity.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";

const CLIENT_AUDIT_MAX_SKEW_MS = 7 * 24 * 60 * 60 * 1000;
const ALLOWED_CLIENT_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
	"emr_open",
	"diagnosis_change",
	"tooth_status_change",
	"visit_sign",
	"document_print",
	"document_export",
	"patient_view",
	"patient_export",
	"shift_open",
	"shift_close",
	"discount_apply",
	"payment_receive",
	"payment_refund",
	"price_edit",
	"salary_rate_change",
	"appointment_create",
	"appointment_cancel",
	"appointment_reschedule",
	"appointment_delete",
	"settings_change",
	"staff_action",
	"consent_sign",
]);

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

const STRICT_YMD_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;

function parseStrictAuditFilterDate(raw: string): Date | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const ymdMatch = STRICT_YMD_PREFIX_RE.exec(trimmed);
	if (ymdMatch) {
		const year = Number(ymdMatch[1]);
		const month = Number(ymdMatch[2]);
		const day = Number(ymdMatch[3]);
		if (!isValidDateParts(year, month, day)) {
			return null;
		}
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const STRICT_BIGINT_RE = /^-?\d{1,30}$/;

function parseStrictBigInt(raw: string): bigint | null {
	const trimmed = raw.trim();
	return STRICT_BIGINT_RE.test(trimmed) ? BigInt(trimmed) : null;
}

function parseStructuredAuditReason(reason: string | null | undefined): {
	amountKopecks: bigint | null;
	discountPercent: number | null;
	paymentId: string | null;
	note: string | null;
} {
	if (!reason || typeof reason !== "string") {
		return {
			amountKopecks: null,
			discountPercent: null,
			paymentId: null,
			note: null,
		};
	}
	let amountKopecks: bigint | null = null;
	let discountPercent: number | null = null;
	let paymentId: string | null = null;
	let note: string | null = null;
	let freeTextStarted = false;

	const segments = reason.split(";");
	for (const segment of segments) {
		const eqIdx = segment.indexOf("=");
		if (eqIdx <= 0) continue;
		const key = segment.slice(0, eqIdx).trim();
		const value = segment.slice(eqIdx + 1).trim();
		if (!value) continue;

		if (key === "note" || key === "reason") {
			if (note === null) {
				note = value;
			}
			freeTextStarted = true;
			continue;
		}
		if (freeTextStarted) {
			continue;
		}

		if (key === "amountKopecks" && amountKopecks === null) {
			amountKopecks = parseStrictBigInt(value);
		} else if (
			key === "discountPercent" &&
			discountPercent === null &&
			/^-?\d+(?:\.\d+)?$/.test(value)
		) {
			const parsedPct = Number(value);
			if (Number.isFinite(parsedPct) && parsedPct >= 0 && parsedPct <= 100) {
				discountPercent = parsedPct;
			}
		} else if (key === "paymentId" && paymentId === null && value.length <= 128) {
			paymentId = value;
		}
	}

	return { amountKopecks, discountPercent, paymentId, note };
}

function serializeAuditAmountKopecks(
	value: bigint | number | null,
): number | string | null {
	if (value === null) return null;
	if (typeof value === "bigint") {
		if (
			value >= BigInt(Number.MIN_SAFE_INTEGER) &&
			value <= BigInt(Number.MAX_SAFE_INTEGER)
		) {
			return Number(value);
		}
		return value.toString();
	}
	return Number.isFinite(value) ? value : null;
}

function extractBigIntOrNumberField(
	record: Record<string, unknown> | null,
	key: string,
): bigint | number | null {
	if (!record) return null;
	const value = record[key];
	if (typeof value === "bigint") return value;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") return parseStrictBigInt(value);
	return null;
}

function extractFiniteNumberField(
	record: Record<string, unknown> | null,
	key: string,
): number | null {
	if (!record) return null;
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const AUDIT_LOG_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"head_doctor",
	"accountant",
]);

async function isSoloDoctorOrganization(organizationId: string): Promise<boolean> {
	const [org] = await withTenantReadCtx(organizationId, (tx) =>
		tx
			.select({ clinicMode: organizations.clinicMode })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1),
	);
	return org?.clinicMode === "solo_doctor";
}

async function resolveAuditReadAllowed(
	principal: VerifiedPrincipal,
): Promise<boolean> {
	const normalizedRole = principal.role.trim().toLowerCase();
	if (AUDIT_LOG_READ_ROLES.has(normalizedRole)) {
		return true;
	}
	if (normalizedRole === "doctor") {
		return isSoloDoctorOrganization(principal.organizationId);
	}
	return false;
}

function extractRecordField(
	record: Record<string, unknown> | null,
	key: string,
): Record<string, unknown> | null {
	if (!record) return null;
	const value = record[key];
	return isPlainJsonRecord(value) ? value : null;
}

const auditQuerySchema = z
	.object({
		entityType: z.string().trim().min(1).max(100).optional(),
		entityId: z.string().trim().min(1).max(255).optional(),
		actorUserId: z.string().uuid().optional(),
		action: z.string().trim().min(1).max(100).optional(),
		discountMinPercent: z.coerce.number().min(0).max(100).optional(),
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

class AuditSavepointConflictSentinel extends Error {
	constructor() {
		super("audit_batch_savepoint_conflict");
		this.name = "AuditSavepointConflictSentinel";
	}
}

async function insertAuditEventsIdempotently(
	tx: TenantDb,
	rows: ReadonlyArray<typeof auditEvents.$inferInsert>,
): Promise<Set<string>> {
	if (rows.length === 0) return new Set();

	const runInsert = (
		executor: TenantDb,
		batch: ReadonlyArray<typeof auditEvents.$inferInsert>,
	) =>
		executor
			.insert(auditEvents)
			.values([...batch])
			.onConflictDoNothing({
				target: [auditEvents.id, auditEvents.createdAt],
			})
			.returning({ id: auditEvents.id });

	try {
		return await withSavepoint(tx, async (spTx) => {
			const inserted = await runInsert(spTx, rows);
			if (inserted.length < rows.length) {
				// Revert BEFORE INSERT hash-chain trigger GUC mutation when any row conflicts.
				throw new AuditSavepointConflictSentinel();
			}
			return new Set(inserted.map((r) => r.id));
		});
	} catch (err: unknown) {
		if (!(err instanceof AuditSavepointConflictSentinel)) {
			throw err;
		}
	}

	const insertedIds = new Set<string>();
	for (const row of rows) {
		try {
			await withSavepoint(tx, async (spTx) => {
				const inserted = await runInsert(spTx, [row]);
				if (inserted.length === 0) {
					throw new AuditSavepointConflictSentinel();
				}
				const insertedId = inserted[0]?.id;
				if (insertedId) {
					insertedIds.add(insertedId);
				}
			});
		} catch (err: unknown) {
			if (!(err instanceof AuditSavepointConflictSentinel)) {
				throw err;
			}
		}
	}
	return insertedIds;
}

async function insertClinicalAuditLogsIdempotently(
	tx: TenantDb,
	rows: ReadonlyArray<typeof clinicalAuditLogs.$inferInsert>,
): Promise<Set<string>> {
	if (rows.length === 0) return new Set();

	const runInsert = (
		executor: TenantDb,
		batch: ReadonlyArray<typeof clinicalAuditLogs.$inferInsert>,
	) =>
		executor
			.insert(clinicalAuditLogs)
			.values([...batch])
			.onConflictDoNothing({
				target: [clinicalAuditLogs.id, clinicalAuditLogs.createdAt],
			})
			.returning({ id: clinicalAuditLogs.id });

	try {
		return await withSavepoint(tx, async (spTx) => {
			const inserted = await runInsert(spTx, rows);
			if (inserted.length < rows.length) {
				// Revert BEFORE INSERT hash-chain trigger GUC mutation when any row conflicts.
				throw new AuditSavepointConflictSentinel();
			}
			return new Set(inserted.map((r) => r.id));
		});
	} catch (err: unknown) {
		if (!(err instanceof AuditSavepointConflictSentinel)) {
			throw err;
		}
	}

	const insertedIds = new Set<string>();
	for (const row of rows) {
		try {
			await withSavepoint(tx, async (spTx) => {
				const inserted = await runInsert(spTx, [row]);
				if (inserted.length === 0) {
					throw new AuditSavepointConflictSentinel();
				}
				const insertedId = inserted[0]?.id;
				if (insertedId) {
					insertedIds.add(insertedId);
				}
			});
		} catch (err: unknown) {
			if (!(err instanceof AuditSavepointConflictSentinel)) {
				throw err;
			}
		}
	}
	return insertedIds;
}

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
		customCheck: async (
			principal: VerifiedPrincipal,
			_request: FastifyRequest,
			reply: FastifyReply,
		): Promise<boolean> => {
			const allowed = await resolveAuditReadAllowed(principal);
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
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/audit/logs",
		permission: requireAuditAdminPermission,
		authOptions: staffOnlyAuthOptions,
		handler: async ({ organizationId, principal, tx, request, reply, afterRead }) => {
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
			if (query.discountMinPercent !== undefined) {
				const reasonBeforeFreeTextSql = sql`split_part(split_part(COALESCE(${auditEvents.reason}, ''), '; note=', 1), '; reason=', 1)`;
				conditions.push(
					sql`COALESCE(
						CASE
							WHEN jsonb_typeof(${clinicalAuditLogs.meta}->'discountPercent') = 'number'
								AND (${clinicalAuditLogs.meta}->>'discountPercent')::numeric BETWEEN 0 AND 100
							THEN (${clinicalAuditLogs.meta}->>'discountPercent')::numeric
							WHEN jsonb_typeof(${clinicalAuditLogs.meta}->'newState'->'discountPercent') = 'number'
								AND (${clinicalAuditLogs.meta}->'newState'->>'discountPercent')::numeric BETWEEN 0 AND 100
							THEN (${clinicalAuditLogs.meta}->'newState'->>'discountPercent')::numeric
							ELSE NULL
						END,
						CASE
							WHEN ${reasonBeforeFreeTextSql} ~ '(^|;[[:space:]]*)discountPercent=[0-9]+(\\.[0-9]+)?([[:space:]]*;|$)'
								AND substring(${reasonBeforeFreeTextSql} from '(?:^|;[[:space:]]*)discountPercent=([0-9]+(?:\\.[0-9]+)?)(?:[[:space:]]*;|$)')::numeric BETWEEN 0 AND 100
							THEN substring(${reasonBeforeFreeTextSql} from '(?:^|;[[:space:]]*)discountPercent=([0-9]+(?:\\.[0-9]+)?)(?:[[:space:]]*;|$)')::numeric
							ELSE NULL
						END
					) >= ${query.discountMinPercent}`,
				);
			}
			if (query.startDate) {
				const start = parseStrictAuditFilterDate(query.startDate);
				if (!start) {
					return reply.status(400).send({
						error: "ValidationError",
						message: "Некорректный формат startDate.",
					});
				}
				conditions.push(gte(auditEvents.createdAt, start));
			}
			if (query.endDate) {
				const end = parseStrictAuditFilterDate(query.endDate);
				if (!end) {
					return reply.status(400).send({
						error: "ValidationError",
						message: "Некорректный формат endDate.",
					});
				}
				conditions.push(lte(auditEvents.createdAt, end));
			}

			const rawRows = await tx
				.select({
					id: auditEvents.id,
					organizationId: auditEvents.organizationId,
					actorUserId: auditEvents.actorUserId,
					actorName: users.fullName,
					actorRole: users.role,
					entityType: auditEvents.entityType,
					entityId: auditEvents.entityId,
					action: auditEvents.action,
					reason: auditEvents.reason,
					ipAddress: clinicalAuditLogs.ipAddress,
					meta: clinicalAuditLogs.meta,
					createdAt: auditEvents.createdAt,
				})
				.from(auditEvents)
				.leftJoin(
					users,
					and(
						eq(auditEvents.actorUserId, users.id),
						eq(users.organizationId, orgId),
					),
				)
				.leftJoin(
					clinicalAuditLogs,
					and(
						eq(clinicalAuditLogs.id, auditEvents.id),
						eq(clinicalAuditLogs.organizationId, orgId),
					),
				)
				.where(and(...conditions))
				.orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
				.limit(query.limit);

			const logs = rawRows.map((row) => {
				const sanitizedMeta = isPlainJsonRecord(row.meta)
					? sanitizeAuditPayload(row.meta)
					: null;
				const parsedReason = parseStructuredAuditReason(row.reason);
				const oldState = extractRecordField(sanitizedMeta, "oldState");
				const newState = extractRecordField(sanitizedMeta, "newState");
				const rawAmount =
					extractBigIntOrNumberField(sanitizedMeta, "amountKopecks") ??
					extractBigIntOrNumberField(newState, "amountKopecks") ??
					parsedReason.amountKopecks;
				const amountKopecks = serializeAuditAmountKopecks(rawAmount);
				const discountPercent =
					extractFiniteNumberField(sanitizedMeta, "discountPercent") ??
					extractFiniteNumberField(newState, "discountPercent") ??
					parsedReason.discountPercent;
				const mergedDetails =
					sanitizedMeta !== null || parsedReason.paymentId !== null || parsedReason.note !== null
						? sanitizeAuditPayload({
								...(sanitizedMeta ?? {}),
								...(parsedReason.paymentId !== null ? { paymentId: parsedReason.paymentId } : {}),
								...(parsedReason.note !== null ? { note: parsedReason.note } : {}),
								...(amountKopecks !== null ? { amountKopecks } : {}),
								...(discountPercent !== null ? { discountPercent } : {}),
							})
						: null;
				return {
					id: row.id,
					organizationId: row.organizationId,
					actorUserId: row.actorUserId,
					actorName: row.actorName ?? null,
					actorRole: row.actorRole ?? null,
					entityType: row.entityType,
					entityId: row.entityId,
					action: row.action,
					reason: row.reason,
					ipAddress: row.ipAddress ?? null,
					details: mergedDetails,
					meta: mergedDetails,
					oldState,
					newState,
					amountKopecks,
					discountPercent,
					createdAt: row.createdAt,
				};
			});

			/*
			 * ЧТЕНИЕ ЖУРНАЛА — САМО ПО СЕБЕ СОБЫТИЕ, И ЕГО НАДО ЗАПИСАТЬ.
			 * ...
			 */
			afterRead(() =>
				auditFromRequest(request, {
					organizationId: orgId,
					userId: principal.userId ?? null,
					action: "VIEW_AUDIT_LOG",
					entityType: "audit_log",
					entityId: auditScopeDescriptor(query),
				}),
			);

			return reply.status(200).send({ logs });
		},
	});

	// GET /api/audit/medical-access — 152-ФЗ аудит доступа к медицинским картам и диагнозам
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/audit/medical-access",
		permission: requireAuditAdminPermission,
		authOptions: staffOnlyAuthOptions,
		handler: async ({ organizationId, principal, tx, request, reply, afterRead }) => {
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
				tx,
			});

			afterRead(() =>
				auditFromRequest(request, {
					organizationId: orgId,
					userId: principal.userId ?? null,
					action: "VIEW_AUDIT_LOG",
					entityType: "medical_access_audit",
					entityId: query.patientId ?? "all",
				}),
			);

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

		// GOV-P1-1: доверяем только request.ip (от прокси-настройки Fastify), не сырому x-forwarded-for
		const ip = request.ip || null;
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
		const seenIdsInBatch = new Set<string>();
		const candidatePairs: Array<{
			eventId: string;
			auditRow: typeof auditEvents.$inferInsert;
			clinicalRow: typeof clinicalAuditLogs.$inferInsert;
		}> = [];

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
			const normalizedAction = entry.actionType.trim().toLowerCase();
			if (!ALLOWED_CLIENT_AUDIT_ACTIONS.has(normalizedAction)) {
				return reply.status(400).send({
					error: "ValidationError",
					message: `Недопустимый тип события аудита: ${entry.actionType}.`,
				});
			}

			const eventId = entry.id ?? generateUuidV7();
			if (seenIdsInBatch.has(eventId)) {
				continue;
			}
			seenIdsInBatch.add(eventId);

			const sanitizedDetails = sanitizeAuditPayload(entry.details ?? {});
			const reason =
				entry.reason ??
				(typeof sanitizedDetails.reason === "string"
					? sanitizedDetails.reason
					: null);
			// GOV-P1-2: серверное время — авторитетный createdAt; clientTimestamp клампится ±7дн и хранится в meta
			let clampedClientTimestampIso: string | null = null;
			if (entry.clientTimestamp) {
				const parsedClientTs = new Date(entry.clientTimestamp);
				if (!Number.isNaN(parsedClientTs.getTime())) {
					const minMs = now.getTime() - CLIENT_AUDIT_MAX_SKEW_MS;
					const maxMs = now.getTime() + CLIENT_AUDIT_MAX_SKEW_MS;
					const clampedMs = Math.min(maxMs, Math.max(minMs, parsedClientTs.getTime()));
					clampedClientTimestampIso = new Date(clampedMs).toISOString();
				}
			}
			const enrichedMeta = {
				...sanitizedDetails,
				...(entry.clientTimestamp ? { clientTimestampOriginal: entry.clientTimestamp } : {}),
				...(clampedClientTimestampIso ? { clientTimestampClamped: clampedClientTimestampIso } : {}),
			};

			candidatePairs.push({
				eventId,
				auditRow: {
					id: eventId,
					organizationId: orgId,
					actorUserId: authenticatedActorId,
					entityType: entry.entityType,
					entityId: entry.entityId,
					action: normalizedAction,
					reason,
					createdAt: now,
				},
				clinicalRow: {
					id: eventId,
					organizationId: orgId,
					patientId: entry.patientId ?? null,
					actorUserId: authenticatedActorId,
					userId: authenticatedActorId,
					actorLogin: principal.fullName ?? null,
					eventType: "STAFF_ACTION",
					action: normalizedAction.toUpperCase(),
					resourceType: entry.entityType,
					entityType: entry.entityType,
					entityId: entry.entityId,
					ipAddress: ip,
					userAgent,
					meta: enrichedMeta,
					createdAt: now,
				},
			});
		}

		// Serialize concurrent retries for the same tenant using the same lock key
		// as audit_events_hash_chain_bi_trigger so pre-filtering sees committed IDs
		// without firing the BEFORE INSERT trigger on duplicates.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext('audit_chain:ae:' || ${orgId}::text))`,
		);

		const candidateIds = candidatePairs.map((pair) => pair.eventId);
		const existingAuditRows = await tx
			.select({ id: auditEvents.id })
			.from(auditEvents)
			.where(
				and(
					eq(auditEvents.organizationId, orgId),
					inArray(auditEvents.id, candidateIds),
				),
			);
		const existingIds = new Set(existingAuditRows.map((row) => row.id));

		const pendingPairs = candidatePairs.filter(
			(pair) => !existingIds.has(pair.eventId),
		);
		if (pendingPairs.length === 0) {
			return reply.status(200).send({
				success: true,
				count: 0,
				inserted: 0,
				skipped: rawList.length,
				insertedIds: [],
			});
		}

		// Deterministic ID ASC insertion order for equal server `createdAt: now` timestamps so
		// PG18 BEFORE INSERT hash-chain trigger links rows in the exact same order that
		// `verifyAuditHashChain` reads (`ORDER BY created_at ASC, id ASC`).
		const orderedPendingPairs = [...pendingPairs].sort((a, b) =>
			a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0,
		);

		const insertedAuditIdSet = await insertAuditEventsIdempotently(
			tx,
			orderedPendingPairs.map((pair) => pair.auditRow),
		);
		const pairsToLogClinically = orderedPendingPairs.filter((pair) =>
			insertedAuditIdSet.has(pair.eventId),
		);

		await insertClinicalAuditLogsIdempotently(
			tx,
			pairsToLogClinically.map((pair) => pair.clinicalRow),
		);

		// Preserve request order in response `insertedIds` while DB chain stays strictly ID ASC.
		const insertedIds = pendingPairs
			.filter((pair) => insertedAuditIdSet.has(pair.eventId))
			.map((pair) => pair.eventId);
		const skipped = rawList.length - insertedIds.length;
		const statusCode = insertedIds.length > 0 ? 201 : 200;

		return reply.status(statusCode).send({
			success: true,
			count: insertedIds.length,
			inserted: insertedIds.length,
			skipped,
			insertedIds,
		});
	};

	const ingestAuditPermission = {
		customCheck: (
			principal: VerifiedPrincipal,
			_request: FastifyRequest,
			reply: FastifyReply,
		): boolean => {
			if (!principal.userId || !principal.role) {
				reply.status(401).send({ error: "Unauthorized", message: "Требуется сессия сотрудника." });
				return false;
			}
			return true;
		},
	};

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
		const identity = getRequestIdentity(request);
		if (!identity.verified) {
			return reply.status(401).send({
				error: "Unauthorized",
				message: "Требуется авторизация.",
			});
		}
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
