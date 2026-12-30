import type { PatientRecallItem, RecallChannelType } from "./recallRecordTypes";
import { extractFirstName } from "./recallMessageFormatters";

export function buildRecallMessageContent(
	candidate: PatientRecallItem,
	channel: RecallChannelType,
	clinicName?: string | undefined,
	baseUrl?: string | undefined,
): string {
	const firstName = extractFirstName(candidate.fullName);
	const doctor = candidate.attendingDoctorName?.trim() || "";
	const normalizedClinicName = clinicName?.trim() || "";
	const cleanBaseUrl = baseUrl?.trim().replace(/\/+$/, "") || "";
	const bookingUrl = cleanBaseUrl
		? `${cleanBaseUrl}/booking?pat=${encodeURIComponent(candidate.patientId)}&recall=${encodeURIComponent(candidate.category)}`
		: "";
	const hello = firstName ? `Здравствуйте, ${firstName}!` : "Здравствуйте!";
	const goodDay = firstName ? `Добрый день, ${firstName}!` : "Добрый день!";
	const smsLead = firstName ? `${firstName}, ` : "";
	const smsClinicPart = normalizedClinicName ? ` в ${normalizedClinicName}` : "";
	const smsBookingPart = bookingUrl ? ` Запись: ${bookingUrl}` : "";
	const clinicLabel = normalizedClinicName ? `Стоматология «${normalizedClinicName}»` : "";
	const shortClinicLabel = normalizedClinicName ? `Клиника «${normalizedClinicName}»` : "";
	const clinicIntroBlock = clinicLabel ? `${clinicLabel}.\n` : "";
	const clinicSentencePrefix = clinicLabel ? `${clinicLabel}. ` : "";
	const shortClinicPrefix = shortClinicLabel ? `${shortClinicLabel}. ` : "";
	const visitClinicPart = normalizedClinicName ? ` в «${normalizedClinicName}»` : "";
	const bookingBlock = (label: string): string => (bookingUrl ? `\n\n${label}:\n${bookingUrl}` : "");

	if (channel === "sms") {
		switch (candidate.category) {
			case "implants":
				return `${smsLead}${smsLead ? "подошел" : "Подошел"} срок годового осмотра имплантов${smsClinicPart}.${doctor ? ` Врач: ${doctor}.` : ""}${smsBookingPart}`;
			case "orthodontics":
				return `${smsLead}${smsLead ? "подошел" : "Подошел"} срок проверки ретейнеров у ортодонта${smsClinicPart}.${smsBookingPart}`;
			case "endodontics":
				return `${smsLead}${smsLead ? "приглашаем" : "Приглашаем"} на контрольный снимок и осмотр${smsClinicPart}.${smsBookingPart}`;
			case "hygiene":
			default:
				return `${smsLead}${smsLead ? "прошло" : "Прошло"} 6 мес с осмотра${smsClinicPart}. Пора на профгигиену для сохранения гарантии${bookingUrl ? `: ${bookingUrl}` : "."}`;
		}
	}

	if (channel === "telegram") {
		switch (candidate.category) {
			case "implants":
				return (
					`${hello}\n\n` +
					`${clinicIntroBlock}` +
					`Прошел год с момента установки имплантатов. ${doctor ? `Доктор ${doctor} приглашает` : "Приглашаем"} вас на плановый рентген-контроль и гарантийный осмотр.` +
					bookingBlock("Записаться на приём") +
					`\n\nИли просто напишите нам ответное сообщение.`
				);
			case "orthodontics":
				return (
					`${goodDay}\n\n` +
					`${shortClinicPrefix}${doctor ? `Ваш ортодонт ${doctor} ждет вас` : "Ждем вас"} на плановый контроль ретейнеров и капп.\n` +
					`Это нужно, чтобы сохранить ровное положение зубов.` +
					bookingBlock("Выбрать удобное время")
				);
			case "endodontics":
				return (
					`${hello}\n\n` +
					`${clinicSentencePrefix}Подошел срок контрольного осмотра после лечения каналов${doctor ? ` у доктора ${doctor}` : ""}.` +
					bookingBlock("Онлайн-запись")
				);
			case "hygiene":
			default:
				return (
					`${hello}\n\n` +
					`Прошло 6 месяцев с вашего последнего визита${visitClinicPart}.\n` +
					`${doctor ? `Доктор ${doctor} рекомендует` : "Рекомендуем"} пройти плановый осмотр и профессиональную гигиену для сохранения гарантии и здоровья зубов.` +
					bookingBlock("Онлайн-запись без звонков") +
					`\n\nБудем рады видеть вас!`
				);
		}
	}

	switch (candidate.category) {
		case "implants":
			return (
				`${hello}\n\n` +
				`${clinicIntroBlock}` +
				`Прошел год с момента установки коронок на имплантатах. ${doctor ? `Доктор ${doctor} ждет вас` : "Ждем вас"} на контрольный рентген-осмотр и профессиональную гигиену для сохранения гарантии.` +
				bookingBlock("Запись к доктору") +
				`\n\nИли ответьте на это сообщение — администратор подберет время.`
			);
		case "orthodontics":
			return (
				`${hello}\n\n` +
				`${shortClinicPrefix}${doctor ? `Ваш ортодонт ${doctor} приглашает` : "Приглашаем"} на плановый контроль ретейнеров и капп.\n` +
				`Регулярный осмотр помогает сохранить ровное положение зубов.` +
				bookingBlock("Записаться онлайн")
			);
		case "endodontics":
			return (
				`${goodDay}\n\n` +
				`${clinicSentencePrefix}Напоминаем о плановом контрольном снимке зуба после лечения${doctor ? ` у доктора ${doctor}` : ""}.` +
				bookingBlock("Выбрать время")
			);
		case "hygiene":
		default:
			return (
				`${hello}\n\n` +
				`${shortClinicPrefix}Напоминаем, что прошло 6 месяцев с последней профгигиены${doctor ? ` у доктора ${doctor}` : ""}.\n\n` +
				`Регулярная гигиена сохраняет гарантию на лечение и защищает десны.` +
				bookingBlock("Записаться онлайн")
			);
	}
}
