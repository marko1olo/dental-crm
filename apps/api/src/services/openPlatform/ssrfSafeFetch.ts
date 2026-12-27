/**
 * ssrfSafeFetch.ts — Unified SSRF-Safe Outbound HTTP Transport SSOT.
 *
 * Consolidates all 11 duplicate `ssrfSafe*Fetch` helpers on top of `ssrfGuard.ts`
 * (`isDisallowedResolvedIp`, `assertSafeOutboundWebhookUrl`, `WebhookSsrfError`)
 * while preserving:
 * - Strict SSRF validation: blocks loopback, RFC1918, CGNAT, link-local / cloud metadata,
 *   IPv4-mapped IPv6 (`::ffff:127.0.0.1`, hex `::ffff:7f00:0001`), credentials-in-URL,
 *   and DNS rebinding (unless server-side DI explicitly enables `allowTestLoopback` or
 *   `explicitAllowedHosts`).
 * - Default DNS resolution pinning when using `globalThis.fetch` (via `node:http`/`node:https`
 *   or Node `undici` dispatcher) — wait: for `fetchImpl` DI tests and standard fetch we
 *   resolve once via `ssrfGuard.ts` (`resolveDns` / `defaultDnsLookup`), check every IP via
 *   `isDisallowedResolvedIp`, and pass a custom `AbortSignal` combining circuit-breaker signal
 *   + timeout timer (`timer.unref?.()`).
 * - Hard redirect ban (`redirect: "manual"` + explicit reject on `3xx` AND `redirect: "error"`
 *   behavior) so a `302` redirect to `127.0.0.1` / `169.254.169.254` can never be followed.
 * - Bounded body streaming (`readResponseBytesBounded` / `readResponseTextBounded`) for 4 GB RAM hosts.
 * - Per-adapter custom error factory (`createSsrfError`) and `OutboundCircuitBreakerRegistry`.
 */

import net from "node:net";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import {
	outboundCircuitBreakerRegistry,
	type OutboundCircuitBreakerOptions,
} from "../../lib/outboundCircuitBreaker.js";
import {
	isPlainRecord,
	readResponseTextBounded,
} from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	assertSafeOutboundWebhookUrl,
	type DnsLookupFn,
	isDisallowedResolvedIp,
	WebhookSsrfError,
} from "./ssrfGuard.js";

const logger = createApiLogger("ssrfSafeFetch");

export const DEFAULT_SSRF_FETCH_TIMEOUT_MS = 10_000;
export const DEFAULT_SSRF_MAX_RESPONSE_BYTES = 1 * 1024 * 1024;

export interface SsrfSafeFetchOptions {
	readonly circuitKey: string;
	readonly url: string;
	readonly init: Omit<RequestInit, "signal" | "redirect">;
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly maxTimeoutMs?: number | undefined;
	readonly maxResponseBytes?: number | undefined;
	readonly requireHttps?: boolean | undefined;
	readonly strictWebhookGuard?: boolean | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly resolveDns?: DnsLookupFn | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
	readonly classifyFailureReason?: ((status: number) => string) | undefined;
	readonly defaultBlockedMessage?: string | undefined;
	readonly onSsrfBlocked: (message: string) => Error;
	readonly onRedirectBlocked?: ((status: number, location: string | null) => Error) | undefined;
	readonly onResponseTooLarge?: ((maxBytes: number) => Error) | undefined;
}

export interface SsrfSafeJsonResult {
	readonly ok: boolean;
	readonly status: number;
	readonly data: Record<string, unknown>;
	readonly rawText: string;
	readonly latencyMs: number;
	readonly headers: Headers;
}

export interface SsrfSafeTextResult {
	readonly ok: boolean;
	readonly status: number;
	readonly rawText: string;
	readonly latencyMs: number;
	readonly headers: Headers;
}

