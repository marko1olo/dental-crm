/**
 * gapFillerWaveService.ts — Жизненный цикл офферов `waitlist_slot_offers`,
 * запуск микро-волн (`Wave Micro-Auction`) и мгновенная деактивация `filled_externally`.
 */

import { and, eq, gt, inArray, lt, ne, or, type SQL } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import {
	clinics,
	organizations,
	users,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
	type WaitlistSlotOfferRow,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	generateActionCode,
	readPublicBaseUrl,
} from "../../communications/appointmentActionLinks.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import { enqueueViaRevenueDispatchGate } from "../dispatch/revenueDispatchGate.js";
import { rankWaitlistCandidatesForOffer } from "./waitlistCandidateRanker.js";

const logger = createApiLogger("gapFillerWaveService");

export type OfferSourceTrigger =
	| "crm_mutation"
	| "public_action"
	| "bot_reschedule"
	| "no_show_same_day";

export async function createOrGetWaitlistOfferInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly clinicId?: string | null | undefined;
		readonly sourceAppointmentId: string;
		readonly cancelledPatientId: string | null;
		readonly doctorUserId: string | null;
		readonly chairId: string | null;
		readonly slotStartsAt: Date;
		readonly slotEndsAt: Date;
		readonly sourceTrigger: OfferSourceTrigger;
		readonly initialStatus?: "pending_match" | "awaiting_approval" | undefined;
		readonly now?: Date | undefined;
	},
): Promise<WaitlistSlotOfferRow> {
	const now = params.now ?? new Date();
	const defaultExpireMs = params.slotStartsAt.getTime() - 20 * 60_000;
	const expiresAt = new Date(
		Math.max(now.getTime() + 15 * 60_000, Math.min(defaultExpireMs, params.slotStartsAt.getTime())),
	);

	const [inserted] = await tx
		.insert(waitlistSlotOffers)
		.values({
			organizationId: params.organizationId,
			clinicId: params.clinicId ?? null,
			sourceAppointmentId: params.sourceAppointmentId,
			cancelledPatientId: params.cancelledPatientId,
			doctorUserId: params.doctorUserId,
			chairId: params.chairId,
			slotStartsAt: params.slotStartsAt,
			slotEndsAt: params.slotEndsAt,
			sourceTrigger: params.sourceTrigger,
			status: params.initialStatus ?? "pending_match",
			currentWave: 0,
			maxWaves: 3,
			expiresAt,
		})
		.onConflictDoNothing({
			target: [
				waitlistSlotOffers.organizationId,
				waitlistSlotOffers.sourceAppointmentId,
			],
		})
		.returning();

	if (inserted) return inserted;

	const [existing] = await tx
		.select()
		.from(waitlistSlotOffers)
		.where(
			and(
				eq(waitlistSlotOffers.organizationId, params.organizationId),
				eq(waitlistSlotOffers.sourceAppointmentId, params.sourceAppointmentId),
			),
		)
		.limit(1);

	if (!existing) {
		throw new Error("Не удалось создать или прочитать waitlist_slot_offers.");
	}
	return existing;
}

/**
 * Вызывается внутри транзакции создания/переноса записи в CRM или онлайн-записи:
 * мгновенно переводит пересекающиеся открытые офферы в `filled_externally`
 * и гасит активные приглашения (`expired`), очищая `public_route_index`.
 */
