/**
 * @file apps/api/src/ai/sealedGatewayTransport.ts
 * @description Single canonical transport layer for outbound AI requests via the
 * Sealed VPS AI Gateway (`@dental/cloud-relay`).
 *
 * Strictly delegates Ed25519 signing and clock-skew calibration to
 * `executeSealedAiGatewayRequestWithClockCalibration` in `modelManifestV2.ts`.
 * Direct calls to third-party provider endpoints are allowed ONLY when:
 *   1. The caller explicitly opted into user-supplied BYOK (`isByok: true`), OR
 *   2. The target is a local clinic host (e.g. loopback / LAN Ollama), OR
 *   3. `DENTE_AI_ALLOW_DIRECT_FALLBACK=1` is explicitly enabled by the operator.
 */

import { getSharedKeepAliveFetch } from "./network/proxyDispatcher.js";
import {
	executeSealedAiGatewayRequestWithClockCalibration,
	getActiveModelManifestV2,
} from "./modelManifestV2.js";
import {
	AiPrivacyBlockedError,
	isRfOrLocalAiTarget,
	isRfOrLocalUrl,
	type AiPrivacyMode,
} from "./privacy/aiPrivacyFirewall.js";

const DIRECT_LOCAL_PROVIDERS = new Set([
	"ollama",
	"local",
	"local_ollama",
	"local_vllm",
	"lmstudio",
	"llamacpp",
]);

export type SealedGatewayEndpointPath =
	| "/chat/completions"
	| "/embeddings"
	| "/audio/transcriptions"
	| "/vision/triage"
	| "/decisions";

export class SealedGatewayConfigError extends Error {
	readonly code = "SEALED_GATEWAY_CONFIG_ERROR";
	readonly statusCode = 503;

	constructor(message: string) {
		super(message);
		this.name = "SealedGatewayConfigError";
	}
}

export class SealedGatewayDirectBlockedError extends Error {
	readonly code = "SEALED_GATEWAY_DIRECT_BLOCKED";
	readonly statusCode = 403;

	constructor(message: string) {
		super(message);
		this.name = "SealedGatewayDirectBlockedError";
	}
}

export function isDirectProviderFallbackAllowed(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	return env.DENTE_AI_ALLOW_DIRECT_FALLBACK?.trim() === "1";
}

export function isLocalOnlyTarget(
	provider?: string | null,
	baseUrl?: string | null,
): boolean {
	const normProvider = (provider ?? "").trim().toLowerCase();
	if (DIRECT_LOCAL_PROVIDERS.has(normProvider)) {
		return true;
	}
	if (!baseUrl || !baseUrl.trim() || !URL.canParse(baseUrl.trim())) {
		return false;
	}
	const host = new URL(baseUrl.trim()).hostname.toLowerCase();
	return (
		host === "localhost" ||
		host === "127.0.0.1" ||
		host === "::1" ||
		host === "[::1]" ||
		host.startsWith("10.") ||
		host.startsWith("192.168.") ||
		/^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
		host.endsWith(".local")
	);
}

export function normalizeGatewayBaseUrl(rawUrl: string): string {
	return rawUrl.trim().replace(/\/+$/, "");
}

export function isRfGatewayUrl(rawUrl: string): boolean {
	const trimmed = rawUrl.trim();
	if (!URL.canParse(trimmed)) return false;
	const pathname = new URL(trimmed).pathname.toLowerCase();
	return pathname === "/rf-gateway" || pathname.startsWith("/rf-gateway/");
}

export function isSealedGatewayUrl(rawUrl: string | null | undefined): boolean {
	if (!rawUrl || !rawUrl.trim()) return false;
	const normalized = normalizeGatewayBaseUrl(rawUrl);
	const manifest = getActiveModelManifestV2();
	const knownBases = [
		process.env.DENTE_AI_GATEWAY_URL,
		process.env.DENTE_RF_AI_GATEWAY_URL,
		process.env.DENTE_RF_GATEWAY_URL,
		manifest.sealedRelayBaseUrl,
		manifest.rfRelayBaseUrl,
	]
		.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
		.map(normalizeGatewayBaseUrl);

	if (knownBases.some((base) => normalized === base || normalized.startsWith(`${base}/`))) {
		return true;
	}
	if (!URL.canParse(normalized)) return false;
	const pathname = new URL(normalized).pathname.toLowerCase();
	return (
		pathname === "/ai-gateway" ||
		pathname.startsWith("/ai-gateway/") ||
		pathname === "/rf-gateway" ||
		pathname.startsWith("/rf-gateway/")
	);
}

