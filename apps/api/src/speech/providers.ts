import type { SpeechProvider, SpeechProviderStatus } from "@dental/shared";
import { getActiveModelManifestV2 } from "../ai/modelManifestV2.js";
import { getProviderKeyPoolSummary } from "./keyPool.js";
import { getSealedSpeechGatewayToken } from "./speechGatewayResolver.js";

function isSealedSpeechGatewayReady(): boolean {
	const manifest = getActiveModelManifestV2();
	const hasRelayUrl = Boolean(
		process.env.DENTE_AI_GATEWAY_URL?.trim() || manifest.sealedRelayBaseUrl?.trim(),
	);
	return hasRelayUrl && getSealedSpeechGatewayToken() !== null;
}

function resolveCatalogProviderStatus(id: SpeechProvider["id"]): SpeechProviderStatus {
	if (id === "browser_speech") {
		return "usable_without_key";
	}
	if (isSealedSpeechGatewayReady()) {
		return "usable_without_key";
	}
	const keyPool = getProviderKeyPoolSummary(id);
	return keyPool.configuredKeyCount > 0 ? "usable_without_key" : "needs_server_key";
}

export const speechProviders: SpeechProvider[] = [
	{
		id: "gemini_transcribe_live",
		title: "Потоковое распознавание речи",
		status: "needs_server_key",
		mode: "server_streaming",
		recommendedFor: [
			"Диктовка у кресла в реальном времени",
			"Стенографирование приёма с высокой плотностью",
			"Потоковое распознавание со стоматологическим словарём",
		],
		strengths: [
			"Двунаправленное потоковое соединение без задержек",
			"Встроенный стоматологический словарь подсказок",
			"Фильтрация запинок и нормализация клинических чисел",
			"Автоматическое переключение ключей при исчерпании квот",
		],
		limits: [
			"Требуется серверный доступ к облачному шлюзу распознавания",
			"Потоковая передача аудио PCM 16kHz/24kHz Mono",
		],
		costNote: "Тарификация облачного потокового канала по объёму аудиопотока.",
		setupSettingsCount: 2,
		sourceUrl: "https://ai.google.dev/api/multimodal-live",
	},
	{
		id: "google_speech",
		title: "Основной облачный канал распознавания",
		status: "needs_server_key",
		mode: "server_upload",
		recommendedFor: [
			"Единый серверный канал распознавания по ключу клиники или шлюза",
			"Резервный облачный поток с клинической терминологией",
		],
		strengths: [
			"Поддержка ключей основного облачного провайдера без отдельного аккаунта",
			"Высокая точность медицинской речи",
		],
		limits: ["Требует серверный доступ или ключ облачного канала"],
		costNote: "По тарифам подключённого облачного провайдера.",
		setupSettingsCount: 1,
		sourceUrl: "https://ai.google.dev/gemini-api/docs/audio",
	},
	{
		id: "groq_whisper",
		title: "Быстрый облачный канал распознавания",
		status: "needs_server_key",
		mode: "server_upload",
		recommendedFor: [
			"Повседневный приём",
			"Диктовка протоколов",
			"Быстрый ответ",
		],
		strengths: [
			"Высокая скорость пакетного распознавания",
			"Поддержка медицинской терминологии",
		],
		limits: [
			"Требуется серверный ключ быстрого облачного канала",
			"Максимальный размер файла ограничен (до 24 МБ)",
		],
		costNote: "По тарифам подключённого облачного провайдера.",
		setupSettingsCount: 1,
		sourceUrl: "https://console.groq.com/docs/speech-to-text",
	},
	{
		id: "openai_transcribe",
		title: "Высокоточный облачный канал распознавания",
		status: "needs_server_key",
		mode: "server_upload",
		recommendedFor: [
			"Транскрибация длинных протоколов",
			"Сложная ортопедическая и имплантологическая лексика",
		],
		strengths: [
			"Устойчивое распознавание медицинской речи и терминов",
			"Надёжный облачный резерв при исчерпании квот других шлюзов",
		],
		limits: ["Требуется серверный ключ провайдера"],
		costNote: "По тарифам подключённого облачного провайдера.",
		setupSettingsCount: 1,
		sourceUrl: "https://platform.openai.com/docs/guides/speech-to-text",
	},
	{
		id: "deepgram_streaming",
		title: "Низколатентный потоковый канал",
		status: "needs_server_key",
		mode: "server_streaming",
		recommendedFor: [
			"Низколатентная потоковая диктовка",
			"Длительные клинические осмотры",
		],
		strengths: [
			"Потоковое распознавание с минимальной задержкой",
			"Поддержка стоматологических ключевых слов",
		],
		limits: ["Требуется серверный ключ провайдера"],
		costNote: "По тарифам подключённого облачного провайдера.",
		setupSettingsCount: 1,
		sourceUrl: "https://developers.deepgram.com/docs",
	},
	{
		id: "browser_speech",
		title: "Браузерная диктовка (резервный режим)",
		status: "usable_without_key",
		mode: "browser_live",
		recommendedFor: [
			"Аварийный фолбек без серверного ключа",
			"Короткие заметки",
		],
		strengths: [
			"Работает без серверного подключения",
			"Моментальный вывод текста (потоковое распознавание)",
			"Бесплатно в браузере (зависит от движка ОС)",
		],
		limits: [
			"Качество зависит от браузера и микрофона устройства",
			"Нет специализированной стоматологической терминологии",
			"На некоторых ОС и браузерах требуется интернет",
		],
		costNote:
			"Бесплатно для клиники и пациента; фактическая доступность зависит от ОС.",
		setupSettingsCount: 0,
		sourceUrl: "https://developer.mozilla.org/docs/Web/API/Web_Speech_API",
	},
];

/**
 * Возвращает каталог каналов распознавания с актуальным статусом, вычисленным
 * из живого пула ключей и активного серверного манифеста (`modelManifestV2`).
 */
export function getSpeechProviders(): SpeechProvider[] {
	return speechProviders.map((provider) => ({
		...provider,
		status: resolveCatalogProviderStatus(provider.id),
	}));
}
