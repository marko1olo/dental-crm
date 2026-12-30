/**
 * Единый SSOT человекочитаемых названий каналов мессенджеров и placeholder-имён
 * для API, веба и движка омниканальной эскалации.
 *
 * Внутренние ключи поиска в `patients.notes` (например, `MAX:<id>`, `TELEGRAM:<id>`)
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

/**
 * Распознаёт как локализованный сентинел (`${formatBotChannelLabel(ch)} Пациент`),
 * так и легаси-вариант (`${ch.toUpperCase()} Пациент`), чтобы старые несвязанные диалоги
 * не попадали в поле ФИО при открытии окна привязки карты.
 */
export function isBotChannelPlaceholderName(
	senderName: string | null | undefined,
	channel: string,
): boolean {
	if (!senderName) return true;
	const trimmed = senderName.trim();
	if (!trimmed) return true;
	const normalized = trimmed.toLowerCase();
	const labelPlaceholder = `${formatBotChannelLabel(channel).trim()} Пациент`.toLowerCase();
	const legacyPlaceholder = `${channel.trim().toUpperCase()} Пациент`.toLowerCase();
	return normalized === labelPlaceholder || normalized === legacyPlaceholder;
}
