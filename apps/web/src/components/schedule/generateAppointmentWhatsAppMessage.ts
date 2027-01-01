/**
 * Генератор напоминаний и шаблонов сообщений для отправки пациентам в WhatsApp / SMS.
 * 
 * Включает:
 * - Имя пациента
 * - Название и адрес клиники
 * - Дату, время и имя лечащего врача
 * - Адаптивные клинические инструкции по подготовке к визиту на основе повода обращения
 *   (хирургия/удаление -> запрет аспирина/кроворазжижающих, гигиена -> запрет красящих напитков,
 *    терапия/лечение -> перекус до анестезии, ортодонтия -> кейсы/каппы).
 */

import type { ClinicLocaleCode } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	getLocalizedAppointmentMessageCopy,
	resolveClinicLocaleCode,
	type PrepInstructionCategory,
} from "./appointmentReminderLocales";

function detectPreparationCategory(reason?: string | null | undefined): PrepInstructionCategory | null {
	if (!reason) return null;
	const lower = reason.toLowerCase();

	if (
		lower.includes("детск") ||
		lower.includes("ребен") ||
		lower.includes("малыш") ||
		lower.includes("детя") ||
		lower.includes("педиатри")
	) {
		return "pediatric";
	}
	if (
		lower.includes("консульт") ||
		lower.includes("осмотр") ||
		lower.includes("диагност") ||
		lower.includes("первичн") ||
		lower.includes("снимок") ||
		/(?:^|[^\p{L}\p{N}])(?:кт|оптг|клдкт)(?:[^\p{L}\p{N}]|$)/iu.test(lower) ||
		lower.includes("рентген") ||
		lower.includes("томограф")
	) {
		return "consult";
	}
	if (
		lower.includes("удал") ||
		lower.includes("имплант") ||
		lower.includes("хирург") ||
		lower.includes("синус") ||
		lower.includes("резекц") ||
		lower.includes("пластик") ||
		lower.includes("швы") ||
		lower.includes("костн")
	) {
		return "surgery";
	}
	if (
		lower.includes("гигиен") ||
		lower.includes("чистк") ||
		lower.includes("отбеливан") ||
		lower.includes("air flow") ||
		lower.includes("airflow") ||
		lower.includes("ультразвук") ||
		lower.includes("налет") ||
		lower.includes("камн")
	) {
		return "hygiene";
	}
	if (
		lower.includes("лечен") ||
		lower.includes("пломб") ||
		lower.includes("кариес") ||
		lower.includes("пульпит") ||
		lower.includes("периодонтит") ||
		lower.includes("канал") ||
		lower.includes("реставрац") ||
		lower.includes("эндодонт")
	) {
		return "therapy";
	}
	if (
		lower.includes("десн") ||
		lower.includes("пародонт") ||
		lower.includes("вектор") ||
		lower.includes("кюретаж") ||
		lower.includes("гингивит")
	) {
		return "perio";
	}
	if (
		lower.includes("брекет") ||
		lower.includes("элайнер") ||
		(lower.includes("ортодонт") && !lower.includes("пародонт")) ||
		lower.includes("активац") ||
		lower.includes("капп") ||
		lower.includes("ретейнер")
	) {
		return "ortho";
	}
	if (
		lower.includes("коронк") ||
		lower.includes("протез") ||
		lower.includes("винир") ||
		lower.includes("ортопед") ||
		lower.includes("мост") ||
		lower.includes("слепок") ||
		lower.includes("слепк") ||
		lower.includes("сканирован")
	) {
		return "prostho";
	}
	return null;
}

/**
 * Определяет клиническую рекомендацию по подготовке на основе повода приёма / диагноза.
 */
