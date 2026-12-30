/**
 * roleRegistry.ts — Единый источник истины (SSOT) для ролей сотрудников DENTE CRM (Zero-DDL).
 *
 * Правила:
 * - Импортирует только `zod` (нулевой риск циклических зависимостей).
 * - `users.role` и `user_invitations.role` хранятся в БД как `text NOT NULL`, поэтому
 *   валидация и нормализация ролей опираются строго на этот реестр.
 * - Роль `admin` НЕ повышается до `owner` (`executivePnl: false`).
 * - Роль `system_admin` честно возвращается из `resolveRoleStrict` как `"system_admin"`.
 * - Нераспознанные, пустые и внешние (`superadmin`) строки строго возвращают `null` / `"unknown"`.
 */

import { z } from "zod";

export const STAFF_ROLE_VALUES = [
	"owner",
	"admin",
	"system_admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"doctor",
	"senior_nurse",
	"assistant",
	"curator",
	"call_center_operator",
	"marketer",
	"dental_technician",
] as const;

export const staffRoleSchema = z.enum(STAFF_ROLE_VALUES);
export type StaffRole = z.infer<typeof staffRoleSchema>;

export const EXTENDED_ROLE_VALUES = [
	...STAFF_ROLE_VALUES,
	"lab_technician",
	"network_callcenter",
] as const;

export const extendedRoleSchema = z.enum(EXTENDED_ROLE_VALUES);
export type ExtendedRole = z.infer<typeof extendedRoleSchema>;

export type StaffRoleCategory =
	| "management"
	| "it"
	| "clinical"
	| "nursing"
	| "front_desk"
	| "finance"
	| "marketing"
	| "lab";

export type RoleAdminTier = "owner" | "it_admin" | "clinic_admin" | "none";

export interface RoleRegistryEntry {
	readonly id: ExtendedRole;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly sentenceLowerRu: string;
	readonly category: StaffRoleCategory;
	readonly assignable: boolean;
	readonly invitable: boolean;
	readonly executivePnl: boolean;
	readonly adminTier: RoleAdminTier;
}

/**
 * Явная карта алиасов ролей и врачебных специализаций к каноническим `StaffRole`.
 * Намеренно НЕ содержит `admin -> owner`, `superadmin` и неоднозначных сокращений вроде `chief`.
 */
export const ROLE_ALIAS_MAP: Readonly<Record<string, StaffRole>> = {
	director: "owner",
	chief_medical_officer: "head_doctor",
	chief_doctor: "head_doctor",
	clinician: "doctor",
	dentist: "doctor",
	therapist: "doctor",
	orthopedist: "doctor",
	surgeon: "doctor",
	orthodontist: "doctor",
	periodontist: "doctor",
	hygienist: "doctor",
	pediatric: "doctor",
	implantologist: "doctor",
	radiologist: "doctor",
	universal: "doctor",
	general: "doctor",
	head_nurse: "senior_nurse",
	nurse: "senior_nurse",
	senior_administrator: "senior_admin",
	receptionist: "registrar",
	reception: "registrar",
	admin_reception: "registrar",
	financier: "accountant",
	finance: "accountant",
	bookkeeper: "accountant",
	treatment_coordinator: "curator",
	coordinator: "curator",
	call_center: "call_center_operator",
	network_callcenter: "call_center_operator",
	callcenter: "call_center_operator",
	operator: "call_center_operator",
	marketing: "marketer",
	smm: "marketer",
	lab_technician: "dental_technician",
	technician: "dental_technician",
	ztl: "dental_technician",
};

