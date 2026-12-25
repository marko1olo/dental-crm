import type { PatientRecallItem, RecallChannelType } from "./recallRecordTypes";
import { extractFirstName } from "./recallMessageFormatters";

export function buildRecallMessageContent(
	candidate: PatientRecallItem,
	channel: RecallChannelType,
	clinicName = "Стоматология «ДЕНТЕ»",
): string {
	const firstName = extractFirstName(candidate.fullName);
	const doctor = candidate.attendingDoctorName?.trim() || "";
	const bookingUrl = `https://dente.clinic/booking?pat=${candidate.patientId}&recall=${candidate.category}`;
	const hello = firstName ? `Здравствуйте, ${firstName}!` : "Здравствуйте!";
	const goodDay = firstName ? `Добрый день, ${firstName}!` : "Добрый день!";
	const smsLead = firstName ? `${firstName}, ` : "";

	if (channel === "sms") {
		switch (candidate.category) {
			case "implants":
				return `${smsLead}${smsLead ? "подошел" : "Подошел"} срок годового осмотра имплантов в ${clinicName}.${doctor ? ` Врач: ${doctor}.` : ""} Запись: ${bookingUrl}`;
			case "orthodontics":
				return `${smsLead}${smsLead ? "подошел" : "Подошел"} срок проверки ретейнеров у ортодонта в ${clinicName}. Запись: ${bookingUrl}`;
			case "endodontics":
				return `${smsLead}${smsLead ? "приглашаем" : "Приглашаем"} на контрольный снимок и осмотр в ${clinicName}. Запись: ${bookingUrl}`;
			case "hygiene":
			default:
				return `${smsLead}${smsLead ? "прошло" : "Прошло"} 6 мес с осмотра в ${clinicName}. Пора на профгигиену для сохранения гарантии: ${bookingUrl}`;
		}
	}

	if (channel === "telegram") {
		switch (candidate.category) {
			case "implants":
				return (
					`${hello}\n\n` +
					`Стоматологическая клиника «${clinicName}» заботится о Вашей улыбке.\n` +
					`Прошел год с момента установки имплантатов. ${doctor ? `Доктор ${doctor} приглашает` : "Приглашаем"} Вас на плановый рентген-контроль и гарантийный осмотр.\n\n` +
					`Записаться на приём:\n${bookingUrl}\n\n` +
					`Или просто напишите нам ответное сообщение!`
				);
			case "orthodontics":
				return (
					`${goodDay}\n\n` +
					`Клиника «${clinicName}». ${doctor ? `Ваш ортодонт ${doctor} ждет Вас` : "Ждем Вас"} на плановый контроль ретейнеров и капп.\n` +
					`Это необходимо для сохранения ровного положения зубов.\n\n` +
					`Выбрать удобное время:\n${bookingUrl}`
				);
			case "endodontics":
				return (
					`${hello}\n\n` +
					`Стоматология «${clinicName}». Подошел срок контрольного осмотра после эндодонтического лечения${doctor ? ` у доктора ${doctor}` : ""}.\n\n` +
					`Онлайн-запись:\n${bookingUrl}`
				);
			case "hygiene":
			default:
				return (
					`${hello}\n\n` +
					`Прошло 6 месяцев с Вашего последнего визита в «${clinicName}».\n` +
					`${doctor ? `Доктор ${doctor} рекомендует` : "Рекомендуем"} пройти плановый осмотр и гигиену Air-Flow для сохранения гарантий и здоровья зубов.\n\n` +
					`Онлайн-запись без звонков:\n${bookingUrl}\n\n` +
					`Будем рады видеть Вас!`
				);
		}
	}

	switch (candidate.category) {
		case "implants":
			return (
				`${hello}\n\n` +
				`Стоматология «${clinicName}» беспокоится о здоровье Ваших зубов.\n` +
				`Прошел 1 год с момента установки коронок на имплантатах. ${doctor ? `Доктор ${doctor} ждет Вас` : "Ждем Вас"} на контрольный рентген-осмотр и специализированную гигиену для сохранения гарантии.\n\n` +
				`Запись к доктору:\n${bookingUrl}\n\n` +
				`Или ответьте на это сообщение, и администратор подберет слот!`
			);
		case "orthodontics":
			return (
				`${hello}\n\n` +
				`Клиника «${clinicName}». ${doctor ? `Ваш ортодонт ${doctor} приглашает` : "Приглашаем"} на плановый контроль ретейнеров и капп.\n` +
				`Регулярный чекап гарантирует стабильность ровной дуги зубов.\n\n` +
				`Записаться онлайн:\n${bookingUrl}`
			);
		case "endodontics":
			return (
				`${goodDay}\n\n` +
				`Стоматология «${clinicName}». Напоминаем о плановом контрольном снимке зуба после лечения${doctor ? ` у доктора ${doctor}` : ""}.\n\n` +
				`Выбрать время:\n${bookingUrl}`
			);
		case "hygiene":
		default:
			return (
				`${hello}\n\n` +
				`Клиника «${clinicName}». Напоминаем, что прошло 6 месяцев с последней профгигиены Air-Flow${doctor ? ` у доктора ${doctor}` : ""}.\n\n` +
				`Регулярная гигиена сохраняет гарантию на лечение и защищает десны.\n\n` +
				`Записаться онлайн:\n${bookingUrl}`
			);
	}
}
