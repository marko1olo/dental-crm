import type { FastifyReply, FastifyRequest } from "fastify";
import { authTokenSecret, clinicalAdminSecret } from "./security/authSecret.js";
import { requireClinicalReadAccess } from "./security/clinicalReadGuard.js";
import {
	getRequestIdentity,
	ORGANIZATION_HEADER,
	verifyActiveStaffSession,
} from "./security/identity.js";
import {
	requireClinicalMutationAccess,
	requireClinicalMutationContext,
	requireClinicalReadContext,
	requireResolvedOrganizationId,
	requireResolvedStaffOrAdminOrganizationId,
} from "./security/tenantContext.js";

export const denteAdminSecretHeader = "x-dente-admin-secret";

export function configuredClinicalAccessSecret(): string | null {
	return clinicalAdminSecret();
}

export function configuredClinicalMutationSecret(): string | null {
	return configuredClinicalAccessSecret();
}

import {
	isDevelopmentDemoShowcaseAllowed,
	namedDevelopmentModeActive,
	unguardedBypassAllowed,
} from "./security/bypass.js";

export { namedDevelopmentModeActive, unguardedBypassAllowed };

export function isDemoShowcaseMode(): boolean {
	return isDevelopmentDemoShowcaseAllowed();
}

export {
	configuredSuperadminSecret,
	requireSuperadmin,
} from "./security/superadminGuard.js";
export {
	requireClinicalMutationAccess,
	requireClinicalMutationContext,
	requireClinicalReadAccess,
	requireClinicalReadContext,
	requireResolvedOrganizationId,
	requireResolvedStaffOrAdminOrganizationId,
};

/**
 * Определяет организацию запроса.
 *
 * БЕЗОПАСНОСТЬ: организация берётся ТОЛЬКО из подписанного токена
 * (x-dente-clinic-token / x-dente-staff-token). Заголовок x-organization-id
 * больше не является источником истины — раньше любой клиент мог подставить
 * чужой UUID и прочитать карты пациентов другой клиники (IDOR / нарушение
 * изоляции арендаторов). Заголовок работает только в dev при явном
 * DENTE_DEV_ALLOW_HEADER_ORG=1 (см. security/identity.ts).
 */
export async function resolveOrganizationId(
	request: FastifyRequest,
): Promise<string | null> {
	return getRequestIdentity(request).organizationId;
}

/**
 * Требует авторизованного сотрудника и возвращает его userId.
 */
async function _requireResolvedStaffUserId(
	request: FastifyRequest,
	reply: FastifyReply,
	_protectedArea?: string,
): Promise<string | null> {
	const { userId, organizationId, sessionId, verified } =
		getRequestIdentity(request);
	if (!userId) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Требуется вход сотрудника.",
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

	return userId;
}

/**
 * requireNonDoctorAccess — allows any authenticated non-doctor (admin, staff)
 * through. Doctors are restricted from certain write routes.
 *
 * ТЕКСТ ОТКАЗА. Раньше здесь стояло
 * `Доктора не могут выполнять это действие: ${protectedArea}`, а protectedArea —
 * это машинная метка участка (`non-doctor mutation`). Врач получал латинский
 * хвост вместо следующего шага, и вдобавок латинское слово из шести и более букв
 * целиком гасит фразу фильтром клиента (`apps/web/src/AppHelpers.tsx`,
 * `technicalWorkflowFailurePattern` под флагом `/i`) — на экране не оставалось
 * ничего, кроме подсказки по коду 403 «войдите в смену заново», которая врачу не
 * поможет никогда: повторный вход роль не меняет.
 *
 * Метка участка не выброшена, а вынесена в отдельное машинное поле — она нужна в
 * журнале и разработчику, но не человеку. Причина в тексте названа ровно та,
 * которую сервер знает: действие закрыто для роли «врач». Обещать, что у
 * администратора оно точно пройдёт, нельзя — за этой проверкой стоит ещё секрет
 * администратора клиники, поэтому текст просит обратиться, а не гарантирует
 * успех.
 */
export async function requireNonDoctorAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	protectedArea = "non-doctor mutation",
): Promise<boolean> {
	const identity = getRequestIdentity(request);
	if (identity.role === "doctor") {
		reply.code(403).send({
			error: "DoctorsNotAllowed",
			protectedArea,
			message:
				"Врачам это действие в программе клиники закрыто. " +
				"Попросите администратора ресепшена, управляющего или владельца клиники выполнить его.",
		});
		return false;
	}
	return requireClinicalMutationAccess(request, reply, protectedArea);
}

/**
 * Секрет подписи токенов. Делегирует в единственный источник истины
 * (security/authSecret.ts), который падает в production, если секрет не задан.
 * Раньше здесь был публичный литерал "dente-fallback-secret-2026", позволявший
 * подделать токен любой клиники.
 */
export function requireAuthTokenSecret(): string {
	return authTokenSecret();
}
