/**
 * @file apps/api/src/speech/speechGatewayResolver.ts
 * @description Single URL resolver for all HTTP and WebSocket speech clients.
 * Default traffic routes through the Sealed VPS AI Gateway (DENTE_AI_GATEWAY_URL /
 * manifest.sealedRelayBaseUrl -> wss://.../ws/gemini-live, https://.../ai-gateway/*,
 * or /rf-gateway/* for rf_only). Direct provider endpoints are allowed ONLY when
 * isByok=true or DENTE_AI_ALLOW_DIRECT_FALLBACK="1".
 */

import { getActiveModelManifestV2 } from "../ai/modelManifestV2.js";
import { AiPrivacyBlockedError, type AiPrivacyMode } from "../ai/privacy/index.js";
import { resolveActiveCloudflareWhisperModel } from "../ai/router/manifestCascadeHelper.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const logger = createApiLogger("speechGatewayResolver");

export const DIRECT_GEMINI_LIVE_WS_URL =
	"wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
export const DIRECT_GEMINI_BATCH_BASE_URL =
	"https://generativelanguage.googleapis.com/v1beta/models";
export const DIRECT_GEMINI_OPENAI_BASE_URL =
	"https://generativelanguage.googleapis.com/v1beta/openai";
export const DIRECT_GROQ_OPENAI_BASE_URL = "https://api.groq.com/openai/v1";
export const DIRECT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DIRECT_DEEPGRAM_LISTEN_URL = "https://api.deepgram.com/v1/listen";

export type SpeechGatewayRouteMode = "sealed_gateway" | "rf_gateway" | "direct";

export interface ResolvedSpeechEndpoint {
	readonly url: string;
	readonly mode: SpeechGatewayRouteMode;
	readonly usesSealedGateway: boolean;
	readonly allowsQueryApiKey: boolean;
	readonly providerHost: string | null;
}

export function isDirectSpeechFallbackAllowed(): boolean {
	return (process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK ?? "").trim() === "1";
}

export function getSealedSpeechGatewayToken(): string | null {
	const token =
		process.env.DENTE_AI_GATEWAY_TOKEN?.trim() ||
		process.env.DENTE_SEALED_GATEWAY_TOKEN?.trim() ||
		"";
	return token.length > 0 ? token : null;
}

export function buildSealedSpeechAuthHeaders(
	route: ResolvedSpeechEndpoint,
): Record<string, string> {
	if (!route.usesSealedGateway) return {};
	const headers: Record<string, string> = {};
	const token = getSealedSpeechGatewayToken();
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}
	if (route.mode === "rf_gateway") {
		headers["X-Dente-Data-Residency"] = "rf_only";
	}
	return headers;
}

export function isDirectGoogleHost(rawUrl: string): boolean {
	try {
		const host = new URL(rawUrl).hostname.toLowerCase();
		return (
			host === "generativelanguage.googleapis.com" ||
			host.endsWith(".googleapis.com")
		);
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err) },
			"Failed to parse URL while checking direct Google host",
		);
		return false;
	}
}

export function parseGatewayBaseUrl(rawBaseUrl: string): {
	readonly origin: string;
	readonly wsOrigin: string;
	readonly prefix: string;
} {
	const parsed = new URL(rawBaseUrl.trim());
	const wsProtocol =
		parsed.protocol === "http:" || parsed.protocol === "ws:" ? "ws:" : "wss:";
	const wsOrigin = `${wsProtocol}//${parsed.host}`;
	const cleanPath = parsed.pathname.replace(/\/+$/, "");
	const prefix = cleanPath
		.replace(/\/(?:ai-gateway|rf-gateway)(?:\/v1|\/gemini)?$/i, "")
		.replace(/\/ws\/gemini-live$/i, "")
		.replace(/\/+$/, "");
	return {
		origin: parsed.origin,
		wsOrigin,
		prefix,
	};
}

function resolveBaseUrlForPrivacy(
	privacyMode?: AiPrivacyMode | undefined,
): { readonly baseUrl: string; readonly mode: "sealed_gateway" | "rf_gateway" } {
	const manifest = getActiveModelManifestV2();
	if (privacyMode === "rf_only") {
		const rfBase =
			process.env.DENTE_RF_AI_GATEWAY_URL?.trim() ||
			manifest.rfRelayBaseUrl?.trim() ||
			"https://relay.dentecrm.ru/rf-gateway/v1";
		return { baseUrl: rfBase, mode: "rf_gateway" };
	}
	const sealedBase =
		process.env.DENTE_AI_GATEWAY_URL?.trim() ||
		manifest.sealedRelayBaseUrl?.trim() ||
		"https://relay.dentecrm.ru/ai-gateway/v1";
	return { baseUrl: sealedBase, mode: "sealed_gateway" };
}

function safeHostname(rawUrl: string): string | null {
	try {
		return new URL(rawUrl).hostname.toLowerCase();
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err) },
			"Failed to parse hostname for resolved speech endpoint",
		);
		return null;
	}
}

