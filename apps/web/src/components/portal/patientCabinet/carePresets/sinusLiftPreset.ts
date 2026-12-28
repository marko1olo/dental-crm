import type { CarePresetData } from "./careTypes.js";

export const SINUS_LIFT_CARE_PRESET: CarePresetData = {
	interventionType: "sinus_lift",
	typeNameRu: "Синус-лифтинг и костная пластика",
	defaultProcedureName: "Открытый/закрытый синус-лифтинг с костной аугментацией",
	recommendations: [
		{
			id: "sl_no_blow",
			icon: "ban",
			title: "НЕ СМОРКАТЬСЯ 14 дней",
			description: "Не сморкайтесь, чихайте с открытым ртом, не надувайте щёки и не пейте через трубочку — давление может повредить пазуху.",
			category: "restrictions",
			isUrgent: true,
			badgeText: "14 дней",
		},
		{
			id: "sl_cold",
			icon: "snowflake",
			title: "Прикладывать холод к щеке",
			description: "Холод по 15 минут с перерывами 30 минут в течение первых суток.",
			category: "cold",
		},
		{
			id: "sl_nasal_drops",
			icon: "droplet",
			title: "Сосудосуживающие капли в нос",
			description: "Закапывать капли в нос на стороне операции для сохранения соустья гайморовой пазухи.",
			category: "meds",
		},
	],
	medications: [
		{
			id: "sl_med_amoxi",
			name: "Антибиотик (по назначению врача)",
			formRu: "Таблетки",
			dosageRu: "По схеме лечащего врача",
			frequencyRu: "По назначению",
			durationRu: "По назначению врача",
			purposeRu: "Профилактика бактериального инфицирования костного графта",
			icon: "pill",
			isImportant: true,
		},
		{
			id: "sl_med_nazivin",
			name: "Сосудосуживающие капли в нос (по назначению врача)",
			formRu: "Капли в нос",
			dosageRu: "По схеме лечащего врача",
			frequencyRu: "По назначению",
			durationRu: "До 5 дней (по назначению врача)",
			purposeRu: "Снятие отёка слизистой и дренаж пазухи",
			icon: "droplet",
			isImportant: true,
		},
	],
	warningSigns: [
		"Обильные кровянистые или гнойные выделения из носа",
		"Температура выше 38°C и нарастающая пульсирующая боль в подглазничной области",
	],
	dietaryRules: ["Исключить горячую, острую пищу и напитки через трубочку"],
	hygieneRules: ["Ротовые ванночки с хлоргексидином 0.05% со 2-х суток без активного полоскания"],
	activityRestrictions: ["На 14–21 день отложите авиаперелеты, дайвинг и тяжёлый спорт."],
	nextVisitText: "Контрольный осмотр и снятие швов через 10–14 дней",
};
