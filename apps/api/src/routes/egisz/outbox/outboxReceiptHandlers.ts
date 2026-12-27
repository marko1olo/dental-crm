/**
 * outboxReceiptHandlers.ts — Handlers for statutory REMD registration receipts.
 * Mandate 8b compliant (<= 120 lines).
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	EgiszOutboxDispatcher,
	EgiszVipnetConfigUnresolvedError,
} from "../../../services/egisz/EgiszOutboxDispatcher.js";

export async function handleOutboxReceipt(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const parsed = z.object({ outboxId: z.string().uuid() }).safeParse(request.params);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Параметр outboxId должен быть валидным UUID.",
		});
	}

	const dispatcher = new EgiszOutboxDispatcher();
	let receipt: Awaited<ReturnType<EgiszOutboxDispatcher["getReceiptByOutboxId"]>>;
	try {
		receipt = await dispatcher.getReceiptByOutboxId(orgId, parsed.data.outboxId);
	} catch (err: unknown) {
		if (err instanceof EgiszVipnetConfigUnresolvedError) {
			request.log.error({ err, orgId, outboxId: parsed.data.outboxId }, "ViPNet channel unconfigured while resolving outbox receipt");
			return reply.status(503).send({
				error: "VipnetConfigUnresolved",
				message: "Канал отправки в ЕГИСЗ не настроен. Настройте подключение в параметрах клиники и повторите запрос.",
			});
		}
		throw err;
	}
	if (!receipt) {
		return reply.status(404).send({
			error: "ReceiptNotFound",
			message: "Регистрационная квитанция РЭМД не найдена или документ ещё не зарегистрирован в Минздраве.",
		});
	}
	return reply.status(200).send({ ok: true, receipt });
}
