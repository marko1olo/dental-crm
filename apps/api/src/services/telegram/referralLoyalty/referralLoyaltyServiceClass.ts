/**
 * referralLoyaltyServiceClass.ts
 *
 * Layer 3: TelegramReferralLoyaltyService coordinator class providing
 * unified access to WebApp validation, referrals, family cards, NPS, and online booking.
 */

import {
	escapeHtml,
	isValidDateParts,
	isValidUuid,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { onTenantTxCommit, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	communicationTasks,
	denteTelegramBotConfigs,
	organizations,
	patients,
	users,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { wsBroker } from "../../websocketBroker.js";
import { executeBookingTransaction } from "../../../routes/publicBooking/bookingMutationService.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	clockToMinutes,
	isBookableClinician,
	localWallTimeToUtc,
} from "../../../routes/publicBooking/slotAvailabilityEngine.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import {
	DEFAULT_REFERRAL_CONFIG,
	type ChurnCandidateItem,
	type FamilyProfileResult,
	type NpsFeedbackInput,
	type NpsFeedbackResult,
	type ReferralRewardConfig,
	type ReferralStartResult,
	type TelegramWebAppValidationResult,
	type ToothComplaintInput,
	type WebAppBookingInput,
} from "./types.js";
import {
	generateReferralLink,
	validateTelegramWebAppData,
} from "./webAppValidator.js";

const logger = createApiLogger("TelegramReferralLoyaltyService");
import {
	confirmFamilyAppointment,
	findChurnCandidates,
	getFamilyProfile,
} from "./familyAndChurnManager.js";
import {
	awardBonusPoints,
	processReferralStart,
} from "./referralRewardsEngine.js";

export class TelegramReferralLoyaltyService {
	/**
	 * Криптографическая валидация Telegram.WebApp.initData (HMAC-SHA-256).
	 */
	static validateTelegramWebAppData(
		initDataString: string,
		botToken: string,
		options: { maxAgeSeconds?: number; allowDevBypass?: boolean } = {},
	): TelegramWebAppValidationResult {
		return validateTelegramWebAppData(initDataString, botToken, options);
	}

	/**
	 * Генерация персональной реферальной ссылки для пациента:
	 * https://t.me/ClinicBot?start=ref_PATIENT_ID
	 */
	static generateReferralLink(
		botUsername: string,
		patientId: string,
		referralCode?: string,
	): {
		deepLink: string;
		referralCode: string;
		shareText: string;
	} {
		return generateReferralLink(botUsername, patientId, referralCode);
	}

	/**
	 * Обработка входа нового пациента / друга по реферальной ссылке `/start ref_...`.
	 */
	static async processReferralStart(
		organizationId: string,
		refereeTelegramChatId: string | number,
		startPayload: string,
		refereeProfile?: {
			fullName?: string | undefined;
			phone?: string | undefined;
			username?: string | undefined;
		} | undefined,
		config: ReferralRewardConfig = DEFAULT_REFERRAL_CONFIG,
	): Promise<ReferralStartResult> {
		return processReferralStart(
			organizationId,
			refereeTelegramChatId,
			startPayload,
			refereeProfile,
			config,
		);
	}

	/**
	 * Начисление бонусных баллов пациенту с фиксацией транзакции в журнале.
	 */
	static async awardBonusPoints(
		organizationId: string,
		patientId: string,
		amountPoints: number,
		description: string,
		transactionType = "accrual",
	): Promise<number> {
		return awardBonusPoints(
			organizationId,
			patientId,
			amountPoints,
			description,
			transactionType,
		);
	}

	/**
	 * Получение семейного профиля и переключение между членами семьи.
	 */
	static async getFamilyProfile(
		organizationId: string,
		patientId: string,
	): Promise<FamilyProfileResult> {
		return getFamilyProfile(organizationId, patientId);
	}

