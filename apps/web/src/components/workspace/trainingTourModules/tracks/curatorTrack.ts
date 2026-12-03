import type { QuestStep } from "../trainingTourTypes";

export const CURATOR_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "curator_pipeline_funnel",
		stepNumber: 1,
		title: "Воронка согласования планов лечения",
		badge: "Сопровождение",
		description:
			"Отслеживайте планы лечения по этапам согласования и держите в фокусе пациентов, ожидающих решения.",
		clinicalTip:
			"Задачи сопровождения помогают не терять незавершённые комплексные планы.",
		shortcutBadge: "Раздел Планы лечения",
		targetSelector: 'a[href="#pipeline"], a[href="#patients"]',
		fallbackTargetSelector: 'a[href="#patients"]',
		viewTarget: "pipeline",
		actionLabel: "Открыть воронку",
		rewardBadge: "Фокус на планах",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "curator_three_tiers",
		stepNumber: 2,
		title: "Презентация вариантов Эконом, Оптимум и Премиум",
		badge: "Презентация",
		description:
			"Показывайте пациенту понятное сравнение трёх вариантов лечения со сроками и графиком рассрочки.",
		clinicalTip:
			"Наглядное сравнение вариантов повышает доверие и упрощает выбор для пациента.",
		shortcutBadge: "Карточка плана лечения",
		targetSelector: 'a[href="#patients"], a[href="#visit"]',
		fallbackTargetSelector: 'a[href="#patients"]',
		viewTarget: "patients",
		actionLabel: "Открыть картотеку",
		rewardBadge: "Понятная смета",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "curator_communications",
		stepNumber: 3,
		title: "Задачи сопровождения и переписка",
		badge: "Диалоги",
		description:
			"Направляйте пациенту смету, памятку и напоминания о следующем этапе в удобном мессенджере.",
		clinicalTip:
			"Все согласования и сообщения фиксируются в истории обращений пациента.",
		shortcutBadge: "Раздел Коммуникации",
		targetSelector: 'a[href="#communications"]',
		fallbackTargetSelector: 'a[href="#patients"]',
		viewTarget: "communications",
		actionLabel: "Открыть чаты",
		rewardBadge: "Связь с пациентом",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
