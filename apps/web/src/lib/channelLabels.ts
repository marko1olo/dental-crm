/**
 * Человекочитаемые названия каналов мессенджеров и распознавание placeholder-имён
 * для интерфейса оператора, модалки привязки и маркетинговых рассылок.
 *
 * Синхронно с apps/api/src/services/bots/channelLabels.ts до выноса в @dental/shared SSOT
 * (packages/shared/** в стоп-зоне параллельных волн B123/B131).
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
 * Распознаёт как новый локализованный сентинел (`${formatBotChannelLabel(ch)} Пациент`),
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
