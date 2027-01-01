/**
 * DENTE CRM — Staff Biometric Authentication & PIN Bridge (Layer 2)
 *
 * Fingerprint / FaceID / TouchID auth with constant-time PIN fallback and security lockout handling.
 */

import {
	hmacSha256Hex,
	safeRandomBytesHex,
	timingSafeStringEqual,
} from "@dental/shared/sync/hashing";
import type {
	BiometricFallbackReason,
	MobileBiometricAuthResult,
} from "./types";
import { getMobileNativeApi } from "./platform";

const STAFF_PIN_HASH_PREFIX = "s256$";

/**
 * Classifies raw biometric exception/status into structured fallback reasons.
 */
export function classifyBiometricFallbackReason(errorMsg = ""): {
	fallbackRequired: boolean;
	reason: BiometricFallbackReason;
} {
	const lower = errorMsg.toLowerCase();

	if (lower.includes("not enrolled") || lower.includes("no biometric") || lower.includes("not_enrolled")) {
		return { fallbackRequired: true, reason: "not_enrolled" };
	}
	if (lower.includes("lock") || lower.includes("too many attempts") || lower.includes("locked_out")) {
		return { fallbackRequired: true, reason: "locked_out" };
	}
	if (lower.includes("cancel") || lower.includes("user_cancel") || lower.includes("отменен")) {
		return { fallbackRequired: true, reason: "user_fallback" };
	}
	if (lower.includes("pin") || lower.includes("password") || lower.includes("passcode") || lower.includes("fallback")) {
		return { fallbackRequired: true, reason: "user_fallback" };
	}
	return { fallbackRequired: true, reason: "hardware_unavailable" };
}

/**
 * Validates 4 to 6-digit staff PIN code format.
 */
export function isValidStaffPinFormat(pin: string): boolean {
	return typeof pin === "string" && /^\d{4,6}$/.test(pin.trim());
}

/**
 * Hashes a staff PIN with a per-secret random salt using HMAC-SHA256 (`s256$<salt>$<hex>`).
 */
export function hashStaffPin(pin: string, saltHex?: string): string {
	const trimmed = pin.trim();
	const salt = (saltHex && saltHex.trim().length > 0 ? saltHex.trim() : safeRandomBytesHex(16));
	const digest = hmacSha256Hex(salt, trimmed);
	return `${STAFF_PIN_HASH_PREFIX}${salt}$${digest}`;
}

/**
 * Verifies staff PIN code against a salted hash (`s256$<salt>$<hex>`) or legacy secret
 * using fixed-length HMAC-SHA256 digests and constant-time comparison (no length leak).
 */
export function verifyStaffPinCode(enteredPin: string, expectedPinOrHash: string): boolean {
	if (!isValidStaffPinFormat(enteredPin) || !expectedPinOrHash) {
		return false;
	}

	const normalizedEntered = enteredPin.trim();
	const normalizedExpected = expectedPinOrHash.trim();
	if (!normalizedExpected) {
		return false;
	}

	if (normalizedExpected.startsWith(STAFF_PIN_HASH_PREFIX)) {
		const parts = normalizedExpected.split("$");
		const salt = parts[1];
		const expectedDigest = parts[2];
		if (parts.length !== 3 || !salt || !expectedDigest) {
			return false;
		}
		const actualDigest = hmacSha256Hex(salt, normalizedEntered);
		return timingSafeStringEqual(actualDigest, expectedDigest);
	}

	// Legacy plaintext contract: compare fixed-length ephemeral-salted HMAC digests
	// instead of direct plaintext char-by-char equality or early length return.
	const ephemeralSalt = safeRandomBytesHex(16);
	const actualDigest = hmacSha256Hex(ephemeralSalt, normalizedEntered);
	const expectedDigest = hmacSha256Hex(ephemeralSalt, normalizedExpected);
	return timingSafeStringEqual(actualDigest, expectedDigest);
}

export interface BiometricsAvailability {
	readonly isAvailable: boolean;
	readonly reason?: string | undefined;
}

/**
 * Honestly reports whether native biometric authentication is registered in this build.
 * Returns `false` when no native bridge / BiometricPlugin is attached so UI avoids false promises.
 */
export function getBiometricsAvailability(): BiometricsAvailability {
	const api = getMobileNativeApi();
	if (!api || typeof api.authenticateBiometric !== "function") {
		return {
			isAvailable: false,
			reason: "Нативный модуль биометрии не подключён в этой сборке. Используйте вход по PIN-коду.",
		};
	}
	return { isAvailable: true };
}

/**
 * Staff biometric authentication (Fingerprint / TouchID / FaceID) with graceful PIN fallback.
 */
export async function authenticateBiometricStaff(
	promptMessage = "Подтвердите вход в клиническую систему DENTE",
): Promise<MobileBiometricAuthResult> {
	const api = getMobileNativeApi();
	if (!api) {
		return {
			success: false,
			authenticated: false,
			authMethod: "pin",
			biometryType: "none",
			fallbackRequired: true,
			fallbackReason: "hardware_unavailable",
			error: "Биометрическая аутентификация доступна на мобильных устройствах. Переключение на защищенный PIN-код.",
		};
	}

	try {
		const result = await api.authenticateBiometric(promptMessage);
		if (result.authenticated) {
			return {
				...result,
				authMethod: "biometric",
				fallbackRequired: false,
			};
		}

		const fallback = classifyBiometricFallbackReason(result.error || "");
		return {
			...result,
			authMethod: fallback.fallbackRequired ? "pin" : undefined,
			fallbackRequired: fallback.fallbackRequired,
			fallbackReason: fallback.reason,
		};
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : "Ошибка биометрической аутентификации";
		const fallback = classifyBiometricFallbackReason(message);
		return {
			success: false,
			authenticated: false,
			authMethod: "pin",
			fallbackRequired: true,
			fallbackReason: fallback.reason,
			error: message,
		};
	}
}
