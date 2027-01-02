/**
 * rbacMatrix.ts — Гранулярная ролевая матрица и модель прав доступа DENTE CRM.
 *
 * 8 канонических ролей медицинского и административного персонала:
 *  1. owner — Владелец / Директор (полный доступ ко всей клинике, P&L, тарифам, зарплатам и настройкам)
 *  2. head_doctor — Главный врач (клинический надзор, ЭМК, протоколы, ЕГИСЗ, аудит качества, расписание, допуск к ПДн)
 *  3. doctor — Врач-клиницист (приёмы, ЭМК, планы лечения, личная сделка; изоляция от общей финансовой отчётности)
 *  4. assistant — Ассистент (списание материалов, помощь на приёме, журналы стерилизации; маскирование ПДн 152-ФЗ, без кассы)
 *  5. senior_nurse — Старшая медсестра (СанПиН, дезинфекция, стерилизация, автоклавы, склад медикаментов и расходников)
 *  6. senior_admin — Старший администратор (расписание, касса, картотека, запись, коммуникации, неэкранированные телефоны; без P&L)
 *  7. registrar — Регистратор (первичная запись, звонки, оформление пациентов, базовый чек; маскирование расширенных ПДн)
 *  8. accountant — Бухгалтер / Финансист (касса, 54-ФЗ, зарплатные ведомости, сверка ЗТЛ, инвентаризация; без права менять ЭМК)
 */

import { z } from "zod";
import {
	ROLE_REGISTRY,
	resolveRoleStrict,
	type StaffRole,
	type StaffRoleCategory,
} from "./roleRegistry.js";

export const CANONICAL_STAFF_ROLES = [
	"owner",
	"doctor",
	"administrator",
	"assistant",
	"manager",
	"curator",
] as const;

export type CanonicalStaffRole = (typeof CANONICAL_STAFF_ROLES)[number];
export const canonicalStaffRoleSchema = z.enum(CANONICAL_STAFF_ROLES);

export const GRANULAR_STAFF_ROLES = [
	"owner",
	"head_doctor",
	"doctor",
	"assistant",
	"senior_nurse",
	"senior_admin",
	"registrar",
	"accountant",
	"curator",
	"call_center_operator",
	"marketer",
	"dental_technician",
] as const;

export type GranularStaffRole = (typeof GRANULAR_STAFF_ROLES)[number];

export const granularStaffRoleSchema = z.enum(GRANULAR_STAFF_ROLES);

export interface RoleMetadata {
	readonly role: GranularStaffRole;
	readonly title: string;
	readonly shortTitle: string;
	readonly description: string;
	readonly category: StaffRoleCategory;
	readonly colorTheme: "purple" | "blue" | "teal" | "emerald" | "amber" | "rose" | "slate" | "indigo";
}

