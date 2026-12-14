import { randomBytes, sign, type KeyObject } from "node:crypto";
import path from "node:path";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { namedDevelopmentModeActive } from "../../security/bypass.js";
import { type CloudRelayConfig, RELAY_CHUNK_SIZE_BYTES } from "./relayTypes.js";

const fallbackLogger = createApiLogger("cloudRelayClient");

/** Allowed tunnel route prefixes (protects clinic LAN from SSRF & path traversal). */
export const ALLOWED_TUNNEL_ROUTES: readonly { readonly path: string; readonly exact?: boolean }[] = [
	{ path: "/health", exact: true },
	{ path: "/api/health", exact: true },
	{ path: "/api/clinical/dental-lab/presets", exact: true },
	{ path: "/api/portal/lab-order", exact: false },
	{ path: "/api/lab/portal", exact: false },
	{ path: "/api/portal/scans", exact: false },
	{ path: "/api/portal/direct-storage", exact: false },
	{ path: "/api/portal/appointments", exact: false },
	{ path: "/api/portal/documents", exact: false },
	{ path: "/api/portal/payments", exact: false },
	{ path: "/api/portal/profile", exact: false },
	{ path: "/api/portal/family", exact: false },
	{ path: "/api/portal/tax-certificates", exact: false },
	{ path: "/api/public/booking", exact: false },
	{ path: "/api/public-booking", exact: false },
	{ path: "/api/whatsapp/webhook", exact: false },
	{ path: "/api/telegram/webhook", exact: false },
	{ path: "/api/sbp/webhook", exact: false },
	{ path: "/api/integrations/prodoctorov", exact: false },
	{ path: "/api/v1/webhooks", exact: false },
];

export const ALLOWED_TUNNEL_ROUTE_PREFIXES = ALLOWED_TUNNEL_ROUTES.map((r) => r.path);

export function isRouteAllowedForTunnel(urlPath: string): boolean {
	if (!urlPath || typeof urlPath !== "string") return false;
	const rawPath = urlPath.split("?")[0] ?? "/";
	let decodedPath: string;
	try {
		decodedPath = decodeURIComponent(rawPath);
	} catch (err: unknown) {
		fallbackLogger.debug(
			{ err: safeLogError(err) },
			"Rejected malformed percent-encoded tunnel URL",
		);
		return false;
	}

	const normalized = path.posix.normalize(decodedPath);
	if (normalized.includes("..") || !normalized.startsWith("/")) {
		return false;
	}

	return ALLOWED_TUNNEL_ROUTES.some((allowed) =>
		allowed.exact
			? normalized === allowed.path
			: normalized === allowed.path || normalized.startsWith(`${allowed.path}/`),
	);
}

const BLOCKED_TUNNEL_HEADERS = new Set([
	"host",
	"connection",
	"content-length",
	"transfer-encoding",
	"keep-alive",
	"upgrade",
	"proxy-connection",
	"x-organization-id",
	"x-dente-admin-secret",
	"x-admin-secret",
	"x-dente-superadmin-secret",
	"x-forwarded-for",
	"x-real-ip",
]);

export function sanitizeTunnelHeaders(headers: Record<string, unknown>): Record<string, string> {
	const sanitized: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		const lower = k.toLowerCase();
		if (BLOCKED_TUNNEL_HEADERS.has(lower)) continue;
		if (typeof v === "string") {
			sanitized[lower] = v;
		} else if (Array.isArray(v)) {
			sanitized[lower] = v.map(String).join(", ");
		}
	}
	return sanitized;
}

let currentClockSkewOffsetMs = 0;

export function setNetworkClockSkewMs(skewMs: number): void {
	currentClockSkewOffsetMs = skewMs;
}

export function getNetworkClockSkewMs(): number {
	return currentClockSkewOffsetMs;
}

export function getCalibratedNow(): Date {
	return new Date(Date.now() + currentClockSkewOffsetMs);
}

export function loadCloudRelayConfigFromEnv(): CloudRelayConfig {
	const relayUrl = process.env.CLOUD_RELAY_URL || "";
	const rawToken =
		process.env.CLOUD_RELAY_TOKEN ||
		process.env.EDGE_AUTH_TOKEN ||
		(namedDevelopmentModeActive() ? "dev-edge-relay-secret-token" : "");
	const authToken = rawToken.trim();
	const clinicId = process.env.CLOUD_RELAY_CLINIC_ID || process.env.CLINIC_ID || "default-clinic";
	const enabled =
		Boolean(authToken) &&
		(process.env.CLOUD_RELAY_ENABLED === "true" ||
			(Boolean(relayUrl) && process.env.CLOUD_RELAY_ENABLED !== "false"));

	const port = process.env.API_PORT || process.env.PORT || "4100";
	const localBaseUrl = process.env.CLOUD_RELAY_LOCAL_API_URL || `http://127.0.0.1:${port}`;

	return {
		enabled,
		relayUrl,
		authToken,
		clinicId,
		localBaseUrl,
		reconnectInitialMs: 1000,
		reconnectMaxMs: 30000,
		pingIntervalMs: 20000,
		requestTimeoutMs: 60_000,
		chunkSizeBytes: RELAY_CHUNK_SIZE_BYTES,
		ed25519PrivateKeyPem: process.env.CLOUD_RELAY_PRIVATE_KEY_PEM || undefined,
		ed25519KeyId: process.env.CLOUD_RELAY_KEY_ID || undefined,
		relayPublicKeyPem: process.env.CLOUD_RELAY_PUBLIC_KEY_PEM || undefined,
		requireSignedBinaryFrames: process.env.CLOUD_RELAY_REQUIRE_ED25519 === "true",
	};
}

export function buildEdgeAuthProof(
	clinicId: string,
	ed25519KeyId: string | undefined,
	privateKey: KeyObject | undefined,
):
	| {
			readonly clinicId: string;
			readonly keyId: string;
			readonly timestampMs: number;
			readonly nonce: string;
			readonly signatureBase64Url: string;
	  }
	| undefined {
	if (!privateKey) return undefined;
	const keyId = ed25519KeyId ?? "default";
	const timestampMs = Date.now();
	const nonce = randomBytes(16).toString("hex");
	const message = Buffer.from(
		`DCR1:EDGE_HELLO:${clinicId}:${keyId}:${timestampMs}:${nonce}`,
		"utf8",
	);
	const signatureBase64Url = sign(null, message, privateKey).toString("base64url");
	return {
		clinicId,
		keyId,
		timestampMs,
		nonce,
		signatureBase64Url,
	};
}
