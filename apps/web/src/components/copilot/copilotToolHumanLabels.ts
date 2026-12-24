/**
 * copilotToolHumanLabels.ts — Единый словарь человеческих русских названий
 * для всех инструментов и доменов клинического ассистента DENTE CRM.
 */

import {
	agentStepOutcomeSchema,
	agentTurnSummarySchema,
	type AgentStepOutcome,
	type AgentTurnSummary,
} from "@dental/shared";
import { stripTechnicalJargon } from "../../lib/apiResponseHandler";
import { isPlainRecord } from "../../utils/typeGuards";

export type { AgentStepOutcome, AgentTurnSummary };

export type CopilotToolCategory =
	| "clinical"
	| "schedule"
	| "finance"
	| "settings"
	| "desktop"
	| "mobile"
	| "analytics"
	| "system";

export interface CopilotToolHumanLabel {
	readonly inProgressRu: string;
	readonly doneRu: string;
	readonly category: CopilotToolCategory;
	readonly technicalCode?: string | undefined;
}

export type CopilotLiveStepStatus =
	| "running"
	| "done"
	| "error"
	| "awaiting_confirm";

export interface CopilotLiveStep {
	readonly id: string;
	readonly kind?: "tool" | "note" | undefined;
	readonly toolName: string;
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly category: CopilotToolCategory;
	readonly labelInProgressRu: string;
	readonly labelDoneRu: string;
	readonly narrationRu?: string | undefined;
	readonly outcome?: AgentStepOutcome | undefined;
	readonly iteration?: number | undefined;
	readonly status: CopilotLiveStepStatus;
	readonly startedAtMs: number;
	readonly durationMs?: number | undefined;
	readonly resultSummaryRu?: string | undefined;
	readonly technicalCode?: string | undefined;
}

export function parseAgentStepOutcome(raw: unknown): AgentStepOutcome | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const parsed = agentStepOutcomeSchema.safeParse(raw);
	return parsed.success ? parsed.data : undefined;
}

export function parseAgentTurnSummary(raw: unknown): AgentTurnSummary | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const parsed = agentTurnSummarySchema.safeParse(raw);
	return parsed.success ? parsed.data : undefined;
}

interface LabelEntry {
	readonly inProgressRu: string;
	readonly doneRu: string;
	readonly category: CopilotToolCategory;
}

const DEFAULT_FALLBACK_LABEL: LabelEntry = {
	inProgressRu: "Выполняю действие в системе...",
	doneRu: "Действие в системе выполнено",
	category: "system",
};

