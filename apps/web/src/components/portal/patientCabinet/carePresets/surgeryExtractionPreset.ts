import type { CarePresetData } from "./careTypes.js";

export const EXTRACTION_CARE_PRESET: CarePresetData = {
	interventionType: "extraction",
	typeNameRu: "Хирургическое удаление зуба",
	defaultProcedureName: "Атравматичное удаление зуба с сохранением объема лунки",
	recommendations: [
		{
			id: "ext_gauze",
			icon: "droplet",
			title: "Удалить марлевый тампон через 20 минут",
			description: "Через 20 минут аккуратно достаньте тампон — дольше держать его не нужно.",
			category: "immediate",
			badgeText: "20 мин",
		},
		{
			id: "ext_no_rinse",
			icon: "ban",
			title: "НЕ ПОЛОСКАТЬ рот 24 часа",
			description: "Так можно вымыть кровяной сгусток, который закрывает лунку. Если нужно убрать остатки еды, просто подержите воду во рту и аккуратно сплюньте.",
			category: "restrictions",
			isUrgent: true,
			badgeText: "Критично",
		},
		{
			id: "ext_cold_pack",
			icon: "snowflake",
			title: "Прикладывать холод в первые сутки",
			description: "Сухой лед через полотенце к щеке: 15 минут холод, 20 минут перерыв.",
			category: "cold",
		},
		{
			id: "ext_no_heat",
			icon: "flame",
			title: "Исключить тепловые процедуры и спорт",
			description: "На 3 дня отложите горячую ванну, баню, сауну и тяжёлый спорт.",
			category: "restrictions",
		},
	],
	medications: [
		{
			id: "ext_med_nimesil",
			name: "Обезболивающий препарат (по назначению врача)",
			formRu: "По схеме врача",
			dosageRu: "По назначению лечащего врача",
			frequencyRu: "При болях",
			durationRu: "По назначению врача",
			purposeRu: "Обезболивание и уменьшение отёка",
			icon: "pill",
			isImportant: true,
		},
	],
	warningSigns: [
		"Неостанавливающееся кровотечение из лунки более 2 часов",
		"Нарастающий отек щеки на 3–4 сутки, температура выше 38°C",
	],
	dietaryRules: ["Мягкая, негорячая пища на противоположной стороне 3 дня"],
	hygieneRules: ["Чистить зубы без затрагивания зоны удаленного зуба, ванночки хлоргексидина со 2-х суток"],
	activityRestrictions: ["На 3–5 дней отложите спорт, баню, сауну и горячие ванны"],
	nextVisitText: "Осмотр лунки и снятие швов через 7–10 дней",
};
