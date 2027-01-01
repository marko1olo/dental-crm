import React from "react";
import {
	Building2,
	Network,
	Stethoscope,
} from "lucide-react";
import { CLINIC_PROFILE_ARCHETYPES } from "../../../lib/clinicProfileCatalog";

export type SovereignPresetId = "solo_doctor" | "standard_clinic" | "network_center";

export interface SovereignPresetDefinition {
	id: SovereignPresetId;
	title: string;
	mobileLabel: string;
	subtitle: string;
	badge: string;
	badgeClass: string;
	icon: React.ComponentType<{ size?: number; className?: string }>;
	chairsCountText: string;
	recommendationText: string;
	features: string[];
	excludedFeatures?: string[];
}

export const SOVEREIGN_PRESETS: readonly SovereignPresetDefinition[] = [
	{
		id: "solo_doctor",
		title: CLINIC_PROFILE_ARCHETYPES.solo_doctor.title,
		mobileLabel: CLINIC_PROFILE_ARCHETYPES.solo_doctor.mobileLabel,
		subtitle: CLINIC_PROFILE_ARCHETYPES.solo_doctor.subtitle,
		badge: CLINIC_PROFILE_ARCHETYPES.solo_doctor.badge,
		badgeClass: "badge-solo",
		icon: Stethoscope,
		chairsCountText: CLINIC_PROFILE_ARCHETYPES.solo_doctor.chairsRangeLabel,
		recommendationText: CLINIC_PROFILE_ARCHETYPES.solo_doctor.recommendationText,
		features: [
			"Расписание, карта пациента и зубная формула",
			"Шаблон нормы «Соматически здоров» в начале осмотра",
			"Оплата и чеки настраиваются отдельно от размера клиники",
			"Учёт остатков без остановки приёма",
			"Лишние разделы команды и филиалов скрыты",
		],
		excludedFeatures: [
			"Без обязательного ассистента и администратора",
			"Без очередей контакт-центра",
		],
	},
	{
		id: "standard_clinic",
		title: CLINIC_PROFILE_ARCHETYPES.standard_clinic.title,
		mobileLabel: CLINIC_PROFILE_ARCHETYPES.standard_clinic.mobileLabel,
		subtitle: CLINIC_PROFILE_ARCHETYPES.standard_clinic.subtitle,
		badge: CLINIC_PROFILE_ARCHETYPES.standard_clinic.badge,
		badgeClass: "badge-standard",
		icon: Building2,
		chairsCountText: CLINIC_PROFILE_ARCHETYPES.standard_clinic.chairsRangeLabel,
		recommendationText: CLINIC_PROFILE_ARCHETYPES.standard_clinic.recommendationText,
		features: [
			"Расписание по креслам и врачам с гибким шагом",
			"Отдельные права для администратора, врача и ассистента",
			"Касса, смешанная оплата и кассовые чеки",
			"Журналы стерилизации с пакетным закрытием",
			"Работа со снимками визиографа и 2D-рентгеном",
		],
		excludedFeatures: [
			"Без управления несколькими филиалами",
		],
	},
	{
		id: "network_center",
		title: CLINIC_PROFILE_ARCHETYPES.network_center.title,
		mobileLabel: CLINIC_PROFILE_ARCHETYPES.network_center.mobileLabel,
		subtitle: CLINIC_PROFILE_ARCHETYPES.network_center.subtitle,
		badge: CLINIC_PROFILE_ARCHETYPES.network_center.badge,
		badgeClass: "badge-network",
		icon: Network,
		chairsCountText: CLINIC_PROFILE_ARCHETYPES.network_center.chairsRangeLabel,
		recommendationText: CLINIC_PROFILE_ARCHETYPES.network_center.recommendationText,
		features: [
			"Раздельный учёт по филиалам и общий контакт-центр",
			"Складской учёт материалов и партий",
			"Зуботехническая лаборатория и наряд-заказы",
			"Снимки КТ, КЛКТ и архив исследований",
			"Электронные медкарты и программы страхования (ДМС)",
		],
	},
];
