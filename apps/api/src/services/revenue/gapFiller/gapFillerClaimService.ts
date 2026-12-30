/**
 * gapFillerClaimService.ts — Race-safe захват окна пациентом через `/api/g/:shortCode`.
 *
 * Гарантии:
 * 1. `loadGapOfferPreviewByShortCode` — строго READ ONLY через `public_route_index` (`kind = 'gap_offer_claim'`).
 * 2. Статусы `won` / `lost_race` / `expired` защищены `pg_advisory_xact_lock` +
 *    атомарным условным `UPDATE waitlist_slot_offers ... WHERE status IN ('open', 'pending_match', 'awaiting_approval')`.
 * 3. Из 10 параллельных запросов побеждает ровно 1 (`won`), остальные 9 получают `lost_race` + 3 ближайших окна!
 */

import crypto from "node:crypto";
import { and, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	appointmentWaitlists,
	clinics,
	organizations,
	patients,
	users,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
} from "../../../db/schema.js";
import {
	assertNonBannedSecret,
	deriveAuthTokenEnvDomainSecret,
	registerAuthSecretResetHook,
} from "../../../security/authSecret.js";
import { explicitProductionModeActive } from "../../../security/bypass.js";
import { resolvePublicRouteIndex } from "../../../security/publicRouteIndex.js";
import { executeBookingTransaction } from "../../../routes/publicBooking/bookingMutationService.js";
import { localWallTimeToUtc } from "../../../routes/publicBooking/slotAvailabilityEngine.js";
import { invalidateAppointmentReminders } from "../../communications/appointmentReminders.js";
import { enqueueViaRevenueDispatchGate } from "../dispatch/revenueDispatchGate.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import { wsBroker } from "../../websocketBroker.js";

const CSRF_NONCE_TTL_MS = 30 * 60_000;

export interface GapOfferCsrfSecretOptions {
	readonly allowEphemeralSecret?: boolean | undefined;
}

let ephemeralGapOfferCsrfSecret: string | null = null;
registerAuthSecretResetHook(() => {
	ephemeralGapOfferCsrfSecret = null;
});

function readNonceSecret(options?: GapOfferCsrfSecretOptions): string {
	const allowEphemeral =
		options?.allowEphemeralSecret ?? !explicitProductionModeActive();
	const strictMinLength = !allowEphemeral;

	const dedicated = process.env.DENTE_CSRF_SECRET?.trim();
	if (dedicated) {
		return assertNonBannedSecret(dedicated, "DENTE_CSRF_SECRET", strictMinLength);
	}

	const derivedFromAuthToken = deriveAuthTokenEnvDomainSecret(
		"dente-gap-offer-csrf-v1",
		{ strictMinLength },
	);
	if (derivedFromAuthToken) {
		return derivedFromAuthToken;
	}

	const legacyJwt = process.env.DENTE_JWT_SECRET?.trim();
	if (legacyJwt) {
		return assertNonBannedSecret(legacyJwt, "DENTE_JWT_SECRET", strictMinLength);
	}

	const legacyEnc = process.env.DENTE_ENCRYPTION_KEY?.trim();
	if (legacyEnc) {
		return assertNonBannedSecret(
			legacyEnc,
			"DENTE_ENCRYPTION_KEY",
			strictMinLength,
		);
	}

	if (!allowEphemeral) {
		throw new Error(
			"FATAL_SECURITY_ERROR: DENTE_CSRF_SECRET, AUTH_TOKEN_SECRET, DENTE_JWT_SECRET, or DENTE_ENCRYPTION_KEY must be explicitly configured in production environment!",
		);
	}

	if (!ephemeralGapOfferCsrfSecret) {
		ephemeralGapOfferCsrfSecret = crypto.randomBytes(32).toString("hex");
	}
	return ephemeralGapOfferCsrfSecret;
}

export function issueGapOfferCsrfNonce(
	shortCode: string,
	claimId: string,
	nowMs = Date.now(),
): string {
	const exp = nowMs + CSRF_NONCE_TTL_MS;
	const payload = `${shortCode}:${claimId}:${exp}`;
	const sig = crypto
		.createHmac("sha256", readNonceSecret())
		.update(payload)
		.digest("base64url");
	return `${exp}.${sig}`;
}

