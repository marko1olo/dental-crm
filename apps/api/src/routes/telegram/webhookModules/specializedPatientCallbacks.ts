/**
 * specializedPatientCallbacks.ts — Layer 4: Специализированные коллбеки пациентов
 * (NPS отзывы, опрос послеоперационного восстановления, клинический интерактивный триаж, дожим планов лечения).
 */

import { eq } from "drizzle-orm";
import {
	denteTelegramWebhookResponseSchema,
} from "@dental/shared";
import { withTenantReadCtx } from "../../../db/rls.js";
import { organizations } from "../../../db/schema.js";
import { safeLogError } from "../../../observability/logger.js";
import { recordDenteTelegramWebhookEvent } from "../../../services/telegram/telegramWebhookEventsService.js";
import {
	answerTelegramCallbackQuery,
	editTelegramMessageText,
	sendTelegramTextMessage,
} from "../../../telegramTransport.js";
import { TelegramBotPresetsEngine } from "../../../services/telegram/TelegramBotPresets.js";
import { TelegramPostOpCarePipeline } from "../../../services/telegram/TelegramPostOpCarePipeline.js";
import { TelegramInteractiveTriageService } from "../../../services/telegram/TelegramInteractiveTriageService.js";
import { TelegramTreatmentPlanCloserService } from "../../../services/telegram/TelegramTreatmentPlanCloserService.js";
import { TelegramReferralLoyaltyService } from "../../../services/telegram/TelegramReferralLoyaltyService.js";
import {
	readableTelegramPayload,
	readableTelegramText,
} from "../telegramUtils.js";
import type {
	SpecializedCallbackHandlerResult,
	WebhookSpecializedCallbackParams,
} from "./telegramWebhookTypes.js";
import {
	extractMessageIdFromUpdate,
	parseAppointmentActionCallbackPayload,
	parseNpsCallbackPayload,
	parsePostOpCallbackPayload,
} from "./telegramCallbackParser.js";
import {
	recordPostOpCriticalAlertInDb,
	resolveLatestAppointmentForPatient,
	updateAppointmentStatusFromTelegram,
} from "./telegramCallbackMutations.js";
import { wsBroker } from "../../../services/websocketBroker.js";

async function resolveOrganizationDisplayName(
	organizationId: string,
	request: WebhookSpecializedCallbackParams["request"],
): Promise<string | null> {
	try {
		const [orgRow] = await withTenantReadCtx(organizationId, async (tx) =>
			tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1),
		);
		const trimmed = orgRow?.name?.trim();
		return trimmed ? trimmed : null;
	} catch (err) {
		request.log.warn(
			{ err: safeLogError(err), organizationId },
			"Failed to resolve organization name for Telegram callback reply",
		);
		return null;
	}
}

function toWebhookEventCommand(callbackData: string): string {
	return `/callback:${callbackData}`.slice(0, 64);
}

