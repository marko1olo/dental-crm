import crypto from "node:crypto";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	assertNonBannedSecret,
	deriveAuthTokenEnvDomainSecret,
	registerAuthSecretResetHook,
} from "../../security/authSecret.js";
import { explicitProductionModeActive } from "../../security/bypass.js";

const logger = createApiLogger("photoBridge");

export interface PhotoBridgeSecretOptions {
	readonly allowEphemeralSecret?: boolean | undefined;
}

let ephemeralPhotoBridgeSecret: string | null = null;
registerAuthSecretResetHook(() => {
	ephemeralPhotoBridgeSecret = null;
});

export function resolvePhotoBridgeHmacSecret(
	options?: PhotoBridgeSecretOptions,
): string {
	const allowEphemeral =
		options?.allowEphemeralSecret ?? !explicitProductionModeActive();
	const strictMinLength = !allowEphemeral;

	const dedicated = process.env.DENTE_PHOTO_BRIDGE_HMAC_SECRET?.trim();
	if (dedicated) {
		return assertNonBannedSecret(
			dedicated,
			"DENTE_PHOTO_BRIDGE_HMAC_SECRET",
			strictMinLength,
		);
	}

	const derivedFromAuthToken = deriveAuthTokenEnvDomainSecret(
		"dente-photo-bridge-v1",
		{ strictMinLength },
	);
	if (derivedFromAuthToken) {
		return derivedFromAuthToken;
	}

	if (!allowEphemeral) {
		throw new Error(
			"FATAL_SECURITY_ERROR: DENTE_PHOTO_BRIDGE_HMAC_SECRET or AUTH_TOKEN_SECRET must be explicitly configured in production environment!",
		);
	}

	if (!ephemeralPhotoBridgeSecret) {
		ephemeralPhotoBridgeSecret = crypto.randomBytes(32).toString("hex");
	}
	return ephemeralPhotoBridgeSecret;
}

export function isValidLanProbeOrigin(rawOrigin: string | null | undefined): boolean {
	if (!rawOrigin || !rawOrigin.trim()) return false;
	try {
		const url = new URL(rawOrigin.trim());
		if (url.protocol !== "https:" && url.protocol !== "http:") return false;
		const host = url.hostname.toLowerCase();
		if (host === "127.0.0.1" || host === "localhost" || host === "::1") return false;
		if (host.endsWith(".lan.dentecrm.ru") || host === "dente.local") return true;
		if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
		if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
		const m172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
		if (m172) {
			const second = Number.parseInt(m172[1] ?? "0", 10);
			return second >= 16 && second <= 31;
		}
		return false;
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), rawOrigin },
			"[photoBridge] Invalid LAN probe origin URL",
		);
		return false;
	}
}

export function signPhotoBridgeLanOrigin(lanOrigin: string, token: string): string {
	return crypto
		.createHmac("sha256", resolvePhotoBridgeHmacSecret())
		.update(`${token}:${lanOrigin}`, "utf8")
		.digest("hex");
}

export function verifyPhotoBridgeLanOrigin(
	lanOrigin: string,
	token: string,
	signature: string,
): boolean {
	if (!isValidLanProbeOrigin(lanOrigin) || !signature) return false;
	const expected = signPhotoBridgeLanOrigin(lanOrigin, token);
	if (expected.length !== signature.length) return false;
	return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

export function getPatientInitials(fullName: string | null | undefined): string {
	if (!fullName || !fullName.trim()) return "";
	const parts = fullName.trim().split(/\s+/);
	const first = parts[0] ?? "";
	const second = parts[1];
	const third = parts[2];
	if (!second) return first;
	if (!third) return `${first} ${second.charAt(0)}.`;
	return `${first} ${second.charAt(0)}. ${third.charAt(0)}.`;
}
