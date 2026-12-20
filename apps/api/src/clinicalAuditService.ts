/**
 * clinicalAuditService.ts
 * HIPAA-grade clinical audit logging service.
 * Append-only — records are NEVER updated or deleted.
 * Integrates with Fastify request context to capture IP + UserAgent automatically.
 */
import type { FastifyRequest } from "fastify";
import type { TenantDb } from "./db/client.js";
import { withTenantWriteCtx } from "./db/rls.js";
import { clinicalAuditLogs } from "./db/schema.js";
import { createApiLogger, safeLogError } from "./observability/logger.js";

const logger = createApiLogger("clinicalAudit");

type ClinicalAuditAction =
	| "VIEW_PATIENT"
	| "VIEW_CBCT"
	| "UPDATE_TOOTH_STATE"
	| "GENERATE_PLAN_PDF"
	| "EXCLUDE_CRITICAL_ALERT"
	| "CREATE_LAB_ORDER"
	| "SIGN_VISIT"
	| "ACCESS_DENIED"
	| "CREATE_INSTALLMENT"
	| "DEPLETE_INVENTORY"
	| "GENERATE_CONSENT"
	| "VIEW_AUDIT_LOG"
	| "CMO_EMR_AUDIT_APPROVE"
	| "CMO_EMR_AUDIT_REJECT"
	| "CMO_EMR_AUDIT_BATCH_SIGN"
	| "CMO_EMR_AUDIT_RETURN_REVISION"
	| "EXPORT_IMAGING_ANONYMIZED"
	| "EXPORT_IMAGING_RAW"
	| "EXPORT_IMAGING_DOWNLOAD";

export type ClinicalAuditInsertExecutor = Pick<TenantDb, "insert">;

export interface ClinicalAuditInput {
	organizationId: string;
	userId?: string | null;
	patientId?: string | null;
	action: ClinicalAuditAction;
	entityType: string;
	entityId: string;
	ipAddress?: string | null;
	userAgent?: string | null;
	tx?: ClinicalAuditInsertExecutor | undefined;
}

/**
 * Core append function.
 *
 * НЕ БРОСАЕТ — И ЭТО ОСОЗНАННЫЙ ВЫБОР, А НЕ НЕДОСМОТР. Развилка «ронять
 * операцию или писать в аварийный канал» решается здесь в пользу второго
 * ровно потому, что этот журнал фиксирует ДОСТУП (просмотр карты, чтение
 * журнала), а не изменение. Отменять при отказе записи нечего: данные уже
 * показаны, откат невозможен. Для путей, которые ИЗМЕНЯЮТ медданные, деньги
 * или документы, выбор противоположный — см. `audit.ts`, где отказ записи
 * пробрасывается и отменяет операцию.
 *
 * БЫЛО: `console.error("[ClinicalAudit] Failed to write audit log:", err)` —
 * одна строка с объектом ошибки и БЕЗ САМОГО СОБЫТИЯ. Восстановить по такому
 * логу, кто и к чьей карте обращался, невозможно: событие исчезало целиком, в
 * логе оставался только факт, что что-то не записалось. Это не аварийный
 * канал, а сообщение о том, что аварийный канал не предусмотрен.
 *
 * СТАЛО: в лог уходит полное содержимое события одной строкой с устойчивым
 * префиксом `[ClinicalAudit] ОТКАЗ ЗАПИСИ`, по которому событие можно найти и
 * внести в журнал вручную. Требование РСБ.3 (сбор, запись и хранение
 * информации о событиях безопасности) без такой строки не выполняется:
 * потерянное событие обязано оставаться восстановимым.
 */
async function writeClinicalAuditLog(input: ClinicalAuditInput): Promise<void> {
	const values = {
		organizationId: input.organizationId,
		userId: input.userId ?? null,
		patientId: input.patientId ?? null,
		action: input.action,
		entityType: input.entityType,
		entityId: input.entityId,
		ipAddress: input.ipAddress ?? null,
		userAgent: input.userAgent ?? null,
	};
	try {
		if (input.tx) {
			await input.tx.insert(clinicalAuditLogs).values(values);
			return;
		}
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await tx.insert(clinicalAuditLogs).values(values);
		});
	} catch (err) {
		// Never propagate — audit failure must not crash the clinical flow,
		// но событие обязано пережить отказ в читаемом виде.
		logger.error(
			{
				err: safeLogError(err),
				clinicalAuditEvent: {
					organizationId: input.organizationId,
					userId: input.userId ?? null,
					patientId: input.patientId ?? null,
					action: input.action,
					entityType: input.entityType,
					entityId: input.entityId,
					ipAddress: input.ipAddress ?? null,
					userAgent: input.userAgent ?? null,
					occurredAt: new Date().toISOString(),
				},
			},
			"ОТКАЗ ЗАПИСИ журнала доступа к медданным",
		);
	}
}

