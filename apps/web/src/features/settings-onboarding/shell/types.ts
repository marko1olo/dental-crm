import { resolveRoleStrict, type ClinicMode } from "@dental/shared";
import {
	SETTINGS_SECTIONS,
	canRoleAccessSetting,
	type SettingDefinition,
	type SettingScopeType,
	type SettingsSectionId,
	type SettingsSectionMeta,
	type SettingsStaffRole,
} from "@dental/shared/settings";
import {
	Building2,
	Cpu,
	CreditCard,
	Database,
	MessageSquare,
	Sparkles,
	Stethoscope,
	Terminal,
	User,
	Users,
	type LucideIcon,
} from "lucide-react";
import type { SettingsViewFeatureFlags } from "../../../views/settingsView/types.js";

export interface SettingsNavigationOptions {
	readonly hardwareDomain?: string | undefined;
}

export type SettingsSectionNavigateFn = (
	sectionId: SettingsSectionId,
	subTabId?: string,
	options?: SettingsNavigationOptions,
) => void;

export interface SettingsSubTabDefinition {
	readonly id: string;
	readonly label: string;
	readonly shortLabel?: string | undefined;
	readonly legacyTabId: string;
	readonly requiredFlag?: keyof SettingsViewFeatureFlags | undefined;
	readonly hiddenInSoloDoctor?: boolean | undefined;
	readonly adminInfraOnly?: boolean | undefined;
	readonly auditAdminOnly?: boolean | undefined;
}

export interface SettingsSectionBlueprint extends SettingsSectionMeta {
	readonly icon: LucideIcon;
	readonly subTabs: readonly SettingsSubTabDefinition[];
}

export const SETTINGS_SECTION_ICONS: Readonly<Record<SettingsSectionId, LucideIcon>> = {
	profile: User,
	clinic: Building2,
	team: Users,
	clinical: Stethoscope,
	finance: CreditCard,
	hardware: Cpu,
	integrations: MessageSquare,
	ai: Sparkles,
	data: Database,
	it_admin: Terminal,
};

export const SETTINGS_MOBILE_SUMMARY_BY_ID: Readonly<Record<SettingsSectionId, string>> = {
	profile: "Тема, профиль, звуки и защита",
	clinic: "Реквизиты, филиалы, кресла",
	team: "Сотрудники, смены и права",
	clinical: "Прайс, протоколы и шаблоны",
	finance: "Касса, налоги и зарплаты",
	hardware: "ККТ, сканеры и визиографы",
	integrations: "Мессенджеры, звонки и боты",
	ai: "Ассистент и голосовой ввод",
	data: "Бэкапы, перенос и аудит",
	it_admin: "Сервер, сеть и реестр",
};

export const SETTINGS_SECTION_SUBTABS: Readonly<
	Record<SettingsSectionId, readonly SettingsSubTabDefinition[]>
