import {
	createPrivateKey,
	createPublicKey,
	sign,
	verify,
} from "node:crypto";
import {
	canonicalizeLicensePayload,
	computeMaxStaffForChairsLimit,
	DENTE_LICENSE_TOKEN_V1_PREFIX,
	DENTE_LICENSE_TOKEN_V2_PREFIX,
	DENTE_LICENSE_V2_ISSUER,
	denteV2LicenseClaimsSchema,
	type DenteV2LicenseClaims,
	mapDenteV2PlanCodeToTier,
	type OfflineLicenseCertificatePayload,
	offlineLicenseCertificatePayloadSchema,
	type SignedOfflineLicenseCertificate,
	signedOfflineLicenseCertificateSchema,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("ed25519LicenseCrypto");
const ED25519_SIGNATURE_BYTES = 64;
const MS_PER_DAY = 86_400_000;
const MAX_GRACE_PERIOD_DAYS = 90;
const BASE64URL_PART_RE = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface LicenseSignatureVerificationResult {
	readonly valid: boolean;
	readonly reason:
		| "OK"
		| "MalformedCertificate"
		| "UnsupportedLicenseVersion"
		| "UnknownSigningKey"
		| "InvalidSignature"
		| "LicenseTenantMismatch"
		| "LicenseExpired";
	readonly message: string;
}

export type DenteV2LifecycleStatus =
	| "active"
	| "grace_period"
	| "expired_soft_warning";

export type DenteV2TokenVerificationResult =
	| {
			readonly valid: true;
			readonly reason: "OK";
			readonly message: string;
			readonly claims: DenteV2LicenseClaims;
			readonly mappedPayload: OfflineLicenseCertificatePayload;
			readonly status: DenteV2LifecycleStatus;
			readonly isPastExpiresAt: boolean;
			readonly isPastGraceUntil: boolean;
			readonly cloudAiAllowed: boolean;
			readonly readExportAlwaysAllowed: true;
	  }
	| {
			readonly valid: false;
			readonly reason: Exclude<LicenseSignatureVerificationResult["reason"], "OK">;
			readonly message: string;
	  };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Загружает публичные ключи Ed25519 (по `keyId`) из переменных окружения.
 */
export function loadLicensePublicKeysFromEnv(): Map<string, string> {
	const keys = new Map<string, string>();

	const rawJson = process.env.DENTE_LICENSE_PUBLIC_KEYS_JSON?.trim();
	if (rawJson) {
		try {
			const parsed: unknown = JSON.parse(rawJson);
			if (Array.isArray(parsed)) {
				for (const item of parsed) {
					if (!isPlainRecord(item)) continue;
					const keyId =
						typeof item.keyId === "string" ? item.keyId.trim() : "";
					const pem =
						typeof item.publicKeyPem === "string"
							? item.publicKeyPem.trim()
							: "";
					if (keyId && pem) {
						keys.set(keyId, pem);
					}
				}
			} else if (isPlainRecord(parsed)) {
				for (const [kid, val] of Object.entries(parsed)) {
					if (typeof val === "string" && kid.trim() && val.trim()) {
						keys.set(kid.trim(), val.trim());
					}
				}
			}
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"Failed to parse DENTE_LICENSE_PUBLIC_KEYS_JSON",
			);
		}
	}

	const singlePem = process.env.DENTE_LICENSE_PUBLIC_KEY_PEM?.trim();
	if (singlePem) {
		const singleKid =
			process.env.DENTE_LICENSE_PUBLIC_KEY_ID?.trim() || "default";
		if (!keys.has(singleKid)) {
			keys.set(singleKid, singlePem);
		}
	}

	return keys;
}

/**
 * Подписывает офлайн-сертификат лицензии приватным ключом Ed25519 (для Control Plane и тестов).
 */
export function signOfflineLicenseCertificate(
	rawPayload: OfflineLicenseCertificatePayload,
	privateKeyPem: string,
): SignedOfflineLicenseCertificate {
	const payload = offlineLicenseCertificatePayloadSchema.parse(rawPayload);
	const canonical = canonicalizeLicensePayload(payload);
	const privateKey = createPrivateKey(privateKeyPem);
	const signature = sign(null, Buffer.from(canonical, "utf8"), privateKey);
	return {
		payload,
		algorithm: "Ed25519",
		signatureBase64Url: signature.toString("base64url"),
	};
}

/**
 * Проверяет криптографическую Ed25519 подпись офлайн-сертификата лицензии.
 */