export function getPreparationInstructionForReason(
	reason?: string | null | undefined,
	locale?: ClinicLocaleCode | string | null | undefined,
): string | null {
	const category = detectPreparationCategory(reason);
	if (!category) return null;

	const resolvedLocale = resolveClinicLocaleCode(locale);
	const localizedCopy = getLocalizedAppointmentMessageCopy(resolvedLocale);
	if (localizedCopy) {
		return localizedCopy.prepByCategory[category];
	}

	const RU_INSTRUCTIONS: Record<PrepInstructionCategory, string> = {
		pediatric:
			"Пожалуйста, убедитесь, что ребенок отдохнул и поел за 1 час до приема. Можно взять с собой любимую игрушку.",
		consult:
			"Если у вас есть результаты предыдущих исследований или рентгеновские снимки (КТ / ОПТГ), пожалуйста, возьмите их с собой.",
		surgery:
			"Пожалуйста, плотно перекусите перед приемом и воздержитесь от приема аспирина и кроворазжижающих препаратов за 24 часа до операции.",
		hygiene:
			"Пожалуйста, воздержитесь от курения и употребления красящих продуктов и напитков (кофе, чай, ягоды) за 2 часа до и после процедуры.",
		therapy:
			"Рекомендуем перекусить за 1–1.5 часа до визита, так как после местной анестезии прием пищи будет ограничен на 2 часа.",
		perio:
			"Рекомендуем провести мягкую гигиену полости рта и легко перекусить за 1 час до визита.",
		ortho:
			"Пожалуйста, тщательно почистите зубы перед визитом и обязательно возьмите с собой текущие каппы/элайнеры и защитный кейс.",
		prostho:
			"Пожалуйста, плотно перекусите перед визитом. Если вы пользуетесь съемными конструкциями или протезами, обязательно возьмите их с собой.",
	};
	return RU_INSTRUCTIONS[category];
}

export type AppointmentMessageType =
	| "reminder_24h"
	| "confirmation"
	| "time_shift"
	| "sms_concise";

export interface AppointmentWhatsAppMessageParams {
	patientName: string;
	doctorName?: string | null | undefined;
	doctorSpecialty?: string | null | undefined;
	appointmentStartsAt?: string | undefined;
	startsAt?: string | null | undefined;
	clinicName?: string | null | undefined;
	clinicAddress?: string | null | undefined;
	clinicPhone?: string | null | undefined;
	treatmentReason?: string | null | undefined;
	cabinetName?: string | null | undefined;
	messageType?: AppointmentMessageType | undefined;
	customTemplate?: string | undefined;
	shiftedMinutes?: number | undefined;
	newStartsAt?: string | undefined;
	timezone?: string | undefined;
	locale?: ClinicLocaleCode | string | null | undefined;
}

export interface AppointmentMessageTokens {
	clinicName: string;
	patientName: string;
	dateTime: string;
	date: string;
	time: string;
	doctorName: string;
	doctorTitle: string;
	doctorSpecialty: string;
	address: string;
	addressTitle: string;
	cabinetName: string;
	cabinetTitle: string;
	clinicPhone: string;
	phoneTitle: string;
	prepInstruction: string;
	newTime: string;
	shiftedMinutes: string;
	shiftedMinutesLabel: string;
}

export const DEFAULT_APPOINTMENT_TEMPLATES: Record<AppointmentMessageType, string> = {
	reminder_24h:
		"Здравствуйте, {patientName}! Напоминаем о вашей записи в {clinicName}{addressTitle}: {dateTime}{doctorTitle}{cabinetTitle}.{prepInstruction}\n\nПожалуйста, подтвердите визит ответным сообщением ДА{phoneTitle}. До встречи!",
	confirmation:
		"Здравствуйте, {patientName}! Ваша запись в {clinicName} успешно подтверждена: {dateTime}{doctorTitle}{cabinetTitle}. Ждем вас по адресу: {address}{phoneTitle}. До встречи!",
	time_shift:
		"Здравствуйте, {patientName}! Сообщаем, что время вашего приема в {clinicName} скорректировано на {newTime}{doctorTitle}. Приносим извинения за возможное ожидание. Ждем вас!",
	sms_concise:
		"{patientName}, запись в {clinicName}: {date} в {time}. {doctorTitle}{cabinetTitle}. Ждем вас! {clinicPhone}",
};

/**
 * Подставляет динамические токены в шаблон сообщения.
 */
export function renderAppointmentMessageTemplate(
	template: string,
	tokens: Partial<AppointmentMessageTokens>,
): string {
	const tokenEntries = Object.entries(tokens);
	const rendered = template.replace(/\{(\w+)\}/g, (_match, tokenKey: string) => {
		const found = tokenEntries.find(([k]) => k === tokenKey)?.[1];
		return typeof found === "string" ? found : "";
	});
	if (tokens.patientName) return rendered;
	return rendered
		.replace(/,\s*!/g, "!")
		.replace(/^,\s+([a-zа-яё])/iu, (_, ch: string) => ch.toUpperCase())
		.replace(/[ \t]{2,}/g, " ")
		.replace(/\s+\./g, ".")
		.trim();
}

/**
 * Формирует словарь динамических токенов для записи.
 */
