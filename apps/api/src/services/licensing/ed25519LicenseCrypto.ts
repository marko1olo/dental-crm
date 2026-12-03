import {
	createPrivateKey,
	createPublicKey,
	sign,
	verify,
} from "node:crypto";
import {
	canonicalizeLicensePayload,
	type OfflineLicenseCertificatePayload,
	offlineLicenseCertificatePayloadSchema,
	type SignedOfflineLicenseCertificate,
	signedOfflineLicenseCertificateSchema,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("ed25519LicenseCrypto");

export interface LicenseSignatureVerificationResult {
	readonly valid: boolean;
	readonly reason:
		| "OK"
		| "MalformedCertificate"
		| "UnknownSigningKey"
		| "InvalidSignature";
	readonly message: string;
}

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