export interface SealedGatewayBaseUrlInput {
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly overrideUrl?: string | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
}

/**
 * Resolves the canonical Sealed VPS Gateway base URL:
 *   - `rf_only`: `overrideUrl` -> `DENTE_RF_AI_GATEWAY_URL` -> `DENTE_RF_GATEWAY_URL` -> `manifest.rfRelayBaseUrl`
 *   - default (`anonymized_cloud`): `overrideUrl` -> `DENTE_AI_GATEWAY_URL` -> `manifest.sealedRelayBaseUrl`
 */
export function resolveSealedGatewayBaseUrl(
	input: SealedGatewayBaseUrlInput = {},
): string {
	const env = input.env ?? process.env;
	const manifest = getActiveModelManifestV2();
	const override = input.overrideUrl?.trim();

	if (input.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние модели отключены политикой приватности клиники.",
			"disabled",
		);
	}

	if (input.privacyMode === "rf_only") {
		const rfUrl = (
			override ||
			env.DENTE_RF_AI_GATEWAY_URL?.trim() ||
			env.DENTE_RF_GATEWAY_URL?.trim() ||
			manifest.rfRelayBaseUrl?.trim() ||
			""
		).replace(/\/+$/, "");

		if (!rfUrl) {
			throw new SealedGatewayConfigError(
				"Не настроен адрес защищённого шлюза РФ (/rf-gateway/v1).",
			);
		}
		if (!isRfOrLocalUrl(rfUrl)) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				"В режиме хранения данных в РФ разрешён только маршрут /rf-gateway/v1 или локальный адрес клиники.",
				"rf_only",
			);
		}
		return rfUrl;
	}

	const defaultUrl = (
		override ||
		env.DENTE_AI_GATEWAY_URL?.trim() ||
		manifest.sealedRelayBaseUrl?.trim() ||
		""
	).replace(/\/+$/, "");

	if (!defaultUrl) {
		throw new SealedGatewayConfigError(
			"Не настроен адрес защищённого ИИ-шлюза (DENTE_AI_GATEWAY_URL / sealedRelayBaseUrl).",
		);
	}
	return defaultUrl;
}

export interface SealedGatewayCredentials {
	readonly licenseId: string;
	readonly privateKeyPem: string;
}

export function resolveSealedGatewayCredentials(
	env: NodeJS.ProcessEnv = process.env,
): SealedGatewayCredentials | null {
	const licenseId = (
		env.DENTE_AI_GATEWAY_LICENSE_ID ??
		env.DENTE_GATEWAY_LICENSE_ID ??
		env.DENTE_LICENSE_ID ??
		""
	).trim();
	const rawPrivKey = (
		env.DENTE_AI_GATEWAY_PRIVATE_KEY_PEM ??
		env.DENTE_GATEWAY_PRIVATE_KEY_PEM ??
		env.CLOUD_RELAY_PRIVATE_KEY_PEM ??
		""
	).trim();
	if (!licenseId || !rawPrivKey) {
		return null;
	}
	return {
		licenseId,
		privateKeyPem: rawPrivKey.replace(/\\n/g, "\n"),
	};
}

/**
 * Resolves the outbound URL for an AI call. Forces Sealed VPS Gateway by default;
 * direct provider base URLs are permitted only for explicit BYOK, local clinic hosts,
 * or when `DENTE_AI_ALLOW_DIRECT_FALLBACK=1`.
 */
