import { generateAppointmentConfirmationMessage } from "../../../store/telephonyStore";
import type { WhatsappTemplateType } from "./types";

export interface WhatsappUpcomingAppointment {
	doctorName?: string | null | undefined;
	isToday?: boolean | undefined;
	isTomorrow?: boolean | undefined;
	formattedDate?: string | undefined;
	formattedTime?: string | undefined;
	startsAt?: string | undefined;
}

export interface WhatsappTemplateContext {
	nameHint: string;
	clinicName: string;
	clinicAddress?: string | null | undefined;
	directionsNote?: string | null | undefined;
	mapUrl?: string | null | undefined;
	upcomingAppointment?: WhatsappUpcomingAppointment | null | undefined;
}

export function getWhatsappTemplateText(
	type: WhatsappTemplateType,
	{ nameHint, clinicName, clinicAddress, directionsNote, mapUrl, upcomingAppointment }: WhatsappTemplateContext,
): string {
	const doctor = upcomingAppointment?.doctorName || "лечащему врачу";
	const dateStr = upcomingAppointment
		? `${upcomingAppointment.isToday ? "сегодня" : upcomingAppointment.isTomorrow ? "завтра" : upcomingAppointment.formattedDate} в ${upcomingAppointment.formattedTime}`
		: "";

	switch (type) {
		case "reminder":
			return upcomingAppointment
				? generateAppointmentConfirmationMessage({
						patientName: nameHint || "Пациент",
						doctorName: upcomingAppointment.doctorName ?? undefined,
						appointmentStartsAt: upcomingAppointment.startsAt || new Date().toISOString(),
						clinicName,
						templateType: "reminder",
					})
				: `Здравствуйте, ${nameHint || "Пациент"}! Напоминаем о вашем визите в ${clinicName}. Пожалуйста, приходите за 5–10 минут до начала приёма.`;
		case "confirmation":
			return upcomingAppointment
				? `Здравствуйте, ${nameHint}! Напоминаем: вы записаны в ${clinicName} на ${dateStr} к доктору ${doctor}. Пожалуйста, подтвердите визит ответным сообщением ДА или позвоните нам.`
				: `Здравствуйте, ${nameHint}! Подтверждаем вашу запись в ${clinicName}. Ждём вас на приём!`;
		case "hygiene":
			return `Здравствуйте, ${nameHint}! Стоматология ${clinicName} напоминает: прошло 6 месяцев с вашего последнего визита. Рекомендуем пройти комплексную профессиональную гигиену полости рта (AirFlow + ультразвук). Подобрать для вас удобное время?`;
		case "checkup":
			return `Здравствуйте, ${nameHint}! Как ваше самочувствие после недавнего лечения в ${clinicName}? Напоминаем о возможности пройти контрольный осмотр. Если вас что-то беспокоит, напишите нам.`;
		case "xray":
			return `Здравствуйте, ${nameHint}! Вам назначен диагностический 3D-снимок (КТ / ОПТГ). Исследование занимает 2 минуты, подготовка не требуется. Ждём вас в рентген-кабинете ${clinicName}!`;
		case "treatment_plan":
			return `Здравствуйте, ${nameHint}! Ваш индивидуальный план лечения и сметы подготовлены доктором. Вы можете ознакомиться с ними в клинике ${clinicName} или личном кабинете.`;
		case "route": {
			const addr = clinicAddress?.trim() || "";
			const directions = directionsNote?.trim() || "";
			const map = mapUrl?.trim() || "";
			if (!addr && !directions && !map) {
				return `Здравствуйте, ${nameHint}! Вы записаны в клинику ${clinicName}. Адрес и схему проезда уточните, пожалуйста, в ответном сообщении — администратор сразу подскажет, как добраться.`;
			}
			const parts: string[] = [
				`Здравствуйте, ${nameHint}! Маршрут до клиники ${clinicName}${addr ? `: ${addr}` : ""}.`,
			];
			if (directions) {
				parts.push(directions.endsWith(".") ? directions : `${directions}.`);
			}
			if (map) {
				parts.push(`Схема проезда: ${map}`);
			}
			return parts.join(" ");
		}
	}
}
