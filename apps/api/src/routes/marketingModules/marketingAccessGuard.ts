import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";
import {
	requireVerifiedPrincipal,
	type VerifiedPrincipal,
} from "../../security/unifiedAuthPerimeter.js";

export const MARKETING_ALLOWED_ROLES = new Set([
	"owner",
	"manager",
	"director",
	"chief_doctor",
	"head_doctor",
	"marketer",
	"analyst",
]);

export const MARKETING_WRITE_ALLOWED_ROLES = new Set([
	"owner",
	"manager",
	"director",
	"chief_doctor",
	"head_doctor",
	"marketer",
	"analyst",
]);

const MARKETING_WRITE_DENIED_ROLES = new Set([
	"admin",
	"administrator",
	"senior_admin",
	"registrar",
	"curator",
	"system_admin",
]);

const MARKETING_READ_DENIED_ROLES = new Set([
	"admin",
	"administrator",
	"senior_admin",
	"registrar",
	"curator",
	"assistant",
	"senior_nurse",
	"nurse",
	"dental_technician",
	"lab_technician",
	"call_center_operator",
	"call_center",
	"network_callcenter",
	"system_admin",
]);

export async function checkMarketingWritePrincipalAccess(
	principal: VerifiedPrincipal,
	_request?: FastifyRequest,
	reply?: FastifyReply,
): Promise<boolean> {
	if (!principal.userId) {
		if (reply) {
			reply.code(401).send({
				error: "StaffAuthRequired",
				message: "Требуется личная авторизация сотрудника (x-dente-staff-token).",
			});
		}
		return false;
	}
	const role = principal.role.toLowerCase().trim();
	if (role === "owner") {
		return true;
	}
	if (MARKETING_WRITE_DENIED_ROLES.has(role)) {
		if (reply) {
			reply.code(403).send({
				error: "PermissionDenied",
				message: "Недостаточно прав для изменения рекламных бюджетов, каналов и акций.",
			});
		}
		return false;
	}

	const { overrides, clinicMode } = await withTenantReadCtx(
		principal.organizationId,
		async (tx) => {
			const loadedOverrides = await fetchRoleMatrixOverrides(
				principal.organizationId,
				tx,
			);
			let mode: string | null = null;
			if (role === "doctor") {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, principal.organizationId))
					.limit(1);
				mode = orgRow?.clinicMode ?? null;
			}
			return { overrides: loadedOverrides, clinicMode: mode };
		},
	);

	// Require BOTH communications.write and analytics.read so revoking either permission denies writes (403).
	if (
		MARKETING_WRITE_ALLOWED_ROLES.has(role) &&
		roleHasPermissionWithOverrides(role, "communications.write", overrides) &&
		roleHasPermissionWithOverrides(role, "analytics.read", overrides)
	) {
		return true;
	}
	if (role === "doctor" && clinicMode === "solo_doctor") {
		return true;
	}

	if (reply) {
		reply.code(403).send({
			error: "PermissionDenied",
			message: "Недостаточно прав для изменения рекламных бюджетов, каналов и акций.",
		});
	}
	return false;
}

export const MARKETING_WRITE_PERMISSION = {
	customCheck: checkMarketingWritePrincipalAccess,
} as const;

export async function checkMarketingPrincipalAccess(
	principal: VerifiedPrincipal,
	_request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	if (!principal.userId) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Требуется личная авторизация сотрудника (x-dente-staff-token).",
		});
		return false;
	}

	const role = principal.role.toLowerCase().trim();
	if (role === "owner") {
		return true;
	}
	if (MARKETING_READ_DENIED_ROLES.has(role)) {
		reply.code(403).send({
			error: "PermissionDenied",
			message: "Недостаточно прав для просмотра маркетинговой аналитики и бюджетов.",
		});
		return false;
	}

	const orgId = principal.organizationId;
	const { overrides, clinicMode } = await withTenantReadCtx(orgId, async (tx) => {
		const loadedOverrides = await fetchRoleMatrixOverrides(orgId, tx);
		let mode: string | null | undefined = null;
		if (role === "doctor") {
			const [orgRow] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);
			mode = orgRow?.clinicMode;
		}
		return { overrides: loadedOverrides, clinicMode: mode };
	});

	if (
		MARKETING_ALLOWED_ROLES.has(role) &&
		roleHasPermissionWithOverrides(role, "analytics.read", overrides)
	) {
		return true;
	}
	if (role === "doctor" && clinicMode === "solo_doctor") {
		return true;
	}

	reply.code(403).send({
		error: "PermissionDenied",
		message: "Недостаточно прав для просмотра маркетинговой аналитики и бюджетов.",
	});
	return false;
}

export const MARKETING_READ_PERMISSION = {
	customCheck: checkMarketingPrincipalAccess,
} as const;

/**
 * [W13-BIZ-20] Ограничивает чтение маркетинговых бюджетов, ROMI и атрибуции
 * авторизованным управленческим/маркетинговым ролям (или клиник-токену без userId),
 * закрывая утечку ассистентам, медсёстрам и врачам многокресельных клиник.
 */
export async function requireMarketingReadAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	_area: string,
): Promise<string | null> {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		MARKETING_READ_PERMISSION,
		{
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
	);
	return principal?.organizationId ?? null;
}