/** Обработка отзыва NPS */
export async function handleNpsCallback(
	params: WebhookSpecializedCallbackParams,
): Promise<SpecializedCallbackHandlerResult> {
	const {
		request,
		runtime,
		callbackData,
		callbackQueryId,
		chatHash,
		chatId,
		update,
		updateKind,
	} = params;

	if (!callbackData) return null;
	const parsed = parseNpsCallbackPayload(callbackData);
	let appointmentId = parsed.appointmentId;
	const score = parsed.score;

	if (!appointmentId || appointmentId === "latest") {
		try {
			const resolvedId = await resolveLatestAppointmentForPatient(
				runtime.organizationId,
				chatHash,
			);
			if (resolvedId) {
				appointmentId = resolvedId;
			}
		} catch (err) {
			request.log.warn(
				{ err, orgId: runtime.organizationId, chatHash },
				"Failed to resolve latest appointment for NPS feedback",
			);
		}
	}

	const orgName = await resolveOrganizationDisplayName(runtime.organizationId, request);
	const npsResult = await TelegramReferralLoyaltyService.handleNpsFeedback(
		runtime.organizationId,
		{
			appointmentId: appointmentId || "anonymous",
			score,
			telegramChatId: chatId ?? undefined,
		},
		{
			clinicName: orgName || "нашу клинику",
			...(runtime.settings.clinicMapsUrl ? { yandexMapsUrl: runtime.settings.clinicMapsUrl } : {}),
			...(runtime.settings.clinicReviewUrl ? { twoGisUrl: runtime.settings.clinicReviewUrl } : {}),
		},
	);

	if (callbackQueryId && runtime.botToken) {
		void answerTelegramCallbackQuery({
			botToken: runtime.botToken,
			callbackQueryId,
			text: score === 5 ? "⭐ Спасибо за высшую оценку!" : "Спасибо за отзыв!",
		}).catch((err) => {
			request.log.warn(
				{ err: safeLogError(err), organizationId: runtime.organizationId },
				"Failed to answer NPS callback query",
			);
		});
	}

	const messageId = extractMessageIdFromUpdate(update);

	const inlineKeyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [];
	if (npsResult.routeDestination === "external_review") {
		const row: Array<{ text: string; url: string }> = [];
		if (npsResult.yandexMapsUrl) {
			row.push({ text: "⭐️ Яндекс Карты", url: npsResult.yandexMapsUrl });
		}
		if (npsResult.twoGisUrl) {
			row.push({ text: "🗺 2ГИС", url: npsResult.twoGisUrl });
		}
		if (row.length > 0) {
			inlineKeyboard.push(row);
		}
	}
	inlineKeyboard.push([
		{ text: "🏠 Главное меню", callback_data: "dente:start" },
	]);

	const replyMarkup = { inline_keyboard: inlineKeyboard };
	const activeBotToken = runtime.botToken;
	const activeChatId = chatId;

	if (messageId && activeChatId && activeBotToken) {
		await editTelegramMessageText({
			botToken: activeBotToken,
			chatId: activeChatId,
			messageId,
			text: npsResult.replyMessage,
			replyMarkup,
		}).catch(async (editErr) => {
			request.log.warn(
				{ err: safeLogError(editErr), organizationId: runtime.organizationId },
				"Failed to edit NPS message, falling back to send",
			);
			await sendTelegramTextMessage({
				botToken: activeBotToken,
				chatId: activeChatId,
				text: npsResult.replyMessage,
				replyMarkup,
			}).catch((sendErr) => {
				request.log.warn(
					{ err: safeLogError(sendErr), organizationId: runtime.organizationId },
					"Failed to send fallback NPS reply",
				);
			});
		});
	} else if (activeChatId && activeBotToken) {
		await sendTelegramTextMessage({
			botToken: activeBotToken,
			chatId: activeChatId,
			text: npsResult.replyMessage,
			replyMarkup,
		}).catch((err) => {
			request.log.warn(
				{ err: safeLogError(err), organizationId: runtime.organizationId },
				"Failed to send NPS reply",
			);
		});
	}

	const event = await recordDenteTelegramWebhookEvent({
		updateId: update.update_id,
		organizationId: runtime.organizationId,
		botConfigId: runtime.botConfigId,
		chatFingerprint: chatHash,
		updateKind,
		command: toWebhookEventCommand(callbackData),
		status: "processed",
		action:
			npsResult.routeDestination === "external_review"
				? "telegram_nps_external_review_routed"
				: "telegram_nps_service_recovery_escalated",
		warnings: [],
	});

	return denteTelegramWebhookResponseSchema.parse(
		readableTelegramPayload({
			ok: true,
			duplicate: false,
			action: event.action,
			suggestedReply: readableTelegramText(npsResult.replyMessage),
			suggestedReplyMarkup: readableTelegramPayload(replyMarkup),
			suggestedPhotoUrl: null,
			warnings: [],
			event,
		}),
	);
}