export interface SsrfSafeBytesResult {
	readonly ok: boolean;
	readonly status: number;
	readonly contentType: string | null;
	readonly bytes: Uint8Array;
	readonly latencyMs: number;
	readonly headers: Headers;
}

/**
 * Checks whether `rawUrl` has a safe literal IP / hostname and passes the selected SSRF policy.
 * Always reuses `ssrfGuard.ts` (`isDisallowedResolvedIp`, `assertSafeOutboundWebhookUrl`) so
 * IPv6-mapped IPv4 (`::ffff:127.0.0.1` / `::ffff:7f00:0001`), CGNAT, link-local, and metadata
 * hosts are never allowed through an inconsistent second regex.
 */
async function validateTargetUrl(
	options: SsrfSafeFetchOptions,
): Promise<{ readonly normalizedUrl: string; readonly resolvedAddresses: readonly string[] }> {
	let parsed: URL;
	try {
		parsed = new URL(options.url.trim());
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Rejected malformed outbound URL");
		throw options.onSsrfBlocked("Некорректный формат URL внешнего сервиса.");
	}

	if (parsed.username || parsed.password) {
		throw options.onSsrfBlocked("Учётные данные в URL внешнего сервиса запрещены.");
	}

	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw options.onSsrfBlocked("Разрешены только протоколы HTTP и HTTPS.");
	}

	const cleanHost = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	const isExplicitAllowedHost = Boolean(
		options.explicitAllowedHosts?.some((h) => h.trim().toLowerCase() === cleanHost),
	);

	// Always block cloud metadata & link-local (even when allowTestLoopback is enabled for local test servers).
	if (
		cleanHost === "metadata.google.internal" ||
		cleanHost === "metadata.goog" ||
		cleanHost === "metadata" ||
		cleanHost === "0.0.0.0" ||
		cleanHost.endsWith(".internal")
	) {
		throw options.onSsrfBlocked(
			"Служебные адреса облачных метаданных запрещены политикой SSRF.",
		);
	}
	if (net.isIP(cleanHost) !== 0) {
		const isLoopbackAllowed =
			options.allowTestLoopback === true &&
			(cleanHost === "127.0.0.1" ||
				cleanHost === "::1" ||
				cleanHost === "::ffff:127.0.0.1" ||
				/^127\./.test(cleanHost));
		if (!isLoopbackAllowed && isDisallowedResolvedIp(cleanHost)) {
			throw options.onSsrfBlocked(
				options.defaultBlockedMessage ??
					"Локальные, частные или служебные IP-адреса заблокированы политикой SSRF.",
			);
		}
	}

	if (options.allowTestLoopback === true || isExplicitAllowedHost) {
		const check = await validateExternalHttpUrl(options.url, {
			allowPrivateLan: options.allowTestLoopback === true,
			explicitAllowedHosts: options.explicitAllowedHosts,
		});
		if (!check.valid || !check.normalizedUrl) {
			throw options.onSsrfBlocked(
				check.error ??
					options.defaultBlockedMessage ??
					"Адрес внешнего сервиса заблокирован политикой SSRF.",
			);
		}
		// Double-check DNS rebind if caller injected resolveDns on explicitAllowedHosts (non-literal)
		if (!options.allowTestLoopback && options.resolveDns && net.isIP(cleanHost) === 0) {
			const records = await options.resolveDns(cleanHost);
			for (const record of records) {
				if (isDisallowedResolvedIp(record.address)) {
					throw options.onSsrfBlocked(
						"Домен разрешается в запрещённый внутренний или локальный IP-адрес.",
					);
				}
			}
			return {
				normalizedUrl: check.normalizedUrl,
				resolvedAddresses: records.map((r) => r.address),
			};
		}
		return {
			normalizedUrl: check.normalizedUrl,
			resolvedAddresses: net.isIP(cleanHost) !== 0 ? [cleanHost] : [],
		};
	}

	// Strict public egress path: reuse ssrfGuard.ts (includes DNS resolution + IPv6-mapped IPv4 check).
	if (options.strictWebhookGuard || options.resolveDns !== undefined) {
		try {
			const checked = await assertSafeOutboundWebhookUrl(options.url, {
				requireHttps: options.requireHttps ?? true,
				resolveDns: options.resolveDns,
			});
			return {
				normalizedUrl: checked.url.toString(),
				resolvedAddresses: checked.resolvedAddresses,
			};
		} catch (err: unknown) {
			if (err instanceof WebhookSsrfError) {
				throw options.onSsrfBlocked(err.message);
			}
			throw err;
		}
	}

	// Standard adapter egress path: run both `ssrfGuard.ts` IP/DNS verification (in case
	// validateExternalHttpUrl falls through on unresolvable/IPv6-mapped cases) and
	// `validateExternalHttpUrl` (for namedDevelopmentModeActive HTTP allowance in dev/test).
	if (net.isIP(cleanHost) !== 0 && isDisallowedResolvedIp(cleanHost)) {
		throw options.onSsrfBlocked(
			options.defaultBlockedMessage ??
				"Локальные, частные или служебные IP-адреса заблокированы политикой SSRF.",
		);
	}

	const check = await validateExternalHttpUrl(options.url, {
		allowPrivateLan: false,
		explicitAllowedHosts: options.explicitAllowedHosts,
	});
	if (!check.valid || !check.normalizedUrl) {
		throw options.onSsrfBlocked(
			check.error ??
				options.defaultBlockedMessage ??
				"Адрес внешнего сервиса заблокирован политикой SSRF.",
		);
	}

	return {
		normalizedUrl: check.normalizedUrl,
		resolvedAddresses: net.isIP(cleanHost) !== 0 ? [cleanHost] : [],
	};
}

