/**
 * DENTE CRM — Canonical Typed HTTP Client Core (SSOT).
 * Enforces:
 * - Strict token order: `staffToken || clinicToken` in `Authorization: Bearer ...`
 * - Automatic RFC 9562 UUIDv7 `Idempotency-Key` on mutating requests
 * - Strict `res.ok` checking & `unwrapEnvelope` + Zod/guard runtime validation
 * - Mandatory `AbortSignal.timeout` on every network call
 */

import { generateUuidV7 } from "../sync/hashing.js";
import { parseStructuredApiError } from "../errors/structuredApiError.js";

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";

export type ResponseValidator<T> =
	| {
			readonly safeParse: (
				input: unknown,
			) => { readonly success: true; readonly data: T } | { readonly success: false; readonly error: unknown };
	  }
	| ((input: unknown) => input is T);

export interface DenteApiClientConfig {
	readonly baseUrl: string;
	readonly getStaffToken?: (() => string | null | undefined) | undefined;
	readonly getClinicToken?: (() => string | null | undefined) | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly defaultTimeoutMs?: number | undefined;
	readonly defaultHeaders?: Readonly<Record<string, string>> | undefined;
	readonly onWarning?: ((message: string, meta?: Record<string, unknown>) => void) | undefined;
}

export interface ApiRequestOptions<TResponse = unknown> {
	readonly method: HttpMethod;
	readonly path: string;
	readonly params?: Readonly<Record<string, string | number | boolean>> | undefined;
	readonly query?: Readonly<Record<string, string | number | boolean | undefined | null>> | undefined;
	readonly body?: unknown;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly requiresIdempotency?: boolean | undefined;
	readonly unwrapEnvelope?: boolean | undefined;
	readonly timeoutMs?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly validate?: ResponseValidator<TResponse> | undefined;
}

export class DenteApiError extends Error {
	public readonly status: number;
	public readonly code: string;
	public readonly details: unknown;

