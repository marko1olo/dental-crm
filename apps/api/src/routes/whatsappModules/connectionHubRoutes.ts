/**
 * whatsappModules/connectionHubRoutes.ts — Connection Hub, QR Auth, WABA & Settings Routes.
 *
 * Manages WhatsApp bot configuration, AES-256 token encryption via OmnichannelTokenVault,
 * QR-code pairing sessions, and Meta Graph API WABA credentials.
 */

import { createHash } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { denteWhatsappBotConfigs } from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { WhatsappConnectionHubService } from "../../services/messaging/whatsappConnectionHub.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	qrSessionStartSchema,
	updateWhatsappConfigSchema,
	wabaConnectSchema,
	wabaTestSchema,
} from "./types.js";

const WA_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
} as const;

const WA_WRITE_AUTH = {
	requireStaffToken: true,
} as const;

export function maskToken(raw: string): string {
	return createHash("sha256").update(raw).digest("hex").slice(0, 12);
}

const waEnabledFeaturesSchema = z.array(z.string());

const waStaffRoutingSchema = z
	.object({
		defaultUserId: z.string().nullable().optional().transform((v) => v ?? null),
		rules: z.array(z.unknown()).optional().transform((v) => v ?? []),
	})
	.passthrough();

export function parseJsonSafe<T>(
	value: unknown,
	schema: z.ZodType<T>,
	fallback: T,
	logger?: { error: (obj: unknown, msg?: string) => void },
): T {
	if (value === null || value === undefined) {
		return fallback;
	}
	if (typeof value === "object") {
		const validated = schema.safeParse(value);
		return validated.success ? validated.data : fallback;
	}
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
	return fallback;
}

function encryptOrValidateTenantSecret(
	raw: string,
	orgId: string,
	logger: { warn: (obj: unknown, msg: string) => void },
): string | null {
	if (OmnichannelTokenVault.isEncrypted(raw)) {
		try {
			const decrypted = OmnichannelTokenVault.decrypt(raw, orgId);
			return decrypted ? raw : null;
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), orgId },
				"Rejected foreign or invalid encrypted WhatsApp secret",
			);
			return null;
		}
	}
	return OmnichannelTokenVault.encrypt(raw, orgId);
}

/**
 * Registers WhatsApp connection hub, QR pairing, WABA Cloud API, and settings routes.
 */