> = {
	profile: [
		{ id: "account", label: "Учётная запись", legacyTabId: "profile" },
		{ id: "parameters", label: "Параметры интерфейса", legacyTabId: "profile" },
	],
	clinic: [
		{ id: "general", label: "Реквизиты и график", legacyTabId: "clinic" },
		{ id: "modules", label: "Модули клиники", legacyTabId: "modules" },
		{ id: "parameters", label: "Параметры клиники", legacyTabId: "clinic" },
	],
	team: [
		{ id: "staff", label: "Сотрудники", legacyTabId: "staff" },
		{ id: "access", label: "Роли и права", legacyTabId: "access" },
		{ id: "parameters", label: "Параметры доступа", legacyTabId: "access" },
	],
	clinical: [
		{ id: "prices", label: "Прейскурант", legacyTabId: "prices" },
		{ id: "preferences", label: "Шаблоны и стиль врача", legacyTabId: "preferences" },
		{ id: "protocols", label: "Протоколы", legacyTabId: "protocols" },
		{
			id: "rules",
			label: "Правила приёма",
			legacyTabId: "rules",
			requiredFlag: "hasClinicalRules",
		},
		{ id: "procedure-boms", label: "Техкарты", legacyTabId: "procedure-boms" },
		{ id: "deep-clinical", label: "Автономия и карта", legacyTabId: "deep-clinical" },
	],
	finance: [
		{
			id: "commissions",
			label: "Комиссии и зарплата",
			legacyTabId: "commissions",
			hiddenInSoloDoctor: true,
		},
		{
			id: "insurance",
			label: "ДМС и страховые",
			legacyTabId: "insurance",
			requiredFlag: "hasInsuranceCoPay",
			hiddenInSoloDoctor: true,
		},
		{
			id: "reporting",
			label: "Отчётность",
			legacyTabId: "reporting",
			requiredFlag: "hasAnalyticsModule",
		},
		{ id: "cashbox", label: "Налоги, касса и СБП", legacyTabId: "commissions" },
	],
	hardware: [
		{ id: "devices", label: "Оборудование", legacyTabId: "hardware" },
		{ id: "sources", label: "Источники", legacyTabId: "sources" },
		{ id: "parameters", label: "Этот ПК", legacyTabId: "hardware" },
	],
	integrations: [
		{ id: "messengers", label: "Мессенджеры и рассылки", shortLabel: "Мессенджеры", legacyTabId: "telegram" },
		{
			id: "marketing",
			label: "Отзывы и запись",
			shortLabel: "Запись",
			legacyTabId: "marketing",
			requiredFlag: "hasMarketingModule",
			hiddenInSoloDoctor: true,
		},
		{ id: "medflex", label: "ПроДокторов и МедФлекс", shortLabel: "Агрегаторы", legacyTabId: "medflex" },
		{
			id: "bpmn",
			label: "Сценарии",
			shortLabel: "Сценарии",
			legacyTabId: "bpmn",
			hiddenInSoloDoctor: true,
		},
		{ id: "parameters", label: "Параметры каналов", shortLabel: "Параметры", legacyTabId: "telegram" },
	],
	ai: [
		{ id: "assistant", label: "ИИ и голос", legacyTabId: "ai" },
		{ id: "parameters", label: "Приватность и ключи", legacyTabId: "ai" },
	],
	data: [
		{ id: "imports", label: "Перенос базы", shortLabel: "Перенос", legacyTabId: "imports" },
		{ id: "backup", label: "Резервные копии", shortLabel: "Бэкапы", legacyTabId: "backup" },
		{
			id: "diagnostics",
			label: "Диагностика и система",
			shortLabel: "Диагностика",
			legacyTabId: "backup",
			adminInfraOnly: true,
		},
		{
			id: "audit",
			label: "Журнал действий",
			shortLabel: "Аудит",
			legacyTabId: "audit",
			auditAdminOnly: true,
		},
		{ id: "medlegal", label: "Юридический щит", shortLabel: "Щит", legacyTabId: "audit" },
		{ id: "history", label: "История настроек", shortLabel: "История", legacyTabId: "audit" },
	],
	it_admin: [{ id: "console", label: "Инженерные параметры", legacyTabId: "audit" }],
};

export const SETTINGS_SECTION_BLUEPRINTS: readonly SettingsSectionBlueprint[] =
	SETTINGS_SECTIONS.map((meta) => ({
		...meta,
		icon: SETTINGS_SECTION_ICONS[meta.id],
		subTabs: SETTINGS_SECTION_SUBTABS[meta.id],
	}));

const IT_ADMIN_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"system_admin",
	"head_doctor",
]);

/**
 * Явная RBAC-матрица видимости разделов Настроек для всех 12 ролей (+ marketer, lab_technician, system_admin).
 * Для роли `doctor` в режиме `solo_doctor` открываются управленческие разделы без команды.
 */
