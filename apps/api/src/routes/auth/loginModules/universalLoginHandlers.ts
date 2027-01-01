import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { safeLogError } from "../../../observability/logger.js";
import { auditEvents, organizations, users } from "../../../db/schema.js";
import { signTokenWithKeyRing } from "../../../security/keyRing.js";
import { resetRateLimit } from "../../../security/rateLimit.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import {
	DEMO_ADMIN_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_SHOWCASE_ORG_ID,
	ensureDemoShowcaseTenant,
} from "../../../services/demo/deepDemoSeeder.js";
import { verifyCredential } from "../../../utils/cryptoHelper.js";
import {
	authFailureDelay,
	demoLoginAllowed,
	readRowsUnderBypass,
	readUnderBypass,
	replyPreTenantPolicyFailure,
} from "../tokenHelpers.js";
import {
	checkPasswordLoginRateLimit,
	recordPasswordLoginFailure,
	resetAllPinRateLimitsForUser,
	resetPasswordLoginRateLimit,
} from "./loginRateLimiter.js";
import { resolveIsMedicalWorkerFlag } from "./pin/staffPinSessionTokens.js";
import { loginBodySchema } from "./loginValidationSchemas.js";
import { normalizePortalPhoneToE164 } from "../../portal/portalAuthStore.js";

/**
 * Точка внедрения выпуска staff-сессии. По умолчанию — боевой `issueStaffSession`;
 * секьюрити-тесты подставляют mock-сбой, чтобы доказать fail-closed поведение.
 */
export interface UniversalLoginDeps {
	issueStaffSession: typeof issueStaffSession;
}

export const defaultUniversalLoginDeps: UniversalLoginDeps = {
	issueStaffSession,
};

/**
 * FAIL-CLOSED (S15-01): сбой выпуска staff-сессии — клиническая ошибка с retry-путём.
 * Никакого токена: ни подписанного-без-строки-в-staff_sessions (токен-сирота живёт 7 дней),
 * ни cookie. Раньше здесь был молчаливый фолбэк `signTokenWithKeyRing` с fallbackSessionId.
 */
export function replySessionIssueFailure(
	request: FastifyRequest,
	reply: FastifyReply,
	sessErr: unknown,
): FastifyReply {
	request.log.error({ sessErr }, "[STAFF_SESSION_ISSUE_FAILED]");
	return reply.code(503).send({
		error: "SessionUnavailable",
		message:
			"Не удалось выпустить сессию сотрудника. Повторите попытку позже; токен не выдан.",
	});
}

/**
 * POST /api/auth/login
 * SaaS User Login: email / phone / clinic ID or login code.
 */
