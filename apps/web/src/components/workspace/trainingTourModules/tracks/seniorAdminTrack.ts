import type { QuestStep } from "../trainingTourTypes";

export const SENIOR_ADMIN_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "senior_admin_quick_booking",
		stepNumber: 1,
		title: "Быстрая запись и лист ожидания",
		badge: "Стойка",
		description:
			"Нажмите Ctrl+K для мгновенного поиска пациента или откройте свободный слот в расписании для записи.",
		clinicalTip:
			"Пустые окна закрываются из листа ожидания за пару нажатий.",
		shortcutBadge: "Ctrl+K — быстрый поиск",
		targetSelector: '[data-tour="global-search-input"], #topbar-booking-action-btn',
		fallbackTargetSelector: 'a[href="#schedule"]',
		viewTarget: "schedule",
		actionLabel: "Открыть расписание",
		rewardBadge: "Плотная запись",
		arrowDirection: "down",
		actionTrigger: { type: "keyboard", key: "k", ctrlKey: true },
	},
	{
		id: "senior_admin_cashbox_split",
		stepNumber: 2,
		title: "Смешанная оплата и закрытие смены",
		badge: "Касса",
		description:
			"Принимайте смешанную оплату (наличные, карта, СБП или депозит) и сверяйте итог кассовой смены.",
		clinicalTip:
			"Финансовые показатели общей выручки P&L скрыты согласно правам администратора.",
		shortcutBadge: "F9 — быстрый расчёт",
		targetSelector: '[data-tour="cashier-pay"], a[href="#finance"]',
		fallbackTargetSelector: 'a[href="#finance"]',
		viewTarget: "finance",
		actionLabel: "Открыть кассу",
		rewardBadge: "Ровная смена",
		arrowDirection: "up",
		actionTrigger: { type: "click" },
	},
	{
		id: "senior_admin_shift_schedule",
		stepNumber: 3,
		title: "График смен персонала и кабинетов",
		badge: "Смены",
		description:
			"Управляйте графиком работы стойки, распределением кабинетов и подтверждением завтрашних визитов.",
		clinicalTip:
			"Напоминания пациентам уходят автоматически по заданной каденции.",
		shortcutBadge: "График смен в Настройках",
		targetSelector: 'a[href="#communications"], a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#schedule"]',
		viewTarget: "communications",
		actionLabel: "Открыть коммуникации",
		rewardBadge: "Контроль стойки",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