export function verifyGapOfferCsrfNonce(
	shortCode: string,
	claimId: string,
	nonce: string | null | undefined,
	nowMs = Date.now(),
): boolean {
	if (!nonce) return false;
	const parts = nonce.split(".");
	if (parts.length !== 2) return false;
	const exp = Number.parseInt(parts[0] ?? "", 10);
	const sig = parts[1] ?? "";
	if (!Number.isFinite(exp) || exp < nowMs) return false;
	const expectedPayload = `${shortCode}:${claimId}:${exp}`;
	const expectedSig = crypto
		.createHmac("sha256", readNonceSecret())
		.update(expectedPayload)
		.digest("base64url");
	const sigBuf = Buffer.from(sig, "utf8");
	const expBuf = Buffer.from(expectedSig, "utf8");
	if (sigBuf.length !== expBuf.length) return false;
	return crypto.timingSafeEqual(sigBuf, expBuf);
}

export interface AlternativeSlotSuggestion {
	readonly startIso: string;
	readonly endIso: string;
	readonly labelRu: string;
}

export type GapOfferPreviewOutcome =
	| { readonly status: "not_found" }
	| {
			readonly status: "ready";
			readonly organizationId: string;
			readonly offerId: string;
			readonly claimId: string;
			readonly clinicName: string;
			readonly doctorName: string | null;
			readonly slotLabelRu: string;
			readonly slotStartsAtIso: string;
			readonly csrfNonce: string;
	  }
	| {
			readonly status: "unavailable";
			readonly reason: string;
			readonly clinicName: string;
			readonly alternativeSlots: AlternativeSlotSuggestion[];
	  };

async function findNextAlternativeSlots(
	organizationId: string,
	doctorUserId: string | null,
	timeZone: string,
	now: Date,
): Promise<AlternativeSlotSuggestion[]> {
	if (!doctorUserId) return [];
	const suggestions: AlternativeSlotSuggestion[] = [];
	const horizonEnd = new Date(now.getTime() + 5 * 24 * 3_600_000);
	const busyAppointments = await withTenantReadCtx(organizationId, (tx) =>
		tx
			.select({
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.doctorUserId, doctorUserId),
					gt(appointments.endsAt, now),
					lt(appointments.startsAt, horizonEnd),
					inArray(appointments.status, [
						"planned",
						"confirmed",
						"arrived",
						"in_treatment",
					]),
				),
			),
	);

	for (let d = 0; d < 5 && suggestions.length < 3; d += 1) {
		const dateObj = new Date(now.getTime() + d * 24 * 3_600_000);
		const dateIso = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(dateObj);
		for (let minute = 9 * 60; minute < 18 * 60 && suggestions.length < 3; minute += 30) {
			const slotStart = localWallTimeToUtc(dateIso, minute, timeZone);
			const slotEnd = new Date(slotStart.getTime() + 30 * 60_000);
			if (slotStart <= now) continue;
			const overlaps = busyAppointments.some(
				(b) => b.startsAt < slotEnd && b.endsAt > slotStart,
			);
			if (!overlaps) {
				suggestions.push({
					startIso: slotStart.toISOString(),
					endIso: slotEnd.toISOString(),
					labelRu: new Intl.DateTimeFormat("ru-RU", {
						timeZone,
						day: "numeric",
						month: "long",
						hour: "2-digit",
						minute: "2-digit",
					}).format(slotStart),
				});
			}
		}
	}
	return suggestions;
}

