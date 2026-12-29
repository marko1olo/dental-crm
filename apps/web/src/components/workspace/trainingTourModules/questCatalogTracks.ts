import type { QuestTrack, QuestTrackId } from "./trainingTourTypes";
import { SOLO_DOCTOR_TRACK_STEPS } from "./tracks/soloDoctorTrack";
import { DOCTOR_TRACK_STEPS } from "./tracks/doctorTrack";
import { ASSISTANT_TRACK_STEPS } from "./tracks/assistantTrack";
import { RECEPTION_ADMIN_TRACK_STEPS } from "./tracks/receptionAdminTrack";
import { SENIOR_ADMIN_TRACK_STEPS } from "./tracks/seniorAdminTrack";
import { OWNER_TRACK_STEPS } from "./tracks/ownerTrack";
import { HEAD_DOCTOR_TRACK_STEPS } from "./tracks/headDoctorTrack";
import { ACCOUNTANT_TRACK_STEPS } from "./tracks/accountantTrack";
import { CURATOR_TRACK_STEPS } from "./tracks/curatorTrack";
import { MARKETER_TRACK_STEPS } from "./tracks/marketerTrack";
import { LAB_TECHNICIAN_TRACK_STEPS } from "./tracks/labTechnicianTrack";
import { SENIOR_NURSE_TRACK_STEPS } from "./tracks/seniorNurseTrack";
import { SYSTEM_ADMIN_TRACK_STEPS } from "./tracks/systemAdminTrack";
import { IMAGING_DIAGNOSTICS_TRACK_STEPS } from "./tracks/imagingDiagnosticsTrack";

export {
	SOLO_DOCTOR_TRACK_STEPS,
	DOCTOR_TRACK_STEPS,
	ASSISTANT_TRACK_STEPS,
	RECEPTION_ADMIN_TRACK_STEPS,
	SENIOR_ADMIN_TRACK_STEPS,
	OWNER_TRACK_STEPS,
	HEAD_DOCTOR_TRACK_STEPS,
	ACCOUNTANT_TRACK_STEPS,
	CURATOR_TRACK_STEPS,
	MARKETER_TRACK_STEPS,
	LAB_TECHNICIAN_TRACK_STEPS,
	SENIOR_NURSE_TRACK_STEPS,
	SYSTEM_ADMIN_TRACK_STEPS,
	IMAGING_DIAGNOSTICS_TRACK_STEPS,
};

