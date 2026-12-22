/**
 * MAX (VK Max) messenger bot routes
 *
 * MAX is the Russian national messenger platform (business.max.ru).
 * Requires a verified business account and approved bot token.
 * The API pattern mirrors VK Teams Bot API.
 *
 * Docs: https://business.max.ru (requires business account login)
 */
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../core/routeFactories.js";
import {
	onTenantTxCommit,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import { getRequestIdentity } from "../security/identity.js";
import { resolveMaxBotOrganizationId } from "../security/publicTokenResolver.js";
import {
	communicationEvents,
	denteMaxBotConfigs,
	patients,
} from "../db/schema.js";
import { sendMaxTextMessage } from "../maxTransport.js";
import { safeLogError } from "../observability/logger.js";
import { OmnichannelTokenVault } from "../services/bots/OmnichannelTokenVault.js";
import {
	checkWebhookTimestampFreshness,
	persistInboundWebhookEventIfNew,
	resolveDecryptedWebhookSecret,
} from "../services/bots/webhookSecretAndReplay.js";
import { resolveRecipientAddress } from "../services/communications/dispatch/channelAdapters.js";
import { processInboundEvents } from "../services/messengerIngestion.js";
import { wsBroker } from "../services/websocketBroker.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";

const updateMaxConfigSchema = z
	.object({
		botId: z.string().trim().max(128).nullable().optional(),
		// Raw API token — hashed and stored as tokenSecretRef, never returned
		apiToken: z.string().trim().max(512).optional(),
		webhookUrl: z.string().trim().max(512).nullable().optional(),
		enabledFeatures: z.array(z.string()).optional(),
		staffRouting: z
			.object({
				defaultUserId: z.string().uuid().nullable(),
				rules: z
					.array(
						z
							.object({
								intent: z.string(),
								assignToUserId: z.string().uuid().nullable(),
							})
							.strict(),
					)
					.default([]),
			})
			.strict()
			.optional(),
		isActive: z.boolean().optional(),
	})
	.strict();

const maxSendBodySchema = z
	.object({
		patientId: z.string().uuid(),
		message: z.string().min(1),
	})
	.strict();

const maxBotIdQuerySchema = z
	.object({
		botId: z.string().optional(),
	})
	.passthrough();

const maxEnabledFeaturesSchema = z.array(z.string());

const maxStaffRoutingSchema = z
	.object({
		defaultUserId: z.string().nullable().optional().transform((v) => v ?? null),
		rules: z.array(z.unknown()).optional().transform((v) => v ?? []),
	})
	.passthrough();

const maxInboundEventSchema = z.record(z.string(), z.unknown());

function parseJsonSafe<T>(
	value: unknown,
	schema: z.ZodType<T>,
	fallback: T,
	logger?: { error: (obj: unknown, msg?: string) => void },
): T {
	if (!value) return fallback;
	if (typeof value === "string") {
		try {
			const parsedRaw: unknown = JSON.parse(value);
			const validated = schema.safeParse(parsedRaw);
			return validated.success ? validated.data : fallback;
		} catch (err) {
			logger?.error({ err }, "[Dente] parseJsonSafe failed");
			return fallback;
		}
	}
	const validated = schema.safeParse(value);
	return validated.success ? validated.data : fallback;
}

/** Точная проверка пути MAX-вебхука (без перехвата сторонних webhook-маршрутов). */
function isWebhookPath(url: string): boolean {
	const pathname = (url.split("?")[0] ?? "").replace(/\/+$/, "");
	return pathname === "/api/max/webhook";
}

export async function registerMaxRoutes(app: FastifyInstance): Promise<void> {
	app.addHook("preHandler", async (request, reply) => {
		if (isWebhookPath(request.url)) {
			const parsedQuery = maxBotIdQuerySchema.safeParse(request.query);
			const botIdRaw =
				request.headers["x-max-bot-id"] ??
				(parsedQuery.success ? parsedQuery.data.botId : undefined);
			const botId = Array.isArray(botIdRaw) ? botIdRaw[0] : botIdRaw;
			const secretHeader =
				request.headers["x-dente-webhook-secret"] ??
				request.headers["x-max-bot-api-secret"];
			const providedSecret = Array.isArray(secretHeader)
				? secretHeader[0]
				: secretHeader;

			if (!botId?.trim() || !providedSecret?.trim()) {
				return reply.code(401).send({
					error: "UnauthorizedWebhook",
					message: "Требуются заголовки идентификатора бота и секрета MAX вебхука.",
				});
			}

			const botResolution = await resolveMaxBotOrganizationId(botId);
			if (botResolution.status === "ambiguous") {
				request.log.error(
					{ botId: botId.trim() },
					"MAX webhook rejected: ambiguous botId shared across multiple organizations",
				);
				return reply.code(409).send({
					error: "AmbiguousBotId",
					message: "Идентификатор бота MAX привязан более чем к одной организации.",
				});
			}
			if (botResolution.status !== "found") {
				return reply.code(401).send({
					error: "UnauthorizedWebhook",
					message: "Бот MAX не найден или не настроен.",
				});
			}
			const orgConfig = await withTenantReadCtx(botResolution.organizationId, async (tx) => {
				const [row] = await tx
					.select({
						organizationId: denteMaxBotConfigs.organizationId,
						tokenSecretRef: denteMaxBotConfigs.tokenSecretRef,
					})
					.from(denteMaxBotConfigs)
					.where(
						and(
							eq(denteMaxBotConfigs.botId, botId.trim()),
							eq(
								denteMaxBotConfigs.organizationId,
								botResolution.organizationId,
							),
						),
					)
					.limit(1);
				return row ?? null;
			});
			const storedSecret = orgConfig?.tokenSecretRef
				? resolveDecryptedWebhookSecret(
						orgConfig.tokenSecretRef,
						orgConfig.organizationId,
						request.log,
					)
				: null;
			if (!storedSecret || !timingSafeSecretEqual(providedSecret.trim(), storedSecret)) {
				return reply.code(401).send({
					error: "UnauthorizedWebhook",
					message: "Неверный секрет MAX вебхука.",
				});
			}
			return;
		}
		if (getRequestIdentity(request).role === "doctor") {
			reply.code(403).send({
				error: "DoctorsNotAllowed",
				protectedArea: "non-doctor mutation",
				message:
					"Врачам это действие в программе клиники закрыто. " +
					"Попросите администратора ресепшена, управляющего или владельца клиники выполнить его.",
			});
			return reply;
		}
	});

	/**
	 * GET /api/max/settings
	 * Returns the MAX bot config. Raw API token never returned.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/max/settings",
		permission: { anyOf: ["communications.read", "settings.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId, request, reply }) => {
			const [config] = await tx
				.select()
				.from(denteMaxBotConfigs)
				.where(eq(denteMaxBotConfigs.organizationId, organizationId))
				.limit(1);

			if (!config) {
				return reply.code(404).send({
					error: "MaxConfigNotFound",
					message: "MAX-бот не настроен для этой организации.",
				});
			}

			return {
				id: config.id,
				organizationId: config.organizationId,
				botId: config.botId ?? null,
				hasToken: Boolean(config.tokenSecretRef),
				webhookUrl: config.webhookUrl ?? null,
				enabledFeatures: parseJsonSafe(
					config.enabledFeaturesJson,
					maxEnabledFeaturesSchema,
					[],
					request.log,
				),
				staffRouting: parseJsonSafe(
					config.staffRoutingJson,
					maxStaffRoutingSchema,
					{
						defaultUserId: null,
						rules: [],
					},
					request.log,
				),
				isActive: config.isActive,
				updatedAt: (config.updatedAt ?? new Date()).toISOString(),
			};
		},
	});

	/**
	 * PUT /api/max/settings
	 * Creates or updates the MAX bot config.
	 */
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/max/settings",
		permission: { anyOf: ["communications.write", "settings.write"] },
		authOptions: {
			allowAdminSecretBypass: true,
			requireStaffToken: true,
		},
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsed = updateMaxConfigSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "MaxConfigValidationError",
					message: "Проверьте параметры настройки MAX.",
				});
			}

			const input = parsed.data;
			const now = new Date();

			const [existing] = await tx
				.select({ id: denteMaxBotConfigs.id })
				.from(denteMaxBotConfigs)
				.where(eq(denteMaxBotConfigs.organizationId, organizationId))
				.orderBy(asc(denteMaxBotConfigs.id))
				.for("update")
				.limit(1);

			if (existing) {
				const updateValues: Partial<typeof denteMaxBotConfigs.$inferInsert> = {
					updatedAt: now,
				};

				if (input.botId !== undefined) updateValues.botId = input.botId;
				if (input.apiToken) {
					const encToken = OmnichannelTokenVault.isEncrypted(input.apiToken)
						? input.apiToken
						: OmnichannelTokenVault.encrypt(input.apiToken, organizationId);
					updateValues.maxBotToken = encToken;
					updateValues.tokenSecretRef = encToken;
				}
				if (input.webhookUrl !== undefined) updateValues.webhookUrl = input.webhookUrl;
				if (input.enabledFeatures !== undefined) {
					updateValues.enabledFeaturesJson = JSON.stringify(input.enabledFeatures);
				}
				if (input.staffRouting !== undefined) {
					updateValues.staffRoutingJson = JSON.stringify(input.staffRouting);
				}
				if (input.isActive !== undefined) {
					updateValues.isActive = input.isActive;
					updateValues.isEnabled = input.isActive;
				}

				await tx
					.update(denteMaxBotConfigs)
					.set(updateValues)
					.where(eq(denteMaxBotConfigs.organizationId, organizationId));
			} else {
				const encToken = input.apiToken
					? OmnichannelTokenVault.isEncrypted(input.apiToken)
						? input.apiToken
						: OmnichannelTokenVault.encrypt(input.apiToken, organizationId)
					: null;

				await tx.insert(denteMaxBotConfigs).values({
					organizationId,
					botId: input.botId ?? null,
					maxBotToken: encToken,
					tokenSecretRef: encToken,
					webhookUrl: input.webhookUrl ?? null,
					enabledFeaturesJson: JSON.stringify(input.enabledFeatures ?? []),
					staffRoutingJson: JSON.stringify(
						input.staffRouting ?? { defaultUserId: null, rules: [] },
					),
					isActive: input.isActive ?? false,
					isEnabled: input.isActive ?? false,
				});
			}

			return reply.code(200).send({ ok: true });
		},
	});

	/**
	 * GET /api/max/status
	 * Returns whether MAX bot config is present and active.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/max/status",
		permission: { anyOf: ["communications.read", "settings.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId }) => {
			const [config] = await tx
				.select()
				.from(denteMaxBotConfigs)
				.where(eq(denteMaxBotConfigs.organizationId, organizationId))
				.limit(1);

			if (!config?.botId || (!config.tokenSecretRef && !config.maxBotToken)) {
				return {
					channel: "max",
					connected: false,
					detail:
						"MAX не настроен: нужны Bot ID и API Token из панели business.max.ru.",
				};
			}

			return {
				channel: "max",
				connected: config.isActive,
				detail: config.isActive
					? `MAX-бот ${config.botId} настроен.`
					: "MAX-бот неактивен.",
			};
		},
	});

	async function processMaxInboundEvent(
		body: Record<string, unknown>,
		botIdHeader: string,
		request: FastifyRequest,
	): Promise<string | null> {
		const payloadRaw = body.payload;
		if (!isPlainRecord(payloadRaw)) {
			return null;
		}
		const payload = payloadRaw;

		const chat = isPlainRecord(payload.chat) ? payload.chat : undefined;
		const textValue = payload.text;
		const text = typeof textValue === "string" ? textValue : null;
		const chatId = typeof chat?.chatId === "string" ? chat.chatId : "unknown";

		const freshness = checkWebhookTimestampFreshness(
			payload.timestamp ?? body.timestamp,
			300,
		);
		if (!freshness.fresh) {
			request.log.warn(
				{ msgTsSec: freshness.msgTsSec, nowSec: freshness.nowSec },
				"MAX webhook timestamp drift > 300s, skipping ingestion",
			);
			return null;
		}

		const msgIdRaw =
			payload.msgId ??
			payload.msg_id ??
			payload.messageId ??
			body.msgId ??
			body.eventId ??
			body.event_id;
		const msgId =
			typeof msgIdRaw === "string" || typeof msgIdRaw === "number"
				? String(msgIdRaw).trim()
				: null;

		const botResolution = await resolveMaxBotOrganizationId(botIdHeader);
		if (botResolution.status === "ambiguous") {
			request.log.error(
				{ botId: botIdHeader },
				"MAX webhook skipped: ambiguous botId configured across multiple organizations",
			);
			return null;
		}
		if (botResolution.status !== "found") return null;

		const inboundOrganizationId = botResolution.organizationId;
		await withTenantWriteCtx(inboundOrganizationId, async (tx) => {
			const { isReplay } = await persistInboundWebhookEventIfNew(tx, {
				organizationId: inboundOrganizationId,
				channel: "max",
				externalId: msgId,
				externalChatId: chatId,
				messageText: text,
				rawPayload: body,
			});
			if (isReplay) {
				request.log.info(
					{ msgId, inboundOrganizationId },
					"MAX message already ingested (replay skipped)",
				);
			}
		});
		return inboundOrganizationId;
	}

	/**
	 * POST /api/max/webhook
	 * Receives inbound events from MAX messenger platform.
	 * Always responds 200 immediately.
	 */
	// door-validation: none — Входящий вебхук MAX Messenger с динамической сигнатурой и асинхронной обработкой событий
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/max/webhook",
		handler: async ({ request, reply }) => {
			if (!request.body || typeof request.body !== "object") {
				return reply.code(200).send({ ok: true });
			}

			const parsedQuery = maxBotIdQuerySchema.safeParse(request.query);
			const botIdRaw =
				request.headers["x-max-bot-id"] ??
				(parsedQuery.success ? parsedQuery.data.botId : undefined);
			const botIdHeader = Array.isArray(botIdRaw) ? botIdRaw[0] : botIdRaw;

			if (!botIdHeader) return reply.code(400).send({ ok: false, error: "BotIdRequired" });

			const rawEvents: unknown[] = Array.isArray(request.body)
				? request.body
				: [request.body];

			const persistedOrgIds = new Set<string>();
			let failedCount = 0;
			for (const rawItem of rawEvents) {
				const parsedItem = maxInboundEventSchema.safeParse(rawItem);
				if (parsedItem.success && !Array.isArray(rawItem)) {
					try {
						const persistedOrgId = await processMaxInboundEvent(
							parsedItem.data,
							botIdHeader,
							request,
						);
						if (persistedOrgId) {
							persistedOrgIds.add(persistedOrgId);
						}
					} catch (err) {
						failedCount += 1;
						request.log.warn(
							{ err: safeLogError(err), botIdHeader },
							"MAX webhook item processing failed",
						);
					}
				}
			}

			if (failedCount > 0 && persistedOrgIds.size === 0) {
				return reply.code(500).send({ ok: false, error: "MaxPersistenceError" });
			}

			reply.code(200).send({ ok: true });

			for (const organizationId of persistedOrgIds) {
				void processInboundEvents({ organizationId }).catch((err) =>
					request.log.error({ err: safeLogError(err) }, "[Dente] MAX inbound ingestion error"),
				);
			}
		},
	});

	/**
	 * POST /api/max/send
	 * Sends an outbound VK Max message to a patient (HTTP outside PG TX).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/max/send",
		permission: { anyOf: ["communications.write", "settings.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ organizationId: orgId, runReadTx, request, reply }) => {
			const rawIdemKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
			const idempotencyKey =
				typeof rawIdemKey === "string" && rawIdemKey.trim()
					? rawIdemKey.trim()
					: Array.isArray(rawIdemKey) && typeof rawIdemKey[0] === "string" && rawIdemKey[0].trim()
						? rawIdemKey[0].trim()
						: null;
			if (
				idempotencyKey &&
				!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)
			) {
				return reply.code(400).send({
					error: "InvalidIdempotencyKey",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsed = maxSendBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Укажите ID пациента и текст сообщения.",
				});
			}

			const { patientId, message } = parsed.data;

			const preflight = await runReadTx(async (tx) => {
				if (idempotencyKey) {
					const [existingEvent] = await tx
						.select()
						.from(communicationEvents)
						.where(
							and(
								eq(communicationEvents.organizationId, orgId),
								eq(communicationEvents.idempotencyKey, idempotencyKey),
							),
						)
						.limit(1);
					if (existingEvent) {
						return { kind: "replay" as const, event: existingEvent };
					}
				}
				const [patient] = await tx
					.select()
					.from(patients)
					.where(
						and(eq(patients.id, patientId), eq(patients.organizationId, orgId)),
					)
					.limit(1);
				if (!patient) return { kind: "no_patient" as const };

				const [config] = await tx
					.select()
					.from(denteMaxBotConfigs)
					.where(eq(denteMaxBotConfigs.organizationId, orgId))
					.limit(1);
				return { kind: "ok" as const, config: config ?? null };
			});

			if (preflight.kind === "replay") {
				reply.header("idempotency-replayed", "true");
				return reply.send({
					ok: preflight.event.status === "sent",
					replayed: true,
					event: preflight.event,
				});
			}

			if (preflight.kind === "no_patient") {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}

			const config = preflight.config;
			if (!config?.isActive) {
				return reply.code(400).send({
					error: "MaxInactive",
					message: "Интеграция VK Max неактивна или не настроена.",
				});
			}

			const rawStoredToken = config.maxBotToken || config.tokenSecretRef;
			if (!rawStoredToken) {
				return reply.code(400).send({
					error: "MaxTokenMissing",
					message: "В конфигурации MAX не указан токен бота.",
				});
			}

			const botToken = resolveDecryptedWebhookSecret(rawStoredToken, orgId, request.log);
			if (!botToken) {
				return reply.code(400).send({
					error: "MaxTokenInvalid",
					message: "Не удалось расшифровать токен бота MAX.",
				});
			}

			const { address: recipientAddress, reason: addressReason } =
				await resolveRecipientAddress(orgId, "max", patientId);

			if (!recipientAddress) {
				return reply.code(422).send({
					error: "RecipientUnavailable",
					message:
						addressReason ||
						"У пациента нет переписки в MAX: отправить первым может только бот, которому пациент уже написал.",
				});
			}

			// Исходящий HTTP строго вне транзакции PostgreSQL
			const sendResult = await sendMaxTextMessage({
				botToken,
				recipient: { kind: "chat", id: recipientAddress },
				text: message,
			});

			const event = await withTenantWriteCtx(orgId, async (tx) => {
				const [inserted] = await tx
					.insert(communicationEvents)
					.values({
						organizationId: orgId,
						patientId,
						channel: "max",
						direction: "outbound",
						status: sendResult.ok ? "sent" : "failed",
						message,
						idempotencyKey,
					})
					.returning();

				if (sendResult.ok && inserted) {
					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(orgId, {
							type: "INBOX_NEW_MESSAGE",
							payload: { patientId, event: inserted },
						});
					});
				}

				return inserted;
			});

			if (!sendResult.ok) {
				return reply.code(502).send({
					ok: false,
					error: "MaxDeliveryFailed",
					message: sendResult.errorMessage,
					event,
				});
			}

			return reply.send({
				ok: true,
				providerMessageId: sendResult.providerMessageId,
				event,
			});
		},
	});
}

void patients;
