/**
 * apps/api/src/routes/auth/recoveryRoutes.ts
 *
 * Wave 08W-B — Самообслуживание «Забыл пароль», одноразовые ссылки администратора,
 * и подключение маршрутов восстановления владельца (BIP-39 + loopback UAC).
 */

import crypto from "node:crypto";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	definePublicRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	authRecoveryTokens,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	users,
} from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { revokeAllStaffSessionsForUser } from "../../security/staffSessionService.js";
import { TelegramTokenCrypto } from "../../services/telegram/hosting/tokenCrypto.js";
import { sendTelegramTextMessage } from "../../telegramTransport.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { decryptTelegramChatId } from "../../utils/telegramChatRef.js";
import {
	clearRecoveryRateLimitsForTesting,
	consumeHourlyLimit,
	NEUTRAL_RECOVERY_RESPONSE,
	RECOVERY_CONFIRM_MAX_PER_HOUR,
	RECOVERY_REQUEST_MAX_PER_HOUR,
	RECOVERY_TOKEN_TTL_MS,
	recoveryConfirmBodySchema,
	recoveryConfirmRateMap,
	recoveryLinkParamsSchema,
	recoveryRequestBodySchema,
	recoveryRequestRateMap,
	sha256Hex,
	signLocalPhysicalResetChallenge,
} from "./recoveryHelpers.js";
import { registerOwnerRecoveryRoutes } from "./recoveryOwnerRoutes.js";
import {
	authFailureDelay,
	readRowsUnderBypass,
	readUnderBypass,
} from "./tokenHelpers.js";

export { clearRecoveryRateLimitsForTesting, signLocalPhysicalResetChallenge };