export const CLINICAL_QUEST_TRACKS: readonly QuestTrack[] = [
	{
		id: "solo_doctor",
		title: "Быстрый старт соло-врача",
		shortTitle: "Соло-врач",
		description: "4 ключевые операции за креслом: расписание, зубная формула, медицинская карта и касса.",
		roleBadge: "Соло-врач",
		estimatedMinutes: 2,
		steps: SOLO_DOCTOR_TRACK_STEPS,
	},
	{
		id: "doctor",
		title: "Врач-клиницист",
		shortTitle: "Врач",
		description: "Быстрая работа за креслом: поток пациентов, одонтограмма и голосовой дневник.",
		roleBadge: "Врач",
		estimatedMinutes: 1,
		steps: DOCTOR_TRACK_STEPS,
	},
	{
		id: "assistant",
		title: "Ассистент врача",
		shortTitle: "Ассистент",
		description: "Очередь кабинета, фотопротокол и пакетное закрытие стерилизации.",
		roleBadge: "Ассистент",
		estimatedMinutes: 1,
		steps: ASSISTANT_TRACK_STEPS,
	},
	{
		id: "reception_admin",
		title: "Регистратура и администратор",
		shortTitle: "Регистратура",
		description: "Быстрый приём первичных пациентов: быстрый поиск, бронь времени, договор и чек.",
		roleBadge: "Регистратор",
		estimatedMinutes: 2,
		steps: RECEPTION_ADMIN_TRACK_STEPS,
	},
	{
		id: "senior_admin",
		title: "Старший администратор",
		shortTitle: "Ст. админ",
		description: "Запись из листа ожидания, сплит-оплата и расписание смен персонала.",
		roleBadge: "Старший админ",
		estimatedMinutes: 1,
		steps: SENIOR_ADMIN_TRACK_STEPS,
	},
	{
		id: "owner",
		title: "Владелец и директор клиники",
		shortTitle: "Владелец",
		description: "Масштаб клиники, контроль финансов, резервное копирование и права.",
		roleBadge: "Владелец",
		estimatedMinutes: 1,
		steps: OWNER_TRACK_STEPS,
	},
	{
		id: "head_doctor",
		title: "Главный врач",
		shortTitle: "Главврач",
		description: "Контроль качества медкарт, планов лечения и клинических стандартов.",
		roleBadge: "Главный врач",
		estimatedMinutes: 1,
		steps: HEAD_DOCTOR_TRACK_STEPS,
	},
	{
		id: "accountant",
		title: "Бухгалтер и финансист",
		shortTitle: "Бухгалтер",
		description: "Кассовые смены, начисления врачей, 1С, ДМС и справки НДФЛ.",
		roleBadge: "Бухгалтер",
		estimatedMinutes: 1,
		steps: ACCOUNTANT_TRACK_STEPS,
	},
	{
		id: "curator",
		title: "Куратор лечения",
		shortTitle: "Куратор",
		description: "Воронка планов лечения, презентация 3 вариантов сметы и сопровождение.",
		roleBadge: "Куратор",
		estimatedMinutes: 1,
		steps: CURATOR_TRACK_STEPS,
	},
	{
		id: "marketer",
		title: "Маркетолог клиники",
		shortTitle: "Маркетолог",
		description: "Аналитика обращений, каналы записи, рассылки и сбор отзывов.",
		roleBadge: "Маркетолог",
		estimatedMinutes: 1,
		steps: MARKETER_TRACK_STEPS,
	},
	{
		id: "lab_technician",
		title: "Зубной техник",
		shortTitle: "Зубной техник",
		description: "Наряды лаборатории, этапы изготовления и передача готовых работ.",
		roleBadge: "Лаборатория",
		estimatedMinutes: 1,
		steps: LAB_TECHNICIAN_TRACK_STEPS,
	},
	{
		id: "senior_nurse",
		title: "Старшая медсестра",
		shortTitle: "Старшая м/с",
		description: "Остатки склада, пакетный журнал автоклавирования и техкарты расхода.",
		roleBadge: "Старшая медсестра",
		estimatedMinutes: 1,
		steps: SENIOR_NURSE_TRACK_STEPS,
	},
	{
		id: "system_admin",
		title: "Системный администратор",
		shortTitle: "Сисадмин",
		description: "Паспорта ПК и оборудования, сейф ключей интеграций и бэкапы.",
		roleBadge: "Сисадмин",
		estimatedMinutes: 1,
		steps: SYSTEM_ADMIN_TRACK_STEPS,
	},
	{
		id: "imaging_diagnostics",
		title: "Рентген, КТ и диагностика",
		shortTitle: "КТ и рентген",
		description: "Работа с визиографом, 3D томографией MPR и точные замеры костного гребня.",
		roleBadge: "Диагностика",
		estimatedMinutes: 2,
		steps: IMAGING_DIAGNOSTICS_TRACK_STEPS,
	},
];

export function resolveQuestTrackForRole(
	role: string | null | undefined,
	clinicMode?: string | null,
): QuestTrackId {
	const normalized = role?.trim().toLowerCase() || "solo_doctor";
	switch (normalized) {
		case "solo_doctor":
			return "solo_doctor";
		case "doctor":
			return clinicMode === "solo_doctor" ? "solo_doctor" : "doctor";
		case "assistant":
			return "assistant";
		case "registrar":
		case "receptionist":
		case "administrator":
		case "reception_admin":
			return "reception_admin";
		case "senior_admin":
		case "admin":
		case "manager":
			return "senior_admin";
		case "owner":
		case "director":
			return "owner";
		case "head_doctor":
		case "chief_doctor":
			return "head_doctor";
		case "accountant":
		case "financier":
		case "finance":
		case "bookkeeper":
			return "accountant";
		case "curator":
			return "curator";
		case "marketer":
		case "marketing":
		case "smm":
			return "marketer";
		case "lab_technician":
		case "dental_technician":
		case "technician":
		case "ztl":
			return "lab_technician";
		case "call_center":
		case "call_center_operator":
			return "reception_admin";
		case "senior_nurse":
			return "senior_nurse";
		case "system_admin":
			return "system_admin";
		case "imaging_diagnostics":
			return "imaging_diagnostics";
		default:
			return "solo_doctor";
	}
}
