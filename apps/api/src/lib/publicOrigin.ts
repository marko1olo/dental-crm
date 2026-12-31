import { namedDevelopmentModeActive } from "../security/bypass.js";
import { isTrustProxyEnabled, type TrustProxyLogger } from "./trustProxy.js";

/**
 * Unified public origin resolver (SSOT for implant passport QR codes, consent
 * share links, whitelabel PWA/table-tent URLs, document routes, and acquiring
 * return URLs).
 *
 * Security invariants:
 * - Never trusts `X-Forwarded-Proto` / `X-Forwarded-Host` unless
 *   `isTrustProxyEnabled()` is explicitly enabled.
 * - Never trusts raw `Host` or `Origin` headers outside explicitly named
 *   development/test modes unless they match `DENTE_ALLOWED_PUBLIC_ORIGINS` or
 *   `WEB_ORIGIN` (preventing Host-header poisoning and open redirects).
 * - Never falls back to `localhost` / `127.0.0.1` outside explicitly named
 *   development/test modes (`NODE_ENV === "development" | "test"`).
 * - Ignores loopback `org.website` values outside named dev/test modes.
 * - Rejects non-HTTP(S) schemes, wildcard `*`, `"null"`, and embedded URL
 *   credentials (`https://trusted.ru@evil.ru`).
 */

export const SAFE_HOST_HEADER_RE = /^(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::\d{1,5})?$/;

export interface PublicOriginLogger extends TrustProxyLogger {
	debug?: ((obj: Record<string, unknown>, msg: string) => void) | undefined;
}

export interface PublicOriginRequestLike {
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly protocol?: string | undefined;
	readonly log?: PublicOriginLogger | undefined;
}

export interface AllowedPublicOrigins {
	readonly origins: ReadonlySet<string>;
	readonly hosts: ReadonlySet<string>;
}

export interface ResolveSafePublicOriginOptions {
	readonly envKeys?: readonly string[] | undefined;
	readonly explicitOrigin?: string | null | undefined;
	readonly extraAllowedOrigins?: readonly (string | undefined)[] | undefined;
	readonly devFallbackHost?: string | undefined;
	readonly allowLocalhostFallback?: boolean | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
	readonly logger?: PublicOriginLogger | undefined;
}

export function readFirstHeaderValue(
	header: string | string[] | undefined,
): string | undefined {
	if (typeof header === "string") {
		const first = header.split(",")[0]?.trim();
		return first && first.length > 0 ? first : undefined;
	}
	if (Array.isArray(header) && typeof header[0] === "string") {
		const first = header[0].split(",")[0]?.trim();
		return first && first.length > 0 ? first : undefined;
	}
	return undefined;
}

export function isLoopbackHostname(hostname: string): boolean {
	const cleaned = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (
		cleaned === "localhost" ||
		cleaned === "127.0.0.1" ||
		cleaned === "::1" ||
		cleaned === "0.0.0.0" ||
		cleaned.endsWith(".localhost")
	) {
		return true;
	}
	return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleaned);
}

/**
 * Validates an HTTP(S) URL with no embedded credentials (may include path, query, hash).
 */
export function parseSafeHttpUrl(raw: string | undefined): string | null {
	if (!raw) return null;
	if (/[\r\n\0]/.test(raw)) {
		return null;
	}
	const trimmed = raw.trim();
	if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "null") {
		return null;
	}
	if (!URL.canParse(trimmed)) {
		return null;
	}
	const parsed = new URL(trimmed);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return null;
	}
	if (parsed.username || parsed.password) {
		return null;
	}
	if (!SAFE_HOST_HEADER_RE.test(parsed.host)) {
		return null;
	}
	return parsed.toString();
}

/**
 * Parses a strict HTTP(S) origin (no credentials; optionally forbids path/query/hash).
 */
export function parseHttpOrigin(
	raw: string | undefined,
	options?: { readonly requireNoPath?: boolean | undefined },
): string | null {
	const safeUrl = parseSafeHttpUrl(raw);
	if (!safeUrl) return null;
	const parsed = new URL(safeUrl);
	if (
		options?.requireNoPath &&
		(parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "")
	) {
		return null;
	}
	return parsed.origin;
}

