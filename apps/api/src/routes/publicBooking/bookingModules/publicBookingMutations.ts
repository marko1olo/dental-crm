import { and, asc, desc, eq, gt, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	isBookingCategoryAllowed,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { onTenantTxCommit, runDetachedInTenantCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	appointments,
	clinics,
	crmLeads,
	crmLeadStageHistory,
	denteTelegramBotConfigs,
	organizations,
	portalOtpCodes,
	users,
} from "../../../db/schema.js";
import { TelegramTokenVault } from "../../../services/telegram/TelegramTokenVault.js";
import {
	resolvePerOrgEnvBotToken,
	resolveSingleOrgTelegramEnvBotToken,
} from "../../telegram/telegramBotConfigResolver.js";
import { FREED_APPOINTMENT_STATUSES } from "../../appointmentErrors.js";
import { resolvePublicBookingPolicyInTx } from "./publicBookingPolicyService.js";
import { syncRecallOnAppointmentCreated } from "../../../services/patients/recallSyncService.js";
import { findActivePatientsByPhoneInTx } from "../../../services/telephony/telephonyPatientLookup.js";
import { TelegramReferralLoyaltyService } from "../../../services/telegram/TelegramReferralLoyaltyService.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import {
	schemaIssuePhrase,
	schemaRefusalMessage,
} from "../../../utils/schemaRefusalWords.js";
import {
	bookingRequestSchema,
	CLINIC_LINK_DEAD_MESSAGE,
	organizationIdSchema,
	publicBookingFieldLabels,
} from "./publicBookingSchemas.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
	isSlotWithinAnyWindow,
	resolveDaySchedule,
	resolveDoctorEffectiveWindows,
	resolveLocalSlotMinutes,
} from "../slotAvailabilityEngine.js";
import {
	calculateAvailableSlots,
	loadDoctorRosterIntervalsForDate,
} from "./publicBookingSlotEngine.js";
import {
	BOOKING_OTP_PROOF_TTL_MS,
	isRateLimited,
	normalizePhoneDigits as normalizeOtpFullPhoneDigits,
	releaseUnverifiedBookingIpSlot,
	reserveUnverifiedBookingIpSlot,
	verifyBookingOtpProofTokenClaims,
	verifyPhoneOtpAsync,
} from "../smsVerificationAndSpamGate.js";
import { normalizePortalPhoneToE164 } from "../../portal/portalAuthStore.js";
import {
	executeBookingTransaction,
	type BookingMutationParams,
	type BookingMutationResult,
	type BookingTx,
} from "../bookingMutationService.js";

export type DatabaseTransaction = BookingTx;

export interface CreateLeadFromIntakeParams {
	organizationId: string;
	patientName: string;
	patientPhone: string;
	patientId?: string | undefined;
	source?: string | undefined;
	receiptStatus: string;
	comment?: string | undefined;
	doctorId?: string | undefined;
}

/**
 * Creates CRM Lead and stage history inside an existing database transaction.
 * Broadcasts LEAD_CREATED event via WebSocket broker.
 */
export async function createCrmLeadFromPublicIntake(
	tx: DatabaseTransaction,
	params: CreateLeadFromIntakeParams,
): Promise<{ lead: typeof crmLeads.$inferSelect | null }> {
	const {
		organizationId,
		patientName,
		patientPhone,
		patientId,
		source,
		receiptStatus,
		comment,
		doctorId,
	} = params;

	const leadSource = source || "widget";
	const now = new Date();

	const [createdLead] = await tx
		.insert(crmLeads)
		.values({
			organizationId,
			name: patientName,
			patientName,
			patientId: patientId ?? null,
			phone: patientPhone,
			source: leadSource,
			status: receiptStatus === "CONFIRMED" ? "consult_booked" : "new",
			notes: `Онлайн-запись (${leadSource}): ${receiptStatus}. ${comment || ""}`.trim(),
			assignedDoctorId: doctorId,
			priority: "normal",
			stageEnteredAt: now,
		})
		.returning();

	if (createdLead) {
		await tx.insert(crmLeadStageHistory).values({
			organizationId,
			leadId: createdLead.id,
			fromStage: null,
			toStage: createdLead.status || "new",
			changedByUserId: null,
			durationSeconds: 0,
			createdAt: now,
		});

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "LEAD_CREATED",
				payload: createdLead,
			});
		});
	}

	return { lead: createdLead ?? null };
}

