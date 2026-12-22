/**
 * apps/api/src/routes/sanpin/psoModules/psoCrudHandlers.ts
 * CRUD обработчики журнала предстерилизационной очистки.
 * Мандат 8b: строго <= 120 строк.
 */

import {
	SanPiNRegulatoryEngine,
	createPsoCleaningLogDtoSchema,
} from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { recordAuditEvent } from "../../../audit.js";
import { onTenantTxCommit, type TenantDb } from "../../../db/rls.js";
import { preSterilizationCleaningLogs, users } from "../../../db/schema.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

export async function handleGetPso({
	tx,
	organizationId,
}: {
	tx: TenantDb;
	organizationId: string;
}) {
	return tx
		.select({
			id: preSterilizationCleaningLogs.id,
			organizationId: preSterilizationCleaningLogs.organizationId,
			instrumentName: sql<string>`coalesce(nullif(split_part(pre_sterilization_cleaning_logs.notes, ' | ', 1), ''), 'Стоматологический инструментарий')`,
			testType: preSterilizationCleaningLogs.testType,
			batchItemCount: preSterilizationCleaningLogs.batchItemCount,
			testedSampleCount: preSterilizationCleaningLogs.testedSampleCount,
			isAzopyramNegative: preSterilizationCleaningLogs.isAzopyramNegative,
			isPhenolphthaleinNegative: preSterilizationCleaningLogs.isPhenolphthaleinNegative,
			isBatchApproved: preSterilizationCleaningLogs.isBatchApproved,
			detergentBrand: preSterilizationCleaningLogs.detergentBrand,
			rejectionReason: preSterilizationCleaningLogs.rejectionReason,
			operatorId: preSterilizationCleaningLogs.operatorId,
			operatorName: sql<string>`coalesce(${users.fullName}, '')`,
			notes: sql<string>`case when position(' | ' in coalesce(pre_sterilization_cleaning_logs.notes, '')) > 0 then substring(pre_sterilization_cleaning_logs.notes from position(' | ' in pre_sterilization_cleaning_logs.notes) + 3) else '' end`,
			timestamp: preSterilizationCleaningLogs.timestamp,
			createdAt: preSterilizationCleaningLogs.createdAt,
		})
		.from(preSterilizationCleaningLogs)
		.leftJoin(users, and(eq(users.id, preSterilizationCleaningLogs.operatorId), eq(users.organizationId, organizationId)))
		.where(eq(preSterilizationCleaningLogs.organizationId, organizationId))
		.orderBy(desc(preSterilizationCleaningLogs.timestamp));
}

export async function handlePostPso({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const idempotencyKey = extractIdempotencyKey(req);
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const rawBody: Record<string, unknown> =
		typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
			? { ...req.body }
			: {};
	if (typeof rawBody.operatorId === "string" && rawBody.operatorId.trim().length > 0) {
		const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		if (!uuidRe.test(rawBody.operatorId.trim())) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор оператора (ожидается UUID).",
			});
		}
		rawBody.operatorId = rawBody.operatorId.trim();
	} else if (rawBody.operatorId === "") {
		delete rawBody.operatorId;
	}

	const parsed = createPsoCleaningLogDtoSchema.safeParse(rawBody);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры предстерилизационной очистки.",
		});
	}
	const data = parsed.data;
	const actorUserId = principal?.userId ?? null;

	if (data.operatorId) {
		const [operator] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, data.operatorId), eq(users.organizationId, organizationId)))
			.limit(1);
		if (!operator) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Указанный оператор не найден в организации.",
			});
		}
	}

	const evaluation = SanPiNRegulatoryEngine.evaluatePsoSampling(
		data.batchItemCount,
		data.testedSampleCount,
		data.isAzopyramNegative,
		data.isPhenolphthaleinNegative,
		data.isSudanNegative ?? true,
	);

	const [log] = await tx
		.insert(preSterilizationCleaningLogs)
		.values({
			organizationId,
			testType: data.testType,
			batchItemCount: data.batchItemCount,
			testedSampleCount: data.testedSampleCount,
			isAzopyramNegative: data.isAzopyramNegative,
			isPhenolphthaleinNegative: data.isPhenolphthaleinNegative,
			isBatchApproved: evaluation.isBatchApproved,
			detergentBrand: data.detergentBrand ?? null,
			rejectionReason: evaluation.rejectionReason,
			operatorId: data.operatorId ?? actorUserId,
			notes: data.notes ? `${data.instrumentName} | ${data.notes}` : data.instrumentName,
			timestamp: new Date(),
		})
		.returning();

	if (log) {
		await recordAuditEvent({
			organizationId,
			actorUserId,
			entityType: "sanpin_pso_log",
			entityId: log.id,
			action: "pso_log_created",
			reason: `Создана запись ПСО контроля ${log.testType}: ${log.notes || ""}, партия: ${log.batchItemCount} шт, допуск: ${log.isBatchApproved ? "Да" : "Нет"}`,
			tx,
		});
		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "SANPIN_PSO_ADDED",
				payload: log,
			});
		});
	}

	return reply.code(201).send({ success: true, log, evaluation });
}

export async function handleDeletePso({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const idempotencyKey = extractIdempotencyKey(req);
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const rawId =
		typeof req.params === "object" && req.params !== null && "id" in req.params
			? req.params.id
			: undefined;
	const idParsed = z.string().uuid().safeParse(rawId);
	if (!idParsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор записи предстерилизационной очистки (ожидается UUID).",
		});
	}
	const id = idParsed.data;
	const actorUserId = principal?.userId ?? null;
	const [deleted] = await tx
		.delete(preSterilizationCleaningLogs)
		.where(
			and(
				eq(preSterilizationCleaningLogs.id, id),
				eq(preSterilizationCleaningLogs.organizationId, organizationId),
			),
		)
		.returning();

	if (!deleted) return reply.code(404).send({ error: "NotFound", message: "Запись не найдена" });

	await recordAuditEvent({
		organizationId,
		actorUserId,
		entityType: "sanpin_pso_log",
		entityId: id,
		action: "pso_log_deleted",
		reason: `Удалена запись ПСО контроля ${deleted.testType}: ${deleted.notes || ""}`,
		tx,
	});

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_PSO_DELETED",
			payload: { id },
		});
	});

	return { success: true, id };
}