const DIRECT_TOOL_LABELS: Readonly<Record<string, LabelEntry>> = {
	// 24 базовых веб-инструмента CRM
	patient_search: {
		inProgressRu: "Ищу карту пациента...",
		doneRu: "Карта пациента найдена",
		category: "clinical",
	},
	get_patient_emr_and_odontogram: {
		inProgressRu: "Открываю медкарту и зубную формулу...",
		doneRu: "Медкарта и зубная формула загружены",
		category: "clinical",
	},
	update_tooth_status: {
		inProgressRu: "Обновляю зубную формулу...",
		doneRu: "Зубная формула обновлена",
		category: "clinical",
	},
	updatetoothstatus: {
		inProgressRu: "Обновляю зубную формулу...",
		doneRu: "Зубная формула обновлена",
		category: "clinical",
	},
	updatetoothstatustool: {
		inProgressRu: "Обновляю зубную формулу...",
		doneRu: "Зубная формула обновлена",
		category: "clinical",
	},
	record_treatment: {
		inProgressRu: "Записываю выполненную процедуру...",
		doneRu: "Процедура записана в карту приёма",
		category: "clinical",
	},
	generate_clinical_protocol_entry: {
		inProgressRu: "Готовлю черновик дневника приёма...",
		doneRu: "Черновик дневника приёма готов",
		category: "clinical",
	},
	generateclinicalprotocolentrytool: {
		inProgressRu: "Готовлю черновик дневника приёма...",
		doneRu: "Черновик дневника приёма готов",
		category: "clinical",
	},
	get_schedule_overview: {
		inProgressRu: "Проверяю расписание врачей...",
		doneRu: "Расписание проверено",
		category: "schedule",
	},
	get_available_slots: {
		inProgressRu: "Ищу свободные окна в расписании...",
		doneRu: "Свободные окна найдены",
		category: "schedule",
	},
	create_appointment: {
		inProgressRu: "Записываю пациента на приём...",
		doneRu: "Пациент записан на приём",
		category: "schedule",
	},
	createappointmenttool: {
		inProgressRu: "Записываю пациента на приём...",
		doneRu: "Пациент записан на приём",
		category: "schedule",
	},
	update_appointment_status_or_reschedule: {
		inProgressRu: "Обновляю время или статус записи...",
		doneRu: "Запись обновлена",
		category: "schedule",
	},
	search_clinic_services_and_prices: {
		inProgressRu: "Ищу услуги и цены в прейскуранте...",
		doneRu: "Услуги и цены найдены",
		category: "finance",
	},
	get_patient_billing_and_debts: {
		inProgressRu: "Проверяю счета и баланс пациента...",
		doneRu: "Счета и баланс проверены",
		category: "finance",
	},
	create_invoice_draft: {
		inProgressRu: "Готовлю черновик счёта...",
		doneRu: "Черновик счёта подготовлен",
		category: "finance",
	},
	createinvoicedrafttool: {
		inProgressRu: "Готовлю черновик счёта...",
		doneRu: "Черновик счёта подготовлен",
		category: "finance",
	},
	manage_treatment_plans: {
		inProgressRu: "Работаю с планом лечения и сметой...",
		doneRu: "План лечения обработан",
		category: "clinical",
	},
	manage_billing_and_cashbox: {
		inProgressRu: "Проверяю кассу и оплаты...",
		doneRu: "Операция по кассе выполнена",
		category: "finance",
	},
	manage_communications: {
		inProgressRu: "Проверяю сообщения и входящие снимки...",
		doneRu: "Сообщения и снимки проверены",
		category: "system",
	},
	get_clinic_operations_snapshot: {
		inProgressRu: "Собираю сводку по смене и задачам...",
		doneRu: "Сводка по смене готова",
		category: "analytics",
	},
	create_clinic_follow_up_task: {
		inProgressRu: "Создаю задачу на контроль пациента...",
		doneRu: "Задача на контроль создана",
		category: "schedule",
	},
	print_document: {
		inProgressRu: "Готовлю документ к печати...",
		doneRu: "Документ подготовлен к печати",
		category: "clinical",
	},
	navigate_crm_ui: {
		inProgressRu: "Открываю нужный раздел программы...",
		doneRu: "Раздел программы открыт",
		category: "system",
	},
	manage_task_plan: {
		inProgressRu: "Обновляю пошаговый план работы...",
		doneRu: "Пошаговый план обновлён",
		category: "system",
	},
	read_skill: {
		inProgressRu: "Открываю клиническую инструкцию...",
		doneRu: "Клиническая инструкция загружена",
		category: "clinical",
	},
	crm_discover: {
		inProgressRu: "Подбираю нужный раздел клиники...",
		doneRu: "Нужный раздел найден",
		category: "system",
	},
	crm_call: {
		inProgressRu: "Выполняю запрос в системе клиники...",
		doneRu: "Запрос в системе выполнен",
		category: "system",
	},
	mcp_gateway: {
		inProgressRu: "Обращаюсь к подключённому сервису клиники...",
		doneRu: "Данные внешнего сервиса получены",
		category: "system",
	},

	// Мобильная среда (Android)
	mobile_ops: {
		inProgressRu: "Выполняю действие на мобильном устройстве...",
		doneRu: "Действие на мобильном устройстве выполнено",
		category: "mobile",
	},

	// 14 десктопных инструментов рабочей станции Windows + алиасы
	search_workstation_files: {
		inProgressRu: "Ищу файлы и снимки на компьютере...",
		doneRu: "Файлы на компьютере найдены",
		category: "desktop",
	},
	read_clinical_file: {
		inProgressRu: "Читаю файл на компьютере...",
		doneRu: "Файл прочитан",
		category: "desktop",
	},
	read_local_clinical_file: {
		inProgressRu: "Читаю файл на компьютере...",
		doneRu: "Файл прочитан",
		category: "desktop",
	},
	write_clinical_file: {
		inProgressRu: "Сохраняю файл на компьютере...",
		doneRu: "Файл сохранён на компьютере",
		category: "desktop",
	},
	replace_file_content: {
		inProgressRu: "Обновляю содержимое файла на компьютере...",
		doneRu: "Содержимое файла обновлено",
		category: "desktop",
	},
	run_workstation_command: {
		inProgressRu: "Проверяю службу и сеть на компьютере...",
		doneRu: "Диагностика компьютера завершена",
		category: "desktop",
	},
	launch_workstation_app: {
		inProgressRu: "Открываю программу на компьютере...",
		doneRu: "Программа на компьютере запущена",
		category: "desktop",
	},
	capture_workstation_screen: {
		inProgressRu: "Делаю снимок экрана компьютера...",
		doneRu: "Снимок экрана получен",
		category: "desktop",
	},
	captureworkstationscreentool: {
		inProgressRu: "Делаю снимок экрана компьютера...",
		doneRu: "Снимок экрана получен",
		category: "desktop",
	},
	call_local_mcp_tool: {
		inProgressRu: "Связываюсь с оборудованием на компьютере...",
		doneRu: "Ответ от оборудования получен",
		category: "desktop",
	},
	list_local_mcp_tools: {
		inProgressRu: "Проверяю подключённое оборудование...",
		doneRu: "Список оборудования получен",
		category: "desktop",
	},
	read_local_mcp_resource: {
		inProgressRu: "Читаю данные подключённого оборудования...",
		doneRu: "Данные оборудования прочитаны",
		category: "desktop",
	},
	desktop_windows: {
		inProgressRu: "Читаю окно на компьютере...",
		doneRu: "Окно на компьютере обработано",
		category: "desktop",
	},
	desktop_clipboard: {
		inProgressRu: "Работаю с буфером обмена компьютера...",
		doneRu: "Буфер обмена обработан",
		category: "desktop",
	},
	desktop_input: {
		inProgressRu: "Выполняю ввод в программе на компьютере...",
		doneRu: "Ввод на компьютере выполнен",
		category: "desktop",
	},
	desktop_ui_tree: {
		inProgressRu: "Считываю элементы окна на компьютере...",
		doneRu: "Элементы окна считаны",
		category: "desktop",
	},
	desktop_processes: {
		inProgressRu: "Проверяю запущенные программы на компьютере...",
		doneRu: "Запущенные программы проверены",
		category: "desktop",
	},
	desktop_system_status: {
		inProgressRu: "Проверяю состояние компьютера и принтеров...",
		doneRu: "Состояние компьютера проверено",
		category: "desktop",
	},
	list_patient_study_directory: {
		inProgressRu: "Проверяю папку снимков пациента...",
		doneRu: "Папка снимков проверена",
		category: "desktop",
	},
	open_patient_dropzone_folder: {
		inProgressRu: "Открываю папку автоимпорта снимков...",
		doneRu: "Папка автоимпорта открыта",
		category: "desktop",
	},
	manage_task: {
		inProgressRu: "Проверяю фоновую задачу на компьютере...",
		doneRu: "Фоновая задача проверена",
		category: "desktop",
	},
	schedule: {
		inProgressRu: "Настраиваю расписание напоминаний...",
		doneRu: "Напоминание настроено",
		category: "schedule",
	},

	// Инструменты конфигуратора и настроек клиники
	search_and_read_clinic_settings: {
		inProgressRu: "Проверяю настройки клиники...",
		doneRu: "Настройки клиники проверены",
		category: "settings",
	},
	apply_clinic_settings_batch: {
		inProgressRu: "Готовлю предпросмотр изменений настроек...",
		doneRu: "Предпросмотр настроек готов",
		category: "settings",
	},
	rollback_clinic_settings_batch: {
		inProgressRu: "Возвращаю прежние настройки клиники...",
		doneRu: "Прежние настройки восстановлены",
		category: "settings",
	},
	request_secret_input: {
		inProgressRu: "Готовлю защищённый ввод ключа...",
		doneRu: "Защищённый ввод ключа готов",
		category: "settings",
	},
	manage_pricelist_ui_and_templates_tool: {
		inProgressRu: "Обновляю прейскурант и шаблоны клиники...",
		doneRu: "Прейскурант и шаблоны обновлены",
		category: "settings",
	},
	manage_loyalty_abonements_tool: {
		inProgressRu: "Настраиваю скидки и абонементы клиники...",
		doneRu: "Скидки и абонементы обновлены",
		category: "settings",
	},
	manage_autopilot_sequences_tool: {
		inProgressRu: "Настраиваю автоматические напоминания...",
		doneRu: "Автоматические напоминания обновлены",
		category: "settings",
	},
	manage_staff_and_rbac_tool: {
		inProgressRu: "Проверяю команду и права доступа...",
		doneRu: "Права команды обновлены",
		category: "settings",
	},
	test_clinic_connection_tool: {
		inProgressRu: "Проверяю подключение интеграции клиники...",
		doneRu: "Подключение проверено",
		category: "settings",
	},
	configure_clinic_setup: {
		inProgressRu: "Настраиваю профиль, кабинеты и врачей...",
		doneRu: "Профиль клиники настроен",
		category: "settings",
	},
	import_clinic_data_file: {
		inProgressRu: "Загружаю данные клиники из файла...",
		doneRu: "Данные из файла обработаны",
		category: "settings",
	},
	upsert_agent_skill: {
		inProgressRu: "Сохраняю инструкцию ассистента...",
		doneRu: "Инструкция ассистента сохранена",
		category: "settings",
	},
	propose_agent_rule: {
		inProgressRu: "Готовлю новое правило работы ассистента...",
		doneRu: "Правило ассистента подготовлено",
		category: "settings",
	},
};