/**
 * Executes public appointment booking mutation inside an existing database transaction.
 * On success, broadcasts APPOINTMENT_CREATED event via WebSocket broker.
 */
export async function executePublicBookingAppointment(
	tx: DatabaseTransaction,
	params: BookingMutationParams,
): Promise<BookingMutationResult> {
	const result = await executeBookingTransaction(tx, params);

	if (!("blocked" in result) && !result.conflict && !result.replayed && result.appointment) {
		const createdAppointment = result.appointment;
		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(params.organizationId, {
				type: "APPOINTMENT_CREATED",
				payload: {
					appointmentId: createdAppointment.id,
					startsAt: createdAppointment.startsAt,
				},
			});
		});
	}

	return result;
}

export type BookAppointmentBody = {
	organizationId?: string;
	doctorId: string;
	startsAt: string;
	endsAt: string;
	patientName: string;
	patientPhone: string;
	comment?: string;
	verificationCode?: string;
	source?: string;
	utm_source?: string;
	utmSource?: string;
	utm_campaign?: string;
	utm_medium?: string;
	utm_content?: string;
	utm_term?: string;
	idempotencyKey?: string;
	hasAgreedToPrivacy?: boolean;
};

export type BookAppointmentRequest = FastifyRequest<{
	Params: { organizationId: string };
	Body: BookAppointmentBody;
}>;

