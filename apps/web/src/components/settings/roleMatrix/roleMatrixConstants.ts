import {
	GRANULAR_ROLE_MATRIX,
	GRANULAR_STAFF_ROLES,
	PERMISSION_DEFINITIONS,
	ROLE_REGISTRY,
	type GranularStaffRole,
} from "@dental/shared";
import { HeartPulse, Shield, Stethoscope, UserCheck } from "lucide-react";
import type {
	CanonicalRoleProfile,
	MatrixRoleId,
	RbacPresetDefinition,
	RbacPresetId,
	RolePermissionsMap,
	SuperPermissionInfo,
} from "./roleMatrixTypes";

export const ALL_TWELVE_ROLES: readonly MatrixRoleId[] = [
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
	"system_admin",
];

export const ROLE_DISPLAY_NAMES: Record<MatrixRoleId, string> = {
	owner: ROLE_REGISTRY.owner.labelRu,
	head_doctor: ROLE_REGISTRY.head_doctor.labelRu,
	doctor: ROLE_REGISTRY.doctor.labelRu,
	assistant: ROLE_REGISTRY.assistant.labelRu,
	senior_nurse: ROLE_REGISTRY.senior_nurse.labelRu,
	senior_admin: ROLE_REGISTRY.senior_admin.labelRu,
	registrar: ROLE_REGISTRY.registrar.labelRu,
	accountant: ROLE_REGISTRY.accountant.labelRu,
	curator: ROLE_REGISTRY.curator.labelRu,
	call_center_operator: ROLE_REGISTRY.call_center_operator.labelRu,
	marketer: ROLE_REGISTRY.marketer.labelRu,
	dental_technician: ROLE_REGISTRY.dental_technician.labelRu,
	lab_technician: ROLE_REGISTRY.lab_technician.labelRu,
	system_admin: ROLE_REGISTRY.system_admin.labelRu,
};

export const CLINICAL_ROLES: readonly MatrixRoleId[] = [
	"doctor",
	"assistant",
	"head_doctor",
	"senior_nurse",
	"dental_technician",
];

export const ADMINISTRATIVE_ROLES: readonly MatrixRoleId[] = [
	"owner",
	"senior_admin",
	"registrar",
	"accountant",
	"curator",
	"call_center_operator",
	"marketer",
	"system_admin",
];

export const CANONICAL_ROLE_PROFILES: readonly CanonicalRoleProfile[] = [
	{
		id: "doctor",
		title: "Врач-стоматолог",
		badge: "Автономия врача",
		summary:
			"Приём пациентов, медкарта, зубная формула, скидки до 100%. Прибыль клиники и зарплаты коллег закрыты.",
		icon: Stethoscope,
	},
	{
		id: "registrar",
		title: "Администратор",
		badge: "Расписание и касса",
		summary:
			"Запись на приём, касса и чеки, звонки и сообщения. Правка диагнозов в карте и прибыль закрыты.",
		icon: UserCheck,
	},
	{
		id: "assistant",
		title: "Ассистент врача",
		badge: "Стерилизация и материалы",
		summary:
			"Списание расходников на приёме, журналы автоклавирования. Подпись медкарты закрыта.",
		icon: HeartPulse,
	},
	{
		id: "owner",
		title: "Главврач / Владелец",
		badge: "Полный доступ",
		summary:
			"Полный доступ: прибыль клиники, ставки зарплат, прейскурант услуг и резервное копирование.",
		icon: Shield,
	},
];

export const RBAC_PRESET_DEFINITIONS: readonly RbacPresetDefinition[] = [
	{
		id: "doctor_autonomy",
		title: "Автономия врача",
		summary: "Врачу открыты карты, планы лечения и скидки до 100% без согласований.",
	},
	{
		id: "clinic_standard",
		title: "Клинический стандарт",
		summary: "Врач ведёт карты и планы, администратор — запись и кассу, владелец — настройки.",
	},
	{
		id: "strict_privacy",
		title: "Строгая защита данных",
		summary: "Маскировка телефонов и паспортов на ресепшене, запрет выгрузки базы и возвратов без прав.",
	},
];

export const HUMAN_PERM_TITLES: Readonly<
	Record<string, { readonly title: string; readonly desc: string }>