const ROLE_VISIBLE_SECTIONS: Readonly<Record<SettingsStaffRole, readonly SettingsSectionId[]>> = {
	owner: [
		"profile",
		"clinic",
		"team",
		"clinical",
		"finance",
		"hardware",
		"integrations",
		"ai",
		"data",
	],
	admin: [
		"profile",
		"clinic",
		"team",
		"clinical",
		"finance",
		"hardware",
		"integrations",
		"ai",
		"data",
	],
	head_doctor: [
		"profile",
		"clinic",
		"team",
		"clinical",
		"hardware",
		"integrations",
		"ai",
		"data",
	],
	manager: ["profile", "clinic", "team", "finance", "integrations", "data"],
	accountant: ["profile", "finance", "data"],
	senior_admin: ["profile", "clinic", "team", "finance", "hardware", "integrations"],
	administrator: ["profile", "clinic", "hardware", "integrations"],
	registrar: ["profile", "hardware"],
	doctor: ["profile", "clinical", "hardware", "ai"],
	senior_nurse: ["profile", "clinical", "integrations"],
	assistant: ["profile"],
	curator: ["profile", "integrations"],
	call_center_operator: ["profile"],
	marketer: ["profile", "integrations"],
	dental_technician: ["profile"],
	lab_technician: ["profile"],
	system_admin: ["profile", "clinic", "team", "hardware", "integrations", "ai", "data"],
};

const SOLO_DOCTOR_SECTIONS: readonly SettingsSectionId[] = [
	"profile",
	"clinic",
	"clinical",
	"finance",
	"hardware",
	"integrations",
	"ai",
	"data",
];

export interface SettingsVisibilityContext {
	readonly role?: string | null | undefined;
	readonly clinicMode?: ClinicMode | null | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly showItAdmin?: boolean | undefined;
	readonly flags?: SettingsViewFeatureFlags | undefined;
}

function isSettingsStaffRole(value: string): value is SettingsStaffRole {
	return Object.prototype.hasOwnProperty.call(ROLE_VISIBLE_SECTIONS, value);
}

export function normalizeStaffRoleForShell(
	rawRole?: string | null,
): SettingsStaffRole | "unknown" {
	const normalized = (rawRole ?? "").trim().toLowerCase();
	if (!normalized) return "unknown";
	if (isSettingsStaffRole(normalized)) {
		return normalized;
	}
	return resolveRoleStrict(normalized) ?? "unknown";
}

export function canRoleUseItAdminMode(rawRole?: string | null): boolean {
	const role = normalizeStaffRoleForShell(rawRole);
	return IT_ADMIN_ROLES.has(role);
}

export function isSoloClinicContext(ctx: SettingsVisibilityContext): boolean {
	return Boolean(
		ctx.isSoloDoctor ||
			ctx.clinicMode === "solo_doctor" ||
			ctx.clinicMode === "one_chair",
	);
}

export function getVisibleSettingsSections(
	ctx: SettingsVisibilityContext,
): readonly SettingsSectionBlueprint[] {
	const role = normalizeStaffRoleForShell(ctx.role);
	if (role === "unknown") return [];
	const isSolo = isSoloClinicContext(ctx);
	const allowItAdmin = Boolean(ctx.showItAdmin && canRoleUseItAdminMode(role));

	const baseAllowed =
		isSolo && (role === "doctor" || role === "owner" || role === "admin")
			? SOLO_DOCTOR_SECTIONS
			: ROLE_VISIBLE_SECTIONS[role];

	const allowedSet = new Set<SettingsSectionId>(baseAllowed);
	if (allowItAdmin) {
		allowedSet.add("it_admin");
	}

	return SETTINGS_SECTION_BLUEPRINTS.filter((section) => {
		if (section.id === "it_admin") {
			return allowItAdmin;
		}
		if (isSolo && section.hiddenInSoloMode) {
			return false;
		}
		return allowedSet.has(section.id);
	});
}

export function canRoleOpenSettingsSection(
	sectionId: SettingsSectionId,
	ctx: SettingsVisibilityContext,
): boolean {
	return getVisibleSettingsSections(ctx).some((s) => s.id === sectionId);
}

/**
 * In flexible solo mode, `team` remains hidden (0px) in navigation menus,
 * yet owners/admins navigating explicitly to #settings/staff or #settings/access
 * reach the requested screen instead of silently falling back to Profile.
 */
