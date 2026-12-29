import type { DenteTelegramBotSettings } from "@dental/shared";
import { createDenteTelegramContactRequest } from "../telegramCanonicalStore.js";
import { TelegramInteractiveTriageService } from "../../../services/telegram/TelegramInteractiveTriageService.js";
import type { TelegramRequestScope, TelegramWebhookReplyPackage } from "../types.js";
import {
	portalButton,
	mainMenuTelegramRow,
	safeCommandKeyboard,
} from "../telegramKeyboards.js";
import { patientMenuCardPhoto } from "./postOpEmergencyWizard.js";

/**
 * Визард триажа, неотложной помощи и связи с администратором клиники.
 */
export class TriageWizard {
	public static async contactRequestReplyFor(
		settings: DenteTelegramBotSettings,
		chatFingerprintValue: string | null,
		scope: TelegramRequestScope = {},
	): Promise<TelegramWebhookReplyPackage> {
		const result = await createDenteTelegramContactRequest(chatFingerprintValue, scope);
		const portal = portalButton(settings);
		const rows = [
			portal,
			result.linked
				? [
						{ text: "Расписание", callback_data: "dente:schedule" },
						{ text: "Документы", callback_data: "dente:documents" },
					]
				: [{ text: "Как получить код", callback_data: "dente:clinic" }],
			[{ text: "Помощь", callback_data: "dente:help" }],
			mainMenuTelegramRow(),
		].filter((row) => row.length);
		return {
			text: result.text,
			replyMarkup: rows.length
				? { inline_keyboard: rows }
				: safeCommandKeyboard(settings, result.linked ? "linked" : "rejected"),
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}

	public static getRootTriageReply(
		settings: DenteTelegramBotSettings,
		clinicName?: string | null,
	): TelegramWebhookReplyPackage {
		const screen = TelegramInteractiveTriageService.getRootTriageScreen(clinicName);
		return {
			text: screen.text,
			replyMarkup: screen.replyMarkup,
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}

	public static getCalculatorReply(
		settings: DenteTelegramBotSettings,
		clinicName?: string | null,
	): TelegramWebhookReplyPackage {
		const screen = TelegramInteractiveTriageService.getCalculatorRootScreen(clinicName);
		return {
			text: screen.text,
			replyMarkup: screen.replyMarkup,
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}

	public static getEmergencyReply(
		settings: DenteTelegramBotSettings,
	): TelegramWebhookReplyPackage {
		const screen = TelegramInteractiveTriageService.getEmergencyScreen();
		return {
			text: screen.text,
			replyMarkup: screen.replyMarkup,
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}

	public static getBrokenToothReply(
		settings: DenteTelegramBotSettings,
	): TelegramWebhookReplyPackage {
		const screen = TelegramInteractiveTriageService.getBrokenToothScreen();
		return {
			text: screen.text,
			replyMarkup: screen.replyMarkup,
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}

	public static getAestheticReply(
		settings: DenteTelegramBotSettings,
		clinicName?: string | null,
	): TelegramWebhookReplyPackage {
		const screen = TelegramInteractiveTriageService.getAestheticScreen(undefined, clinicName);
		return {
			text: screen.text,
			replyMarkup: screen.replyMarkup,
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}

	public static getKidsReply(
		settings: DenteTelegramBotSettings,
		clinicName?: string | null,
	): TelegramWebhookReplyPackage {
		const screen = TelegramInteractiveTriageService.getKidsScreen(clinicName);
		return {
			text: screen.text,
			replyMarkup: screen.replyMarkup,
			photoUrl: patientMenuCardPhoto(settings, "mainMenu"),
		};
	}
}

export const contactRequestReplyFor = TriageWizard.contactRequestReplyFor;