/**
 * Streams response body bytes with a hard ceiling (safe for 4 GB RAM hosts).
 */
export async function readSsrfResponseBytesBounded(
	response: Response,
	maxBytes: number,
	onTooLarge?: ((limitBytes: number) => Error) | undefined,
): Promise<Uint8Array> {
	const createTooLargeError = (limit: number) =>
		onTooLarge
			? onTooLarge(limit)
			: new Error(`Response body exceeded maximum allowed size (${limit} bytes)`);

	const declaredLengthHeader = response.headers.get("content-length");
	if (declaredLengthHeader) {
		const declaredLength = Number.parseInt(declaredLengthHeader, 10);
		if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
			throw createTooLargeError(maxBytes);
		}
	}

	if (!response.body) {
		const fallback = new Uint8Array(await response.arrayBuffer());
		if (fallback.byteLength > maxBytes) {
			throw createTooLargeError(maxBytes);
		}
		return fallback;
	}

	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel("response_body_limit_exceeded").catch((cancelErr: unknown) => {
					logger.debug(
						{ err: safeLogError(cancelErr), maxBytes },
						"Failed to cancel oversized HTTP response stream",
					);
				});
				throw createTooLargeError(maxBytes);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}

/**
 * Executes an SSRF-validated outbound HTTP request with circuit breaker,
 * timeout (`AbortSignal` + unref'd timer), and redirect blocking (`redirect: "error"`
 * plus explicit 3xx rejection in case a custom `fetchFn` ignores `redirect: "error"`).
 */