> = {
	"clinical.records.view": {
		title: "Просмотр медкарт и снимков",
		desc: "Открытие дневников приёма, зубной формулы и рентген-диагностики.",
	},
	"clinical.records.write": {
		title: "Ведение и подпись медкарт",
		desc: "Запись диагнозов, плана лечения и подписание осмотров врача.",
	},
	"clinical.treatment_plans.manage": {
		title: "Планы лечения и сметы",
		desc: "Создание и корректировка вариантов лечения для пациента.",
	},
	"finance.reports_pnl": {
		title: "Финансовая аналитика и прибыль",
		desc: "Сводка выручки, расходов, прибыли по клинике и отчёты.",
	},
	"payroll.view_all_staff": {
		title: "Ведомости всех сотрудников",
		desc: "Просмотр расчёта начислений и смен других врачей и ассистентов.",
	},
	"payroll.manage_rates": {
		title: "Настройка ставок оплаты труда",
		desc: "Изменение процентов, окладов, аренды кресла и удержаний.",
	},
	"patients.pii_full": {
		title: "Полные контакты пациентов",
		desc: "Доступ к нескрытым телефонам и паспортным данным пациентов.",
	},
	"billing.discounts_unlimited": {
		title: "Скидки врача до 100%",
		desc: "Право назначать скидку при приёме без дополнительного согласования.",
	},
	"finance.cashier_operations": {
		title: "Приём оплат и выдача чеков",
		desc: "Проведение наличных, безналичных оплат, использование депозитов и выдача фискальных чеков.",
	},
	"settings.clinic_manage": {
		title: "Настройки клиники и безопасности",
		desc: "Изменение реквизитов, интеграций, прав доступа и журналов аудита.",
	},
	"system.it_admin": {
		title: "Системное администрирование",
		desc: "Диагностика узлов, станции, очереди и резервные копии базы данных.",
	},
	"system.secrets.read": {
		title: "Просмотр статуса ключей",
		desc: "Отображение метаданных ключей интеграций без показа их значений.",
	},
	"system.secrets.write": {
		title: "Управление ключами интеграций",
		desc: "Сохранение и ротация зашифрованных ключей внешних сервисов и моделей.",
	},
};

export const SUPER_PERMISSIONS_MAP: Record<string, SuperPermissionInfo> = {
	"finance.reports_pnl": {
		badge: "Финансовая аналитика клиники",
		hint: "Коммерческая тайна: чистая выручка и прибыль клиники (владелец / главврач).",
		isCritical: true,
	},
	"payroll.view_all_staff": {
		badge: "Ведомости всех сотрудников",
		hint: "Конфиденциально: доступ к зарплатным табелям коллег.",
		isCritical: true,
	},
	"payroll.manage_rates": {
		badge: "Управление ставками оплаты",
		hint: "Финансовый контроль: установка процентных ставок и правил расчёта.",
		isCritical: true,
	},
	"patients.pii_full": {
		badge: "Защита клиентской базы",
		hint: "Просмотр полных контактов и персональных данных без маскировки.",
		isCritical: true,
	},
	"billing.discounts_unlimited": {
		badge: "Скидки врача до 100%",
		hint: "Позволяет врачу назначать любые скидки на приёме без согласования.",
		isCritical: false,
	},
	"settings.clinic_manage": {
		badge: "Настройки безопасности",
		hint: "Изменение реквизитов, прав доступа и журналов аудита.",
		isCritical: true,
	},
	"system.it_admin": {
		badge: "Системное администрирование",
		hint: "Резервные копии базы, станции и очереди интеграций (владелец / главврач / ИТ-администратор).",
		isCritical: true,
	},
	"system.secrets.read": {
		badge: "Статус ключей интеграций",
		hint: "Доступ только владельцу и системному администратору.",
		isCritical: true,
	},
	"system.secrets.write": {
		badge: "Ключи и секреты",
		hint: "Сохранение и ротация ключей шифрования (только владелец и системный администратор).",
		isCritical: true,
	},
};

const EXTENDED_DEFAULT_MATRICES: Readonly<
	Record<"marketer" | "lab_technician" | "system_admin", RolePermissionsMap>
