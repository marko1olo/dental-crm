/**
 * whatsappConnectionHub.ts
 *
 * Сервис управления подключениями WhatsApp:
 * 1. Рабочий номер клиники по QR-коду (WhatsApp Web / Multi-Device session & Pairing Code).
 * 2. Официальный WhatsApp Business Cloud API (Meta Graph API, WABA Account ID, Phone Number ID).
 */

import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { denteWhatsappBotConfigs } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { parseHttpBaseUrl, parseHttpOrigin } from "../../lib/publicOrigin.js";
import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseResponseJsonSafe,
} from "../../lib/safeHttpJson.js";
import { OmnichannelTokenVault } from "../bots/OmnichannelTokenVault.js";
import {
	WHATSAPP_CLOUD_API_PROVIDER,
	hasValidWabaCredentials,
	resolveWabaAccessToken,
	selectWhatsappBotConfigInTx,
} from "./whatsappBotConfigSelector.js";

const logger = createApiLogger("whatsappConnectionHub");

const WABA_PUBLIC_ORIGIN_ENV_KEYS = [
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
] as const;
const WABA_PUBLIC_BASE_URL_ENV_KEYS = [
	"PUBLIC_APP_URL",
	"APP_URL",
] as const;

function resolveValidatedWabaBaseUrl(serverOrigin?: string | null): string {
	const explicitRaw = serverOrigin?.trim();
	if (explicitRaw) {
		const parsedExplicit = parseHttpBaseUrl(explicitRaw);
		if (parsedExplicit) return parsedExplicit.baseUrl;
		logger.warn(
			{ source: "serverOrigin" },
			"[whatsappConnectionHub] Invalid or unsafe serverOrigin ignored",
		);
	}
	for (const envKey of WABA_PUBLIC_ORIGIN_ENV_KEYS) {
		const rawVal = process.env[envKey]?.trim();
		if (!rawVal) continue;
		const parsedOrigin = parseHttpOrigin(rawVal, { requireNoPath: true });
		if (parsedOrigin) return parsedOrigin;
		logger.warn(
			{ envKey },
			"[whatsappConnectionHub] Invalid or unsafe public origin env value ignored",
		);
	}
	for (const envKey of WABA_PUBLIC_BASE_URL_ENV_KEYS) {
		const rawVal = process.env[envKey]?.trim();
		if (!rawVal) continue;
		const parsedBase = parseHttpBaseUrl(rawVal);
		if (parsedBase) return parsedBase.baseUrl;
		logger.warn(
			{ envKey },
			"[whatsappConnectionHub] Invalid or unsafe public app URL env value ignored",
		);
	}
	return "";
}

// Meta Graph API v25.0 (matches whatsappTransport.ts; v21.0 sunsets 2027-01-21).
// Docs: https://developers.facebook.com/docs/graph-api/changelog/versions
export const WHATSAPP_GRAPH_API_VERSION = "v25.0";

export type WhatsappQrStatus =
	| "not_configured"
	| "qr_ready"
	| "scanned"
	| "authenticated"
	| "disconnected"
	| "expired";

export interface WhatsappQrSession {
	organizationId: string;
	sessionId: string;
	status: WhatsappQrStatus;
	qrPayload: string;
	qrSvg: string;
	qrDataUrl: string;
	pairingCode: string;
	pairingPhone: string | null;
	expiresAt: number;
	connectedPhone: string | null;
	connectedAt: string | null;
	deviceModel: string | null;
	lastScannedAt: string | null;
	errorCode?: string | null;
	notConfiguredReason?: string | null;
}

export interface WabaConnectionInput {
	organizationId: string;
	phoneNumberId: string;
	wabaAccountId?: string | null;
	accessToken: string;
	webhookVerifyToken?: string | null;
}

export interface WabaTestResult {
	ok: boolean;
	verifiedName?: string | null;
	displayPhoneNumber?: string | null;
	qualityRating?: string | null;
	codeVerificationStatus?: string | null;
	errorMessage?: string | null;
	errorCode?: number | null;
}

export interface WabaStatusResult {
	connected: boolean;
	phoneNumberId: string | null;
	wabaAccountId: string | null;
	hasToken: boolean;
	webhookVerifyToken: string | null;
	webhookUrl: string;
	isActive: boolean;
	detail: string;
	updatedAt: string | null;
}