	constructor(message: string, status: number, code = "ApiError", details: unknown = undefined) {
		super(message);
		this.name = "DenteApiError";
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Unwraps `{ data: ... }` API response envelopes cleanly without blind casts.
 */
export function unwrapEnvelope(raw: unknown): unknown {
	if (isPlainRecord(raw) && "data" in raw && raw.data !== undefined) {
		return raw.data;
	}
	return raw;
}

export function resolveAuthorizationToken(config: Pick<DenteApiClientConfig, "getStaffToken" | "getClinicToken">): string | null {
	const staffToken = config.getStaffToken?.()?.trim();
	if (staffToken) {
		return staffToken;
	}
	const clinicToken = config.getClinicToken?.()?.trim();
	if (clinicToken) {
		return clinicToken;
	}
	return null;
}

export function buildPathWithParams(
	pathTemplate: string,
	params?: Readonly<Record<string, string | number | boolean>>,
): string {
	const normalizedTemplate = pathTemplate.replace(/\{([^}]+)\}/g, ":$1");
	const effectiveParams = params ?? {};
	return normalizedTemplate.replace(/:([A-Za-z0-9_]+)(\??)/g, (full, key: string, optionalMark: string) => {
		const rawVal = effectiveParams[key];
		if (rawVal !== undefined) {
			return encodeURIComponent(String(rawVal));
		}
		if (optionalMark === "?") {
			// Optional path parameter without value — drop the segment instead of leaking ":key?".
			return "";
		}
		// Honest failure: a missing required path parameter is a caller contract bug,
		// never a silent request to a literal ":key" route (8zq/8bi — zero silent failures).
		throw new DenteApiError(
			`Missing required path parameter ":${key}" for request path "${pathTemplate}"`,
			0,
			"ContractValidationError",
			{ pathTemplate, missingParameter: key },
		);
	});
}

export function buildRequestUrl(
	baseUrl: string,
	pathTemplate: string,
	params?: Readonly<Record<string, string | number | boolean>>,
	query?: Readonly<Record<string, string | number | boolean | undefined | null>>,
): string {
	const resolvedPath = buildPathWithParams(pathTemplate, params);
	const cleanBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
	const cleanPath = resolvedPath.startsWith("/") ? resolvedPath : `/${resolvedPath}`;
	const url = new URL(`${cleanBase}${cleanPath}`);
	if (query) {
		for (const [k, v] of Object.entries(query)) {
			if (v !== undefined && v !== null) {
				url.searchParams.set(k, String(v));
			}
		}
	}
	return url.toString();
}

function extractErrorDetails(
	payload: unknown,
	rawText: string,
	status: number,
): { readonly code: string; readonly message: string; readonly details: unknown } {
	if (isPlainRecord(payload)) {
		// Canonical structured error envelope first (SSOT: errors/structuredApiError.ts):
		// `{ ok: false, error: { code, params?, retryable?, recoveryAction?, message } }`.
		// Keep code/retryable/recoveryAction/params — UI needs them for honest retry actions.
		const structured = parseStructuredApiError(payload);
		if (structured) {
			return { code: structured.code, message: structured.message, details: payload };
		}
		const code =
			typeof payload.error === "string" && payload.error.trim()
				? payload.error.trim()
				: `HttpStatus${status}`;
		const message =
			typeof payload.message === "string" && payload.message.trim()
				? payload.message.trim()
				: typeof payload.error === "string" && payload.error.trim()
					? payload.error.trim()
					: `HTTP ${status} request failed`;
		return { code, message, details: payload };
	}
	const preview = rawText.trim().slice(0, 300);
	return {
		code: `HttpStatus${status}`,
		message: preview || `HTTP ${status} request failed`,
		details: preview || undefined,
	};
}

function validateParsedPayload<TResponse>(
	raw: unknown,
	candidate: unknown,
	validator: ResponseValidator<TResponse>,
	status: number,
): TResponse {
	if (typeof validator === "function") {
		if (validator(candidate)) {
			return candidate;
		}
		if (candidate !== raw && validator(raw)) {
			return raw;
		}
		throw new DenteApiError("Response payload failed runtime type guard", status, "ContractValidationError");
	}
	const parsed = validator.safeParse(candidate);
	if (parsed.success) {
		return parsed.data;
	}
	if (candidate !== raw) {
		const rawParsed = validator.safeParse(raw);
		if (rawParsed.success) {
			return rawParsed.data;
		}
	}
	throw new DenteApiError(
		"Response payload failed Zod contract validation",
		status,
		"ContractValidationError",
		parsed.error,
	);
}

export interface CombinedRequestAbortSignal {
	readonly signal: AbortSignal;
	readonly cleanup: () => void;
}

function createTimeoutAbortReason(): Error {
	if (typeof DOMException === "function") {
		return new DOMException("The operation timed out.", "TimeoutError");
	}
	const err = new Error("The operation timed out.");
	err.name = "TimeoutError";
	return err;
}

/**
 * Safely combines a request timeout with an optional external AbortSignal.
 * Falls back cleanly on runtimes without `AbortSignal.timeout` / `AbortSignal.any`,
 * short-circuits pre-aborted signals with 0 timers/listeners, skips timers for
 * non-positive timeouts, calls `.unref?.()` when available, and exposes an
 * idempotent `cleanup()` to release timers and abort listeners in `finally`.
 */
export function combineRequestAbortSignal(
	timeoutMs: number | undefined,
	externalSignal?: AbortSignal | undefined,
): CombinedRequestAbortSignal {
	if (externalSignal?.aborted) {
		return { signal: externalSignal, cleanup: () => {} };
	}

	const hasValidTimeout =
		typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0;
	const safeTimeoutMs = hasValidTimeout ? Math.max(1, Math.floor(timeoutMs)) : 0;

	if (!hasValidTimeout) {
		return {
			signal: externalSignal ?? new AbortController().signal,
			cleanup: () => {},
		};
	}

	const hasNativeTimeout =
		typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function";
	const hasNativeAny =
		typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function";

	if (!externalSignal && hasNativeTimeout) {
		return {
			signal: AbortSignal.timeout(safeTimeoutMs),
			cleanup: () => {},
		};
	}

	if (externalSignal && hasNativeAny && hasNativeTimeout) {
		return {
			signal: AbortSignal.any([externalSignal, AbortSignal.timeout(safeTimeoutMs)]),
			cleanup: () => {},
		};
	}

	const controller = new AbortController();
	let cleaned = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let onAbort: (() => void) | null = null;

	const cleanup = (): void => {
		if (cleaned) return;
		cleaned = true;
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		if (externalSignal && onAbort) {
			externalSignal.removeEventListener("abort", onAbort);
			onAbort = null;
		}
	};

	if (externalSignal) {
		onAbort = (): void => {
			cleanup();
			controller.abort(externalSignal.reason);
		};
		externalSignal.addEventListener("abort", onAbort, { once: true });
	}

	timer = setTimeout(() => {
		timer = null;
		cleanup();
		controller.abort(createTimeoutAbortReason());
	}, safeTimeoutMs);
	if (
		typeof timer === "object" &&
		timer !== null &&
		"unref" in timer &&
		typeof timer.unref === "function"
	) {
		timer.unref();
	}

	return {
		signal: controller.signal,
		cleanup,
	};
}

const MUTATION_METHODS = new Set<HttpMethod>(["POST", "PUT", "PATCH", "DELETE"]);

export class DenteApiClient {
	private readonly config: DenteApiClientConfig;

