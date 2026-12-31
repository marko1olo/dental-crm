/**
 * whatsappModules/connectionHubRoutes.ts — Connection Hub, QR Auth & WABA Routes.
 *
 * Manages QR-code pairing sessions and Meta Graph API WABA credentials.
 * Legacy GET/PUT /api/whatsapp/settings and GET /api/whatsapp/status were removed via 2FP:
 * WABA UI uses /api/whatsapp/waba/* + /api/whatsapp/qr/session/*, and GreenAPI uses /api/bots/configs.
 */

import type { FastifyInstance } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { resolveSafePublicOrigin } from "../../lib/publicOrigin.js";
import {
	WHATSAPP_CLOUD_API_PROVIDER,
	resolveWabaAccessToken,
	selectWhatsappBotConfigInTx,
} from "../../services/messaging/whatsappBotConfigSelector.js";
import { WhatsappConnectionHubService } from "../../services/messaging/whatsappConnectionHub.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	qrSessionStartSchema,
	wabaConnectSchema,
	wabaTestSchema,
} from "./types.js";

const WA_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const WA_WRITE_AUTH = {
	requireStaffToken: true,
} as const;

/**
 * Registers WhatsApp connection hub, QR pairing, and WABA Cloud API routes.
 */
export async function registerConnectionHubRoutes(
	app: FastifyInstance,
): Promise<void> {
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

			// Если параметры не переданы в теле, берем сохраненные параметры Cloud API (WABA) из базы
			if (!phoneNumberId || !accessToken) {
				const config = await runReadTx((tx) =>
					selectWhatsappBotConfigInTx(tx, orgId, WHATSAPP_CLOUD_API_PROVIDER),
				);
				const storedAccessToken = config
					? resolveWabaAccessToken(config)
					: null;

				if (!config?.phoneNumberId?.trim() || !storedAccessToken) {
					reply.code(400);
					return {
						ok: false,
						error: "WabaNotConfigured",
						message:
							"Не заданы Phone Number ID и Access Token. Сначала укажите параметры подключения.",
					};
				}

				phoneNumberId = config.phoneNumberId.trim();
				accessToken = storedAccessToken;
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
			const origin = resolveSafePublicOrigin(request, {
				envKeys: [
					"DENTE_PUBLIC_ORIGIN",
					"PUBLIC_APP_ORIGIN",
					"PUBLIC_APP_URL",
					"APP_URL",
				],
				logger: request.log,
			});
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
