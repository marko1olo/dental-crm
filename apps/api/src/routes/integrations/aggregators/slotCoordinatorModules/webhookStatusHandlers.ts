import { computePayloadHash } from "@dental/shared";
import { and, eq, ilike } from "drizzle-orm";
import { onTenantTxCommit, withSavepoint, type TenantDb } from "../../../../db/rls.js";
import {
	appointments,
	externalBookingLinks,
	externalScheduleActionLogs,
	idempotencyKeys,
} from "../../../../db/schema.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import {
	computeExpectedCommissionBigInt,
	mapAggregatorToBookingChannelCode,
} from "../aggregatorConfigService.js";
import type {
	AggregatorNormalizedWebhookEvent,
	AggregatorResolvedConfig,
} from "../aggregatorTypes.js";
import { escapeLikePattern } from "./slotCoordinatorHelpers.js";

export async function handleSlotClickedWebhookEventInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly event: AggregatorNormalizedWebhookEvent;
		readonly config: AggregatorResolvedConfig;
		readonly evtKey: string;
	},
): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> {
	const { organizationId, event, config, evtKey } = params;
	const payload: Record<string, unknown> = {
		success: true,
		channel: event.channel,
		eventType: "slot_clicked",
		externalBookingId: event.externalBookingId,
		clickId: event.clickId ?? event.externalBookingId,
		acquisitionChannel: event.acquisitionChannel,
		yandexBusinessPaidContract: Boolean(
			event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
		),
		occurredAtIso: new Date().toISOString(),
	};

	await tx.insert(externalScheduleActionLogs).values({
		organizationId,
		externalProvider: event.channel,
		actionType: "slot_clicked",
		patientName: "Zero-PHI",
		appointmentSlot: event.startsAtIso ?? new Date().toISOString(),
		status: "success",
	});

	await tx
		.insert(idempotencyKeys)
		.values({
			clinicId: organizationId,
			key: evtKey,
			status: "completed",
			payloadHash: computePayloadHash({
				channel: event.channel,
				externalBookingId: event.externalBookingId,
				eventType: "slot_clicked",
			}),
			responseCode: 200,
			responseBody: payload,
		})
		.onConflictDoNothing({
			target: [idempotencyKeys.clinicId, idempotencyKeys.key],
		});

	return { statusCode: 200, body: payload };
}

export async function handleStatusUpdateWebhookEventInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly event: AggregatorNormalizedWebhookEvent;
		readonly config: AggregatorResolvedConfig;
		readonly evtKey: string;
	},
): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> {
	const { organizationId, event, config, evtKey } = params;
	const escapedRef = escapeLikePattern(`${event.channel}:${event.externalBookingId}`);
	const [targetAppt] = await tx
		.select({
			id: appointments.id,
			patientId: appointments.patientId,
			status: appointments.status,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				ilike(appointments.comment, `%[${escapedRef}]%`),
			),
		)
		.limit(1);

	if (!targetAppt) {
		return {
			statusCode: 200,
			body: {
				success: true,
				ignored: true,
				channel: event.channel,
				eventType: event.eventType,
				externalBookingId: event.externalBookingId,
				message: "Связанная запись для обновления статуса не найдена.",
			},
		};
	}

	const dbStatus =
		event.eventType === "canceled"
			? "cancelled"
			: event.eventType === "no_show"
				? "no_show"
				: event.eventType === "visited"
					? "completed"
					: "confirmed";

	await tx
		.update(appointments)
		.set({
			status: dbStatus,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(appointments.id, targetAppt.id),
				eq(appointments.organizationId, organizationId),
			),
		);

	const mappedChannel = mapAggregatorToBookingChannelCode(event.channel);
	if (mappedChannel) {
		await withSavepoint(tx, async (spTx) => {
			await spTx
				.update(externalBookingLinks)
				.set({
					lastSyncedStatus: event.eventType,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(externalBookingLinks.organizationId, organizationId),
						eq(externalBookingLinks.channelCode, mappedChannel),
						eq(externalBookingLinks.externalBookingId, event.externalBookingId),
					),
				);
		});
	}

	const expectedComm = computeExpectedCommissionBigInt(
		config,
		event.servicePriceKopecks ?? 0n,
	);
	const savedComm =
		event.eventType === "canceled" || event.eventType === "no_show" ? expectedComm : 0n;

	const responsePayload: Record<string, unknown> = {
		success: true,
		channel: event.channel,
		eventType: event.eventType,
		externalBookingId: event.externalBookingId,
		appointmentId: targetAppt.id,
		appointmentStatus: dbStatus,
		acquisitionChannel: event.acquisitionChannel,
		yandexBusinessPaidContract: Boolean(
			event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
		),
		commissionWaived: event.eventType === "canceled" || event.eventType === "no_show",
		commissionSavedKopecks: savedComm.toString(),
	};

	await tx.insert(externalScheduleActionLogs).values({
		organizationId,
		externalProvider: event.channel,
		actionType: event.eventType,
		patientName: event.patientName,
		appointmentSlot: `${targetAppt.startsAt.toISOString()} - ${targetAppt.endsAt.toISOString()}`,
		status: "success",
	});

	await tx
		.insert(idempotencyKeys)
		.values({
			clinicId: organizationId,
			key: evtKey,
			status: "completed",
			payloadHash: computePayloadHash(responsePayload),
			responseCode: 200,
			responseBody: responsePayload,
		})
		.onConflictDoNothing({
			target: [idempotencyKeys.clinicId, idempotencyKeys.key],
		});

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: dbStatus === "cancelled" ? "APPOINTMENT_CANCELLED" : "APPOINTMENT_UPDATED",
			payload: {
				appointmentId: targetAppt.id,
				status: dbStatus,
				channel: event.channel,
			},
		});
	});

	return { statusCode: 200, body: responsePayload };
}