export async function loadGapOfferPreviewByShortCode(
	shortCode: string,
	now = new Date(),
): Promise<GapOfferPreviewOutcome> {
	const resolved = await resolvePublicRouteIndex("gap_offer_claim", shortCode, {
		activeAt: now,
	});
	if (resolved.status !== "found" || !resolved.resourceId) {
		return { status: "not_found" };
	}

	const orgId = resolved.organizationId;
	const claimId = resolved.resourceId;

	return withTenantReadCtx(orgId, async (tx) => {
		const [claim] = await tx
			.select()
			.from(waitlistSlotOfferClaims)
			.where(
				and(
					eq(waitlistSlotOfferClaims.organizationId, orgId),
					eq(waitlistSlotOfferClaims.id, claimId),
				),
			)
			.limit(1);
		const [clinicRow] = await tx
			.select({ name: clinics.name })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.limit(1);
		const [orgRow] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const clinicName = clinicRow?.name?.trim() || orgRow?.name?.trim() || "";
		if (!claim) {
			return { status: "not_found" as const };
		}

		const [offer] = await tx
			.select()
			.from(waitlistSlotOffers)
			.where(
				and(
					eq(waitlistSlotOffers.organizationId, orgId),
					eq(waitlistSlotOffers.id, claim.offerId),
				),
			)
			.limit(1);

		const tz = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;

		if (
			!offer ||
			(offer.status !== "open" &&
				offer.status !== "pending_match" &&
				offer.status !== "awaiting_approval") ||
			offer.slotStartsAt <= now
		) {
			const alternativeSlots = offer
				? await findNextAlternativeSlots(orgId, offer.doctorUserId, tz, now)
				: [];
			return {
				status: "unavailable" as const,
				reason: "К сожалению, это окно уже занято или время приглашения истекло.",
				clinicName,
				alternativeSlots,
			};
		}

		let doctorName: string | null = null;
		if (offer.doctorUserId) {
			const [doc] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(
					and(eq(users.organizationId, orgId), eq(users.id, offer.doctorUserId)),
				)
				.limit(1);
			doctorName = doc?.fullName ?? null;
		}

		const slotLabelRu = new Intl.DateTimeFormat("ru-RU", {
			timeZone: tz,
			day: "numeric",
			month: "long",
			hour: "2-digit",
			minute: "2-digit",
		}).format(offer.slotStartsAt);

		return {
			status: "ready" as const,
			organizationId: orgId,
			offerId: offer.id,
			claimId: claim.id,
			clinicName,
			doctorName,
			slotLabelRu,
			slotStartsAtIso: offer.slotStartsAt.toISOString(),
			csrfNonce: issueGapOfferCsrfNonce(shortCode, claim.id, now.getTime()),
		};
	});
}

export type ClaimWaitlistOfferResult =
	| {
			readonly outcome: "won";
			readonly appointmentId: string;
			readonly clinicName: string;
			readonly slotLabelRu: string;
	  }
	| {
			readonly outcome: "lost_race";
			readonly clinicName: string;
			readonly message: string;
			readonly alternativeSlots: AlternativeSlotSuggestion[];
	  }
	| {
			readonly outcome: "not_found" | "declined" | "invalid_nonce";
			readonly message: string;
	  };

