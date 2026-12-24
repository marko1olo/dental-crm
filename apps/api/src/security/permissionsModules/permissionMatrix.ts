/**
 * permissionMatrix.ts — матрица прав доступа и ролей DENTE CRM.
 *
 * Принципы:
 *  • список прав закрытый — опечатка в имени права не компилируется;
 *  • неизвестная роль не получает ничего (fail closed), а не «всё»;
 *  • право выдаётся ролям явно, наследования нет: цепочки вроде
 *    «owner наследует admin наследует doctor» скрывают, кто что реально может.
 */

export const PERMISSIONS = [
	// Расписание и приёмы
	"schedule.read",
	"schedule.write",
	// Карточки пациентов
	"patients.read",
	"patients.write",
	// Медицинская документация: осмотры, дневники, планы лечения
	"clinical.read",
	"clinical.write",
	// Деньги: оплаты, касса, семейный кошелёк, возвраты
	"finance.read",
	"finance.write",
	// Отчёты и аналитика
	"analytics.read",
	"analytics.pnl",
	"analytics.fraud_audit",
	/*
	 * Зарплата: выплаты врачам, ставки, удержания за материалы.
	 *
	 * ЗАЧЕМ ОТДЕЛЬНОЕ ПРАВО, А НЕ analytics.read. Выплаты нельзя вешать на
	 * аналитику: analytics.read выдан administrator (ресепшен) и НЕ выдан doctor.
	 * На этом праве администратор смены увидел бы зарплаты всех врачей клиники, а
	 * сам врач не увидел бы даже свою. Это ровно наоборот к тому, как зарплата
	 * устроена в клинике.
	 *
	 * payroll.read — выплаты всех врачей клиники. payroll.read.own — только свои
	 * строки, фильтр по doctor_user_id ставится на СЕРВЕРЕ, а не в интерфейсе.
	 */
	"payroll.read",
	"payroll.read.own",
	// Склад и лаборатория
	"inventory.read",
	"inventory.write",
	// Настройки клиники, интеграции, сотрудники
	"settings.read",
	"settings.write",
	// Выгрузка медицинских документов в ЕГИСЗ
	"egisz.submit",
	// Переписка с пациентами: шаблоны, очередь отправки, согласия, рассылки.
	// Отдельно от patients.*: смотреть карточку и рассылать сообщения — разные
	// полномочия, и цена ошибки в рассылке измеряется в штрафах ФАС.
	"communications.read",
	"communications.write",
	// Управление ИИ-ассистентом и контекстом интерфейса (Мандат 8e)
	"agent.read",
	"agent.write",
	// Доступ к рабочей станции врача (томографы, визиографы, файлы)
	"workstation.read",
	"workstation.write",
	// Системное администрирование и крипто-сейф секретов интеграций (S1-B)
	"system.it_admin",
	"system.secrets.read",
	"system.secrets.write",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL: Permission[] = [...PERMISSIONS];

/**
 * Матрица прав. Роли берутся из users.role — в базе сейчас встречаются
 * owner, administrator, doctor, assistant; admin и manager объявлены в
 * StaffRole и поддержаны здесь же.
 */
export const ROLE_PERMISSIONS: Record<string, readonly Permission[]> = {
	owner: ALL,
	// Легаси-администратор клиники: операционный доступ, но без P&L и без ИТ-админа/сейфа секретов (S1-B).
	admin: ALL.filter(
		(perm) =>
			perm !== "analytics.read" &&
			perm !== "analytics.pnl" &&
			perm !== "analytics.fraud_audit" &&
			perm !== "system.it_admin" &&
			perm !== "system.secrets.read" &&
			perm !== "system.secrets.write",
	),

	// Главный врач: клинический надзор, ЭМК, протоколы, ЕГИСЗ, аудит качества, расписание
	head_doctor: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"clinical.write",
		"finance.read",
		"analytics.read",
		"analytics.pnl",
		"analytics.fraud_audit",
		"payroll.read",
		"payroll.read.own",
		"inventory.read",
		"inventory.write",
		"settings.read",
		"egisz.submit",
		"communications.read",
		"communications.write",
		"agent.read",
		"agent.write",
		"workstation.read",
		"workstation.write",
		"system.it_admin",
	],

	// Управляющий: всё, кроме врачебной документации и выгрузки в ЕГИСЗ.
	manager: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"finance.read",
		"finance.write",
		"analytics.read",
		"analytics.pnl",
		"analytics.fraud_audit",
		// Управляющий считает зарплату врачей — это его работа.
		"payroll.read",
		"inventory.read",
		"inventory.write",
		"settings.read",
		"communications.read",
		"communications.write",
	],

	// Бухгалтер / Финансист: касса, 54-ФЗ, зарплатные ведомости, инвентаризация
	accountant: [
		"patients.read",
		"finance.read",
		"finance.write",
		"analytics.read",
		"analytics.pnl",
		"analytics.fraud_audit",
		"payroll.read",
		"payroll.read.own",
		"inventory.read",
		"settings.read",
	],

	// Старший администратор: управление расписанием, касса, картотека, запись, склад (без P&L аналитики)
	senior_admin: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"finance.read",
		"finance.write",
		"payroll.read.own",
		"inventory.read",
		"inventory.write",
		"settings.read",
		"communications.read",
		"communications.write",
		"agent.read",
		"agent.write",
	],

	// Администратор ресепшена: записывает, ведёт картотеку, принимает оплату (без P&L аналитики).
	// Зарплаты врачей не видит — ни чужие, ни свои: он не врач.
	administrator: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"finance.read",
		"finance.write",
		"inventory.read",
		"settings.read",
		"communications.read",
		"communications.write",
		"agent.read",
		"agent.write",
	],

	// Регистратор: базовая запись, встреча пациентов, базовый чек (без P&L аналитики)
	registrar: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"finance.read",
		"finance.write",
		"inventory.read",
		"settings.read",
		"communications.read",
		"communications.write",
		"agent.read",
	],

	// Врач: ведёт приём, оформляет и принимает оплату у кресла (Мандат 8e / 8n соло-врач),
	// списывает расходные материалы приёма.
	doctor: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"clinical.write",
		"finance.read",
		"finance.write",
		"inventory.read",
		"inventory.write",
		// Свою выработку и свою выплату врач видит; чужие — нет.
		"payroll.read.own",
		"egisz.submit",
		// Врач видит переписку с пациентом, но рассылки не запускает.
		"communications.read",
		"agent.read",
		"agent.write",
		"workstation.read",
		"workstation.write",
	],

	// Старшая медсестра: СанПиН, автоклавы, склад медикаментов и расходников
	senior_nurse: [
		"schedule.read",
		"patients.read",
		"clinical.read",
		"inventory.read",
		"inventory.write",
		"payroll.read.own",
		"settings.read",
		"communications.read",
		"agent.read",
	],

	// Ассистент: видит приём, списывает материалы, видит свои смены и начисления в кошельке.
	assistant: [
		"schedule.read",
		"patients.read",
		"clinical.read",
		"inventory.read",
		"inventory.write",
		"payroll.read.own",
		"communications.read",
		"agent.read",
	],

	// Куратор лечения: ведёт пациентов по воронке планов лечения, согласует сметы,
	// видит расписание и переписку, аналитику своей конверсии.
	curator: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"clinical.read",
		"finance.read",
		"analytics.read",
		"communications.read",
		"communications.write",
	],

	// Маркетолог: аналитика, лиды, рассылки, коммуникации (без клинических и кассовых мутаций)
	marketer: [
		"patients.read",
		"analytics.read",
		"communications.read",
		"communications.write",
	],

	// Зубной техник: заказы лаборатории, просмотр карточки/ЭМК в части нарядов, своя выработка
	lab_technician: [
		"patients.read",
		"clinical.read",
		"inventory.read",
		"payroll.read.own",
	],
	dental_technician: [
		"patients.read",
		"clinical.read",
		"inventory.read",
		"payroll.read.own",
	],

	// Системный администратор / ИТ-инженер: настройка оборудования, станций, интеграций и крипто-сейфа
	system_admin: [
		"settings.read",
		"settings.write",
		"communications.read",
		"communications.write",
		"agent.read",
		"agent.write",
		"workstation.read",
		"workstation.write",
		"system.it_admin",
		"system.secrets.read",
		"system.secrets.write",
	],

	// Оператор колл-центра (в т.ч. сетевого): расписание и запись без доступа к врачебной тайне и финансам
	call_center_operator: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"communications.read",
		"communications.write",
	],
	network_callcenter: [
		"schedule.read",
		"schedule.write",
		"patients.read",
		"patients.write",
		"communications.read",
		"communications.write",
	],
};

/**
 * Роли, объявленные в матрице. Нужны проверке полноты русских подписей:
 * без этого списка тест сверял бы подписи с собственной копией ролей, то есть
 * охранял бы себя, а не текст, который читает человек.
 */
export const ROLES_IN_MATRIX: readonly string[] = Object.keys(ROLE_PERMISSIONS);