export function getAppointmentMessageTokens(
	params: AppointmentWhatsAppMessageParams,
): AppointmentMessageTokens {
	const {
		patientName,
		doctorName,
		doctorSpecialty,
		appointmentStartsAt,
		clinicName,
		clinicAddress,
		clinicPhone,
		treatmentReason,
		cabinetName,
		shiftedMinutes,
		newStartsAt,
		locale,
	} = params;

	const resolvedLocale = resolveClinicLocaleCode(locale);
	const localizedCopy = getLocalizedAppointmentMessageCopy(resolvedLocale);
	const intlLocale = resolvedLocale;

	const startIso = appointmentStartsAt || params.startsAt || "";
	const dateObj = new Date(startIso);
	const safeTimeZone = params.timezone?.trim()
		? resolveClinicTimeZone(params.timezone)
		: undefined;
	const formattedDate = Number.isNaN(dateObj.getTime())
		? startIso
		: dateObj.toLocaleDateString(intlLocale, {
				day: "numeric",
				month: "long",
				weekday: "short",
				...(safeTimeZone ? { timeZone: safeTimeZone } : {}),
			});
	const formattedTime = Number.isNaN(dateObj.getTime())
		? ""
		: dateObj.toLocaleTimeString(intlLocale, {
				hour: "2-digit",
				minute: "2-digit",
				...(safeTimeZone ? { timeZone: safeTimeZone } : {}),
			});

	let newTimeFormatted = "";
	if (newStartsAt) {
		const newDateObj = new Date(newStartsAt);
		newTimeFormatted = Number.isNaN(newDateObj.getTime())
			? newStartsAt
			: newDateObj.toLocaleTimeString(intlLocale, {
					hour: "2-digit",
					minute: "2-digit",
					...(safeTimeZone ? { timeZone: safeTimeZone } : {}),
				});
	} else if (shiftedMinutes && !Number.isNaN(dateObj.getTime())) {
		const shiftedMs = dateObj.getTime() + shiftedMinutes * 60000;
		const shiftedDateObj = new Date(shiftedMs);
		newTimeFormatted = shiftedDateObj.toLocaleTimeString(intlLocale, {
			hour: "2-digit",
			minute: "2-digit",
			...(safeTimeZone ? { timeZone: safeTimeZone } : {}),
		});
	}

	const clinic =
		clinicName?.trim() ||
		(localizedCopy ? localizedCopy.clinicFallback : "стоматологическую клинику");
	const rawAddress = clinicAddress?.trim() || "";
	const addressPart = rawAddress
		? localizedCopy
			? `${localizedCopy.addressPrefix}${rawAddress}`
			: ` по адресу: ${rawAddress}`
		: "";

	let doctorPart = "";
	if (doctorName?.trim()) {
		if (localizedCopy) {
			doctorPart = doctorSpecialty?.trim()
				? localizedCopy.doctorWithSpec(doctorSpecialty.trim(), doctorName.trim())
				: localizedCopy.doctorSimple(doctorName.trim());
		} else {
			doctorPart = doctorSpecialty?.trim()
				? ` к врачу (${doctorSpecialty.trim()}) ${doctorName.trim()}`
				: ` к доктору ${doctorName.trim()}`;
		}
	}

	const rawCabinet = cabinetName?.trim() || "";
	const cabinetPart = rawCabinet ? ` (${rawCabinet})` : "";
	const prepInstruction = getPreparationInstructionForReason(treatmentReason, resolvedLocale);
	const prepPart = prepInstruction
		? localizedCopy
			? localizedCopy.prepPrefix(prepInstruction)
			: `\n\n[Памятка] Памятка к приему: ${prepInstruction}`
		: "";
	const rawPhone = clinicPhone?.trim() || "";
	const phonePart = rawPhone
		? localizedCopy
			? localizedCopy.phonePrefix(rawPhone)
			: ` или по телефону ${rawPhone}`
		: "";

	return {
		clinicName: clinic,
		patientName: patientName?.trim() || "",
		dateTime: localizedCopy
			? `${formattedDate} ${localizedCopy.dateTimeJoiner} ${formattedTime}`
			: `${formattedDate} в ${formattedTime}`,
		date: formattedDate,
		time: formattedTime,
		doctorName: doctorName?.trim() || "",
		doctorTitle: doctorPart,
		doctorSpecialty: doctorSpecialty?.trim() || "",
		address: rawAddress,
		addressTitle: addressPart,
		cabinetName: rawCabinet,
		cabinetTitle: cabinetPart,
		clinicPhone: rawPhone,
		phoneTitle: phonePart,
		prepInstruction: prepPart,
		newTime: newTimeFormatted,
		shiftedMinutes: shiftedMinutes !== undefined && shiftedMinutes !== null ? String(shiftedMinutes) : "",
		shiftedMinutesLabel:
			shiftedMinutes !== undefined && shiftedMinutes !== null
				? localizedCopy
					? localizedCopy.shiftedLabel(shiftedMinutes)
					: `(+${shiftedMinutes} мин)`
				: "",
	};
}

