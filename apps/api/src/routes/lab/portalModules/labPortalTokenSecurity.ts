import crypto from "node:crypto";
import { z } from "zod";
import type { EphemeralSecretSlot, SystemClock } from "../../../di/types.js";
import {
	assertNonBannedSecret,
	deriveAuthTokenEnvDomainSecret,
} from "../../../security/authSecret.js";
import { explicitProductionModeActive } from "../../../security/bypass.js";
import { signToken, verifyToken } from "../../../utils/cryptoHelper.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";

const labPortalLog = createApiLogger("labPortalTokenSecurity");

const LAB_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;

const labTokenPayloadExpSchema = z
	.object({
		exp: z.number().optional(),
	})
	.passthrough();

let moduleEphemeralLabPortalSecret: string | null = null;

export interface LabPortalTokenSecurityDeps {
	readonly secret?: string | undefined;
	readonly allowEphemeralSecret?: boolean | undefined;
	readonly ephemeralSecretCache?: EphemeralSecretSlot | undefined;
	readonly clock?: SystemClock | undefined;
}

/**
 * Возвращает криптографический секрет для гостевого портала техника ЗТЛ.
 * В production отсутствие секрета вызывает FatalConfigError.
 * В dev/test генерируется надежный динамический ключ (изолированно в DI-контейнере при наличии).
 */
export function getLabPortalSecret(deps?: LabPortalTokenSecurityDeps): string {
	const allowEphemeral = deps?.allowEphemeralSecret ?? !explicitProductionModeActive();
	const strictMinLength = !allowEphemeral;

	const explicitSecret = deps?.secret?.trim();
	if (explicitSecret) {
		return assertNonBannedSecret(explicitSecret, "LAB_PORTAL_SECRET", strictMinLength);
	}

	const dedicated = process.env.LAB_PORTAL_SECRET?.trim();
	if (dedicated) {
		return assertNonBannedSecret(dedicated, "LAB_PORTAL_SECRET", strictMinLength);
	}

	const derivedFromAuthToken = deriveAuthTokenEnvDomainSecret("dente-lab-portal-v1", {
		strictMinLength,
	});
	if (derivedFromAuthToken) {
		return derivedFromAuthToken;
	}

	const legacyJwt = process.env.JWT_SECRET?.trim();
	if (legacyJwt) {
		return assertNonBannedSecret(legacyJwt, "JWT_SECRET", strictMinLength);
	}

	const legacyAuth = process.env.AUTH_SECRET?.trim();
	if (legacyAuth) {
		return assertNonBannedSecret(legacyAuth, "AUTH_SECRET", strictMinLength);
	}

	if (!allowEphemeral) {
		throw new Error(
			"FATAL_SECURITY_ERROR: LAB_PORTAL_SECRET, AUTH_TOKEN_SECRET, JWT_SECRET, or AUTH_SECRET must be explicitly configured in production environment!",
		);
	}
	if (deps?.ephemeralSecretCache) {
		const cached = deps.ephemeralSecretCache.get();
		if (cached) return cached;
		const generated = crypto.randomBytes(32).toString("hex");
		deps.ephemeralSecretCache.set(generated);
		return generated;
	}
	if (!moduleEphemeralLabPortalSecret) {
		moduleEphemeralLabPortalSecret = crypto.randomBytes(32).toString("hex");
	}
	return moduleEphemeralLabPortalSecret;
}

/**
 * Генерирует криптографический защищенный токен гостевого портала техника
 * с валидацией целостности HMAC-SHA256 и сроком жизни (TTL 90 дней).
 */
export function generateLabGuestPortalToken(
	orderId: string,
	orgId: string,
	deps?: LabPortalTokenSecurityDeps,
): string {
	const payload = {
		orderId,
		orgId,
		purpose: "ztl_technician_guest_access",
	};
	return signToken(payload, getLabPortalSecret(deps), LAB_TOKEN_TTL_SECONDS);
}

export interface LabTokenValidationResult {
	valid: boolean;
	expired?: boolean;
	reason?: string;
	payload?: Record<string, unknown>;
}

export interface LabTokenExpectedClaims {
	readonly orderId?: string | undefined;
	readonly orgId?: string | undefined;
}

/**
 * Проверяет подлинность HMAC-SHA256 подписи, purpose/orderId/orgId claims и срок жизни токена (TTL).
 * Поддерживает обратную совместимость с ранее выданными UUID-токенами с проверкой по дате создания.
 */
