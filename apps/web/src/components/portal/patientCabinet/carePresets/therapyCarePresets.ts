import type { CarePresetData, CareRecommendationItem } from "./careTypes.js";

export const DEFAULT_CARIES_RECOMMENDATIONS: readonly CareRecommendationItem[] = [
	{
		id: "caries_numbness_food",
		icon: "ban",
		title: "Не есть до окончания анестезии (1.5–2 часа)",
		description: "Не ешьте, пока не вернётся чувствительность, чтобы не прикусить щеку или губу.",
		category: "food",
		badgeText: "Первые 2 часа",
	},
	{
		id: "caries_cold_compress",
		icon: "snowflake",
		title: "Холод при дискомфорте",
		description: "При ноющей реакции приложите сухой холод к щеке на 10–15 минут.",
		category: "cold",
	},
	{
		id: "caries_painkiller",
		icon: "pill",
		title: "Обезболивающее по назначению врача",
		description: "При умеренной боли примите обезболивающий препарат, который назначил лечащий врач.",
		category: "meds",
	},
	{
		id: "caries_occlusion_check",
		icon: "scale",
		title: "Проверка прикуса при смыкании",
		description: "Если пломба завышает прикус, обратитесь в клинику для бесплатной пришлифовки.",
		category: "immediate",
		badgeText: "Важно",
	},
];

export const CARIES_CARE_PRESET: CarePresetData = {
	interventionType: "caries",
	typeNameRu: "Лечение кариеса и пломбирование",
	defaultProcedureName: "Лечение кариеса и эстетическая нанокомпозитная реставрация",
	recommendations: DEFAULT_CARIES_RECOMMENDATIONS,
	medications: [
		{
			id: "caries_med_nimesil",
			name: "Обезболивающий препарат (по назначению врача)",
			formRu: "По схеме врача",
			dosageRu: "По назначению лечащего врача",
			frequencyRu: "При боли",
			durationRu: "По назначению врача",
			purposeRu: "Снятие чувствительности после пломбирования",
			icon: "pill",
		},
	],
	warningSigns: [
		"Ощущение завышения прикуса («пломба мешает смыкать зубы»)",
		"Острая самопроизвольная ночная или пульсирующая боль",
	],
	dietaryRules: ["Не принимать пищу до окончания действия анестезии (1.5–2 часа)"],
	hygieneRules: ["Бережная чистка мягкой щеткой без травмирования десны"],
	activityRestrictions: ["Заниматься спортом и обычными делами можно сразу."],
	nextVisitText: "Контрольный профилактический осмотр через 6 месяцев",
};

export const ENDODONTICS_CARE_PRESET: CarePresetData = {
	interventionType: "endodontics",
	typeNameRu: "Эндодонтическое лечение каналов",
	defaultProcedureName: "Механическая и медикаментозная обработка корневых каналов под микроскопом",
	recommendations: [
		{
			id: "endo_numbness",
			icon: "ban",
			title: "Не принимать пищу до отхода анестезии",
			description: "Не ешьте 1,5–2 часа, пока не отойдёт заморозка — иначе легко прикусить щёку или губу.",
			category: "food",
		},
		{
			id: "endo_temp_seal",
			icon: "shield",
			title: "Беречь временную пломбу",
			description: "Не ковырять пломбу зубочистками и не жевать твердую пищу до постоянной реставрации.",
			category: "immediate",
		},
		{
			id: "endo_pain",
			icon: "pill",
			title: "Обезболивающее при накусывании",
			description: "Умеренная боль при накусывании в течение 3–5 дней нормальна. При необходимости примите обезболивающее по назначению врача.",
			category: "meds",
		},
	],
	medications: [
		{
			id: "endo_med_nimesil",
			name: "Обезболивающий препарат (по назначению врача)",
			formRu: "По схеме врача",
			dosageRu: "По назначению лечащего врача",
			frequencyRu: "При боли",
			durationRu: "По назначению врача",
			purposeRu: "Снятие чувствительности после лечения каналов",
			icon: "pill",
		},
	],
	warningSigns: [
		"Выпадение временной пломбы или появление лекарственного привкуса во рту",
		"Отек десны в области корня зуба или пульсирующая нарастающая боль",
	],
	dietaryRules: ["Исключить жевание на причинном зубе до завершения постоянной реставрации"],
	hygieneRules: ["Стандартная гигиена полости рта дважды в день"],
	activityRestrictions: ["Заниматься обычными делами можно сразу."],
	nextVisitText: "Следующий этап лечения или постоянная реставрация через 5–14 дней",
};
