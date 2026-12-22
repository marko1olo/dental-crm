import type { FastifyReply, FastifyRequest } from "fastify";
import {
	CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
	CROSS_TENANT_TOKEN_MISMATCH_REJECTION,
	getRequestIdentity,
	identityRejectionOf,
	ORGANIZATION_HEADER,
	requireOrganizationId as requireVerifiedOrganizationId,
	UNVERIFIED_MUTATION_REJECTION,
	verifyActiveStaffSession,
} from "./identity.js";
import { evaluateClinicalAccess } from "./medicalSecrecyWarden.js";
import {
	requireClinicalMutationAccess,
	requireClinicalReadAccess,
} from "./clinicalReadGuard.js";

export { requireClinicalMutationAccess, requireClinicalReadAccess };

export async function requireResolvedOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
	_protectedArea?: string,
): Promise<string | null> {
	const orgId = requireVerifiedOrganizationId(request, reply);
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
	return orgId;
}

export async function requireResolvedStaffOrAdminOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
	_protectedArea?: string,
): Promise<string | null> {
	const { organizationId, userId, sessionId, verified } =
		getRequestIdentity(request);
	if (!organizationId) {
		if (identityRejectionOf(request) === CROSS_TENANT_TOKEN_MISMATCH_REJECTION) {
			reply.code(403).send({
				error: "CrossTenantTokenMismatch",
				message: CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
			});
			return null;
		}
		if (identityRejectionOf(request) === UNVERIFIED_MUTATION_REJECTION) {
			reply.code(401).send({
				error: "UnverifiedOrganizationCannotMutate",
				message:
					`Заголовок ${ORGANIZATION_HEADER} определяет клинику только для чтения и только в локальной разработке. ` +
					"Для изменения данных нужен подписанный токен рабочего кабинета.",
			});
			return null;
		}
		reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется авторизация рабочего кабинета клиники.",
		});
		return null;
	}
	if (!verified) {
		reply.code(401).send({
			error: "UnverifiedOrganizationCannotMutate",
			message:
				`Заголовок ${ORGANIZATION_HEADER} не подтверждён подписанным токеном клиники.`,
		});
		return null;
	}
	if (!userId) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Требуется вход сотрудника.",
		});
		return null;
	}

	const sessionOk = await verifyActiveStaffSession(
		request,
		reply,
		organizationId,
		userId,
		sessionId,
	);
	if (!sessionOk) {
		return null;
	}

	return organizationId;
}

/**
 * tenantContext.ts — SSOT Контекста тенанта (организации)
 *
 * Безопасность и изоляция тенантов:
 * organizationId берется СТРОГО из проверенного JWT-токена (requestIdentity.verified === true).
 * Запрещено принимать organizationId из незащищенных заголовков или body.
 */

export async function requireClinicalReadContext(
	request: FastifyRequest,
	reply: FastifyReply,
	protectedArea = "clinical read",
): Promise<{ organizationId: string; userId: string | null; role: string | null } | null> {
	if (!(await requireClinicalReadAccess(request, reply, protectedArea))) {
		return null;
	}
	const organizationId = await requireVerifiedOrganizationId(
		request,
		reply,
	);
	if (!organizationId) return null;

	const identity = getRequestIdentity(request);
	if (!identity.verified) {
		reply.code(401).send({
			error: "UnverifiedOrganizationNotAllowed",
			message:
				"Чтобы открыть медкарту, нужен действующий вход сотрудника.",
			protectedArea,
		});
		return null;
	}

	return { organizationId, userId: identity.userId ?? null, role: identity.role ?? null };
}

export async function requireClinicalMutationContext(
	request: FastifyRequest,
	reply: FastifyReply,
	protectedArea = "clinical mutation",
): Promise<{ organizationId: string } | null> {
	if (!(await requireClinicalMutationAccess(request, reply, protectedArea))) {
		return null;
	}
	const organizationId = await requireVerifiedOrganizationId(
		request,
		reply,
	);
	if (!organizationId) return null;

	const identity = getRequestIdentity(request);
	if (!identity.verified) {
		reply.code(401).send({
			error: "UnverifiedOrganizationCannotMutate",
			message:
				"Чтобы изменить записи клиники, войдите в рабочий кабинет.",
			protectedArea,
		});
		return null;
	}

	return { organizationId };
}

/**
 * Enforces 152-FZ / 323-FZ clinical secrecy when a staff identity is attached
 * to the request. Bare clinic tokens (without staff userId/role) remain gated
 * by `requireClinicalReadContext` / `requireClinicalMutationContext` admin-secret rules.
 */
export function ensureClinicalStaffAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	areaLabel = "клинической записи приёма",
): boolean {
	const identity = getRequestIdentity(request);
	const staffRole = identity.role ?? request.user?.role ?? null;
	if (staffRole === null && identity.userId === null) {
		return true;
	}
	const clinicalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: identity.clinicalRole,
		canSignMedicalRecords: identity.canSignMedicalRecords,
		specialties: identity.specialties,
		isMedicalWorker: identity.isMedicalWorker,
	});
	if (!clinicalAccess.hasClinicalAccess) {
		reply.code(403).send({
			error: "ClinicalAccessDenied",
			reason: "medical_secrecy_role_denied",
			role: staffRole,
			message: `Доступ к ${areaLabel} запрещён: ${clinicalAccess.reason}`,
		});
		return false;
	}
	return true;
}