const DOMAIN_FALLBACK_LABELS: Readonly<Record<string, LabelEntry>> = {
	patients: {
		inProgressRu: "Проверяю данные пациента...",
		doneRu: "Данные пациента обновлены",
		category: "clinical",
	},
	emk: {
		inProgressRu: "Работаю с медкартой приёма...",
		doneRu: "Медкарта приёма обработана",
		category: "clinical",
	},
	odontogram: {
		inProgressRu: "Обновляю зубную формулу...",
		doneRu: "Зубная формула обработана",
		category: "clinical",
	},
	schedule: {
		inProgressRu: "Проверяю расписание врачей...",
		doneRu: "Расписание обработано",
		category: "schedule",
	},
	plans: {
		inProgressRu: "Работаю с планом лечения...",
		doneRu: "План лечения обработан",
		category: "clinical",
	},
	billing: {
		inProgressRu: "Проверяю счета и расчёты пациента...",
		doneRu: "Счета и расчёты обработаны",
		category: "finance",
	},
	cashbox: {
		inProgressRu: "Выполняю операцию по кассе...",
		doneRu: "Операция по кассе выполнена",
		category: "finance",
	},
	documents: {
		inProgressRu: "Работаю с документами и согласиями...",
		doneRu: "Документы обработаны",
		category: "clinical",
	},
	inventory: {
		inProgressRu: "Проверяю склад и расходные материалы...",
		doneRu: "Данные склада обработаны",
		category: "settings",
	},
	lab: {
		inProgressRu: "Проверяю наряды зуботехнической лаборатории...",
		doneRu: "Наряды лаборатории обработаны",
		category: "clinical",
	},
	sanpin: {
		inProgressRu: "Работаю с журналами стерилизации...",
		doneRu: "Журнал стерилизации обработан",
		category: "settings",
	},
	comms: {
		inProgressRu: "Работаю с сообщениями и уведомлениями...",
		doneRu: "Сообщения обработаны",
		category: "system",
	},
	leads: {
		inProgressRu: "Проверяю обращения и повторные вызовы...",
		doneRu: "Обращения и вызовы обработаны",
		category: "analytics",
	},
	imaging: {
		inProgressRu: "Проверяю снимки и КЛКТ пациента...",
		doneRu: "Снимки и КЛКТ проверены",
		category: "clinical",
	},
	specialties: {
		inProgressRu: "Открываю специализированные данные приёма...",
		doneRu: "Специализированные данные обработаны",
		category: "clinical",
	},
	staff_payroll: {
		inProgressRu: "Проверяю график команды и расчёт выплат...",
		doneRu: "Данные команды и выплат готовы",
		category: "finance",
	},
	analytics: {
		inProgressRu: "Считаю финансовую и рабочую сводку...",
		doneRu: "Сводка и показатели готовы",
		category: "analytics",
	},
	settings_ops: {
		inProgressRu: "Проверяю настройки и прейскурант клиники...",
		doneRu: "Настройки клиники обработаны",
		category: "settings",
	},
};

