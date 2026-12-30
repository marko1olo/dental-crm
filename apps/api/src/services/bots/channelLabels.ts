/**
 * Человекочитаемые названия каналов мессенджеров и fallback-имена для видимых RU-сообщений и триажа в API.
 * Локально в apps/api/src/services/bots/ до выноса в @dental/shared SSOT
 * (синхронно с apps/web/src/lib/channelLabels.ts).
 *
 * Внутренние ключи поиска в patients.notes (например, `MAX:<id>`, `TELEGRAM:<id>`)
 * здесь НЕ подменяются.
 */
export function formatBotChannelLabel(channel: string): string {
	switch (channel.trim().toLowerCase()) {
		case "whatsapp":
			return "WhatsApp";
		case "telegram":
			return "Telegram";
		case "vk":
			return "ВКонтакте";
		case "max":
		case "maxibot":
			return "MAX";
		case "sms":
			return "SMS";
		case "email":
			return "Email";
		default:
			return channel;
	}
}

/**
 * Fallback-подпись отправителя, когда имя контакта не передано и пациент ещё не привязан.
 * В UI распознаётся вместе с легаси-вариантом `${channel.toUpperCase()} Пациент`.
 */
export function formatBotChannelPlaceholderName(channel: string): string {
	return `${formatBotChannelLabel(channel)} Пациент`;
}
