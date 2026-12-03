import type { QuestStep } from "../trainingTourTypes";

export const HEAD_DOCTOR_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "head_doctor_emr_quality",
		stepNumber: 1,
		title: "Контроль медкарт и зубной формулы",
		badge: "Качество ЭМК",
		description:
			"Проверяйте заполненность осмотров, одонтограммы и прикреплённых снимков в карточках приёма.",
		clinicalTip:
			"Все изменения дневников приёма сохраняются с аудитом версий.",
		shortcutBadge: "Карта приёма врача",
		targetSelector: 'a[href="#visit"], [data-tour="odontogram-formula"]',
		fallbackTargetSelector: 'a[href="#patients"]',
		viewTarget: "visit",
		actionLabel: "Открыть приём",
		rewardBadge: "Стандарт ЭМК",
		arrowDirection: "up",
		actionTrigger: { type: "click" },
	},
	{
		id: "head_doctor_treatment_plans",
		stepNumber: 2,
		title: "Контроль комплексных планов лечения",
		badge: "Планы лечения",
		description:
			"Отслеживайте согласованные планы лечения, этапы протезирования и повторные визиты пациентов.",
		clinicalTip:
			"Три сценария плана помогают врачу наглядно согласовать лечение с пациентом.",
		shortcutBadge: "Воронка планов",
		targetSelector: 'a[href="#pipeline"], a[href="#patients"]',
		fallbackTargetSelector: 'a[href="#patients"]',
		viewTarget: "patients",
		actionLabel: "Открыть пациентов",
		rewardBadge: "Контроль планов",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "head_doctor_protocols_pricelist",
		stepNumber: 3,
		title: "Клинические протоколы и прейскурант",
		badge: "Стандарты",
		description:
			"Настраивайте готовые клинические комплексы и шаблоны протоколов для врачей клиники.",
		clinicalTip:
			"Готовые шаблоны экономят до половины времени врача на заполнение карты.",
		shortcutBadge: "Настройки клиники",
		targetSelector: 'a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#visit"]',
		viewTarget: "settings",
		actionLabel: "Открыть настройки",
		rewardBadge: "Единый стандарт",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