> = {
	marketer: {
		"clinical.records.view": "none",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "read",
		"schedule.manage": "none",
		"patients.view_basic": "read",
		"patients.pii_full": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "read",
		"finance.cashier_operations": "none",
		"billing.discounts_unlimited": "none",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"settings.clinic_manage": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
	},
	lab_technician: {
		"clinical.records.view": "own",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "read",
		"schedule.view": "read",
		"schedule.manage": "none",
		"patients.view_basic": "read",
		"patients.pii_full": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "none",
		"finance.cashier_operations": "none",
		"billing.discounts_unlimited": "none",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"settings.clinic_manage": "none",
		"system.it_admin": "none",
		"system.secrets.read": "none",
		"system.secrets.write": "none",
	},
	system_admin: {
		"clinical.records.view": "none",
		"clinical.records.write": "none",
		"clinical.treatment_plans.manage": "none",
		"schedule.view": "read",
		"schedule.manage": "none",
		"patients.view_basic": "none",
		"patients.pii_full": "none",
		"finance.reports_pnl": "none",
		"finance.tariffs_manage": "read",
		"finance.cashier_operations": "none",
		"billing.discounts_unlimited": "none",
		"payroll.view_own": "own",
		"payroll.view_all_staff": "none",
		"payroll.manage_rates": "none",
		"settings.clinic_manage": "full",
		"system.it_admin": "full",
		"system.secrets.read": "full",
		"system.secrets.write": "full",
	},
};

export function isStandardGranularRole(role: string): role is GranularStaffRole {
	return (GRANULAR_STAFF_ROLES as readonly string[]).includes(role);
}

export function getDefaultRolePermissions(role: MatrixRoleId): RolePermissionsMap {
	if (isStandardGranularRole(role)) {
		return { ...(GRANULAR_ROLE_MATRIX[role] ?? {}) };
	}
	return { ...(EXTENDED_DEFAULT_MATRICES[role] ?? {}) };
}

export function buildAllTwelveRolesDefaultMatrix(): Record<MatrixRoleId, RolePermissionsMap> {
	return {
		owner: getDefaultRolePermissions("owner"),
		head_doctor: getDefaultRolePermissions("head_doctor"),
		doctor: getDefaultRolePermissions("doctor"),
		assistant: getDefaultRolePermissions("assistant"),
		senior_nurse: getDefaultRolePermissions("senior_nurse"),
		senior_admin: getDefaultRolePermissions("senior_admin"),
		registrar: getDefaultRolePermissions("registrar"),
		accountant: getDefaultRolePermissions("accountant"),
		curator: getDefaultRolePermissions("curator"),
		call_center_operator: getDefaultRolePermissions("call_center_operator"),
		marketer: getDefaultRolePermissions("marketer"),
		dental_technician: getDefaultRolePermissions("dental_technician"),
		lab_technician: getDefaultRolePermissions("lab_technician"),
		system_admin: getDefaultRolePermissions("system_admin"),
	};
}

export function buildPresetOverrides(
	presetId: RbacPresetId,
): Record<MatrixRoleId, RolePermissionsMap> {
	const base = buildAllTwelveRolesDefaultMatrix();
	if (presetId === "clinic_standard") {
		return base;
	}
	if (presetId === "doctor_autonomy") {
		return {
			...base,
			doctor: {
				...base.doctor,
				"clinical.records.view": "full",
				"clinical.records.write": "full",
				"clinical.treatment_plans.manage": "full",
				"schedule.view": "full",
				"schedule.manage": "own",
				"patients.view_basic": "full",
				"patients.pii_full": "full",
				"finance.tariffs_manage": "read",
				"payroll.view_own": "own",
				"billing.discounts_unlimited": "full",
				"finance.reports_pnl": "none",
				"payroll.view_all_staff": "none",
			},
		};
	}

	// strict_privacy
	const allKeys = PERMISSION_DEFINITIONS.map((p) => p.key);
	const restrictedMap = (
		roleMap: RolePermissionsMap,
		overrides: RolePermissionsMap,
	): RolePermissionsMap => {
		const next: RolePermissionsMap = { ...roleMap };
		for (const key of allKeys) {
			if (key in overrides && overrides[key]) {
				next[key] = overrides[key];
			}
		}
		return next;
	};

	return {
		...base,
		registrar: restrictedMap(base.registrar, {
			"patients.pii_full": "none",
			"finance.reports_pnl": "none",
			"billing.discounts_unlimited": "none",
		}),
		senior_admin: restrictedMap(base.senior_admin, {
			"patients.pii_full": "none",
			"finance.reports_pnl": "none",
		}),
		assistant: restrictedMap(base.assistant, {
			"patients.pii_full": "none",
			"finance.cashier_operations": "none",
		}),
		marketer: restrictedMap(base.marketer, {
			"patients.pii_full": "none",
			"patients.view_basic": "none",
		}),
	};
}
