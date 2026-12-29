/**
 * permissionChecks.ts — проверки прав ролей и формирование человекочитаемых отказов.
 */

import { normalizeStaffRole, normalizeStaffRoleToCanonical } from "@dental/shared";
import {
	type Permission,
	ROLE_PERMISSIONS,
	ROLES_IN_MATRIX,
} from "./permissionMatrix.js";

/**
 * Соответствие прав Fastify бэкенда гранулярным ключам веб-интерфейса матрицы прав.
 */
export const BACKEND_TO_GRANULAR_PERMISSIONS_MAP: Record<Permission, readonly string[]> = {
	"schedule.read": ["schedule.view"],
	"schedule.write": ["schedule.manage"],
	"patients.read": ["patients.view_basic", "patients.pii_full"],
	"patients.write": ["patients.manage"],
	"clinical.read": ["clinical.records.view"],
	"clinical.write": ["clinical.records.write", "clinical.treatment_plans.manage"],
	"finance.read": ["finance.cashier_operations", "finance.reports_pnl", "finance.tariffs_manage"],
	"finance.write": ["finance.cashier_operations", "finance.refunds", "finance.tariffs_manage"],
	"analytics.read": ["finance.reports_pnl"],
	"analytics.pnl": ["finance.reports_pnl"],
	"analytics.fraud_audit": ["analytics.fraud_audit"],
	"payroll.read": ["payroll.view_all_staff"],
	"payroll.read.own": ["payroll.view_own"],
	"inventory.read": ["inventory.materials_writeoff", "inventory.warehouse_manage", "inventory.sanpin_journals"],
	"inventory.write": ["inventory.materials_writeoff", "inventory.warehouse_manage", "inventory.sanpin_journals"],
	"settings.read": ["settings.clinic_manage", "settings.staff_authority"],
	"settings.write": ["settings.clinic_manage", "settings.staff_authority"],
	"egisz.submit": ["egisz.send_records"],
	"communications.read": ["communications.send_messages"],
	"communications.write": ["communications.send_messages"],
	"agent.read": ["agent.read"],
	"agent.write": ["agent.write"],
	"workstation.read": ["workstation.read"],
	"workstation.write": ["workstation.write"],
	"system.it_admin": ["system.it_admin"],
	"system.secrets.read": ["system.secrets.read"],
	"system.secrets.write": ["system.secrets.write"],
};

/**
 * Явный резолвер гранулярных алиасов ролей ДО вызова normalizeStaffRoleToCanonical.
 * Предотвращает тихую эскалацию привилегий (например, "call_center" -> "administrator",
 * "finance"/"bookkeeper" -> "manager" с чужими клиническими/кассовыми правами).
 */
const GRANULAR_ROLE_ALIAS_MAP: Readonly<Record<string, string>> = {
	call_center: "call_center_operator",
	callcenter: "call_center_operator",
	operator: "call_center_operator",
	marketing: "marketer",
	smm: "marketer",
	financier: "accountant",
	finance: "accountant",
	bookkeeper: "accountant",
	lab_technician: "dental_technician",
};

/** Права роли. Неизвестная роль не получает ничего. */
export function permissionsForRole(
	role: string | null | undefined,
): readonly Permission[] {
	if (!role) return [];
	const normalized = role.toLowerCase().trim();
	const aliased = GRANULAR_ROLE_ALIAS_MAP[normalized];
	const direct =
		ROLE_PERMISSIONS[normalized] ??
		(aliased ? ROLE_PERMISSIONS[aliased] : undefined);
	if (direct) return direct;
	const canonical = normalizeStaffRoleToCanonical(normalized);
	if (canonical && canonical !== "unknown") {
		return ROLE_PERMISSIONS[canonical] ?? [];
	}
	return [];
}

export function roleHasPermission(
	role: string | null | undefined,
	permission: Permission,
): boolean {
	return permissionsForRole(role).includes(permission);
}

/**
 * Executive-роли выводятся из матрицы, а не переписываются рядом с ней (S14-2).
 *
 * Executive — это роли, которым матрица выдала право `analytics.pnl` (P&L
 * аналитика руководителя клиники). Прежде guard аналитики и сетевой маршрут
 * держали каждый собственный хардкод-Set; при изменении матрицы копии молча
 * расходились с ней: роль теряла доступ к P&L или получала его мимо матрицы.
 */