	/**
	 * Подтверждение или перенос записи ребенка/члена семьи в 1 клик родителем.
	 */
	static async confirmFamilyAppointment(
		organizationId: string,
		parentPatientId: string,
		appointmentId: string,
	): Promise<{ success: boolean; appointmentId: string; message: string; newStatus?: string }> {
		return confirmFamilyAppointment(organizationId, parentPatientId, appointmentId);
	}

	/**
	 * СМАРТ-РЕАНИМАЦИЯ ОТТОКА (RETENTION RADAR):
	 * Поиск пациентов, которые не были на приеме 6+ месяцев (стандарт гигиены СтАР).
	 */
	static async findChurnCandidates(
		organizationId: string,
		options: { minMonths?: number; limit?: number } = {},
	): Promise<ChurnCandidateItem[]> {
		return findChurnCandidates(organizationId, options);
	}

	/**
	 * Опрос NPS / индекс лояльности после завершенного визита.
	 * При оценке 5/5: направляет на Яндекс.Карты / 2GIS для внешнего отзыва.
	 * При оценке 1-4: регистрирует тревогу в CRM и задачу начмеду/управляющему.
	 */
	static async handleNpsFeedback(
		organizationId: string,
		input: NpsFeedbackInput,
		clinicSettings?: { yandexMapsUrl?: string | undefined; twoGisUrl?: string | undefined; clinicName?: string | undefined },
	): Promise<NpsFeedbackResult> {
		return await withTenantWriteCtx(organizationId, async (tx) => {
			const rawScore = Number(input.score);
			// Нормализуем к 1-5 (если прислали 1-10: 9-10 -> 5, 7-8 -> 4, 5-6 -> 3, и т.д.)
			const normalizedScore = rawScore > 5 ? Math.min(5, Math.max(1, Math.round(rawScore / 2))) : Math.min(5, Math.max(1, Math.round(rawScore)));

			const [appt] = await tx
				.select({
					id: appointments.id,
					organizationId: appointments.organizationId,
					patientId: appointments.patientId,
					doctorId: appointments.doctorUserId,
					patientName: patients.fullName,
					doctorName: users.fullName,
				})
				.from(appointments)
				.leftJoin(patients, eq(appointments.patientId, patients.id))
				.leftJoin(users, eq(appointments.doctorUserId, users.id))
				.where(and(eq(appointments.organizationId, organizationId), eq(appointments.id, input.appointmentId)))
				.limit(1);

			let clinicName = clinicSettings?.clinicName;
			let yandexUrl = clinicSettings?.yandexMapsUrl;
			let twoGisUrl = clinicSettings?.twoGisUrl;

			if (!yandexUrl || !twoGisUrl || !clinicName) {
				try {
					const [botConfig] = await tx
						.select({
							clinicMapsUrl: denteTelegramBotConfigs.clinicMapsUrl,
							clinicReviewUrl: denteTelegramBotConfigs.clinicReviewUrl,
							botUsername: denteTelegramBotConfigs.botUsername,
							ownBotUsername: denteTelegramBotConfigs.ownBotUsername,
						})
						.from(denteTelegramBotConfigs)
						.where(eq(denteTelegramBotConfigs.organizationId, organizationId))
						.limit(1);

					if (botConfig) {
						if (!yandexUrl && botConfig.clinicMapsUrl) {
							yandexUrl = botConfig.clinicMapsUrl;
						}
						if (!twoGisUrl && botConfig.clinicReviewUrl) {
							twoGisUrl = botConfig.clinicReviewUrl;
						}
						if (!clinicName) {
							clinicName = botConfig.ownBotUsername || botConfig.botUsername || undefined;
						}
					}
				} catch (cfgErr) {
					logger.warn(
						{ err: safeLogError(cfgErr), organizationId },
						"Failed to load botConfig clinic review URLs for NPS feedback",
					);
				}
			}

			if (!clinicName) {
				const [orgRow] = await tx
					.select({ name: organizations.name })
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				if (orgRow?.name?.trim()) {
					clinicName = orgRow.name.trim();
				}
			}

			const resolvedClinicLabel = clinicName?.trim() || "нашу клинику";
			const resolvedYandexUrl = yandexUrl?.trim() || null;
			const resolvedTwoGisUrl = twoGisUrl?.trim() || null;

			let createdTaskId: string | null = null;

			if (normalizedScore === 5) {
				// 5/5 — Высшая лояльность: направляем на настроенные картографические сервисы
				const safeClinicLabel = escapeHtml(resolvedClinicLabel);
				const safeDoctorName = appt?.doctorName ? escapeHtml(appt.doctorName) : "";
				const reviewPlatforms: string[] = [];
				if (resolvedYandexUrl) reviewPlatforms.push("Яндекс.Картах");
				if (resolvedTwoGisUrl) reviewPlatforms.push("2ГИС");
				const reviewPromptLine =
					reviewPlatforms.length > 0
						? `Если у вас есть полминуты, поделитесь честным отзывом на ${reviewPlatforms.join(" или ")} — это помогает другим пациентам выбрать врача:`
						: `Будем рады видеть вас снова!`;
				const replyMessage = [
					`⭐️⭐️⭐️⭐️⭐️ <b>Спасибо за высшую оценку!</b>`,
					``,
					`Рады, что визит в ${safeClinicLabel}${safeDoctorName ? ` к доктору ${safeDoctorName}` : ""} прошёл спокойно и комфортно.`,
					``,
					reviewPromptLine,
				].join("\n");

				return {
					appointmentId: input.appointmentId,
					normalizedScore: 5,
					routeDestination: "external_review",
					replyMessage,
					yandexMapsUrl: resolvedYandexUrl,
					twoGisUrl: resolvedTwoGisUrl,
					taskCreatedId: null,
				};
			}

			// 1–4 — Сигнал для сервисной службы / главного врача (Service Recovery)
			if (appt?.patientId) {
				const [createdTask] = await tx
					.insert(communicationTasks)
					.values({
						organizationId,
						patientId: appt.patientId,
						appointmentId: appt.id,
						assignedRole: "head_doctor",
						channel: "telegram",
						intent: "general",
						status: "queued",
						priority: "high",
						dueAt: new Date(),
						title: `Служба заботы: Низкая оценка визита (${normalizedScore}/5)`,
						body: `${appt.patientName?.trim() ? `Пациент ${appt.patientName.trim()} поставил оценку` : "Получена оценка"} ${normalizedScore}/5 после визита к доктору ${appt.doctorName || "Врач"}. ` +
							(input.comment ? `Комментарий пациента: "${input.comment}".` : "Комментарий не оставлен.") +
							` Срочно связаться для разбора клинической или сервисной ситуации!`,
						workflowCode: "nps_service_recovery",
					})
					.returning();

				createdTaskId = createdTask?.id || null;

				// WebSocket оповещение строго после COMMIT транзакции
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "nps_recovery_alert",
						organizationId,
						payload: {
							appointmentId: appt.id,
							patientId: appt.patientId,
							patientName: appt.patientName,
							score: normalizedScore,
							comment: input.comment,
							taskId: createdTaskId,
						},
					});
				});
			}

			const replyMessage = [
				`🙏 <b>Спасибо за вашу честную обратную связь!</b>`,
				``,
				`Жаль, что визит прошёл не так, как вы ожидали. Нам важно разобраться и поправить ситуацию.`,
				``,
				`Мы передали ваш отзыв главному врачу и службе заботы. Управляющий свяжется с вами в течение 15 минут.`,
			].join("\n");

			return {
				appointmentId: input.appointmentId,
				normalizedScore,
				routeDestination: "service_recovery_alert",
				replyMessage,
				yandexMapsUrl: null,
				twoGisUrl: null,
				taskCreatedId: createdTaskId,
			};
		});
	}

	/**
	 * Приём жалобы на конкретный зуб из интерактивной 3D/2D формулы WebApp:
	 * («Беспокоит зуб 16», острая боль / скол / ноет) -> передача в CRM.
	 */
	static async submitToothComplaint(
		organizationId: string,
		patientId: string,
		complaint: ToothComplaintInput,
	): Promise<{ success: boolean; leadId?: string | undefined; taskId?: string | undefined; message: string; urgency?: string; autoReplyText?: string }> {
		return await withTenantWriteCtx(organizationId, async (tx) => {
			const [patient] = await tx
				.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
				.from(patients)
				.where(and(eq(patients.organizationId, organizationId), eq(patients.id, patientId)))
				.limit(1);

			if (!patient) {
				return { success: false, message: "Пациент не найден." };
			}

			const isEmergency = complaint.urgency === "cito" || (complaint.painIntensity && complaint.painIntensity >= 4);

			// Создаем задачу для регистратуры
			const [task] = await tx
				.insert(communicationTasks)
				.values({
					organizationId,
					patientId,
					assignedRole: "administrator",
					channel: "telegram",
					intent: "general",
					status: "queued",
					priority: isEmergency ? "urgent" : "high",
					dueAt: new Date(),
					title: `🦷 Жалоба из Telegram WebApp: Зуб ${complaint.toothNumber}`,
					body: `Пациент ${patient.fullName} (${patient.phone || "тел. не указан"}) отметил жалобу в Pocket Clinic:\n` +
						`• Зуб: ${complaint.toothNumber}\n` +
						`• Симптом: ${complaint.symptom}\n` +
						`• Интенсивность боли: ${complaint.painIntensity || 3}/5\n` +
						(complaint.notes ? `• Заметка пациента: "${complaint.notes}"` : ""),
					workflowCode: "telegram_webapp_tooth_complaint",
				})
				.returning();

			// Оповещаем CRM строго после COMMIT транзакции
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "telegram_tooth_complaint_received",
					organizationId,
					payload: {
						patientId,
						patientName: patient.fullName,
						toothNumber: complaint.toothNumber,
						symptom: complaint.symptom,
						isEmergency,
						taskId: task?.id,
					},
				});
			});

			const autoReplyText = isEmergency
				? `СРОЧНО: приняли жалобу по зубу #${complaint.toothNumber} («${complaint.symptom}»). Сразу передали дежурному врачу.`
				: `Получили жалобу по зубу #${complaint.toothNumber} («${complaint.symptom}») — передали врачу и добавили в карту.`;

			return {
				success: true,
				leadId: task?.id,
				taskId: task?.id,
				urgency: isEmergency ? "cito" : "routine",
				autoReplyText,
				message: `Жалоба по зубу ${complaint.toothNumber} передана врачу и регистратуре клиники.`,
			};
		});
	}

	/**
	 * Запись на прием в 1 тап из Telegram WebApp календаря.
	 */
	static async bookAppointmentFromWebApp(
		organizationId: string,
		patientId: string,
		booking: WebAppBookingInput,
	): Promise<{
		success: boolean;
		appointmentId: string;
		message: string;
		confirmationMessage?: string;
		errorCode?: string;
	}> {
		return await withTenantWriteCtx(organizationId, async (tx) => {
			const targetPatientId = booking.familyMemberPatientId || patientId;

			const [targetPatient] = await tx
				.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
				.from(patients)
				.where(and(eq(patients.organizationId, organizationId), eq(patients.id, targetPatientId)))
				.limit(1);

			if (!targetPatient) {
				return { success: false, appointmentId: "", message: "Пациент для записи не найден." };
			}

			// Вычисляем время начала и окончания строго в часовом поясе клиники (clinicTimezone),
			// а не в TZ хоста ОС (на UTC-сервере это сдвигало приём на 3–10 часов).
			const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(booking.date.trim());
			if (
				!dateMatch ||
				!isValidDateParts(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]))
			) {
				return {
					success: false,
					appointmentId: "",
					message: "Некорректная дата записи.",
					errorCode: "APPOINTMENT_DATE_INVALID",
				};
			}
			const minuteOfDay = clockToMinutes(booking.time);
			if (minuteOfDay === null || minuteOfDay >= 1440) {
				return {
					success: false,
					appointmentId: "",
					message: "Некорректное время записи.",
					errorCode: "APPOINTMENT_TIME_INVALID",
				};
			}
			const resolvedTimeZone = resolveValidIanaTimeZone(
				(await clinicTimeZone(organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE,
				DEFAULT_CLINIC_TIME_ZONE,
			);
			const startDateTime = localWallTimeToUtc(
				booking.date.trim(),
				minuteOfDay,
				resolvedTimeZone,
			);
			const endDateTime = new Date(startDateTime.getTime() + 45 * 60_000); // 45 минут дефолт

			// Разрешаем лечащего врача (валидация UUID + BOOKABLE_CLINICAL_ROLES + isBookableClinician)
			let resolvedDoctorUserId: string | null = null;
			const isUuid = booking.doctorId.trim() === booking.doctorId && isValidUuid(booking.doctorId);
			if (isUuid) {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				const [foundDoc] = await tx
					.select({
						id: users.id,
						role: users.role,
						specialties: users.specialties,
						isMedicalWorker: users.isMedicalWorker,
					})
					.from(users)
					.where(
						and(
							eq(users.organizationId, organizationId),
							eq(users.id, booking.doctorId),
							inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
							eq(users.isActive, true),
						),
					)
					.limit(1);
				if (
					foundDoc &&
					foundDoc.isMedicalWorker !== false &&
					isBookableClinician(foundDoc.role, orgRow?.clinicMode, foundDoc.specialties)
				) {
					resolvedDoctorUserId = foundDoc.id;
				}
			}

			if (!resolvedDoctorUserId) {
				return {
					success: false,
					appointmentId: "",
					message: "Врач для записи не указан или не найден в клинике.",
					errorCode: "APPOINTMENT_DOCTOR_REQUIRED",
				};
			}

			const bookingResult = await executeBookingTransaction(tx, {
				organizationId,
				doctorId: resolvedDoctorUserId,
				startDate: startDateTime,
				endDate: endDateTime,
				patientId: targetPatientId,
				patientName: targetPatient.fullName,
				patientPhone: targetPatient.phone || "",
				comment: booking.complaintNotes
					? `Запись через Telegram WebApp: ${booking.complaintNotes}`
					: `Запись через Telegram WebApp на ${booking.serviceName || "Консультация стоматолога"}`,
				source: "telegram_webapp",
			});

			if (bookingResult.conflict) {
				return {
					success: false,
					appointmentId: "",
					message: "Это время уже заняли. Выберите другой свободный слот.",
				};
			}

			if (bookingResult.blocked) {
				return {
					success: false,
					appointmentId: "",
					message: bookingResult.message,
				};
			}

			const createdAppt = bookingResult.appointment;

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "appointment_created_via_telegram_webapp",
					organizationId,
					payload: {
						appointmentId: createdAppt.id,
						patientId: targetPatientId,
						patientName: targetPatient.fullName,
						doctorId: resolvedDoctorUserId || booking.doctorId,
						startTime: startDateTime.toISOString(),
					},
				});
			});

			const [orgRow] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const clinicLabel = orgRow?.name?.trim() || "клинику";
			const dateParts = booking.date.split("-");
			const formattedDate = dateParts.length === 3 ? `${dateParts[2]}.${dateParts[1]}.${dateParts[0]}` : booking.date;
			const confirmationMessage = `✅ Записали вас в ${clinicLabel}.\n\n📅 Дата: ${formattedDate}\n⏰ Время: ${booking.time}`;

			return {
				success: true,
				appointmentId: createdAppt.id,
				confirmationMessage,
				message: `Записали на ${booking.date} в ${booking.time}. Ждём вас в клинике.`,
			};
		});
	}
}
