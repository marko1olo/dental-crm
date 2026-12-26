import type { CarePresetData } from "./careTypes.js";

export const IMPLANTATION_CARE_PRESET: CarePresetData = {
	interventionType: "implantation",
	typeNameRu: "Дентальная имплантация",
	defaultProcedureName: "Установка дентального имплантата с заглушкой / формирователем десны",
	recommendations: [
		{
			id: "imp_cold",
			icon: "snowflake",
			title: "Прикладывать холод к щеке",
			description: "В первые сутки прикладывайте сухой холод через ткань по 15 минут с перерывами 15–20 минут.",
			category: "cold",
		},
		{
			id: "imp_no_chew",
			icon: "ban",
			title: "Не жевать на стороне имплантации",
			description: "Жуйте на другой стороне, пока имплантат приживается.",
			category: "food",
		},
		{
			id: "imp_antiseptic",
			icon: "cup",
			title: "Антисептические ротовые ванночки",
			description: "Ванночки с Хлоргексидином 0.05% со 2-х суток 3 раза в день после еды.",
			category: "hygiene",
		},
	],
	medications: [
		{
			id: "imp_med_amoxi",
			name: "Антибиотик (по назначению врача)",
			formRu: "Таблетки",
			dosageRu: "По схеме лечащего врача",
			frequencyRu: "По назначению",
			durationRu: "По назначению врача",
			purposeRu: "Профилактика воспаления в зоне приживления имплантата",
			icon: "pill",
			isImportant: true,
		},
		{
			id: "imp_med_nimesil",
			name: "Обезболивающий препарат (по назначению врача)",
			formRu: "По схеме врача",
			dosageRu: "По назначению лечащего врача",
			frequencyRu: "При болях",
			durationRu: "По назначению врача",
			purposeRu: "Обезболивание и уменьшение отёка",
			icon: "pill",
		},
	],
	warningSigns: [
		"Непрекращающееся кровотечение из зоны швов более 2 часов",
		"Подвижность формирователя десны или острая распирающая боль на 4–5 день",
	],
	dietaryRules: ["Мягкая теплая пища, исключить твердые и волокнистые продукты на 14 дней"],
	hygieneRules: ["Зубы чистить аккуратно, обходя швы; со 2-го дня ротовые ванночки Хлоргексидина"],
	activityRestrictions: ["На 7–10 дней отложите баню, сауну, тяжёлый спорт и переохлаждение — они усиливают отёк."],
	nextVisitText: "Контрольный осмотр и снятие швов через 10–14 дней",
};