function readHeaderValue(value: string | string[] | undefined): string | undefined {
	if (typeof value === "string") return value;
	if (Array.isArray(value) && typeof value[0] === "string") return value[0];
	return undefined;
}

export interface StructuredClinicalAuditInput {
	organizationId: string;
	actorUserId?: string | null | undefined;
	userId?: string | null | undefined;
	patientId?: string | null | undefined;
	eventType?: string | null | undefined;
	action: ClinicalAuditAction;
	resourceType?: string | null | undefined;
	resourceId?: string | null | undefined;
	entityType: string;
	entityId: string;
	meta?: Record<string, unknown> | null | undefined;
	tx?: ClinicalAuditInsertExecutor | undefined;
	throwOnError?: boolean | undefined;
}

export async function auditStructuredClinicalEventFromRequest(
	request: Pick<FastifyRequest, "headers" | "ip">,
	input: StructuredClinicalAuditInput,
): Promise<void> {
	const forwarded = readHeaderValue(request.headers["x-forwarded-for"]);
	const ipAddress =
		forwarded
			?.split(",")[0]
			?.trim() ??
		request.ip ??
		null;
	const userAgent = readHeaderValue(request.headers["user-agent"]) ?? null;
	const actorUserId = input.actorUserId ?? input.userId ?? null;
	const values = {
		organizationId: input.organizationId,
		patientId: input.patientId ?? null,
		actorUserId,
		userId: input.userId ?? actorUserId,
		eventType: input.eventType ?? null,
		action: input.action,
		resourceType: input.resourceType ?? input.entityType,
		resourceId: input.resourceId ?? null,
		entityType: input.entityType,
		entityId: input.entityId,
		ipAddress,
		userAgent,
		meta: input.meta ?? null,
	};
	try {
		if (input.tx) {
			await input.tx.insert(clinicalAuditLogs).values(values);
			return;
		}
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await tx.insert(clinicalAuditLogs).values(values);
		});
	} catch (err) {
		logger.error(
			{
				err: safeLogError(err),
				clinicalAuditEvent: {
					...values,
					occurredAt: new Date().toISOString(),
				},
			},
			"ОТКАЗ ЗАПИСИ структурированного журнала аудита",
		);
		if (input.throwOnError) {
			throw err;
		}
	}
}

/**
 * Convenience wrapper: extracts IP and UserAgent from the Fastify request automatically.
 */
export async function auditFromRequest(
	request: Pick<FastifyRequest, "headers" | "ip">,
	payload: Omit<ClinicalAuditInput, "ipAddress" | "userAgent">,
): Promise<void> {
	const forwarded = readHeaderValue(request.headers["x-forwarded-for"]);
	const ip =
		forwarded
			?.split(",")[0]
			?.trim() ??
		request.ip ??
		null;
	const ua = readHeaderValue(request.headers["user-agent"]) ?? null;

	await writeClinicalAuditLog({ ...payload, ipAddress: ip, userAgent: ua });
}

/*
 * ЗДЕСЬ СТОЯЛА `assertTenantMatch`, И ОНА УДАЛЕНА.
 *
 * Её комментарий приглашал ей пользоваться — «call this wherever you need to
 * verify that a resource's organizationId matches the session's organizationId»,
 * с указанием отвечать 403 и писать ACCESS_DENIED. Не вызывал её никто:
 * единственным вхождением имени во всём дереве было само объявление.
 *
 * ДЫРОЙ ОНА НЕ БЫЛА, и это надо сказать прямо. Она не барьер: чистое сравнение
 * двух строк, возвращающее boolean, без отказа и без записи в журнал. Изоляцию
 * клиник держат подписанный токен (`security/identity.ts`) и фильтр
 * `organization_id` в самих запросах, и это измеряет сквозной сценарий
 * `tests/security/crossTenantReconProof.ts`.
 *
 * УДАЛЕНА ЗА ФОРМУ. Форма «объявлен, снабжён инструкцией по применению и не
 * вызван» — ровно та, в которой в этом дереве стояла настоящая дыра в расписании
 * (`requireScheduleMutationAccess`, закрыто 1f4614ea2). Пока такое имя лежит в
 * файле аудита, инженер, проверяющий «сверяется ли клиника ресурса», находит его
 * поиском и получает ложное спокойствие — а вместе с ним соблазн считать, что
 * межклиничная проверка где-то уже есть. Именно так дыра в расписании и простояла:
 * охрана была видна и не работала.
 */
