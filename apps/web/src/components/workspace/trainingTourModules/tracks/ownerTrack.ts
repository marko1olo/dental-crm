import type { QuestStep } from "../trainingTourTypes";

export const OWNER_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "owner_launch_scale",
		stepNumber: 1,
		title: "Профиль клиники, масштаб и прайс",
		badge: "Запуск",
		description:
			"Настройте масштаб практики (соло-врач, клиника или сеть), реквизиты по ИНН и базовый прейскурант в Настройках.",
		clinicalTip:
			"Любой раздел легко перенастраивается без остановки работы врачей.",
		shortcutBadge: "Настройки → Клиника и прайс",
		targetSelector: 'a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#schedule"]',
		viewTarget: "settings",
		actionLabel: "Открыть настройки",
		rewardBadge: "Профиль готов",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "owner_finance_payroll",
		stepNumber: 2,
		title: "Касса, ставки и финансовый итог",
		badge: "Финансы",
		description:
			"Контролируйте кассовые смены, возвраты, семейные депозиты и расчёт начислений врачей с учётом лаборатории.",
		clinicalTip:
			"Все суммы в системе рассчитываются строго в целых копейках без погрешностей.",
		shortcutBadge: "Раздел Финансы",
		targetSelector: 'a[href="#finance"], a[href="#analytics"]',
		fallbackTargetSelector: 'a[href="#finance"]',
		viewTarget: "finance",
		actionLabel: "Открыть финансы",
		rewardBadge: "Прозрачный учёт",
		arrowDirection: "up",
		actionTrigger: { type: "click" },
	},
	{
		id: "owner_backup_security",
		stepNumber: 3,
		title: "Резервные копии и права команды",
		badge: "Безопасность",
		description:
			"Проверьте расписание резервного копирования и разграничение ролей сотрудников в разделе Настройки.",
		clinicalTip:
			"Полный архив клиники шифруется и восстанавливается без потери учётных записей.",
		shortcutBadge: "Раздел Настройки",
		targetSelector: 'a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "settings",
		actionLabel: "Перейти в настройки",
		rewardBadge: "Защита данных",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