/**
 * Генерирует текст сообщения для WhatsApp (на языке карточки пациента или по умолчанию ru-RU).
 */
export function generateAppointmentWhatsAppMessage(
	params: AppointmentWhatsAppMessageParams,
): string {
	const { messageType = "reminder_24h", customTemplate, locale } = params;
	const resolvedLocale = resolveClinicLocaleCode(locale);
	const localizedCopy = getLocalizedAppointmentMessageCopy(resolvedLocale);
	const tokens = getAppointmentMessageTokens(params);

	if (customTemplate && customTemplate.trim().length > 0) {
		return renderAppointmentMessageTemplate(customTemplate, tokens);
	}

	const template = localizedCopy
		? localizedCopy.templates[messageType] || localizedCopy.templates.reminder_24h
		: DEFAULT_APPOINTMENT_TEMPLATES[messageType] || DEFAULT_APPOINTMENT_TEMPLATES.reminder_24h;
	return renderAppointmentMessageTemplate(template, tokens);
}

/**
 * Генерирует лаконичный текст SMS-напоминания (для SMS-шлюзов) на языке карточки пациента
 * в часовом поясе клиники — без диагнозов и врачебной тайны.
 */
export function generateAppointmentSmsMessage(
	params: AppointmentWhatsAppMessageParams,
): string {
	const {
		patientName,
		doctorName,
		appointmentStartsAt,
		clinicName,
		clinicPhone,
		cabinetName,
		locale,
		timezone,
	} = params;

	const resolvedLocale = resolveClinicLocaleCode(locale);
	const localizedCopy = getLocalizedAppointmentMessageCopy(resolvedLocale);
	const startIso = appointmentStartsAt || params.startsAt || "";
	const dateObj = new Date(startIso || Date.now());
	const safeTimeZone = timezone?.trim() ? resolveClinicTimeZone(timezone) : undefined;
	const formattedDate = Number.isNaN(dateObj.getTime())
		? startIso
		: dateObj.toLocaleDateString(resolvedLocale, {
				day: "numeric",
				month: "numeric",
				...(safeTimeZone ? { timeZone: safeTimeZone } : {}),
			});
	const formattedTime = Number.isNaN(dateObj.getTime())
		? ""
		: dateObj.toLocaleTimeString(resolvedLocale, {
				hour: "2-digit",
				minute: "2-digit",
				...(safeTimeZone ? { timeZone: safeTimeZone } : {}),
			});

	const clinic =
		clinicName?.trim() ||
		(localizedCopy ? localizedCopy.clinicFallback : "стоматологическую клинику");
	const safePatient = patientName?.trim() || "";
	const safeCabinet = cabinetName?.trim() || "";
	const safeDoctor = doctorName?.trim() || "";
	const safePhone = clinicPhone?.trim() || "";

	if (localizedCopy) {
		const doctorTitle = safeDoctor ? localizedCopy.doctorSimple(safeDoctor) : "";
		const cabinetTitle = safeCabinet ? ` (${safeCabinet})` : "";
		const rendered = renderAppointmentMessageTemplate(localizedCopy.templates.sms_concise, {
			patientName: safePatient || localizedCopy.patientFallback,
			clinicName: clinic,
			date: formattedDate,
			time: formattedTime,
			doctorTitle,
			cabinetTitle,
			clinicPhone: safePhone,
		});
		return rendered.replace(/[ \t]{2,}/g, " ").trim();
	}

	const docPart = safeDoctor ? ` Врач: ${safeDoctor}.` : "";
	const cabPart = safeCabinet ? ` ${safeCabinet}.` : "";
	const phonePart = safePhone ? ` Тел: ${safePhone}` : "";
	const lead = safePatient ? `${safePatient}, запись` : "Запись";
	return `${lead} в ${clinic}: ${formattedDate} в ${formattedTime}.${docPart}${cabPart} Ждем вас!${phonePart}`;
}

/**
 * Формирует прямую web/app ссылку для открытия чата WhatsApp с предзаполненным текстом.
 */