// Ограниченное хранилище активных QR-сессий (LRU + TTL для неавторизованных сессий)
const WA_QR_SESSION_TTL_MS = 10 * 60 * 1000;
const activeQrSessions = new BoundedTtlMap<string, WhatsappQrSession>({
	maxEntries: 500,
	ttlMs: WA_QR_SESSION_TTL_MS,
});

/**
 * Генерирует 8-значный код привязки Pairing Code (формат `XXXX-XXXX`).
 * Использует алфавит без неоднозначных символов (без O, 0, I, 1).
 */
export function generatePairingCode(): string {
	const charset = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
	const bytes = randomBytes(8);
	let code = "";
	for (let i = 0; i < 8; i++) {
		const b = bytes[i] ?? 0;
		code += charset[b % charset.length] ?? "A";
		if (i === 3) code += "-";
	}
	return code;
}

/**
 * Менеджер подключения WhatsApp Hub
 */
export class WhatsappConnectionHubService {
	/**
	 * Запуск или обновление сессии QR-кода привязки устройства.
	 */
	static startQrSession(params: {
		organizationId: string;
		pairingPhone?: string | null;
		forceRefresh?: boolean;
	}): WhatsappQrSession {
		const { organizationId, pairingPhone, forceRefresh } = params;
		const existing = activeQrSessions.get(organizationId);
		const now = Date.now();

		// Если сессия уже авторизована и не запрошен принудительный сброс — сохраняем статус
		if (existing && existing.status === "authenticated" && !forceRefresh) {
			return existing;
		}

		// Если сессия активна и не истекла (и не forceRefresh), возвращаем текущую
		if (existing && existing.status === "qr_ready" && existing.expiresAt > now && !forceRefresh) {
			return existing;
		}

		// Локальный несканируемый SHA-256 QR запрещён: без реального QR-шлюза возвращаем честный статус not_configured.
		const session: WhatsappQrSession = {
			organizationId,
			sessionId: `wa_qr_${organizationId}_not_configured`,
			status: "not_configured",
			qrPayload: "",
			qrSvg: "",
			qrDataUrl: "",
			pairingCode: "",
			pairingPhone: pairingPhone?.trim() || null,
			expiresAt: 0,
			connectedPhone: null,
			connectedAt: null,
			deviceModel: null,
			lastScannedAt: null,
			errorCode: "WHATSAPP_QR_GATEWAY_NOT_CONFIGURED",
			notConfiguredReason:
				"Шлюз привязки WhatsApp по QR-коду не подключен. Для работы с сообщениями подключите Wazzup24, Green-API или официальный WhatsApp Business Cloud API.",
		};
		activeQrSessions.set(organizationId, session);
		return session;
	}

	/**
	 * Получение текущего статуса QR-сессии организации.
	 */
	static getQrSessionStatus(organizationId: string): {
		status: WhatsappQrStatus;
		qrDataUrl: string | null;
		qrSvg: string | null;
		pairingCode: string | null;
		pairingPhone: string | null;
		secondsLeft: number;
		connectedPhone: string | null;
		connectedAt: string | null;
		deviceModel: string | null;
		sessionId: string | null;
	} {
		const session = activeQrSessions.get(organizationId);
		const now = Date.now();

		if (!session) {
			return {
				status: "disconnected",
				qrDataUrl: null,
				qrSvg: null,
				pairingCode: null,
				pairingPhone: null,
				secondsLeft: 0,
				connectedPhone: null,
				connectedAt: null,
				deviceModel: null,
				sessionId: null,
			};
		}

		if (session.status === "authenticated") {
			// Продлеваем удержание активной авторизованной сессии в кэше
			activeQrSessions.set(organizationId, session, 24 * 60 * 60 * 1000);
			return {
				status: "authenticated",
				qrDataUrl: null,
				qrSvg: null,
				pairingCode: null,
				pairingPhone: session.pairingPhone,
				secondsLeft: 0,
				connectedPhone: session.connectedPhone,
				connectedAt: session.connectedAt,
				deviceModel: session.deviceModel,
				sessionId: session.sessionId,
			};
		}

		const secondsLeft = Math.max(0, Math.ceil((session.expiresAt - now) / 1000));
		const isExpired = secondsLeft <= 0 && session.status === "qr_ready";

		return {
			status: isExpired ? "expired" : session.status,
			qrDataUrl: session.qrDataUrl || null,
			qrSvg: session.qrSvg || null,
			pairingCode: session.pairingCode || null,
			pairingPhone: session.pairingPhone,
			secondsLeft,
			connectedPhone: session.connectedPhone,
			connectedAt: session.connectedAt,
			deviceModel: session.deviceModel,
			sessionId: session.sessionId,
		};
	}

