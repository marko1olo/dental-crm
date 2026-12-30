/**
 * outboxActionHandlers.ts — Handlers for dispatching, syncing and querying outbox queue.
 * Mandate 8b compliant (<= 120 lines).
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { EgiszOutboxDispatcher } from "../../../services/egisz/EgiszOutboxDispatcher.js";

export const outboxHeadersSchema = z
	.object({
		"idempotency-key": z.string().uuid().optional(),
		organizationid: z.string().uuid().optional(),
	})
	.passthrough();

export const outboxDispatchSchema = {
	description: "EGISZ Outbox dispatch queue with optional RFC 9562 Idempotency-Key",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			organizationid: { type: "string" },
		},
	},
};

export async function handleOutboxDispatch(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const headerValidation = outboxHeadersSchema.safeParse(request.headers);
	if (!headerValidation.success) {
		return reply.status(400).send({
			success: false,
			error: "ValidationError",
			message: "Некорректный формат заголовков (idempotency-key / organizationid).",
			issues: headerValidation.error.issues,
		});
	}

	const dispatcher = new EgiszOutboxDispatcher();
	const result = await dispatcher.processPendingQueue(orgId);
	return reply.status(200).send({ success: true, ...result });
}

export const outboxRetryParamsSchema = z
	.object({
		outboxId: z.string().uuid(),
	})
	.strict();

export const outboxRetrySchema = {
	description: "Retry a single EGISZ Outbox item by UUID without dispatching neighboring queue rows",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			organizationid: { type: "string" },
		},
	},
	params: {
		type: "object",
		required: ["outboxId"],
		properties: {
			outboxId: { type: "string" },
		},
	},
};

export async function handleOutboxRetry(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const headerValidation = outboxHeadersSchema.safeParse(request.headers);
	if (!headerValidation.success) {
		return reply.status(400).send({
			success: false,
			error: "ValidationError",
			message: "Некорректный формат заголовков (idempotency-key / organizationid).",
			issues: headerValidation.error.issues,
		});
	}

	const paramValidation = outboxRetryParamsSchema.safeParse(request.params);
	if (!paramValidation.success) {
		return reply.status(400).send({
			success: false,
			error: "ValidationError",
			message: "Параметр outboxId должен быть валидным UUID.",
			issues: paramValidation.error.issues,
		});
	}

	const dispatcher = new EgiszOutboxDispatcher();
	const outcome = await dispatcher.retrySingleItem(orgId, paramValidation.data.outboxId);
	if (outcome.kind === "not_found") {
		return reply.status(404).send({
			success: false,
			error: "OutboxItemNotFound",
			message: "Запись в очереди выгрузки ЕГИСЗ не найдена.",
		});
	}
	if (outcome.kind === "conflict") {
		return reply.status(409).send({
			success: false,
			error: "OutboxItemConflict",
			status: outcome.status,
			message:
				outcome.reason === "already_registered"
					? "Документ уже зарегистрирован в РЭМД — повторная отправка не нужна."
					: "Документ уже отправляется или проверяется — подождите и обновите журнал.",
		});
	}
	if (outcome.kind === "vipnet_unconfigured") {
		return reply.status(503).send({
			success: false,
			error: "VipnetConfigUnresolved",
			message:
				"Канал отправки в ЕГИСЗ не настроен. Настройте подключение в параметрах клиники и повторите попытку.",
			item: outcome.resultItem,
		});
	}
	if (!outcome.success) {
		return reply.status(200).send({
			success: false,
			item: outcome.resultItem,
			message:
				outcome.resultItem.error ??
				"Не удалось повторно отправить документ — проверьте причину в журнале.",
		});
	}
	return reply.status(200).send({
		success: true,
		item: outcome.resultItem,
	});
}

export async function handleOutboxSyncStatus(
	_request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const dispatcher = new EgiszOutboxDispatcher();
	const updatedCount = await dispatcher.syncPendingStatuses(orgId);
	return reply.status(200).send({ success: true, updatedCount });
}

export async function handleOutboxStatus(
	_request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const dispatcher = new EgiszOutboxDispatcher();
	const status = await dispatcher.getQueueStatus(orgId);
	return reply.status(200).send({ success: true, status });
}