export function resolveOutboundAiBaseUrl(input: {
	readonly provider?: string | undefined;
	readonly requestedBaseUrl?: string | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly isByok?: boolean | undefined;
	readonly allowDirectFallback?: boolean | undefined;
	readonly env?: NodeJS.ProcessEnv | undefined;
}): {
	readonly baseUrl: string;
	readonly usedSealedRelay: boolean;
} {
	const env = input.env ?? process.env;
	const directAllowed =
		input.allowDirectFallback ?? isDirectProviderFallbackAllowed(env);
	const requested = input.requestedBaseUrl?.trim().replace(/\/+$/, "");

	if (input.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние модели отключены политикой приватности клиники.",
			"disabled",
			input.provider,
		);
	}

	// Explicit BYOK or local clinic host uses its configured endpoint directly
	if (input.isByok || isLocalOnlyTarget(input.provider, requested)) {
		if (
			input.privacyMode === "rf_only" &&
			!isRfOrLocalAiTarget(input.provider ?? "", requested)
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`Провайдер "${input.provider ?? "unknown"}" недоступен в режиме хранения данных в РФ.`,
				"rf_only",
				input.provider,
			);
		}
		if (requested) {
			return {
				baseUrl: requested,
				usedSealedRelay: isSealedGatewayUrl(requested),
			};
		}
	}

	// If caller explicitly passed a Sealed Gateway URL, keep it (still enforcing rf_only)
	if (requested && isSealedGatewayUrl(requested)) {
		if (input.privacyMode === "rf_only" && !isRfOrLocalUrl(requested)) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				"В режиме хранения данных в РФ разрешён только маршрут /rf-gateway/v1.",
				"rf_only",
				input.provider,
			);
		}
		return {
			baseUrl: requested,
			usedSealedRelay: true,
		};
	}

	// Operator explicitly opted into direct provider fallback
	if (directAllowed && requested) {
		if (
			input.privacyMode === "rf_only" &&
			!isRfOrLocalAiTarget(input.provider ?? "", requested)
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`Провайдер "${input.provider ?? "unknown"}" недоступен в режиме хранения данных в РФ.`,
				"rf_only",
				input.provider,
			);
		}
		return {
			baseUrl: requested,
			usedSealedRelay: false,
		};
	}

	const gatewayBaseUrl = resolveSealedGatewayBaseUrl({
		privacyMode: input.privacyMode,
		env,
	});
	return {
		baseUrl: gatewayBaseUrl,
		usedSealedRelay: true,
	};
}

/**
 * Splits a full gateway URL (e.g. `https://host/ai-gateway/v1/chat/completions`) into
 * `{ gatewayBaseUrl, path }` so the Ed25519 signature binds the canonical path expected
 * by `@dental/cloud-relay`.
 */
export function splitGatewayUrlAndPath(
	fullUrl: string,
	fallbackPath = "/chat/completions",
): { readonly gatewayBaseUrl: string; readonly path: string } {
	const parsed = new URL(fullUrl);
	const pathname = parsed.pathname || fallbackPath;
	const match = pathname.match(/^(\/(?:ai-gateway|rf-gateway)(?:\/v1)?)(\/.*)$/);
	if (match && match[1] && match[2]) {
		return {
			gatewayBaseUrl: `${parsed.origin}${match[1]}`,
			path: match[2],
		};
	}
	const lastSlash = pathname.lastIndexOf("/");
	if (lastSlash > 0) {
		return {
			gatewayBaseUrl: `${parsed.origin}${pathname.slice(0, lastSlash)}`,
			path: pathname.slice(lastSlash),
		};
	}
	return {
		gatewayBaseUrl: parsed.origin,
		path: pathname.startsWith("/") ? pathname : `/${pathname}`,
	};
}

export interface ExecuteSealedGatewayRequestInput {
	readonly gatewayBaseUrl?: string | undefined;
	readonly path: SealedGatewayEndpointPath | string;
	readonly method?: "POST" | "GET" | undefined;
	readonly body: string | Uint8Array;
	readonly contentType?: string | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly dataResidency?: "standard" | "rf_only" | undefined;
	readonly credentials?: SealedGatewayCredentials | null | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly nowFn?: (() => number) | undefined;
	readonly initialClockOffsetMs?: number | undefined;
	readonly extraHeaders?: Record<string, string> | undefined;
}

export interface ExecuteSealedGatewayRequestResult {
	readonly response: Response;
	readonly attempts: number;
	readonly calibrated: boolean;
	readonly clockOffsetMs: number;
	readonly serverNowIso: string | null;
	readonly targetUrl: string;
}

