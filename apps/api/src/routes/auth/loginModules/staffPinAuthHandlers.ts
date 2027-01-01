/**
 * apps/api/src/routes/auth/loginModules/staffPinAuthHandlers.ts
 *
 * DENTE Dental CRM — Staff PIN Authentication & Chairside Switch Facade.
 * Mandates: 8b & 8zi (Sweet Spot <70 lines facade), 8e (Doctor Autonomy).
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { verifyActiveStaffSession } from "../../../security/identity.js";
import { verifyTokenWithKeyRing } from "../../../security/keyRing.js";
import { resetRateLimit } from "../../../security/rateLimit.js";
import { authFailureDelay, demoLoginAllowed, parseAuthPayload } from "../tokenHelpers.js";
import {
	recordStaffPinFailureForUser,
	resetStaffPinRateLimit,
} from "./loginRateLimiter.js";
import {
	staffSwitchRoleSchema,
	staffUnlockBodySchema,
	staffUnlockValidationMessage,
} from "./loginValidationSchemas.js";
import {
	extractClinicPayload,
	findStaffUserById,
	validateRoleSwitchPin,
	verifyAndMatchStaffUser,
	verifyBruteForceLimit,
} from "./pin/staffPinVerification.js";
import {
	defaultStaffPinSessionDeps,
	handleDemoRoleSwitch,
	issueStaffSessionToken,
	type StaffPinSessionDeps,
} from "./pin/staffPinSessionTokens.js";
import { replySessionIssueFailure } from "./universalLoginHandlers.js";

// Экспорт для обратной совместимости
export { extractClinicPayload };

function readStaffTokenHeader(request: FastifyRequest): string | undefined {
	const staffHeader = request.headers["x-dente-staff-token"];
	const fromCustom = Array.isArray(staffHeader) ? staffHeader[0] : staffHeader;
	if (fromCustom) return fromCustom;
	const authHeader = request.headers.authorization;
	const authValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
	if (authValue && authValue.toLowerCase().startsWith("bearer ")) {
		return authValue.slice(7).trim() || undefined;
	}
	return undefined;
}

/**
 * POST /api/auth/staff/unlock
 * Разблокировка сессии сотрудника по персональному 4-значному PIN-коду (МАНДАТ 8e).
 */
export async function handleStaffUnlock(
	request: FastifyRequest,
	reply: FastifyReply,
	deps: StaffPinSessionDeps = defaultStaffPinSessionDeps,
): Promise<void> {
	const input = parseAuthPayload(staffUnlockBodySchema, request.body);
	if (!input) {
		return reply.code(400).send({
			error: "ValidationError",
			message: staffUnlockValidationMessage,
		});
	}

	const clinicPayload = extractClinicPayload(request);
	if (!clinicPayload?.organizationId) {
		return reply.code(401).send({
			error: "ClinicAuthRequired",
			message: "Сначала выполните вход в кабинет клиники.",
		});
	}

	const orgId = clinicPayload.organizationId;
	const rateLimitCheck = verifyBruteForceLimit(orgId, input.userId, request.ip);
	if (!rateLimitCheck.allowed) {
		reply.header("Retry-After", String(rateLimitCheck.retryAfterSeconds ?? 300));
		return reply.code(429).send({
			error: "RateLimitExceeded",
			message: "Слишком много неудачных попыток ввода PIN. Доступ заблокирован на 5 минут.",
			retryAfter: rateLimitCheck.retryAfterSeconds ?? 300,
		});
	}

	let verificationResult: { user?: Awaited<ReturnType<typeof findStaffUserById>>; isMatch: boolean };
	try {
		verificationResult = await verifyAndMatchStaffUser({
			orgId,
			userId: input.userId,
			pinCode: input.pinCode,
			log: request.log,
		});
	} catch (dbErr) {
		request.log.error({ dbErr }, "[STAFF_UNLOCK_DB_UNAVAILABLE]");
		return reply.code(503).send({
			error: "AuthUnavailable",
			message: "Сервис проверки PIN временно недоступен. Повторите попытку позже.",
		});
	}

	const { user, isMatch } = verificationResult;
	if (!user || !isMatch) {
		recordStaffPinFailureForUser(orgId, input.userId, request.ip);
		await authFailureDelay();
		return reply.code(401).send({ error: "AuthError", message: "Неверный PIN-код." });
	}

	resetStaffPinRateLimit(rateLimitCheck.rateLimitKey);
	if (rateLimitCheck.userRateLimitKey) {
		resetStaffPinRateLimit(rateLimitCheck.userRateLimitKey);
	}
	resetRateLimit(request);

	try {
		const result = await issueStaffSessionToken({
			orgId,
			user,
			request,
			actionType: "unlock",
			deps,
		});
		return reply.send(result);
	} catch (sessErr) {
		return replySessionIssueFailure(request, reply, sessErr);
	}
}

