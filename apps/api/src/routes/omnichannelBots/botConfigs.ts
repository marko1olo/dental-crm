import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	denteMaxBotConfigs,
	denteTelegramBotConfigs,
	denteVkBotConfigs,
	denteWhatsappBotConfigs,
	organizations,
} from "../../db/schema.js";
import { BotSourceExporter } from "../../services/bots/BotSourceExporter.js";
import { omnichannelBotEngine } from "../../services/bots/OmnichannelBotEngine.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import type { BotChannel } from "../../services/bots/types.js";
import { saveBotConfigSchema } from "./schemas.js";

export interface StreamBotContext {
	organizationId: string;
	principal: VerifiedPrincipal;
	request: FastifyRequest;
	reply: FastifyReply;
	runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface TenantBotContext {
	tx: TenantDb;
	organizationId: string;
	principal: VerifiedPrincipal;
	request: FastifyRequest;
	reply: FastifyReply;
}

function parseBotChannelSegment(raw: string | undefined): BotChannel {
	if (raw === "vk" || raw === "whatsapp" || raw === "max" || raw === "telegram") {
		return raw;
	}
	return "telegram";
}

/**
 * GET /api/bots/configs
 * Получение настроек всех ботов клиники (токены отдаются в замаскированном виде).
 */
export async function getBotConfigsHandler({ tx, organizationId: orgId, reply }: TenantBotContext) {
	const [tgConfigs, vkConfigs, waConfigs, maxConfigs] = await Promise.all([
		tx
			.select()
			.from(denteTelegramBotConfigs)
			.where(eq(denteTelegramBotConfigs.organizationId, orgId)),
		tx
			.select()
			.from(denteVkBotConfigs)
			.where(eq(denteVkBotConfigs.organizationId, orgId)),
		tx
			.select()
			.from(denteWhatsappBotConfigs)
			.where(eq(denteWhatsappBotConfigs.organizationId, orgId)),
		tx
			.select()
			.from(denteMaxBotConfigs)
			.where(eq(denteMaxBotConfigs.organizationId, orgId)),
	]);

	const tg = tgConfigs[0];
	const vk = vkConfigs[0];
	const wa = waConfigs[0];
	const mx = maxConfigs[0];

	return reply.send({
		telegram: tg
			? {
					id: tg.id,
					botConfigId: tg.botConfigId,
					botUsername: tg.botUsername || tg.ownBotUsername,
					tokenMasked: OmnichannelTokenVault.maskToken(tg.tokenSecretRef),
					mode: tg.mode,
					isActive: tg.mode !== "disabled",
				}
			: null,
		vk: vk
			? {
					id: vk.id,
					botConfigId: vk.botConfigId,
					groupId: vk.groupId,
					tokenMasked: OmnichannelTokenVault.maskToken(vk.groupToken || vk.tokenSecretRef),
					confirmationCode: vk.confirmationCode,
					secretKeyMasked: OmnichannelTokenVault.maskToken(vk.secretKey),
					isActive: vk.isActive ?? vk.isEnabled,
					isEnabled: vk.isEnabled,
				}
			: null,
		whatsapp: wa
			? {
					id: wa.id,
					phoneNumberId: wa.phoneNumberId,
					provider: wa.provider,
					greenApiInstanceId: wa.greenApiInstanceId,
					tokenMasked: OmnichannelTokenVault.maskToken(
						wa.accessToken || wa.tokenSecretRef || wa.greenApiToken,
					),
					isActive: wa.isActive ?? wa.isEnabled,
					isEnabled: wa.isEnabled,
				}
			: null,
		max: mx
			? {
					id: mx.id,
					botId: mx.botId,
					tokenMasked: OmnichannelTokenVault.maskToken(mx.maxBotToken || mx.tokenSecretRef),
					isActive: mx.isActive ?? mx.isEnabled,
					isEnabled: mx.isEnabled,
				}
			: null,
	});
}

/**
 * POST /api/bots/configs
 * Сохранение / обновление конфигурации бота любого канала в 2 клика с шифрованием AES-256-GCM.
 */
export async function saveBotConfigHandler({ tx, organizationId: orgId, principal, request, reply }: TenantBotContext) {
	if (principal.role === "doctor") {
		return reply.code(403).send({
			error: "DoctorsNotAllowed",
			protectedArea: "non-doctor mutation",
			message:
				"Врачам это действие в программе клиники закрыто. " +
				"Попросите администратора ресепшена, управляющего или владельца клиники выполнить его.",
		});
	}

	const parseResult = saveBotConfigSchema.safeParse(request.body);
	if (!parseResult.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры настройки бота.",
			details: parseResult.error.issues,
		});
	}

	const body = parseResult.data;
	let encryptedToken: string | undefined;
	if (body.token && !body.token.includes("****")) {
		encryptedToken = OmnichannelTokenVault.isEncrypted(body.token)
			? body.token
			: OmnichannelTokenVault.encrypt(body.token, orgId);
	}

	let encryptedSecretKey: string | undefined;
	if (body.secretKey && !body.secretKey.includes("****")) {
		encryptedSecretKey = OmnichannelTokenVault.isEncrypted(body.secretKey)
			? body.secretKey
			: OmnichannelTokenVault.encrypt(body.secretKey, orgId);
	}

	let encryptedGreenApiToken: string | undefined;
	if (body.greenApiToken && !body.greenApiToken.includes("****")) {
		encryptedGreenApiToken = OmnichannelTokenVault.isEncrypted(body.greenApiToken)
			? body.greenApiToken
			: OmnichannelTokenVault.encrypt(body.greenApiToken, orgId);
	}

	if (body.channel === "vk") {
			const existing = await tx
				.select({ id: denteVkBotConfigs.id })
				.from(denteVkBotConfigs)
				.where(
					and(
						eq(denteVkBotConfigs.organizationId, orgId),
						eq(denteVkBotConfigs.botConfigId, body.botConfigId),
					),
				)
				.limit(1);

			const existingRecord = existing[0];
			if (existingRecord) {
				await tx
					.update(denteVkBotConfigs)
					.set({
						clinicId: body.clinicId || null,
						groupId: body.groupId,
						...(encryptedToken ? { groupToken: encryptedToken, tokenSecretRef: encryptedToken } : {}),
						...(encryptedSecretKey ? { secretKey: encryptedSecretKey } : {}),
						...(body.confirmationCode ? { confirmationCode: body.confirmationCode } : {}),
						isActive: body.isActive,
						isEnabled: body.isActive,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(denteVkBotConfigs.id, existingRecord.id),
							eq(denteVkBotConfigs.organizationId, orgId),
						),
					);
			} else {
				await tx.insert(denteVkBotConfigs).values({
					organizationId: orgId,
					clinicId: body.clinicId || null,
					botConfigId: body.botConfigId,
					groupId: body.groupId,
					groupToken: encryptedToken,
					tokenSecretRef: encryptedToken,
					secretKey: encryptedSecretKey,
					confirmationCode: body.confirmationCode,
					isActive: body.isActive,
					isEnabled: body.isActive,
				});
			}
		} else if (body.channel === "whatsapp") {
			const waProvider = body.provider || "cloud_api";
			const existing = await tx
				.select({ id: denteWhatsappBotConfigs.id })
				.from(denteWhatsappBotConfigs)
				.where(
					and(
						eq(denteWhatsappBotConfigs.organizationId, orgId),
						eq(denteWhatsappBotConfigs.provider, waProvider),
					),
				)
				.limit(1);

			const existingRecord = existing[0];
			if (existingRecord) {
				await tx
					.update(denteWhatsappBotConfigs)
					.set({
						phoneNumberId: body.phoneNumberId,
						provider: waProvider,
						greenApiInstanceId: body.greenApiInstanceId,
						...(encryptedGreenApiToken ? { greenApiToken: encryptedGreenApiToken } : {}),
						...(encryptedToken ? { accessToken: encryptedToken, tokenSecretRef: encryptedToken } : {}),
						isActive: body.isActive,
						isEnabled: body.isActive,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(denteWhatsappBotConfigs.id, existingRecord.id),
							eq(denteWhatsappBotConfigs.organizationId, orgId),
						),
					);
			} else {
				await tx.insert(denteWhatsappBotConfigs).values({
					organizationId: orgId,
					phoneNumberId: body.phoneNumberId,
					provider: waProvider,
					greenApiInstanceId: body.greenApiInstanceId,
					greenApiToken: encryptedGreenApiToken,
					accessToken: encryptedToken,
					tokenSecretRef: encryptedToken,
					isActive: body.isActive,
					isEnabled: body.isActive,
				});
			}
		} else if (body.channel === "telegram") {
			const existing = await tx
				.select({ id: denteTelegramBotConfigs.id })
				.from(denteTelegramBotConfigs)
				.where(
					and(
						eq(denteTelegramBotConfigs.organizationId, orgId),
						eq(denteTelegramBotConfigs.botConfigId, body.botConfigId),
					),
				)
				.limit(1);

			const existingRecord = existing[0];
			if (existingRecord) {
				await tx
					.update(denteTelegramBotConfigs)
					.set({
						clinicId: body.clinicId || null,
						mode: body.isActive ? "clinic_owned_bot" : "disabled",
						...(encryptedToken ? { tokenSecretRef: encryptedToken } : {}),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(denteTelegramBotConfigs.id, existingRecord.id),
							eq(denteTelegramBotConfigs.organizationId, orgId),
						),
					);
			} else {
				await tx.insert(denteTelegramBotConfigs).values({
					organizationId: orgId,
					clinicId: body.clinicId || null,
					botConfigId: body.botConfigId,
					mode: body.isActive ? "clinic_owned_bot" : "disabled",
					tokenSecretRef: encryptedToken,
				});
			}
		} else if (body.channel === "max") {
			const existing = await tx
				.select({ id: denteMaxBotConfigs.id })
				.from(denteMaxBotConfigs)
				.where(eq(denteMaxBotConfigs.organizationId, orgId))
				.limit(1);

			const existingRecord = existing[0];
			if (existingRecord) {
				await tx
					.update(denteMaxBotConfigs)
					.set({
						botId: body.maxBotId,
						...(encryptedToken ? { maxBotToken: encryptedToken, tokenSecretRef: encryptedToken } : {}),
						isActive: body.isActive,
						isEnabled: body.isActive,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(denteMaxBotConfigs.id, existingRecord.id),
							eq(denteMaxBotConfigs.organizationId, orgId),
						),
					);
			} else {
				await tx.insert(denteMaxBotConfigs).values({
					organizationId: orgId,
					botId: body.maxBotId,
					maxBotToken: encryptedToken,
					tokenSecretRef: encryptedToken,
					isActive: body.isActive,
					isEnabled: body.isActive,
				});
			}
		}

	const runtimeToken =
		body.token?.trim() ||
		(encryptedToken ? OmnichannelTokenVault.resolveToken(encryptedToken, orgId) ?? "" : "");
	const runtimeSecretToken =
		body.secretKey?.trim() ||
		(encryptedSecretKey ? OmnichannelTokenVault.resolveToken(encryptedSecretKey, orgId) ?? null : null);

	// Обновляем рантайм в памяти движка расшифрованным токеном
	const runtime = omnichannelBotEngine.registerBot({
		channel: body.channel,
		organizationId: orgId,
		clinicId: body.clinicId ?? null,
		botConfigId: body.botConfigId,
		token: runtimeToken,
		secretToken: runtimeSecretToken,
		isActive: body.isActive,
		enabledPlugins: body.enabledPlugins,
	});

	return reply.send({
		ok: true,
		botId: runtime.botId,
		channel: runtime.channel,
		isActive: runtime.isActive,
		tokenMasked: OmnichannelTokenVault.maskToken(encryptedToken),
	});
}

