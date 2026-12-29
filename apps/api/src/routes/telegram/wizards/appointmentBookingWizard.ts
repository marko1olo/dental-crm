import type {
	DenteTelegramBotSettings,
	DenteTelegramFeature,
} from "@dental/shared";
import { buildDenteTelegramLinkedScheduleReply } from "../telegramCanonicalStore.js";
import type { TelegramRequestScope, TelegramWebhookReplyPackage } from "../types.js";
import { safeCommandKeyboard } from "../telegramKeyboards.js";
import { patientMenuCardPhoto } from "./postOpEmergencyWizard.js";

export function telegramFeatureEnabled(
	settings: DenteTelegramBotSettings,
	feature: DenteTelegramFeature,
): boolean {
	return settings.enabledFeatures.includes(feature);
}

function resolveClinicDisplayLabel(clinicName?: string | null): string | null {
	const cleaned = clinicName?.replace(/\s+/g, " ").trim() ?? "";
	return cleaned.length > 0 ? cleaned : null;
}

export function featureDisabledReplyFor(
	settings: DenteTelegramBotSettings,
	title: string,
	clinicName?: string | null,
): TelegramWebhookReplyPackage {
	const label = resolveClinicDisplayLabel(clinicName);
	return {
		text: label
			? `${title} сейчас отключены в настройках клиники «${label}». Выберите доступное действие кнопками ниже или позовите администратора.`
			: `${title} сейчас отключены в настройках клиники. Выберите доступное действие кнопками ниже или позовите администратора.`,
		replyMarkup: safeCommandKeyboard(settings, "help"),
		photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
	};
}

export async function scheduleReplyFor(
	settings: DenteTelegramBotSettings,
	chatFingerprintValue: string | null,
	scope: TelegramRequestScope = {},
): Promise<TelegramWebhookReplyPackage> {
	const scheduleReply = await buildDenteTelegramLinkedScheduleReply(
		chatFingerprintValue,
		scope,
		settings,
	);
	return {
		text: scheduleReply.text,
		replyMarkup:
			scheduleReply.replyMarkup ??
			safeCommandKeyboard(
				settings,
				scheduleReply.linked ? "linked" : "rejected",
			),
		photoUrl: patientMenuCardPhoto(settings, "appointment"),
	};
}

export async function startCommandReplyFor(
	settings: DenteTelegramBotSettings,
	chatFingerprintValue: string | null,
	scope: TelegramRequestScope = {},
): Promise<TelegramWebhookReplyPackage> {
	const linkedStartReply = await buildDenteTelegramLinkedScheduleReply(
		chatFingerprintValue,
		scope,
		settings,
	);
	const label = resolveClinicDisplayLabel(scope.clinicName);
	if (linkedStartReply.linked) {
		return {
			text:
				linkedStartReply.subjectType === "staff"
					? label
						? `Рабочий Telegram клиники «${label}» подключен. Выберите расписание, связь или откройте защищенный портал. ФИО пациентов и медицинские детали в Telegram не отправляются.`
						: "Рабочий Telegram подключен. Выберите расписание, связь или откройте защищенный портал клиники. ФИО пациентов и медицинские детали в Telegram не отправляются."
					: label
						? `Telegram подключен к клинике «${label}». Выберите расписание, документы, памятки или связь с администратором кнопками ниже. Медицинские документы открываются только в защищенном портале.`
						: "Telegram подключен к клинике. Выберите расписание, документы, памятки или связь с администратором кнопками ниже. Медицинские документы открываются только в защищенном портале.",
			replyMarkup:
				linkedStartReply.subjectType === "staff"
					? (linkedStartReply.replyMarkup ??
						safeCommandKeyboard(settings, "linked"))
					: safeCommandKeyboard(settings, "linked"),
			photoUrl: patientMenuCardPhoto(
				settings,
				linkedStartReply.subjectType === "staff" ? "staff" : "mainMenu",
			),
		};
	}
	return {
		text: label
			? `Бот клиники «${label}» подключен. Отсканируйте QR-код на стойке администратора или отправьте одноразовый код вручную, чтобы привязать чат. Дальше выбирайте действия кнопками ниже. Медицинские документы открываются только в защищенном портале.`
			: "Бот клиники подключен. Отсканируйте QR-код у администратора или отправьте одноразовый код вручную, чтобы привязать чат. Дальше выбирайте действия кнопками ниже. Медицинские документы открываются только в защищенном портале.",
		replyMarkup: safeCommandKeyboard(settings, "start"),
		photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
	};
}

export function helpCommandReplyFor(
	settings: DenteTelegramBotSettings,
	clinicName?: string | null,
): TelegramWebhookReplyPackage {
	const label = resolveClinicDisplayLabel(clinicName);
	return {
		text: label
			? `Бот клиники «${label}» работает кнопками: расписание, документы, памятки, связь с администратором, отзыв и карта. Медицинские данные в Telegram не отправляются.`
			: "Бот клиники работает кнопками: расписание, документы, памятки, связь с администратором, отзыв и карта. Медицинские данные в Telegram не отправляются.",
		replyMarkup: safeCommandKeyboard(settings, "help"),
		photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
	};
}

export function privacyCommandReplyFor(
	settings: DenteTelegramBotSettings,
	clinicName?: string | null,
): TelegramWebhookReplyPackage {
	const label = resolveClinicDisplayLabel(clinicName);
	return {
		text: label
			? `Клиника «${label}» не отправляет диагнозы, КТ, рентген, планы лечения и налоговые справки через Telegram. В чат приходят только безопасные уведомления и ссылки на портал.`
			: "Клиника не отправляет диагнозы, КТ, рентген, планы лечения и налоговые справки через Telegram. В чат приходят только безопасные уведомления и ссылки на портал.",
		replyMarkup: safeCommandKeyboard(settings, "privacy"),
		photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
	};
}

export function clinicCommandReplyFor(
	settings: DenteTelegramBotSettings,
	clinicName?: string | null,
): TelegramWebhookReplyPackage {
	const label = resolveClinicDisplayLabel(clinicName);
	const portal = settings.patientPortalBaseUrl?.trim() || "защищенный портал клиники";
	return {
		text: label
			? `Попросите администратора клиники «${label}» показать QR-код подключения. Камера откроет бот с одноразовым кодом; если камеры нет, отправьте код сюда вручную. Портал клиники: ${portal}.`
			: `Попросите администратора клиники показать QR-код подключения. Камера откроет бот с одноразовым кодом; если камеры нет, отправьте код сюда вручную. Портал клиники: ${portal}.`,
		replyMarkup: safeCommandKeyboard(settings, "clinic"),
		photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
	};
}
