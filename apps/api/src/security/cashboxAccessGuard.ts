/**
 * cashboxAccessGuard.ts — Shared SSOT guard enforcing Mandate 8n for cashbox/expenses routes.
 *
 * - In `solo_doctor` / `one_chair` mode (single-chair practice), a practicing `doctor` retains
 *   full access to their own cashbox shifts, payments, refunds, and expenses.
 * - In multi-chair clinics (`small_clinic` / `network_clinic`), a regular `doctor` is denied
 *   with HTTP 403 and a clear Russian message (without exposing `analytics.pnl` jargon).
 * - Non-doctor roles defer to the canonical `ROLE_PERMISSIONS` matrix (with DB overrides).
 */

import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx } from "../db/rls.js";
import { organizations } from "../db/schema/auth.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
	type Permission,
} from "./permissions.js";
import type { VerifiedPrincipal } from "./unifiedAuthPerimeter.js";

const CASHBOX_SOLO_CLINIC_MODES: ReadonlySet<string> = new Set([
	"solo_doctor",
	"one_chair",
]);

export const CASHBOX_TEAM_DOCTOR_REFUSAL_MESSAGE =
	"В клинике с командой работа с кассой, сменами, возвратами и расходами закрыта для врача. Обратитесь к администратору, бухгалтеру или руководителю клиники.";

export function isSoloCashboxClinicMode(
	clinicMode: string | null | undefined,
): boolean {
	if (!clinicMode) return false;
	return CASHBOX_SOLO_CLINIC_MODES.has(clinicMode.trim().toLowerCase());
}

export function isNonSoloDoctorInCashbox(
	role: string | null | undefined,
	clinicMode: string | null | undefined,
): boolean {
	const normalizedRole = (role ?? "").trim().toLowerCase();
	return normalizedRole === "doctor" && !isSoloCashboxClinicMode(clinicMode);
}

export function buildCashboxPermissionCheck(
	permission: Permission | { readonly anyOf: readonly Permission[] },
) {
	return {
		customCheck: async (
			principal: VerifiedPrincipal,
			_request: FastifyRequest,
			reply: FastifyReply,
		): Promise<boolean> => {
			if (principal.authMode === "admin_secret") {
				return true;
			}
			if (principal.authMode === "clinic_token") {
				reply.code(401).send({
					error: "StaffAuthRequired",
					message: "Требуется личная авторизация сотрудника (x-dente-staff-token).",
				});
				return false;
			}
			const normalizedRole = (principal.role ?? "").trim().toLowerCase();
			if (!normalizedRole) {
				const primaryPerm =
					typeof permission === "string" ? permission : permission.anyOf[0];
				reply.code(403).send({
					error: "PermissionDenied",
					...(primaryPerm ? { permission: primaryPerm } : {}),
					role: principal.role,
					message: primaryPerm
						? permissionRefusalMessage(principal.role, primaryPerm)
						: CASHBOX_TEAM_DOCTOR_REFUSAL_MESSAGE,
				});
				return false;
			}

			const { overrides, clinicMode } = await withTenantReadCtx(
				principal.organizationId,
				async (tx) => {
					const loadedOverrides = await fetchRoleMatrixOverrides(
						principal.organizationId,
						tx,
					);
					let mode: string | null | undefined = null;
					if (normalizedRole === "doctor") {
						const [orgRow] = await tx
							.select({ clinicMode: organizations.clinicMode })
							.from(organizations)
							.where(eq(organizations.id, principal.organizationId))
							.limit(1);
						mode = orgRow?.clinicMode;
					}
					return { overrides: loadedOverrides, clinicMode: mode };
				},
			);

			if (isNonSoloDoctorInCashbox(normalizedRole, clinicMode)) {
				reply.code(403).send({
					error: "CashboxDoctorForbidden",
					role: principal.role,
					message: CASHBOX_TEAM_DOCTOR_REFUSAL_MESSAGE,
				});
				return false;
			}

			const clinicalContext = {
				clinicalRole: principal.clinicalRole,
				canSignMedicalRecords: principal.canSignMedicalRecords,
				isMedicalWorker: principal.isMedicalWorker,
			};
			const permsToCheck: readonly Permission[] =
				typeof permission === "string" ? [permission] : permission.anyOf;
			const allowed = permsToCheck.some((perm) =>
				roleHasPermissionWithOverrides(
					normalizedRole,
					perm,
					overrides,
					clinicalContext,
				),
			);

			// Keep signature compatible with routeFactories customCheck
			if (!allowed) {
				const primaryPerm = permsToCheck[0];
				reply.code(403).send({
					error: "PermissionDenied",
					...(primaryPerm ? { permission: primaryPerm } : {}),
					role: principal.role,
					message: primaryPerm
						? permissionRefusalMessage(principal.role, primaryPerm)
						: "Недостаточно прав для выполнения этой операции.",
				});
				return false;
			}

			return true;
		},
	} as const;
}

export const CASHBOX_READ_PERMISSION = buildCashboxPermissionCheck("finance.read");
export const CASHBOX_WRITE_PERMISSION = buildCashboxPermissionCheck("finance.write");
export const EXPENSE_DELETE_PERMISSION = buildCashboxPermissionCheck({
	anyOf: ["finance.write", "analytics.pnl"],
});