export function canRoleOpenExplicitSettingsDeepLink(
	sectionId: SettingsSectionId,
	ctx: SettingsVisibilityContext,
): boolean {
	if (canRoleOpenSettingsSection(sectionId, ctx)) {
		return true;
	}
	if (sectionId === "team" && isSoloClinicContext(ctx)) {
		const role = normalizeStaffRoleForShell(ctx.role);
		if (role === "unknown") return false;
		return ROLE_VISIBLE_SECTIONS[role].includes("team");
	}
	return false;
}

const DIAGNOSTICS_ADMIN_ROLES: ReadonlySet<SettingsStaffRole> = new Set([
	"owner",
	"admin",
	"system_admin",
	"head_doctor",
	"senior_admin",
	"administrator",
]);

const AUDIT_ADMIN_ROLES: ReadonlySet<SettingsStaffRole> = new Set([
	"owner",
	"head_doctor",
	"accountant",
]);

export function canRoleViewAuditJournal(ctx: SettingsVisibilityContext): boolean {
	if (isSoloClinicContext(ctx)) return true;
	const hasExplicitRole = Boolean(ctx.role && ctx.role.trim().length > 0);
	if (!hasExplicitRole) return true;
	const role = normalizeStaffRoleForShell(ctx.role);
	return role !== "unknown" && AUDIT_ADMIN_ROLES.has(role);
}

export function getVisibleSubTabsForSection(
	sectionId: SettingsSectionId,
	ctx: SettingsVisibilityContext,
): readonly SettingsSubTabDefinition[] {
	const isSolo = isSoloClinicContext(ctx);
	const flags = ctx.flags;
	const hasExplicitRole = Boolean(ctx.role && ctx.role.trim().length > 0);
	const role = normalizeStaffRoleForShell(ctx.role);
	const canViewAdminInfra =
		isSolo ||
		!hasExplicitRole ||
		(role !== "unknown" && DIAGNOSTICS_ADMIN_ROLES.has(role));
	const canViewAudit = canRoleViewAuditJournal(ctx);
	const list = SETTINGS_SECTION_SUBTABS[sectionId] ?? [];
	return list.filter((tab) => {
		if (isSolo && tab.hiddenInSoloDoctor) return false;
		if (tab.adminInfraOnly && !canViewAdminInfra) return false;
		if (tab.auditAdminOnly && !canViewAudit) return false;
		if (tab.requiredFlag && flags && flags[tab.requiredFlag] === false) return false;
		return true;
	});
}

export function resolveSubTabForSetting(def: SettingDefinition): string {
	switch (def.section) {
		case "profile":
			return "parameters";
		case "clinic":
			return def.key.startsWith("schedule.modules.") ? "modules" : "parameters";
		case "team":
			return "parameters";
		case "clinical":
			if (def.key.includes(".warehouse.") || def.key.includes(".materials.")) return "procedure-boms";
			return "deep-clinical";
		case "finance":
			return "cashbox";
		case "hardware":
			return "parameters";
		case "integrations":
			return "parameters";
		case "ai":
			return "parameters";
		case "data":
			return "history";
		case "it_admin":
			return "console";
	}
}

export function filterRegistryForSection(
	definitions: readonly SettingDefinition[],
	sectionId: SettingsSectionId,
	ctx: SettingsVisibilityContext,
): readonly SettingDefinition[] {
	const role = normalizeStaffRoleForShell(ctx.role);
	const isSolo = isSoloClinicContext(ctx);
	return definitions.filter((def) =>
		canRoleAccessSetting(def, {
			role,
			clinicMode: ctx.clinicMode ?? undefined,
			isSoloDoctor: isSolo,
			showItAdmin: Boolean(ctx.showItAdmin && canRoleUseItAdminMode(role)),
			section: sectionId,
		}),
	);
}

export interface SettingsBranchOption {
	readonly id: string;
	readonly name: string;
	readonly address?: string | null | undefined;
}

export interface SettingsWorkstationOption {
	readonly id: string;
	readonly displayName: string;
	readonly platform: string;
	readonly clinicId: string | null;
	readonly hardwareTier: string;
}

export interface SettingsScopeSelection {
	readonly scopeType: SettingScopeType;
	readonly branchId: string | null;
	readonly workstationId: string | null;
}