/**
 * Parses an HTTP(S) base URL preserving an optional subpath without trailing slashes.
 * Rejects query strings, fragments, and embedded credentials.
 */
export function parseHttpBaseUrl(
	raw: string | undefined,
): { readonly baseUrl: string; readonly origin: string } | null {
	const safeUrl = parseSafeHttpUrl(raw);
	if (!safeUrl) return null;
	const parsed = new URL(safeUrl);
	if (parsed.search !== "" || parsed.hash !== "") {
		return null;
	}
	const cleanPath = parsed.pathname.replace(/\/+$/, "");
	return {
		baseUrl: `${parsed.origin}${cleanPath}`,
		origin: parsed.origin,
	};
}

/**
 * Parses comma-separated allowlist values accepting both full HTTP(S) origins
 * (`https://clinic.ru`) and bare hostnames (`clinic.ru` / `clinic.ru:8443`).
 * Wildcards (`*`), `"null"`, non-HTTP(S) schemes, and credentialed URLs are skipped.
 */
export function parseAllowedPublicOrigins(
	rawValues: readonly (string | undefined)[],
): AllowedPublicOrigins {
	const origins = new Set<string>();
	const hosts = new Set<string>();

	for (const rawEntry of rawValues) {
		if (!rawEntry) continue;
		for (const segment of rawEntry.split(",")) {
			const trimmed = segment.trim();
			if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "null") {
				continue;
			}
			if (trimmed.includes("://")) {
				const origin = parseHttpOrigin(trimmed, { requireNoPath: true });
				if (origin) {
					origins.add(origin.toLowerCase());
				}
			} else if (SAFE_HOST_HEADER_RE.test(trimmed)) {
				hosts.add(trimmed.toLowerCase());
			}
		}
	}

	return { origins, hosts };
}

export function isOriginOrHostAllowed(
	origin: string,
	allowlist: AllowedPublicOrigins,
): boolean {
	const normalizedOrigin = parseHttpOrigin(origin, { requireNoPath: true });
	if (!normalizedOrigin) return false;
	const parsed = new URL(normalizedOrigin);
	const lowerOrigin = normalizedOrigin.toLowerCase();
	const lowerHost = parsed.host.toLowerCase();
	const lowerHostname = parsed.hostname.toLowerCase();
	return (
		allowlist.origins.has(lowerOrigin) ||
		allowlist.hosts.has(lowerHost) ||
		(parsed.port === "" && allowlist.hosts.has(lowerHostname))
	);
}

export interface ResolveConfiguredPublicBaseUrlOptions {
	readonly explicitUrl?: string | null | undefined;
	readonly envKeys?: readonly string[] | undefined;
	readonly allowLocalhostFallback?: boolean | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
	readonly logger?: PublicOriginLogger | undefined;
}

/**
 * Resolves a validated HTTP(S) base URL (optional subpath, no trailing slash,
 * no query/hash, no embedded credentials) from an explicit URL or configured
 * environment keys. Fails closed with `null` and never logs raw URL values.
 */
export function resolveConfiguredPublicBaseUrl(
	options: ResolveConfiguredPublicBaseUrlOptions = {},
): string | null {
	const env = options.env ?? process.env;
	const logger = options.logger;
	const allowDevFallback =
		options.allowLocalhostFallback ?? namedDevelopmentModeActive();
	const envKeys = options.envKeys ?? [
		"DENTE_PUBLIC_ORIGIN",
		"PUBLIC_APP_ORIGIN",
		"PUBLIC_APP_URL",
		"APP_URL",
		"APP_BASE_URL",
	];

	const explicitRaw = options.explicitUrl?.trim();
	if (explicitRaw) {
		const parsedExplicit = parseHttpBaseUrl(explicitRaw);
		if (!parsedExplicit) {
			logger?.warn(
				{ reason: "invalid_explicit_base_url" },
				"[publicOrigin] Invalid explicit public base URL ignored",
			);
		} else if (!allowDevFallback && isLoopbackHostname(new URL(parsedExplicit.origin).hostname)) {
			logger?.warn(
				{ reason: "loopback_explicit_base_url" },
				"[publicOrigin] Loopback explicit public base URL ignored outside dev/test mode",
			);
		} else {
			return parsedExplicit.baseUrl;
		}
	}

	for (const key of envKeys) {
		const rawVal = env[key]?.trim();
		if (!rawVal) continue;
		const parsedBase = parseHttpBaseUrl(rawVal);
		if (!parsedBase) {
			logger?.warn(
				{ envKey: key, reason: "invalid_public_base_url" },
				"[publicOrigin] Invalid configured public base URL ignored",
			);
			continue;
		}
		if (!allowDevFallback && isLoopbackHostname(new URL(parsedBase.origin).hostname)) {
			logger?.warn(
				{ envKey: key, reason: "loopback_public_base_url" },
				"[publicOrigin] Loopback configured public base URL ignored outside dev/test mode",
			);
			continue;
		}
		return parsedBase.baseUrl;
	}

	return null;
}