export const ROLE_METADATA_REGISTRY: Record<GranularStaffRole, RoleMetadata> = {
	owner: {
		role: "owner",
		title: ROLE_REGISTRY.owner.labelRu,
		shortTitle: ROLE_REGISTRY.owner.shortLabelRu,
		description: "Полный доступ ко всей клинике, P&L отчётности, управлению ставками, зарплатам и настройкам безопасности.",
		category: ROLE_REGISTRY.owner.category,
		colorTheme: "purple",
	},
	head_doctor: {
		role: "head_doctor",
		title: ROLE_REGISTRY.head_doctor.labelRu,
		shortTitle: ROLE_REGISTRY.head_doctor.shortLabelRu,
		description: "Клинический контроль качества, верификация ЭМК, протоколы лечения, аудит, передача в ЕГИСЗ и аналитика приёмов.",
		category: ROLE_REGISTRY.head_doctor.category,
		colorTheme: "blue",
	},
	doctor: {
		role: "doctor",
		title: ROLE_REGISTRY.doctor.labelRu,
		shortTitle: ROLE_REGISTRY.doctor.shortLabelRu,
		description: "Ведение приёма, заполнение ЭМК, составление планов лечения, просмотр личной сдельной выработки. Финансы клиники скрыты.",
		category: ROLE_REGISTRY.doctor.category,
		colorTheme: "teal",
	},
	assistant: {
		role: "assistant",
		title: ROLE_REGISTRY.assistant.labelRu,
		shortTitle: ROLE_REGISTRY.assistant.shortLabelRu,
		description: "Помощь на приёме, списание израсходованных материалов, ведение журналов стерилизации. Доступ к ПДн маскирован.",
		category: ROLE_REGISTRY.assistant.category,
		colorTheme: "emerald",
	},
	senior_nurse: {
		role: "senior_nurse",
		title: ROLE_REGISTRY.senior_nurse.labelRu,
		shortTitle: ROLE_REGISTRY.senior_nurse.shortLabelRu,
		description: "Контроль СанПиН, учёт автоклавов и азопирамовых проб, склад медикаментов, закупка расходных материалов и утилизация.",
		category: ROLE_REGISTRY.senior_nurse.category,
		colorTheme: "amber",
	},
	senior_admin: {
		role: "senior_admin",
		title: ROLE_REGISTRY.senior_admin.labelRu,
		shortTitle: ROLE_REGISTRY.senior_admin.shortLabelRu,
		description: "Управление расписанием и сменами, кассовые операции, первичный приём пациентов, маршрутизация звонков и рассылки.",
		category: ROLE_REGISTRY.senior_admin.category,
		colorTheme: "indigo",
	},
	registrar: {
		role: "registrar",
		title: ROLE_REGISTRY.registrar.labelRu,
		shortTitle: ROLE_REGISTRY.registrar.shortLabelRu,
		description: "Запись на приём, встреча пациентов, подтверждение визитов, приём базовой оплаты. Доступ к глубокой аналитике закрыт.",
		category: ROLE_REGISTRY.registrar.category,
		colorTheme: "slate",
	},
	accountant: {
		role: "accountant",
		title: ROLE_REGISTRY.accountant.labelRu,
		shortTitle: ROLE_REGISTRY.accountant.shortLabelRu,
		description: "Кассовые книги, фискализация чеков, расчёт сдельной оплаты и зарплатных ведомостей, акты сверки с ЗТЛ и поставщиками.",
		category: ROLE_REGISTRY.accountant.category,
		colorTheme: "rose",
	},
	curator: {
		role: "curator",
		title: ROLE_REGISTRY.curator.labelRu,
		shortTitle: ROLE_REGISTRY.curator.shortLabelRu,
		description: "Сопровождение пациентов, координация комплексных планов лечения, контроль записей и коммуникация. Без доступа к кассе.",
		category: ROLE_REGISTRY.curator.category,
		colorTheme: "teal",
	},
	call_center_operator: {
		role: "call_center_operator",
		title: ROLE_REGISTRY.call_center_operator.labelRu,
		shortTitle: ROLE_REGISTRY.call_center_operator.shortLabelRu,
		description: "Входящие лиды, запись на приём, обзвон и переписка с пациентами. Медкарты, касса и финансы закрыты.",
		category: ROLE_REGISTRY.call_center_operator.category,
		colorTheme: "indigo",
	},
	marketer: {
		role: "marketer",
		title: ROLE_REGISTRY.marketer.labelRu,
		shortTitle: ROLE_REGISTRY.marketer.shortLabelRu,
		description: "Маркетинговые кампании, источники лидов, акции, отзывы и аналитика привлечения (без медкарт, кассы и зарплат).",
		category: ROLE_REGISTRY.marketer.category,
		colorTheme: "amber",
	},
	dental_technician: {
		role: "dental_technician",
		title: ROLE_REGISTRY.dental_technician.labelRu,
		shortTitle: ROLE_REGISTRY.dental_technician.shortLabelRu,
		description: "Зуботехнические наряды, этапы изготовления коронок и протезов, сроки и сверка заказов без доступа к кассе и ПДн.",
		category: ROLE_REGISTRY.dental_technician.category,
		colorTheme: "slate",
	},
};

/**
 * Категории полномочий системы
 */
