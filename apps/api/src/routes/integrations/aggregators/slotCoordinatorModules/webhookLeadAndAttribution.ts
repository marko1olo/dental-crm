import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { withSavepoint, type TenantDb } from "../../../../db/rls.js";
import {
	appointments,
	crmLeadStageHistory,
	crmLeads,
	externalBookingLinks,
	patients,
} from "../../../../db/schema.js";
import { safeLogError } from "../../../../observability/logger.js";
import {
	computeExpectedCommissionBigInt,
	mapAggregatorToBookingChannelCode,
} from "../aggregatorConfigService.js";
import { isPlainRecord } from "../aggregatorTransport.js";
import {
	AGGREGATOR_DISPLAY_NAMES_RU,
	type AggregatorNormalizedWebhookEvent,
	type AggregatorResolvedConfig,
} from "../aggregatorTypes.js";

export async function recordAggregatorBookingAttributionAndLeadInTx(
	tx: TenantDb,
	req: FastifyRequest,
	params: {
		readonly organizationId: string;
		readonly event: AggregatorNormalizedWebhookEvent;
		readonly config: AggregatorResolvedConfig;
		readonly appointmentId: string;
		readonly resolvedPatientId: string | null | undefined;
		readonly doctorId: string;
	},
): Promise<{ readonly expectedCommission: bigint }> {
	const {
		organizationId,
		event,
		config,
		appointmentId,
		resolvedPatientId,
		doctorId,
	} = params;

	// Фиксация acquisitionChannel на записи и карточке пациента
	await tx
		.update(appointments)
		.set({
			attributionReason: `acquisitionChannel=${event.acquisitionChannel}`,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(appointments.id, appointmentId),
				eq(appointments.organizationId, organizationId),
			),
		);

	if (resolvedPatientId) {
		const [patRow] = await tx
			.select({ administrativeProfile: patients.administrativeProfile })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, resolvedPatientId),
				),
			)
			.limit(1);
		const prevProfile = isPlainRecord(patRow?.administrativeProfile)
			? patRow.administrativeProfile
			: {};
		await tx
			.update(patients)
			.set({
				administrativeProfile: {
					...prevProfile,
					leadSource: event.acquisitionChannel,
					advertisingSource:
						event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract
							? `${event.acquisitionChannel}:paid_contract`
							: event.acquisitionChannel,
					utmSource: event.utmSource,
					...(event.utmCampaign ? { utmCampaign: event.utmCampaign } : {}),
					...(event.utmMedium ? { utmMedium: event.utmMedium } : {}),
				},
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, resolvedPatientId),
				),
			);
	}

	const expectedCommission = computeExpectedCommissionBigInt(
		config,
		event.servicePriceKopecks ?? 0n,
	);

	// Связь в external_booking_links для поддерживаемых enum CHECK значений
	const mappedChannel = mapAggregatorToBookingChannelCode(event.channel);
	if (mappedChannel) {
		await withSavepoint(tx, async (spTx) => {
			await spTx
				.insert(externalBookingLinks)
				.values({
					organizationId,
					channelCode: mappedChannel,
					externalBookingId: event.externalBookingId,
					appointmentId,
					attributedCommissionKopecks: Number(expectedCommission),
					lastSyncedStatus: "booked",
				})
				.onConflictDoNothing({
					target: [
						externalBookingLinks.organizationId,
						externalBookingLinks.channelCode,
						externalBookingLinks.externalBookingId,
					],
				});
		});
	}

	// Автосоздание CRM-лида внутри savepoint
	try {
		await withSavepoint(tx, async (spTx) => {
			const now = new Date();
			const [createdLead] = await spTx
				.insert(crmLeads)
				.values({
					organizationId,
					name: event.patientName,
					patientName: event.patientName,
					phone: event.patientPhone,
					source: event.acquisitionChannel,
					status: "consult_booked",
					notes: `Агрегатор ${AGGREGATOR_DISPLAY_NAMES_RU[event.channel]} (ID: ${event.externalBookingId})`,
					assignedDoctorId: doctorId,
					priority: "high",
					stageEnteredAt: now,
				})
				.returning({ id: crmLeads.id });

			if (createdLead) {
				await spTx.insert(crmLeadStageHistory).values({
					organizationId,
					leadId: createdLead.id,
					fromStage: null,
					toStage: "consult_booked",
					changedByUserId: null,
					durationSeconds: 0,
					createdAt: now,
				});
			}
		});
	} catch (leadErr: unknown) {
		req.log.warn(
			{ err: safeLogError(leadErr), organizationId, channel: event.channel },
			"Failed to create CRM lead from aggregator booking",
		);
	}

	return { expectedCommission };
}