/** Автоматизированный опрос послеоперационного восстановления и CITO-алерты */
export async function handlePostOpCallback(
	params: WebhookSpecializedCallbackParams,
): Promise<SpecializedCallbackHandlerResult> {
	const {
		request,
		runtime,
		callbackData,
		callbackQueryId,
		chatHash,
		chatId,
		update,
		updateKind,
	} = params;

	if (!callbackData) return null;
	const messageId = extractMessageIdFromUpdate(update);

	const postOpCareResult = await TelegramPostOpCarePipeline.handlePostOpCallback({
		callbackData,
		callbackQueryId,
		chatFingerprint: chatHash ?? "",
		chatId: chatId ?? "",
		messageId,
		botToken: runtime.botToken || "",
		organizationId: runtime.organizationId,
		clinicId: runtime.clinicId,
	});

	if (postOpCareResult.handled && postOpCareResult.screen) {
		const event = await recordDenteTelegramWebhookEvent({
			updateId: update.update_id,
			organizationId: runtime.organizationId,
			botConfigId: runtime.botConfigId,
			chatFingerprint: chatHash,
			updateKind,
			command: toWebhookEventCommand(callbackData),
			status: "processed",
			action: postOpCareResult.isEmergency
				? "telegram_postop_emergency_handled"
				: "telegram_postop_survey_handled",
			warnings: postOpCareResult.isEmergency
				? ["Экстренное послеоперационное осложнение CITO эскалировано дежурному врачу"]
				: [],
		});

		return denteTelegramWebhookResponseSchema.parse(
			readableTelegramPayload({
				ok: true,
				duplicate: false,
				action: postOpCareResult.isEmergency
					? "telegram_postop_emergency_handled"
					: "telegram_postop_survey_handled",
				suggestedReply: readableTelegramText(postOpCareResult.screen.text),
				suggestedReplyMarkup: readableTelegramPayload(postOpCareResult.screen.replyMarkup),
				suggestedPhotoUrl: null,
				warnings: postOpCareResult.isEmergency
					? ["Экстренное послеоперационное осложнение CITO эскалировано дежурному врачу"]
					: [],
				event,
			}),
		);
	}

	const { day, score } = parsePostOpCallbackPayload(callbackData);
	const surveyResult = TelegramBotPresetsEngine.evaluatePostOpSurvey({ day, painScore: score });

	if (callbackQueryId && runtime.botToken) {
		void answerTelegramCallbackQuery({
			botToken: runtime.botToken,
			callbackQueryId,
			text: surveyResult.isCriticalAlert
				? "⚠️ Срочный сигнал передан дежурному врачу!"
				: "Спасибо за ответ!",
		}).catch((err) => {
			request.log.warn(
				{ err: safeLogError(err), organizationId: runtime.organizationId },
				"Failed to answer post-op callback query",
			);
		});
	}

	if (surveyResult.isCriticalAlert && surveyResult.alertDoctorText) {
		try {
			await recordPostOpCriticalAlertInDb(runtime.organizationId, {
				updateId: update.update_id,
				chatId,
				chatHash,
				day,
				score,
				alertText: surveyResult.alertDoctorText,
			});
		} catch (alertErr) {
			request.log.error({ alertErr }, "Failed to record postop critical alert");
		}
	}

	const screenMarkup = {
		inline_keyboard: [
			[
				{ text: "👤 Связаться с клиникой", callback_data: "triage:human_request" },
				{ text: "🏠 Главное меню", callback_data: "dente:start" },
			],
		],
	};

	const activeBotToken = runtime.botToken;
	const activeChatId = chatId;
	if (messageId && activeChatId && activeBotToken) {
		await editTelegramMessageText({
			botToken: activeBotToken,
			chatId: activeChatId,
			messageId,
			text: surveyResult.patientMessage,
			replyMarkup: screenMarkup,
		}).catch(async (editErr) => {
			request.log.warn(
				{ err: safeLogError(editErr), organizationId: runtime.organizationId },
				"Failed to edit post-op message, falling back to send",
			);
			await sendTelegramTextMessage({
				botToken: activeBotToken,
				chatId: activeChatId,
				text: surveyResult.patientMessage,
				replyMarkup: screenMarkup,
			}).catch((sendErr) => {
				request.log.warn(
					{ err: safeLogError(sendErr), organizationId: runtime.organizationId },
					"Failed to send fallback post-op message",
				);
			});
		});
	}

	const event = await recordDenteTelegramWebhookEvent({
		updateId: update.update_id,
		organizationId: runtime.organizationId,
		botConfigId: runtime.botConfigId,
		chatFingerprint: chatHash,
		updateKind,
		command: toWebhookEventCommand(callbackData),
		status: "processed",
		action: "telegram_postop_survey_handled",
		warnings: surveyResult.isCriticalAlert && surveyResult.alertDoctorText ? [surveyResult.alertDoctorText] : [],
	});

	return denteTelegramWebhookResponseSchema.parse(
		readableTelegramPayload({
			ok: true,
			duplicate: false,
			action: "telegram_postop_survey_handled",
			suggestedReply: readableTelegramText(surveyResult.patientMessage),
			suggestedReplyMarkup: readableTelegramPayload(screenMarkup),
			suggestedPhotoUrl: null,
			warnings: surveyResult.isCriticalAlert && surveyResult.alertDoctorText ? [surveyResult.alertDoctorText] : [],
			event,
		}),
	);
}