	/**
	 * Отвязка устройства и завершение сессии.
	 */
	static disconnectQrSession(organizationId: string): boolean {
		const session = activeQrSessions.get(organizationId);
		if (!session) return false;
		session.status = "disconnected";
		session.connectedPhone = null;
		session.connectedAt = null;
		session.deviceModel = null;
		activeQrSessions.delete(organizationId);
		return true;
	}

	/**
	 * Подключение WhatsApp Business Cloud API (WABA).
	 * Сохраняет Phone Number ID, WABA Account ID, Access Token (зашифрованный) и Webhook Token.
	 */
	static async connectWaba(
		input: WabaConnectionInput,
		existingTx?: TenantDb,
	): Promise<{ ok: boolean; id: string }> {
		const { organizationId, phoneNumberId, wabaAccountId, accessToken, webhookVerifyToken } = input;
		const now = new Date();

		const encryptedToken = OmnichannelTokenVault.isEncrypted(accessToken)
			? accessToken
			: OmnichannelTokenVault.encrypt(accessToken, organizationId);

		const run = async (tx: TenantDb) => {
			const existing = await selectWhatsappBotConfigInTx(
				tx,
				organizationId,
				WHATSAPP_CLOUD_API_PROVIDER,
			);

			if (existing) {
				await tx
					.update(denteWhatsappBotConfigs)
					.set({
						phoneNumberId: phoneNumberId.trim(),
						wabaAccountId: wabaAccountId?.trim() || null,
						accessToken: encryptedToken,
						tokenSecretRef: encryptedToken,
						webhookVerifyToken: webhookVerifyToken?.trim() || null,
						provider: "cloud_api",
						isActive: true,
						isEnabled: true,
						updatedAt: now,
					})
					.where(
						and(
							eq(denteWhatsappBotConfigs.id, existing.id),
							eq(denteWhatsappBotConfigs.organizationId, organizationId),
						),
					);

				return { ok: true, id: existing.id };
			}

			const [inserted] = await tx
				.insert(denteWhatsappBotConfigs)
				.values({
					organizationId,
					phoneNumberId: phoneNumberId.trim(),
					wabaAccountId: wabaAccountId?.trim() || null,
					accessToken: encryptedToken,
					tokenSecretRef: encryptedToken,
					webhookVerifyToken: webhookVerifyToken?.trim() || null,
					provider: "cloud_api",
					isActive: true,
					isEnabled: true,
				})
				.returning({ id: denteWhatsappBotConfigs.id });

			if (!inserted) {
				throw new Error("Не удалось сохранить конфигурацию WABA в базе данных.");
			}

			return { ok: true, id: inserted.id };
		};
		return existingTx ? run(existingTx) : withTenantWriteCtx(organizationId, run);
	}

	/**
	 * Проверка связи с Meta Graph API.
	 */
	static async testWabaConnection(params: {
		phoneNumberId: string;
		accessToken: string;
		organizationId?: string;
	}): Promise<WabaTestResult> {
		const { phoneNumberId, organizationId } = params;
		let token = params.accessToken.trim();

		if (OmnichannelTokenVault.isEncrypted(token)) {
			if (!organizationId) {
				return {
					ok: false,
					errorCode: null,
					errorMessage: "Невозможно расшифровать Access Token WhatsApp без organizationId.",
				};
			}
			try {
				token = OmnichannelTokenVault.decrypt(token, organizationId);
			} catch (err) {
				logger.warn(
					{ err: safeLogError(err), organizationId },
					"Failed to decrypt WhatsApp WABA token in testWabaConnection",
				);
				return {
					ok: false,
					errorCode: null,
					errorMessage: "Не удалось расшифровать Access Token WhatsApp. Пересохраните токен в настройках.",
				};
			}
		}

		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 8000);