export const PERMISSION_MODULES = [
	"clinical",
	"schedule",
	"patients",
	"finance_cashier",
	"finance_reports",
	"payroll",
	"inventory",
	"settings",
	"egisz",
	"communications",
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export type AccessLevel = "none" | "own" | "read" | "full";

export interface PermissionDefinition {
	readonly key: string;
	readonly module: PermissionModule;
	readonly title: string;
	readonly description: string;
	readonly requiresVerification?: boolean;
}

export const PERMISSION_DEFINITIONS: readonly PermissionDefinition[] = [
	// Клинический модуль
	{
		key: "clinical.records.view",
		module: "clinical",
		title: "Просмотр медицинских карт (ЭМК)",
		description: "Доступ к просмотру зубных формул, дневников приёма и планов лечения.",
	},
	{
		key: "clinical.records.write",
		module: "clinical",
		title: "Ведение и подписание ЭМК",
		description: "Право вносить клинические протоколы, ставить диагнозы по МКБ-10 и подписывать дневники.",
	},
	{
		key: "clinical.treatment_plans.manage",
		module: "clinical",
		title: "Составление комплексных планов лечения",
		description: "Формирование этапных смет и подбор позиций прейскуранта.",
	},
	// Расписание
	{
		key: "schedule.view",
		module: "schedule",
		title: "Просмотр расписания приёмов",
		description: "Отображение сетки приёмов врачей и кресел клиники.",
	},
	{
		key: "schedule.manage",
		module: "schedule",
		title: "Управление записью и сменами",
		description: "Создание, перенос, отмена визитов и настройка графиков работы врачей.",
	},
	// Пациенты и 152-ФЗ
	{
		key: "patients.view_basic",
		module: "patients",
		title: "Просмотр картотеки пациентов",
		description: "Поиск пациентов в базе и просмотр базовой истории визитов.",
	},
	{
		key: "patients.pii_full",
		module: "patients",
		title: "Полный доступ к персональным данным (152-ФЗ)",
		description: "Отображение неэкранированных номеров телефонов, паспортных данных, адресов и СНИЛС.",
	},
	{
		key: "patients.manage",
		module: "patients",
		title: "Редактирование карточек пациентов",
		description: "Внесение и изменение паспортных данных, адресов, льгот и согласий на обработку ПДн.",
	},
	// Касса и финансы
	{
		key: "finance.cashier_operations",
		module: "finance_cashier",
		title: "Приём оплат и оформление фискальных чеков",
		description: "Проведение наличных, безналичных оплат, использование депозитов и выдача фискальных чеков.",
	},
	{
		key: "finance.refunds",
		module: "finance_cashier",
		title: "Проведение возвратов денежных средств",
		description: "Операции возврата прихода и коррекции ошибочно пробитых чеков.",
	},
	{
		key: "billing.discounts_unlimited",
		module: "finance_cashier",
		title: "Скидки врача до 100%",
		description: "Право назначать скидку при приёме без дополнительного согласования.",
	},
	// Финансовая аналитика и отчетность
	{
		key: "finance.reports_pnl",
		module: "finance_reports",
		title: "Финансовый P&L, выручка и маржинальность",
		description: "Сводные финансовые отчёты клиники, показатели среднего чека, рентабельности и маржи.",
	},
	{
		key: "finance.tariffs_manage",
		module: "finance_reports",
		title: "Управление прейскурантом и ценами",
		description: "Редактирование цен, категорий прейскуранта и технологических карт расходов.",
	},
	// Зарплата и мотивация
	{
		key: "payroll.view_own",
		module: "payroll",
		title: "Просмотр собственной сдельной оплаты",
		description: "Детализация личной выработки, начисленного процента от приёма и удержаний за ЗТЛ.",
	},
	{
		key: "payroll.view_all_staff",
		module: "payroll",
		title: "Зарплатные ведомости всех сотрудников",
		description: "Сводный зарплатный табель клиники, оклады, премии и начисления всей команде.",
	},
	{
		key: "payroll.manage_rates",
		module: "payroll",
		title: "Настройка индивидуальных ставок и процентов",
		description: "Установка базовых % от терапевтического/ортопедического приёма и правил списания ЗТЛ.",
	},
	// Склад и СанПиН
	{
		key: "inventory.materials_writeoff",
		module: "inventory",
		title: "Списание материалов на визите",
		description: "Фиксация израсходованных анестетиков, пломбировочных материалов и слепочных масс.",
	},
	{
		key: "inventory.warehouse_manage",
		module: "inventory",
		title: "Складской учёт и приход накладных",
		description: "Оприходование партий, списание по срокам годности, инвентаризация и маркировка Честный ЗНАК.",
	},
	{
		key: "inventory.sanpin_journals",
		module: "inventory",
		title: "Журналы СанПиН и стерилизации",
		description: "Заполнение журналов работы автоклавов, азопирамовых проб, генеральных уборок и дезинфекции.",
	},
	// Настройки и безопасность
	{
		key: "settings.clinic_manage",
		module: "settings",
		title: "Настройки клиники и филиалов",
		description: "Реквизиты юридического лица, интеграции (WhatsApp, Telegram, ЕГИСЗ), режим клиники.",
	},
	{
		key: "settings.staff_authority",
		module: "settings",
		title: "Управление ролями и матрицей прав",
		description: "Назначение должностей персоналу, выдача персональных надбавок и смена PIN-кодов.",
	},
	{
		key: "system.it_admin",
		module: "settings",
		title: "Системное администрирование и резервные копии",
		description: "Диагностика узлов, конфигурация станций, очереди и резервные копии базы данных.",
	},
	{
		key: "system.secrets.read",
		module: "settings",
		title: "Просмотр статуса ключей и интеграций",
		description: "Просмотр метаданных сохранённых ключей интеграций без раскрытия самих значений.",
	},
	{
		key: "system.secrets.write",
		module: "settings",
		title: "Управление ключами и секретами интеграций",
		description: "Сохранение, обновление и ротация зашифрованных ключей внешних сервисов и моделей.",
		requiresVerification: true,
	},
	// ЕГИСЗ
	{
		key: "egisz.send_records",
		module: "egisz",
		title: "Отправка СЭМД в ЕГИСЗ Минздрава РФ",
		description: "Формирование и подписание квалифицированной ЭЦП медицинских документов для РЭМД ЕГИСЗ.",
	},
	// Коммуникации
	{
		key: "communications.send_messages",
		module: "communications",
		title: "Отправка сообщений и напоминаний",
		description: "SMS, WhatsApp и Telegram рассылки с подтверждением записи на приём.",
	},
];

/**
 * Каноническая матрица прав доступа: Роль -> Модуль -> Уровень доступа
 */
export const GRANULAR_ROLE_MATRIX: Record<
	GranularStaffRole,
	Record<string, AccessLevel>
> = {
	owner: {
		"clinical.records.view": "full",
		"clinical.records.write": "full",
		"clinical.treatment_plans.manage": "full",
		"schedule.view": "full",
		"schedule.manage": "full",
		"patients.view_basic": "full",
		"patients.pii_full": "full",
		"patients.manage": "full",
		"finance.cashier_operations": "full",
		"finance.refunds": "full",
		"billing.discounts_unlimited": "full",
		"finance.reports_pnl": "full",
		"finance.tariffs_manage": "full",
		"payroll.view_own": "full",
		"payroll.view_all_staff": "full",
		"payroll.manage_rates": "full",
		"inventory.materials_writeoff": "full",
		"inventory.warehouse_manage": "full",
		"inventory.sanpin_journals": "full",
		"settings.clinic_manage": "full",
		"settings.staff_authority": "full",
		"system.it_admin": "full",
		"system.secrets.read": "full",
		"system.secrets.write": "full",
		"egisz.send_records": "full",
		"communications.send_messages": "full",
	},
	head_doctor: {
		"clinical.records.view": "full",
		"clinical.records.write": "full",
		"clinical.treatment_plans.manage": "full",
		"schedule.view": "full",
		"schedule.manage": "full",
		"patients.view_basic": "full",
		"patients.pii_full": "full",
		"patients.manage": "full",
		"finance.cashier_operations": "read",
		"finance.refunds": "none",
		"billing.discounts_unlimited": "full",
		"finance.reports_pnl": "read",
		"finance.tariffs_manage": "read",
		"payroll.view_own": "full",
		"payroll.view_all_staff": "read",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "full",
		"inventory.warehouse_manage": "read",
		"inventory.sanpin_journals": "full",
		"settings.clinic_manage": "read",
		"settings.staff_authority": "none",
		"system.it_admin": "full",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "full",
		"communications.send_messages": "read",
	},
	doctor: {
		"clinical.records.view": "full",
		"clinical.records.write": "full",
		"clinical.treatment_plans.manage": "full",
		"schedule.view": "full",
		"schedule.manage": "own",
		"patients.view_basic": "full",
		"patients.pii_full": "full",
		"patients.manage": "read",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"billing.discounts_unlimited": "full",
		"finance.reports_pnl": "none", // Строгая изоляция финансов клиники!
		"finance.tariffs_manage": "read",
		"payroll.view_own": "own", // Видит только свою сдельную выработку
		"payroll.view_all_staff": "none", // Общие зарплаты скрыты!
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "full",
		"inventory.warehouse_manage": "none",
		"inventory.sanpin_journals": "read",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "full",
		"communications.send_messages": "read",
	},
	assistant: {
		"clinical.records.view": "read",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "full",
		"schedule.manage": "none",
		"patients.view_basic": "read",
		"patients.pii_full": "none", // 152-ФЗ маскирование телефонов и ПДн!
		"patients.manage": "none",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "none",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "full",
		"inventory.warehouse_manage": "read",
		"inventory.sanpin_journals": "full",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "none",
	},
	senior_nurse: {
		"clinical.records.view": "read",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "full",
		"schedule.manage": "none",
		"patients.view_basic": "read",
		"patients.pii_full": "none",
		"patients.manage": "none",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "none",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "full",
		"inventory.warehouse_manage": "full",
		"inventory.sanpin_journals": "full",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "none",
	},
	senior_admin: {
		"clinical.records.view": "read",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "read",
		"schedule.view": "full",
		"schedule.manage": "full",
		"patients.view_basic": "full",
		"patients.pii_full": "full",
		"patients.manage": "full",
		"finance.cashier_operations": "full",
		"finance.refunds": "full",
		"finance.reports_pnl": "none", // P&L клиники и маржа скрыты от ресепшена!
		"finance.tariffs_manage": "read",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "read",
		"inventory.warehouse_manage": "read",
		"inventory.sanpin_journals": "read",
		"settings.clinic_manage": "read",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "full",
	},
	registrar: {
		"clinical.records.view": "read",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "full",
		"schedule.manage": "full",
		"patients.view_basic": "full",
		"patients.pii_full": "full", // Видит телефон для звонка пациенту
		"patients.manage": "full",
		"finance.cashier_operations": "full",
		"finance.refunds": "none", // Возвраты только через старшего админа/бухгалтера
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "read",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "none",
		"inventory.warehouse_manage": "none",
		"inventory.sanpin_journals": "none",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "full",
	},
	accountant: {
		"clinical.records.view": "read",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "read",
		"schedule.view": "full",
		"schedule.manage": "none",
		"patients.view_basic": "full",
		"patients.pii_full": "full",
		"patients.manage": "read",
		"finance.cashier_operations": "full",
		"finance.refunds": "full",
		"billing.discounts_unlimited": "none",
		"finance.reports_pnl": "full",
		"finance.tariffs_manage": "full",
		"payroll.view_own": "full",
		"payroll.view_all_staff": "full",
		"payroll.manage_rates": "full",
		"inventory.materials_writeoff": "read",
		"inventory.warehouse_manage": "full",
		"inventory.sanpin_journals": "read",
		"settings.clinic_manage": "read",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "none",
	},
	curator: {
		"clinical.records.view": "read",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "read",
		"schedule.view": "full",
		"schedule.manage": "full",
		"patients.view_basic": "full",
		"patients.pii_full": "full",
		"patients.manage": "full",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "read",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "none",
		"inventory.warehouse_manage": "none",
		"inventory.sanpin_journals": "none",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "full",
	},
	call_center_operator: {
		"clinical.records.view": "none",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "full",
		"schedule.manage": "full",
		"patients.view_basic": "full",
		"patients.pii_full": "read",
		"patients.manage": "read",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "read",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "none",
		"inventory.warehouse_manage": "none",
		"inventory.sanpin_journals": "none",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "full",
	},
	marketer: {
		"clinical.records.view": "none",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "none",
		"schedule.manage": "none",
		"patients.view_basic": "none",
		"patients.pii_full": "none",
		"patients.manage": "none",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "read",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "none",
		"inventory.warehouse_manage": "none",
		"inventory.sanpin_journals": "none",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "read",
	},
	dental_technician: {
		"clinical.records.view": "none",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "none",
		"schedule.manage": "none",
		"patients.view_basic": "none",
		"patients.pii_full": "none",
		"patients.manage": "none",
		"finance.cashier_operations": "none",
		"finance.refunds": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "none",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"inventory.materials_writeoff": "read",
		"inventory.warehouse_manage": "none",
		"inventory.sanpin_journals": "none",
		"settings.clinic_manage": "none",
		"settings.staff_authority": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
		"egisz.send_records": "none",
		"communications.send_messages": "none",
	},
};

export interface HasPermissionOptions {
	isSoloDoctor?: boolean;
}

const GRANULAR_ROLE_BY_ID = new Map<string, GranularStaffRole>(
	GRANULAR_STAFF_ROLES.map((role) => [role, role]),
);

const LEGACY_NON_ESCALATING_GRANULAR_MAP: Partial<Record<StaffRole, GranularStaffRole>> = {
	manager: "senior_admin",
	administrator: "registrar",
};

/**
 * Строгая нормализация роли (S14-3 / SSOT `roleRegistry.ts`).
 *
 * Прежде `normalizeStaffRole` возвращал "registrar" на любую незнакомую роль
 * и повышал `admin` до `owner`: испорченная запись видела полные ПДн, а `admin`
 * получал права владельца. Делегирует парсинг и алиасы в `resolveRoleStrict`.
 * - Роли `admin` и `system_admin` НЕ повышаются до `owner` (возвращают `null`).
 * - Неизвестная, пустая, `superadmin`, `chief`, `sanitary` и prototype-ключи -> `null`.
 */
export function normalizeStaffRoleStrict(
	rawRole: string | null | undefined,
): GranularStaffRole | null {
	const resolved = resolveRoleStrict(rawRole);
	if (!resolved) return null;
	const direct = GRANULAR_ROLE_BY_ID.get(resolved);
	if (direct) return direct;
	return LEGACY_NON_ESCALATING_GRANULAR_MAP[resolved] ?? null;
}

/**
 * Нормализует строковое значение роли к гранулярному перечислению (fail-closed).
 *
 * Возвращает `null` для пустой или неизвестной роли — выдача роли `registrar`
 * по умолчанию устранена, так как она несёт полный доступ к ПДн (`patients.pii_full`).
 */
export function normalizeStaffRole(
	rawRole: string | null | undefined,
): GranularStaffRole | null {
	return normalizeStaffRoleStrict(rawRole);
}

/**
 * Проверяет наличие конкретного уровня доступа
 */
export function hasPermission(
	role: string | null | undefined,
	permissionKey: string,
	minimumLevel: AccessLevel = "read",
	options?: HasPermissionOptions,
): boolean {
	/*
	 * S14-3: серверные проверки прав — строгие. Неизвестная ИЛИ пустая роль
	 * не маппится ни на одну гранулярную роль и не получает ничего (fail
	 * closed): прежде пустая роль наследовала строку registrar с её полным
	 * ПДн-доступом. Легаси-дефолт registrar живёт только в обёртке
	 * normalizeStaffRole для путей отображения.
	 */
	const granularRole = normalizeStaffRoleStrict(role);
	if (!granularRole) return false;
	// Mandate 8e / 8n: Solo doctor sovereignty (full autonomy without roadblocks).
	// Explicitly excludes system.secrets.* / system.it_admin unless the role itself grants them
	// (prevents solo doctor flag from bypassing secrets vault / IT admin boundaries).
	if (options?.isSoloDoctor && (granularRole === "doctor" || granularRole === "owner")) {
		if (
			permissionKey.startsWith("finance.") ||
			permissionKey.startsWith("settings.") ||
			permissionKey.startsWith("payroll.") ||
			permissionKey.startsWith("patients.") ||
			permissionKey.startsWith("clinical.") ||
			permissionKey.startsWith("schedule.") ||
			permissionKey.startsWith("inventory.") ||
			permissionKey.startsWith("communications.") ||
			permissionKey.startsWith("egisz.")
		) {
			return true;
		}
	}

	const rolePermissions = GRANULAR_ROLE_MATRIX[granularRole];
	if (!rolePermissions) return false;
	const level = rolePermissions[permissionKey] ?? "none";

	if (level === "none") return false;
	if (minimumLevel === "none") return true;
	if (minimumLevel === "own") return level === "own" || level === "read" || level === "full";
	if (minimumLevel === "read") return level === "read" || level === "full";
	if (minimumLevel === "full") return level === "full";

	return false;
}

/**
 * Безопасная проверка: разрешён ли просмотр общей финансовой отчётности (P&L, маржа клиники)
 */
export function canViewFinancialReports(role: string | null | undefined): boolean {
	return hasPermission(role, "finance.reports_pnl", "read");
}

/**
 * Безопасная проверка: разрешён ли просмотр чужих зарплатных ведомостей
 */
export function canViewAllDoctorPayrolls(role: string | null | undefined): boolean {
	return hasPermission(role, "payroll.view_all_staff", "read");
}

/**
 * Безопасная проверка: разрешён ли просмотр собственной сдельной выработки
 */
export function canViewOwnPayroll(role: string | null | undefined): boolean {
	return hasPermission(role, "payroll.view_own", "own");
}

/**
 * Безопасная проверка: разрешён ли просмотр полных ПДн (без 152-ФЗ маскирования)
 */
export function canAccessFullPatientPii(role: string | null | undefined): boolean {
	return hasPermission(role, "patients.pii_full", "full");
}

/**
 * Безопасная проверка: разрешено ли подписание медицинской документации
 */
export function canSignMedicalRecords(role: string | null | undefined): boolean {
	return hasPermission(role, "clinical.records.write", "full");
}

/**
 * Безопасная проверка: разрешено ли управление настройками прав и ролей
 */
export function canManageStaffAuthority(role: string | null | undefined): boolean {
	return hasPermission(role, "settings.staff_authority", "full");
}

/**
 * Цветовой бейдж уровня доступа для визуальной индикации в UI
 */
export function getAccessLevelBadge(level: AccessLevel): {
	label: string;
	colorClass: string;
	badgeClass: string;
	borderClass: string;
} {
	switch (level) {
		case "full":
			return {
				label: "Полный доступ",
				colorClass: "text-emerald-700 dark:text-emerald-300",
				badgeClass: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
				borderClass: "border-emerald-200 dark:border-emerald-800",
			};
		case "read":
			return {
				label: "Чтение",
				colorClass: "text-sky-700 dark:text-sky-300",
				badgeClass: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
				borderClass: "border-sky-200 dark:border-sky-800",
			};
		case "own":
			return {
				label: "Только свои",
				colorClass: "text-amber-700 dark:text-amber-300",
				badgeClass: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
				borderClass: "border-amber-200 dark:border-amber-800",
			};
		case "none":
		default:
			return {
				label: "Заблокировано",
				colorClass: "text-slate-400 dark:text-slate-500",
				badgeClass: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
				borderClass: "border-slate-200 dark:border-slate-700",
			};
	}
}

const STAFF_ROLE_TO_CANONICAL_MAP: Partial<Record<StaffRole, CanonicalStaffRole>> = {
	owner: "owner",
	head_doctor: "doctor",
	doctor: "doctor",
	administrator: "administrator",
	senior_admin: "administrator",
	registrar: "administrator",
	call_center_operator: "administrator",
	assistant: "assistant",
	senior_nurse: "assistant",
	dental_technician: "assistant",
	manager: "manager",
	accountant: "manager",
	marketer: "manager",
	curator: "curator",
};

/**
 * Нормализация любой клинической или административной роли/синонима к 6 каноническим ролям клиники (Мандат 8n).
 * Делегирует парсинг и алиасы в SSOT `resolveRoleStrict`.
 * Роли `admin`, `system_admin`, `chief`, `sanitary`, `superadmin` и неизвестные строки возвращают `"unknown"` (fail-closed, без эскалации до `owner`).
 */
export function normalizeStaffRoleToCanonical(
	rawRole: string | null | undefined,
): CanonicalStaffRole | "unknown" {
	const resolved = resolveRoleStrict(rawRole);
	if (!resolved) return "unknown";
	return STAFF_ROLE_TO_CANONICAL_MAP[resolved] ?? "unknown";
}
