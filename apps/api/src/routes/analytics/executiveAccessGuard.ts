import type { FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema/auth.js";
import { clinicalAdminSecret } from "../../security/authSecret.js";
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
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";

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

	const providedSecret = request.headers["x-dente-admin-secret"];
	const normalizedProvidedSecret = Array.isArray(providedSecret) ? providedSecret[0] : providedSecret;
	const adminSecret = clinicalAdminSecret();
	if (
		adminSecret &&
		timingSafeSecretEqual(
			typeof normalizedProvidedSecret === "string" ? normalizedProvidedSecret : null,
			adminSecret,
		)
	) {
		return orgId;
	}

	if (identity.userId) {
		const role = (identity.role ?? "").toLowerCase();
		if (isExecutiveRole(role)) {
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

		const roleOverrides = overrides?.[role] ?? (role === "doctor" ? overrides?.doctor : undefined);
		const hasExplicitPnlGrant =
			roleOverrides?.["finance.reports_pnl"] === true ||
			roleOverrides?.["finance.reports_pnl"] === "full" ||
			roleOverrides?.["finance.reports_pnl"] === "read";
		const hasExplicitAnalyticsGrant =
			roleOverrides?.["analytics.read"] === true ||
			roleOverrides?.["analytics.read"] === "full" ||
			roleOverrides?.["analytics.read"] === "read";

		// Мандат 8n: admin, administrator, senior_admin, registrar и curator не получают P&L аналитику по умолчанию —
		// только при явном переопределении finance.reports_pnl (или analytics.read для admin/ресепшена) в матрице прав.
		const hasExplicitPnlOrAnalytics =
			role === "curator"
				? hasExplicitPnlGrant
				: role === "admin" ||
						role === "administrator" ||
						role === "senior_admin" ||
						role === "registrar"
					? hasExplicitPnlGrant || hasExplicitAnalyticsGrant
					: hasExplicitPnlGrant ||
						hasExplicitAnalyticsGrant ||
						roleHasPermissionWithOverrides(role, "analytics.read", overrides);

		if (role === "doctor") {
			if (hasExplicitPnlOrAnalytics) {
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

		if (hasExplicitPnlOrAnalytics) {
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
