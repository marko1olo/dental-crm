import { randomUUID } from "node:crypto";
import type { AuditEvent } from "@dental/shared";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { tenantAlsStorage, transactionStorage } from "./client.js";
import { type TenantDb, withTenantWriteCtx } from "./rls.js";
import { auditEvents } from "./schema.js";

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
			occurredAt: new Date().toISOString(),
		});

	const insertWith = async (
		executor: AuditInsertExecutor,
	): Promise<typeof auditEvents.$inferSelect | undefined> => {
		const [row] = await executor
			.insert(auditEvents)
			.values({
				id: randomUUID(),
				organizationId,
				actorUserId: input.actorUserId ?? null,
				entityType: input.entityType,
				entityId: input.entityId,
				action: input.action,
				reason: input.reason ?? null,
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