/**
 * Resolves a validated public origin for QR codes, SMS links, portal URLs, and
 * PWA manifests. Returns `null` when unconfigured/untrusted outside explicitly
 * named development/test modes (fail closed).
 */
export function resolveSafePublicOrigin(
	request: PublicOriginRequestLike,
	options: ResolveSafePublicOriginOptions = {},
): string | null {
	const env = options.env ?? process.env;
	const logger = options.logger ?? request.log;
	const allowDevFallback =
		options.allowLocalhostFallback ?? namedDevelopmentModeActive();
	const envKeys = options.envKeys ?? [
		"DENTE_PUBLIC_ORIGIN",
		"PUBLIC_APP_ORIGIN",
		"PUBLIC_APP_URL",
	];
	const devFallbackHost = options.devFallbackHost ?? "127.0.0.1:5173";

	const explicitRaw = options.explicitOrigin?.trim();
	if (explicitRaw) {
		const explicitOrigin = parseHttpOrigin(explicitRaw);
		if (!explicitOrigin) {
			logger?.debug?.(
				{ reason: "invalid_explicit_origin" },
				"[publicOrigin] Invalid explicit origin ignored",
			);
		} else if (!allowDevFallback && isLoopbackHostname(new URL(explicitOrigin).hostname)) {
			logger?.warn(
				{ reason: "loopback_explicit_origin" },
				"[publicOrigin] Loopback explicit origin ignored outside dev/test mode",
			);
		} else {
			return explicitOrigin;
		}
	}

	for (const key of envKeys) {
		const rawVal = env[key]?.trim();
		if (!rawVal) continue;
		const parsedOrigin = parseHttpOrigin(rawVal);
		if (parsedOrigin) {
			return parsedOrigin;
		}
		logger?.warn(
			{ envKey: key, reason: "invalid_public_origin_url" },
			"[publicOrigin] Invalid configured public origin URL ignored",
		);
	}

	const trustProxy = isTrustProxyEnabled(env, logger);
	const rawProto = trustProxy
		? readFirstHeaderValue(request.headers["x-forwarded-proto"])
		: request.protocol;
	const proto: "http" | "https" =
		rawProto?.trim().toLowerCase() === "https" ? "https" : "http";

	const forwardedHost = trustProxy
		? readFirstHeaderValue(request.headers["x-forwarded-host"])
		: undefined;
	const candidateHost =
		forwardedHost && SAFE_HOST_HEADER_RE.test(forwardedHost)
			? forwardedHost
			: readFirstHeaderValue(request.headers.host);

	const allowlist = parseAllowedPublicOrigins([
		env.DENTE_ALLOWED_PUBLIC_ORIGINS,
		env.WEB_ORIGIN,
		...(options.extraAllowedOrigins ?? []),
	]);

	if (candidateHost && SAFE_HOST_HEADER_RE.test(candidateHost)) {
		const candidateOrigin = parseHttpOrigin(`${proto}://${candidateHost}`, {
			requireNoPath: true,
		});
		if (candidateOrigin) {
			if (isOriginOrHostAllowed(candidateOrigin, allowlist) || allowDevFallback) {
				return candidateOrigin;
			}
			logger?.warn(
				{ host: candidateHost, proto },
				"[publicOrigin] Untrusted Host header rejected (not in DENTE_ALLOWED_PUBLIC_ORIGINS / WEB_ORIGIN)",
			);
		}
	}

	if (allowDevFallback) {
		return parseHttpOrigin(`${proto}://${devFallbackHost}`) ?? "http://127.0.0.1:5173";
	}

	return null;
}