export interface PublicBookingRouteConfig {
	organizationIdOverride?: string | undefined;
	telegramBotTokenOverride?: string | undefined;
	allowTelegramDevBypass?: boolean | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Full transactional handler for booking appointment endpoint POST /:organizationId/book.
 */
export async function handleBookAppointment(
	request: FastifyRequest,
	reply: FastifyReply,
	routeConfig?: PublicBookingRouteConfig,
) {
	if (isRateLimited(request.ip ?? "unknown")) {
		return reply.status(429).send({ error: "Слишком много запросов." });
	}
	const rawParams = isPlainRecord(request.params) ? request.params : {};
	const organizationId =
		routeConfig?.organizationIdOverride ??
		(typeof rawParams.organizationId === "string" ? rawParams.organizationId : "");
	if (!organizationIdSchema.safeParse(organizationId).success) {
		return reply.status(404).send({
			error: "ClinicLinkInvalid",
			message: CLINIC_LINK_DEAD_MESSAGE,
		});
	}

	const parsed = bookingRequestSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "Некорректные данные записи",
			message: schemaRefusalMessage({
				issues: parsed.error.issues,
				fieldLabels: publicBookingFieldLabels,
				retryAction: "запись на приём",
				fallbackMessage:
					"Форма записи заполнена не полностью. Заполните врача, дату, время, имя и телефон и повторите запись на приём.",
			}),
			details: parsed.error.issues.map((issue) =>
				schemaIssuePhrase(issue, publicBookingFieldLabels),
			),
		});
	}
	const { doctorId, startsAt, endsAt, patientName, patientPhone, comment, verificationCode, bookingOtpProofToken, serviceCategory, website } =
		parsed.data;

	// [POR-05 / Batch516] Подтверждение телефона: либо короткоживущий одноразовый bookingOtpProofToken
	// (выдаётся /verify-otp и атомарно погашается внутри TX бронирования), либо сырой verificationCode.
	let isVerified = false;
	let verifiedProofOtpId: string | null = null;
	if (bookingOtpProofToken) {
		const proofCheck = verifyBookingOtpProofTokenClaims({
			token: bookingOtpProofToken,
			organizationId,
			phone: patientPhone,
		});
		if (!proofCheck.valid) {
			return reply.status(400).send({
				error: "Неверный код подтверждения",
				message: proofCheck.error,
			});
		}
		verifiedProofOtpId = proofCheck.otpId;
		isVerified = true;
	} else if (verificationCode) {
		const check = await verifyPhoneOtpAsync(patientPhone, verificationCode, organizationId);
		if (!check.valid) {
			return reply.status(400).send({
				error: "Неверный код подтверждения",
				message: check.error ?? "Код подтверждения не совпадает или истёк.",
			});
		}
		isVerified = true;
	}

	const startDate = new Date(startsAt);
	const endDate = new Date(endsAt);

	if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
		return reply.status(400).send({ error: "Некорректное время записи" });
	}
	if (endDate.getTime() <= startDate.getTime()) {
		return reply
			.status(400)
			.send({ error: "Время окончания должно быть позже начала" });
	}
	const durationMinutes = (endDate.getTime() - startDate.getTime()) / 60_000;
	if (durationMinutes > 8 * 60) {
		return reply
			.status(400)
			.send({ error: "Слишком большая длительность записи" });
	}
	if (startDate.getTime() <= Date.now()) {
		return reply
			.status(400)
			.send({ error: "Нельзя записаться на прошедшее время" });
	}

	const telegramInitDataHeader = request.headers["x-telegram-init-data"];
	const preflightRawInitData =
		(typeof telegramInitDataHeader === "string"
			? telegramInitDataHeader
			: undefined) || parsed.data.telegramInitData;
	// Resolve single-org env fallback BEFORE opening withTenantWriteCtx
	// because resolveSingleOrganizationId() rejects calls inside open TXs.
	const preflightSingleOrgEnvBotToken =
		preflightRawInitData && !routeConfig?.telegramBotTokenOverride
			? await resolveSingleOrgTelegramEnvBotToken(organizationId)
			: null;

	return withTenantWriteCtx(organizationId, async (tenantTx) => {
		const [doctor] = await tenantTx
			.select({
				id: users.id,
				fullName: users.fullName,
				role: users.role,
				specialties: users.specialties,
				workingHours: users.workingHours,
			})
			.from(users)
			.where(
				and(
					eq(users.id, doctorId),
					eq(users.organizationId, organizationId),
					inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
					eq(users.isActive, true),
				),
			)
			.limit(1);

		const [bookingOrg] = await tenantTx
			.select({
				name: organizations.name,
				clinicSchedule: organizations.clinicSchedule,
				clinicMode: organizations.clinicMode,
				countryCode: organizations.countryCode,
			})
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);

		if (!doctor || !isBookableClinician(doctor.role, bookingOrg?.clinicMode, doctor.specialties)) {
			return reply.status(404).send({ error: "Врач не найден" });
		}

		// Check Clinic & Doctor Working Hours Intersection
		const [clinicRow] = await tenantTx
			.select({
				name: clinics.name,
				address: clinics.address,
				timezone: clinics.timezone,
			})
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.orderBy(asc(clinics.createdAt), asc(clinics.id))
			.limit(1);

		const policy = await resolvePublicBookingPolicyInTx(
			tenantTx,
			organizationId,
			bookingOrg?.clinicSchedule,
		);
		if (!policy.onlineBookingEnabled) {
			return reply.status(403).send({
				error: "OnlineBookingDisabled",
				message: "Онлайн-запись в эту клинику сейчас закрыта. Позвоните администратору.",
			});
		}
		if (policy.honeypotSpamShield && typeof website === "string" && website.trim().length > 0) {
			request.log.warn(
				{ organizationId, ip: request.ip },
				"[publicBooking] Honeypot spam shield triggered; rejecting bot booking submission",
			);
			return reply.status(400).send({
				error: "SpamBlocked",
				message: "Заявка отклонена системой защиты от спама. Позвоните в клинику, если вы человек.",
			});
		}
		if (serviceCategory && !isBookingCategoryAllowed(serviceCategory, policy.allowedServicesMode)) {
			return reply.status(403).send({
				error: "ServiceCategoryNotAllowed",
				message: "Выбранная услуга недоступна для самостоятельной записи. Выберите другую категорию или позвоните в клинику.",
			});
		}

		const resolvedClinicName = clinicRow?.name?.trim() || bookingOrg?.name?.trim() || "";
		if (!resolvedClinicName) {
			return reply.status(409).send({
				error: "ClinicNameRequired",
				message:
					"Онлайн-запись пока недоступна — клиника не указала своё название в настройках. Позвоните администратору, чтобы записаться.",
			});
		}

		const bookingTimeZone = resolveValidIanaTimeZone(
			clinicRow?.timezone,
			DEFAULT_CLINIC_TIMEZONE,
		);
		if (policy.minHoursBeforeAppointment > 0) {
			const minAllowedStartMs = Date.now() + policy.minHoursBeforeAppointment * 3_600_000;
			if (startDate.getTime() < minAllowedStartMs) {
				return reply.status(400).send({
					error: "BookingTooSoon",
					message: `Записаться онлайн можно минимум за ${policy.minHoursBeforeAppointment} ч. до приёма. Выберите более позднее время.`,
				});
			}
		}
		const localSlot = resolveLocalSlotMinutes(startDate, endDate, bookingTimeZone);
		if (policy.hasExplicitHorizonDays) {
			const todayYmd = formatDateKeyInTimeZone(new Date(), bookingTimeZone);
			const todayUtcMs = Date.parse(`${todayYmd}T00:00:00.000Z`);
			const targetUtcMs = Date.parse(`${localSlot.dateIso}T00:00:00.000Z`);
			if (Number.isFinite(todayUtcMs) && Number.isFinite(targetUtcMs)) {
				const diffDays = Math.round((targetUtcMs - todayUtcMs) / 86_400_000);
				if (diffDays > policy.bookingHorizonDays) {
					return reply.status(400).send({
						error: "BookingHorizonExceeded",
						message: `Онлайн-запись открыта не дальше чем на ${policy.bookingHorizonDays} дн. вперёд. Выберите более раннюю дату.`,
					});
				}
			}
		}

		const clinicRequiresSms = policy.requirePhoneOtp;

		if (!isVerified && clinicRequiresSms) {
			return reply.status(400).send({
				error: "Требуется код подтверждения",
				message: "Для записи на приём в клинику необходимо подтвердить номер телефона кодом из SMS.",
			});
		}

		const bookingOrgCountryCode = bookingOrg?.countryCode?.trim() || "RU";
		const normalizedPhoneLockKey =
			normalizePortalPhoneToE164(patientPhone, bookingOrgCountryCode) ??
			normalizeOtpFullPhoneDigits(patientPhone);
		if (normalizedPhoneLockKey.replace(/\D/g, "").length >= 7) {
			await tenantTx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${`${organizationId}:phone-limit:${normalizedPhoneLockKey}`}))`,
			);
			const matchedPatients = await findActivePatientsByPhoneInTx(tenantTx, {
				organizationId,
				phone: patientPhone,
				limit: 50,
				includeLegalRepresentativePhone: false,
			});
			const matchingPatientIds = matchedPatients.map((p) => p.id);
			if (matchingPatientIds.length > 0) {
				const existingActive = await tenantTx
					.select({ id: appointments.id, startsAt: appointments.startsAt })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							inArray(appointments.patientId, matchingPatientIds),
							gt(appointments.startsAt, new Date()),
							notInArray(appointments.status, [...FREED_APPOINTMENT_STATUSES]),
						),
					)
					.limit(policy.maxActiveBookingsPerPhone + 1);
				const hasSameSlotDoubleClick = existingActive.some(
					(a) => new Date(a.startsAt).getTime() === startDate.getTime(),
				);
				if (!hasSameSlotDoubleClick && existingActive.length >= policy.maxActiveBookingsPerPhone) {
					return reply.status(429).send({
						error: "MaxActiveBookingsExceeded",
						message: `На этот номер телефона уже оформлено максимум активных записей (${policy.maxActiveBookingsPerPhone}). Позвоните в клинику для переноса или новой записи.`,
					});
				}
			}
		}

		const bookingDaySchedule = resolveDaySchedule(
			bookingOrg?.clinicSchedule,
			localSlot.weekday,
		);

		if (!bookingDaySchedule.isWorking) {
			return reply.status(409).send({
				error: "В этот день клиника не работает. Выберите другую дату.",
			});
		}

		const rosterIntervalsByDoctor = await loadDoctorRosterIntervalsForDate(
			tenantTx,
			organizationId,
			localSlot.dateIso,
			[doctor.id],
		);
		const workingWindows = resolveDoctorEffectiveWindows({
			clinicDay: bookingDaySchedule,
			doctorWorkingHours: doctor.workingHours,
			weekday: localSlot.weekday,
			rosterOverride: rosterIntervalsByDoctor.get(doctor.id),
			minSlotMinutes: 1,
		});

		if (workingWindows.length === 0) {
			return reply.status(409).send({
				error: "В этот день выбранный врач не принимает. Выберите другую дату или другого специалиста.",
			});
		}

		if (
			!localSlot.valid ||
			!isSlotWithinAnyWindow(localSlot.startMinute, localSlot.endMinute, workingWindows)
		) {
			return reply.status(409).send({
				error: "Выбранное время вне часов приёма врача. Обновите список слотов.",
			});
		}

		// Atomic Collision Check, Appointment Creation & CRM Lead Registration
		try {
			const effectiveSource =
				parsed.data.utm_source ||
				parsed.data.utmSource ||
				parsed.data.source ||
				"widget";

			const headerIdempotencyKey =
				(typeof request.headers["idempotency-key"] === "string"
					? request.headers["idempotency-key"]
					: typeof request.headers["x-idempotency-key"] === "string"
					? request.headers["x-idempotency-key"]
					: undefined);
			const effectiveIdempotencyKey = parsed.data.idempotencyKey || headerIdempotencyKey;

			// Trust check: OTP verified OR cryptographically validated Telegram session
			const telegramInitDataHeader = request.headers["x-telegram-init-data"];
			const rawInitData =
				(typeof telegramInitDataHeader === "string"
					? telegramInitDataHeader
					: undefined) || parsed.data.telegramInitData;

			let isTelegramAuthorized = false;
			if (rawInitData) {
				let botToken: string | null = routeConfig?.telegramBotTokenOverride ?? null;
				if (!botToken) {
					const [tgCfg] = await tenantTx
						.select({
							mode: denteTelegramBotConfigs.mode,
							tokenSecretRef: denteTelegramBotConfigs.tokenSecretRef,
						})
						.from(denteTelegramBotConfigs)
						.where(
							and(
								eq(denteTelegramBotConfigs.organizationId, organizationId),
								eq(denteTelegramBotConfigs.isActive, true),
							),
						)
						.orderBy(desc(denteTelegramBotConfigs.updatedAt))
						.limit(1);
					if (tgCfg?.mode === "disabled") {
						botToken = null;
					} else if (tgCfg?.tokenSecretRef?.trim()) {
						botToken = TelegramTokenVault.resolveOperationalToken(
							tgCfg.tokenSecretRef,
							organizationId,
						);
					} else {
						botToken =
							resolvePerOrgEnvBotToken(organizationId) ??
							preflightSingleOrgEnvBotToken;
					}
				}
				if (botToken) {
					const validation = TelegramReferralLoyaltyService.validateTelegramWebAppData(
						rawInitData,
						botToken,
						{
							allowDevBypass: Boolean(routeConfig?.allowTelegramDevBypass),
						},
					);
					if (validation.isValid && validation.user) {
						isTelegramAuthorized = true;
					}
				}
			}

			const isConfirmed = isVerified || isTelegramAuthorized;
			const bookingStatus = isConfirmed ? "confirmed" : "preliminary";
			const clientIp = request.ip ?? "unknown";
			const reservedUnverifiedSlot = !isConfirmed && !clinicRequiresSms;
			if (reservedUnverifiedSlot) {
				const ipLimit = reserveUnverifiedBookingIpSlot(clientIp);
				if (!ipLimit.allowed) {
					return reply.status(429).send({
						error: "BookingIpLimitExceeded",
						message: ipLimit.message ?? "Превышен лимит предварительных записей с вашего IP-адреса.",
					});
				}
			}

			let result: BookingMutationResult | { conflict: false; blocked: true; status: number; error: string; message: string };
			try {
				result = await tenantTx.transaction(async (tx) => {
					const now = new Date();
					const fullCleanPhone = normalizeOtpFullPhoneDigits(patientPhone);
					if (verifiedProofOtpId) {
						const [otpRow] = await tx
							.select({
								id: portalOtpCodes.id,
								phone: portalOtpCodes.phone,
								verifiedAt: portalOtpCodes.verifiedAt,
								consumedAt: portalOtpCodes.consumedAt,
								expiresAt: portalOtpCodes.expiresAt,
							})
							.from(portalOtpCodes)
							.where(
								and(
									eq(portalOtpCodes.id, verifiedProofOtpId),
									eq(portalOtpCodes.organizationId, organizationId),
								),
							)
							.limit(1)
							.for("update");

						if (!otpRow || !otpRow.verifiedAt || otpRow.phone !== fullCleanPhone) {
							return {
								conflict: false as const,
								blocked: true as const,
								status: 400,
								error: "Неверный код подтверждения",
								message: "Подтверждение номера не найдено или не совпадает с телефоном. Запросите новый код.",
							};
						}
						if (otpRow.consumedAt) {
							return {
								conflict: false as const,
								blocked: true as const,
								status: 400,
								error: "Неверный код подтверждения",
								message: "Код подтверждения уже использован. Запросите новый код.",
							};
						}
						if (
							otpRow.expiresAt <= now ||
							now.getTime() - otpRow.verifiedAt.getTime() > BOOKING_OTP_PROOF_TTL_MS
						) {
							return {
								conflict: false as const,
								blocked: true as const,
								status: 400,
								error: "Неверный код подтверждения",
								message: "Срок действия подтверждения номера истёк. Запросите новый код.",
							};
						}
					}

					const appointmentComment = isConfirmed
						? comment
						: [comment, "[Предварительная / Требует звонка]"].filter(Boolean).join(" ");

					const bookingResult = await executePublicBookingAppointment(tx, {
						organizationId,
						doctorId,
						startDate,
						endDate,
						patientName,
						patientPhone,
						comment: appointmentComment,
						source: effectiveSource,
						utmSource: parsed.data.utm_source || parsed.data.utmSource,
						utmCampaign: parsed.data.utm_campaign,
						utmMedium: parsed.data.utm_medium,
						idempotencyKey: effectiveIdempotencyKey,
						status: isConfirmed ? "confirmed" : "planned",
						hasAgreedToPrivacy: parsed.data.hasAgreedToPrivacy,
						timeZone: bookingTimeZone,
					});

					if (bookingResult.conflict || ("blocked" in bookingResult && bookingResult.blocked)) {
						return bookingResult;
					}

					if (verifiedProofOtpId && !bookingResult.replayed) {
						const consumed = await tx
							.update(portalOtpCodes)
							.set({ consumedAt: now })
							.where(
								and(
									eq(portalOtpCodes.id, verifiedProofOtpId),
									eq(portalOtpCodes.organizationId, organizationId),
									eq(portalOtpCodes.phone, fullCleanPhone),
									isNull(portalOtpCodes.consumedAt),
									gt(portalOtpCodes.expiresAt, now),
								),
							)
							.returning({ id: portalOtpCodes.id });
						if (consumed.length === 0) {
							throw new Error("BOOKING_OTP_PROOF_ALREADY_USED");
						}
					}

					if (!bookingResult.replayed) {
						// Honest First-Principles: create/sync CRM Lead with marketing source & UTM attribution
						await createCrmLeadFromPublicIntake(tx, {
							organizationId,
							patientName,
							patientPhone,
							patientId: ("appointment" in bookingResult && bookingResult.appointment?.patientId) || ("patientId" in bookingResult ? bookingResult.patientId : undefined),
							source: effectiveSource,
							receiptStatus: isConfirmed || Boolean("appointment" in bookingResult && bookingResult.appointment) ? "CONFIRMED" : "PRELIMINARY",
							comment: comment
								? `Приём врача: ${comment}${isConfirmed ? "" : " [Предварительная / Требует звонка]"}`
								: isConfirmed
								? (isVerified ? "Онлайн-запись подтверждена кодом" : "Онлайн-запись авторизована через Telegram")
								: "Предварительная бронь без СМС (требуется звонок администратора)",
							doctorId,
						});
					}

					return bookingResult;
				});
			} catch (txErr) {
				if (reservedUnverifiedSlot) {
					releaseUnverifiedBookingIpSlot(clientIp);
				}
				if (txErr instanceof Error && txErr.message === "BOOKING_OTP_PROOF_ALREADY_USED") {
					return reply.status(400).send({
						error: "Неверный код подтверждения",
						message: "Код подтверждения уже использован. Запросите новый код.",
					});
				}
				throw txErr;
			}

			if (
				reservedUnverifiedSlot &&
				(result.conflict ||
					("blocked" in result && result.blocked) ||
					("replayed" in result && result.replayed))
			) {
				releaseUnverifiedBookingIpSlot(clientIp);
			}

			if ("blocked" in result && result.blocked) {
				return reply.status(result.status).send({
					error: result.error,
					message: result.message,
				});
			}

			if (result.conflict) {
				const slotCalc = await calculateAvailableSlots(tenantTx, {
					organizationId,
					date: localSlot.dateIso,
					requestedDoctorId: doctorId,
					serviceCategory,
					enforcePolicyLimits: true,
				});
				const nearestAlternativeSlots = slotCalc.success
					? slotCalc.slots
							.sort((a, b) => {
								const distA = Math.abs(new Date(a.startsAt).getTime() - startDate.getTime());
								const distB = Math.abs(new Date(b.startsAt).getTime() - startDate.getTime());
								return distA - distB;
							})
							.slice(0, 4)
					: [];
				return reply.status(409).send({
					error: "SlotConflict",
					message: "Это время только что заняли — выберите ближайший свободный слот.",
					nearestAlternativeSlots,
				});
			}

			const createdAppointment =
				"appointment" in result ? result.appointment : undefined;
			if (createdAppointment?.id && createdAppointment.patientId) {
				onTenantTxCommit(() => {
					void runDetachedInTenantCtx(organizationId, async () =>
						syncRecallOnAppointmentCreated(organizationId, {
							id: createdAppointment.id,
							patientId: createdAppointment.patientId,
							doctorUserId: createdAppointment.doctorUserId,
							reason: createdAppointment.reason,
						}),
					).catch((recallErr: unknown) => {
						request.log.warn(
							{ err: recallErr, appointmentId: createdAppointment.id, organizationId },
							"[publicBooking] Failed to sync recall after public booking appointment creation",
						);
					});
				});
			}
			const referenceNumber = createdAppointment?.id
				? `BK-${formatShortEntityCode(createdAppointment.id, 8)}`
				: `BK-${Date.now().toString(36).toUpperCase()}`;

			return {
				success: true,
				status: bookingStatus,
				bookingStatus,
				requiresConfirmation: !isConfirmed,
				isPreliminary: !isConfirmed,
				unconfirmed: !isConfirmed,
				referenceNumber,
				booking: {
					referenceNumber,
					startsAt: createdAppointment?.startsAt ?? startDate.toISOString(),
					endsAt: createdAppointment?.endsAt ?? endDate.toISOString(),
					doctorName: doctor.fullName,
					clinicName: resolvedClinicName,
					clinicAddress: clinicRow?.address ?? null,
					status: bookingStatus,
					requiresConfirmation: !isConfirmed,
					isPreliminary: !isConfirmed,
				},
			};
		} catch (error) {
			const errorCode =
				typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
					? error.code
					: undefined;
			const errorMessage = error instanceof Error ? error.message : String(error);
			if (
				errorCode === "23P01" ||
				errorMessage.includes("23P01") ||
				errorMessage.includes("exclusion constraint") ||
				errorMessage.includes("overlap_excl")
			) {
				return reply.status(409).send({
					error: "SlotConflict",
					message: "Это время только что заняли — выберите ближайший свободный слот.",
					nearestAlternativeSlots: [],
				});
			}
			request.log.error(
				{ err: error },
				"[publicBooking] Не удалось создать запись",
			);
			return reply
				.status(500)
				.send({ error: "Не удалось создать запись. Повторите попытку." });
		}
	});
}

export {
	executeBookingTransaction,
	type BookingMutationParams,
	type BookingMutationResult,
};
