import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { denteVkBotConfigs } from "../../db/schema.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { VkApiClient } from "../../services/bots/VkApiClient.js";
import { resolveDecryptedWebhookSecret } from "../../services/bots/webhookSecretAndReplay.js";
import { connectBotSchema, testVkMessageSchema, verifyBotSchema } from "./schemas.js";

const VK_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export function registerVkBotRoutes(server: FastifyInstance): void {
	/**
	 * GET /api/vk/bot/settings
	 * Получение текущей конфигурации сообщества ВКонтакте (токены и секреты замаскированы).
	 */
	defineStreamRoute(server, {
		method: "GET",
		path: "/api/vk/bot/settings",
		permission: { anyOf: ["settings.read", "communications.read"] },
		authOptions: VK_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx }) => {
			const config = await runReadTx(async (tx) => {
				const [cfg] = await tx
					.select()
					.from(denteVkBotConfigs)
					.where(eq(denteVkBotConfigs.organizationId, orgId))
					.limit(1);
				return cfg || null;
			});

			const reqHost = request.headers.host || "crm.dente.app";
			const defaultWebhookUrl = VkApiClient.buildWebhookUrl(reqHost, orgId);

			if (!config) {
				return reply.send({
					configured: false,
					groupId: null,
					tokenMasked: null,
					secretKey: VkApiClient.generateSecretKey(),
					secretKeyMasked: null,
					confirmationCode: VkApiClient.generateConfirmationCode(),
					confirmationCodeMasked: null,
					webhookUrl: defaultWebhookUrl,
					isEnabled: false,
					isActive: false,
					updatedAt: null,
				});
			}

			const rawToken = config.tokenSecretRef || config.groupToken;
			let tokenMasked: string | null = null;
			if (rawToken) {
				const decryptedToken = resolveDecryptedWebhookSecret(rawToken, orgId, request.log);
				tokenMasked = OmnichannelTokenVault.maskToken(decryptedToken ?? rawToken);
			}

			const decryptedSecret = resolveDecryptedWebhookSecret(config.secretKey, orgId, request.log);
			const secretKeyMasked = config.secretKey
				? OmnichannelTokenVault.maskToken(decryptedSecret ?? config.secretKey)
				: null;
			const confirmationCodeMasked = config.confirmationCode
				? OmnichannelTokenVault.maskToken(config.confirmationCode)
				: null;

			return reply.send({
				configured: Boolean(config.groupId && (config.groupToken || config.tokenSecretRef)),
				groupId: config.groupId,
				tokenMasked,
				secretKey: null,
				secretKeyMasked,
				hasSecretKey: Boolean(config.secretKey),
				confirmationCode: null,
				confirmationCodeMasked,
				hasConfirmationCode: Boolean(config.confirmationCode),
				webhookUrl: config.webhookUrl || defaultWebhookUrl,
				isEnabled: config.isEnabled,
				isActive: config.isActive,
				updatedAt: config.updatedAt ? config.updatedAt.toISOString() : null,
			});
		},
	});

	/**
	 * POST /api/vk/bot/connect
	 * Сохранение и валидация подключения сообщества ВКонтакте.
	 * При передаче groupToken === "KEEP_EXISTING" подставляется расшифрованный токен из БД.
	 */
	defineStreamRoute(server, {
		method: "POST",
		path: "/api/vk/bot/connect",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: VK_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx, runWriteTx }) => {
			const parsed = connectBotSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Неверные параметры запроса",
				});
			}

			const { groupId, groupToken, secretKey, confirmationCode, isEnabled } = parsed.data;

			let effectiveGroupToken = groupToken;
			if (groupToken === "KEEP_EXISTING") {
				const existingCfg = await runReadTx(async (tx) => {
					const [record] = await tx
						.select({
							groupToken: denteVkBotConfigs.groupToken,
							tokenSecretRef: denteVkBotConfigs.tokenSecretRef,
						})
						.from(denteVkBotConfigs)
						.where(eq(denteVkBotConfigs.organizationId, orgId))
						.limit(1);
					return record ?? null;
				});

				const storedEncrypted = existingCfg?.tokenSecretRef || existingCfg?.groupToken;
				const resolved = resolveDecryptedWebhookSecret(storedEncrypted, orgId, request.log);
				if (!resolved) {
					return reply.code(400).send({
						error: "ValidationError",
						message:
							"Сохранённый токен сообщества не найден или повреждён. Введите новый токен доступа.",
					});
				}
				effectiveGroupToken = resolved;
			}

			// Проверка токена и сообщества через VK API (строго вне PG TX)
			let groupProfile;
			try {
				groupProfile = await VkApiClient.getGroupById(groupId, effectiveGroupToken);
			} catch (err) {
				const message =
					err instanceof Error ? err.message : "Не удалось проверить сообщество ВКонтакте";
				return reply.code(400).send({
					error: "VkVerificationFailed",
					message,
				});
			}

			// Шифрование токена и secretKey через AES-256-GCM с привязкой к organizationId
			const encryptedToken = OmnichannelTokenVault.encrypt(effectiveGroupToken, orgId);
			const reqHost = request.headers.host || "crm.dente.app";
			const webhookUrl = VkApiClient.buildWebhookUrl(reqHost, orgId);
			const effectiveSecretKey = secretKey?.trim() || VkApiClient.generateSecretKey();
			const encryptedSecretKey = OmnichannelTokenVault.encrypt(effectiveSecretKey, orgId);
			const effectiveConfirmationCode =
				confirmationCode?.trim() || VkApiClient.generateConfirmationCode();

			await runWriteTx(async (tx) => {
				const [existing] = await tx
					.select({ id: denteVkBotConfigs.id })
					.from(denteVkBotConfigs)
					.where(eq(denteVkBotConfigs.organizationId, orgId))
					.limit(1);

				if (existing) {
					await tx
						.update(denteVkBotConfigs)
						.set({
							groupId: String(groupProfile.id),
							groupToken: encryptedToken,
							tokenSecretRef: encryptedToken,
							secretKey: encryptedSecretKey,
							confirmationCode: effectiveConfirmationCode,
							webhookUrl,
							isEnabled,
							isActive: isEnabled,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(denteVkBotConfigs.id, existing.id),
								eq(denteVkBotConfigs.organizationId, orgId),
							),
						);
				} else {
					await tx.insert(denteVkBotConfigs).values({
						organizationId: orgId,
						botConfigId: "default",
						groupId: String(groupProfile.id),
						groupToken: encryptedToken,
						tokenSecretRef: encryptedToken,
						secretKey: encryptedSecretKey,
						confirmationCode: effectiveConfirmationCode,
						webhookUrl,
						isEnabled,
						isActive: isEnabled,
					});
				}
			});

			return reply.send({
				ok: true,
				group: groupProfile,
				webhookUrl,
				secretKey: effectiveSecretKey,
				secretKeyMasked: OmnichannelTokenVault.maskToken(effectiveSecretKey),
				confirmationCode: effectiveConfirmationCode,
				tokenMasked: OmnichannelTokenVault.maskToken(effectiveGroupToken),
			});
		},
	});

	/**
	 * POST /api/vk/bot/verify
	 * Проверка статуса связи сообщества ВКонтакте.
	 */
	defineStreamRoute(server, {
		method: "POST",
		path: "/api/vk/bot/verify",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: VK_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx }) => {
			const parsed = verifyBotSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						parsed.error.issues[0]?.message ||
						"Неверные параметры проверки сообщества ВКонтакте",
				});
			}

			let groupId = parsed.data.groupId;
			let groupToken = parsed.data.groupToken;

			if (!groupId || !groupToken || groupToken === "KEEP_EXISTING") {
				const cfg = await runReadTx(async (tx) => {
					const [record] = await tx
						.select()
						.from(denteVkBotConfigs)
						.where(eq(denteVkBotConfigs.organizationId, orgId))
						.limit(1);
					return record || null;
				});

				const storedEncrypted = cfg ? cfg.tokenSecretRef || cfg.groupToken : null;
				if (!cfg || !cfg.groupId || !storedEncrypted) {
					return reply.code(400).send({
						error: "VkNotConfigured",
						message: "Сообщество ВКонтакте ещё не настроено. Укажите ID и токен для проверки.",
					});
				}

				groupId = groupId || cfg.groupId;
				const resolved = resolveDecryptedWebhookSecret(storedEncrypted, orgId, request.log);
				if (!resolved) {
					return reply.code(400).send({
						error: "VkTokenInvalid",
						message: "Не удалось расшифровать токен сообщества ВКонтакте.",
					});
				}
				groupToken = resolved;
			}

			try {
				const group = await VkApiClient.getGroupById(groupId, groupToken);
				return reply.send({
					ok: true,
					group,
				});
			} catch (err) {
				const message =
					err instanceof Error ? err.message : "Ошибка проверки сообщества ВКонтакте";
				return reply.code(400).send({
					error: "VkVerificationFailed",
					message,
				});
			}
		},
	});

	/**
	 * POST /api/vk/bot/test-message
	 * Отправка тестового сообщения клиенту через сообщество ВКонтакте.
	 */
	defineStreamRoute(server, {
		method: "POST",
		path: "/api/vk/bot/test-message",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: VK_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx }) => {
			const parsed = testVkMessageSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Неверные параметры запроса",
				});
			}

			const cfg = await runReadTx(async (tx) => {
				const [record] = await tx
					.select()
					.from(denteVkBotConfigs)
					.where(eq(denteVkBotConfigs.organizationId, orgId))
					.limit(1);
				return record || null;
			});

			const storedEncrypted = cfg ? cfg.tokenSecretRef || cfg.groupToken : null;
			if (!cfg || !storedEncrypted) {
				return reply.code(400).send({
					error: "VkNotConfigured",
					message: "Сообщество ВКонтакте не настроено: сначала сохраните токен доступа.",
				});
			}

			const groupToken = resolveDecryptedWebhookSecret(storedEncrypted, orgId, request.log);
			if (!groupToken) {
				return reply.code(400).send({
					error: "VkTokenInvalid",
					message: "Не удалось расшифровать токен сообщества ВКонтакте.",
				});
			}

			try {
				const result = await VkApiClient.sendMessage(
					groupToken,
					parsed.data.recipientId,
					parsed.data.message,
				);
				return reply.send({
					ok: true,
					messageId: result.messageId,
					message: "Тестовое сообщение успешно отправлено в ВКонтакте",
				});
			} catch (err) {
				const message =
					err instanceof Error ? err.message : "Ошибка отправки сообщения ВКонтакте";
				return reply.code(400).send({
					error: "VkSendFailed",
					message,
				});
			}
		},
	});

	/**
	 * POST /api/vk/bot/disconnect
	 * Отключение сообщества ВКонтакте.
	 */
	defineStreamRoute(server, {
		method: "POST",
		path: "/api/vk/bot/disconnect",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: VK_AUTH,
		handler: async ({ organizationId: orgId, reply, runWriteTx }) => {
			await runWriteTx(async (tx) => {
				await tx
					.update(denteVkBotConfigs)
					.set({
						isEnabled: false,
						isActive: false,
						updatedAt: new Date(),
					})
					.where(eq(denteVkBotConfigs.organizationId, orgId));
			});

			return reply.send({ ok: true });
		},
	});
}