export async function claimWaitlistSlotOffer(params: {
	readonly shortCode: string;
	readonly action?: "claim" | "decline" | undefined;
	readonly csrfNonce?: string | undefined;
	readonly requireCsrfNonce?: boolean | undefined;
	readonly now?: Date | undefined;
}): Promise<ClaimWaitlistOfferResult> {
	const now = params.now ?? new Date();
	const resolved = await resolvePublicRouteIndex("gap_offer_claim", params.shortCode, {
		activeAt: now,
	});
	if (resolved.status !== "found" || !resolved.resourceId) {
		return {
			outcome: "not_found",
			message: "Окно уже занято другим пациентом или ссылка устарела.",
		};
	}

	const orgId = resolved.organizationId;
	const claimId = resolved.resourceId;

	if (
		params.requireCsrfNonce &&
		!verifyGapOfferCsrfNonce(params.shortCode, claimId, params.csrfNonce, now.getTime())
	) {
		return {
			outcome: "invalid_nonce",
			message: "Истекло время подтверждения формы. Обновите страницу и нажмите «Занять время» ещё раз.",
		};
	}

	if (params.action === "decline") {
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx
				.update(waitlistSlotOfferClaims)
				.set({ status: "declined", respondedAt: now })
				.where(
					and(
						eq(waitlistSlotOfferClaims.organizationId, orgId),
						eq(waitlistSlotOfferClaims.id, claimId),
					),
				);
		});
		return {
			outcome: "declined",
			message: "Спасибо, мы зафиксировали, что это время Вам не подходит.",
		};
	}

	const txResult = await withTenantWriteCtx(orgId, async (tx) => {
		const [claim] = await tx
			.select()
			.from(waitlistSlotOfferClaims)
			.where(
				and(
					eq(waitlistSlotOfferClaims.organizationId, orgId),
					eq(waitlistSlotOfferClaims.id, claimId),
				),
			)
			.limit(1);
		const [clinicRow] = await tx
			.select({ name: clinics.name })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.limit(1);
		const [orgRow] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const clinicName = clinicRow?.name?.trim() || orgRow?.name?.trim() || "";
		if (!claim) {
			return { kind: "not_found" as const };
		}

		// Каноническая advisory-блокировка на оффере сериализует 10+ одновременных нажатий «Беру»
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId}), hashtext(${`gap_offer:${claim.offerId}`}))`,
		);

		const tz = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;

		// Атомарный условный захват: только 1 запрос получает строку!
		const [wonOffer] = await tx
			.update(waitlistSlotOffers)
			.set({
				status: "claimed",
				winnerClaimId: claim.id,
				nextWaveAt: null,
				updatedAt: now,
			})
			.where(
				and(
					eq(waitlistSlotOffers.organizationId, orgId),
					eq(waitlistSlotOffers.id, claim.offerId),
					inArray(waitlistSlotOffers.status, [
						"open",
						"pending_match",
						"awaiting_approval",
					]),
					sql`${waitlistSlotOffers.slotStartsAt} > ${now}`,
				),
			)
			.returning();

		if (!wonOffer) {
			const [offerMeta] = await tx
				.select({ doctorUserId: waitlistSlotOffers.doctorUserId })
				.from(waitlistSlotOffers)
				.where(
					and(
						eq(waitlistSlotOffers.organizationId, orgId),
						eq(waitlistSlotOffers.id, claim.offerId),
					),
				)
				.limit(1);

			await tx
				.update(waitlistSlotOfferClaims)
				.set({
					status: "lost_race",
					respondedAt: now,
				})
				.where(
					and(
						eq(waitlistSlotOfferClaims.organizationId, orgId),
						eq(waitlistSlotOfferClaims.id, claim.id),
						inArray(waitlistSlotOfferClaims.status, ["queued", "sent"]),
					),
				);

			return {
				kind: "lost_race" as const,
				clinicName,
				doctorUserId: offerMeta?.doctorUserId ?? null,
				tz,
			};
		}

		const [pat] = await tx
			.select({
				fullName: patients.fullName,
				phone: patients.phone,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, orgId),
					eq(patients.id, claim.patientId),
				),
			)
			.limit(1);

		let bookedAppointmentId: string;
		if (wonOffer.doctorUserId) {
			const booked = await executeBookingTransaction(tx, {
				organizationId: orgId,
				doctorId: wonOffer.doctorUserId,
				startDate: wonOffer.slotStartsAt,
				endDate: wonOffer.slotEndsAt,
				patientId: claim.patientId,
				patientName: pat?.fullName?.trim() ?? "",
				patientPhone: pat?.phone ?? "+79000000000",
				status: "confirmed",
				comment: "Запись из листа ожидания по освободившемуся окну",
				idempotencyKey: `gap_offer_win:${wonOffer.id}`,
			});
			if (booked.conflict || booked.blocked) {
				// Слот оказался занят внешним приёмом в последнюю секунду -> filled_externally
				await tx
					.update(waitlistSlotOffers)
					.set({
						status: "filled_externally",
						winnerClaimId: null,
						updatedAt: now,
					})
					.where(eq(waitlistSlotOffers.id, wonOffer.id));
				await tx
					.update(waitlistSlotOfferClaims)
					.set({ status: "lost_race", respondedAt: now })
					.where(eq(waitlistSlotOfferClaims.offerId, wonOffer.id));
				return {
					kind: "lost_race" as const,
					clinicName,
					doctorUserId: wonOffer.doctorUserId,
					tz,
				};
			}
			bookedAppointmentId = booked.appointment.id;
		} else {
			const [created] = await tx
				.insert(appointments)
				.values({
					organizationId: orgId,
					patientId: claim.patientId,
					chairId: wonOffer.chairId,
					status: "confirmed",
					startsAt: wonOffer.slotStartsAt,
					endsAt: wonOffer.slotEndsAt,
					reason: "Окно из листа ожидания",
				})
				.returning({ id: appointments.id });
			if (!created) {
				throw new Error("Не удалось создать запись на освободившееся окно.");
			}
			bookedAppointmentId = created.id;
		}

		await tx
			.update(waitlistSlotOffers)
			.set({
				bookedAppointmentId,
				updatedAt: now,
			})
			.where(eq(waitlistSlotOffers.id, wonOffer.id));

		await tx
			.update(waitlistSlotOfferClaims)
			.set({ status: "won", respondedAt: now })
			.where(eq(waitlistSlotOfferClaims.id, claim.id));

		const otherClaims = await tx
			.update(waitlistSlotOfferClaims)
			.set({ status: "lost_race", respondedAt: now })
			.where(
				and(
					eq(waitlistSlotOfferClaims.organizationId, orgId),
					eq(waitlistSlotOfferClaims.offerId, wonOffer.id),
					ne(waitlistSlotOfferClaims.id, claim.id),
					inArray(waitlistSlotOfferClaims.status, ["queued", "sent"]),
				),
			)
			.returning({
				id: waitlistSlotOfferClaims.id,
				patientId: waitlistSlotOfferClaims.patientId,
			});

		if (claim.waitlistEntryId) {
			await tx
				.update(appointmentWaitlists)
				.set({ status: "booked", updatedAt: now })
				.where(
					and(
						eq(appointmentWaitlists.organizationId, orgId),
						eq(appointmentWaitlists.id, claim.waitlistEntryId),
					),
				);
		}

		if (claim.moveFromAppointmentId) {
			await tx
				.update(appointments)
				.set({
					status: "cancelled",
					comment: "Перенос на более раннее окно из листа ожидания",
					updatedAt: now,
				})
				.where(
					and(
						eq(appointments.organizationId, orgId),
						eq(appointments.id, claim.moveFromAppointmentId),
					),
				);
			await invalidateAppointmentReminders(
				orgId,
				claim.moveFromAppointmentId,
				"moved_earlier_via_gap_filler",
				tx,
			);
		}

		const slotLabelRu = new Intl.DateTimeFormat("ru-RU", {
			timeZone: tz,
			day: "numeric",
			month: "long",
			hour: "2-digit",
			minute: "2-digit",
		}).format(wonOffer.slotStartsAt);

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "HOT_SLOT_CLAIMED",
				payload: {
					offerId: wonOffer.id,
					appointmentId: bookedAppointmentId,
					patientId: claim.patientId,
					slotStartsAt: wonOffer.slotStartsAt.toISOString(),
				},
			});
		});

		return {
			kind: "won" as const,
			appointmentId: bookedAppointmentId,
			clinicName,
			slotLabelRu,
			otherClaims,
		};
	});

	if (txResult.kind === "not_found") {
		return {
			outcome: "not_found",
			message: "Окно уже занято или ссылка устарела.",
		};
	}

	if (txResult.kind === "lost_race") {
		const alternativeSlots = await findNextAlternativeSlots(
			orgId,
			txResult.doctorUserId,
			txResult.tz,
			now,
		);
		return {
			outcome: "lost_race",
			clinicName: txResult.clinicName,
			message:
				"Это окно только что успел занять другой пациент. Мы подобрали ближайшие свободные окна:",
			alternativeSlots,
		};
	}

	// Мягкий отбой остальным участникам волны (строго вне PG TX)
	for (const loser of txResult.otherClaims) {
		await enqueueViaRevenueDispatchGate({
			organizationId: orgId,
			patientId: loser.patientId,
			requestedChannel: "auto",
			intent: "appointment_confirmation",
			scope: "service",
			priorityTier: "P1",
			body: `Окно на ${txResult.slotLabelRu} только что занял другой пациент. Как только освободится ближайшее подходящее время, мы сразу напишем Вам.`,
			fallbackSmsBody: `Окно на ${txResult.slotLabelRu} уже заняли. Мы напишем при появлении нового времени.`,
			dedupeKey: `gap_lost_race:${claimId}:${loser.id}`,
			allowUnconfiguredChannelFallback: true,
			now,
		});
	}

	return {
		outcome: "won",
		appointmentId: txResult.appointmentId,
		clinicName: txResult.clinicName,
		slotLabelRu: txResult.slotLabelRu,
	};
}
