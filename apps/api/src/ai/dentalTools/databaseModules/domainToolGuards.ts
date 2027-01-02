/**
 * domainToolGuards.ts — Shared RBAC, solo_doctor, 2-phase confirmation, UUIDv7,
 * and integer *Kopecks serialization helpers for full-CRM multiplexed domain tools.
 *
 * Strictly fail-closed on privileged permissions (analytics.pnl, payroll.read, audit,
 * cashbox administration, settings.write, communications.write).
 */

import { formatKopecksToRub, generateUuidV7 } from "@dental/shared";
import {
	fetchRoleMatrixOverrides,
	isExecutiveRole,
	permissionRefusalMessage,
	roleHasPermission,
	roleHasPermissionWithOverrides,
	type ClinicalPermissionContext,
	type Permission,
} from "../../../security/permissions.js";
import type { DentalToolContext } from "../types.js";

export interface ToolErrorOutcome {
	readonly success: false;
	readonly code: "FORBIDDEN_ROLE" | "SOLO_MODE_HIDDEN" | "VALIDATION_ERROR" | "NOT_FOUND" | "CONFLICT" | "CONFIRMATION_REQUIRED";
	readonly statusCode: 400 | 403 | 404 | 409;
	readonly error: string;
	readonly message: string;
	readonly recoverable: true;
	readonly confirmationRequired?: true | undefined;
	readonly status?: "confirmation_required" | undefined;
}

export function isSoloDoctorMode(context: DentalToolContext): boolean {
	return context.clinicMode?.trim().toLowerCase() === "solo_doctor";
}

export function effectiveUserRole(context: DentalToolContext): string | undefined {
	const raw = context.userRole;
	return typeof raw === "string" && raw.trim().length > 0
		? raw.trim().toLowerCase()
		: undefined;
}

export function isNonSoloDoctorRole(context: DentalToolContext): boolean {
	return effectiveUserRole(context) === "doctor" && !isSoloDoctorMode(context);
}

export function buildForbiddenOutcome(message: string): ToolErrorOutcome {
	return {
		success: false,
		code: "FORBIDDEN_ROLE",
		statusCode: 403,
		error: message,
		message,
		recoverable: true,
	};
}

export function buildSoloHiddenOutcome(moduleLabelRu: string): ToolErrorOutcome {
	const message = `Модуль «${moduleLabelRu}» отключён в режиме соло-практики.`;
	return {
		success: false,
		code: "SOLO_MODE_HIDDEN",
		statusCode: 403,
		error: message,
		message,
		recoverable: true,
	};
}

export function buildNotFoundOutcome(message: string): ToolErrorOutcome {
	return {
		success: false,
		code: "NOT_FOUND",
		statusCode: 404,
		error: message,
		message,
		recoverable: true,
	};
}

export function buildConflictOutcome(message: string): ToolErrorOutcome {
	return {
		success: false,
		code: "CONFLICT",
		statusCode: 409,
		error: message,
		message,
		recoverable: true,
	};
}

export function buildValidationOutcome(message: string): ToolErrorOutcome {
	return {
		success: false,
		code: "VALIDATION_ERROR",
		statusCode: 400,
		error: message,
		message,
		recoverable: true,
	};
}

/**
 * Checks RBAC permission fail-closed using the canonical permission matrix.
 * In solo_doctor mode, the practicing solo owner retains operational authority
 * over their own cashbox, analytics, and settings (Mandate 8n).
 */
export function checkToolPermission(
	context: DentalToolContext,
	permission: Permission,
	options?: { readonly allowSoloDoctorOverride?: boolean | undefined },
): ToolErrorOutcome | null {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome(
			"Роль сотрудника не определена. Авторизуйтесь для выполнения действия.",
		);
	}
	if (options?.allowSoloDoctorOverride && role === "doctor" && isSoloDoctorMode(context)) {
		return null;
	}
	if (!roleHasPermission(role, permission)) {
		return buildForbiddenOutcome(permissionRefusalMessage(role, permission));
	}
	return null;
}

