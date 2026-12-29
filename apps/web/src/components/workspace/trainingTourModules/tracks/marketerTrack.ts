import type { QuestStep } from "../trainingTourTypes";

export const MARKETER_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "marketer_leads_sources",
		stepNumber: 1,
		title: "Воронка обращений и источники записи",
		badge: "Лиды",
		description:
			"Анализируйте входящие заявки с сайта, коллтрекинга и мессенджеров в воронке обращений.",
		clinicalTip:
			"Доступ маркетолога ограничен аналитикой и коммуникациями без раскрытия врачебной тайны.",
		shortcutBadge: "Раздел Обращения",
		targetSelector: 'a[href="#leads"], a[href="#marketing"]',
		fallbackTargetSelector: 'a[href="#marketing"]',
		viewTarget: "leads",
		actionLabel: "Открыть обращения",
		rewardBadge: "Учёт каналов",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "marketer_campaigns_recalls",
		stepNumber: 2,
		title: "Возвратные визиты, рассылки и сбор отзывов",
		badge: "Маркетинг",
		description:
			"Настраивайте сценарии приглашений на профилактическую гигиену, акции и запросы отзывов после визита.",
		clinicalTip:
			"Отправка маркетинговых сообщений проверяет наличие согласия пациента автоматически.",
		shortcutBadge: "Раздел Маркетинг",
		targetSelector: 'a[href="#marketing"], a[href="#communications"]',
		fallbackTargetSelector: 'a[href="#communications"]',
		viewTarget: "marketing",
		actionLabel: "Открыть маркетинг",
		rewardBadge: "Возвратность",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "marketer_analytics_conversion",
		stepNumber: 3,
		title: "Конверсия каналов и аналитика",
		badge: "Аналитика",
		description:
			"Сравнивайте стоимость привлечения и доходимость пациентов по каждому рекламному источнику.",
		clinicalTip:
			"Учебные тестовые карточки не искажают показатели конверсии и выручки.",
		shortcutBadge: "Раздел Аналитика",
		targetSelector: 'a[href="#analytics"]',
		fallbackTargetSelector: 'a[href="#marketing"]',
		viewTarget: "analytics",
		actionLabel: "Открыть аналитику",
		rewardBadge: "Окупаемость каналов",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
