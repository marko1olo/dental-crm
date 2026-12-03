import type { QuestStep } from "../trainingTourTypes";

export const SYSTEM_ADMIN_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "sysadmin_workstations",
		stepNumber: 1,
		title: "Паспорта рабочих мест и оборудование",
		badge: "Рабочие места",
		description:
			"Привязывайте ККТ, принтеры и визиографы к конкретному компьютеру клиники в разделе Настройки.",
		clinicalTip:
			"Настройки периферии изолированы по идентификатору рабочего места и не перезаписывают соседние кабинеты.",
		shortcutBadge: "Настройки → Оборудование",
		targetSelector: 'a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "settings",
		actionLabel: "Открыть настройки",
		rewardBadge: "Узлы под контролем",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "sysadmin_secrets_integrations",
		stepNumber: 2,
		title: "Ключи интеграций и проверка связи",
		badge: "Сейф ключей",
		description:
			"Добавляйте токены телефонии, ботов и эквайринга прямо в интерфейсе без правки серверных файлов.",
		clinicalTip:
			"Ключи хранятся в зашифрованном виде и никогда не возвращаются в браузер в открытом виде.",
		shortcutBadge: "Сейф секретов и тесты",
		targetSelector: 'a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#settings"]',
		viewTarget: "settings",
		actionLabel: "Проверить интеграции",
		rewardBadge: "Надёжный контур",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "sysadmin_backups_health",
		stepNumber: 3,
		title: "Резервные копии и диагностика",
		badge: "Бэкапы",
		description:
			"Настройте регулярное резервное копирование базы данных и проверяйте состояние фоновых очередей.",
		clinicalTip:
			"Учебные записи и тестовые сессии не попадают в боевую отчётность.",
		shortcutBadge: "Данные и бэкапы",
		targetSelector: 'a[href="#settings"]',
		fallbackTargetSelector: 'a[href="#settings"]',
		viewTarget: "settings",
		actionLabel: "Открыть бэкапы",
		rewardBadge: "Отказоустойчивость",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