/**
 * Executive PnL & Marketing ROI check (owner / head_doctor / manager / accountant,
 * plus solo_doctor for their own single-chair practice).
 * Strictly denies admin / administrator / registrar / curator / non-solo doctor.
 */
export function checkExecutivePnlPermission(
	context: DentalToolContext,
): ToolErrorOutcome | null {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome(
			"Роль сотрудника не определена. Доступ к финансовой аналитике запрещён.",
		);
	}
	if (role === "doctor" && isSoloDoctorMode(context)) {
		return null;
	}
	if (!isExecutiveRole(role)) {
		return buildForbiddenOutcome(permissionRefusalMessage(role, "analytics.pnl"));
	}
	return null;
}

/**
 * Async variant of `checkToolPermission` that honors DB-stored `roleMatrixOverrides`
 * inside a tenant READ ONLY TX (`FORCE RLS`-safe via `fetchRoleMatrixOverrides`).
 */
export async function checkToolPermissionWithOverrides(
	context: DentalToolContext,
	permission: Permission,
	options?: {
		readonly allowSoloDoctorOverride?: boolean | undefined;
		readonly clinicalContext?: ClinicalPermissionContext | null | undefined;
	},
): Promise<ToolErrorOutcome | null> {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome(
			"Роль сотрудника не определена. Авторизуйтесь для выполнения действия.",
		);
	}
	if (options?.allowSoloDoctorOverride && role === "doctor" && isSoloDoctorMode(context)) {
		return null;
	}
	if (role === "owner") {
		return null;
	}
	const overrides = await fetchRoleMatrixOverrides(context.organizationId);
	if (
		!roleHasPermissionWithOverrides(
			role,
			permission,
			overrides,
			options?.clinicalContext ?? context.clinicalContext,
		)
	) {
		return buildForbiddenOutcome(permissionRefusalMessage(role, permission));
	}
	return null;
}

export function resolveExecutivePnlWithOverrides(
	role: string,
	overrides: Record<string, Record<string, string | boolean>> | null | undefined,
): boolean {
	const normalizedRole = role.toLowerCase().trim();
	if (!normalizedRole || normalizedRole === "unknown") return false;
	if (normalizedRole === "owner") return true;
	const aliasTarget =
		normalizedRole === "marketing" || normalizedRole === "smm"
			? "marketer"
			: normalizedRole === "financier" || normalizedRole === "finance" || normalizedRole === "bookkeeper"
				? "accountant"
				: normalizedRole === "chief_doctor"
					? "head_doctor"
					: normalizedRole === "call_center" || normalizedRole === "callcenter" || normalizedRole === "operator"
						? "call_center_operator"
						: undefined;
	const roleOverrides =
		overrides?.[normalizedRole] ?? (aliasTarget ? overrides?.[aliasTarget] : undefined);
	const directPnl = roleOverrides?.["analytics.pnl"];
	const granularPnl = roleOverrides?.["finance.reports_pnl"];
	// Explicit deny on either key MUST win before any grant check (A59-21).
	if (
		directPnl === false ||
		directPnl === "none" ||
		granularPnl === false ||
		granularPnl === "none"
	) {
		return false;
	}
	if (
		directPnl === true ||
		directPnl === "full" ||
		directPnl === "read" ||
		granularPnl === true ||
		granularPnl === "full" ||
		granularPnl === "read"
	) {
		return true;
	}
	return (
		isExecutiveRole(normalizedRole) ||
		roleHasPermissionWithOverrides(normalizedRole, "analytics.pnl", overrides)
	);
}

/**
 * Async variant of `checkExecutivePnlPermission` that honors DB-stored `roleMatrixOverrides`
 * (including explicit revocation of `analytics.pnl` / `finance.reports_pnl` for non-owner roles
 * and explicit grants while ignoring bare `analytics.read`).
 */