export async function markOverlappingOffersFilledExternallyInTx(
	tx: TenantDb,
	organizationId: string,
	params: {
		readonly doctorUserId?: string | null | undefined;
		readonly chairId?: string | null | undefined;
		readonly startsAt: Date;
		readonly endsAt: Date;
		readonly bookedAppointmentId: string;
	},
): Promise<number> {
	const resourceFilters: SQL[] = [];
	if (params.doctorUserId) {
		resourceFilters.push(eq(waitlistSlotOffers.doctorUserId, params.doctorUserId));
	}
	if (params.chairId) {
		resourceFilters.push(eq(waitlistSlotOffers.chairId, params.chairId));
	}
	if (resourceFilters.length === 0) return 0;

	const now = new Date();
	const updatedOffers = await tx
		.update(waitlistSlotOffers)
		.set({
			status: "filled_externally",
			bookedAppointmentId: params.bookedAppointmentId,
			nextWaveAt: null,
			updatedAt: now,
		})
		.where(
			and(
				eq(waitlistSlotOffers.organizationId, organizationId),
				inArray(waitlistSlotOffers.status, [
					"pending_match",
					"awaiting_approval",
					"open",
					"claiming",
				]),
				ne(waitlistSlotOffers.sourceAppointmentId, params.bookedAppointmentId),
				lt(waitlistSlotOffers.slotStartsAt, params.endsAt),
				gt(waitlistSlotOffers.slotEndsAt, params.startsAt),
				resourceFilters.length === 1 ? resourceFilters[0] : or(...resourceFilters),
			),
		)
		.returning({ id: waitlistSlotOffers.id });

	if (updatedOffers.length === 0) return 0;

	await tx
		.update(waitlistSlotOfferClaims)
		.set({
			status: "expired",
			respondedAt: now,
		})
		.where(
			and(
				eq(waitlistSlotOfferClaims.organizationId, organizationId),
				inArray(
					waitlistSlotOfferClaims.offerId,
					updatedOffers.map((o) => o.id),
				),
				inArray(waitlistSlotOfferClaims.status, ["queued", "sent"]),
			),
		);

	return updatedOffers.length;
}

export interface DispatchWaveResult {
	readonly dispatched: boolean;
	readonly offerId?: string | undefined;
	readonly waveNumber?: number | undefined;
	readonly sentClaimsCount: number;
	readonly reason?: string | undefined;
}