	constructor(config: DenteApiClientConfig) {
		this.config = config;
	}

	public buildHeaders(options: {
		readonly method: HttpMethod;
		readonly headers?: Readonly<Record<string, string>> | undefined;
		readonly idempotencyKey?: string | undefined;
		readonly requiresIdempotency?: boolean | undefined;
		readonly hasBody?: boolean | undefined;
	}): Record<string, string> {
		const result: Record<string, string> = {
			accept: "application/json",
			...(this.config.defaultHeaders ?? {}),
			...(options.headers ?? {}),
		};

		const hasAuthHeader = Object.keys(result).some((k) => k.toLowerCase() === "authorization");
		if (!hasAuthHeader) {
			const token = resolveAuthorizationToken(this.config);
			if (token) {
				result.Authorization = `Bearer ${token}`;
			}
		}

		if (options.hasBody) {
			const hasContentType = Object.keys(result).some((k) => k.toLowerCase() === "content-type");
			if (!hasContentType) {
				result["Content-Type"] = "application/json";
			}
		}

		const needsIdempotency =
			options.requiresIdempotency ?? MUTATION_METHODS.has(options.method);
		if (needsIdempotency) {
			const hasIdemHeader = Object.keys(result).some((k) => k.toLowerCase() === "idempotency-key");
			if (!hasIdemHeader) {
				result["Idempotency-Key"] = options.idempotencyKey ?? generateUuidV7();
			}
		}

		return result;
	}

	public async request<TResponse>(
		options: ApiRequestOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public async request(options: ApiRequestOptions<unknown>): Promise<unknown>;
	public async request<TResponse>(options: ApiRequestOptions<TResponse>): Promise<unknown> {
		const fetchImpl = this.config.fetchFn ?? globalThis.fetch;
		const url = buildRequestUrl(this.config.baseUrl, options.path, options.params, options.query);
		const hasBody =
			options.body !== undefined && options.method !== "GET" && options.method !== "HEAD";

		const headers = this.buildHeaders({
			method: options.method,
			headers: options.headers,
			idempotencyKey: options.idempotencyKey,
			requiresIdempotency: options.requiresIdempotency,
			hasBody,
		});

		let serializedBody: string | undefined;
		if (hasBody) {
			serializedBody = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
		}

		const timeoutMs = options.timeoutMs ?? this.config.defaultTimeoutMs ?? 30_000;
		const { signal: combinedSignal, cleanup: cleanupAbort } = combineRequestAbortSignal(
			timeoutMs,
			options.signal,
		);

		let res: Response;
		let rawText: string;
		try {
			res = await fetchImpl(url, {
				method: options.method,
				headers,
				signal: combinedSignal,
				...(serializedBody !== undefined ? { body: serializedBody } : {}),
			});

			if (!res.ok) {
				let rawErrorText = "";
				let parsedErrorPayload: unknown = null;
				try {
					rawErrorText = await res.text();
					if (rawErrorText.trim().length > 0) {
						parsedErrorPayload = JSON.parse(rawErrorText);
					}
				} catch (err: unknown) {
					this.config.onWarning?.("Failed to parse HTTP error body as JSON", {
						status: res.status,
						url,
						err: err instanceof Error ? err.message : String(err),
					});
				}
				const info = extractErrorDetails(parsedErrorPayload, rawErrorText, res.status);
				throw new DenteApiError(info.message, res.status, info.code, info.details);
			}

			if (res.status === 204) {
				return undefined;
			}

			rawText = await res.text();
		} finally {
			cleanupAbort();
		}
		if (!rawText.trim()) {
			return undefined;
		}

		let parsedJson: unknown;
		try {
			parsedJson = JSON.parse(rawText);
		} catch (err: unknown) {
			throw new DenteApiError(
				`Invalid JSON response from ${options.method} ${options.path}: ${err instanceof Error ? err.message : String(err)}`,
				res.status,
				"InvalidJsonResponse",
			);
		}

		const candidate = options.unwrapEnvelope === false ? parsedJson : unwrapEnvelope(parsedJson);
		if (options.validate) {
			return validateParsedPayload(parsedJson, candidate, options.validate, res.status);
		}
		return candidate;
	}
}
