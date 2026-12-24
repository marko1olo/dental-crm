import type { FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema/auth.js";
import { unguardedBypassAllowed } from "../../security/bypass.js";
import {
	getRequestIdentity,
	requireOrganizationId,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import {
	roleHasPermissionWithOverrides,
	isExecutiveRole,
} from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";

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
		if (role === "owner" || role === "director") {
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

		const aliasTarget =
			role === "marketing" || role === "smm"
				? "marketer"
				: role === "financier" || role === "finance" || role === "bookkeeper"
					? "accountant"
					: role === "chief_doctor"
						? "head_doctor"
						: role === "call_center" || role === "callcenter" || role === "operator"
							? "call_center_operator"
							: undefined;
		const roleOverrides =
			overrides?.[role] ??
			(aliasTarget ? overrides?.[aliasTarget] : undefined);

		// Мандат 8n: executive/P&L аналитика требует строго права analytics.pnl
		// (или явного переопределения finance.reports_pnl / analytics.pnl в матрице прав),
		// а не базового analytics.read (который есть у marketer и curator для их воронок).
		// Явный отзыв (false / "none") в roleMatrixOverrides отзывает P&L у non-owner ролей
		// (включая manager, head_doctor, accountant).
		const directPnlOverride = roleOverrides?.["analytics.pnl"];
		const granularPnlOverride = roleOverrides?.["finance.reports_pnl"];
		let hasPnlAccess: boolean;
		if (directPnlOverride === false || directPnlOverride === "none") {
			hasPnlAccess = false;
		} else if (
			directPnlOverride === true ||
			directPnlOverride === "full" ||
			directPnlOverride === "read"
		) {
			hasPnlAccess = true;
		} else if (granularPnlOverride === false || granularPnlOverride === "none") {
			hasPnlAccess = false;
		} else if (
			granularPnlOverride === true ||
			granularPnlOverride === "full" ||
			granularPnlOverride === "read"
		) {
			hasPnlAccess = true;
		} else {
			hasPnlAccess =
				isExecutiveRole(role) ||
				roleHasPermissionWithOverrides(role, "analytics.pnl", overrides);
		}

		if (role === "doctor") {
			if (hasPnlAccess) {
				return orgId;
			}

			// Разрешаем соло-врачам (Мандаты 8e, 8n) только в соло-режимах
			if (clinicMode === "solo_doctor" || clinicMode === "one_chair") {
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