export async function checkExecutivePnlPermissionWithOverrides(
	context: DentalToolContext,
): Promise<ToolErrorOutcome | null> {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome(
			"Роль сотрудника не определена. Доступ к финансовой аналитике запрещён.",
		);
	}
	if (role === "owner" || (role === "doctor" && isSoloDoctorMode(context))) {
		return null;
	}
	const overrides = await fetchRoleMatrixOverrides(context.organizationId);
	if (!resolveExecutivePnlWithOverrides(role, overrides)) {
		return buildForbiddenOutcome(permissionRefusalMessage(role, "analytics.pnl"));
	}
	return null;
}

/**
 * Strict owner / system_admin guard (aligned with backupRoutes.ts).
 * Also allows a practicing solo_doctor owner in single-chair solo_doctor mode.
 * Strictly denies legacy admin, administrator, manager, head_doctor, non-solo doctor, registrar, etc.
 */
export function checkOwnerOrSystemAdminPermission(
	context: DentalToolContext,
	actionLabelRu: string,
): ToolErrorOutcome | null {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome(
			`Роль сотрудника не определена. Действие «${actionLabelRu}» запрещено.`,
		);
	}
	if (role === "owner" || role === "system_admin") {
		return null;
	}
	if (role === "doctor" && isSoloDoctorMode(context)) {
		return null;
	}
	return buildForbiddenOutcome(
		`Действие «${actionLabelRu}» доступно только владельцу или системному администратору клиники.`,
	);
}

/**
 * Strict owner / admin / system_admin guard for audit log & RBAC-sensitive actions.
 * Strictly denies doctor, registrar, curator, assistant, marketer, etc.
 */
export function checkOwnerOrAdminPermission(
	context: DentalToolContext,
	actionLabelRu: string,
): ToolErrorOutcome | null {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome(
			`Роль сотрудника не определена. Действие «${actionLabelRu}» запрещено.`,
		);
	}
	if (role === "owner" || role === "admin" || role === "system_admin") {
		return null;
	}
	if (role === "doctor" && isSoloDoctorMode(context)) {
		return null;
	}
	return buildForbiddenOutcome(
		`Действие «${actionLabelRu}» доступно только владельцу или администратору клиники.`,
	);
}

/**
 * Strict non-solo doctor restriction (Mandate 8n):
 * non-solo doctors do NOT have access to cashbox shifts/POS/expenses/refunds,
 * marketing ROI, or clinic audit logs.
 */
export function checkCashboxStaffAllowed(
	context: DentalToolContext,
	actionLabelRu: string,
): ToolErrorOutcome | null {
	if (isNonSoloDoctorRole(context)) {
		return buildForbiddenOutcome(
			`Операция «${actionLabelRu}» в кассе недоступна врачу в командной клинике. Обратитесь к администратору кассы.`,
		);
	}
	return null;
}

export function checkTwoPhaseConfirmation(
	confirmed: boolean | undefined,
	context: DentalToolContext,
	summaryRu: string,
): ToolErrorOutcome | null {
	if (confirmed === false || (context.requireConfirmation && confirmed !== true)) {
		const message = `Требуется подтверждение: ${summaryRu}.`;
		return {
			success: false,
			code: "CONFIRMATION_REQUIRED",
			statusCode: 409,
			status: "confirmation_required",
			confirmationRequired: true,
			error: message,
			message,
			recoverable: true,
		};
	}
	return null;
}

export function resolvePatientId(
	argPatientId: string | undefined,
	context: DentalToolContext,
): string | null {
	const candidate = argPatientId?.trim() || context.patientId?.trim();
	return candidate && candidate.length > 0 ? candidate : null;
}

export function readActionName(rawArgs: unknown): string {
	if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
		return "";
	}
	const action = Reflect.get(rawArgs, "action");
	return typeof action === "string" ? action.trim().toLowerCase() : "";
}

export function formatMoney(kopecks: bigint | number): {
	readonly kopecks: string;
	readonly formatted: string;
} {
	const big = typeof kopecks === "bigint" ? kopecks : BigInt(Math.trunc(kopecks));
	return {
		kopecks: big.toString(),
		formatted: formatKopecksToRub(big),
	};
}

export function createMutationIdempotencyKey(explicit?: string | undefined): string {
	const trimmed = explicit?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : generateUuidV7();
}