/** Клинический интерактивный триаж симптомов */
export async function handleTriageCallback(
	params: WebhookSpecializedCallbackParams,
): Promise<SpecializedCallbackHandlerResult> {
	const {
		request,
		runtime,
		callbackData,
		callbackQueryId,
		chatHash,
		chatId,
		update,
		updateKind,
	} = params;

	if (!callbackData) return null;
	const messageId = extractMessageIdFromUpdate(update);
	const orgName = callbackData.startsWith("triage:")
		? await resolveOrganizationDisplayName(runtime.organizationId, request)
		: null;

	const triageResult = await TelegramInteractiveTriageService.handleCallbackQuery({
		callbackData,
		callbackQueryId,
		chatFingerprint: chatHash ?? "",
		chatId: chatId ?? "",
		messageId,
		botToken: runtime.botToken || "",
		organizationId: runtime.organizationId,
		clinicId: runtime.clinicId,
		clinicName: orgName,
		botConfigId: runtime.botConfigId,
	});

	if (triageResult.handled && triageResult.screen) {
		const event = await recordDenteTelegramWebhookEvent({
			updateId: update.update_id,
			organizationId: runtime.organizationId,
			botConfigId: runtime.botConfigId,
			chatFingerprint: chatHash,
			updateKind,
			command: toWebhookEventCommand(callbackData),
			status: "processed",
			action: "telegram_interactive_triage_handled",
			warnings: [],
		});

		return denteTelegramWebhookResponseSchema.parse(
			readableTelegramPayload({
				ok: true,
				duplicate: false,
				action: "telegram_interactive_triage_handled",
				suggestedReply: readableTelegramText(triageResult.screen.text),
				suggestedReplyMarkup: readableTelegramPayload(triageResult.screen.replyMarkup),
				suggestedPhotoUrl: null,
				warnings: [],
				event,
			}),
		);
	}

	return null;
}

