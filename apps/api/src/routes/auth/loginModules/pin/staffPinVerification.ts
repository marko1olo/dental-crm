/**
 * apps/api/src/routes/auth/loginModules/pin/staffPinVerification.ts
 *
 * DENTE Dental CRM — Staff PIN Verification, Rate Limiting & Chairside Search.
 * Mandates: 8e (Doctor Autonomy, Chairside Quick Switch), Zero-Simulation Law.
 */

import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { withTenantReadCtx } from "../../../../db/rls.js";
import { users } from "../../../../db/schema.js";
import { verifyTokenWithKeyRing } from "../../../../security/keyRing.js";
import {
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "../../../../services/demo/deepDemoSeeder.js";
import { verifyCredential } from "../../../../utils/cryptoHelper.js";
import { safeLogError } from "../../../../observability/logger.js";
import { demoLoginAllowed } from "../../tokenHelpers.js";
import {
	checkStaffPinRateLimit,
	getStaffPinRateLimitKeys,
	recordStaffPinFailure,
	resetStaffPinRateLimit,
} from "../loginRateLimiter.js";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Разрешение payload токена клиники из заголовка x-dente-clinic-token
 * (или Authorization: Bearer как fallback).
 */
export function extractClinicPayload(request: FastifyRequest): {
	organizationId: string;
} | null {
	const clinicHeader = request.headers["x-dente-clinic-token"];
	let clinicToken = Array.isArray(clinicHeader)
		? clinicHeader[0]
		: clinicHeader;

	if (!clinicToken) {
		const authHeader = request.headers.authorization;
		const authValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
		if (authValue && authValue.toLowerCase().startsWith("bearer ")) {
			clinicToken = authValue.slice(7).trim() || undefined;
		}
	}

	if (!clinicToken) return null;

	if (
		demoLoginAllowed() &&
		(clinicToken.startsWith("demo-showcase-token") ||
			clinicToken.startsWith("demo-showcase-clinic-token"))
	) {
		return { organizationId: DEMO_SHOWCASE_ORG_ID };
	}

	let verified: Record<string, unknown> | null = null;
	try {
		verified = verifyTokenWithKeyRing(clinicToken);
	} catch (err: unknown) {
		request.log.warn(
			{ err: safeLogError(err) },
			"Failed to verify clinic token on PIN verification",
		);
		verified = null;
	}
	if (verified && typeof verified.organizationId === "string") {
		return { organizationId: verified.organizationId };
	}

	return null;
}

/**
 * Проверка лимита попыток ввода PIN (5 попыток -> 5 минут блокировки)
 */
export function verifyBruteForceLimit(
	orgId: string,
	userId: string | undefined,
	ip: string,
): {
	allowed: boolean;
	retryAfterSeconds?: number | undefined;
	rateLimitKey: string;
	userRateLimitKey: string | null;
} {
	const { ipKey, userKey } = getStaffPinRateLimitKeys(orgId, userId, ip);
	const ipLimit = checkStaffPinRateLimit(ipKey);
	const userLimit = userKey ? checkStaffPinRateLimit(userKey) : { allowed: true, remainingAttempts: 5 };
	const allowed = ipLimit.allowed && userLimit.allowed;
	const retryAfterSeconds = !allowed
		? Math.max(ipLimit.retryAfterSeconds ?? 0, userLimit.retryAfterSeconds ?? 0) || 300
		: undefined;
	return {
		allowed,
		retryAfterSeconds,
		rateLimitKey: ipKey,
		userRateLimitKey: userKey,
	};
}

/**
 * Поиск сотрудника в БД под RLS тенанта клиники.
 * Не глотает ошибки БД: сбой БД пробрасывается выше (503 без штрафа rate-limit).
 */
export async function findStaffUserById(
	orgId: string,
	userId?: string,
	log?: FastifyRequest["log"],
): Promise<typeof users.$inferSelect | undefined> {
	if (!userId) return undefined;
	if (!UUID_REGEX.test(userId)) {
		return undefined;
	}

	try {
		const results = await withTenantReadCtx(orgId, async (tx) => {
			return tx
				.select()
				.from(users)
				.where(
					and(
						eq(users.id, userId),
						eq(users.organizationId, orgId),
						eq(users.isActive, true),
					),
				)
				.limit(1);
		});
		return results[0];
	} catch (dbErr) {
		log?.error({ dbErr }, "[STAFF_UNLOCK_DB_ERR] Ошибка поиска сотрудника");
		throw dbErr;
	}
}

/**
 * Резолвинг пользователя для демо-контура
 */
export function resolveDemoUser(
	orgId: string,
	userId?: string,
): typeof users.$inferSelect | undefined {
	if (!demoLoginAllowed() || orgId !== DEMO_SHOWCASE_ORG_ID) {
		return undefined;
	}
	if (!userId || userId === DEMO_DOCTOR_1_ID) {
		return {
			id: DEMO_DOCTOR_1_ID,
			organizationId: DEMO_SHOWCASE_ORG_ID,
			fullName: "Д-р Соколов А. В.",
			role: "doctor",
			phone: null,
			email: "doctor@clinic.com",
			snils: null,
			passwordHash: null,
			pinCodeHash: null,
			isActive: true,
			canSignMedicalRecords: true,
			canManageMoney: false,
			canManageImports: false,
			specialties: null,
			allowedClinicIds: [],
			uiPreferences: null,
			workingHours: null,
			currentSessionId: null,
			yandexCalendarId: null,
			yandexCalendarToken: null,
			permissionOverridesJson: { allow: [], deny: [] },
			isMedicalWorker: true,
			createdAt: new Date(),
		};
	}
	return undefined;
}

/**
 * Комплексная проверка PIN-кода для выбранного сотрудника клиники.
 * Защита от BOLA/IDOR: тотальный перебор всех сотрудников клиники (allClinicStaff) СТРОГО ЗАПРЕЩЁН.
 * Проверка выполняется исключительно для целевого пользователя (userId).
 */
export async function verifyAndMatchStaffUser(params: {
	orgId: string;
	userId?: string | undefined;
	pinCode: string;
	log?: FastifyRequest["log"] | undefined;
}): Promise<{ user?: typeof users.$inferSelect | undefined; isMatch: boolean }> {
	const { orgId, userId, pinCode, log } = params;

	let user = await findStaffUserById(orgId, userId, log);

	if (!user) {
		user = resolveDemoUser(orgId, userId);
	}

	let isMatch = false;
	if (user) {
		const storedPinHash = user.pinCodeHash;
		isMatch = storedPinHash
			? await verifyCredential(pinCode, storedPinHash)
			: demoLoginAllowed() && orgId === DEMO_SHOWCASE_ORG_ID && pinCode === "1234";
	}

	return { user, isMatch };
}

/**
 * Валидация прав и PIN-кода при смене роли / пользователя у кресла
 */
export async function validateRoleSwitchPin(params: {
	orgId: string;
	dbUser: typeof users.$inferSelect;
	targetRole: string;
	callerUserId: string | null;
	pinCode?: string | undefined;
	ip: string;
}): Promise<
	| { valid: true }
	| {
			valid: false;
			statusCode: number;
			error: string;
			message: string;
			retryAfterSeconds?: number | undefined;
	  }
> {
	const { orgId, dbUser, targetRole, callerUserId, pinCode, ip } = params;

	const dbRole = String(dbUser.role ?? "").toLowerCase();
	if (dbRole !== targetRole) {
		return {
			valid: false,
			statusCode: 403,
			error: "RoleMismatch",
			message:
				`Роль «${dbRole || "не задана"}» назначена сотруднику «${dbUser.fullName}» в настройках клиники. ` +
				"Выдать себе другую роль через смену пользователя нельзя: её назначает владелец клиники в карточке сотрудника.",
		};
	}

	const isSwitchingToAnotherUser = callerUserId !== dbUser.id;
	if (isSwitchingToAnotherUser) {
		const limitCheck = verifyBruteForceLimit(orgId, dbUser.id, ip);
		if (!limitCheck.allowed) {
			return {
				valid: false,
				statusCode: 429,
				error: "RateLimitExceeded",
				message:
					"Слишком много неудачных попыток ввода PIN. Доступ заблокирован на 5 минут.",
				retryAfterSeconds: limitCheck.retryAfterSeconds ?? 300,
			};
		}

		if (!dbUser.pinCodeHash) {
			return {
				valid: false,
				statusCode: 403,
				error: "PinRequired",
				message:
					`У сотрудника «${dbUser.fullName}» не задан ПИН-код, поэтому войти за него нельзя. ` +
					"Попросите владельца клиники задать ПИН-код в настройках сотрудника.",
			};
		}

		const pinOk =
			pinCode &&
			(await verifyCredential(pinCode, dbUser.pinCodeHash));

		if (!pinOk) {
			recordStaffPinFailure(limitCheck.rateLimitKey);
			if (limitCheck.userRateLimitKey) {
				recordStaffPinFailure(limitCheck.userRateLimitKey);
			}
			return {
				valid: false,
				statusCode: 401,
				error: "InvalidPin",
				message: "Неверный ПИН-код сотрудника.",
			};
		}

		resetStaffPinRateLimit(limitCheck.rateLimitKey);
		if (limitCheck.userRateLimitKey) {
			resetStaffPinRateLimit(limitCheck.userRateLimitKey);
		}
	}

	return { valid: true };
}
