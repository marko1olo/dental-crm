/**
 * modelAdapters.ts — Request Payload Formatter and Tool Call Argument Parser
 */

import * as dns from "node:dns/promises";
import * as net from "node:net";
import {
	type AgentRouterChatParams,
	type AgentRouterToolCall,
	type GeminiHealthCheckResult,
	DEFAULT_CLINICAL_TEMPERATURE,
	DEFAULT_GEMINI_BASE_URL,
	DEFAULT_GEMINI_MODEL,
	MIN_REASONING_MAX_TOKENS,
	SUPPORTED_GEMINI_MODELS,
} from "./routerTypes.js";
import { maskApiKey } from "./keyPoolManager.js";
import { isForbiddenPrivateIp } from "../../services/telephony/telephonySecurity.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("aiModelAdapters");

async function safeReadErrorBody(response: Response, context: string): Promise<string> {
	try {
		return await response.text();
	} catch (err) {
		logger.debug({ err: safeLogError(err), context, status: response.status }, "[aiModelAdapters] Failed reading error response body");
		return "";
	}
}

/**
 * Checks whether the given model name belongs to Google Gemini family.
 */
export function isGeminiModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const lower = model.toLowerCase();
	return (
		lower.includes("gemini") ||
		lower.includes("gemma") ||
		SUPPORTED_GEMINI_MODELS.some((m) => lower.includes(m))
	);
}

/**
 * Returns the effective base URL for Google Gemini API OpenAI-compatible endpoint.
 */
export function getGeminiBaseUrl(): string {
	const configured =
		process.env.GEMINI_BASE_URL || process.env.GOOGLE_BASE_URL;
	if (configured && typeof configured === "string" && configured.trim()) {
		return configured.trim().replace(/\/+$/, "");
	}
	return DEFAULT_GEMINI_BASE_URL;
}

/**
 * Collects Google Gemini API key candidates from environment variables without throwing.
 */
export function getGeminiApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}

	const candidates: string[] = [];
	const envKeys = [
		process.env.GEMINI_API_KEY,
		process.env.GOOGLE_API_KEY,
		process.env.GEMINI_API_KEYS,
		process.env.GOOGLE_API_KEYS,
	];

	for (const envVal of envKeys) {
		if (!envVal || typeof envVal !== "string") continue;
		for (const k of envVal.split(",")) {
			const trimmed = k.trim();
			if (trimmed.length > 0 && !candidates.includes(trimmed)) {
				candidates.push(trimmed);
			}
		}
	}

	return candidates;
}

/**
 * Live health-check probe for Google Gemini API key availability without leaking secrets.
 */