/**
 * Executes an authenticated request against the Sealed VPS AI Gateway.
 * Reuses `executeSealedAiGatewayRequestWithClockCalibration` directly for Ed25519
 * signing, nonces, and clock-skew retry (zero duplication).
 * Never attaches third-party provider API keys.
 */
export async function executeSealedGatewayRequest(
	input: ExecuteSealedGatewayRequestInput,
): Promise<ExecuteSealedGatewayRequestResult> {
	const dataResidency =
		input.dataResidency ??
		(input.privacyMode === "rf_only" ? "rf_only" : "standard");
	const gatewayBaseUrl = resolveSealedGatewayBaseUrl({
		privacyMode: input.privacyMode ?? (dataResidency === "rf_only" ? "rf_only" : undefined),
		overrideUrl: input.gatewayBaseUrl,
	});
	const normalizedPath = input.path.startsWith("/") ? input.path : `/${input.path}`;
	const targetUrl = `${gatewayBaseUrl}${normalizedPath}`;
	const credentials =
		input.credentials === undefined
			? resolveSealedGatewayCredentials()
			: input.credentials;

	const effectiveFetchFn = input.fetchFn ?? getSharedKeepAliveFetch();
	if (credentials) {
		const signed = await executeSealedAiGatewayRequestWithClockCalibration({
			gatewayBaseUrl,
			path: normalizedPath,
			method: input.method ?? "POST",
			licenseId: credentials.licenseId,
			privateKeyPem: credentials.privateKeyPem,
			body: input.body,
			contentType: input.contentType ?? "application/json",
			dataResidency,
			fetchFn: effectiveFetchFn,
			signal: input.signal,
			nowFn: input.nowFn,
			initialClockOffsetMs: input.initialClockOffsetMs,
			extraHeaders: input.extraHeaders,
		});
		return {
			...signed,
			targetUrl,
		};
	}

	// Session/token-less fallback only when relay credentials are absent in local dev/test
	// or a caller supplies a short-lived gateway session token via extraHeaders.
	const fetchImpl = effectiveFetchFn;
	const method = input.method ?? "POST";
	const bodyPayload =
		typeof input.body === "string"
			? input.body
			: Buffer.from(input.body);
	const headers: Record<string, string> = {
		"Content-Type": input.contentType ?? "application/json",
		"X-Dente-Data-Residency": dataResidency,
		...(input.extraHeaders ?? {}),
	};
	const gatewaySessionToken =
		process.env.DENTE_AI_GATEWAY_TOKEN?.trim() ||
		process.env.DENTE_SEALED_GATEWAY_TOKEN?.trim() ||
		"";
	if (gatewaySessionToken && !headers.Authorization && !headers.authorization) {
		headers.Authorization = `Bearer ${gatewaySessionToken}`;
	}
	const response = await fetchImpl(targetUrl, {
		method,
		headers,
		...(method === "GET" ? {} : { body: bodyPayload }),
		...(input.signal ? { signal: input.signal } : {}),
	});
	return {
		response,
		attempts: 1,
		calibrated: false,
		clockOffsetMs: 0,
		serverNowIso: response.headers.get("x-dente-server-time"),
		targetUrl,
	};
}

/**
 * Convenience helper for chat/vision JSON requests routed through the Sealed VPS Gateway.
 * Uses `executeSealedAiGatewayRequestWithClockCalibration` when Ed25519 credentials are set.
 */
export async function fetchViaSealedGateway(
	fullUrl: string,
	init: {
		readonly method?: "POST" | "GET" | undefined;
		readonly body: string | Uint8Array;
		readonly contentType?: string | undefined;
		readonly privacyMode?: AiPrivacyMode | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly fetchFn?: typeof fetch | undefined;
		readonly credentials?: SealedGatewayCredentials | null | undefined;
		readonly extraHeaders?: Record<string, string> | undefined;
	},
): Promise<Response> {
	const { gatewayBaseUrl, path } = splitGatewayUrlAndPath(fullUrl);
	const result = await executeSealedGatewayRequest({
		gatewayBaseUrl,
		path,
		method: init.method ?? "POST",
		body: init.body,
		contentType: init.contentType,
		privacyMode: init.privacyMode,
		signal: init.signal,
		fetchFn: init.fetchFn,
		credentials: init.credentials,
		extraHeaders: init.extraHeaders,
	});
	return result.response;
}