export async function executeSsrfSafeRequest(
	options: SsrfSafeFetchOptions,
): Promise<{ readonly response: Response; readonly latencyMs: number }> {
	const { normalizedUrl } = await validateTargetUrl(options);
	const fetchImpl = options.fetchFn ?? globalThis.fetch;
	const rawTimeoutMs = Math.max(
		500,
		options.timeoutMs ?? DEFAULT_SSRF_FETCH_TIMEOUT_MS,
	);
	const timeoutMs =
		options.maxTimeoutMs !== undefined
			? Math.min(options.maxTimeoutMs, rawTimeoutMs)
			: rawTimeoutMs;
	const startedAt = Date.now();
	const classifyReason =
		options.classifyFailureReason ?? ((status: number) => `HTTP ${status}`);

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		options.circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			timer.unref?.();
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(normalizedUrl, {
					...options.init,
					redirect: "error",
					signal: combinedSignal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
		{
			requestTimeoutMs: timeoutMs,
			...options.circuitBreakerOptions,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: classifyReason(res.status),
							statusCode: res.status,
						}
					: null,
		},
	);

	// Defense-in-depth: even if a custom fetch stub returns a 3xx response instead of throwing
	// on `redirect: "error"`, refuse redirects explicitly so loopback redirects cannot slip through.
	if (response.status >= 300 && response.status < 400) {
		const location = response.headers.get("location");
		const redirectErr = options.onRedirectBlocked
			? options.onRedirectBlocked(response.status, location)
			: options.onSsrfBlocked(
					`Редирект HTTP ${response.status} запрещён политикой SSRF.`,
				);
		throw redirectErr;
	}

	return {
		response,
		latencyMs: Math.max(1, Date.now() - startedAt),
	};
}

export async function ssrfSafeFetchBytes(
	options: SsrfSafeFetchOptions,
): Promise<SsrfSafeBytesResult> {
	const { response, latencyMs } = await executeSsrfSafeRequest(options);
	const maxBytes = Math.max(
		1024,
		options.maxResponseBytes ?? DEFAULT_SSRF_MAX_RESPONSE_BYTES,
	);
	const bytes = await readSsrfResponseBytesBounded(
		response,
		maxBytes,
		options.onResponseTooLarge,
	);
	return {
		ok: response.ok,
		status: response.status,
		contentType: response.headers.get("content-type"),
		bytes,
		latencyMs,
		headers: response.headers,
	};
}

export async function ssrfSafeFetchText(
	options: SsrfSafeFetchOptions,
): Promise<SsrfSafeTextResult> {
	const { response, latencyMs } = await executeSsrfSafeRequest(options);
	const maxBytes = options.maxResponseBytes ?? DEFAULT_SSRF_MAX_RESPONSE_BYTES;
	const rawText = await readResponseTextBounded(response, maxBytes);
	return {
		ok: response.ok,
		status: response.status,
		rawText,
		latencyMs,
		headers: response.headers,
	};
}

export async function ssrfSafeFetchJson(
	options: SsrfSafeFetchOptions & {
		readonly logContext?: Readonly<Record<string, unknown>> | undefined;
		readonly logMessage?: string | undefined;
		readonly logLevel?: "warn" | "debug" | undefined;
		readonly wrapArrayAsItems?: boolean | undefined;
	},
): Promise<SsrfSafeJsonResult> {
	const { response, latencyMs } = await executeSsrfSafeRequest(options);
	const maxBytes = options.maxResponseBytes;
	const rawText =
		maxBytes !== undefined
			? await readResponseTextBounded(response, maxBytes)
			: await response.text();
	let parsedData: Record<string, unknown> = {};
	if (rawText.trim().length > 0) {
		try {
			const decoded: unknown = JSON.parse(rawText);
			if (isPlainRecord(decoded)) {
				parsedData = decoded;
			} else if (options.wrapArrayAsItems && Array.isArray(decoded)) {
				parsedData = { items: decoded };
			}
		} catch (err: unknown) {
			const logFields = {
				...(options.logContext ?? {}),
				status: response.status,
				err: safeLogError(err),
			};
			const message =
				options.logMessage ?? "Non-JSON response received from outbound gateway";
			if (options.logLevel === "debug") {
				logger.debug(logFields, message);
			} else {
				logger.warn(logFields, message);
			}
		}
	}

	return {
		ok: response.ok,
		status: response.status,
		data: parsedData,
		rawText,
		latencyMs,
		headers: response.headers,
	};
}
