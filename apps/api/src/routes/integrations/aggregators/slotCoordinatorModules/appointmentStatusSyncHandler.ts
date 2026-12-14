import { computePayloadHash, resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, ilike } from "drizzle-orm";
import { withSavepoint } from "../../../../db/rls.js";
import {
	appointments,
	clinicSettingsV2,
	externalBookingLinks,
	externalScheduleActionLogs,
	idempotencyKeys,
} from "../../../../db/schema.js";
import { clinicTimeZone as loadClinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import {
	aggregatorSettingKey,
	computeExpectedCommissionBigInt,
	loadAggregatorConfigInTx,
	mapAggregatorToBookingChannelCode,
	resolveClinicPrimaryIdInTx,
} from "../aggregatorConfigService.js";
import { getAggregatorAdapter } from "../aggregatorRegistry.js";
import type {
	AggregatorChannel,
	AggregatorOutboundResult,
	AggregatorServiceDeps,
	AggregatorStatusSyncBody,
	AggregatorTxRunner,
} from "../aggregatorTypes.js";
import {
	defaultFallbackTimeZoneForChannel,
	escapeLikePattern,
	eventIdempKey,
} from "./slotCoordinatorHelpers.js";

export async function syncAppointmentStatusWithTxSplit(
	txRunner: AggregatorTxRunner,
	params: {
		readonly organizationId: string;
		readonly channel: AggregatorChannel;
		readonly body: AggregatorStatusSyncBody;
	},
	deps: AggregatorServiceDeps = {},
): Promise<{
	readonly ok: boolean;
	readonly statusCode: number;
	readonly channel: AggregatorChannel;
	readonly externalBookingId: string;
	readonly appointmentId: string;
	readonly status: AggregatorStatusSyncBody["status"];
	readonly commissionWaived: boolean;
	readonly commissionSavedKopecks: string;
	readonly outboundResult: AggregatorOutboundResult;
}> {
	const { organizationId, channel, body } = params;

	// TX 1: короткая Write TX — обновление статуса в БД и снятие конфига до HTTP-вызова
	const preSync = await txRunner.runWriteTx(async (tx) => {
		const [config, rawClinicTz, clinicPrimary] = await Promise.all([
			loadAggregatorConfigInTx(tx, organizationId, channel, true),
			loadClinicTimeZone(organizationId, tx),
			resolveClinicPrimaryIdInTx(tx, organizationId),
		]);

		const tz = resolveValidIanaTimeZone(
			rawClinicTz ?? clinicPrimary.timezone,
			defaultFallbackTimeZoneForChannel(channel),
		);

		const escapedRef = escapeLikePattern(`${channel}:${body.externalBookingId}`);
		const apptMatchCondition = body.appointmentId
			? eq(appointments.id, body.appointmentId)
			: ilike(appointments.comment, `%[${escapedRef}]%`);

		const [targetAppt] = await tx
			.select({
				id: appointments.id,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					apptMatchCondition,
				),
			)
			.limit(1);

		if (!targetAppt) {
			return { found: false as const };
		}

		const dbStatus =
			body.status === "visited"
				? "completed"
				: body.status === "canceled"
					? "cancelled"
					: body.status === "no_show"
						? "no_show"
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

		const mappedChannel = mapAggregatorToBookingChannelCode(channel);
		if (mappedChannel) {
			await withSavepoint(tx, async (spTx) => {
				await spTx
					.update(externalBookingLinks)
					.set({
						lastSyncedStatus: body.status,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(externalBookingLinks.organizationId, organizationId),
							eq(externalBookingLinks.channelCode, mappedChannel),
							eq(externalBookingLinks.externalBookingId, body.externalBookingId),
						),
					);
			});
		}

		const expectedCommission = computeExpectedCommissionBigInt(config, 0n);
		const savedCommission =
			body.status === "canceled" || body.status === "no_show" ? expectedCommission : 0n;

		const evtKey = eventIdempKey(channel, body.externalBookingId, body.status);
		const storedBody: Record<string, unknown> = {
			channel,
			eventType: body.status,
			externalBookingId: body.externalBookingId,
			appointmentId: targetAppt.id,
			acquisitionChannel: channel,
			yandexBusinessPaidContract: config.yandexBusinessPaidContract,
			commissionSavedKopecks: savedCommission.toString(),
			occurredAtIso: new Date().toISOString(),
		};

		await tx.insert(externalScheduleActionLogs).values({
			organizationId,
			externalProvider: channel,
			actionType: body.status,
			patientName: "StatusSync",
			appointmentSlot: `${targetAppt.startsAt.toISOString()} - ${targetAppt.endsAt.toISOString()}`,
			status: "pending",
		});

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: evtKey,
				status: "completed",
				payloadHash: computePayloadHash(storedBody),
				responseCode: 200,
				responseBody: storedBody,
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			});

		return {
			found: true as const,
			appointmentId: targetAppt.id,
			config,
			tz,
			commissionSavedKopecks: savedCommission.toString(),
		};
	});

	if (!preSync.found) {
		return {
			ok: false,
			statusCode: 404,
			channel,
			externalBookingId: body.externalBookingId,
			appointmentId: body.appointmentId ?? "",
			status: body.status,
			commissionWaived: false,
			commissionSavedKopecks: "0",
			outboundResult: {
				ok: false,
				statusCode: 404,
				latencyMs: 0,
				errorCode: "APPOINTMENT_NOT_FOUND",
				humanMessageRu: "Связанная запись агрегатора не найдена.",
			},
		};
	}

	// Внешний HTTP-вызов строго ВНЕ PG-транзакции (TX-split)
	const adapter = getAggregatorAdapter(channel);
	const mergedTransport = {
		...deps.transport,
		allowTestLoopback:
			body.allowTestLoopback ??
			deps.transport?.allowTestLoopback ??
			preSync.config.allowTestLoopback ??
			false,
	};

	const outboundResult = await adapter.syncBookingStatus(
		{
			organizationId,
			channel,
			externalBookingId: body.externalBookingId,
			appointmentId: preSync.appointmentId,
			status: body.status,
			reason: body.reason,
			yandexBusinessPaidContract: preSync.config.yandexBusinessPaidContract,
			clinicTimeZone: preSync.tz,
			occurredAtIso: new Date().toISOString(),
			config: preSync.config,
		},
		mergedTransport,
	);

	// TX 2: короткая Write TX — фиксация итога обратной синхронизации
	await txRunner.runWriteTx(async (tx) => {
		const now = new Date();
		const syncMetaKey = `${aggregatorSettingKey(channel)}.last_status_sync`;
		await tx
			.insert(clinicSettingsV2)
			.values({
				organizationId,
				scopeType: "org",
				scopeId: organizationId,
				settingKey: syncMetaKey,
				valueJson: {
					externalBookingId: body.externalBookingId,
					status: body.status,
					ok: outboundResult.ok,
					statusCode: outboundResult.statusCode,
					syncedAtIso: now.toISOString(),
				},
				valueVersion: 1,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					clinicSettingsV2.organizationId,
					clinicSettingsV2.scopeType,
					clinicSettingsV2.scopeId,
					clinicSettingsV2.settingKey,
				],
				set: {
					valueJson: {
						externalBookingId: body.externalBookingId,
						status: body.status,
						ok: outboundResult.ok,
						statusCode: outboundResult.statusCode,
						syncedAtIso: now.toISOString(),
					},
					updatedAt: now,
				},
			});
	});

	return {
		ok: outboundResult.ok,
		statusCode: outboundResult.ok ? 200 : 502,
		channel,
		externalBookingId: body.externalBookingId,
		appointmentId: preSync.appointmentId,
		status: body.status,
		commissionWaived: body.status === "canceled" || body.status === "no_show",
		commissionSavedKopecks: preSync.commissionSavedKopecks,
		outboundResult,
	};
}
