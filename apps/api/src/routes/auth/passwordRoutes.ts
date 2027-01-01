import { and, eq, isNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	organizations,
	staffSessions,
	users,
} from "../../db/schema.js";
import {
	ADMIN_ROLES,
	OWNER_ADMIN_ROLES,
	getRequestIdentity,
	invalidateStaffSessionCache,
	isStaffSessionActive,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import { revokeAllStaffSessionsForUser } from "../../security/staffSessionService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	hashCredential,
	verifyCredential,
} from "../../utils/cryptoHelper.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import { safeLogError } from "../../observability/logger.js";
import {
	authAdminKeyFromRecord,
	authBodyRecord,
	authFailureDelay,
	authSchemaMessage,
	configuredAdminSetupKey,
	readUnderBypass,
	replyPreTenantPolicyFailure,
} from "./tokenHelpers.js";
import {
	clinicSetPasswordBodySchema,
	staffSetPinBodySchema,
	updatePasswordBodySchema,
	updatePinBodySchema,
} from "./types.js";
import { resetAllPinRateLimitsForUser } from "./loginModules/loginRateLimiter.js";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const unlockPinParamsSchema = z.object({
	staffId: z.string().trim().uuid(),
});

function readStaffTokenFromHeaders(request: FastifyRequest): string | undefined {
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

export function registerPasswordRoutes(app: FastifyInstance): void {
	// ─── Admin: Set/Reset Clinic Password ────────────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/clinic/set-password",
		rateLimit: { max: 5, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			// AUTH first on raw record (adminKey credential), then Zod body for authorized caller.
			// Anonymous always gets the same 403 regardless of body shape (no policy oracle).
			const rawBody = authBodyRecord(request.body);

			const identity = getRequestIdentity(request);
			const isOrgAdminCandidate =
				identity.verified &&
				!!identity.organizationId &&
				!!identity.userId &&
				OWNER_ADMIN_ROLES.some(
					(role) => role === (identity.role ?? "").toLowerCase(),
				);

			const setupKey = configuredAdminSetupKey();
			const hasValidSetupKey =
				!!setupKey &&
				timingSafeSecretEqual(authAdminKeyFromRecord(rawBody), setupKey);

			let isOrgAdmin = false;
			if (isOrgAdminCandidate && identity.organizationId && identity.userId) {
				const sessionActive = await isStaffSessionActive(
					request,
					identity.organizationId,
					identity.userId,
					identity.sessionId,
				);
				if (sessionActive) {
					isOrgAdmin = true;
				} else if (!hasValidSetupKey) {
					return reply.code(401).send({
						error: "invalid_session",
						message:
							"Выполнен вход с другого устройства. Текущая сессия завершена.",
					});
				}
			}

			if (!isOrgAdmin && !hasValidSetupKey) {
				await authFailureDelay();
				return reply.code(403).send({
					error: "Forbidden",
					message: "Недостаточно прав для смены пароля клиники.",
				});
			}

			const parsed = clinicSetPasswordBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				const message = authSchemaMessage(
					parsed.error,
					"Новый пароль должен быть не короче 8 символов.",
					[
						{
							match: "Новый пароль должен быть не короче 8 символов.",
							message: "Новый пароль должен быть не короче 8 символов.",
						},
					],
				);
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const body = parsed.data;

			// Org admin may only reset own org password; setup-key path needs organizationId.
			const targetOrganizationId = isOrgAdmin
				? identity.organizationId
				: body.organizationId;
			if (!targetOrganizationId) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Не указана организация.",
				});
			}
			if (!UUID_PATTERN.test(targetOrganizationId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор организации.",
				});
			}
			if (
				isOrgAdmin &&
				body.organizationId &&
				body.organizationId !== identity.organizationId
			) {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Нельзя менять пароль чужой организации.",
				});
			}

			const hash = await hashCredential(body.newPassword);

			// ПУТЬ ADMIN_SETUP_KEY НЕ НЕСЁТ ТОКЕНА, значит арендатора у запроса нет и
			// глобальная обёртка server.ts его не выставляет. Замер: без контекста
			// `UPDATE organizations` затрагивает 0 строк и ошибки не даёт, а следующая
			// за ним запись аудита падает с 42501 — то есть маршрут либо молча не
			// менял пароль, либо отвечал 500 без причины.
			//
			// Контекст выставляется по ЯВНО названной организации. Это не обход:
			// политика сверяет `id = current_tenant`, поэтому под этим контекстом можно
			// изменить ровно ту организацию, которая названа, и никакую другую.
			// Проверка «не чужая организация» для админа сделана выше и не ослаблена.
			const passwordUpdated = await withTenantWriteCtx(
				targetOrganizationId,
				async (tx) => {
					const changed = await tx
						.update(organizations)
						.set({ passwordHash: hash })
						.where(eq(organizations.id, targetOrganizationId))
						.returning({ id: organizations.id });
					if (!changed.length) return false;

					await tx.insert(auditEvents).values({
						organizationId: targetOrganizationId,
						actorUserId: identity.userId ?? null,
						entityType: "organization",
						entityId: targetOrganizationId,
						action: "clinic_password_reset",
						reason: isOrgAdmin
							? "Смена пароля клиники администратором"
							: "Смена пароля клиники ключом установки",
					});

					// AUTH-P1-9: при смене пароля клиники отзываем все активные сессии организации
					await tx
						.update(staffSessions)
						.set({ revokedAt: new Date(), revokedReason: "clinic_password_changed" })
						.where(
							and(
								eq(staffSessions.organizationId, targetOrganizationId),
								isNull(staffSessions.revokedAt),
							),
						);
					const affectedUsers = await tx
						.update(users)
						.set({ currentSessionId: sql`'revoked-' || gen_random_uuid()::text` })
						.where(eq(users.organizationId, targetOrganizationId))
						.returning({ id: users.id });
					onTenantTxCommit(() => {
						for (const u of affectedUsers) {
							invalidateStaffSessionCache(u.id, targetOrganizationId);
							wsBroker.disconnectUser(targetOrganizationId, u.id, "clinic_password_changed");
						}
					});
					return true;
				},
			);

			// БЫЛО: ответ «Пароль клиники обновлён.» отправлялся независимо от того,
			// изменилась ли хоть одна строка. Ноль изменённых строк — это ненайденная
			// организация, и говорить об успехе тут нельзя.
			if (!passwordUpdated) {
				return reply.code(404).send({
					error: "OrganizationNotFound",
					message: "Организация не найдена.",
				});
			}

			return reply.send({ ok: true, message: "Пароль клиники обновлён." });
		},
	});

	// ─── Admin: Set Staff PIN ─────────────────────────────────────────────────────
	// БЫЛО: публичный дефолтный ключ + произвольный userId без проверки организации.
	// СТАЛО: только владелец/админ своей организации (или настроенный ADMIN_SETUP_KEY),
	// и целевой сотрудник обязан принадлежать той же организации.
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/staff/set-pin",
		rateLimit: { max: 5, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			// AUTH first on raw record, then Zod body. Anonymous always same 403.
			const rawBody = authBodyRecord(request.body);

			const identity = getRequestIdentity(request);
			const isOrgAdminCandidate =
				identity.verified &&
				!!identity.organizationId &&
				!!identity.userId &&
				ADMIN_ROLES.some(
					(role) => role === (identity.role ?? "").toLowerCase(),
				);

			const setupKey = configuredAdminSetupKey();
			const hasValidSetupKey =
				!!setupKey &&
				timingSafeSecretEqual(authAdminKeyFromRecord(rawBody), setupKey);

			let isOrgAdmin = false;
			if (isOrgAdminCandidate && identity.organizationId && identity.userId) {
				const sessionActive = await isStaffSessionActive(
					request,
					identity.organizationId,
					identity.userId,
					identity.sessionId,
				);
				if (sessionActive) {
					isOrgAdmin = true;
				} else if (!hasValidSetupKey) {
					return reply.code(401).send({
						error: "invalid_session",
						message:
							"Выполнен вход с другого устройства. Текущая сессия завершена.",
					});
				}
			}

			if (!isOrgAdmin && !hasValidSetupKey) {
				await authFailureDelay();
				return reply.code(403).send({
					error: "Forbidden",
					message: "Недостаточно прав для смены PIN сотрудника.",
				});
			}

			const parsed = staffSetPinBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				// Old if-order: userId missing first, then PIN form.
				// Union invalid_type on newPin has no custom text — map by path.
				const userPathHit = parsed.error.issues.some(
					(issue) => issue.path[0] === "userId",
				);
				const pinPathHit = parsed.error.issues.some(
					(issue) => issue.path[0] === "newPin",
				);
				const message = userPathHit
					? "Не указан сотрудник."
					: pinPathHit
						? "PIN должен состоять из 4–12 цифр."
						: authSchemaMessage(parsed.error, "Не указан сотрудник.", [
								{
									match: "PIN должен состоять из 4–12 цифр.",
									message: "PIN должен состоять из 4–12 цифр.",
								},
							]);
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const body = parsed.data;
			if (!UUID_PATTERN.test(body.userId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор сотрудника.",
				});
			}

			if (isOrgAdmin && identity.organizationId) {
				const orgId = identity.organizationId;
				const target = await withTenantReadCtx(orgId, async (tx) => {
					const [row] = await tx
						.select({ id: users.id, role: users.role })
						.from(users)
						.where(
							and(
								eq(users.id, body.userId),
								eq(users.organizationId, orgId),
							),
						)
						.limit(1);
					return row ?? null;
				});
				if (!target) {
					return reply.code(404).send({
						error: "UserNotFound",
						message: "Сотрудник не найден в вашей организации.",
					});
				}
				if (
					target.role === "owner" &&
					(identity.role ?? "").toLowerCase() !== "owner" &&
					!hasValidSetupKey
				) {
					return reply.code(403).send({
						error: "Forbidden",
						message: "Изменять PIN-код владельца клиники может только владелец.",
					});
				}
			}

			const hash = await hashCredential(body.newPin);
			// Defense-in-depth: never UPDATE staff credentials by bare id.
			// Org-admin path already SELECTed with org; setup-key path may lack identity.organizationId.
			// Bind UPDATE to the target user's organizationId so a concurrent org move cannot widen the write.
			//
			// ПУТЬ ADMIN_SETUP_KEY — операция «до арендатора»: токена нет, значит нет и
			// контекста, а без контекста поиск сотрудника отдавал ноль строк и маршрут
			// отвечал «Сотрудник не найден» на существующего сотрудника. Обход накрывает
			// РОВНО одно чтение одной колонки — организации целевого сотрудника. Сама
			// запись идёт уже под контекстом этой организации: в `WITH CHECK` политики
			// users обхода нет, и под одним лишь обходом UPDATE отвергается (42501).
			let targetOrganizationId = identity.organizationId ?? null;
			if (!targetOrganizationId) {
				const owner = await readUnderBypass((tx) =>
					tx
						.select({ organizationId: users.organizationId })
						.from(users)
						.where(eq(users.id, body.userId))
						.limit(1),
				);
				if (!owner.row && !owner.bypassActive) {
					return replyPreTenantPolicyFailure(
						request,
						reply,
						"staff-set-pin:lookup-user-organization",
					);
				}
				targetOrganizationId = owner.row?.organizationId ?? null;
			}
			if (!targetOrganizationId) {
				return reply.code(404).send({
					error: "UserNotFound",
					message: "Сотрудник не найден в организации.",
				});
			}

			const pinOrganizationId = targetOrganizationId;
			const pinOutcome = await withTenantWriteCtx(pinOrganizationId, async (tx) => {
				const [targetRow] = await tx
					.select({ id: users.id, role: users.role })
					.from(users)
					.where(
						and(
							eq(users.id, body.userId),
							eq(users.organizationId, pinOrganizationId),
						),
					)
					.limit(1);
				if (!targetRow) return "not_found" as const;
				if (
					isOrgAdmin &&
					targetRow.role === "owner" &&
					(identity.role ?? "").toLowerCase() !== "owner" &&
					!hasValidSetupKey
				) {
					return "forbidden_owner" as const;
				}

				const changed = await tx
					.update(users)
					.set({ pinCodeHash: hash })
					.where(
						and(
							eq(users.id, body.userId),
							eq(users.organizationId, pinOrganizationId),
						),
					)
					.returning({ id: users.id });
				if (!changed.length) return "not_found" as const;

				await tx.insert(auditEvents).values({
					organizationId: pinOrganizationId,
					actorUserId: identity.userId ?? null,
					entityType: "user",
					entityId: body.userId,
					action: "staff_pin_reset",
					reason: isOrgAdmin
						? "Смена PIN-кода сотрудника администратором"
						: "Смена PIN-кода сотрудника ключом установки",
				});
				await revokeAllStaffSessionsForUser({
					organizationId: pinOrganizationId,
					userId: body.userId,
					reason: "pin_changed",
					actorUserId: identity.userId ?? body.userId,
					tx,
				});
				onTenantTxCommit(() => {
					resetAllPinRateLimitsForUser(pinOrganizationId, body.userId);
				});
				return "ok" as const;
			});
			if (pinOutcome === "forbidden_owner") {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Изменять PIN-код владельца клиники может только владелец.",
				});
			}
			if (pinOutcome === "not_found") {
				return reply.code(404).send({
					error: "UserNotFound",
					message: "Сотрудник не найден в организации.",
				});
			}

			return reply.send({ ok: true, message: "PIN сотрудника обновлён." });
		},
	});

	// ─── SaaS User Profile: Update Password ───────────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/user/update-password",
		rateLimit: { max: 5, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			const staffToken = readStaffTokenFromHeaders(request);
			let payload: Record<string, unknown> | null = null;
			try {
				payload = staffToken ? verifyTokenWithKeyRing(staffToken) : null;
			} catch (err: unknown) {
				request.log.warn(
					{ err: safeLogError(err) },
					"Failed to verify staff token on password update",
				);
				payload = null;
			}

			// AUTH first, then body — same order as set-password.
			if (!payload || typeof payload.userId !== "string")
				return reply
					.code(401)
					.send({ error: "AuthRequired", message: "Требуется авторизация." });
			const userId = payload.userId;
			const orgId = typeof payload.organizationId === "string" ? payload.organizationId : null;
			const sessionOk = await verifyActiveStaffSession(
				request,
				reply,
				orgId,
				userId,
				typeof payload.sessionId === "string" ? payload.sessionId : null,
			);
			if (!sessionOk) return;
			const parsed = updatePasswordBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				const message = authSchemaMessage(
					parsed.error,
					"Введите старый и новый пароль.",
					[
						{
							match: "Новый пароль должен быть не короче 8 символов.",
							message: "Новый пароль должен быть не короче 8 символов.",
						},
					],
				);
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const { oldPassword, newPassword } = parsed.data;

			const userConditions = [eq(users.id, userId), eq(users.isActive, true)];
			if (orgId) {
				userConditions.push(eq(users.organizationId, orgId));
			}

			const user = orgId
				? await withTenantReadCtx(orgId, async (tx) => {
						const [found] = await tx
							.select()
							.from(users)
							.where(and(...userConditions))
							.limit(1);
						return found ?? null;
					})
				: (
						await readUnderBypass((tx) =>
							tx
								.select()
								.from(users)
								.where(and(...userConditions))
								.limit(1),
						)
					).row ?? null;
			if (!user?.passwordHash)
				return reply.code(401).send({
					error: "AuthError",
					message: "Пользователь не найден или пароль не установлен.",
				});

			if (!UUID_PATTERN.test(userId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор сотрудника.",
				});
			}
			if (!(await verifyCredential(oldPassword, user.passwordHash))) {
				await authFailureDelay();
				return reply
					.code(401)
					.send({ error: "AuthError", message: "Старый пароль неверен." });
			}

			const currentSessionId =
				typeof payload.sessionId === "string" && payload.sessionId.trim().length > 0
					? payload.sessionId
					: undefined;
			const newPasswordHash = await hashCredential(newPassword);
			const updated = await withTenantWriteCtx(user.organizationId, async (tx) => {
				const changed = await tx
					.update(users)
					.set({ passwordHash: newPasswordHash, mustChangePassword: false })
					.where(
						and(
							eq(users.id, user.id),
							eq(users.organizationId, user.organizationId),
							eq(users.isActive, true),
						),
					)
					.returning({ id: users.id });
				if (changed.length === 0) {
					return false;
				}
				await tx.insert(auditEvents).values({
					organizationId: user.organizationId,
					actorUserId: user.id,
					entityType: "user",
					entityId: user.id,
					action: "staff_password_changed",
					reason: "Сотрудник сменил собственный пароль",
				});
				await revokeAllStaffSessionsForUser({
					organizationId: user.organizationId,
					userId: user.id,
					reason: "password_changed",
					actorUserId: user.id,
					...(currentSessionId ? { exceptSessionId: currentSessionId } : {}),
					tx,
				});
				return true;
			});
			if (!updated) {
				return reply.code(401).send({
					error: "AuthError",
					message: "Пользователь не найден или деактивирован.",
				});
			}

			return reply.send({ ok: true, message: "Пароль изменен." });
		},
	});

	// ─── SaaS User Profile: Update PIN ───────────────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/user/update-pin",
		rateLimit: { max: 5, timeWindow: "1 minute" },
		handler: async ({ request, reply }) => {
			const staffToken = readStaffTokenFromHeaders(request);
			let payload: Record<string, unknown> | null = null;
			try {
				payload = staffToken ? verifyTokenWithKeyRing(staffToken) : null;
			} catch (err: unknown) {
				request.log.warn(
					{ err: safeLogError(err) },
					"Failed to verify staff token on PIN update",
				);
				payload = null;
			}

			// AUTH first, then body — same order as set-pin.
			if (!payload || typeof payload.userId !== "string")
				return reply
					.code(401)
					.send({ error: "AuthRequired", message: "Требуется авторизация." });
			const userId = payload.userId;
			const orgId = typeof payload.organizationId === "string" ? payload.organizationId : null;
			const sessionOk = await verifyActiveStaffSession(
				request,
				reply,
				orgId,
				userId,
				typeof payload.sessionId === "string" ? payload.sessionId : null,
			);
			if (!sessionOk) return;
			const parsed = updatePinBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				const rawRec = authBodyRecord(request.body);
				const hasNewPinInRaw =
					rawRec !== null &&
					"newPin" in rawRec &&
					typeof rawRec.newPin === "string" &&
					rawRec.newPin.trim().length > 0;
				const message = authSchemaMessage(
					parsed.error,
					"Введите старый и новый PIN-код.",
					[
						{
							match: "PIN должен состоять из 4–12 цифр.",
							message: "PIN должен состоять из 4–12 цифр.",
						},
						...(hasNewPinInRaw
							? [
									{
										match: "Введите текущий PIN-код или пароль от аккаунта.",
										message: "Введите текущий PIN-код или пароль от аккаунта.",
									},
								]
							: []),
					],
				);
				return reply.code(400).send({ error: "ValidationError", message });
			}
			const { oldPin, currentPassword, newPin } = parsed.data;

			if (!UUID_PATTERN.test(userId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор сотрудника.",
				});
			}

			const userConditions = [eq(users.id, userId), eq(users.isActive, true)];
			if (orgId) {
				userConditions.push(eq(users.organizationId, orgId));
			}

			const user = orgId
				? await withTenantReadCtx(orgId, async (tx) => {
						const [found] = await tx
							.select()
							.from(users)
							.where(and(...userConditions))
							.limit(1);
						return found ?? null;
					})
				: (
						await readUnderBypass((tx) =>
							tx
								.select()
								.from(users)
								.where(and(...userConditions))
								.limit(1),
						)
					).row ?? null;
			if (!user) {
				return reply.code(401).send({
					error: "AuthError",
					message: "Пользователь не найден.",
				});
			}

			const hasCurrentPassword =
				typeof currentPassword === "string" && currentPassword.length > 0;
			const hasOldPin = typeof oldPin === "string" && oldPin.length > 0;

			if (hasCurrentPassword) {
				if (!user.passwordHash) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Для аккаунта не задан пароль — подтвердите смену текущим PIN-кодом.",
					});
				}
				if (!(await verifyCredential(currentPassword, user.passwordHash))) {
					await authFailureDelay();
					return reply
						.code(401)
						.send({ error: "AuthError", message: "Текущий пароль неверен." });
				}
			} else if (hasOldPin) {
				if (!user.pinCodeHash) {
					return reply.code(400).send({
						error: "PinNotSet",
						message: "PIN ещё не задан — подтвердите установку текущим паролем.",
					});
				}
				if (!(await verifyCredential(oldPin, user.pinCodeHash))) {
					await authFailureDelay();
					return reply
						.code(401)
						.send({ error: "AuthError", message: "Старый PIN-код неверен." });
				}
			} else {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Введите текущий PIN-код или пароль от аккаунта.",
				});
			}

			const currentSessionId =
				typeof payload.sessionId === "string" && payload.sessionId.trim().length > 0
					? payload.sessionId
					: undefined;
			const isFirstPin = !user.pinCodeHash;
			const newPinHash = await hashCredential(newPin);
			const updated = await withTenantWriteCtx(user.organizationId, async (tx) => {
				const changed = await tx
					.update(users)
					.set({ pinCodeHash: newPinHash })
					.where(
						and(
							eq(users.id, user.id),
							eq(users.organizationId, user.organizationId),
							eq(users.isActive, true),
						),
					)
					.returning({ id: users.id });
				if (changed.length === 0) {
					return false;
				}
				await tx.insert(auditEvents).values({
					organizationId: user.organizationId,
					actorUserId: user.id,
					entityType: "user",
					entityId: user.id,
					action: isFirstPin ? "staff_pin_created" : "staff_pin_changed",
					reason: isFirstPin
						? "Сотрудник установил первый PIN-код"
						: "Сотрудник сменил собственный PIN-код",
				});
				await revokeAllStaffSessionsForUser({
					organizationId: user.organizationId,
					userId: user.id,
					reason: "pin_changed",
					actorUserId: user.id,
					...(currentSessionId ? { exceptSessionId: currentSessionId } : {}),
					tx,
				});
				onTenantTxCommit(() => {
					resetAllPinRateLimitsForUser(user.organizationId, user.id, {
						clearTrackedIps: false,
					});
				});
				return true;
			});
			if (!updated) {
				return reply.code(401).send({
					error: "AuthError",
					message: "Пользователь не найден или деактивирован.",
				});
			}

			return reply.send({
				ok: true,
				message: isFirstPin ? "PIN-код установлен." : "PIN-код изменен.",
			});
		},
	});

	// ─── Admin: Clear Staff PIN Lockout (08W-A) ──────────────────────────────────
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/auth/staff/:staffId/unlock-pin",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
		},
		paramsSchema: unlockPinParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор сотрудника.",
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId, params, reply }) => {
			const [targetUser] = await tx
				.select({ id: users.id, role: users.role, fullName: users.fullName })
				.from(users)
				.where(
					and(
						eq(users.id, params.staffId),
						eq(users.organizationId, organizationId),
					),
				)
				.limit(1);

			if (!targetUser) {
				reply.code(404);
				return {
					error: "UserNotFound",
					message: "Сотрудник не найден в вашей организации.",
				};
			}

			if (
				targetUser.role === "owner" &&
				(principal.role ?? "").toLowerCase() !== "owner"
			) {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Снимать блокировку PIN владельца клиники может только владелец.",
				};
			}

			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "user",
				entityId: targetUser.id,
				action: "staff_pin_lockout_cleared",
				reason: `Снятие блокировки PIN-кода сотрудника ${targetUser.fullName}`,
			});

			onTenantTxCommit(() => {
				resetAllPinRateLimitsForUser(organizationId, targetUser.id);
			});

			return {
				ok: true,
				message: "Блокировка PIN-кода снята.",
			};
		},
	});
}
