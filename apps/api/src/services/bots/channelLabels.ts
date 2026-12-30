/**
 * Человекочитаемые названия каналов мессенджеров для видимых RU-сообщений и комментариев в API.
 * Локально в apps/api/src/services/bots/ до промоушена в @dental/shared SSOT
 * (совместимо с OperatorHandoverService.formatChannelLabel).
 *
 * Внутренние ключи поиска в patients.notes (например, `MAX:<id>`, `TELEGRAM:<id>`)
 * и sentinel-строки `${channel.toUpperCase()} Пациент` здесь НЕ подменяются.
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