/** Дожим планов лечения и калькулятор рассрочек */
export async function handleCloserCallback(
	params: WebhookSpecializedCallbackParams,
): Promise<SpecializedCallbackHandlerResult> {
	const {
		runtime,
		callbackData,
		callbackQueryId,
		chatHash,
		chatId,
		update,
		updateKind,
	} = params;

	if (!callbackData) return null;
	const messageId = extractMessageIdFromUpdate(update);

	const closerResult = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
		callbackData,
		callbackQueryId: callbackQueryId ?? "",
		chatFingerprint: chatHash ?? "",
		chatId: chatId ?? "",
		messageId,
		botToken: runtime.botToken || "",
		organizationId: runtime.organizationId,
		clinicId: runtime.clinicId,
		botConfigId: runtime.botConfigId,
	});

	if (closerResult.handled && closerResult.screen) {
		const event = await recordDenteTelegramWebhookEvent({
			updateId: update.update_id,
			organizationId: runtime.organizationId,
			botConfigId: runtime.botConfigId,
			chatFingerprint: chatHash,
			updateKind,
			command: toWebhookEventCommand(callbackData),
			status: "processed",
			action: closerResult.action,
			warnings: [],
		});

		return denteTelegramWebhookResponseSchema.parse(
			readableTelegramPayload({
				ok: true,
				duplicate: false,
				action: closerResult.action,
				suggestedReply: readableTelegramText(closerResult.screen.text),
				suggestedReplyMarkup: readableTelegramPayload(closerResult.screen.replyMarkup),
				suggestedPhotoUrl: null,
				warnings: [],
				event,
			}),
		);
	}

	return null;
}

function formatUuidWithDashes(val: string): string {
	const raw = val.replace(/-/g, "").toLowerCase();
	if (raw.length === 32) {
		return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
	}
	return val;
}

/**
 * Обработка интерактивных кнопок визита пациента (подтверждение, отмена, перенос).
 * Гарантирует мгновенный WebSocket broadcast в расписание клиники.
 */