export function executiveRolesFromMatrix(): ReadonlySet<string> {
	const roles = new Set<string>();
	for (const role of ROLES_IN_MATRIX) {
		if (ROLE_PERMISSIONS[role]?.includes("analytics.pnl")) {
			roles.add(role);
		}
	}
	return roles;
}

/**
 * Членство в executive-ролях с разрешением алиасов (S14-2).
 *
 * Роль с СОБСТВЕННОЙ строкой в матрице доверяет только ей: `admin` остаётся
 * без P&L, хотя общая гранулярная матрица нормализует это написание к owner
 * (Мандат 8n). Алиас без собственной строки (`chief_doctor`, `director`)
 * резолвится через гранулярную нормализацию общей матрицы — chief_doctor
 * доходит до head_doctor с его analytics.pnl, director — до owner.
 */
export function isExecutiveRole(role: string | null | undefined): boolean {
	if (!role) return false;
	const normalized = role.toLowerCase().trim();
	const aliased = GRANULAR_ROLE_ALIAS_MAP[normalized];
	const direct =
		ROLE_PERMISSIONS[normalized] ??
		(aliased ? ROLE_PERMISSIONS[aliased] : undefined);
	if (direct) return direct.includes("analytics.pnl");
	return roleHasPermission(normalizeStaffRole(normalized), "analytics.pnl");
}

export interface ClinicalPermissionContext {
	clinicalRole?: string | null | undefined;
	canSignMedicalRecords?: boolean | undefined;
	isMedicalWorker?: boolean | undefined;
	specialties?: readonly string[] | null | undefined;
}