export async function dispatchGapFillerWave(params: {
	readonly organizationId: string;
	readonly offerId?: string | undefined;
	readonly sourceAppointmentId?: string | undefined;
	readonly maxCandidates?: number | undefined;
	readonly forceAutoDispatch?: boolean | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
	readonly now?: Date | undefined;
}): Promise<DispatchWaveResult> {
	const now = params.now ?? new Date();
	const settings = await resolveEffectiveSettings(params.organizationId, {
		keys: [
			"autopilot.gap_filler.enabled",
			"autopilot.gap_filler.auto_dispatch",
			"autopilot.gap_filler.wave_size",
			"autopilot.gap_filler.wave_interval_minutes",
			"autopilot.gap_filler.allow_recall_pool",
		],
	});

	if (settings["autopilot.gap_filler.enabled"]?.value === false) {
		return { dispatched: false, sentClaimsCount: 0, reason: "gap_filler_disabled" };
	}

	const autoDispatch =
		params.forceAutoDispatch ||
		settings["autopilot.gap_filler.auto_dispatch"]?.value !== false;
	const waveSizeRaw = settings["autopilot.gap_filler.wave_size"]?.value;
	const waveSize =
		params.maxCandidates ??
		(typeof waveSizeRaw === "number" && Number.isFinite(waveSizeRaw)
			? Math.max(1, Math.min(20, Math.round(waveSizeRaw)))
			: 5);
	const intervalRaw = settings["autopilot.gap_filler.wave_interval_minutes"]?.value;
	const waveIntervalMinutes =
		typeof intervalRaw === "number" && Number.isFinite(intervalRaw)
			? Math.max(1, Math.min(180, Math.round(intervalRaw)))
			: 15;
	const allowRecallPool =
		settings["autopilot.gap_filler.allow_recall_pool"]?.value !== false;

	const prep = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [offer] = await tx
			.select()
			.from(waitlistSlotOffers)
			.where(
				params.offerId
					? and(
							eq(waitlistSlotOffers.organizationId, params.organizationId),
							eq(waitlistSlotOffers.id, params.offerId),
						)
					: params.sourceAppointmentId
						? and(
								eq(waitlistSlotOffers.organizationId, params.organizationId),
								eq(
									waitlistSlotOffers.sourceAppointmentId,
									params.sourceAppointmentId,
								),
							)
						: eq(waitlistSlotOffers.organizationId, params.organizationId),
			)
			.limit(1);

		if (!offer) {
			return { ok: false as const, reason: "offer_not_found" };
		}
		if (
			offer.status !== "pending_match" &&
			offer.status !== "awaiting_approval" &&
			offer.status !== "open"
		) {
			return { ok: false as const, reason: `offer_status_${offer.status}` };
		}
		if (offer.slotStartsAt <= now || offer.expiresAt <= now) {
			await tx
				.update(waitlistSlotOffers)
				.set({ status: "expired", nextWaveAt: null, updatedAt: now })
				.where(eq(waitlistSlotOffers.id, offer.id));
			return { ok: false as const, reason: "offer_expired" };
		}
		if (offer.currentWave >= offer.maxWaves) {
			return { ok: false as const, reason: "max_waves_reached" };
		}

		if (!autoDispatch) {
			await tx
				.update(waitlistSlotOffers)
				.set({ status: "awaiting_approval", updatedAt: now })
				.where(eq(waitlistSlotOffers.id, offer.id));
			return { ok: false as const, reason: "awaiting_approval" };
		}

		const candidates = await rankWaitlistCandidatesForOffer(tx, {
			organizationId: params.organizationId,
			offerId: offer.id,
			slotStartsAt: offer.slotStartsAt,
			slotEndsAt: offer.slotEndsAt,
			doctorUserId: offer.doctorUserId,
			cancelledPatientId: offer.cancelledPatientId,
			allowRecallPool,
			maxCandidates: waveSize,
			now,
		});

		if (candidates.length === 0) {
			return { ok: false as const, reason: "no_candidates" };
		}

		const [[clinicRow], [orgRow], doctorRows] = await Promise.all([
			tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.organizationId, params.organizationId))
				.limit(1),
			tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, params.organizationId))
				.limit(1),
			offer.doctorUserId
				? tx
						.select({ fullName: users.fullName })
						.from(users)
						.where(
							and(
								eq(users.organizationId, params.organizationId),
								eq(users.id, offer.doctorUserId),
							),
						)
						.limit(1)
				: Promise.resolve([]),
		]);
		const tz =
			(await clinicTimeZone(params.organizationId, tx)) ||
			DEFAULT_CLINIC_TIME_ZONE;

		const nextWaveNumber = offer.currentWave + 1;
		const nextWaveAt =
			nextWaveNumber < offer.maxWaves
				? new Date(now.getTime() + waveIntervalMinutes * 60_000)
				: null;

		const createdClaims: Array<{
			readonly claimId: string;
			readonly patientId: string;
			readonly patientName: string;
			readonly shortCode: string;
			readonly isUrgent: boolean;
		}> = [];

		for (const cand of candidates) {
			const shortCode = generateActionCode(10);
			const [claim] = await tx
				.insert(waitlistSlotOfferClaims)
				.values({
					organizationId: params.organizationId,
					offerId: offer.id,
					patientId: cand.patientId,
					waitlistEntryId: cand.waitlistEntryId ?? null,
					moveFromAppointmentId: cand.moveFromAppointmentId ?? null,
					candidatePool: cand.candidatePool,
					priorityScore: cand.priorityScore,
					waveNumber: nextWaveNumber,
					shortCode,
					channel: "auto",
					status: "queued",
				})
				.onConflictDoNothing({
					target: [
						waitlistSlotOfferClaims.organizationId,
						waitlistSlotOfferClaims.offerId,
						waitlistSlotOfferClaims.patientId,
					],
				})
				.returning({ id: waitlistSlotOfferClaims.id });

			if (claim) {
				createdClaims.push({
					claimId: claim.id,
					patientId: cand.patientId,
					patientName: cand.patientName,
					shortCode,
					isUrgent: cand.isUrgent,
				});
			}
		}

		await tx
			.update(waitlistSlotOffers)
			.set({
				status: "open",
				currentWave: nextWaveNumber,
				nextWaveAt,
				updatedAt: now,
			})
			.where(eq(waitlistSlotOffers.id, offer.id));

		return {
			ok: true as const,
			offer,
			nextWaveNumber,
			nextWaveAt,
			createdClaims,
			clinicName: clinicRow?.name || orgRow?.name || "Клиника",
			doctorName: doctorRows[0]?.fullName ?? null,
			timeZone: tz,
		};
	});

	if (!prep.ok) {
		return { dispatched: false, sentClaimsCount: 0, reason: prep.reason };
	}

	const baseUrl = readPublicBaseUrl(params.env ?? process.env);
	const slotLabel = new Intl.DateTimeFormat("ru-RU", {
		timeZone: prep.timeZone,
		day: "numeric",
		month: "long",
		hour: "2-digit",
		minute: "2-digit",
	}).format(prep.offer.slotStartsAt);
	const isSameDay =
		prep.offer.slotStartsAt.getTime() - now.getTime() < 6 * 3_600_000;

	let sentClaimsCount = 0;
	for (const claim of prep.createdClaims) {
		const claimUrl = baseUrl
			? `${baseUrl}/api/g/${claim.shortCode}`
			: `/api/g/${claim.shortCode}`;
		const doctorPart = prep.doctorName ? ` к врачу ${prep.doctorName}` : "";
		const firstName =
			claim.patientName.trim().split(/\s+/)[1] ||
			claim.patientName.trim().split(/\s+/)[0] ||
			"";
		const greeting = firstName ? `${firstName}, здравствуйте!` : "Здравствуйте!";
		const body = `${greeting} В ${prep.clinicName} освободилось окно${doctorPart} на ${slotLabel}. Вы можете занять это время по ссылке: ${claimUrl}`;
		const fallbackSms = `Окно в ${prep.clinicName} на ${slotLabel}. Занять: ${claimUrl}`;

		const gateRes = await enqueueViaRevenueDispatchGate({
			organizationId: params.organizationId,
			clinicId: prep.offer.clinicId,
			patientId: claim.patientId,
			requestedChannel: "auto",
			intent: "appointment_confirmation",
			scope: "service",
			priorityTier: isSameDay || claim.isUrgent ? "P0" : "P1",
			body,
			fallbackSmsBody: fallbackSms,
			dedupeKey: `gap_claim:${prep.offer.id}:${claim.patientId}`,
			replyMarkup: {
				inline_keyboard: [
					[
						{
							text: "Занять это время",
							...(baseUrl
								? { url: claimUrl }
								: { callback_data: `gap_claim:${claim.shortCode}` }),
						},
					],
				],
			},
			attributionKind: "gap_filler_offer",
			attributionEntityId: prep.offer.id,
			allowUnconfiguredChannelFallback: true,
			now,
		});

		await withTenantWriteCtx(params.organizationId, (tx) =>
			tx
				.update(waitlistSlotOfferClaims)
				.set(
					gateRes.ok
						? {
								status: "sent",
								channel: gateRes.channel,
								outboxId: gateRes.outboxId,
							}
						: {
								status: "failed",
							},
				)
				.where(eq(waitlistSlotOfferClaims.id, claim.claimId)),
		);

		if (gateRes.ok) {
			sentClaimsCount += 1;
		}
	}

	if (prep.nextWaveAt) {
		try {
			await TaskQueueService.enqueue({
				organizationId: params.organizationId,
				queueName: "revenue_autopilot",
				taskName: "gap_filler.dispatch_wave",
				payload: {
					offerId: prep.offer.id,
					waveNumber: prep.nextWaveNumber + 1,
				},
				scheduledFor: prep.nextWaveAt,
				idempotencyKey: `gap_wave:${prep.offer.id}:w${prep.nextWaveNumber + 1}`,
			});
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), offerId: prep.offer.id },
				"[gapFillerWaveService] Failed to schedule next wave",
			);
		}
	}

	return {
		dispatched: true,
		offerId: prep.offer.id,
		waveNumber: prep.nextWaveNumber,
		sentClaimsCount,
	};
}
