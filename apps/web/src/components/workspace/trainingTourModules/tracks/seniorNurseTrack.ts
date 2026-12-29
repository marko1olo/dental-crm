import type { QuestStep } from "../trainingTourTypes";

export const SENIOR_NURSE_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "senior_nurse_warehouse",
		stepNumber: 1,
		title: "Склад, накладные и контроль остатков",
		badge: "Склад",
		description:
			"Оформляйте приход материалов и следите за позициями с низким остатком для своевременного заказа.",
		clinicalTip:
			"Если материала нет в наличии, приём не остановится — позиция уйдёт в минус и появится в списке к пополнению.",
		shortcutBadge: "Раздел Склад",
		targetSelector: 'a[href="#inventory"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "inventory",
		actionLabel: "Открыть склад",
		rewardBadge: "Порядок на складе",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "senior_nurse_autoclave",
		stepNumber: 2,
		title: "Пакетное ведение журналов автоклавирования",
		badge: "Автоклав",
		description:
			"Фиксируйте закладки и пробы стерилизации пакетом за всю смену вместо поштучного ввода.",
		clinicalTip:
			"Готовый журнал автоклавирования формируется для печати из пакетных записей.",
		shortcutBadge: "Журнал стерилизации",
		targetSelector: 'a[href="#scanner"], a[href="#inventory"]',
		fallbackTargetSelector: 'a[href="#scanner"]',
		viewTarget: "scanner",
		actionLabel: "Открыть журналы",
		rewardBadge: "Чистый журнал",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "senior_nurse_bom_templates",
		stepNumber: 3,
		title: "Техкарты расхода и заявки в лабораторию",
		badge: "Техкарты",
		description:
			"Проверяйте нормы списания расходников по процедурам, чтобы остатки списывались точно по факту приёма.",
		clinicalTip:
			"Настроенная техкарта избавляет ассистентов от ручного списания каждой карпулы.",
		shortcutBadge: "Склад и техкарты",
		targetSelector: 'a[href="#inventory"], a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#inventory"]',
		viewTarget: "inventory",
		actionLabel: "Проверить нормы",
		rewardBadge: "Точный расход",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
