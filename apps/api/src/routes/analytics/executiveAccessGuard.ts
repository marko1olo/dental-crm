import type { FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema/auth.js";
import { resolveExecutivePnlWithOverrides } from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import { unguardedBypassAllowed } from "../../security/bypass.js";
import {
	getRequestIdentity,
	requireOrganizationId,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";

function isSoloDoctorClinicMode(clinicMode: string | null | undefined): boolean {
	return (clinicMode ?? "").trim().toLowerCase() === "solo_doctor";
}

/*
 * S14-2: executive-роль определяется из SSOT-матрицы прав (isExecutiveRole:
 * право `analytics.pnl` из собственной строки матрицы; алиасы без собственной
 * строки — через гранулярную нормализацию). Прежний хардкод-Set дрейфовал от
 * матрицы при её изменении: роль теряла доступ к P&L или получала его мимо
 * матрицы.
 */

export async function requireExecutiveAccess(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<string | null> {
	const orgId = requireOrganizationId(request, reply);
	if (!orgId) return null;

	const identity = getRequestIdentity(request);
	if (identity.userId && !identity.verified) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Требуется подтверждённая авторизация сотрудника клиники.",
		});
		return null;
	}
	if (identity.verified && identity.userId) {
		const sessionOk = await verifyActiveStaffSession(
			request,
			reply,
			orgId,
			identity.userId,
			identity.sessionId,
		);
		if (!sessionOk) return null;
	}

	if (identity.userId) {
		const role = (identity.role ?? "").toLowerCase().trim();
		// Владелец клиники безусловно обладает правом просмотра P&L (Мандат 8e / 8n)
		if (role === "owner") {
			return orgId;
		}

		const { overrides, clinicMode } = await withTenantReadCtx(orgId, async (tx) => {
			const loadedOverrides = await fetchRoleMatrixOverrides(orgId, tx);
			let mode: string | null | undefined = null;
			if (role === "doctor") {
				try {
					const [orgRecord] = await tx
						.select({ clinicMode: organizations.clinicMode })
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1);
					mode = orgRecord?.clinicMode;
				} catch (dbErr) {
					request.log?.warn?.({ err: dbErr, orgId }, "Failed to query clinicMode in requireExecutiveAccess");
				}
			}
			return { overrides: loadedOverrides, clinicMode: mode };
		});

		// Мандат 8n: executive/P&L аналитика требует строго права analytics.pnl
		// (или явного переопределения finance.reports_pnl / analytics.pnl в матрице прав),
		// через единый SSOT resolveExecutivePnlWithOverrides (включая роль "director").
		const hasPnlAccess = resolveExecutivePnlWithOverrides(role, overrides);

		if (role === "doctor") {
			if (hasPnlAccess) {
				return orgId;
			}

			// Разрешаем доступ к P&L строго в режиме solo_doctor (08U: one_chair != solo_doctor!)
			if (isSoloDoctorClinicMode(clinicMode)) {
				return orgId;
			}

			reply.code(403).send({
				error: "PermissionDenied",
				message: "Недостаточно прав для просмотра аналитики руководителя клиники.",
			});
			return null;
		}

		if (hasPnlAccess) {
			return orgId;
		}

		reply.code(403).send({
			error: "PermissionDenied",
			message: "Недостаточно прав для просмотра аналитики руководителя клиники.",
		});
		return null;
	}

	if (unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_READS")) {
		return orgId;
	}

	reply.code(401).send({
		error: "StaffAuthRequired",
		message: "Требуется вход управляющего, старшего врача или владельца клиники.",
	});
	return null;
}
