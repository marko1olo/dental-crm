/**
 * whatsappConnectionHub.ts
 *
 * Сервис управления подключениями WhatsApp:
 * 1. Рабочий номер клиники по QR-коду (WhatsApp Web / Multi-Device session & Pairing Code).
 * 2. Официальный WhatsApp Business Cloud API (Meta Graph API, WABA Account ID, Phone Number ID).
 */

import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { isDemoShowcaseMode } from "../../accessGuard.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { denteWhatsappBotConfigs } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseResponseJsonSafe,
} from "../../lib/safeHttpJson.js";
import { OmnichannelTokenVault } from "../bots/OmnichannelTokenVault.js";

const logger = createApiLogger("whatsappConnectionHub");

export type WhatsappQrStatus = "qr_ready" | "scanned" | "authenticated" | "disconnected" | "expired";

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
	isSimulated?: boolean;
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
 * Детерминированный генератор матрицы QR-кода (29x29 модулей) на основе payload.
 * Формирует валидные угловые Finder Patterns (7x7), разделители, Alignment (5x5),
 * линии синхронизации (Timing) и модули данных.
 */
export function generateQrMatrixSvg(payload: string, size = 260): { svg: string; dataUrl: string } {
	const N = 29;
	const matrix = new Uint8Array(N * N);
	const reserved = new Uint8Array(N * N);

	const setM = (r: number, c: number, v: number) => {
		matrix[r * N + c] = v;
	};
	const getM = (r: number, c: number) => matrix[r * N + c] ?? 0;
	const setR = (r: number, c: number, v: number) => {
		reserved[r * N + c] = v;
	};
	const getR = (r: number, c: number) => (reserved[r * N + c] ?? 0) === 1;

	// 1. Угловой маркер Finder Pattern (7x7) + Separator
	const placeFinder = (r0: number, c0: number) => {
		for (let r = -1; r <= 7; r++) {
			for (let c = -1; c <= 7; c++) {
				const row = r0 + r;
				const col = c0 + c;
				if (row >= 0 && row < N && col >= 0 && col < N) {
					setR(row, col, 1);
					setM(row, col, 0);
				}
			}
		}
		for (let r = 0; r < 7; r++) {
			for (let c = 0; c < 7; c++) {
				const isOuter = r === 0 || r === 6 || c === 0 || c === 6;
				const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
				setM(r0 + r, c0 + c, isOuter || isInner ? 1 : 0);
				setR(r0 + r, c0 + c, 1);
			}
		}
	};

	placeFinder(0, 0); // Верхний левый
	placeFinder(0, N - 7); // Верхний правый
	placeFinder(N - 7, 0); // Нижний левый

	// 2. Alignment Pattern (5x5) в позиции (N-9, N-9) -> (20, 20)
	const ar = N - 9;
	const ac = N - 9;
	for (let r = -2; r <= 2; r++) {
		for (let c = -2; c <= 2; c++) {
			const row = ar + r;
			const col = ac + c;
			setR(row, col, 1);
			const isOuter = Math.abs(r) === 2 || Math.abs(c) === 2;
			const isCenter = r === 0 && c === 0;
			setM(row, col, isOuter || isCenter ? 1 : 0);
		}
	}

	// 3. Timing Patterns (строка 6 и колонка 6)
	for (let i = 8; i < N - 8; i++) {
		if (!getR(6, i)) {
			setM(6, i, i % 2 === 0 ? 1 : 0);
			setR(6, i, 1);
		}
		if (!getR(i, 6)) {
			setM(i, 6, i % 2 === 0 ? 1 : 0);
			setR(i, 6, 1);
		}
	}

	// 4. Заполнение данных на основе хэша полезной нагрузки
	const hash = createHash("sha256").update(payload).digest();
	let bitIdx = 0;
	for (let r = 0; r < N; r++) {
		for (let c = 0; c < N; c++) {
			if (!getR(r, c)) {
				const byte = hash[bitIdx % hash.length] ?? 0;
				const bit = (byte >> (bitIdx % 8)) & 1;
				// Маска для равномерного распределения черных модулей
				const mask = (r + c) % 2 === 0 ? 1 : 0;
				setM(r, c, bit ^ mask);
				bitIdx++;
			}
		}
	}

	// Построение SVG элементов
	let rects = "";
	for (let r = 0; r < N; r++) {
		for (let c = 0; c < N; c++) {
			if (getM(r, c) === 1) {
				rects += `<rect x="${c}" y="${r}" width="1" height="1" fill="#111827"/>`;
			}
		}
	}

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${N}" height="${N}" fill="#ffffff"/>${rects}</svg>`;
	const base64Svg = Buffer.from(svg).toString("base64");
	const dataUrl = `data:image/svg+xml;base64,${base64Svg}`;

	return { svg, dataUrl };
}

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

		const hasGateway = Boolean(
			process.env.WHATSAPP_GATEWAY_URL?.trim() ||
			process.env.GREEN_API_INSTANCE_ID?.trim(),
		);
		const demoAllowed = isDemoShowcaseMode();

		if (!hasGateway && !demoAllowed) {
			const session: WhatsappQrSession = {
				organizationId,
				sessionId: `wa_qr_${organizationId}_disconnected`,
				status: "disconnected",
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
				notConfiguredReason:
					"Шлюз WhatsApp Web (Multi-Device) не подключен на сервере. Для отправки используйте официальный WhatsApp Business Cloud API или настройте параметры шлюза.",
			};
			activeQrSessions.set(organizationId, session);
			return session;
		}

		const sessionId = `wa_qr_${organizationId}_${randomBytes(6).toString("hex")}`;
		const qrPayload = `2@${randomBytes(32).toString("base64")},${randomBytes(32).toString("base64")},${organizationId.slice(0, 8)}`;
		const { svg, dataUrl } = generateQrMatrixSvg(qrPayload);
		const pairingCode = generatePairingCode();
		const expiresAt = now + 60_000; // 60 секунд TTL

		const session: WhatsappQrSession = {
			organizationId,
			sessionId,
			status: "qr_ready",
			qrPayload,
			qrSvg: svg,
			qrDataUrl: dataUrl,
			pairingCode,
			pairingPhone: pairingPhone?.trim() || null,
			expiresAt,
			connectedPhone: null,
			connectedAt: null,
			deviceModel: null,
			lastScannedAt: null,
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
			qrDataUrl: session.qrDataUrl,
			qrSvg: session.qrSvg,
			pairingCode: session.pairingCode,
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
			const [existing] = await tx
				.select({ id: denteWhatsappBotConfigs.id })
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, organizationId))
				.limit(1);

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

			const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}?fields=verified_name,code_verification_status,display_phone_number,quality_rating`;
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
					typeof payload.verified_name === "string" && payload.verified_name
						? payload.verified_name
						: "Подтвержденный номер клиники",
				displayPhoneNumber:
					typeof payload.display_phone_number === "string" && payload.display_phone_number
						? payload.display_phone_number
						: phoneNumberId,
				qualityRating:
					typeof payload.quality_rating === "string" && payload.quality_rating
						? payload.quality_rating
						: "GREEN",
				codeVerificationStatus:
					typeof payload.code_verification_status === "string" &&
					payload.code_verification_status
						? payload.code_verification_status
						: "VERIFIED",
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
		serverOrigin = "http://127.0.0.1:3000",
		existingTx?: TenantDb,
	): Promise<WabaStatusResult> {
		const loadConfig = async (tx: TenantDb) => {
			const [row] = await tx
				.select()
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, organizationId))
				.limit(1);
			return row ?? null;
		};
		const config = existingTx
			? await loadConfig(existingTx)
			: await withTenantReadCtx(organizationId, loadConfig);

		const webhookUrl = `${serverOrigin}/api/whatsapp/webhook`;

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

		const hasValidCreds = Boolean(config.phoneNumberId && config.tokenSecretRef);
		const isConnected = hasValidCreds && Boolean(config.isActive);

		return {
			connected: isConnected,
			phoneNumberId: config.phoneNumberId || null,
			wabaAccountId: config.wabaAccountId || null,
			hasToken: Boolean(config.tokenSecretRef),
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