			const url = `https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}?fields=verified_name,code_verification_status,display_phone_number,quality_rating`;
			const response = await outboundCircuitBreakerRegistry
				.fetchWithCircuit(
					"whatsapp",
					url,
					{
						headers: {
							Authorization: `Bearer ${token}`,
							"Content-Type": "application/json",
						},
						signal: controller.signal,
					},
					{ requestTimeoutMs: 8000 },
				)
				.finally(() => clearTimeout(timeout));

			const parsedJson = await parseResponseJsonSafe(response, {
				logger,
				provider: "Meta Graph API WABA",
				operation: "probeWabaNumber",
			});
			const payload = isPlainRecord(parsedJson.data) ? parsedJson.data : null;
			const apiError = payload && isPlainRecord(payload.error) ? payload.error : null;

			if (!response.ok) {
				const errorMessage =
					(apiError && typeof apiError.message === "string" && apiError.message) ||
					extractResponseErrorMessage(parsedJson.data, parsedJson.rawText) ||
					`Meta Graph API ответил с ошибкой ${response.status}`;
				return {
					ok: false,
					errorCode:
						apiError && typeof apiError.code === "number"
							? apiError.code
							: response.status,
					errorMessage,
				};
			}

			if (parsedJson.parseFailed || !payload) {
				return {
					ok: false,
					errorCode: response.status,
					errorMessage: "Meta Graph API вернул некорректный JSON-ответ",
				};
			}

			return {
				ok: true,
				verifiedName:
					typeof payload.verified_name === "string" && payload.verified_name.trim()
						? payload.verified_name.trim()
						: null,
				displayPhoneNumber:
					typeof payload.display_phone_number === "string" && payload.display_phone_number.trim()
						? payload.display_phone_number.trim()
						: null,
				qualityRating:
					typeof payload.quality_rating === "string" && payload.quality_rating.trim()
						? payload.quality_rating.trim()
						: null,
				codeVerificationStatus:
					typeof payload.code_verification_status === "string" &&
					payload.code_verification_status.trim()
						? payload.code_verification_status.trim()
						: null,
			};
		} catch (error) {
			return {
				ok: false,
				errorCode: null,
				errorMessage: `Сбой обращения к Meta API: ${error instanceof Error ? error.message : String(error)}`,
			};
		}
	}

	/**
	 * Получение статуса WABA Cloud для организации.
	 */
	static async getWabaStatus(
		organizationId: string,
		serverOrigin?: string | null,
		existingTx?: TenantDb,
	): Promise<WabaStatusResult> {
		const loadConfig = (tx: TenantDb) =>
			selectWhatsappBotConfigInTx(
				tx,
				organizationId,
				WHATSAPP_CLOUD_API_PROVIDER,
			);
		const config = existingTx
			? await loadConfig(existingTx)
			: await withTenantReadCtx(organizationId, loadConfig);

		const normalizedOrigin = resolveValidatedWabaBaseUrl(serverOrigin);
		const webhookUrl = normalizedOrigin ? `${normalizedOrigin}/api/whatsapp/webhook` : "/api/whatsapp/webhook";

		if (!config) {
			return {
				connected: false,
				phoneNumberId: null,
				wabaAccountId: null,
				hasToken: false,
				webhookVerifyToken: null,
				webhookUrl,
				isActive: false,
				detail: "WhatsApp Business Cloud API не настроен.",
				updatedAt: null,
			};
		}

		const storedToken = resolveWabaAccessToken(config);
		const hasValidCreds = hasValidWabaCredentials(config);
		const isConnected = hasValidCreds && Boolean(config.isActive);

		return {
			connected: isConnected,
			phoneNumberId: config.phoneNumberId || null,
			wabaAccountId: config.wabaAccountId || null,
			hasToken: Boolean(storedToken),
			webhookVerifyToken: config.webhookVerifyToken || null,
			webhookUrl,
			isActive: Boolean(config.isActive),
			detail: isConnected
				? `WABA подключен. Номер ID: ${config.phoneNumberId}.`
				: "WABA не активен или не указаны все учетные данные.",
			updatedAt: (config.updatedAt ?? config.createdAt)?.toISOString() || null,
		};
	}
}