export function buildWhatsAppUrl(phone: string, text: string): string {
	const clean = phone.replace(/\D/g, "");
	let e164 = clean;
	if (clean.startsWith("8") && clean.length === 11) {
		e164 = `7${clean.slice(1)}`;
	} else if (clean.length === 10) {
		e164 = `7${clean}`;
	}
	return `https://wa.me/${e164}?text=${encodeURIComponent(text)}`;
}

/**
 * Формирует SMS URI схему для отправки сообщения через мобильный клиент или SMS-приложение.
 */
export function buildSmsUrl(phone: string, text: string): string {
	const clean = phone.replace(/[^\d+]/g, "");
	return `sms:${clean}?body=${encodeURIComponent(text)}`;
}

/**
 * Формирует прямую ссылку для открытия чата Telegram с предзаполненным сообщением.
 */
export function buildTelegramUrl(target: string, text: string): string {
	const clean = (target || "").trim();
	if (clean.startsWith("@")) {
		return `https://t.me/${clean.slice(1)}?text=${encodeURIComponent(text)}`;
	}
	if (/^[a-zA-Z0-9_]{5,}$/.test(clean)) {
		return `https://t.me/${clean}?text=${encodeURIComponent(text)}`;
	}
	// Fallback to Telegram web share
	return `https://t.me/share/url?url=${encodeURIComponent(text)}`;
}

/**
 * Проверяет правило «Тихий час» (ФЗ-152 и ФЗ-38 «О рекламе»).
 * Ночные рассылки с 21:00 до 08:00 запрещены законом.
 */
export function checkQuietHoursPolicy(
	date: Date = new Date(),
	timezone: string = DEFAULT_CLINIC_TIMEZONE,
): {
	isQuietHours: boolean;
	currentHour: number;
	allowedWindowRu: string;
	warningRu?: string | undefined;
} {
	let hour = date.getHours();
	try {
		const formatter = new Intl.DateTimeFormat("en-US", {
			hour: "numeric",
			hour12: false,
			timeZone: timezone,
		});
		const parsed = Number.parseInt(formatter.format(date), 10);
		if (!Number.isNaN(parsed)) {
			hour = parsed;
		}
	} catch (err) {
		clientLogger.warn("[generateAppointmentWhatsAppMessage] Timezone formatting fallback", err, { timezone });
	}

	const isQuietHours = hour >= 21 || hour < 8;
	const allowedWindowRu = "08:00 – 21:00";
	const warningRu = isQuietHours
		? `[Информация] В клинике действует «Тихий час» с 21:00 до 08:00 (сейчас ${hour}:00). Отправка сообщений разрешена с 08:00 до 21:00.`
		: undefined;

	return {
		isQuietHours,
		currentHour: hour,
		allowedWindowRu,
		warningRu,
	};
}

export interface AppointmentActionLinkCodes {
	readonly confirmCode?: string | undefined;
	readonly rescheduleCode?: string | undefined;
}

function formatPublicActionLink(
	base: string,
	codeOrId: string,
	fallbackIntent: "confirm" | "reschedule",
	hasCode: boolean,
): string {
	const actionSegment = encodeURIComponent(codeOrId) + (hasCode ? "" : `?intent=${fallbackIntent}`);
	return `${base}/api/p/${actionSegment}`;
}

/**
 * Формирует интерактивные ссылки подтверждения и переноса приёма.
 * Использует канонический публичный маршрут `/api/p/:code`.
 */
export function buildAppointmentActionLinks(
	appointmentId: string,
	baseUrl = "",
	codes?: AppointmentActionLinkCodes,
): { confirmUrl: string; rescheduleUrl: string } {
	const base = baseUrl.replace(/\/$/, "");
	return {
		confirmUrl: formatPublicActionLink(
			base,
			codes?.confirmCode || appointmentId,
			"confirm",
			Boolean(codes?.confirmCode),
		),
		rescheduleUrl: formatPublicActionLink(
			base,
			codes?.rescheduleCode || appointmentId,
			"reschedule",
			Boolean(codes?.rescheduleCode),
		),
	};
}

/**
 * Формирует ссылку для построения маршрута до клиники на Яндекс Картах.
 */
export function buildYandexMapsUrl(address: string): string {
	return `https://yandex.ru/maps/?text=${encodeURIComponent(address.trim())}`;
}

/**
 * Формирует ссылку для поиска и навигации до клиники в 2ГИС.
 */
export function build2GisUrl(address: string): string {
	return `https://2gis.ru/search/${encodeURIComponent(address.trim())}`;
}

