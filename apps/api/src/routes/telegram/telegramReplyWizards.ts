import type {
	DenteTelegramBotSettings,
	DenteTelegramUpdateKind,
} from "@dental/shared";
import {
	createDenteTelegramCareRequest,
	createDenteTelegramDocumentRequest,
} from "./telegramCanonicalStore.js";
import type {
	TelegramWebhookReplyPackage,
	TelegramRequestScope,
	TelegramSafeCallbackAction,
} from "./types.js";
import {
	safeCommandKeyboard,
	telegramCareCallbackTopicByAction,
} from "./telegramKeyboards.js";
import { resolveTelegramClinicLabel } from "./telegramUrlHelpers.js";

import {
	patientMenuCardPhoto,
	reviewReplyFor,
	mapReplyFor,
	unsafeTelegramAttachmentReplyFor,
	documentsReplyFor,
	careReplyFor,
	documentSubmenuReplyFor,
	careTopicReplyFor,
} from "./wizards/postOpEmergencyWizard.js";
import {
	TriageWizard,
	contactRequestReplyFor,
} from "./wizards/triageWizard.js";
import {
	telegramFeatureEnabled,
	featureDisabledReplyFor,
	scheduleReplyFor,
	startCommandReplyFor,
	helpCommandReplyFor,
	privacyCommandReplyFor,
	clinicCommandReplyFor,
} from "./wizards/appointmentBookingWizard.js";
import {
	normalizedFreeText,
	freeTextIncludes,
	freeTextReplyFor,
} from "./wizards/freeTextRouter.js";

// Re-export full public API for 100% backward compatibility
export {
	patientMenuCardPhoto,
	reviewReplyFor,
	mapReplyFor,
	unsafeTelegramAttachmentReplyFor,
	documentsReplyFor,
	careReplyFor,
	documentSubmenuReplyFor,
	careTopicReplyFor,
} from "./wizards/postOpEmergencyWizard.js";
export {
	TriageWizard,
	contactRequestReplyFor,
} from "./wizards/triageWizard.js";
export {
	telegramFeatureEnabled,
	featureDisabledReplyFor,
	scheduleReplyFor,
	startCommandReplyFor,
	helpCommandReplyFor,
	privacyCommandReplyFor,
	clinicCommandReplyFor,
} from "./wizards/appointmentBookingWizard.js";
export {
	normalizedFreeText,
	freeTextIncludes,
	freeTextReplyFor,
} from "./wizards/freeTextRouter.js";

/**
 * Маршрутизация команд, callback-действий и свободного текста для ботов Telegram.
 */