const DOMAIN_ACTION_LABELS: Readonly<Record<string, LabelEntry>> = {
	// patients
	"patients.create": { inProgressRu: "Создаю карточку нового пациента...", doneRu: "Карточка пациента создана", category: "clinical" },
	"patients.update": { inProgressRu: "Обновляю карточку пациента...", doneRu: "Карточка пациента обновлена", category: "clinical" },
	"patients.archive": { inProgressRu: "Переношу карточку пациента в архив...", doneRu: "Карточка перенесена в архив", category: "clinical" },
	"patients.find_duplicates": { inProgressRu: "Ищу похожие карточки пациентов...", doneRu: "Проверка дублей завершена", category: "clinical" },
	"patients.merge_duplicates": { inProgressRu: "Объединяю дубли карточек пациента...", doneRu: "Карточки пациента объединены", category: "clinical" },
	"patients.list_family": { inProgressRu: "Проверяю семейные связи пациента...", doneRu: "Семейные связи загружены", category: "clinical" },
	"patients.link_family": { inProgressRu: "Связываю карточки семьи пациента...", doneRu: "Семейная связь сохранена", category: "clinical" },
	"patients.list_waitlist": { inProgressRu: "Открываю лист ожидания...", doneRu: "Лист ожидания загружен", category: "schedule" },
	"patients.add_waitlist": { inProgressRu: "Добавляю пациента в лист ожидания...", doneRu: "Пациент добавлен в лист ожидания", category: "schedule" },

	// emk & odontogram
	"emk.get_visit_diary": { inProgressRu: "Открываю дневник приёма...", doneRu: "Дневник приёма загружен", category: "clinical" },
	"emk.save_visit_diary": { inProgressRu: "Сохраняю черновик дневника приёма...", doneRu: "Дневник приёма сохранён", category: "clinical" },
	"emk.sign": { inProgressRu: "Подписываю дневник приёма...", doneRu: "Дневник приёма подписан", category: "clinical" },
	"emk.list_diary_templates": { inProgressRu: "Загружаю шаблоны дневников осмотра...", doneRu: "Шаблоны осмотра загружены", category: "clinical" },
	"odontogram.get_tooth_history": { inProgressRu: "Открываю историю лечения зуба...", doneRu: "История зуба загружена", category: "clinical" },
	"odontogram.extract_tooth": { inProgressRu: "Отмечаю удаление зуба в формуле...", doneRu: "Удаление зуба отмечено", category: "clinical" },
	"odontogram.set_surfaces_batch": { inProgressRu: "Обновляю поверхности и статусы зубов...", doneRu: "Зубная формула обновлена", category: "clinical" },

	// schedule
	"schedule.get_available_slots": { inProgressRu: "Ищу свободные окна в расписании...", doneRu: "Свободные окна найдены", category: "schedule" },
	"schedule.create_appointment": { inProgressRu: "Записываю пациента на приём...", doneRu: "Пациент записан", category: "schedule" },
	"schedule.reschedule": { inProgressRu: "Переношу запись на новое время...", doneRu: "Запись перенесена", category: "schedule" },
	"schedule.cancel": { inProgressRu: "Отменяю запись на приём...", doneRu: "Запись отменена", category: "schedule" },
	"schedule.block_day": { inProgressRu: "Бронирую перерыв в графике врача...", doneRu: "Время в графике закрыто", category: "schedule" },
	"schedule.day_confirmations": { inProgressRu: "Проверяю подтверждения записей на день...", doneRu: "Список подтверждений готов", category: "schedule" },

	// plans
	"plans.list_plans": { inProgressRu: "Загружаю планы лечения пациента...", doneRu: "Планы лечения загружены", category: "clinical" },
	"plans.get_plan": { inProgressRu: "Открываю этапы и смету плана лечения...", doneRu: "Детали плана загружены", category: "clinical" },
	"plans.create_plan": { inProgressRu: "Создаю план лечения...", doneRu: "План лечения создан", category: "clinical" },
	"plans.add_stage": { inProgressRu: "Добавляю этап в план лечения...", doneRu: "Этап добавлен в план", category: "clinical" },
	"plans.add_item": { inProgressRu: "Добавляю услугу в план лечения...", doneRu: "Услуга добавлена в план", category: "clinical" },
	"plans.approve": { inProgressRu: "Согласовываю план лечения...", doneRu: "План лечения согласован", category: "clinical" },
	"plans.apply_bundle": { inProgressRu: "Добавляю клинический комплекс в план...", doneRu: "Клинический комплекс применён", category: "clinical" },
	"plans.link_plan_invoice": { inProgressRu: "Связываю план лечения со счётом...", doneRu: "План связан со счётом", category: "finance" },

	// billing & cashbox
	"billing.get_patient_billing": { inProgressRu: "Проверяю счета и задолженность пациента...", doneRu: "Счета и баланс проверены", category: "finance" },
	"billing.create_invoice_draft": { inProgressRu: "Готовлю черновик счёта...", doneRu: "Черновик счёта готов", category: "finance" },
	"billing.apply_discount": { inProgressRu: "Применяю скидку к счёту...", doneRu: "Скидка применена", category: "finance" },
	"billing.void_invoice": { inProgressRu: "Аннулирую счёт...", doneRu: "Счёт аннулирован", category: "finance" },
	"billing.insurance_registry": { inProgressRu: "Проверяю покрытие ДМС и гарантийные письма...", doneRu: "Данные ДМС проверены", category: "finance" },
	"cashbox.list_cashboxes": { inProgressRu: "Проверяю остатки в кассах...", doneRu: "Остатки в кассах получены", category: "finance" },
	"cashbox.list_shifts": { inProgressRu: "Проверяю кассовые смены...", doneRu: "Кассовые смены загружены", category: "finance" },
	"cashbox.list_operations": { inProgressRu: "Загружаю операции по кассе...", doneRu: "Операции кассы загружены", category: "finance" },
	"cashbox.open_shift": { inProgressRu: "Открываю кассовую смену...", doneRu: "Кассовая смена открыта", category: "finance" },
	"cashbox.close_shift": { inProgressRu: "Сверяю и закрываю кассовую смену...", doneRu: "Кассовая смена закрыта", category: "finance" },
	"cashbox.record_payment": { inProgressRu: "Провожу оплату по счёту...", doneRu: "Оплата проведена", category: "finance" },
	"cashbox.refund_payment": { inProgressRu: "Оформляю возврат оплаты...", doneRu: "Возврат оформлен", category: "finance" },
	"cashbox.list_expenses": { inProgressRu: "Загружаю расходы клиники...", doneRu: "Расходы клиники загружены", category: "finance" },
	"cashbox.record_expense": { inProgressRu: "Записываю расход клиники...", doneRu: "Расход записан", category: "finance" },
	"cashbox.list_installments": { inProgressRu: "Проверяю графики рассрочки...", doneRu: "Графики рассрочки загружены", category: "finance" },
	"cashbox.get_family_wallet": { inProgressRu: "Проверяю семейный депозит и авансы...", doneRu: "Семейный депозит проверен", category: "finance" },

	// documents, inventory, lab, sanpin
	"documents.list_templates": { inProgressRu: "Загружаю шаблоны договоров и согласий...", doneRu: "Шаблоны документов загружены", category: "clinical" },
	"documents.list_patient_documents": { inProgressRu: "Открываю документы и согласия пациента...", doneRu: "Документы пациента загружены", category: "clinical" },
	"documents.create_document": { inProgressRu: "Готовлю документ пациента...", doneRu: "Черновик документа готов", category: "clinical" },
	"documents.issue_document": { inProgressRu: "Выпускаю документ пациенту...", doneRu: "Документ выпущен", category: "clinical" },
	"documents.print": { inProgressRu: "Готовлю бланк к печати...", doneRu: "Бланк подготовлен к печати", category: "clinical" },
	"documents.create_warranty_passport": { inProgressRu: "Оформляю гарантийный паспорт...", doneRu: "Гарантийный паспорт готов", category: "clinical" },
	"inventory.list_inventory": { inProgressRu: "Проверяю остатки на складе...", doneRu: "Остатки на складе проверены", category: "settings" },
	"inventory.list_low_stock": { inProgressRu: "Ищу материалы с низким остатком...", doneRu: "Список дефицита готов", category: "settings" },
	"inventory.receive_batch": { inProgressRu: "Оприходую партию материалов...", doneRu: "Партия материалов оприходована", category: "settings" },
	"inventory.writeoff_bom_batch": { inProgressRu: "Списываю расходники по техкарте...", doneRu: "Расходники списаны", category: "settings" },
	"lab.list_lab_orders": { inProgressRu: "Проверяю наряды в лабораторию...", doneRu: "Наряды лаборатории загружены", category: "clinical" },
	"lab.create_order": { inProgressRu: "Оформляю наряд в лабораторию...", doneRu: "Наряд в лабораторию создан", category: "clinical" },
	"lab.update_lab_order_status": { inProgressRu: "Обновляю статус наряда лаборатории...", doneRu: "Статус наряда обновлён", category: "clinical" },
	"sanpin.list_sterilization_logs": { inProgressRu: "Открываю журналы автоклавирования...", doneRu: "Журналы автоклавирования загружены", category: "settings" },
	"sanpin.log_autoclave_batch": { inProgressRu: "Записываю цикл автоклава...", doneRu: "Цикл автоклава записан", category: "settings" },
	"sanpin.log_pso_batch": { inProgressRu: "Записываю предстерилизационную очистку...", doneRu: "Очистка записана в журнал", category: "settings" },

	// comms, leads, imaging, specialties, staff_payroll, analytics, settings_ops
	"comms.get_patient_history": { inProgressRu: "Загружаю переписку и звонки пациента...", doneRu: "История связи загружена", category: "system" },
	"comms.send_message": { inProgressRu: "Готовлю отправку сообщения пациенту...", doneRu: "Сообщение отправлено", category: "system" },
	"comms.list_outbox_status": { inProgressRu: "Проверяю статусы доставки сообщений...", doneRu: "Статусы доставки проверены", category: "system" },
	"leads.list_leads": { inProgressRu: "Открываю входящие обращения...", doneRu: "Список обращений загружен", category: "analytics" },
	"leads.list_recalls": { inProgressRu: "Ищу пациентов на повторный осмотр...", doneRu: "Список повторных вызовов готов", category: "analytics" },
	"imaging.list_patient_imaging": { inProgressRu: "Открываю снимки и КЛКТ пациента...", doneRu: "Снимки пациента загружены", category: "clinical" },
	"imaging.list_unmatched_imaging": { inProgressRu: "Проверяю нераспознанные снимки и КТ...", doneRu: "Очередь снимков проверена", category: "clinical" },
	"imaging.bind_unmatched_imaging": { inProgressRu: "Привязываю снимок к карте пациента...", doneRu: "Снимок привязан к карте", category: "clinical" },
	"specialties.get_periodontogram": { inProgressRu: "Открываю пародонтограмму пациента...", doneRu: "Пародонтограмма загружена", category: "clinical" },
	"specialties.list_ortho_courses": { inProgressRu: "Проверяю ортодонтический курс...", doneRu: "Ортодонтический курс загружен", category: "clinical" },
	"specialties.create_implant_passport": { inProgressRu: "Оформляю паспорт имплантата...", doneRu: "Паспорт имплантата создан", category: "clinical" },
	"staff_payroll.list_staff_and_chairs": { inProgressRu: "Проверяю сотрудников и кабинеты...", doneRu: "Список команды и кабинетов готов", category: "settings" },
	"staff_payroll.list_shift_rosters": { inProgressRu: "Проверяю график смен врачей...", doneRu: "График смен загружен", category: "schedule" },
	"staff_payroll.get_doctor_payroll": { inProgressRu: "Считаю зарплату и выработку врача...", doneRu: "Расчёт зарплаты готов", category: "finance" },
	"analytics.get_executive_kpi_pnl": { inProgressRu: "Считаю выручку и финансовую сводку...", doneRu: "Финансовая сводка готова", category: "analytics" },
	"analytics.get_chair_utilization": { inProgressRu: "Считаю загрузку кресел и врачей...", doneRu: "Загрузка кресел рассчитана", category: "analytics" },
	"analytics.get_noshow_heatmap": { inProgressRu: "Анализирую неявки и отмены записей...", doneRu: "Отчёт по неявкам готов", category: "analytics" },
	"analytics.get_clinic_ops_snapshot": { inProgressRu: "Собираю оперативную сводку смены...", doneRu: "Сводка смены готова", category: "analytics" },
	"settings_ops.list_catalog": { inProgressRu: "Загружаю прейскурант услуг клиники...", doneRu: "Прейскурант загружен", category: "settings" },
	"settings_ops.update_service_price": { inProgressRu: "Обновляю стоимость услуги в прейскуранте...", doneRu: "Цена услуги обновлена", category: "settings" },
	"settings_ops.apply_batch": { inProgressRu: "Применяю пакет настроек клиники...", doneRu: "Настройки клиники обновлены", category: "settings" },
	"settings_ops.list_audit_events": { inProgressRu: "Проверяю журнал действий клиники...", doneRu: "Журнал действий загружен", category: "settings" },
};