export function validateLabGuestPortalToken(
	token: string,
	orderCreatedAt?: Date | string | null,
	deps?: LabPortalTokenSecurityDeps,
	expected?: LabTokenExpectedClaims,
): LabTokenValidationResult {
	if (!token || typeof token !== "string") {
		return { valid: false, reason: "MissingToken" };
	}

	const nowMs = deps?.clock?.nowMs() ?? Date.now();

	// Токены с HMAC-SHA256 подписью разделены точкой base64url(payload).base64url(sig)
	if (token.includes(".")) {
		const verified = verifyToken(token, getLabPortalSecret(deps));
		if (!verified) {
			// Проверим, не истек ли TTL
			try {
				const parts = token.split(".");
				if (parts.length === 2 && parts[0]) {
					const rawDecoded: unknown = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
					const decoded = labTokenPayloadExpSchema.safeParse(rawDecoded);
					if (decoded.success && typeof decoded.data.exp === "number" && decoded.data.exp < Math.floor(nowMs / 1000)) {
						return { valid: false, expired: true, reason: "TokenExpired" };
					}
				}
			} catch (err: unknown) {
				labPortalLog.warn(
					{ err: safeLogError(err) },
					"Failed to inspect expired lab guest portal token payload",
				);
			}
			return { valid: false, reason: "InvalidSignature" };
		}
		if (verified.purpose !== "ztl_technician_guest_access") {
			return { valid: false, reason: "InvalidPurpose" };
		}
		if (expected?.orderId && verified.orderId !== expected.orderId) {
			return { valid: false, reason: "OrderMismatch" };
		}
		if (expected?.orgId && verified.orgId !== expected.orgId) {
			return { valid: false, reason: "OrganizationMismatch" };
		}
		return { valid: true, payload: verified };
	}

	// Legacy UUID токены: проверка срока жизни по дате создания заказа (максимум 90 дней)
	if (orderCreatedAt) {
		const createdTime = new Date(orderCreatedAt).getTime();
		if (!Number.isNaN(createdTime)) {
			const ageMs = nowMs - createdTime;
			const maxAgeMs = LAB_TOKEN_TTL_SECONDS * 1000;
			if (ageMs > maxAgeMs) {
				return { valid: false, expired: true, reason: "OrderExpired" };
			}
		}
	}

	return { valid: true };
}

/**
 * Защита персданных 152-ФЗ: санирует clinicalNotes перед передачей во внешний
 * гостевой портал зубного техника.
 *
 * Исключает утечку телефонов, паспортных данных, адресов и соматического статуса.
 * Сохраняет клинические параметры протезирования (оттенок VITA, материал, тип культи, зазоры под цемент).
 */
export function sanitizeClinicalNotesForTechnician(notes?: string | null): string | null {
	if (!notes || typeof notes !== "string") {
		return null;
	}

	let sanitized = notes;

	// 1. Обезличивание телефонных номеров (+7..., 8-9..., мобильные)
	sanitized = sanitized.replace(
		/(?:\+?7|8)[\s\-(]?\d{3}[\s\-)]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}\b/g,
		"[ТЕЛЕФОН СКРЫТ 152-ФЗ]",
	);

	// 2. Обезличивание паспортных данных (серия, номер, даты выдачи)
	sanitized = sanitized.replace(
		/(?:паспорт(?:ные\s+данные)?|серия|номер\s+паспорта)[:\s]+[^\n,;]+/gi,
		"[ПАСПОРТНЫЕ ДАННЫЕ СКРЫТЫ 152-ФЗ]",
	);
	sanitized = sanitized.replace(/\b\d{4}\s+\d{6}\b/g, "[ПАСПОРТ СКРЫТ 152-ФЗ]");

	// 3. Обезличивание номеров СНИЛС (XXX-XXX-XXX YY)
	sanitized = sanitized.replace(
		/\b\d{3}[-\s]\d{3}[-\s]\d{3}[-\s]\d{2}\b/g,
		"[СНИЛС СКРЫТ 152-ФЗ]",
	);

	// 4. Обезличивание адресов проживания и регистрации
	sanitized = sanitized.replace(
		/(?:адрес|прописка|проживает|зарегистрирован)[:\s]+[^\n,;]+/gi,
		"[АДРЕС СКРЫТ 152-ФЗ]",
	);

	// 5. Обезличивание общесоматического статуса и нерелевантных диагнозов
	sanitized = sanitized.replace(
		/(?:диагноз|соматика|соматический\s+статус|вич|гепатит|сифилис|hcv|hbv|hiv|rw)[:\s]+[^\n,;]+/gi,
		"[СОМАТИЧЕСКИЙ СТАТУС СКРЫТ 152-ФЗ]",
	);

	const trimmed = sanitized.trim();
	return trimmed.length > 0 ? trimmed : null;
}