/**
 * GET /api/bots/:botId/status
 * Телеметрия, состояние задержек и счетчики сообщений рантайма бота.
 */
export async function getBotStatusHandler({ organizationId: orgId, request, reply }: TenantBotContext) {
	const rawParams = request.params;
	const botId =
		typeof rawParams === "object" &&
		rawParams !== null &&
		"botId" in rawParams &&
		typeof rawParams.botId === "string"
			? rawParams.botId
			: "";
	const parts = botId.split(":");
	const channel = parseBotChannelSegment(parts[0]);
	const targetOrgId = parts.length >= 3 ? parts[1] : orgId;
	const botConfigId = parts.length >= 3 ? parts[2] : "default";

	if (targetOrgId !== orgId) {
		return reply.code(403).send({
			error: "AccessDenied",
			message: "Доступ к телеметрии бота чужой организации запрещён.",
		});
	}

	const runtime =
		omnichannelBotEngine.getBot(botId) ||
		omnichannelBotEngine.getBotByChannel(channel, orgId, botConfigId);

	if (!runtime) {
		return reply.send({
			botId,
			channel,
			organizationId: orgId,
			isActive: false,
			status: "inactive",
			metrics: {
				totalMessages: 0,
				successMessages: 0,
				failedMessages: 0,
				rateLimitedMessages: 0,
				avgLatencyMs: 0,
				lastLatencyMs: 0,
			},
			memoryEstimatedKb: 2.5,
		});
	}

	return reply.send({
		botId: runtime.botId,
		channel: runtime.channel,
		organizationId: runtime.organizationId,
		isActive: runtime.isActive,
		status: runtime.isActive ? "running" : "stopped",
		enabledPlugins: runtime.enabledPlugins,
		registeredAt: runtime.registeredAt,
		lastActiveAt: runtime.lastActiveAt,
		lastError: runtime.lastError,
		metrics: runtime.metrics,
		memoryEstimatedKb: 2.5,
	});
}