export async function registerConnectionHubRoutes(
	app: FastifyInstance,
): Promise<void> {
	/**
	 * GET /api/whatsapp/settings
	 * Returns the WhatsApp bot config. Raw token never returned.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/whatsapp/settings",
		permission: { anyOf: ["settings.read", "communications.read"] },
		authOptions: WA_READ_AUTH,
		handler: async ({ tx, organizationId: orgId, request }) => {
			const [config] = await tx
				.select()
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, orgId))
				.limit(1);

			if (!config) {
				return {
					configured: false,
					id: null,
					organizationId: orgId,
					phoneNumberId: null,
					hasToken: false,
					webhookVerifyToken: null,
					enabledFeatures: [],
					staffRouting: {
						defaultUserId: null,
						rules: [],
					},
					isActive: false,
					updatedAt: null,
				};
			}

			return {
				configured: true,
				id: config.id,
				organizationId: config.organizationId,
				phoneNumberId: config.phoneNumberId ?? null,
				hasToken: Boolean(config.tokenSecretRef),
				webhookVerifyToken: config.webhookVerifyToken ?? null,
				enabledFeatures: parseJsonSafe(
					config.enabledFeaturesJson,
					waEnabledFeaturesSchema,
					[],
					request.log,
				),
				staffRouting: parseJsonSafe(
					config.staffRoutingJson,
					waStaffRoutingSchema,
					{
						defaultUserId: null,
						rules: [],
					},
					request.log,
				),
				isActive: config.isActive,
				updatedAt: (config.updatedAt ?? config.createdAt).toISOString(),
			};
		},
	});

	/**
	 * PUT /api/whatsapp/settings
	 * Creates or updates the WhatsApp bot config.
	 * If accessToken is provided, it is hashed and stored as tokenSecretRef.
	 */
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/whatsapp/settings",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: WA_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = updateWhatsappConfigSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "WhatsappConfigValidationError",
					message: "Проверьте параметры настройки WhatsApp.",
				};
			}

			const input = parsed.data;
			const now = new Date();

			let encryptedToken: string | null = null;
			if (input.accessToken) {
				encryptedToken = encryptOrValidateTenantSecret(input.accessToken, orgId, request.log);
				if (!encryptedToken) {
					reply.code(400);
					return {
						error: "InvalidEncryptedSecret",
						message: "Переданный шифротекст accessToken не принадлежит текущей организации.",
					};
				}
			}

			let encryptedGreenToken: string | null = null;
			if (input.greenApiToken) {
				encryptedGreenToken = encryptOrValidateTenantSecret(input.greenApiToken, orgId, request.log);
				if (!encryptedGreenToken) {
					reply.code(400);
					return {
						error: "InvalidEncryptedSecret",
						message: "Переданный шифротекст greenApiToken не принадлежит текущей организации.",
					};
				}
			}

			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', 'whatsapp_settings', ${orgId}::text)))`,
			);

			const [existing] = await tx
				.select({ id: denteWhatsappBotConfigs.id })
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, orgId))
				.orderBy(asc(denteWhatsappBotConfigs.id))
				.limit(1)
				.for("update");

			if (existing) {
				const updateValues: Partial<typeof denteWhatsappBotConfigs.$inferInsert> =
					{ updatedAt: now };

				if (input.phoneNumberId !== undefined)
					updateValues.phoneNumberId = input.phoneNumberId;
				if (encryptedToken) {
					updateValues.accessToken = encryptedToken;
					updateValues.tokenSecretRef = encryptedToken;
				}
				if (encryptedGreenToken) {
					updateValues.greenApiToken = encryptedGreenToken;
				}
				if (input.provider !== undefined) {
					updateValues.provider = input.provider;
				}
				if (input.greenApiInstanceId !== undefined) {
					updateValues.greenApiInstanceId = input.greenApiInstanceId;
				}
				if (input.webhookVerifyToken !== undefined)
					updateValues.webhookVerifyToken = input.webhookVerifyToken;
				if (input.enabledFeatures !== undefined)
					updateValues.enabledFeaturesJson = JSON.stringify(
						input.enabledFeatures,
					);
				if (input.staffRouting !== undefined)
					updateValues.staffRoutingJson = JSON.stringify(input.staffRouting);
				if (input.isActive !== undefined) updateValues.isActive = input.isActive;

				await tx
					.update(denteWhatsappBotConfigs)
					.set(updateValues)
					.where(eq(denteWhatsappBotConfigs.id, existing.id));
			} else {
				await tx.insert(denteWhatsappBotConfigs).values({
					organizationId: orgId,
					phoneNumberId: input.phoneNumberId ?? null,
					provider: input.provider ?? "cloud_api",
					greenApiInstanceId: input.greenApiInstanceId ?? null,
					greenApiToken: encryptedGreenToken,
					accessToken: encryptedToken,
					tokenSecretRef: encryptedToken,
					webhookVerifyToken: input.webhookVerifyToken ?? null,
					enabledFeaturesJson: JSON.stringify(input.enabledFeatures ?? []),
					staffRoutingJson: JSON.stringify(
						input.staffRouting ?? { defaultUserId: null, rules: [] },
					),
					isActive: input.isActive ?? false,
				});
			}

			reply.code(200);
			return { ok: true };
		},
	});

	/**
	 * GET /api/whatsapp/status
	 * Checks whether the bot config is present and active.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/whatsapp/status",
		permission: { anyOf: ["settings.read", "communications.read"] },
		authOptions: WA_READ_AUTH,
		handler: async ({ tx, organizationId: orgId }) => {
			const [config] = await tx
				.select()
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, orgId))
				.limit(1);

			if (!config?.phoneNumberId || !config.tokenSecretRef) {
				return {
					channel: "whatsapp",
					connected: false,
					detail: "WhatsApp не настроен: нужны Phone Number ID и Access Token.",
				};
			}

			return {
				channel: "whatsapp",
				connected: config.isActive,
				detail: config.isActive
					? `Phone Number ID ${config.phoneNumberId} настроен.`
					: "WhatsApp-бот неактивен.",
			};
		},
	});

	/**
	 * =========================================================================
	 * WhatsApp QR Hub: Подключение рабочего номера клиники через QR-код
	 * =========================================================================
	 */

	/**
	 * POST /api/whatsapp/qr/session/start
	 * Инициализация или перезапуск сессии привязки рабочего номера через QR или Pairing Code.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/whatsapp/qr/session/start",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: WA_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ organizationId: orgId, request, reply }) => {
			const parsed = qrSessionStartSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				reply.code(400);
				return {
					ok: false,
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры запуска QR-сессии.",
				};
			}
			const input = parsed.data;

			const session = WhatsappConnectionHubService.startQrSession({
				organizationId: orgId,
				...(input.phone ? { pairingPhone: input.phone } : {}),
				...(input.forceRefresh !== undefined
					? { forceRefresh: input.forceRefresh }
					: {}),
			});

			if (session.status === "not_configured") {
				reply.code(503);
				return {
					ok: false,
					error: session.errorCode || "WHATSAPP_QR_GATEWAY_NOT_CONFIGURED",
					status: session.status,
					message:
						session.notConfiguredReason ||
						"Шлюз привязки WhatsApp по QR-коду не подключен.",
					qrPayload: null,
					qrSvg: null,
					qrDataUrl: null,
					pairingCode: null,
					pairingPhone: session.pairingPhone,
					expiresInSeconds: 0,
					expiresAt: null,
				};
			}

			const now = Date.now();
			const secondsLeft = Math.max(
				0,
				Math.ceil((session.expiresAt - now) / 1000),
			);

			return {
				ok: true,
				sessionId: session.sessionId,
				status: session.status,
				qrPayload: session.qrPayload,
				qrSvg: session.qrSvg,
				qrDataUrl: session.qrDataUrl,
				pairingCode: session.pairingCode,
				pairingPhone: session.pairingPhone,
				expiresInSeconds: secondsLeft,
				expiresAt: session.expiresAt > 0 ? new Date(session.expiresAt).toISOString() : null,
			};
		},
	});

	/**
	 * GET /api/whatsapp/qr/session/status
	 * Получение статуса привязки QR-кода и времени до экспирации.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/whatsapp/qr/session/status",
		permission: { anyOf: ["settings.read", "communications.read"] },
		authOptions: WA_READ_AUTH,
		handler: async ({ organizationId: orgId }) => {
			const status = WhatsappConnectionHubService.getQrSessionStatus(orgId);

			return {
				ok: true,
				...status,
			};
		},
	});

	/**
	 * POST /api/whatsapp/qr/session/disconnect
	 * Отвязка рабочего номера клиники.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/whatsapp/qr/session/disconnect",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: WA_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ organizationId: orgId }) => {
			WhatsappConnectionHubService.disconnectQrSession(orgId);

			return {
				ok: true,
				status: "disconnected",
				message: "Устройство отвязано от клиники.",
			};
		},
	});

	/**
	 * =========================================================================
	 * WhatsApp Business Cloud API (WABA): Официальная интеграция Meta
	 * =========================================================================
	 */

	/**
	 * POST /api/whatsapp/waba/connect
	 * Сохранение Phone Number ID, WABA ID, Access Token и Webhook Verify Token.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/whatsapp/waba/connect",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: WA_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = wabaConnectSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "WabaValidationError",
					message:
						parsed.error.issues[0]?.message ||
						"Проверьте параметры подключения WABA",
				};
			}

			const result = await WhatsappConnectionHubService.connectWaba(
				{
					organizationId: orgId,
					phoneNumberId: parsed.data.phoneNumberId,
					accessToken: parsed.data.accessToken,
					...(parsed.data.wabaAccountId
						? { wabaAccountId: parsed.data.wabaAccountId }
						: {}),
					...(parsed.data.webhookVerifyToken
						? { webhookVerifyToken: parsed.data.webhookVerifyToken }
						: {}),
				},
				tx,
			);

			return {
				ok: true,
				connected: true,
				id: result.id,
				message: "Параметры WhatsApp Business Cloud API сохранены.",
			};
		},
	});

	/**
	 * POST /api/whatsapp/waba/test
	 * Проверка связи с Meta Graph API.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/whatsapp/waba/test",
		permission: { anyOf: ["settings.write", "communications.write"] },
		authOptions: WA_WRITE_AUTH,
		handler: async ({ organizationId: orgId, request, reply, runReadTx }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				};
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsed = wabaTestSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				reply.code(400);
				return {
					ok: false,
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры проверки WABA.",
				};
			}
			let phoneNumberId = parsed.data.phoneNumberId;
			let accessToken = parsed.data.accessToken;

			// Если параметры не переданы в теле, берем сохраненные из базы
			if (!phoneNumberId || !accessToken) {
				const config = await runReadTx(async (tx) => {
					const [row] = await tx
						.select()
						.from(denteWhatsappBotConfigs)
						.where(eq(denteWhatsappBotConfigs.organizationId, orgId))
						.limit(1);
					return row ?? null;
				});

				if (!config?.phoneNumberId || !config.tokenSecretRef) {
					reply.code(400);
					return {
						ok: false,
						error: "WabaNotConfigured",
						message:
							"Не заданы Phone Number ID и Access Token. Сначала укажите параметры подключения.",
					};
				}

				phoneNumberId = config.phoneNumberId;
				accessToken = config.tokenSecretRef;
			}

			const testResult = await WhatsappConnectionHubService.testWabaConnection({
				phoneNumberId,
				accessToken,
				organizationId: orgId,
			});

			if (!testResult.ok) {
				reply.code(400);
				return {
					ok: false,
					error: "WabaConnectionFailed",
					errorCode: testResult.errorCode,
					message:
						testResult.errorMessage ||
						"Ошибка проверки связи с Meta Graph API",
				};
			}

			return {
				ok: true,
				verifiedName: testResult.verifiedName,
				displayPhoneNumber: testResult.displayPhoneNumber,
				qualityRating: testResult.qualityRating,
				codeVerificationStatus: testResult.codeVerificationStatus,
				message: "Связь с Meta Graph API подтверждена",
			};
		},
	});

	/**
	 * GET /api/whatsapp/waba/status
	 * Текущий статус подписки на вебхуки и подключения WABA.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/whatsapp/waba/status",
		permission: { anyOf: ["settings.read", "communications.read"] },
		authOptions: WA_READ_AUTH,
		handler: async ({ tx, organizationId: orgId, request }) => {
			const origin = `${request.protocol}://${request.hostname}`;
			const status = await WhatsappConnectionHubService.getWabaStatus(
				orgId,
				origin,
				tx,
			);

			return {
				ok: true,
				...status,
			};
		},
	});
}
