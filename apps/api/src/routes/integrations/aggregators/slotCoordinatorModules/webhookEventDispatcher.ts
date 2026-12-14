import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { TenantDb } from "../../../../db/rls.js";
import { idempotencyKeys } from "../../../../db/schema.js";
import { isPlainRecord } from "../aggregatorTransport.js";
import type {
	AggregatorNormalizedWebhookEvent,
	AggregatorResolvedConfig,
} from "../aggregatorTypes.js";
import { eventIdempKey } from "./slotCoordinatorHelpers.js";
import { handleBookedWebhookEventInTx } from "./webhookBookingHandler.js";
import {
	handleSlotClickedWebhookEventInTx,
	handleStatusUpdateWebhookEventInTx,
} from "./webhookStatusHandlers.js";

export async function handleAggregatorWebhookInTx(
	tx: TenantDb,
	req: FastifyRequest,
	params: {
		readonly organizationId: string;
		readonly event: AggregatorNormalizedWebhookEvent;
		readonly config: AggregatorResolvedConfig;
	},
): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> {
	const { organizationId, event, config } = params;

	if (!event.externalBookingId) {
		return {
			statusCode: 400,
			body: {
				error: "MissingExternalBookingId",
				message: "Вебхук должен содержать externalBookingId или bookingId.",
			},
		};
	}

	// 1. Дедупликация по idempotency_keys
	const evtKey = eventIdempKey(event.channel, event.externalBookingId, event.eventType);
	const [existingIdemp] = await tx
		.select({
			status: idempotencyKeys.status,
			responseCode: idempotencyKeys.responseCode,
			responseBody: idempotencyKeys.responseBody,
		})
		.from(idempotencyKeys)
		.where(
			and(
				eq(idempotencyKeys.clinicId, organizationId),
				eq(idempotencyKeys.key, evtKey),
			),
		)
		.limit(1);

	if (existingIdemp && existingIdemp.status === "completed") {
		return {
			statusCode: 200,
			body: {
				...(isPlainRecord(existingIdemp.responseBody) ? existingIdemp.responseBody : {}),
				success: true,
				duplicate: true,
				acquisitionChannel: event.acquisitionChannel,
			},
		};
	}

	// 2. Событие slot_clicked (обязательно для Яндекс Карт с апреля 2025 г.)
	if (event.eventType === "slot_clicked") {
		return handleSlotClickedWebhookEventInTx(tx, {
			organizationId,
			event,
			config,
			evtKey,
		});
	}

	// 3. Обработка отмены / неявки / визита / подтверждения по externalBookingId
	if (
		event.eventType === "canceled" ||
		event.eventType === "no_show" ||
		event.eventType === "visited" ||
		event.eventType === "confirmed"
	) {
		return handleStatusUpdateWebhookEventInTx(tx, {
			organizationId,
			event,
			config,
			evtKey,
		});
	}

	// 4. Сценарий создания бронирования (`booked`)
	return handleBookedWebhookEventInTx(tx, req, {
		organizationId,
		event,
		config,
		evtKey,
	});
}