function shouldUseDirectEndpoint(options?: {
	readonly isByok?: boolean | undefined;
	readonly allowDirectFallback?: boolean | undefined;
}): boolean {
	if (options?.isByok === true) return true;
	if (options?.allowDirectFallback === true) return true;
	return isDirectSpeechFallbackAllowed();
}

export function resolveSpeechGeminiLiveWsEndpoint(options?: {
	readonly explicitEndpoint?: string | undefined;
	readonly isByok?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly allowDirectFallback?: boolean | undefined;
}): ResolvedSpeechEndpoint {
	if (options?.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние голосовые сервисы отключены политикой клиники.",
			"disabled",
			"gemini_live",
		);
	}
	if (options?.privacyMode === "rf_only") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_RF_ONLY_BLOCKED",
			"Потоковое распознавание Gemini Live недоступно в режиме хранения данных в РФ.",
			"rf_only",
			"gemini_live",
		);
	}

	const explicit = options?.explicitEndpoint?.trim();
	const directAllowed = shouldUseDirectEndpoint(options);

	if (explicit) {
		const isDirectGoogle = isDirectGoogleHost(explicit);
		if (!isDirectGoogle || directAllowed) {
			const isSealed = !isDirectGoogle;
			return {
				url: explicit,
				mode: isSealed ? "sealed_gateway" : "direct",
				usesSealedGateway: isSealed,
				allowsQueryApiKey: isDirectGoogle && directAllowed,
				providerHost: safeHostname(explicit),
			};
		}
	}

	if (directAllowed) {
		return {
			url: DIRECT_GEMINI_LIVE_WS_URL,
			mode: "direct",
			usesSealedGateway: false,
			allowsQueryApiKey: true,
			providerHost: "generativelanguage.googleapis.com",
		};
	}

	const { baseUrl } = resolveBaseUrlForPrivacy(options?.privacyMode);
	const { wsOrigin, prefix } = parseGatewayBaseUrl(baseUrl);
	const wsUrl = `${wsOrigin}${prefix}/ws/gemini-live`;
	return {
		url: wsUrl,
		mode: "sealed_gateway",
		usesSealedGateway: true,
		allowsQueryApiKey: false,
		providerHost: safeHostname(wsUrl),
	};
}

export function resolveSpeechGeminiBatchEndpoint(options: {
	readonly model: string;
	readonly isByok?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly allowDirectFallback?: boolean | undefined;
}): ResolvedSpeechEndpoint {
	if (options.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние голосовые сервисы отключены политикой клиники.",
			"disabled",
			"gemini",
		);
	}
	if (options.privacyMode === "rf_only") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_RF_ONLY_BLOCKED",
			"Распознавание Gemini недоступно в режиме хранения данных в РФ.",
			"rf_only",
			"gemini",
		);
	}

	const encodedModel = encodeURIComponent(options.model.trim());
	if (shouldUseDirectEndpoint(options)) {
		const directUrl = `${DIRECT_GEMINI_BATCH_BASE_URL}/${encodedModel}:generateContent`;
		return {
			url: directUrl,
			mode: "direct",
			usesSealedGateway: false,
			allowsQueryApiKey: true,
			providerHost: "generativelanguage.googleapis.com",
		};
	}

	const { baseUrl } = resolveBaseUrlForPrivacy(options.privacyMode);
	const { origin, prefix } = parseGatewayBaseUrl(baseUrl);
	const gatewayUrl = `${origin}${prefix}/ai-gateway/gemini/v1beta/models/${encodedModel}:generateContent`;
	return {
		url: gatewayUrl,
		mode: "sealed_gateway",
		usesSealedGateway: true,
		allowsQueryApiKey: false,
		providerHost: safeHostname(gatewayUrl),
	};
}

export type SpeechAudioHttpProvider =
	| "groq_whisper"
	| "openai_transcribe"
	| "cloudflare_whisper"
	| "deepgram_streaming";