export async function handleAppointmentCallback(
	params: WebhookSpecializedCallbackParams,
): Promise<SpecializedCallbackHandlerResult> {
	const {
		request,
		runtime,
		callbackData,
		callbackQueryId,
		chatHash,
		chatId,
		update,
		updateKind,
	} = params;

	if (!callbackData) return null;
	const parsed = parseAppointmentActionCallbackPayload(callbackData);
	if (!parsed || !parsed.appointmentId) return null;

	const appointmentId = formatUuidWithDashes(parsed.appointmentId);
	let actionName = "telegram_appointment_unknown";
	let toastText = "Действие обработано";
	let replyText = "Ваш ответ принят.";
	let shouldBroadcastStatus: "confirmed" | "cancelled" | null = null;

	if (parsed.action === "confirm") {
		const orgName = await resolveOrganizationDisplayName(runtime.organizationId, request);
		actionName = "telegram_appointment_confirmed";
		toastText = "✅ Запись подтверждена! Ждём вас в клинике.";
		replyText = orgName
			? `✅ Запись на приём подтверждена. Ждём вас в клинике «${orgName}».`
			: "✅ Запись на приём подтверждена. Ждём вас в клинике.";
		shouldBroadcastStatus = "confirmed";
	} else if (parsed.action === "cancel") {
		actionName = "telegram_appointment_cancelled";
		toastText = "Запись отменена.";
		replyText = "Ваша запись на приём отменена. Если захотите выбрать другое время — нажмите «Записаться на приём».";
		shouldBroadcastStatus = "cancelled";
	} else if (parsed.action === "reschedule") {
		actionName = "telegram_appointment_reschedule_requested";
		toastText = "Запрос на перенос принят.";
		replyText = "Мы получили ваш запрос на перенос записи. Администратор свяжется с вами в ближайшее время для подбора удобного слота.";
	} else if (parsed.action === "call_request") {
		actionName = "telegram_appointment_call_requested";
		toastText = "Запрос на звонок принят.";
		replyText = "Администратор клиники свяжется с вами по указанному телефону в ближайшее время.";
	}

	let eventStatus: "processed" | "rejected" = "processed";
	if (shouldBroadcastStatus && appointmentId) {
		try {
			const updated = await updateAppointmentStatusFromTelegram(
				runtime.organizationId,
				appointmentId,
				shouldBroadcastStatus,
				chatHash,
			);
			if (updated) {
				wsBroker.broadcastToOrganization(runtime.organizationId, {
					type: "APPOINTMENT_UPDATED",
					payload: {
						id: appointmentId,
						status: shouldBroadcastStatus,
						source: "messenger_callback",
					},
				});
			} else {
				eventStatus = "rejected";
				actionName = "telegram_appointment_callback_rejected";
				toastText = "Не удалось обновить статус записи.";
				replyText =
					"⚠️ Не удалось обновить статус этой записи. Привяжите профиль пациента к Telegram и убедитесь, что визит актуален.";
			}
		} catch (mutationErr) {
			eventStatus = "rejected";
			actionName = "telegram_appointment_callback_failed";
			toastText = "Ошибка обновления статуса записи.";
			replyText =
				"⚠️ Произошла ошибка при обновлении статуса записи. Пожалуйста, повторите попытку позже или свяжитесь с клиникой.";
			request.log.error(
				{ mutationErr, organizationId: runtime.organizationId, appointmentId, status: shouldBroadcastStatus },
				"Не удалось обновить статус записи по Telegram callback",
			);
		}
	}

	if (callbackQueryId && runtime.botToken) {
		void answerTelegramCallbackQuery({
			botToken: runtime.botToken,
			callbackQueryId,
			text: toastText,
		}).catch((err) => {
			request.log.warn(
				{ err: safeLogError(err), organizationId: runtime.organizationId },
				"Failed to answer appointment callback query",
			);
		});
	}

	const messageId = extractMessageIdFromUpdate(update);
	const inlineKeyboard: Array<Array<{ text: string; callback_data: string }>> =
		parsed.action === "confirm"
			? [
					[
						{ text: "📍 Схема проезда", callback_data: "dente:map" },
						{ text: "🏠 Главное меню", callback_data: "dente:start" },
					],
				]
			: [
					[
						{ text: "📅 Записаться на приём", callback_data: "dente:schedule" },
						{ text: "🏠 Главное меню", callback_data: "dente:start" },
					],
				];

	const replyMarkup = { inline_keyboard: inlineKeyboard };
	const activeBotToken = runtime.botToken;
	const activeChatId = chatId;

	if (messageId && activeChatId && activeBotToken) {
		await editTelegramMessageText({
			botToken: activeBotToken,
			chatId: activeChatId,
			messageId,
			text: replyText,
			replyMarkup,
		}).catch(async (editErr) => {
			request.log.warn(
				{ err: safeLogError(editErr), organizationId: runtime.organizationId },
				"Failed to edit appointment callback message, falling back to send",
			);
			await sendTelegramTextMessage({
				botToken: activeBotToken,
				chatId: activeChatId,
				text: replyText,
				replyMarkup,
			}).catch((sendErr) => {
				request.log.warn(
					{ err: safeLogError(sendErr), organizationId: runtime.organizationId },
					"Failed to send fallback appointment callback reply",
				);
			});
		});
	} else if (activeChatId && activeBotToken) {
		await sendTelegramTextMessage({
			botToken: activeBotToken,
			chatId: activeChatId,
			text: replyText,
			replyMarkup,
		}).catch((err) => {
			request.log.warn(
				{ err: safeLogError(err), organizationId: runtime.organizationId },
				"Failed to send appointment callback reply",
			);
		});
	}

	const event = await recordDenteTelegramWebhookEvent({
		updateId: update.update_id,
		organizationId: runtime.organizationId,
		botConfigId: runtime.botConfigId,
		chatFingerprint: chatHash,
		updateKind,
		command: toWebhookEventCommand(callbackData),
		status: eventStatus,
		action: actionName,
		warnings: [],
	});

	return denteTelegramWebhookResponseSchema.parse(
		readableTelegramPayload({
			ok: true,
			duplicate: false,
			action: actionName,
			suggestedReply: readableTelegramText(replyText),
			suggestedReplyMarkup: readableTelegramPayload(replyMarkup),
			suggestedPhotoUrl: null,
			warnings: [],
			event,
		}),
	);
}