export async function handleUniversalLogin(
	request: FastifyRequest,
	reply: FastifyReply,
	deps: UniversalLoginDeps = defaultUniversalLoginDeps,
): Promise<void> {
	const parsed = loginBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Введите email и пароль.",
		});
	}
	const { password } = parsed.data;
	const rawInput = (parsed.data.identifier || parsed.data.email || "").trim();
	const loginIdentifier = rawInput.toLowerCase();

	const isDemoUserLogin =
		demoLoginAllowed() &&
		(loginIdentifier === "doctor@clinic.com" ||
			loginIdentifier === "admin@clinic.ru") &&
		password === "dente2026";

	const isDemoClinicLogin =
		demoLoginAllowed() &&
		loginIdentifier === "clinic@example.com" &&
		password === "dente2026";

	if (!isDemoUserLogin && !isDemoClinicLogin) {
		const pwLimit = checkPasswordLoginRateLimit(loginIdentifier, request.ip);
		if (!pwLimit.allowed) {
			const retryAfter = pwLimit.retryAfterSeconds ?? 900;
			reply.header("Retry-After", String(retryAfter));
			return reply.code(429).send({
				error: "RateLimitExceeded",
				message:
					"Слишком много неудачных попыток входа. Повторите попытку позже или обратитесь к администратору клиники.",
				retryAfter,
			});
		}
	}

	if (isDemoClinicLogin) {
		try {
			await ensureDemoShowcaseTenant();
		} catch (seedErr) {
			request.log.error({ seedErr }, "[AUTH_DEMO_SEED_ERROR]");
			return reply.code(503).send({
				error: "AuthUnavailable",
				message: "Демо-кабинет временно недоступен. Повторите попытку позже.",
			});
		}
		const orgId = DEMO_SHOWCASE_ORG_ID;
		const demoDoctorLookup = await readUnderBypass((tx) =>
			tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					isMedicalWorker: users.isMedicalWorker,
					canSignMedicalRecords: users.canSignMedicalRecords,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, orgId),
						eq(users.id, DEMO_DOCTOR_1_ID),
					),
				)
				.limit(1),
		).catch((lookupErr: unknown) => {
			request.log.warn(
				{ err: safeLogError(lookupErr), organizationId: orgId },
				"[AUTH_DEMO_USER_LOOKUP_WARN]",
			);
			return { row: null, bypassActive: false };
		});
		const demoDoctorRow = demoDoctorLookup.row;
		if (!demoDoctorRow) {
			request.log.error(
				{ organizationId: orgId, userId: DEMO_DOCTOR_1_ID },
				"[AUTH_DEMO_USER_MISSING] Демо-пользователь не найден в БД",
			);
			return reply.code(503).send({
				error: "AuthUnavailable",
				message: "Демо-кабинет временно недоступен. Повторите попытку позже.",
			});
		}
		const demoDoctorIsMedicalWorker = resolveIsMedicalWorkerFlag(
			demoDoctorRow.role,
			demoDoctorRow.isMedicalWorker,
		);
		let staffToken: string;
		try {
			const issued = await deps.issueStaffSession({
				organizationId: orgId,
				user: {
					id: demoDoctorRow.id,
					fullName: demoDoctorRow.fullName,
					role: demoDoctorRow.role,
					isMedicalWorker: demoDoctorIsMedicalWorker,
					...(typeof demoDoctorRow.canSignMedicalRecords === "boolean"
						? { canSignMedicalRecords: demoDoctorRow.canSignMedicalRecords }
						: {}),
				},
				ttlSeconds: 60 * 60 * 24 * 7,
				request,
			});
			staffToken = issued.staffToken;
		} catch (sessErr) {
			return replySessionIssueFailure(request, reply, sessErr);
		}
		const { token: clinicToken } = signTokenWithKeyRing(
			{
				organizationId: orgId,
				clinicName: "Стоматологическая клиника DENTE (Демо)",
			},
			60 * 60 * 24 * 7,
		);
		return reply.send({
			ok: true,
			clinicToken,
			staffToken,
			user: {
				id: demoDoctorRow.id,
				fullName: demoDoctorRow.fullName,
				role: demoDoctorRow.role,
				isMedicalWorker: demoDoctorIsMedicalWorker,
				email: "clinic@example.com",
			},
		});
	}

	// Анализируем тип идентификатора
	const digitsOnly = rawInput.replace(/\D/g, "");
	const isPhoneLike =
		!rawInput.includes("@") &&
		digitsOnly.length >= 10 &&
		digitsOnly.length <= 15 &&
		/^[\d\s+()\-]+$/.test(rawInput);
	const isUuid =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			rawInput,
		);

	type AuthUser = typeof users.$inferSelect | {
		id: string;
		organizationId: string;
		fullName: string;
		role: string;
		email: string;
		passwordHash: string | null;
		isMedicalWorker: boolean;
	};

	type MatchedOrg = typeof organizations.$inferSelect;

	let user: AuthUser | null = null;
	let matchedOrg: MatchedOrg | null = null;

	try {
		if (isPhoneLike) {
			// 1. Поиск по телефону пользователя с полным E.164 сравнением (без кросс-страновых коллизий slice(-10))
			const hasExplicitIntl = rawInput.startsWith("+") || digitsOnly.startsWith("00");
			const intlDigits = digitsOnly.startsWith("00") ? digitsOnly.slice(2) : digitsOnly;
			const last10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : digitsOnly;
			const rawRows = await readRowsUnderBypass((tx) =>
				tx
					.select({
						id: users.id,
						organizationId: users.organizationId,
						fullName: users.fullName,
						role: users.role,
						email: users.email,
						phone: users.phone,
						passwordHash: users.passwordHash,
						isMedicalWorker: users.isMedicalWorker,
						canSignMedicalRecords: users.canSignMedicalRecords,
						specialties: users.specialties,
						mustChangePassword: users.mustChangePassword,
					})
					.from(users)
					.where(
						and(
							hasExplicitIntl
								? or(
										eq(users.phone, rawInput),
										eq(users.phone, `+${intlDigits}`),
										sql`regexp_replace(COALESCE(${users.phone}, ''), '[^0-9]', '', 'g') = ${intlDigits}`,
									)
								: or(
										eq(users.phone, rawInput),
										sql`regexp_replace(COALESCE(${users.phone}, ''), '[^0-9]', '', 'g') = ${digitsOnly}`,
										sql`regexp_replace(COALESCE(${users.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${last10}`}`,
									),
							eq(users.isActive, true),
						),
					)
					.limit(25),
			);
			const matchedRows = rawRows.rows.filter((candidate) => {
				const candidateDigits = (candidate.phone ?? "").replace(/\D/g, "");
				if (hasExplicitIntl) {
					if (candidate.phone?.trim().startsWith("+")) {
						return candidateDigits === intlDigits;
					}
					if (intlDigits.startsWith("7") && intlDigits.length === 11) {
						return (
							candidateDigits === intlDigits ||
							(candidateDigits.length === 11 &&
								candidateDigits.startsWith("8") &&
								candidateDigits.slice(1) === intlDigits.slice(1))
						);
					}
					return candidateDigits === intlDigits;
				}
				const inputRu = normalizePortalPhoneToE164(rawInput, "RU");
				const candidateRu = normalizePortalPhoneToE164(candidate.phone, "RU");
				if (inputRu && candidateRu) {
					return inputRu === candidateRu;
				}
				return candidateDigits === digitsOnly;
			});
			if (matchedRows.length === 0 && !rawRows.bypassActive && !isDemoUserLogin) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"user-login:lookup-user-phone",
				);
			}
			if (matchedRows.length > 1) {
				return reply.code(409).send({
					error: "AmbiguousAccount",
					message:
						"К этому номеру привязано несколько учётных записей. Войдите по email или идентификатору клиники.",
				});
			}
			user = matchedRows[0] ?? null;
		} else if (isUuid) {
			// 2. Поиск по UUID организации
			const lookup = await readUnderBypass((tx) =>
				tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, rawInput))
					.limit(1),
			);
			if (!lookup.row && !lookup.bypassActive) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"clinic-login:lookup-organization-uuid",
				);
			}
			matchedOrg = lookup.row ?? null;
		} else {
			// 3. Поиск по email пользователя; limit(2) ловит кросс-тенантные коллизии
			const lookupUser = await readRowsUnderBypass((tx) =>
				tx
					.select()
					.from(users)
					.where(
						and(
							eq(users.email, loginIdentifier),
							eq(users.isActive, true),
							...(isDemoUserLogin
								? [eq(users.organizationId, DEMO_SHOWCASE_ORG_ID)]
								: []),
						),
					)
					.limit(2),
			);
			if (lookupUser.rows.length === 0 && !lookupUser.bypassActive && !isDemoUserLogin) {
				return replyPreTenantPolicyFailure(
					request,
					reply,
					"user-login:lookup-user-email",
				);
			}
			if (lookupUser.rows.length > 1) {
				return reply.code(409).send({
					error: "AmbiguousAccount",
					message:
						"К этому email привязано несколько учётных записей. Войдите по идентификатору клиники.",
				});
			}
			user = lookupUser.rows[0] ?? null;

			// 4. Если пользователь не найден (и это не демо-вход пользователя) — поиск по loginId или email организации
			if (!user && !isDemoUserLogin) {
				const lookupOrg = await readUnderBypass((tx) =>
					tx
						.select()
						.from(organizations)
						.where(
							or(
								eq(organizations.loginId, loginIdentifier),
								eq(organizations.email, loginIdentifier),
							),
						)
						.limit(1),
				);
				if (!lookupOrg.row && !lookupOrg.bypassActive) {
					return replyPreTenantPolicyFailure(
						request,
						reply,
						"clinic-login:lookup-organization-loginId",
					);
				}
				matchedOrg = lookupOrg.row ?? null;
			}
		}
	} catch (dbErr) {
		request.log.error({ dbErr }, "[AUTH_USER_DB_ERROR]");
		return reply.code(500).send({
			error: "AuthUnavailable",
			message:
				"Вход временно недоступен: нет связи с базой данных. Повторите попытку позже.",
		});
	}

	// Если найдена организация (вход по ID клиники или loginId клиники)
	if (matchedOrg && !user) {
		const storedHash = matchedOrg.passwordHash;
		const isMatch = storedHash
			? await verifyCredential(password, storedHash)
			: false;

		if (!isMatch) {
			recordPasswordLoginFailure(loginIdentifier, request.ip);
			await authFailureDelay();
			return reply.code(401).send({
				error: "AuthError",
				message: "Неверный логин или пароль клиники.",
			});
		}

		resetPasswordLoginRateLimit(loginIdentifier, request.ip);
		resetRateLimit(request);

		// Находим исключительно активного владельца клиники (AUTH-P1-6: не пускать за случайного ассистента)
		const ownerLookup = await readUnderBypass((tx) =>
			tx
				.select()
				.from(users)
				.where(
					and(
						eq(users.organizationId, matchedOrg.id),
						eq(users.role, "owner"),
						eq(users.isActive, true),
					),
				)
				.orderBy(asc(users.createdAt), asc(users.id))
				.limit(1),
		);
		const ownerUser = ownerLookup.row ?? null;

		// FAIL-CLOSED (S15-01): нет активного пользователя-владельца — сессию выпустить некому.
		// Раньше здесь выдавался токен с userId == organizationId и ролью owner — фантомный
		// пользователь, которого нет в users/staff_sessions. Теперь клиническая ошибка с retry-путём.
		if (!ownerUser) {
			request.log.error(
				{ organizationId: matchedOrg.id },
				"[STAFF_SESSION_ISSUE_FAILED] Активный пользователь-владелец не найден",
			);
			return reply.code(503).send({
				error: "SessionUnavailable",
				message:
					"Вход недоступен: у клиники нет активного пользователя-владельца. Обратитесь в поддержку.",
			});
		}

		let staffToken: string;
		try {
			const issued = await deps.issueStaffSession({
				organizationId: matchedOrg.id,
				user: ownerUser,
				request,
			});
			staffToken = issued.staffToken;
		} catch (sessErr) {
			return replySessionIssueFailure(request, reply, sessErr);
		}

		const { token: clinicToken } = signTokenWithKeyRing(
			{
				organizationId: matchedOrg.id,
				clinicName: matchedOrg.name,
			},
			60 * 60 * 24 * 7,
		);
		try {
			await withTenantWriteCtx(matchedOrg.id, async (tx) => {
				await tx.insert(auditEvents).values({
					organizationId: matchedOrg.id,
					actorUserId: ownerUser.id,
					entityType: "organization",
					entityId: matchedOrg.id,
					action: "clinic_login_success",
					reason: `Вход в клинику: ${matchedOrg.name}`,
				});
			});
		} catch (auditErr) {
			request.log.warn({ auditErr: safeLogError(auditErr), organizationId: matchedOrg.id }, "[AUTH_AUDIT_WARN]");
		}

		const ownerMustChangePassword = Boolean(ownerUser.mustChangePassword);
		const ownerIsMedicalWorker = resolveIsMedicalWorkerFlag(
			ownerUser.role,
			ownerUser.isMedicalWorker,
		);
		return reply.send({
			ok: true,
			clinicToken,
			staffToken,
			mustChangePassword: ownerMustChangePassword,
			user: {
				id: ownerUser.id,
				fullName: ownerUser.fullName,
				role: ownerUser.role,
				isMedicalWorker: ownerIsMedicalWorker,
				email: ownerUser.email,
				mustChangePassword: ownerMustChangePassword,
			},
		});
	}

	// Демо-вход пользователя при отсутствии в базе
	if (!user) {
		if (isDemoUserLogin) {
			try {
				await ensureDemoShowcaseTenant();
			} catch (seedErr) {
				request.log.error({ seedErr }, "[AUTH_DEMO_SEED_ERROR]");
				return reply.code(503).send({
					error: "AuthUnavailable",
					message: "Демо-кабинет временно недоступен. Повторите попытку позже.",
				});
			}
			const isDoctorLogin = loginIdentifier === "doctor@clinic.com";
			const targetUserId = isDoctorLogin ? DEMO_DOCTOR_1_ID : DEMO_ADMIN_ID;
			const demoUserLookup = await readUnderBypass((tx) =>
				tx
					.select()
					.from(users)
					.where(
						and(
							eq(users.organizationId, DEMO_SHOWCASE_ORG_ID),
							eq(users.id, targetUserId),
						),
					)
					.limit(1),
			);
			const dbUser = demoUserLookup.row;
			if (!dbUser) {
				request.log.error(
					{ organizationId: DEMO_SHOWCASE_ORG_ID, userId: targetUserId },
					"[AUTH_DEMO_USER_MISSING] Демо-пользователь не найден в БД",
				);
				return reply.code(503).send({
					error: "AuthUnavailable",
					message: "Демо-кабинет временно недоступен. Повторите попытку позже.",
				});
			}
			user = dbUser;
		} else {
			recordPasswordLoginFailure(loginIdentifier, request.ip);
			await authFailureDelay();
			return reply.code(401).send({
				error: "AuthError",
				message: "Неверный email или пароль.",
			});
		}
	}

	// FAIL CLOSED: нет хеша пароля — вход запрещён (кроме явного демо-режима)
	const isMatch =
		isDemoUserLogin ||
		(user.passwordHash
			? await verifyCredential(password, user.passwordHash)
			: false);
	if (!isMatch) {
		recordPasswordLoginFailure(loginIdentifier, request.ip);
		await authFailureDelay();
		return reply
			.code(401)
			.send({ error: "AuthError", message: "Неверный email или пароль." });
	}

	resetPasswordLoginRateLimit(loginIdentifier, request.ip);
	resetRateLimit(request);

	// Арендатор здесь уже известен. БЫЛО: .catch(() => []) — ошибка чтения
	// организации молча превращалась в фолбэк clinicName «Клиника» и терялась
	// диагностика БД. Стало: ошибка логируется (sanitized), clinicName честно
	// null в токене вместо выдуманного названия; сам логин не срывается —
	// чтение name — некритичный обогатитель, но не по-тихому.
	const userOrgId = user.organizationId;
	if (!userOrgId) {
		return reply.code(401).send({
			error: "AuthError",
			message: "Не определена организация пользователя.",
		});
	}

	const userOrg = await withTenantReadCtx(
		userOrgId,
		async (tx) =>
			tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, userOrgId))
				.limit(1),
	)
		.then((rows) => rows[0] ?? null)
		.catch((err: unknown) => {
			request.log.error(
				{ err: safeLogError(err), organizationId: userOrgId },
				"Не удалось прочитать название организации при логине",
			);
			return null;
		});

	const userIsMedicalWorker = resolveIsMedicalWorkerFlag(
		user.role,
		user.isMedicalWorker,
	);
	let staffToken: string;
	try {
		const issued = await deps.issueStaffSession({
			organizationId: userOrgId,
			user: {
				id: user.id,
				fullName: user.fullName,
				role: user.role,
				isMedicalWorker: userIsMedicalWorker,
				...("canSignMedicalRecords" in user && typeof user.canSignMedicalRecords === "boolean"
					? { canSignMedicalRecords: user.canSignMedicalRecords }
					: {}),
				...("specialties" in user ? { specialties: user.specialties } : {}),
			},
			request,
		});
		staffToken = issued.staffToken;
	} catch (sessErr) {
		return replySessionIssueFailure(request, reply, sessErr);
	}

	resetAllPinRateLimitsForUser(userOrgId, user.id, { clearTrackedIps: false });

	const { token: clinicToken } = signTokenWithKeyRing(
		{
			organizationId: user.organizationId,
			clinicName: userOrg?.name ?? null,
		},
		60 * 60 * 24 * 7,
	);
	try {
		await withTenantWriteCtx(userOrgId, async (tx) => {
			await tx.insert(auditEvents).values({
				organizationId: userOrgId,
				actorUserId: user.id,
				entityType: "user",
				entityId: user.id,
				action: "user_login_success",
				reason: `Вход сотрудника ${user.fullName}`,
			});
		});
	} catch (auditErr) {
		request.log.warn({ auditErr: safeLogError(auditErr), organizationId: userOrgId }, "[AUTH_AUDIT_WARN]");
	}

	const userMustChangePassword = Boolean(
		"mustChangePassword" in user && user.mustChangePassword,
	);
	return reply.send({
		ok: true,
		clinicToken,
		staffToken,
		mustChangePassword: userMustChangePassword,
		user: {
			id: user.id,
			fullName: user.fullName,
			role: user.role,
			isMedicalWorker: userIsMedicalWorker,
			email: user.email,
			mustChangePassword: userMustChangePassword,
		},
	});
}