export function verifyOfflineLicenseCertificate(
	rawCertificate: unknown,
	options: {
		publicKeysByKid?: ReadonlyMap<string, string> | undefined;
	} = {},
): LicenseSignatureVerificationResult {
	const parsed = signedOfflineLicenseCertificateSchema.safeParse(rawCertificate);
	if (!parsed.success) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message:
				parsed.error.issues[0]?.message ??
				"Некорректный формат офлайн-сертификата лицензии.",
		};
	}

	const cert = parsed.data;
	if (FORBIDDEN_PROTO_KEYS.has(cert.payload.keyId)) {
		return {
			valid: false,
			reason: "UnknownSigningKey",
			message: "Недопустимый идентификатор ключа подписи лицензии.",
		};
	}
	const issuedMs = Date.parse(cert.payload.issuedAt);
	const expiresMs = Date.parse(cert.payload.expiresAt);
	if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || issuedMs > expiresMs) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Дата выдачи сертификата лицензии не может быть позже даты окончания.",
		};
	}
	const envKeys = loadLicensePublicKeysFromEnv();
	const pem =
		options.publicKeysByKid?.get(cert.payload.keyId) ??
		envKeys.get(cert.payload.keyId);

	if (!pem) {
		return {
			valid: false,
			reason: "UnknownSigningKey",
			message: `Публичный ключ лицензии (keyId="${cert.payload.keyId}") не найден.`,
		};
	}

	try {
		const canonical = canonicalizeLicensePayload(cert.payload);
		const signatureBuf = Buffer.from(cert.signatureBase64Url, "base64url");
		if (signatureBuf.length !== 64) {
			return {
				valid: false,
				reason: "InvalidSignature",
				message: "Неверная длина подписи Ed25519 сертификата лицензии.",
			};
		}
		const publicKey = createPublicKey(pem);
		const isValid = verify(
			null,
			Buffer.from(canonical, "utf8"),
			publicKey,
			signatureBuf,
		);
		if (!isValid) {
			return {
				valid: false,
				reason: "InvalidSignature",
				message:
					"Подпись Ed25519 офлайн-сертификата лицензии не прошла проверку.",
			};
		}
		return {
			valid: true,
			reason: "OK",
			message: "Офлайн-сертификат лицензии подтверждён.",
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), keyId: cert.payload.keyId },
			"Ed25519 license verification threw crypto error",
		);
		return {
			valid: false,
			reason: "InvalidSignature",
			message: "Ошибка проверки криптографической подписи сертификата лицензии.",
		};
	}
}

/**
 * Верифицирует подписанный Ed25519 токен лицензии формата `DENTE2.<payloadB64>.<sigB64>`
 * (Control Plane) и строго отображает claims в `OfflineLicenseCertificatePayload`.
 * Устаревший формат `DENTE1.` без `kid`/`graceUntil`/`features` отклоняется fail-closed.
 */