export function resolveSpeechAudioTranscriptionsEndpoint(options: {
	readonly provider: SpeechAudioHttpProvider;
	readonly isByok?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly allowDirectFallback?: boolean | undefined;
	readonly cloudflareAccountId?: string | undefined;
	readonly cloudflareModel?: string | undefined;
}): ResolvedSpeechEndpoint {
	if (options.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние голосовые сервисы отключены политикой клиники.",
			"disabled",
			options.provider,
		);
	}
	if (shouldUseDirectEndpoint(options)) {
		if (options.privacyMode === "rf_only") {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`Прямой вызов провайдера "${options.provider}" запрещён в режиме хранения данных в РФ.`,
				"rf_only",
				options.provider,
			);
		}
		if (options.provider === "groq_whisper") {
			const url = `${DIRECT_GROQ_OPENAI_BASE_URL}/audio/transcriptions`;
			return {
				url,
				mode: "direct",
				usesSealedGateway: false,
				allowsQueryApiKey: false,
				providerHost: "api.groq.com",
			};
		}
		if (options.provider === "openai_transcribe") {
			const url = `${DIRECT_OPENAI_BASE_URL}/audio/transcriptions`;
			return {
				url,
				mode: "direct",
				usesSealedGateway: false,
				allowsQueryApiKey: false,
				providerHost: "api.openai.com",
			};
		}
		if (options.provider === "deepgram_streaming") {
			return {
				url: DIRECT_DEEPGRAM_LISTEN_URL,
				mode: "direct",
				usesSealedGateway: false,
				allowsQueryApiKey: false,
				providerHost: "api.deepgram.com",
			};
		}
		const accountId = (options.cloudflareAccountId ?? "").trim();
		const model = (
			options.cloudflareModel?.trim() || resolveActiveCloudflareWhisperModel()
		).trim();
		const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
		return {
			url,
			mode: "direct",
			usesSealedGateway: false,
			allowsQueryApiKey: false,
			providerHost: "api.cloudflare.com",
		};
	}

	const { baseUrl, mode } = resolveBaseUrlForPrivacy(options.privacyMode);
	const { origin, prefix } = parseGatewayBaseUrl(baseUrl);
	const gatewaySegment = mode === "rf_gateway" ? "rf-gateway" : "ai-gateway";
	const url = `${origin}${prefix}/${gatewaySegment}/v1/audio/transcriptions`;
	return {
		url,
		mode,
		usesSealedGateway: true,
		allowsQueryApiKey: false,
		providerHost: safeHostname(url),
	};
}

export function resolveSpeechPolishBaseUrl(options: {
	readonly provider: "none" | "openai" | "groq" | "gemini" | "custom" | "yandexgpt" | "gigachat" | "ollama";
	readonly explicitBaseUrl?: string | undefined;
	readonly isByok?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly allowDirectFallback?: boolean | undefined;
}): ResolvedSpeechEndpoint | null {
	if (options.privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние языковые сервисы отключены политикой клиники.",
			"disabled",
			options.provider,
		);
	}
	const explicit = options.explicitBaseUrl?.trim().replace(/\/+$/, "");
	if (explicit) {
		const isDirectKnown =
			explicit.includes("api.openai.com") ||
			explicit.includes("api.groq.com") ||
			explicit.includes("generativelanguage.googleapis.com");
		if (isDirectKnown && options.privacyMode === "rf_only") {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`Прямой адрес "${safeHostname(explicit) ?? "unknown"}" запрещён в режиме хранения данных в РФ.`,
				"rf_only",
				options.provider,
			);
		}
		const directAllowed = shouldUseDirectEndpoint(options);
		if (!isDirectKnown || directAllowed) {
			return {
				url: explicit,
				mode: isDirectKnown ? "direct" : "sealed_gateway",
				usesSealedGateway: !isDirectKnown,
				allowsQueryApiKey: false,
				providerHost: safeHostname(explicit),
			};
		}
	}

	if (options.provider === "none") return null;

	if (
		shouldUseDirectEndpoint(options) ||
		options.provider === "ollama" ||
		options.provider === "yandexgpt" ||
		options.provider === "gigachat"
	) {
		if (
			options.privacyMode === "rf_only" &&
			(options.provider === "openai" ||
				options.provider === "groq" ||
				options.provider === "gemini")
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`Прямой вызов провайдера "${options.provider}" запрещён в режиме хранения данных в РФ.`,
				"rf_only",
				options.provider,
			);
		}
		if (options.provider === "openai") {
			return {
				url: DIRECT_OPENAI_BASE_URL,
				mode: "direct",
				usesSealedGateway: false,
				allowsQueryApiKey: false,
				providerHost: "api.openai.com",
			};
		}
		if (options.provider === "groq") {
			return {
				url: DIRECT_GROQ_OPENAI_BASE_URL,
				mode: "direct",
				usesSealedGateway: false,
				allowsQueryApiKey: false,
				providerHost: "api.groq.com",
			};
		}
		if (options.provider === "gemini") {
			return {
				url: DIRECT_GEMINI_OPENAI_BASE_URL,
				mode: "direct",
				usesSealedGateway: false,
				allowsQueryApiKey: false,
				providerHost: "generativelanguage.googleapis.com",
			};
		}
	}

	const { baseUrl, mode } = resolveBaseUrlForPrivacy(options.privacyMode);
	const { origin, prefix } = parseGatewayBaseUrl(baseUrl);
	const gatewaySegment = mode === "rf_gateway" ? "rf-gateway" : "ai-gateway";
	const url = `${origin}${prefix}/${gatewaySegment}/v1`;
	return {
		url,
		mode,
		usesSealedGateway: true,
		allowsQueryApiKey: false,
		providerHost: safeHostname(url),
	};
}

export function sanitizeUrlForLog(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		parsed.username = "";
		parsed.password = "";
		parsed.search = "";
		parsed.hash = "";
		return parsed.toString();
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err) },
			"Failed to parse URL while sanitizing for log",
		);
		return rawUrl.replace(/([?&](?:key|token|api[_-]?key)=)[^&\s]+/gi, "$1[redacted]").slice(0, 120);
	}
}