export async function suggestedReplyFor(
	command: string | null,
	callbackAction: TelegramSafeCallbackAction | null,
	settings: DenteTelegramBotSettings,
	chatFingerprintValue: string | null,
	updateKind: DenteTelegramUpdateKind,
	messageText: string | null,
	scope: TelegramRequestScope = {},
): Promise<TelegramWebhookReplyPackage> {
	const normalizedCommand = command?.split("@")[0] ?? null;

	if (
		updateKind === "photo" ||
		updateKind === "document" ||
		(updateKind === "voice" && !settings.allowVoiceIntake)
	) {
		return unsafeTelegramAttachmentReplyFor(settings, updateKind, scope.clinicName);
	}

	if (normalizedCommand === "/start" || callbackAction === "dente:start") {
		return await startCommandReplyFor(settings, chatFingerprintValue, scope);
	}

	if (normalizedCommand === "/help" || callbackAction === "dente:help") {
		return helpCommandReplyFor(settings, scope.clinicName);
	}

	if (normalizedCommand === "/privacy" || callbackAction === "dente:privacy") {
		return privacyCommandReplyFor(settings, scope.clinicName);
	}

	if (normalizedCommand === "/clinic" || callbackAction === "dente:clinic") {
		return clinicCommandReplyFor(settings, scope.clinicName);
	}

	if (
		normalizedCommand === "/schedule" ||
		normalizedCommand === "/appointments" ||
		callbackAction === "dente:schedule"
	) {
		return await scheduleReplyFor(settings, chatFingerprintValue, scope);
	}

	if (
		normalizedCommand === "/documents" ||
		normalizedCommand === "/docs" ||
		callbackAction === "dente:documents"
	) {
		return documentsReplyFor(settings, scope.clinicName);
	}

	if (callbackAction === "dente:tax") {
		if (!telegramFeatureEnabled(settings, "tax_document_request"))
			return featureDisabledReplyFor(settings, "Налоговые запросы", scope.clinicName);
		return documentSubmenuReplyFor(
			settings,
			"tax",
			await createDenteTelegramDocumentRequest(chatFingerprintValue, "tax", scope),
			scope.clinicName,
		);
	}

	if (callbackAction === "dente:billing") {
		if (!telegramFeatureEnabled(settings, "secure_portal_links"))
			return featureDisabledReplyFor(settings, "Финансовые документы", scope.clinicName);
		return documentSubmenuReplyFor(
			settings,
			"billing",
			await createDenteTelegramDocumentRequest(
				chatFingerprintValue,
				"billing",
				scope,
			),
			scope.clinicName,
		);
	}

	if (callbackAction === "dente:medical-docs") {
		if (!telegramFeatureEnabled(settings, "secure_portal_links"))
			return featureDisabledReplyFor(settings, "Медицинские документы", scope.clinicName);
		return documentSubmenuReplyFor(
			settings,
			"medical",
			await createDenteTelegramDocumentRequest(
				chatFingerprintValue,
				"medical",
				scope,
			),
			scope.clinicName,
		);
	}

	if (callbackAction === "dente:patient-forms") {
		if (!telegramFeatureEnabled(settings, "secure_portal_links"))
			return featureDisabledReplyFor(settings, "Формы пациента", scope.clinicName);
		return documentSubmenuReplyFor(
			settings,
			"patientForms",
			await createDenteTelegramDocumentRequest(
				chatFingerprintValue,
				"patientForms",
				scope,
			),
			scope.clinicName,
		);
	}

	if (
		normalizedCommand === "/care" ||
		normalizedCommand === "/instructions" ||
		normalizedCommand === "/recommendations" ||
		callbackAction === "dente:care"
	) {
		if (!telegramFeatureEnabled(settings, "post_visit_instructions"))
			return featureDisabledReplyFor(settings, "Памятки после приема", scope.clinicName);
		return careReplyFor(settings, scope.clinicName);
	}

	const callbackCareTopic = callbackAction
		? telegramCareCallbackTopicByAction[callbackAction]
		: null;
	if (callbackCareTopic) {
		if (!telegramFeatureEnabled(settings, "post_visit_instructions"))
			return featureDisabledReplyFor(settings, "Памятки после приема", scope.clinicName);
		return careTopicReplyFor(
			settings,
			callbackCareTopic,
			await createDenteTelegramCareRequest(
				chatFingerprintValue,
				callbackCareTopic,
				scope,
			),
			scope.clinicName,
		);
	}

	if (
		normalizedCommand === "/contact" ||
		normalizedCommand === "/call" ||
		callbackAction === "dente:contact"
	) {
		return await contactRequestReplyFor(settings, chatFingerprintValue, scope);
	}

	if (normalizedCommand === "/review" || callbackAction === "dente:review") {
		return reviewReplyFor(settings);
	}

	if (
		normalizedCommand === "/map" ||
		normalizedCommand === "/maps" ||
		callbackAction === "dente:map"
	) {
		return mapReplyFor(settings, scope.clinicName);
	}

	if (!command && !callbackAction) {
		return await freeTextReplyFor(settings, chatFingerprintValue, messageText, scope);
	}

	const cleanClinicName = resolveTelegramClinicLabel(scope.clinicName);
	return {
		text: cleanClinicName
			? `Сообщение принято в клинике «${cleanClinicName}». Выберите безопасное действие кнопками ниже.`
			: "Сообщение принято. Выберите безопасное действие кнопками ниже.",
		replyMarkup: safeCommandKeyboard(settings, "help"),
		photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
	};
}
