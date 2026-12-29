import { resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	clinics,
	denteMaxBotConfigs,
	denteTelegramBotConfigs,
	denteVkBotConfigs,
	denteWhatsappBotConfigs,
	organizations,
} from "../../db/schema.js";
import { resolveSafePublicOrigin } from "../../lib/publicOrigin.js";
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

function sortWhatsappBotConfigs(
	rows: readonly (typeof denteWhatsappBotConfigs.$inferSelect)[],
): (typeof denteWhatsappBotConfigs.$inferSelect)[] {
	return [...rows].sort((a, b) => {
		const aPrimary = a.provider === "cloud_api" ? 0 : 1;
		const bPrimary = b.provider === "cloud_api" ? 0 : 1;
		if (aPrimary !== bPrimary) return aPrimary - bPrimary;
		const aTime = a.updatedAt?.getTime() ?? 0;
		const bTime = b.updatedAt?.getTime() ?? 0;
		if (aTime !== bTime) return bTime - aTime;
		return a.id.localeCompare(b.id);
	});
}

function serializeWhatsappBotConfig(wa: typeof denteWhatsappBotConfigs.$inferSelect) {
	const rawSecret =
		wa.provider === "green_api"
			? wa.greenApiToken || wa.tokenSecretRef || wa.accessToken
			: wa.accessToken || wa.tokenSecretRef || wa.greenApiToken;
	return {
		id: wa.id,
		phoneNumberId: wa.phoneNumberId,
		provider: wa.provider,
		greenApiInstanceId: wa.greenApiInstanceId,
		tokenMasked: OmnichannelTokenVault.maskToken(rawSecret),
		isActive: wa.isActive ?? wa.isEnabled,
		isEnabled: wa.isEnabled,
	};
}

/**
 * GET /api/bots/configs
 * Получение настроек всех ботов клиники (токены отдаются в замаскированном виде).
 */