export async function validateGeminiApiKeyLive(
	apiKey: string,
	fetchFn: typeof fetch = globalThis.fetch,
	targetModel: string = DEFAULT_GEMINI_MODEL,
): Promise<GeminiHealthCheckResult> {
	const baseUrl = getGeminiBaseUrl();
	const keyMask = maskApiKey(apiKey);
	const start = Date.now();

	if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
		return {
			valid: false,
			model: targetModel,
			keyMask: "gemini...none",
			latencyMs: 0,
			baseUrl,
			error: "Gemini API key is empty or missing",
		};
	}

	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);

		// Lightweight probe using chat completions endpoint with 1 token
		const response = await fetchFn(`${baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${apiKey}`,
				"x-goog-api-key": apiKey,
			},
			body: JSON.stringify({
				model: targetModel,
				messages: [{ role: "user", content: "ping" }],
				max_tokens: 1,
				temperature: 0.1,
			}),
			signal: controller.signal,
		});

		clearTimeout(timeout);
		const latencyMs = Date.now() - start;

		if (response.ok) {
			return {
				valid: true,
				model: targetModel,
				keyMask,
				latencyMs,
				baseUrl,
			};
		}

		const errBody = await safeReadErrorBody(response, "validateGeminiApiKeyLive");
		return {
			valid: false,
			model: targetModel,
			keyMask,
			latencyMs,
			baseUrl,
			error: `HTTP ${response.status}: ${errBody.slice(0, 150)}`,
		};
	} catch (err) {
		const latencyMs = Date.now() - start;
		return {
			valid: false,
			model: targetModel,
			keyMask,
			latencyMs,
			baseUrl,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

export interface SsrfBaseUrlValidationResult {
	valid: boolean;
	error?: string | undefined;
	normalizedUrl?: string | undefined;
}

const FORBIDDEN_HOSTNAMES = new Set([
	"localhost",
	"localhost.localdomain",
	"ip6-localhost",
	"ip6-loopback",
	"metadata.google.internal",
	"metadata.goog",
	"0.0.0.0",
]);

/**
 * Validates that a custom BYOK AI provider baseUrl is safe against SSRF
 * (blocks loopback, link-local cloud metadata, RFC1918 private networks, and non-HTTPS in production).
 */
export async function validateSsrfSafeAiBaseUrl(
	rawUrl: string,
): Promise<SsrfBaseUrlValidationResult> {
	const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
	if (!trimmed) {
		return { valid: false, error: "URL провайдера ИИ не может быть пустым" };
	}

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch (err) {
		logger.debug({ err: safeLogError(err) }, "[aiModelAdapters] Invalid provider URL format");
		return { valid: false, error: "Некорректный формат URL провайдера ИИ" };
	}

	if (parsed.username || parsed.password) {
		return {
			valid: false,
			error: "URL провайдера ИИ не должен содержать учётные данные",
		};
	}

	if (process.env.NODE_ENV === "production") {
		if (parsed.protocol !== "https:") {
			return {
				valid: false,
				error: "В production разрешены только HTTPS URL провайдеров ИИ",
			};
		}
	} else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return {
			valid: false,
			error: "Поддерживаются только протоколы HTTP и HTTPS",
		};
	}

	const rawHost = parsed.hostname.toLowerCase();
	const host =
		rawHost.startsWith("[") && rawHost.endsWith("]")
			? rawHost.slice(1, -1)
			: rawHost;

	if (
		!host ||
		FORBIDDEN_HOSTNAMES.has(host) ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal")
	) {
		return {
			valid: false,
			error: "Локальные и внутренние адреса запрещены политикой SSRF",
		};
	}

	if (net.isIP(host) !== 0) {
		if (isForbiddenPrivateIp(host)) {
			return {
				valid: false,
				error: "Приватные и loopback IP-адреса запрещены политикой SSRF",
			};
		}
		return { valid: true, normalizedUrl: trimmed.replace(/\/+$/, "") };
	}

	try {
		const resolved = await dns.lookup(host, { all: true });
		for (const entry of resolved) {
			if (isForbiddenPrivateIp(entry.address)) {
				return {
					valid: false,
					error: "Домен разрешается в приватный или loopback IP-адрес (SSRF)",
				};
			}
		}
	} catch (err) {
		// Offline/unresolvable hostnames fall through to fetch/timeout without leaking internal IPs
		logger.debug({ err: safeLogError(err), host }, "[aiModelAdapters] DNS lookup skipped/failed for AI baseUrl");
	}

	return { valid: true, normalizedUrl: trimmed.replace(/\/+$/, "") };
}

export interface UniversalKeyValidationResult {
	valid: boolean;
	provider: string;
	model: string;
	keyMask: string;
	latencyMs: number;
	baseUrl: string;
	error?: string | undefined;
}

/**
 * Universal live health-check probe for BYOK API keys (Gemini, OpenAI, DeepSeek, Custom).
 */
export async function validateUniversalApiKeyLive(
	provider: string,
	apiKey: string,
	targetModel?: string,
	customBaseUrl?: string,
	fetchFn: typeof fetch = globalThis.fetch,
): Promise<UniversalKeyValidationResult> {
	const prov = (provider || "gemini").toLowerCase();
	const keyMask = maskApiKey(apiKey);
	const start = Date.now();

	if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
		return {
			valid: false,
			provider: prov,
			model: targetModel || "default",
			keyMask: "...none",
			latencyMs: 0,
			baseUrl: customBaseUrl || "",
			error: "API-ключ не заполнен",
		};
	}

	if (customBaseUrl && customBaseUrl.trim()) {
		const ssrfCheck = await validateSsrfSafeAiBaseUrl(customBaseUrl);
		if (!ssrfCheck.valid) {
			return {
				valid: false,
				provider: prov,
				model: targetModel || "default",
				keyMask,
				latencyMs: Date.now() - start,
				baseUrl: customBaseUrl,
				error: ssrfCheck.error ?? "URL заблокирован политикой SSRF",
			};
		}
	}

	if (prov === "gemini") {
		const res = await validateGeminiApiKeyLive(apiKey, fetchFn, targetModel || DEFAULT_GEMINI_MODEL);
		return {
			valid: res.valid,
			provider: "gemini",
			model: res.model,
			keyMask: res.keyMask,
			latencyMs: res.latencyMs,
			baseUrl: res.baseUrl,
			error: res.error,
		};
	}

	if (prov === "anthropic") {
		const anthropicBaseUrl = (customBaseUrl || "https://api.anthropic.com/v1").replace(/\/+$/, "");
		const model = targetModel || "claude-3-5-sonnet-20241022";
		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 8000);

			const response = await fetchFn(`${anthropicBaseUrl}/messages`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-api-key": apiKey.trim(),
					"anthropic-version": "2023-06-01",
				},
				body: JSON.stringify({
					model,
					max_tokens: 1,
					messages: [{ role: "user", content: "ping" }],
				}),
				signal: controller.signal,
			});

			clearTimeout(timeout);
			const latencyMs = Date.now() - start;

			if (response.ok) {
				return {
					valid: true,
					provider: "anthropic",
					model,
					keyMask,
					latencyMs,
					baseUrl: anthropicBaseUrl,
				};
			}

			const errBody = await safeReadErrorBody(response, "validateUniversalApiKeyLive:anthropic");
			return {
				valid: false,
				provider: "anthropic",
				model,
				keyMask,
				latencyMs,
				baseUrl: anthropicBaseUrl,
				error: `HTTP ${response.status}: ${errBody.slice(0, 150)}`,
			};
		} catch (err) {
			return {
				valid: false,
				provider: "anthropic",
				model,
				keyMask,
				latencyMs: Date.now() - start,
				baseUrl: anthropicBaseUrl,
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}

	const baseUrl = (
		customBaseUrl ||
		(prov === "deepseek"
			? "https://api.deepseek.com/v1"
			: prov === "groq"
				? "https://api.groq.com/openai/v1"
				: "https://api.openai.com/v1")
	).replace(/\/+$/, "");
	const model =
		targetModel ||
		(prov === "deepseek"
			? "deepseek-chat"
			: prov === "groq"
				? "llama-3.3-70b-versatile"
				: "gpt-4o-mini");

	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);

		const response = await fetchFn(`${baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${apiKey.trim()}`,
			},
			body: JSON.stringify({
				model,
				messages: [{ role: "user", content: "ping" }],
				max_tokens: 1,
			}),
			signal: controller.signal,
		});

		clearTimeout(timeout);
		const latencyMs = Date.now() - start;

		if (response.ok) {
			return {
				valid: true,
				provider: prov,
				model,
				keyMask,
				latencyMs,
				baseUrl,
			};
		}

		const errBody = await safeReadErrorBody(response, `validateUniversalApiKeyLive:${prov}`);
		return {
			valid: false,
			provider: prov,
			model,
			keyMask,
			latencyMs,
			baseUrl,
			error: `HTTP ${response.status}: ${errBody.slice(0, 150)}`,
		};
	} catch (err) {
		return {
			valid: false,
			provider: prov,
			model,
			keyMask,
			latencyMs: Date.now() - start,
			baseUrl,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

/**
 * Checks whether the given model name belongs to Groq provider family.
 */
export function isGroqModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const lower = model.toLowerCase();
	return (
		lower.includes("llama") ||
		lower.includes("mixtral") ||
		lower.includes("gemma") ||
		lower.includes("qwen") ||
		lower.includes("groq")
	);
}

/**
 * Collects Groq API key candidates from environment variables without throwing.
 */
export function getGroqApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}

	const candidates: string[] = [];
	const envKeys = [
		process.env.GROQ_API_KEY,
		process.env.GROQ_API_KEYS,
	];

	for (const envVal of envKeys) {
		if (!envVal || typeof envVal !== "string") continue;
		for (const k of envVal.split(",")) {
			const trimmed = k.trim();
			if (trimmed.length > 0 && !candidates.includes(trimmed)) {
				candidates.push(trimmed);
			}
		}
	}

	return candidates;
}

