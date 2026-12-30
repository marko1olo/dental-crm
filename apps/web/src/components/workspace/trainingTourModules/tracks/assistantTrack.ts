import type { QuestStep } from "../trainingTourTypes";

export const ASSISTANT_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "assistant_cabinet_queue",
		stepNumber: 1,
		title: "Очередь пациентов моего кабинета",
		badge: "Кабинет",
		description:
			"Следите за приходом пациентов в расписании кабинета и отмечайте готовность кресла к следующему приёму.",
		clinicalTip:
			"Персональные данные пациентов маскируются в соответствии с уровнем доступа ассистента.",
		shortcutBadge: "Клик по слоту — статус готовности",
		targetSelector: '[data-tour="schedule-slot"], a[href="#schedule"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "schedule",
		actionLabel: "Открыть расписание",
		rewardBadge: "Ритм кабинета",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "assistant_photo_imaging",
		stepNumber: 2,
		title: "Фотопротокол и прикрепление снимка",
		badge: "Диагностика",
		description:
			"Загружайте снимки визиографа и фотопротокол прямо в текущий визит пациента для врача.",
		clinicalTip:
			"Снимки автоматически привязываются к активной карте пациента без ручного поиска папок.",
		shortcutBadge: "F7 — быстрый снимок",
		targetSelector: '[data-tour="imaging-nav"], a[href="#imaging"]',
		fallbackTargetSelector: 'a[href="#visit"]',
		viewTarget: "imaging",
		actionLabel: "Открыть снимки",
		rewardBadge: "Готовые снимки",
		arrowDirection: "right",
		actionTrigger: { type: "keyboard", key: "F7" },
	},
	{
		id: "assistant_sterilization_batch",
		stepNumber: 3,
		title: "Пакетное закрытие стерилизации смены",
		badge: "Стерилизация",
		description:
			"В конце смены откройте журнал автоклавирования и закройте циклы стерилизации пакетом.",
		clinicalTip:
			"Журналы стерилизации заполняются партиями на смену — без поштучного учёта у кресла.",
		shortcutBadge: "Пакетный ввод смены",
		targetSelector: 'a[href="#scanner"], a[href="#inventory"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "scanner",
		actionLabel: "Открыть журналы",
		rewardBadge: "Чистый цикл",
		arrowDirection: "up",
		actionTrigger: { type: "click" },
	},
];