export async function getBotConfigsHandler({ tx, organizationId: orgId, reply }: TenantBotContext) {
	const tgConfigs = await tx
		.select()
		.from(denteTelegramBotConfigs)
		.where(eq(denteTelegramBotConfigs.organizationId, orgId));
	const vkConfigs = await tx
		.select()
		.from(denteVkBotConfigs)
		.where(eq(denteVkBotConfigs.organizationId, orgId));
	const waConfigs = await tx
		.select()
		.from(denteWhatsappBotConfigs)
		.where(eq(denteWhatsappBotConfigs.organizationId, orgId));
	const maxConfigs = await tx
		.select()
		.from(denteMaxBotConfigs)
		.where(eq(denteMaxBotConfigs.organizationId, orgId));

	const sortedWaConfigs = sortWhatsappBotConfigs(waConfigs);
	const tg = tgConfigs[0];
	const vk = vkConfigs[0];
	const wa = sortedWaConfigs[0];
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
		whatsapp: wa ? serializeWhatsappBotConfig(wa) : null,
		whatsappConfigs: sortedWaConfigs.map(serializeWhatsappBotConfig),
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
 * Сохранение и обновление конфигурации бота любого канала с шифрованием токенов AES-256-GCM.
 */
export async function saveBotConfigHandler({ tx, organizationId: orgId, principal, request, reply }: TenantBotContext) {
	if (principal.role.toLowerCase() === "doctor") {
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
	const encryptOrReject = (value: string, fieldName: string): string | null => {
		if (OmnichannelTokenVault.isEncrypted(value)) {
			const dec = OmnichannelTokenVault.decrypt(value, orgId);
			if (!dec) {
				reply.code(400).send({
					error: "InvalidEncryptedSecret",
					message: `Переданный шифротекст ${fieldName} не принадлежит текущей организации.`,
				});
				return null;
			}
			return value;
		}
		return OmnichannelTokenVault.encrypt(value, orgId);
	};

	let encryptedToken: string | undefined;
	if (body.token && !body.token.includes("****")) {
		const res = encryptOrReject(body.token, "token");
		if (!res) return;
		encryptedToken = res;
	}

	let encryptedSecretKey: string | undefined;
	if (body.secretKey && !body.secretKey.includes("****")) {
		const res = encryptOrReject(body.secretKey, "secretKey");
		if (!res) return;
		encryptedSecretKey = res;
	}

	let encryptedGreenApiToken: string | undefined;
	if (body.greenApiToken && !body.greenApiToken.includes("****")) {
		const res = encryptOrReject(body.greenApiToken, "greenApiToken");
		if (!res) return;
		encryptedGreenApiToken = res;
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

	const runtimeToken = encryptedToken
		? OmnichannelTokenVault.resolveToken(encryptedToken, orgId) ?? ""
		: "";
	const runtimeSecretToken = encryptedSecretKey
		? OmnichannelTokenVault.resolveToken(encryptedSecretKey, orgId) ?? null
		: null;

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

	const savedSecretForMask =
		body.channel === "whatsapp" && (body.provider || "cloud_api") === "green_api"
			? (encryptedGreenApiToken ?? encryptedToken)
			: encryptedToken;

	return reply.send({
		ok: true,
		botId: runtime.botId,
		channel: runtime.channel,
		isActive: runtime.isActive,
		tokenMasked: OmnichannelTokenVault.maskToken(savedSecretForMask),
	});
}

interface ResolvedBotTarget {
	botId: string;
	channel: BotChannel;
	botConfigId: string;
}

function resolveAuthorizedBotTarget(params: {
	rawParams: unknown;
	orgId: string;
	request: FastifyRequest;
	reply: FastifyReply;
	deniedMessage: string;
}): ResolvedBotTarget | null {
	const { rawParams, orgId, request, reply, deniedMessage } = params;
	const botId =
		typeof rawParams === "object" &&
		rawParams !== null &&
		"botId" in rawParams &&
		typeof rawParams.botId === "string"
			? rawParams.botId
			: "";
	const parts = botId.split(":");
	const channel = parseBotChannelSegment(parts[0]);
	const targetOrgId = parts.length >= 2 ? parts[1] : orgId;
	const botConfigId = parts.length >= 3 && parts[2] ? parts[2] : "default";

	if (targetOrgId !== orgId) {
		request.log.warn(
			{ orgId, targetOrgId, botId },
			"[Bots] Cross-tenant botId access denied",
		);
		reply.code(403).send({
			error: "AccessDenied",
			message: deniedMessage,
		});
		return null;
	}

	const directRuntime = omnichannelBotEngine.getBot(botId);
	if (directRuntime && directRuntime.organizationId !== orgId) {
		request.log.warn(
			{ orgId, runtimeOrgId: directRuntime.organizationId, botId },
			"[Bots] Cross-tenant bot runtime ownership mismatch denied",
		);
		reply.code(403).send({
			error: "AccessDenied",
			message: deniedMessage,
		});
		return null;
	}

	return { botId, channel, botConfigId };
}

function buildZipContentDisposition(clinicName: string, channel: BotChannel): string {
	const utf8Slug =
		clinicName
			.toLowerCase()
			.replace(/[^a-z0-9а-яё]+/gi, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 25) || "clinic";
	const asciiSlug = clinicName
		.toLowerCase()
		.replace(/[^a-z0-9]+/gi, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 25);
	const asciiFilename = asciiSlug ? `dente-bot-${asciiSlug}-${channel}.zip` : "bot.zip";
	const utf8Filename = `dente-bot-${utf8Slug}-${channel}.zip`;
	const encodedUtf8Filename = encodeURIComponent(utf8Filename).replace(
		/['()*]/g,
		(ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedUtf8Filename}`;
}

/**
 * GET /api/bots/:botId/status
 * Телеметрия, состояние задержек и счетчики сообщений рантайма бота.
 */
export async function getBotStatusHandler({ organizationId: orgId, request, reply }: TenantBotContext) {
	const target = resolveAuthorizedBotTarget({
		rawParams: request.params,
		orgId,
		request,
		reply,
		deniedMessage: "Доступ к телеметрии бота чужой организации запрещён.",
	});
	if (!target) return;
	const { botId, channel, botConfigId } = target;

	const runtime =
		omnichannelBotEngine.getBot(botId) ||
		omnichannelBotEngine.getBotByChannel(channel, orgId, botConfigId);

	if (runtime && runtime.organizationId !== orgId) {
		request.log.warn(
			{ orgId, runtimeOrgId: runtime.organizationId, botId },
			"[Bots] Cross-tenant bot status runtime mismatch denied",
		);
		return reply.code(403).send({
			error: "AccessDenied",
			message: "Доступ к телеметрии бота чужой организации запрещён.",
		});
	}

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
 * GET /api/bots/:botId/export-source & GET /api/bots/:botId/export-zip
 * Выгрузка автономного ZIP-архива с исходным кодом демона бота (Node.js/Docker/Systemd).
 */
export async function exportZipHandler({ organizationId: orgId, request, reply, runReadTx }: StreamBotContext) {
	const target = resolveAuthorizedBotTarget({
		rawParams: request.params,
		orgId,
		request,
		reply,
		deniedMessage: "Нельзя экспортировать исходный код бота чужой организации.",
	});
	if (!target) return;
	const { botId, channel } = target;

	const { clinicName, clinicTimezone } = await runReadTx(async (tx) => {
		const [orgRecord] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const [clinicRecord] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.limit(1);

		return {
			clinicName: orgRecord?.name?.trim() || "",
			clinicTimezone: resolveValidIanaTimeZone(
				clinicRecord?.timezone,
				DEFAULT_CLINIC_TIMEZONE,
			),
		};
	});

	const denteApiUrl =
		resolveSafePublicOrigin(request, {
			envKeys: [
				"DENTE_API_URL",
				"DENTE_PUBLIC_ORIGIN",
				"PUBLIC_APP_ORIGIN",
				"PUBLIC_APP_URL",
			],
			logger: request.log,
		}) ?? undefined;

	const zipStream = BotSourceExporter.exportStandaloneBotPackageStream({
		botId,
		organizationId: orgId,
		clinicName,
		channel,
		clinicTimezone,
		...(denteApiUrl ? { denteApiUrl } : {}),
	});

	reply.header("Content-Type", "application/zip");
	reply.header("Content-Disposition", buildZipContentDisposition(clinicName, channel));
	reply.header("Cache-Control", "no-cache, no-store, must-revalidate");

	return reply.send(zipStream);
}
