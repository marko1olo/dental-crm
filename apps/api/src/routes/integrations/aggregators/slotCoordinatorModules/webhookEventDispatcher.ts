import type { FastifyRequest } from "fastify";
import type { TenantDb } from "../../../../db/rls.js";
import { isPlainRecord } from "../aggregatorTransport.js";
import type {
	AggregatorNormalizedWebhookEvent,
	AggregatorResolvedConfig,
} from "../aggregatorTypes.js";
import { eventIdempKey, findAggregatorEventInTx } from "./slotCoordinatorHelpers.js";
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

	// 1. Дедупликация событий агрегатора в clinic_settings_v2
	const evtKey = eventIdempKey(event.channel, event.externalBookingId, event.eventType);
	const existingEvent = await findAggregatorEventInTx(tx, organizationId, evtKey);

	if (existingEvent) {
		return {
			statusCode: 200,
			body: {
				...(isPlainRecord(existingEvent.valueJson) ? existingEvent.valueJson : {}),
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
