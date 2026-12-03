import type { QuestStep } from "../trainingTourTypes";

export const DOCTOR_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "doctor_my_shift",
		stepNumber: 1,
		title: "Мои приёмы на смену",
		badge: "Расписание",
		description:
			"Откройте сетку расписания и выберите пациента из списка на сегодня. Карточка визита открывается без лишних переходов.",
		clinicalTip:
			"Свои записи и очереди отображаются сразу при входе в рабочее место.",
		shortcutBadge: "Enter — открыть приём пациента",
		targetSelector: '[data-tour="schedule-booking"], a[href="#schedule"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "schedule",
		actionLabel: "Открыть расписание",
		rewardBadge: "Старт смены",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "doctor_odontogram_batch",
		stepNumber: 2,
		title: "Зубная формула и быстрая норма",
		badge: "Одонтограмма",
		description:
			"Отметьте физиологическую норму клавишами Shift+N, а для патологий выделите зубы и примените статус одним действием.",
		clinicalTip:
			"По умолчанию фиксируются только реальные изменения, без ручного прокликивания здоровых зубов.",
		shortcutBadge: "Shift+N — норма формулы",
		targetSelector: '[data-tour="odontogram-formula"], [data-tour="autonorm-btn"]',
		fallbackTargetSelector: 'a[href="#visit"]',
		viewTarget: "visit",
		actionLabel: "Перейти к формуле",
		rewardBadge: "Точный осмотр",
		arrowDirection: "up",
		actionTrigger: { type: "keyboard", key: "N", shiftKey: true },
	},
	{
		id: "doctor_diary_voice",
		stepNumber: 3,
		title: "Голосовой дневник и смета приёма",
		badge: "Дневник приёма",
		description:
			"Продиктуйте жалобы и лечение или примените готовый протокол. Черновик сохраняется автоматически (Ctrl+S), а смета передаётся в кассу.",
		clinicalTip:
			"Списание расходников по техкарте идёт тихо в фоне и не прерывает приём.",
		shortcutBadge: "Ctrl+S — сохранить дневник",
		targetSelector: '[data-tour="visit-diary"], [data-tour="diary-preset"]',
		fallbackTargetSelector: 'a[href="#visit"]',
		viewTarget: "visit",
		actionLabel: "Открыть дневник",
		rewardBadge: "Чистая карта",
		arrowDirection: "left",
		actionTrigger: { type: "keyboard", key: "s", ctrlKey: true },
	},
];
