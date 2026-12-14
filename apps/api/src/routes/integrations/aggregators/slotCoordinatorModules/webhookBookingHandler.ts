import { computePayloadHash } from "@dental/shared";
import { and, eq, ilike } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { onTenantTxCommit, type TenantDb } from "../../../../db/rls.js";
import {
	appointments,
	externalScheduleActionLogs,
	idempotencyKeys,
} from "../../../../db/schema.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import { executeBookingTransaction } from "../../../publicBooking/bookingMutationService.js";
import {
	AGGREGATOR_DISPLAY_NAMES_RU,
	type AggregatorNormalizedWebhookEvent,
	type AggregatorResolvedConfig,
} from "../aggregatorTypes.js";
import { escapeLikePattern } from "./slotCoordinatorHelpers.js";
import { resolveDoctorForWebhookInTx } from "./webhookDoctorResolver.js";
import { recordAggregatorBookingAttributionAndLeadInTx } from "./webhookLeadAndAttribution.js";

export async function handleBookedWebhookEventInTx(
	tx: TenantDb,
	req: FastifyRequest,
	params: {
		readonly organizationId: string;
		readonly event: AggregatorNormalizedWebhookEvent;
		readonly config: AggregatorResolvedConfig;
		readonly evtKey: string;
	},
): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> {
	const { organizationId, event, config, evtKey } = params;

	if (!event.patientPhone) {
		return {
			statusCode: 400,
			body: {
				error: "MissingPatientPhone",
				message: "Для создания записи агрегатором требуется телефон пациента.",
			},
		};
	}

	if (!event.startsAtIso) {
		return {
			statusCode: 400,
			body: {
				error: "MissingStartsAt",
				message: "Не указано время начала приёма (startsAt).",
			},
		};
	}

	const startsAt = new Date(event.startsAtIso);
	if (Number.isNaN(startsAt.getTime())) {
		return {
			statusCode: 400,
			body: {
				error: "InvalidStartsAt",
				message: "Некорректный формат времени начала приёма (startsAt).",
			},
		};
	}

	const endsAt = event.endsAtIso
		? new Date(event.endsAtIso)
		: new Date(startsAt.getTime() + event.durationMinutes * 60_000);
	if (Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
		return {
			statusCode: 400,
			body: {
				error: "InvalidEndsAt",
				message: "Время окончания приёма должно быть позже времени начала.",
			},
		};
	}

	const doctorRes = await resolveDoctorForWebhookInTx(tx, organizationId, event.doctorId);
	if (!doctorRes.ok) {
		return {
			statusCode: doctorRes.statusCode,
			body: {
				error: doctorRes.error,
				message: doctorRes.message,
			},
		};
	}

	// Проверка повторного вебхука по маркеру в комментариях appointments
	const bookingMarker = `[${event.channel}:${event.externalBookingId}]`;
	const escapedMarker = escapeLikePattern(bookingMarker);
	const [existingByMarker] = await tx
		.select({
			id: appointments.id,
			patientId: appointments.patientId,
			doctorUserId: appointments.doctorUserId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				ilike(appointments.comment, `%${escapedMarker}%`),
			),
		)
		.limit(1);

	if (existingByMarker) {
		return {
			statusCode: 200,
			body: {
				success: true,
				duplicate: true,
				channel: event.channel,
				acquisitionChannel: event.acquisitionChannel,
				appointmentId: existingByMarker.id,
				patientId: existingByMarker.patientId,
				doctorId: existingByMarker.doctorUserId,
				startsAt: existingByMarker.startsAt.toISOString(),
				endsAt: existingByMarker.endsAt.toISOString(),
			},
		};
	}

	const bookingComment = [
		bookingMarker,
		event.reason ?? `Запись через ${AGGREGATOR_DISPLAY_NAMES_RU[event.channel]}`,
		event.comment ?? "",
	]
		.filter(Boolean)
		.join(" ");

	// 5. Атомарное бронирование через канонический executeBookingTransaction
	// (Chair -> Doctor -> Patient advisory + row FOR UPDATE locks ORDER BY id ASC)
	const bookingResult = await executeBookingTransaction(tx, {
		organizationId,
		doctorId: doctorRes.doctorId,
		startDate: startsAt,
		endDate: endsAt,
		patientName: event.patientName,
		patientPhone: event.patientPhone,
		comment: bookingComment,
		source: event.acquisitionChannel,
		utmSource: event.utmSource,
		...(event.utmCampaign ? { utmCampaign: event.utmCampaign } : {}),
		...(event.utmMedium ? { utmMedium: event.utmMedium } : {}),
		status: config.autoConfirmBookings ? "confirmed" : "planned",
		idempotencyKey: `${event.channel}:${event.externalBookingId}`,
	});

	if (bookingResult.conflict) {
		return {
			statusCode: 409,
			body: {
				error: "SLOT_TAKEN",
				message: "Выбранное время уже занято другой записью (защита от двойной записи).",
			},
		};
	}

	if (bookingResult.blocked) {
		return {
			statusCode: bookingResult.status,
			body: {
				error: bookingResult.error,
				message: bookingResult.message,
			},
		};
	}

	const createdAppointment = bookingResult.appointment;
	const resolvedPatientId = bookingResult.patientId;

	// Защита от ложного срабатывания double-click guard для разных externalBookingId
	if (!(createdAppointment.comment ?? "").includes(bookingMarker)) {
		return {
			statusCode: 409,
			body: {
				error: "SLOT_TAKEN",
				message: "Выбранное время уже занято другой записью.",
			},
		};
	}

	const { expectedCommission } = await recordAggregatorBookingAttributionAndLeadInTx(tx, req, {
		organizationId,
		event,
		config,
		appointmentId: createdAppointment.id,
		resolvedPatientId,
		doctorId: doctorRes.doctorId,
	});

	await tx.insert(externalScheduleActionLogs).values({
		organizationId,
		externalProvider: event.channel,
		actionType: "booked",
		patientName: event.patientName,
		appointmentSlot: `${startsAt.toISOString()} - ${endsAt.toISOString()}`,
		status: "success",
	});

	const paidContract = Boolean(
		event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
	);
	const responsePayload: Record<string, unknown> = {
		success: true,
		channel: event.channel,
		eventType: "booked",
		externalBookingId: event.externalBookingId,
		appointmentId: createdAppointment.id,
		patientId: resolvedPatientId ?? null,
		doctorId: doctorRes.doctorId,
		startsAt: startsAt.toISOString(),
		endsAt: endsAt.toISOString(),
		acquisitionChannel: event.acquisitionChannel,
		yandexBusinessPaidContract: paidContract,
		expectedCommissionKopecks: expectedCommission.toString(),
	};

	await tx
		.insert(idempotencyKeys)
		.values({
			clinicId: organizationId,
			key: evtKey,
			status: "completed",
			payloadHash: computePayloadHash(responsePayload),
			responseCode: 201,
			responseBody: responsePayload,
		})
		.onConflictDoNothing({
			target: [idempotencyKeys.clinicId, idempotencyKeys.key],
		});

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "APPOINTMENT_CREATED",
			payload: {
				appointmentId: createdAppointment.id,
				patientId: resolvedPatientId ?? null,
				doctorUserId: doctorRes.doctorId,
				startsAt: startsAt.toISOString(),
				endsAt: endsAt.toISOString(),
				channel: event.acquisitionChannel,
			},
		});
	});

	return { statusCode: 201, body: responsePayload };
}