/**
 * GET /api/bots/metrics
 * Общие метрики движка ботов по всей системе.
 */
export async function getEngineMetricsHandler({ reply }: TenantBotContext) {
	const metrics = omnichannelBotEngine.getEngineMetrics();
	return reply.send(metrics);
}

/**
 * GET /api/bots/:botId/export-source & GET /api/bots/:botId/export-zip
 * Выгрузка автономного ZIP-архива с исходным кодом демона бота (Node.js/Docker/Systemd).
 */
export async function exportZipHandler({ organizationId: orgId, request, reply, runReadTx }: StreamBotContext) {
	const rawParams = request.params;
	const botId =
		typeof rawParams === "object" &&
		rawParams !== null &&
		"botId" in rawParams &&
		typeof rawParams.botId === "string"
			? rawParams.botId
			: "";
	const parts = botId.split(":");
	const channel = parseBotChannelSegment(parts[0]);
	const targetOrgId = parts.length >= 3 ? parts[1] : orgId;

	if (targetOrgId !== orgId) {
		return reply.code(403).send({
			error: "AccessDenied",
			message: "Нельзя экспортировать исходный код бота чужой организации.",
		});
	}

	let clinicName = "Клиника ДЕНТЕ";
	const orgRecords = await runReadTx((tx) =>
		tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1),
	);

	if (orgRecords.length > 0 && orgRecords[0]?.name) {
		clinicName = orgRecords[0].name;
	}

	const zipStream = BotSourceExporter.exportStandaloneBotPackageStream({
		botId,
		organizationId: orgId,
		clinicName,
		channel,
	});

	const safeSlug = clinicName
		.toLowerCase()
		.replace(/[^a-z0-9а-яё]+/gi, "-")
		.slice(0, 25);

	reply.header("Content-Type", "application/zip");
	reply.header(
		"Content-Disposition",
		`attachment; filename="dente-bot-${safeSlug}-${channel}.zip"`,
	);
	reply.header("Cache-Control", "no-cache, no-store, must-revalidate");

	return reply.send(zipStream);
}
