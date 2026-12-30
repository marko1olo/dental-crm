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
	clinicTimezone?: string | undefined;
	directionsNote?: string | null | undefined;
	mapUrl?: string | null | undefined;
	upcomingAppointment?: WhatsappUpcomingAppointment | null | undefined;
}

export function getWhatsappTemplateText(
	type: WhatsappTemplateType,
	{ nameHint, clinicName, clinicAddress, clinicTimezone, directionsNote, mapUrl, upcomingAppointment }: WhatsappTemplateContext,
): string {
	const cleanName = nameHint.trim();
	const cleanClinic = clinicName.trim();
	const greeting = cleanName ? `Здравствуйте, ${cleanName}!` : "Здравствуйте!";
	const doctor = upcomingAppointment?.doctorName?.trim() || "";
	const dateLabel = upcomingAppointment
		? upcomingAppointment.isToday
			? "сегодня"
			: upcomingAppointment.isTomorrow
				? "завтра"
				: upcomingAppointment.formattedDate?.trim() || ""
		: "";
	const timeLabel = upcomingAppointment?.formattedTime?.trim() || "";
	const dateStr = dateLabel && timeLabel ? `${dateLabel} в ${timeLabel}` : dateLabel;

	switch (type) {
		case "reminder": {
			const startsAt = upcomingAppointment?.startsAt?.trim() || "";
			if (upcomingAppointment && startsAt && Number.isFinite(Date.parse(startsAt))) {
				return generateAppointmentConfirmationMessage({
					patientName: cleanName,
					doctorName: upcomingAppointment.doctorName ?? undefined,
					appointmentStartsAt: startsAt,
					clinicName: cleanClinic || undefined,
					clinicTimezone,
					templateType: "reminder",
				});
			}
			return `${greeting} Напоминаем о вашем визите ${cleanClinic ? `в ${cleanClinic}` : "в стоматологическую клинику"}. Пожалуйста, приходите за 5–10 минут до начала приёма.`;
		}
		case "confirmation":
			return upcomingAppointment && dateStr
				? `${greeting} Напоминаем: вы записаны ${cleanClinic ? `в ${cleanClinic}` : "в нашу клинику"} на ${dateStr}${doctor ? ` к доктору ${doctor}` : ""}. Пожалуйста, подтвердите визит ответным сообщением ДА или позвоните нам.`
				: `${greeting} Подтверждаем вашу запись ${cleanClinic ? `в ${cleanClinic}` : "в нашу клинику"}. Ждём вас на приём!`;
		case "hygiene":
			return `${greeting} ${cleanClinic ? `Стоматология ${cleanClinic}` : "Наша стоматология"} напоминает: прошло 6 месяцев с вашего последнего визита. Рекомендуем пройти комплексную профессиональную гигиену полости рта (воздушно-абразивная и ультразвуковая чистка). Подобрать для вас удобное время?`;
		case "checkup":
			return `${greeting} Как ваше самочувствие после недавнего лечения ${cleanClinic ? `в ${cleanClinic}` : "в нашей клинике"}? Напоминаем о возможности пройти контрольный осмотр. Если вас что-то беспокоит, напишите нам.`;
		case "xray":
			return `${greeting} Вам назначен диагностический 3D-снимок (КТ / ОПТГ). Исследование занимает 2 минуты, подготовка не требуется. Ждём вас в рентген-кабинете${cleanClinic ? ` ${cleanClinic}` : ""}!`;
		case "treatment_plan":
			return `${greeting} Ваш индивидуальный план лечения и сметы подготовлены доктором. Вы можете ознакомиться с ними ${cleanClinic ? `в клинике ${cleanClinic}` : "в клинике"} или личном кабинете.`;
		case "route": {
			const addr = clinicAddress?.trim() || "";
			const directions = directionsNote?.trim() || "";
			const map = mapUrl?.trim() || "";
			if (!addr && !directions && !map) {
				return `${greeting} Вы записаны ${cleanClinic ? `в клинику ${cleanClinic}` : "в нашу клинику"}. Адрес и схему проезда уточните, пожалуйста, в ответном сообщении — администратор сразу подскажет, как добраться.`;
			}
			const parts: string[] = [
				`${greeting} Маршрут до ${cleanClinic ? `клиники ${cleanClinic}` : "нашей клиники"}${addr ? `: ${addr}` : ""}.`,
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
