import {
	generateUuidV7,
	isValidUuid,
	sanitizeAuditPayload,
	type AuditEvent,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { tenantAlsStorage, transactionStorage } from "./client.js";
import { type TenantDb, withSavepoint, withTenantWriteCtx } from "./rls.js";
import { auditEvents, clinicalAuditLogs } from "./schema.js";

export interface AuditInsertExecutor {
	insert: (table: typeof auditEvents) => {
		values: (row: typeof auditEvents.$inferInsert) => {
			returning: () => PromiseLike<Array<typeof auditEvents.$inferSelect>>;
		};
	};
}

const logger = createApiLogger("auditQuery");

/**
 * Единственный писатель `audit_events`, у которого автор события есть в
 * сигнатуре И отказ записи не проглатывается. Именно на него указывают
 * `routes/clinical.ts:328-330` и комментарий на месте удалённой третьей
 * реализации в `routes/audit.ts`.
 *
 * ДОБАВЛЕН АВАРИЙНЫЙ КАНАЛ. Функция и раньше честно бросала, но в лог не писала
 * ничего, а решение об обработке оставалось за вызывающим — и вызывающие
 * теряли содержимое события: `db/aiQuery.ts:126` ловит и печатает только объект
 * ошибки. Теперь полное содержимое события уходит в лог одной строкой с
 * устойчивым префиксом `[auditQuery] ОТКАЗ ЗАПИСИ` ДО проброса, поэтому оно
 * восстановимо независимо от того, как поступит вызывающий. Требование РСБ.3
 * (сбор, запись и хранение информации о событиях безопасности) без этого не
 * выполняется: потерянное событие обязано оставаться восстановимым.
 *
 * Проброс сохранён и текст ошибки не изменён намеренно: на строку
 * "Failed to insert audit event" опирается `auditQuery.test.ts:96`.
 */
export async function recordAuditEventInDb(
	organizationId: string,
	input: {
		id?: string | undefined;
		createdAt?: Date | undefined;
		entityType: string;
		entityId: string;
		action: string;
		reason?: string | null | undefined;
		actorUserId?: string | null | undefined;
	},
	tx?: AuditInsertExecutor,
): Promise<AuditEvent> {
	const emergencyRecord = () =>
		JSON.stringify({
			organizationId,
			actorUserId: input.actorUserId ?? null,
			entityType: input.entityType,
			entityId: input.entityId,
			action: input.action,
			reason: input.reason ?? null,
			occurredAt: (input.createdAt ?? new Date()).toISOString(),
		});

	const insertWith = async (
		executor: AuditInsertExecutor,
	): Promise<typeof auditEvents.$inferSelect | undefined> => {
		const [row] = await executor
			.insert(auditEvents)
			.values({
				id: input.id ?? generateUuidV7(),
				organizationId,
				actorUserId: input.actorUserId ?? null,
				entityType: input.entityType,
				entityId: input.entityId,
				action: input.action,
				reason: input.reason ?? null,
				...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
			})
			.returning();
		return row;
	};

	const alsStore = tenantAlsStorage.getStore();
	const activeExecutor: AuditInsertExecutor | undefined =
		tx ??
		(alsStore?.organizationId === organizationId ? alsStore.tx : undefined) ??
		(!alsStore ? transactionStorage.getStore() : undefined);

	let event: typeof auditEvents.$inferSelect | undefined;
	try {
		event = activeExecutor
			? await insertWith(activeExecutor)
			: await withTenantWriteCtx(organizationId, async (innerTx) =>
					insertWith(innerTx),
				);
	} catch (error) {
		logger.error(
			{
				err: safeLogError(error),
				emergencyRecord: emergencyRecord(),
				organizationId,
				entityType: input.entityType,
				entityId: input.entityId,
			},
			"[auditQuery] ОТКАЗ ЗАПИСИ в audit_events. Событие подлежит ручному внесению",
		);
		throw error;
	}

	if (!event) {
		logger.error(
			{
				emergencyRecord: emergencyRecord(),
				organizationId,
				entityType: input.entityType,
				entityId: input.entityId,
			},
			"[auditQuery] ОТКАЗ ЗАПИСИ в audit_events: вставка не вернула строку. Событие подлежит ручному внесению",
		);
		throw new Error("Failed to insert audit event");
	}

	const result: AuditEvent = {
		id: event.id,
		organizationId: event.organizationId,
		actorUserId: event.actorUserId,
		entityType: event.entityType,
		entityId: event.entityId,
		action: event.action,
		reason: event.reason,
		createdAt: event.createdAt.toISOString(),
	};
	return result;
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

/** Безопасная сериализация копеек для JSONB `clinical_audit_logs.meta`. */
export function serializeAuditMetaKopecks(
	value: bigint | number | null | undefined,
): number | string | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "bigint") {
		return value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT
			? Number(value)
			: value.toString();
	}
	return Number.isFinite(value) ? value : null;
}

export interface AuditWithMetaInput {
	id?: string | undefined;
	createdAt?: Date | undefined;
	entityType: string;
	entityId: string;
	action: string;
	clinicalAction?: string | undefined;
	eventType?: string | undefined;
	reason?: string | null | undefined;
	actorUserId?: string | null | undefined;
	actorLogin?: string | null | undefined;
	patientId?: string | null | undefined;
	ipAddress?: string | null | undefined;
	userAgent?: string | null | undefined;
	meta: Record<string, unknown>;
}

/**
 * Единый SSOT-писатель пары `audit_events` + `clinical_audit_logs` с общим `id`/`createdAt`
 * в одном `SAVEPOINT` (без сиротских строк и без отравления родительской транзакции `25P02`).
 * Значения `meta` проходят `sanitizeAuditPayload` (152-ФЗ: пароли/токены/ПДн редактируются).
 */
export async function recordAuditWithMetaInTx(
	tx: TenantDb,
	organizationId: string,
	input: AuditWithMetaInput,
): Promise<AuditEvent> {
	const sanitizedMeta = sanitizeAuditPayload(input.meta);
	const safeActorUserId =
		input.actorUserId && isValidUuid(input.actorUserId)
			? input.actorUserId
			: null;
	const safePatientId =
		input.patientId && isValidUuid(input.patientId) ? input.patientId : null;

	return withSavepoint(tx, async (spTx) => {
		const auditEvent = await recordAuditEventInDb(
			organizationId,
			{
				...(input.id !== undefined ? { id: input.id } : {}),
				...(input.createdAt !== undefined
					? { createdAt: input.createdAt }
					: {}),
				entityType: input.entityType,
				entityId: input.entityId,
				action: input.action,
				reason: input.reason ?? null,
				actorUserId: safeActorUserId,
			},
			spTx,
		);
		await spTx.insert(clinicalAuditLogs).values({
			id: auditEvent.id,
			organizationId,
			patientId: safePatientId,
			actorUserId: safeActorUserId,
			userId: safeActorUserId,
			actorLogin: input.actorLogin ?? null,
			eventType: input.eventType ?? input.action,
			action: input.clinicalAction ?? input.action,
			resourceType: input.entityType,
			entityType: input.entityType,
			resourceId: isValidUuid(input.entityId) ? input.entityId : null,
			entityId: input.entityId,
			ipAddress: input.ipAddress ?? null,
			userAgent: input.userAgent ?? null,
			meta: sanitizedMeta,
			createdAt: new Date(auditEvent.createdAt),
		});
		return auditEvent;
	});
}
