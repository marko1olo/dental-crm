import type { FastifyReply, FastifyRequest } from "fastify";
import { safeLogError } from "../../observability/logger.js";
import { requireClinicalReadAccess } from "../../security/clinicalReadGuard.js";
import { getRequestIdentity } from "../../security/identity.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	RoleMatrixOverridesUnavailableError,
	roleHasPermissionWithOverrides,
} from "../../security/permissions.js";
import type { PayoutAccess } from "./types.js";

/**
 * Access control for doctor payout data.
 * Requires verified staff identity and payroll.read / payroll.read.own permissions.
 */
export async function requirePayoutAccess(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<PayoutAccess | null> {
	if (
		!(await requireClinicalReadAccess(request, reply, "billing payouts read"))
	)
		return null;

	const identity = getRequestIdentity(request);
	if (!identity.organizationId) {
		reply.code(401).send({
			error: "AuthRequired",
			message:
				"Требуется авторизация рабочего кабинета клиники: расчёт выплат считается по одной клинике.",
		});
		return null;
	}

	if (!identity.verified) {
		reply.code(401).send({
			error: "VerifiedOrganizationRequired",
			message:
				"Клиника определена не подписанным токеном, а заголовком разработки. " +
				"Зарплатные данные по такому запросу не отдаются: войдите в рабочий кабинет клиники.",
		});
		return null;
	}

	if (!identity.userId || !identity.role) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message:
				"Нужен вход сотрудника: расчёт выплат показывает зарплату конкретных врачей, " +
				"и сервер обязан знать, кто именно смотрит.",
		});
		return null;
	}

	let overrides: Record<string, Record<string, string | boolean>> | null = null;
	try {
		overrides = await fetchRoleMatrixOverrides(identity.organizationId);
	} catch (err) {
		if (err instanceof RoleMatrixOverridesUnavailableError) {
			request.log.error(
				{ err: safeLogError(err), organizationId: identity.organizationId },
				"[requirePayoutAccess] Не удалось загрузить матрицу прав доступа",
			);
			reply.code(503).send({
				error: "RoleMatrixOverridesUnavailable",
				message: "Не удалось загрузить матрицу прав доступа. Повторите запрос позже.",
			});
			return null;
		}
		throw err;
	}
	const clinicalContext = {
		clinicalRole: identity.clinicalRole ?? null,
		canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
		isMedicalWorker: identity.isMedicalWorker,
		specialties: identity.specialties ?? null,
	};

	if (
		roleHasPermissionWithOverrides(
			identity.role,
			"payroll.read",
			overrides,
			clinicalContext,
		)
	) {
		return {
			organizationId: identity.organizationId,
			userId: identity.userId,
			role: identity.role,
			scope: "all",
		};
	}
	if (
		roleHasPermissionWithOverrides(
			identity.role,
			"payroll.read.own",
			overrides,
			clinicalContext,
		)
	) {
		return {
			organizationId: identity.organizationId,
			userId: identity.userId,
			role: identity.role,
			scope: "own",
		};
	}

	reply.code(403).send({
		error: "PermissionDenied",
		permission: "payroll.read",
		role: identity.role,
		message: permissionRefusalMessage(identity.role, "payroll.read"),
	});
	return null;
}