export const ROLE_REGISTRY: Readonly<Record<ExtendedRole, RoleRegistryEntry>> = {
	owner: {
		id: "owner",
		labelRu: "Владелец клиники",
		shortLabelRu: "Владелец",
		sentenceLowerRu: "владелец клиники",
		category: "management",
		assignable: true,
		invitable: true,
		executivePnl: true,
		adminTier: "owner",
	},
	admin: {
		id: "admin",
		labelRu: "Администратор клиники",
		shortLabelRu: "Админ",
		sentenceLowerRu: "администратор клиники",
		category: "management",
		assignable: false,
		invitable: false,
		executivePnl: false,
		adminTier: "clinic_admin",
	},
	system_admin: {
		id: "system_admin",
		labelRu: "Системный администратор",
		shortLabelRu: "Системный админ",
		sentenceLowerRu: "системный администратор",
		category: "it",
		assignable: true,
		invitable: false,
		executivePnl: false,
		adminTier: "it_admin",
	},
	head_doctor: {
		id: "head_doctor",
		labelRu: "Главный врач",
		shortLabelRu: "Главврач",
		sentenceLowerRu: "главный врач",
		category: "clinical",
		assignable: true,
		invitable: true,
		executivePnl: true,
		adminTier: "clinic_admin",
	},
	manager: {
		id: "manager",
		labelRu: "Управляющий",
		shortLabelRu: "Управляющий",
		sentenceLowerRu: "управляющий",
		category: "management",
		assignable: true,
		invitable: true,
		executivePnl: true,
		adminTier: "clinic_admin",
	},
	accountant: {
		id: "accountant",
		labelRu: "Бухгалтер",
		shortLabelRu: "Бухгалтер",
		sentenceLowerRu: "бухгалтер",
		category: "finance",
		assignable: true,
		invitable: true,
		executivePnl: true,
		adminTier: "none",
	},
	senior_admin: {
		id: "senior_admin",
		labelRu: "Старший администратор",
		shortLabelRu: "Ст. админ",
		sentenceLowerRu: "старший администратор",
		category: "front_desk",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "clinic_admin",
	},
	administrator: {
		id: "administrator",
		labelRu: "Администратор ресепшена",
		shortLabelRu: "Администратор",
		sentenceLowerRu: "администратор ресепшена",
		category: "front_desk",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	registrar: {
		id: "registrar",
		labelRu: "Регистратор",
		shortLabelRu: "Регистратор",
		sentenceLowerRu: "регистратор",
		category: "front_desk",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	doctor: {
		id: "doctor",
		labelRu: "Врач-стоматолог",
		shortLabelRu: "Врач",
		sentenceLowerRu: "врач",
		category: "clinical",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	senior_nurse: {
		id: "senior_nurse",
		labelRu: "Старшая медсестра",
		shortLabelRu: "Старшая м/с",
		sentenceLowerRu: "старшая медсестра",
		category: "nursing",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	assistant: {
		id: "assistant",
		labelRu: "Ассистент врача",
		shortLabelRu: "Ассистент",
		sentenceLowerRu: "ассистент",
		category: "nursing",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	curator: {
		id: "curator",
		labelRu: "Куратор лечения",
		shortLabelRu: "Куратор",
		sentenceLowerRu: "куратор лечения",
		category: "front_desk",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	call_center_operator: {
		id: "call_center_operator",
		labelRu: "Оператор колл-центра",
		shortLabelRu: "Колл-центр",
		sentenceLowerRu: "оператор колл-центра",
		category: "front_desk",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	marketer: {
		id: "marketer",
		labelRu: "Маркетолог",
		shortLabelRu: "Маркетолог",
		sentenceLowerRu: "маркетолог",
		category: "marketing",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	dental_technician: {
		id: "dental_technician",
		labelRu: "Зубной техник",
		shortLabelRu: "Зубной техник",
		sentenceLowerRu: "зубной техник",
		category: "lab",
		assignable: true,
		invitable: true,
		executivePnl: false,
		adminTier: "none",
	},
	lab_technician: {
		id: "lab_technician",
		labelRu: "Зубной техник",
		shortLabelRu: "Зубной техник",
		sentenceLowerRu: "зубной техник",
		category: "lab",
		assignable: false,
		invitable: false,
		executivePnl: false,
		adminTier: "none",
	},
	network_callcenter: {
		id: "network_callcenter",
		labelRu: "Оператор единого колл-центра",
		shortLabelRu: "Колл-центр сети",
		sentenceLowerRu: "оператор единого колл-центра",
		category: "front_desk",
		assignable: false,
		invitable: false,
		executivePnl: false,
		adminTier: "none",
	},
};

const CANONICAL_ROLE_LOOKUP = new Map<string, StaffRole>(
	STAFF_ROLE_VALUES.map((role) => [role, role]),
);

/**
 * Строгая нормализация роли сотрудника (fail-closed).
 * - Сохраняет `system_admin` и `admin` как самостоятельные роли (не повышает `admin` до `owner`).
 * - Разрешает только явные алиасы из `ROLE_ALIAS_MAP`.
 * - На пустое значение, опечатку, prototype-ключи и `superadmin` возвращает `null`.
 */
export function resolveRoleStrict(raw: string | null | undefined): StaffRole | null {
	if (typeof raw !== "string") return null;
	const normalized = raw.trim().toLowerCase();
	if (!normalized) return null;

	const direct = CANONICAL_ROLE_LOOKUP.get(normalized);
	if (direct) return direct;

	if (Object.hasOwn(ROLE_ALIAS_MAP, normalized)) {
		return ROLE_ALIAS_MAP[normalized] ?? null;
	}
	return null;
}

/**
 * Нормализация роли для UI и логов (fail-closed: неизвестное значение -> `"unknown"`).
 */
export function resolveRoleOrUnknown(
	raw: string | null | undefined,
): StaffRole | "unknown" {
	return resolveRoleStrict(raw) ?? "unknown";
}