/**
 * Resolves effective API keys based on the targeted model (e.g. Gemini vs Groq vs AgentRouter).
 */
export function resolveEffectiveKeys(
	targetModel: string,
	configuredKeys: readonly string[],
): string[] {
	if (isGeminiModel(targetModel)) {
		const geminiKeys = getGeminiApiKeyCandidates();
		if (geminiKeys.length > 0) return geminiKeys;
		if (configuredKeys.length > 0) return [...configuredKeys];
	} else if (isGroqModel(targetModel)) {
		const groqKeys = getGroqApiKeyCandidates();
		if (groqKeys.length > 0) return groqKeys;
		if (configuredKeys.length > 0) return [...configuredKeys];
	}

	return configuredKeys.length > 0 ? [...configuredKeys] : [];
}

export interface ResolvedEndpoint {
	url: string;
	isGemini: boolean;
	headers: Record<string, string>;
}

/**
 * Builds endpoint URL and HTTP headers tailored for the target model provider.
 */
export function resolveRequestEndpoint(
	targetModel: string,
	defaultBaseUrl: string,
	key: string,
	stream: boolean,
): ResolvedEndpoint {
	const isGemini = isGeminiModel(targetModel);
	const baseUrl = isGemini ? getGeminiBaseUrl() : defaultBaseUrl;
	const accept = stream ? "text/event-stream" : "application/json";
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Authorization: `Bearer ${key}`,
		Accept: accept,
		"User-Agent": "opencode/1.18.25",
	};

	if (isGemini) {
		headers["x-goog-api-key"] = key;
	}

	return {
		url: `${baseUrl}/chat/completions`,
		isGemini,
		headers,
	};
}

