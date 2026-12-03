import type { QuestStep } from "../trainingTourTypes";

export const LAB_TECHNICIAN_TRACK_STEPS: readonly QuestStep[] = [
	{
		id: "lab_tech_incoming_orders",
		stepNumber: 1,
		title: "Входящие наряды-заказы и расцветка",
		badge: "Наряды ЗТЛ",
		description:
			"Просматривайте новые заказы от врачей: вид конструкции, зубы, цвет по шкале VITA и срок сдачи.",
		clinicalTip:
			"Все наряды сразу привязаны к врачу и сроку примерки в расписании.",
		shortcutBadge: "Раздел Лаборатория",
		targetSelector: 'a[href="#lab"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "lab",
		actionLabel: "Открыть наряды",
		rewardBadge: "Приём заказа",
		arrowDirection: "right",
		actionTrigger: { type: "click" },
	},
	{
		id: "lab_tech_stages_files",
		stepNumber: 2,
		title: "Смена этапов и прикрепление фото или STL",
		badge: "Производство",
		description:
			"Переводите наряд по этапам (моделирование, фрезеровка, примерка) и прикрепляйте фото готовой работы.",
		clinicalTip:
			"Врач сразу видит статус готовности работы без лишних звонков в лабораторию.",
		shortcutBadge: "Карточка наряда",
		targetSelector: 'a[href="#lab"]',
		fallbackTargetSelector: 'a[href="#lab"]',
		viewTarget: "lab",
		actionLabel: "Обновить этап",
		rewardBadge: "Прозрачный статус",
		arrowDirection: "down",
		actionTrigger: { type: "click" },
	},
	{
		id: "lab_tech_delivery",
		stepNumber: 3,
		title: "Передача готовой работы в клинику",
		badge: "Сдача работы",
		description:
			"Отметьте наряд готовым к выдаче, чтобы администратор подтвердил визит пациента на фиксацию.",
		clinicalTip:
			"Стоимость лабораторного этапа автоматически учитывается в актах сверки.",
		shortcutBadge: "Передать в клинику",
		targetSelector: 'a[href="#lab"]',
		fallbackTargetSelector: 'a[href="#shift"]',
		viewTarget: "lab",
		actionLabel: "Завершить наряд",
		rewardBadge: "Срок соблюдён",
		arrowDirection: "left",
		actionTrigger: { type: "click" },
	},
];