export function registerRecoveryRoutes(app: FastifyInstance): void {
	registerOwnerRecoveryRoutes(app);

	// ─── 1. Self-Service Recovery Request (always neutral 200 against email enumeration) ──
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/recovery/request",
		handler: async ({ request, reply }) => {
			const parsed = recoveryRequestBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Введите электронную почту или номер телефона для восстановления доступа.",
				});
			}

			const normalizedId = parsed.data.identifier.toLowerCase();
			const clientIp = (request.ip || "unknown").trim();

			const idLimit = consumeHourlyLimit(
				recoveryRequestRateMap,
				`req-id:${normalizedId}`,
				RECOVERY_REQUEST_MAX_PER_HOUR,
			);
			const ipLimit = consumeHourlyLimit(
				recoveryRequestRateMap,
				`req-ip:${clientIp}`,
				RECOVERY_REQUEST_MAX_PER_HOUR * 3,
			);
			if (!idLimit.allowed || !ipLimit.allowed) {
				const retryAfter = Math.max(
					idLimit.retryAfterSeconds,
					ipLimit.retryAfterSeconds,
				);
				reply.header("Retry-After", String(retryAfter));
				return reply.code(429).send({
					error: "RateLimitExceeded",
					message:
						"Слишком много запросов на восстановление пароля. Повторите попытку позже или обратитесь к администратору клиники.",
					retryAfter,
				});
			}

			const digitsOnly = parsed.data.identifier.replace(/\D/g, "");
			const isPhoneLike =
				!parsed.data.identifier.includes("@") &&
				digitsOnly.length >= 10 &&
				digitsOnly.length <= 15;

			const lookup = await readRowsUnderBypass((tx) =>
				tx
					.select({
						id: users.id,
						organizationId: users.organizationId,
						fullName: users.fullName,
						email: users.email,
						role: users.role,
					})
					.from(users)
					.where(
						and(
							isPhoneLike
								? or(
										eq(users.phone, parsed.data.identifier),
										sql`regexp_replace(${users.phone}, '[^0-9]', '', 'g') LIKE ${`%${digitsOnly.slice(-10)}`}`,
									)
								: eq(users.email, normalizedId),
							eq(users.isActive, true),
						),
					)
					.limit(2),
			);

			if (lookup.rows.length !== 1 || !lookup.rows[0]) {
				await authFailureDelay();
				return reply.code(200).send(NEUTRAL_RECOVERY_RESPONSE);
			}

			const targetUser = lookup.rows[0];
			const rawToken = crypto.randomBytes(32).toString("base64url");
			const tokenHash = sha256Hex(rawToken);
			const now = new Date();
			const expiresAt = new Date(now.getTime() + RECOVERY_TOKEN_TTL_MS);

			const telegramTarget = await withTenantWriteCtx(
				targetUser.organizationId,
				async (tx): Promise<{ botToken: string; chatId: string } | null> => {
					await tx
						.update(authRecoveryTokens)
						.set({ revokedAt: now })
						.where(
							and(
								eq(authRecoveryTokens.organizationId, targetUser.organizationId),
								eq(authRecoveryTokens.userId, targetUser.id),
								isNull(authRecoveryTokens.usedAt),
								isNull(authRecoveryTokens.revokedAt),
							),
						);

					const [tgLink] = await tx
						.select({ chatTransportRef: denteTelegramChatLinks.chatTransportRef })
						.from(denteTelegramChatLinks)
						.where(
							and(
								eq(
									denteTelegramChatLinks.organizationId,
									targetUser.organizationId,
								),
								eq(denteTelegramChatLinks.subjectType, "staff"),
								eq(denteTelegramChatLinks.subjectId, targetUser.id),
								eq(denteTelegramChatLinks.status, "active"),
							),
						)
						.limit(1);

					const preferredChannel = parsed.data.channel ?? "auto";
					const effectiveChannel =
						preferredChannel === "email"
							? "email"
							: preferredChannel === "admin_request"
								? "admin_link"
								: tgLink?.chatTransportRef
									? "telegram"
									: "email";

					await tx.insert(authRecoveryTokens).values({
						organizationId: targetUser.organizationId,
						userId: targetUser.id,
						tokenHash,
						channel: effectiveChannel,
						expiresAt,
						requestIp: clientIp,
					});

					await tx.insert(auditEvents).values({
						organizationId: targetUser.organizationId,
						actorUserId: targetUser.id,
						entityType: "user",
						entityId: targetUser.id,
						action: "password_recovery_requested",
						reason:
							preferredChannel === "admin_request"
								? `Сотрудник ${targetUser.fullName} запросил сброс пароля у администратора клиники.`
								: `Запрос восстановления пароля (${effectiveChannel}) для ${targetUser.fullName}.`,
					});

					if (effectiveChannel === "telegram" && tgLink?.chatTransportRef) {
						const [botCfg] = await tx
							.select({ tokenSecretRef: denteTelegramBotConfigs.tokenSecretRef })
							.from(denteTelegramBotConfigs)
							.where(
								and(
									eq(
										denteTelegramBotConfigs.organizationId,
										targetUser.organizationId,
									),
									eq(denteTelegramBotConfigs.isActive, true),
								),
							)
							.limit(1);
						const botToken = botCfg?.tokenSecretRef
							? TelegramTokenCrypto.resolveOperationalToken(
									botCfg.tokenSecretRef,
									targetUser.organizationId,
								)
							: process.env.DENTE_TELEGRAM_BOT_TOKEN?.trim() || null;
						const chatId = decryptTelegramChatId(tgLink.chatTransportRef);
						if (!chatId) {
							request.log.warn(
								{
									organizationId: targetUser.organizationId,
									userId: targetUser.id,
								},
								"Skipping Telegram recovery delivery: chatTransportRef decryption failed",
							);
							return null;
						}
						if (botToken) {
							return { botToken, chatId };
						}
					}
					return null;
				},
			);

			if (telegramTarget) {
				void sendTelegramTextMessage({
					botToken: telegramTarget.botToken,
					chatId: telegramTarget.chatId,
					text:
						`Запрос сброса пароля в DENTE (действует 15 минут).\n` +
						`Код восстановления: ${rawToken}\n` +
						`Если вы не запрашивали сброс, просто проигнорируйте это сообщение.`,
					timeoutMs: 4000,
				}).catch((tgErr: unknown) => {
					request.log.warn(
						{
							err: safeLogError(tgErr),
							organizationId: targetUser.organizationId,
						},
						"Failed to deliver recovery token via Telegram",
					);
				});
			}

			return reply.code(200).send(NEUTRAL_RECOVERY_RESPONSE);
		},
	});

	// ─── 2. Admin: Issue One-Time 15-Minute Recovery Link for Staff Member ────────
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/auth/staff/:staffId/recovery-link",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
		},
		paramsSchema: recoveryLinkParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор сотрудника.",
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId, params, request, reply }) => {
			const [targetUser] = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					isActive: users.isActive,
				})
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
					message: "Сотрудник не найден в вашей клинике.",
				};
			}

			if (
				targetUser.role.toLowerCase() === "owner" &&
				principal.role.toLowerCase() !== "owner"
			) {
				reply.code(403);
				return {
					error: "Forbidden",
					message:
						"Выдавать ссылку восстановления для владельца клиники может только владелец.",
				};
			}

			if (!targetUser.isActive) {
				reply.code(409);
				return {
					error: "StaffInactive",
					message:
						"Учётная запись сотрудника отключена. Сначала включите доступ в карточке сотрудника.",
				};
			}

			const rawToken = crypto.randomBytes(32).toString("base64url");
			const tokenHash = sha256Hex(rawToken);
			const now = new Date();
			const expiresAt = new Date(now.getTime() + RECOVERY_TOKEN_TTL_MS);

			await tx
				.update(authRecoveryTokens)
				.set({ revokedAt: now })
				.where(
					and(
						eq(authRecoveryTokens.organizationId, organizationId),
						eq(authRecoveryTokens.userId, targetUser.id),
						isNull(authRecoveryTokens.usedAt),
						isNull(authRecoveryTokens.revokedAt),
					),
				);

			await tx.insert(authRecoveryTokens).values({
				organizationId,
				userId: targetUser.id,
				tokenHash,
				channel: "admin_link",
				createdByUserId: principal.userId,
				expiresAt,
				requestIp: request.ip || null,
			});

			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: principal.userId,
				entityType: "user",
				entityId: targetUser.id,
				action: "staff_recovery_link_issued",
				reason: `Выдана одноразовая ссылка сброса пароля (15 мин) для ${targetUser.fullName}.`,
			});

			return {
				ok: true,
				recoveryToken: rawToken,
				recoveryPath: `#/auth/reset-password?token=${encodeURIComponent(rawToken)}`,
				expiresAt: expiresAt.toISOString(),
				expiresInMinutes: 15,
				targetStaffName: targetUser.fullName,
			};
		},
	});

	// ─── 3. Confirm Recovery Token (Atomic FOR UPDATE single-use: 1x200 / 1x409) ──
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/recovery/confirm",
		handler: async ({ request, reply }) => {
			const clientIp = (request.ip || "unknown").trim();
			const ipLimit = consumeHourlyLimit(
				recoveryConfirmRateMap,
				`confirm-ip:${clientIp}`,
				RECOVERY_CONFIRM_MAX_PER_HOUR,
			);
			if (!ipLimit.allowed) {
				reply.header("Retry-After", String(ipLimit.retryAfterSeconds));
				return reply.code(429).send({
					error: "RateLimitExceeded",
					message:
						"Слишком много попыток сброса пароля. Повторите попытку позже.",
					retryAfter: ipLimit.retryAfterSeconds,
				});
			}

			const parsed = recoveryConfirmBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Проверьте код восстановления и новый пароль (не короче 8 символов).",
				});
			}

			const tokenHash = sha256Hex(parsed.data.token);
			const preLookup = await readUnderBypass((tx) =>
				tx
					.select({
						id: authRecoveryTokens.id,
						organizationId: authRecoveryTokens.organizationId,
					})
					.from(authRecoveryTokens)
					.where(eq(authRecoveryTokens.tokenHash, tokenHash))
					.limit(1),
			);

			if (!preLookup.row) {
				await authFailureDelay();
				return reply.code(400).send({
					error: "InvalidOrExpiredRecoveryToken",
					message:
						"Ссылка или код восстановления недействительны либо устарели.",
				});
			}

			const newPasswordHash = await hashCredential(parsed.data.newPassword);
			const orgId = preLookup.row.organizationId;
			const tokenId = preLookup.row.id;

			const outcome = await withTenantWriteCtx(orgId, async (tx) => {
				const [lockedToken] = await tx
					.select()
					.from(authRecoveryTokens)
					.where(
						and(
							eq(authRecoveryTokens.id, tokenId),
							eq(authRecoveryTokens.organizationId, orgId),
						),
					)
					.orderBy(asc(authRecoveryTokens.id))
					.for("update");

				if (!lockedToken) {
					return "invalid" as const;
				}
				if (lockedToken.usedAt !== null) {
					return "already_used" as const;
				}
				const now = new Date();
				if (
					lockedToken.revokedAt !== null ||
					lockedToken.expiresAt.getTime() <= now.getTime()
				) {
					return "expired" as const;
				}

				const [targetUser] = await tx
					.select({ id: users.id, isActive: users.isActive })
					.from(users)
					.where(
						and(
							eq(users.id, lockedToken.userId),
							eq(users.organizationId, orgId),
						),
					)
					.limit(1);

				if (!targetUser || !targetUser.isActive) {
					return "inactive" as const;
				}

				await tx
					.update(authRecoveryTokens)
					.set({ usedAt: now })
					.where(
						and(
							eq(authRecoveryTokens.id, lockedToken.id),
							eq(authRecoveryTokens.organizationId, orgId),
						),
					);

				await tx
					.update(users)
					.set({
						passwordHash: newPasswordHash,
						mustChangePassword: false,
					})
					.where(
						and(
							eq(users.id, targetUser.id),
							eq(users.organizationId, orgId),
						),
					);

				await revokeAllStaffSessionsForUser({
					organizationId: orgId,
					userId: targetUser.id,
					reason: "password_recovered",
					actorUserId: targetUser.id,
					tx,
				});

				await tx.insert(auditEvents).values({
					organizationId: orgId,
					actorUserId: targetUser.id,
					entityType: "user",
					entityId: targetUser.id,
					action: "password_recovery_confirmed",
					reason: `Пароль восстановлен по одноразовому коду (${lockedToken.channel}).`,
				});

				return "ok" as const;
			});

			if (outcome === "already_used") {
				return reply.code(409).send({
					error: "RecoveryTokenAlreadyUsed",
					message:
						"Эта ссылка восстановления уже использована. Запросите новую.",
				});
			}
			if (outcome === "expired" || outcome === "invalid") {
				return reply.code(400).send({
					error: "InvalidOrExpiredRecoveryToken",
					message:
						"Ссылка или код восстановления недействительны либо устарели.",
				});
			}
			if (outcome === "inactive") {
				return reply.code(403).send({
					error: "StaffInactive",
					message:
						"Учётная запись отключена. Обратитесь к руководителю клиники.",
				});
			}

			return reply.code(200).send({
				ok: true,
				message:
					"Новый пароль сохранён, прежние входы на других устройствах завершены. Войдите с новым паролем.",
			});
		},
	});
}
