import type { CountryCode, Kopecks } from "@dental/shared";
import type {
	AdminPhoneFunnelMetric,
	SelfBookingChannelMetric,
} from "./onlineBookingTypes";

const NON_RU_EXCLUDED_CHANNEL_KEYS: ReadonlySet<string> = new Set([
	"yandex_maps",
	"gis_2",
	"prodoctorov",
]);

export function getDefaultOnlineChannels(
	countryCode: CountryCode = "RU",
): readonly SelfBookingChannelMetric[] {
	if (countryCode === "RU") {
		return DEFAULT_ONLINE_CHANNELS;
	}
	return DEFAULT_ONLINE_CHANNELS.filter((ch) => !NON_RU_EXCLUDED_CHANNEL_KEYS.has(ch.key));
}

export const DEFAULT_ONLINE_CHANNELS: readonly SelfBookingChannelMetric[] = [
	{
		key: "website_widget",
		nameRu: "Сайт клиники (Виджет самозаписи)",
		categoryRu: "Сайт и лендинги",
		iconType: "globe",
		viewsCount: 0,
		slotSelectedCount: 0,
		bookingsCount: 0,
		attendedCount: 0,
		noShowCount: 0,
		paidPatientsCount: 0,
		revenueKopecks: 0 as Kopecks,
		spentKopecks: 0 as Kopecks,
	},
	{
		key: "yandex_maps",
		nameRu: "Яндекс Карты (Кнопка «Записаться»)",
		categoryRu: "Гео-сервисы",
		iconType: "yandex",
		viewsCount: 0,
		slotSelectedCount: 0,
		bookingsCount: 0,
		attendedCount: 0,
		noShowCount: 0,
		paidPatientsCount: 0,
		revenueKopecks: 0 as Kopecks,
		spentKopecks: 0 as Kopecks,
	},
	{
		key: "gis_2",
		nameRu: "2ГИС (Профиль клиники)",
		categoryRu: "Гео-сервисы",
		iconType: "gis",
		viewsCount: 0,
		slotSelectedCount: 0,
		bookingsCount: 0,
		attendedCount: 0,
		noShowCount: 0,
		paidPatientsCount: 0,
		revenueKopecks: 0 as Kopecks,
		spentKopecks: 0 as Kopecks,
	},
	{
		key: "prodoctorov",
		nameRu: "ПроДокторов / СберЗдоровье",
		categoryRu: "Мед-агрегаторы",
		iconType: "prodoc",
		viewsCount: 0,
		slotSelectedCount: 0,
		bookingsCount: 0,
		attendedCount: 0,
		noShowCount: 0,
		paidPatientsCount: 0,
		revenueKopecks: 0 as Kopecks,
		spentKopecks: 0 as Kopecks,
	},
	{
		key: "tg_bot",
		nameRu: "Telegram-бот / Mini App",
		categoryRu: "Мессенджеры",
		iconType: "tg",
		viewsCount: 0,
		slotSelectedCount: 0,
		bookingsCount: 0,
		attendedCount: 0,
		noShowCount: 0,
		paidPatientsCount: 0,
		revenueKopecks: 0 as Kopecks,
		spentKopecks: 0 as Kopecks,
	},
	{
		key: "wa_bot",
		nameRu: "WhatsApp-чатбот / WABA",
		categoryRu: "Мессенджеры",
		iconType: "wa",
		viewsCount: 0,
		slotSelectedCount: 0,
		bookingsCount: 0,
		attendedCount: 0,
		noShowCount: 0,
		paidPatientsCount: 0,
		revenueKopecks: 0 as Kopecks,
		spentKopecks: 0 as Kopecks,
	},
];

export const DEFAULT_ADMIN_PHONE_FUNNEL: AdminPhoneFunnelMetric = {
	incomingCallsCount: 0,
	answeredCallsCount: 0,
	bookedAppointmentsCount: 0,
	attendedCount: 0,
	noShowCount: 0,
	paidPatientsCount: 0,
	revenueKopecks: 0 as Kopecks,
	avgCallDurationSeconds: 0,
};