const MOBILE_OPS_LABELS: Readonly<Record<string, LabelEntry>> = {
	capture_photo: { inProgressRu: "Открываю камеру фотопротокола...", doneRu: "Фотопротокол готов", category: "mobile" },
	start_voice: { inProgressRu: "Запускаю голосовую диктовку...", doneRu: "Диктовка запущена", category: "mobile" },
	queue_status: { inProgressRu: "Проверяю очередь отправки с телефона...", doneRu: "Очередь отправки проверена", category: "mobile" },
	biometric_confirm: { inProgressRu: "Запрашиваю биометрическое подтверждение...", doneRu: "Подтверждение получено", category: "mobile" },
};

const NAVIGATE_VIEW_LABELS: Readonly<Record<string, string>> = {
	shift: "смены",
	schedule: "расписания",
	patients: "пациентов",
	pipeline: "планов лечения",
	imaging: "снимков и КЛКТ",
	visit: "карты приёма",
	documents: "документов",
	finance: "финансов и кассы",
	analytics: "аналитики",
	communications: "сообщений",
	inventory: "склада",
	lab: "зуботехники",
	scanner: "сканера",
	leads: "обращений",
	settings: "настроек клиники",
	marketing: "маркетинга",
};

function readStr(obj: Record<string, unknown> | undefined, key: string): string | undefined {
	const v = obj?.[key];
	return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function readToothHint(args?: Record<string, unknown>): string | undefined {
	if (!args) return undefined;
	const single = args.toothNumber ?? args.tooth ?? args.toothLabel;
	if (typeof single === "number" && Number.isFinite(single)) {
		return `зуб ${single}`;
	}
	if (typeof single === "string" && /^\d{2}$/.test(single.trim())) {
		return `зуб ${single.trim()}`;
	}
	if (Array.isArray(args.targetTeeth) && args.targetTeeth.length > 0) {
		const valid = args.targetTeeth
			.map((t) => String(t).trim())
			.filter((t) => /^\d{2}$/.test(t));
		if (valid.length === 1) return `зуб ${valid[0]}`;
		if (valid.length > 1) return `зубы ${valid.slice(0, 4).join(", ")}${valid.length > 4 ? " и др." : ""}`;
	}
	return undefined;
}

export function sanitizeHumanStepText(raw: string | null | undefined): string {
	return stripTechnicalJargon(raw);
}

export interface ResolveToolLabelOptions {
	readonly domain?: string | null | undefined;
	readonly action?: string | null | undefined;
	readonly args?: Record<string, unknown> | undefined;
	readonly summaryRu?: string | null | undefined;
}

export function resolveToolHumanLabel(
	rawToolName: string | null | undefined,
	options?: ResolveToolLabelOptions,
): CopilotToolHumanLabel {
	const name = (rawToolName ?? "").trim();
	const lowerName = name.toLowerCase();
	const args = options?.args;
	const resolvedDomain = (options?.domain?.trim() || readStr(args, "domain") || "").toLowerCase();
	const resolvedAction = (options?.action?.trim() || readStr(args, "action") || "").toLowerCase();

	const technicalParts = [name, resolvedDomain && resolvedAction ? `${resolvedDomain}.${resolvedAction}` : resolvedDomain || resolvedAction]
		.filter(Boolean);
	const technicalCode = technicalParts.length > 0 ? technicalParts.join(" · ") : undefined;

	let entry: LabelEntry | undefined;

	if (lowerName === "crm_call" || (!name && resolvedDomain)) {
		if (resolvedDomain && resolvedAction) {
			entry = DOMAIN_ACTION_LABELS[`${resolvedDomain}.${resolvedAction}`];
		}
		if (!entry && resolvedDomain) {
			entry = DOMAIN_FALLBACK_LABELS[resolvedDomain];
		}
	} else if (lowerName === "crm_discover" && resolvedDomain && DOMAIN_FALLBACK_LABELS[resolvedDomain]) {
		const domEntry = DOMAIN_FALLBACK_LABELS[resolvedDomain];
		entry = {
			inProgressRu: domEntry.inProgressRu,
			doneRu: domEntry.doneRu,
			category: domEntry.category,
		};
	} else if (lowerName === "mobile_ops" && resolvedAction && MOBILE_OPS_LABELS[resolvedAction]) {
		entry = MOBILE_OPS_LABELS[resolvedAction];
	} else if (lowerName === "manage_treatment_plans" && resolvedAction) {
		entry = DOMAIN_ACTION_LABELS[`plans.${resolvedAction}`] ?? DIRECT_TOOL_LABELS[lowerName];
	} else if (lowerName === "manage_billing_and_cashbox" && resolvedAction) {
		entry = DOMAIN_ACTION_LABELS[`cashbox.${resolvedAction}`] ?? DIRECT_TOOL_LABELS[lowerName];
	} else if (lowerName === "manage_communications" && resolvedAction) {
		entry =
			DOMAIN_ACTION_LABELS[`comms.${resolvedAction}`] ??
			DOMAIN_ACTION_LABELS[`imaging.${resolvedAction}`] ??
			DIRECT_TOOL_LABELS[lowerName];
	} else if (lowerName === "navigate_crm_ui") {
		const targetView = readStr(args, "targetView")?.toLowerCase();
		const viewRu = targetView ? NAVIGATE_VIEW_LABELS[targetView] : undefined;
		entry = viewRu
			? {
					inProgressRu: `Открываю раздел ${viewRu}...`,
					doneRu: `Открыт раздел ${viewRu}`,
					category: "system",
				}
			: DIRECT_TOOL_LABELS.navigate_crm_ui;
	}

	if (!entry && lowerName) {
		entry = DIRECT_TOOL_LABELS[name] ?? DIRECT_TOOL_LABELS[lowerName];
	}

	if (!entry && resolvedDomain && resolvedAction) {
		entry = DOMAIN_ACTION_LABELS[`${resolvedDomain}.${resolvedAction}`];
	}
	if (!entry && resolvedDomain) {
		entry = DOMAIN_FALLBACK_LABELS[resolvedDomain];
	}

	const base = entry ?? DEFAULT_FALLBACK_LABEL;

	let inProgressRu = base.inProgressRu;
	let doneRu = base.doneRu;

	const toothHint = readToothHint(args);
	if (toothHint && (lowerName.includes("tooth") || resolvedDomain === "odontogram")) {
		inProgressRu = `${base.inProgressRu.replace(/\.{3}$/, "")} (${toothHint})...`;
		doneRu = `${base.doneRu} (${toothHint})`;
	}

	const safeExplicitSummary = sanitizeHumanStepText(options?.summaryRu);
	if (safeExplicitSummary.length >= 4 && safeExplicitSummary.length <= 90 && !safeExplicitSummary.includes(":")) {
		doneRu = safeExplicitSummary;
	}

	return {
		inProgressRu,
		doneRu,
		category: base.category,
		...(technicalCode ? { technicalCode } : {}),
	};
}

export function extractStepResultSummaryRu(
	eventData: Record<string, unknown>,
	result: unknown,
	isOk: boolean,
): string | undefined {
	const directSummary =
		readStr(eventData, "summaryRu") ??
		readStr(eventData, "resultSummaryRu") ??
		readStr(eventData, "messageRu");
	if (directSummary) {
		const sanitized = sanitizeHumanStepText(directSummary);
		if (sanitized.length >= 2) return sanitized.slice(0, 120);
	}

	if (isPlainRecord(result)) {
		const recSummary =
			readStr(result, "summaryRu") ??
			readStr(result, "messageRu") ??
			readStr(result, "message") ??
			readStr(result, "summary");
		if (recSummary) {
			const sanitized = sanitizeHumanStepText(recSummary);
			if (sanitized.length >= 2) return sanitized.slice(0, 120);
		}

		if (Array.isArray(result.slots)) {
			return result.slots.length > 0
				? `Найдено свободных окон: ${result.slots.length}`
				: "Свободных окон на эту дату нет";
		}
		if (Array.isArray(result.patients)) {
			return `Найдено пациентов: ${result.patients.length}`;
		}
		if (Array.isArray(result.appointments)) {
			return `Найдено записей: ${result.appointments.length}`;
		}
		if (Array.isArray(result.services)) {
			return `Найдено услуг: ${result.services.length}`;
		}
		if (Array.isArray(result.studies)) {
			return `Найдено снимков: ${result.studies.length}`;
		}
		if (Array.isArray(result.items)) {
			return `Получено позиций: ${result.items.length}`;
		}
		if (typeof result.count === "number" && Number.isFinite(result.count)) {
			return `Обработано записей: ${result.count}`;
		}
	}

	if (!isOk) {
		const errText =
			readStr(eventData, "errorRu") ??
			(isPlainRecord(result) ? readStr(result, "errorRu") : undefined);
		if (errText) {
			const sanitized = sanitizeHumanStepText(errText);
			if (sanitized.length >= 2) return sanitized.slice(0, 120);
		}
		return "Повторяю с уточнёнными параметрами";
	}

	return undefined;
}

export function formatStepDurationRu(durationMs?: number | null): string | null {
	if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
		return null;
	}
	if (durationMs < 1000) {
		return `${Math.max(1, Math.round(durationMs))} мс`;
	}
	return `${(durationMs / 1000).toFixed(1)} с`;
}

export function formatStepsCountRu(count: number): string {
	const abs = Math.abs(Math.trunc(count));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	if (mod100 >= 11 && mod100 <= 14) return `${abs} действий`;
	if (mod10 === 1) return `${abs} действие`;
	if (mod10 >= 2 && mod10 <= 4) return `${abs} действия`;
	return `${abs} действий`;
}