export function verifyDenteV2LicenseToken(
	rawToken: unknown,
	options: {
		readonly publicKeysByKid?: ReadonlyMap<string, string> | undefined;
		readonly now?: Date | undefined;
		readonly expectedOrganizationId?: string | undefined;
		readonly rejectExpired?: boolean | undefined;
	} = {},
): DenteV2TokenVerificationResult {
	if (typeof rawToken !== "string") {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Токен лицензии должен быть строкой формата DENTE2.",
		};
	}
	const token = rawToken.trim();
	if (!token) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Токен лицензии пуст.",
		};
	}
	const parts = token.split(".");
	const prefix = parts[0];
	if (prefix === DENTE_LICENSE_TOKEN_V1_PREFIX) {
		return {
			valid: false,
			reason: "UnsupportedLicenseVersion",
			message:
				"Устаревший формат лицензии DENTE1 не поддерживается. Выпустите токен DENTE2.",
		};
	}
	if (prefix !== DENTE_LICENSE_TOKEN_V2_PREFIX || parts.length !== 3) {
		return {
			valid: false,
			reason: "UnsupportedLicenseVersion",
			message: "Неподдерживаемый формат токена лицензии. Ожидается DENTE2.",
		};
	}

	const payloadB64 = parts[1];
	const sigB64 = parts[2];
	if (
		!payloadB64 ||
		!sigB64 ||
		!BASE64URL_PART_RE.test(payloadB64) ||
		!BASE64URL_PART_RE.test(sigB64)
	) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Повреждена структура токена лицензии DENTE2.",
		};
	}

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err) },
			"Failed to decode DENTE2 license token JSON payload",
		);
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Не удалось прочитать полезную нагрузку токена лицензии DENTE2.",
		};
	}

	const parsedClaims = denteV2LicenseClaimsSchema.safeParse(parsedJson);
	if (!parsedClaims.success) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message:
				parsedClaims.error.issues[0]?.message ??
				"Поля токена лицензии DENTE2 не соответствуют контракту.",
		};
	}

	const claims = parsedClaims.data;
	if (FORBIDDEN_PROTO_KEYS.has(claims.kid)) {
		return {
			valid: false,
			reason: "UnknownSigningKey",
			message: "Недопустимый идентификатор ключа подписи лицензии.",
		};
	}

	const envKeys = loadLicensePublicKeysFromEnv();
	const pem =
		options.publicKeysByKid?.get(claims.kid) ?? envKeys.get(claims.kid);
	if (!pem) {
		return {
			valid: false,
			reason: "UnknownSigningKey",
			message: `Публичный ключ лицензии (keyId="${claims.kid}") не найден.`,
		};
	}

	try {
		const signatureBuf = Buffer.from(sigB64, "base64url");
		if (signatureBuf.byteLength !== ED25519_SIGNATURE_BYTES) {
			return {
				valid: false,
				reason: "InvalidSignature",
				message: "Неверная длина подписи Ed25519 токена лицензии.",
			};
		}
		const publicKey = createPublicKey(pem);
		const isValid = verify(
			null,
			Buffer.from(payloadB64, "utf8"),
			publicKey,
			signatureBuf,
		);
		if (!isValid) {
			return {
				valid: false,
				reason: "InvalidSignature",
				message: "Подпись Ed25519 токена лицензии DENTE2 не прошла проверку.",
			};
		}
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), keyId: claims.kid },
			"Ed25519 DENTE2 license verification threw crypto error",
		);
		return {
			valid: false,
			reason: "InvalidSignature",
			message: "Ошибка проверки криптографической подписи токена лицензии.",
		};
	}

	const issuedMs = Date.parse(claims.issuedAt);
	const expiresMs = Date.parse(claims.expiresAt);
	const graceMs = Date.parse(claims.graceUntil);
	if (
		!Number.isFinite(issuedMs) ||
		!Number.isFinite(expiresMs) ||
		!Number.isFinite(graceMs) ||
		issuedMs > expiresMs ||
		expiresMs > graceMs
	) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Некорректные даты действия или льготного периода в токене лицензии.",
		};
	}
	const gracePeriodDays = Math.round((graceMs - expiresMs) / MS_PER_DAY);
	if (gracePeriodDays < 0 || gracePeriodDays > MAX_GRACE_PERIOD_DAYS) {
		return {
			valid: false,
			reason: "MalformedCertificate",
			message: "Льготный период токена лицензии выходит за допустимые пределы (0–90 дн.).",
		};
	}

	if (
		options.expectedOrganizationId !== undefined &&
		claims.tenantId !== options.expectedOrganizationId
	) {
		return {
			valid: false,
			reason: "LicenseTenantMismatch",
			message: "Токен лицензии выдан для другой клиники.",
		};
	}

	const mappedPayload = offlineLicenseCertificatePayloadSchema.parse({
		version: 1,
		licenseId: claims.orderId,
		organizationId: claims.tenantId,
		keyId: claims.kid,
		planTier: mapDenteV2PlanCodeToTier(claims.planCode),
		maxChairs: claims.chairsLimit,
		maxStaff: computeMaxStaffForChairsLimit(claims.chairsLimit),
		monthlyAiTokenQuota: claims.monthlyAiTokenQuota,
		features: [...claims.features],
		issuedAt: claims.issuedAt,
		expiresAt: claims.expiresAt,
		gracePeriodDays,
		issuer: DENTE_LICENSE_V2_ISSUER,
	});

	const nowMs = (options.now ?? new Date()).getTime();
	const isPastExpiresAt = nowMs > expiresMs;
	const isPastGraceUntil = nowMs > graceMs;
	const status: DenteV2LifecycleStatus = !isPastExpiresAt
		? "active"
		: !isPastGraceUntil
			? "grace_period"
			: "expired_soft_warning";

	if (options.rejectExpired === true && isPastGraceUntil) {
		return {
			valid: false,
			reason: "LicenseExpired",
			message: "Срок действия лицензии и льготный период истекли.",
		};
	}

	return {
		valid: true,
		reason: "OK",
		message: "Токен лицензии DENTE2 подтверждён.",
		claims,
		mappedPayload,
		status,
		isPastExpiresAt,
		isPastGraceUntil,
		cloudAiAllowed: !isPastGraceUntil && claims.features.includes("ai_cloud"),
		readExportAlwaysAllowed: true,
	};
}
