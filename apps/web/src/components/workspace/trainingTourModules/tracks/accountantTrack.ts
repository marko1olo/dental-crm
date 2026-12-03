import type { QuestStep } from "../trainingTourTypes";

export const ACCOUNTANT_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "accountant_cash_shifts",
		stepNumber: 1,
		title: "Кассовые смены и сверка терминалов",
		badge: "Касса",
		description:
			"Сверяйте открытые и закрытые кассовые смены, безналичные возвраты и расчёты по СБП.",
		clinicalTip:
			"Безналичные возвраты учитываются отдельно от наличного ящика кассы.",
		shortcutBadge: "Раздел Финансы",
		targetSelector: 'a[href="#finance"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "finance",
		actionLabel: "Открыть финансы",
		rewardBadge: "Сверка кассы",
		arrowDirection: "up",
		actionTrigger: { type: "click" },
	},
	{
		id: "accountant_payroll_ledger",
		stepNumber: 2,
		title: "Табель начислений врачей",
		badge: "Зарплата",
		description:
			"Рассчитывайте выплаты врачам с учётом скидок, авансов, вычета лаборатории и переноса остатков.",
		clinicalTip:
			"Перенос отрицательного сальдо и распределение скидок считаются автоматически.",
		shortcutBadge: "Ведомость начислений",
		targetSelector: 'a[href="#finance"], a[href="#analytics"]',
		fallbackTargetSelector: 'a[href="#finance"]',
		viewTarget: "finance",
		actionLabel: "Открыть расчёты",
		rewardBadge: "Точный табель",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "accountant_1c_ndfl_dms",
		stepNumber: 3,
		title: "Выгрузка 1С, реестры ДМС и справки НДФЛ",
		badge: "Отчётность",
		description:
			"Формируйте реестры счетов для страховых компаний, выгрузку в 1С и налоговые справки для пациентов.",
		clinicalTip:
			"Учебные тестовые записи автоматически исключены из всех отчётов и справок.",
		shortcutBadge: "Документы и отчёты",
		targetSelector: 'a[href="#documents"], a[href="#finance"]',
		fallbackTargetSelector: 'a[href="#documents"]',
		viewTarget: "documents",
		actionLabel: "Открыть документы",
		rewardBadge: "Чистые отчёты",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