/**
 * POST /api/auth/staff/switch-role
 * Мгновенная смена клинической роли сотрудника у кресла (МАНДАТ 8e / МАНДАТ 8n).
 */
export async function handleStaffSwitchRole(
	request: FastifyRequest,
	reply: FastifyReply,
	deps: StaffPinSessionDeps = defaultStaffPinSessionDeps,
): Promise<void> {
	const clinicPayload = extractClinicPayload(request);
	if (!clinicPayload?.organizationId) {
		return reply.code(401).send({
			error: "ClinicAuthRequired",
			message: "Сначала выполните вход в кабинет клиники.",
		});
	}

	const staffToken = readStaffTokenHeader(request);
	if (!staffToken) {
		return reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется активная сессия сотрудника.",
		});
	}

	const parsed = staffSwitchRoleSchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Укажите целевую роль сотрудника.",
		});
	}

	const { targetRole, targetUserId, pinCode } = parsed.data;
	const orgId = clinicPayload.organizationId;

	// Демо-контур
	if (
		demoLoginAllowed() &&
		(staffToken.startsWith("demo-showcase-staff-token") || staffToken.startsWith("demo-token-"))
	) {
		const demoDbUser = targetUserId
			? await findStaffUserById(orgId, targetUserId, request.log).catch((dbErr: unknown) => {
					request.log.warn({ dbErr }, "[DEMO_ROLE_SWITCH_DB_LOOKUP_WARN]");
					return undefined;
				})
			: undefined;
		const demoResult = handleDemoRoleSwitch({
			orgId,
			targetRole,
			targetUserId,
			...(typeof demoDbUser?.isMedicalWorker === "boolean"
				? { dbIsMedicalWorker: demoDbUser.isMedicalWorker }
				: {}),
		});
		if (demoResult) return reply.send(demoResult);
	}

	const staffPayload = verifyTokenWithKeyRing(staffToken);
	const callerUserId =
		staffPayload && typeof staffPayload.userId === "string"
			? staffPayload.userId
			: null;
	if (!staffPayload || staffPayload.organizationId !== orgId || !callerUserId) {
		return reply.code(401).send({
			error: "InvalidSession",
			message: "Сессия сотрудника недействительна.",
		});
	}

	const callerSessionId =
		typeof staffPayload.sessionId === "string" ? staffPayload.sessionId : null;
	const callerSessionActive = await verifyActiveStaffSession(
		request,
		reply,
		orgId,
		callerUserId,
		callerSessionId,
	);
	if (!callerSessionActive) {
		return;
	}

	const activeUserId = targetUserId || callerUserId;
	let dbUser: Awaited<ReturnType<typeof findStaffUserById>>;
	try {
		dbUser = await findStaffUserById(orgId, activeUserId, request.log);
	} catch (dbErr) {
		request.log.error({ dbErr }, "[STAFF_SWITCH_DB_UNAVAILABLE]");
		return reply.code(503).send({
			error: "AuthUnavailable",
			message: "Сервис проверки сотрудника временно недоступен. Повторите попытку позже.",
		});
	}
	if (!dbUser) {
		return reply.code(404).send({
			error: "UserNotFound",
			message: "Целевой сотрудник не найден в текущей организации.",
		});
	}

	const validation = await validateRoleSwitchPin({
		orgId,
		dbUser,
		targetRole,
		callerUserId,
		pinCode,
		ip: request.ip,
	});

	if (!validation.valid) {
		if (validation.statusCode === 429) {
			reply.header("Retry-After", String(validation.retryAfterSeconds ?? 300));
			return reply.code(429).send({
				error: validation.error,
				message: validation.message,
				retryAfter: validation.retryAfterSeconds ?? 300,
			});
		}
		if (validation.statusCode === 401) {
			await authFailureDelay();
		}
		return reply.code(validation.statusCode).send({
			error: validation.error,
			message: validation.message,
		});
	}

	try {
		const result = await issueStaffSessionToken({
			orgId,
			user: dbUser,
			request,
			actionType: "role_switch",
			isSwitchingToAnotherUser: callerUserId !== dbUser.id,
			callerUserId,
			deps,
		});
		return reply.send(result);
	} catch (sessErr) {
		return replySessionIssueFailure(request, reply, sessErr);
	}
}