/**
 * Safely parse JSON arguments of a tool call. Returns null on failure without throwing.
 */
export function safeParseToolArguments<T = Record<string, unknown>>(
	toolCall: AgentRouterToolCall | { function?: { arguments?: string } },
): T | null {
	const raw = toolCall?.function?.arguments;
	if (!raw || typeof raw !== "string") return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) {
			return null;
		}
		return parsed as T;
	} catch (err) {
		logger.debug({ err: safeLogError(err) }, "[aiModelAdapters] Failed to parse tool call arguments JSON");
		return null;
	}
}

/**
 * Build HTTP payload conforming to OpenAI Chat Completions standard.
 */
export function buildChatPayload(
	params: AgentRouterChatParams,
	defaultModel: string,
	stream: boolean,
): Record<string, unknown> {
	const targetModel = params.model || defaultModel;

	// DeepSeek / reasoning models need >= 4096 tokens so CoT doesn't eat the response
	const requestedMax = params.max_tokens;
	const effectiveMaxTokens =
		requestedMax !== undefined
			? Math.max(MIN_REASONING_MAX_TOKENS, requestedMax)
			: MIN_REASONING_MAX_TOKENS;

	const payload: Record<string, unknown> = {
		model: targetModel,
		messages: params.messages,
		temperature: params.temperature ?? DEFAULT_CLINICAL_TEMPERATURE,
		max_tokens: effectiveMaxTokens,
		stream,
	};

	if (params.top_p !== undefined) payload.top_p = params.top_p;
	if (params.frequency_penalty !== undefined)
		payload.frequency_penalty = params.frequency_penalty;
	if (params.presence_penalty !== undefined)
		payload.presence_penalty = params.presence_penalty;
	if (params.stop !== undefined) payload.stop = params.stop;
	if (params.response_format) payload.response_format = params.response_format;

	if (params.tools && params.tools.length > 0) {
		payload.tools = params.tools;
		payload.tool_choice = params.tool_choice ?? "auto";
	}

	return payload;
}