function hasAdminClinicalWriteAuthority(
	permission: "clinical.write" | "egisz.submit",
	clinicalContext?: ClinicalPermissionContext | null | undefined,
): boolean {
	if (!clinicalContext) return false;
	if (clinicalContext.isMedicalWorker === false) return false;
	if (clinicalContext.canSignMedicalRecords === true) return true;
	const clinRole = clinicalContext.clinicalRole?.trim().toLowerCase();
	if (clinRole && clinRole !== "admin" && clinRole !== "owner") {
		if (roleHasPermission(clinRole, permission)) {
			return true;
		}
	}
	if (Array.isArray(clinicalContext.specialties)) {
		for (const rawSpecialty of clinicalContext.specialties) {
			const specialty = rawSpecialty.trim().toLowerCase();
			if (
				specialty &&
				specialty !== "admin" &&
				specialty !== "owner" &&
				roleHasPermission(specialty, permission)
			) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Проверка прав роли с учетом сохраненных в БД переопределений матрицы прав (roleMatrixOverrides).
 * Поддерживает как прямые ключи backend-прав (e.g. "finance.write"), так и гранулярные ключи UI.
 * Для роли `admin` права `clinical.write` и `egisz.submit` разрешены только при подтверждённой
 * врачебной квалификации / праве подписи ЭМК и без `isMedicalWorker: false`.
 */
export function roleHasPermissionWithOverrides(
	role: string | null | undefined,
	permission: Permission,
	overrides?: Record<string, Record<string, string | boolean>> | null,
	clinicalContext?: ClinicalPermissionContext | null | undefined,
): boolean {
	if (!role) return false;
	const normalizedRole = role.toLowerCase().trim();
	if (!normalizedRole || normalizedRole === "unknown") return false;

	// Владелец клиники обладает безусловным доступом (Мандат 8e / 8n)
	if (normalizedRole === "owner") {
		return true;
	}

	// Системный администратор без подтверждённой врачебной роли / права подписи ЭМК
	// не получает clinical.write и egisz.submit даже через переопределения матрицы прав.
	if (
		normalizedRole === "admin" &&
		(permission === "clinical.write" || permission === "egisz.submit") &&
		!hasAdminClinicalWriteAuthority(permission, clinicalContext)
	) {
		return false;
	}

	if (overrides && typeof overrides === "object") {
		const aliasedRole = GRANULAR_ROLE_ALIAS_MAP[normalizedRole];
		const hasDirectOrAliasedMatrixRow = Boolean(
			ROLE_PERMISSIONS[normalizedRole] ||
				(aliasedRole && ROLE_PERMISSIONS[aliasedRole]),
		);
		const canonical = hasDirectOrAliasedMatrixRow
			? "unknown"
			: normalizeStaffRoleToCanonical(normalizedRole);
		const roleRules =
			overrides[normalizedRole] ??
			(aliasedRole ? overrides[aliasedRole] : undefined) ??
			(canonical !== "unknown" ? overrides[canonical] : undefined);

		if (roleRules && typeof roleRules === "object") {
			// 1. Проверяем прямое совпадение по имени backend-права (например "clinical.write")
			const directVal = roleRules[permission];
			if (directVal !== undefined) {
				if (directVal === "none" || directVal === false) return false;
				if (
					directVal === "full" ||
					directVal === true ||
					(permission.endsWith(".read") && (directVal === "read" || directVal === "own"))
				) {
					return true;
				}
			}

			// 2. Проверяем соответствие гранулярным ключам интерфейса
			const granularKeys = BACKEND_TO_GRANULAR_PERMISSIONS_MAP[permission] ?? [];
			if (granularKeys.length > 0) {
				const values = granularKeys
					.map((k) => roleRules[k])
					.filter((v): v is string | boolean => v !== undefined);

				if (values.length > 0) {
					const hasFull = values.some(
						(v) => v === "full" || v === true,
					);
					const hasRead = values.some(
						(v) => v === "read" || v === "own" || v === "full" || v === true,
					);
					const allNone = values.every(
						(v) => v === "none" || v === false,
					);

					if (allNone) return false;
					if (permission.endsWith(".read") && hasRead) return true;
					if (hasFull) return true;
				}
			}
		}
	}

	// По умолчанию проверяем базовую матрицу прав
	return roleHasPermission(role, permission);
}

/* ==================================================================== */
/*  ТЕКСТ ОТКАЗА ДЛЯ ЧЕЛОВЕКА                                            */
/* ==================================================================== */

/**
 * Русские подписи ролей.
 */
const ROLE_LABELS: Record<string, string> = {
	owner: "владелец клиники",
	admin: "администратор с полным доступом",
	head_doctor: "главный врач",
	manager: "управляющий",
	accountant: "бухгалтер",
	senior_admin: "старший администратор",
	administrator: "администратор ресепшена",
	registrar: "регистратор ресепшена",
	doctor: "врач",
	senior_nurse: "старшая медсестра",
	assistant: "ассистент",
	curator: "куратор лечения",
	marketer: "маркетолог",
	lab_technician: "зубной техник",
	dental_technician: "зубной техник",
	system_admin: "системный администратор",
	call_center_operator: "оператор колл-центра",
	network_callcenter: "оператор единого колл-центра",
};

/**
 * Что право РАЗРЕШАЕТ ДЕЛАТЬ, словами сотрудника. Ключ права в текст не попадает
 * — он остаётся отдельным машинным полем ответа, которым клиент различает
 * состояния. Тип `Record<Permission, string>` закрыт: новое право не
 * скомпилируется без подписи.
 */
const PERMISSION_ACTIONS: Record<Permission, string> = {
	"schedule.read": "смотреть расписание приёмов",
	"schedule.write": "менять расписание приёмов",
	"patients.read": "смотреть картотеку пациентов",
	"patients.write": "менять картотеку пациентов",
	"clinical.read": "смотреть медицинскую документацию",
	"clinical.write": "заполнять медицинскую документацию",
	"finance.read": "смотреть оплаты и кассу",
	"finance.write": "проводить оплаты и возвраты",
	"analytics.read": "смотреть отчёты клиники",
	"analytics.pnl": "смотреть финансовую аналитику и денежный поток",
	"analytics.fraud_audit": "смотреть аудит финансовых расхождений и аномалий",
	"payroll.read": "смотреть выплаты врачам клиники",
	"payroll.read.own": "смотреть свои выплаты",
	"inventory.read": "смотреть склад материалов",
	"inventory.write": "менять остатки на складе",
	"settings.read": "смотреть настройки клиники",
	"settings.write": "менять настройки клиники",
	"egisz.submit": "отправлять документы в ЕГИСЗ",
	"communications.read": "смотреть переписку с пациентами",
	"communications.write": "отправлять сообщения и рассылки пациентам",
	"agent.read": "управлять ИИ-ассистентом клиники",
	"agent.write": "настраивать сценарии ИИ-ассистента",
	"workstation.read": "просматривать файлы рабочей станции",
	"workstation.write": "управлять оборудованием и файлами рабочей станции",
	"system.it_admin": "управлять системными и сетевыми параметрами",
	"system.secrets.read": "просматривать статус ключей и интеграций",
	"system.secrets.write": "управлять ключами шифрования и секретами интеграций",
};

/**
 * Роли, которые клиника действительно может назначить сотруднику.
 *
 * ЗАЧЕМ ФИЛЬТР, А НЕ ВСЯ МАТРИЦА. В матрице есть легаси-написание `admin` (полные
 * права), которого нет в `staffRoleSchema` — той самой схеме, по которой
 * `/api/auth/invites/create` отвергает роль (`routes/auth.ts`, тест
 * `tests/routes/inviteRoleGuard.test.ts`). Назвать эту роль в подсказке значило
 * бы отправить человека к сотруднику, которого в его клинике не бывает: экран
 * приглашения такую должность не предлагает. Права роль сохраняет, в подсказке
 * не участвует.
 */
const ASSIGNABLE_ROLES: ReadonlySet<string> = new Set<string>(
	ROLES_IN_MATRIX.filter((role) => role !== "admin"),
);

/**
 * Кого просить — подписями ролей. Источник один: та же матрица `ROLE_PERMISSIONS`,
 * поэтому изменение прав меняет подсказку само, без второго списка. Роль без
 * подписи в список не попадает (латиницы на экране быть не должно), и это ловит
 * тест полноты словаря, а не человек на экране.
 */
export function roleLabelsWithPermission(permission: Permission): string[] {
	const labels: string[] = [];
	const seen = new Set<string>();
	for (const role of Object.keys(ROLE_PERMISSIONS)) {
		if (!ASSIGNABLE_ROLES.has(role)) continue;
		if (!ROLE_PERMISSIONS[role]?.includes(permission)) continue;
		const label = ROLE_LABELS[role];
		if (label && !seen.has(label)) {
			seen.add(label);
			labels.push(label);
		}
	}
	return labels;
}

export function joinRoleLabels(labels: readonly string[]): string {
	const unique = Array.from(new Set(labels.filter((label) => label.length > 0)));
	if (unique.length <= 1) return unique[0] ?? "";
	return `${unique.slice(0, -1).join(", ")} и ${unique[unique.length - 1]}`;
}

/**
 * Подписи ролей хранятся строчными, потому что чаще стоят в середине фразы
 * («Это могут владелец клиники и врач»). В начале предложения нужна заглавная —
 * иначе отказ выглядит обрывком чужого текста.
 */
function capitalizeFirst(text: string): string {
	return text.length === 0 ? text : (text[0] ?? "").toUpperCase() + text.slice(1);
}

/**
 * Отказ по роли человеческими словами: что нельзя, кому это можно и что делать.
 *
 * Причина не выдумывается. Сервер знает ровно две вещи — какое действие закрыто и
 * какая роль в токене; обе и названы. Если роли в матрице нет (устаревшая или
 * испорченная запись сотрудника), прав у неё нет вовсе — так и сказано, и
 * следующий шаг другой: роль нужно выбрать заново, а не искать коллегу.
 */
export function permissionRefusalMessage(
	role: string | null | undefined,
	permission: Permission,
): string {
	const action = PERMISSION_ACTIONS[permission];
	const normalizedRole = role ? role.toLowerCase().trim() : "";
	const aliasedRole = normalizedRole
		? GRANULAR_ROLE_ALIAS_MAP[normalizedRole]
		: undefined;
	const roleLabel = normalizedRole
		? (ROLE_LABELS[normalizedRole] ??
			(aliasedRole ? ROLE_LABELS[aliasedRole] : undefined))
		: undefined;
	if (!roleLabel) {
		return (
			`Ваша роль в клинике не настроена, поэтому ${action} ей не разрешено. ` +
			"Попросите владельца клиники выбрать вам роль в настройках."
		);
	}
	const allowed = roleLabelsWithPermission(permission);
	if (allowed.length === 0) {
		return `Ни одна роль клиники не может ${action}. Обратитесь к владельцу клиники.`;
	}
	/*
	 * Заглавная буква и точка на месте, а слова «действие недоступно» в начале
	 * НЕТ намеренно: клиент подставляет фразу после своего заголовка
	 * (`AppHelpers.responseErrorMessage`: `${fallback}: ${message}`), и с таким
	 * началом получалось «Действие не выполнено: Действие недоступно: …».
	 */
	return (
		`${capitalizeFirst(roleLabel)} не может ${action}. ` +
		`${allowed.length === 1 ? "Это может" : "Это могут"} ${joinRoleLabels(allowed)}. ` +
		"Попросите кого-то из них выполнить действие; если роль указана неверно, её меняет владелец клиники в настройках."
	);
}
