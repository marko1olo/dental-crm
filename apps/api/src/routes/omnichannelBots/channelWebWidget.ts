import type { FastifyReply, FastifyRequest } from "fastify";
import { omnichannelBotEngine } from "../../services/bots/OmnichannelBotEngine.js";
import type { BotChannel, BotInboundMessage } from "../../services/bots/types.js";
import { sendOperatorMessageSchema, testIncomingMessageSchema } from "./schemas.js";

/**
 * Отправка сообщения оператором клиники пациенту.
 * При отправке диалог автоматически перехватывается оператором.
 */
export async function handleSendOperatorMessage(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
): Promise<void> {
	const parse = sendOperatorMessageSchema.safeParse(request.body);
	if (!parse.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры сообщения оператора.",
			details: parse.error.format(),
		});
	}

	const body = parse.data;
	const rawUserName =
		request.user && typeof request.user === "object"
			? Reflect.get(request.user, "name")
			: undefined;
	const rawUserFullName =
		request.user && typeof request.user === "object"
			? Reflect.get(request.user, "fullName")
			: undefined;
	const operatorName =
		(typeof rawUserFullName === "string" && rawUserFullName.trim() ? rawUserFullName.trim() : undefined) ||
		(typeof rawUserName === "string" && rawUserName.trim() ? rawUserName.trim() : undefined) ||
		"Оператор клиники";

	const rawIdempotencyKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim()
		? rawIdempotencyKey.trim()
		: undefined;
	if (
		idempotencyKey &&
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)
	) {
		return reply.code(400).send({
			error: "InvalidIdempotencyKey",
			message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
	}
	const result = await omnichannelBotEngine.sendOperatorMessage({
		channel: body.channel,
		organizationId: orgId,
		senderId: body.senderId,
		message: body.message,
		operatorName,
		...(idempotencyKey ? { idempotencyKey } : {}),
	});

	if (!result.ok) {
		return reply.code(400).send({
			error: "SendMessageFailed",
			message: result.error || "Ошибка отправки сообщения.",
		});
	}

	// Автоматически перехватываем чат, чтобы бот не перебивал оператора
	omnichannelBotEngine.takeoverChat(body.channel, orgId, body.senderId, operatorName);

	return reply.send({ ok: true, messageId: result.messageId });
}

/**
 * Ручной перехват диалога оператором (ставит бота на паузу).
 */
export function handleTakeoverChat(
	channel: BotChannel,
	orgId: string,
	senderId: string,
	operatorName: string,
) {
	return omnichannelBotEngine.takeoverChat(channel, orgId, senderId, operatorName);
}

/**
 * Возврат диалога боту (снимает паузу с автоответчика).
 */
export function handleReleaseChat(
	channel: BotChannel,
	orgId: string,
	senderId: string,
) {
	return omnichannelBotEngine.releaseChat(channel, orgId, senderId);
}

/**
 * Симуляция входящего сообщения (для тестирования и онлайн-виджета).
 */
export async function handleTestIncomingMessage(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
): Promise<void> {
	const parse = testIncomingMessageSchema.safeParse(request.body || {});
	if (!parse.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры тестового сообщения.",
		});
	}

	const data = parse.data;
	const inbound: BotInboundMessage = {
		channel: data.channel,
		organizationId: orgId,
		botConfigId: "default",
		senderId: data.senderId,
		senderName: data.senderName,
		messageId: `sim-${Date.now()}`,
		text: data.text,
		payload: data.payload || null,
		timestamp: Date.now(),
		rawEvent: { simulated: true, __skipExternalReplySend: true, ...data },
	};

	const result = await omnichannelBotEngine.dispatchInboundMessage(inbound);
	return reply.send({ ok: true, result });
}
