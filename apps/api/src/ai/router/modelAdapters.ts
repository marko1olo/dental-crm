/**
 * modelAdapters.ts — Request Payload Formatter and Tool Call Argument Parser
 */

import * as dns from "node:dns/promises";
import * as net from "node:net";
import {
	type AgentRouterChatMessage,
	type AgentRouterChatParams,
	type AgentRouterToolCall,
	type GeminiHealthCheckResult,
	type PreFlightSkipCode,
	AGENTROUTER_DEFAULT_MAX_TOKENS,
	DEFAULT_CLINICAL_TEMPERATURE,
	DEFAULT_GEMINI_BASE_URL,
	GEMMA4_MAX_INPUT_TOKENS,
	GEMMA4_MIN_HEADROOM,
	GEMMA4_TPM_CAP,
	GROQ_GPT_OSS_MIN_HEADROOM,
	GROQ_GPT_OSS_TPM_CAP,
	GROQ_QWEN_MAX_INPUT_TOKENS,
	GROQ_QWEN_MAX_OUTPUT_TOKENS,
	MIN_REASONING_MAX_TOKENS,
} from "./routerTypes.js";
import { maskApiKey, maskKeysInText } from "./keyPoolManager.js";
import {
	normalizeRfOrLocalChatProvider,
	resolveGigaChatAccessToken,
	resolveGigaChatEndpoint,
	resolveOllamaEndpoint,
	resolveYandexGptEndpoint,
	resolveYandexModelUri,
} from "./rfProviderAdapters.js";
import { isForbiddenPrivateIp } from "../../services/telephony/telephonySecurity.js";
import {
	getActiveModelManifestV2,
	resolveDefaultRfModelFromManifest,
	resolveModelForbidsTemperatureFromManifest,
	resolveModelProviderFromManifest,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "../modelManifestV2.js";
import { resolveActivePreferredModelForProvider } from "./manifestCascadeHelper.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { namedDevelopmentModeActive } from "../../security/bypass.js";

const logger = createApiLogger("aiModelAdapters");

async function safeReadErrorBody(response: Response, context: string): Promise<string> {
	try {
		return await response.text();
	} catch (err) {
		logger.debug({ err: safeLogError(err), context, status: response.status }, "[aiModelAdapters] Failed reading error response body");
		return "";
	}
}

export const AGENTROUTER_USER_AGENT = "opencode/1.18.25";
export const DEFAULT_DENTE_USER_AGENT = "DENTE-CRM/1.0";

/**
 * Resolves HTTP User-Agent per upstream gateway requirement (`03_TRAPS` #2):
 * `agentrouter.org` requires `opencode/1.18.25`; all other providers preserve `DENTE-CRM/1.0`.
 */
export function resolveProviderUserAgent(baseUrl?: string | null): string {
	return (baseUrl ?? "").toLowerCase().includes("agentrouter.org")
		? AGENTROUTER_USER_AGENT
		: DEFAULT_DENTE_USER_AGENT;
}

/**
 * Checks whether the given model belongs to Gemma family (no thinking budget, no multimodal image_url, 16K TPM).
 */
export function isGemmaModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	return model.trim().toLowerCase().includes("gemma");
}

const EXCLUDED_GEMINI_CAPABILITY_RE = /(?:transcribe|tts|translate|image)/i;

/**
 * Checks whether the given model is a Gemini thinking-capable model (non-Gemma Gemini).
 * Per `03_TRAPS` #1, default `max_tokens` MUST NOT be clamped to 4096 because thinking tokens share that ceiling.
 */
export function isGeminiThinkingModel(
	model?: string | null,
	manifest: ModelManifestV2 = getActiveModelManifestV2(),
): boolean {
	return isGeminiModel(model, manifest) && !isGemmaModel(model);
}

/**
 * Checks whether the given model belongs to Google Gemini family using the live server ModelManifestV2.
 * Honors hot-reloaded `modelProviders` overrides (`gemini`/`google` -> true; non-proxy other providers -> false)
 * and `providerDefaults.gemini` aliases without restart.
 */
export function isGeminiModel(
	model?: string | null,
	manifest: ModelManifestV2 = getActiveModelManifestV2(),
): boolean {
	if (!model || typeof model !== "string") return false;
	const trimmed = model.trim();
	if (!trimmed) return false;
	const lower = trimmed.toLowerCase();
	const manifestProvider = resolveModelProviderFromManifest(trimmed, manifest);
	if (manifestProvider === "gemini" || manifestProvider === "google") {
		return true;
	}
	if (
		manifestProvider !== null &&
		manifestProvider !== "cloptima" &&
		manifestProvider !== "modular"
	) {
		return false;
	}
	if (lower.includes("gemini") || lower.includes("gemma")) {
		return true;
	}
	const defaultGemini = manifest.providerDefaults?.gemini?.trim().toLowerCase();
	if (defaultGemini && lower === defaultGemini) {
		return true;
	}
	return false;
}

/**
 * Returns deduplicated active Gemini-family chat/vision model IDs from the live server ModelManifestV2,
 * skipping deprecated entries and picking up hot-reloaded aliases without restart.
 */
export function getActiveSupportedGeminiModels(
	manifest: ModelManifestV2 = getActiveModelManifestV2(),
): string[] {
	const deprecated = new Set<string>();
	for (const slot of Object.values(manifest.slots)) {
		if (!slot?.deprecatedModels) continue;
		for (const raw of slot.deprecatedModels) {
			const norm = raw.trim().toLowerCase();
			if (norm) deprecated.add(norm);
		}
	}
	const seen = new Set<string>();
	const result: string[] = [];
	const pushIfActive = (raw: string | undefined): void => {
		const model = raw?.trim() ?? "";
		if (!model) return;
		const lower = model.toLowerCase();
		if (
			deprecated.has(lower) ||
			EXCLUDED_GEMINI_CAPABILITY_RE.test(lower) ||
			seen.has(lower)
		) {
			return;
		}
		seen.add(lower);
		result.push(model);
	};

	pushIfActive(manifest.providerDefaults?.gemini);
	if (manifest.modelProviders) {
		for (const [model, provider] of Object.entries(manifest.modelProviders)) {
			const normProv = provider.trim().toLowerCase();
			if (normProv === "gemini" || normProv === "google") {
				pushIfActive(model);
			}
		}
	}
	for (const slot of Object.values(manifest.slots)) {
		if (!slot) continue;
		for (const model of slot.models) {
			if (isGeminiModel(model, manifest)) {
				pushIfActive(model);
			}
		}
	}
	return result;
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
 * Resolves the default thinking Gemini model dynamically from the active server ModelManifestV2.
 * Falls back to `providerDefaults.gemini` from the active/seed manifest when no slot contains an active thinking Gemini entry.
 */
export function resolveDefaultGeminiModel(
	manifest: ModelManifestV2 = getActiveModelManifestV2(),
): string {
	const candidateSlots = [
		manifest.slots.clinical_vision,
		manifest.slots.clinical_reasoning,
		manifest.slots.chairside_fast,
	];
	for (const slot of candidateSlots) {
		if (!slot) continue;
		const deprecated = new Set(slot.deprecatedModels ?? []);
		const found = slot.models.find(
			(m) => !deprecated.has(m) && isGeminiThinkingModel(m, manifest),
		);
		if (found) return found;
	}
	return (
		resolveActivePreferredModelForProvider("gemini", { manifest }) ||
		SEED_MODEL_MANIFEST_V2.providerDefaults?.gemini ||
		""
	);
}

function scrubValidationErrorText(
	rawText: string,
	secrets: readonly (string | undefined)[],
): string {
	let sanitized = rawText;
	for (const secret of secrets) {
		const trimmed = secret?.trim();
		if (trimmed && trimmed.length >= 6 && trimmed !== "ollama") {
			sanitized = sanitized.split(trimmed).join("***REDACTED***");
		}
	}
	return maskKeysInText(sanitized);
}

/**
 * Live health-check probe for Google Gemini API key availability without leaking secrets.
 */
export async function validateGeminiApiKeyLive(
	apiKey: string,
	fetchFn: typeof fetch = globalThis.fetch,
	targetModel: string = resolveDefaultGeminiModel(),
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

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 8000);
	timeout.unref?.();

	try {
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
			error: `HTTP ${response.status}: ${scrubValidationErrorText(errBody, [apiKey]).slice(0, 150)}`,
		};
	} catch (err) {
		const latencyMs = Date.now() - start;
		return {
			valid: false,
			model: targetModel,
			keyMask,
			latencyMs,
			baseUrl,
			error: scrubValidationErrorText(err instanceof Error ? err.message : String(err), [apiKey]),
		};
	} finally {
		clearTimeout(timeout);
	}
}

export interface SsrfBaseUrlValidationResult {
	valid: boolean;
	error?: string | undefined;
	normalizedUrl?: string | undefined;
}

export interface ValidateSsrfAiBaseUrlOptions {
	readonly provider?: string | undefined;
	readonly deploymentMode?: "cloud_saas" | "on_prem" | undefined;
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

const CLOUD_METADATA_HOSTNAMES = new Set([
	"metadata.google.internal",
	"metadata.goog",
	"metadata",
	"0.0.0.0",
]);

const ON_PREM_LOCAL_PROVIDERS = new Set([
	"ollama",
	"local_ollama",
	"whisper_local",
	"local_whisper",
	"local_vllm",
	"vllm",
	"sglang",
	"local_sglang",
	"local_self_hosted",
	"lmstudio",
	"llamacpp",
	"vosk_local",
]);

const DEFAULT_ON_PREM_AI_PORTS = new Set<number>([
	80,
	443,
	8000,
	8080,
	8178,
	11434,
	1234,
]);

function isOnPremDeploymentMode(explicit?: "cloud_saas" | "on_prem"): boolean {
	if (explicit === "on_prem") return true;
	if (explicit === "cloud_saas") return false;
	return (
		process.env.IS_DESKTOP_EXE === "true" ||
		process.env.DENTE_DEPLOYMENT_MODE === "on_prem"
	);
}

function isCloudMetadataIp(ip: string): boolean {
	const normalized = ip.trim().toLowerCase();
	const v4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
	// 169.254.0.0/16 (AWS/GCP/Azure IMDS), 0.0.0.0/8
	if (/^169\.254\./.test(v4) || /^0\./.test(v4)) return true;
	// IPv6 EC2 metadata fd00:ec2::254 & link-local fe80::/10
	if (
		normalized === "fd00:ec2::254" ||
		normalized.startsWith("fe80:") ||
		normalized === "::"
	) {
		return true;
	}
	return false;
}

function resolveAllowedOnPremPorts(): Set<number> {
	const allowed = new Set(DEFAULT_ON_PREM_AI_PORTS);
	const rawExtra = process.env.DENTE_ONPREM_AI_ALLOWED_PORTS?.trim();
	if (rawExtra) {
		for (const token of rawExtra.split(",")) {
			const port = Number.parseInt(token.trim(), 10);
			if (Number.isInteger(port) && port > 0 && port <= 65535) {
				allowed.add(port);
			}
		}
	}
	return allowed;
}

function resolveEffectivePort(parsed: URL): number {
	if (parsed.port) {
		const n = Number.parseInt(parsed.port, 10);
		if (Number.isInteger(n) && n > 0) return n;
	}
	return parsed.protocol === "https:" ? 443 : 80;
}

/**
 * Validates that an AI provider baseUrl is safe against SSRF.
 * In cloud SaaS mode: blocks loopback, RFC1918 LAN, link-local metadata, and non-HTTPS in production.
 * In on-prem/desktop mode (`IS_DESKTOP_EXE=true` / `DENTE_DEPLOYMENT_MODE=on_prem`) for local providers
 * (`ollama`, `local_ollama`, `whisper_local`, `local_whisper`, `local_vllm`): allows localhost/LAN on
 * verified AI ports while strictly blocking cloud metadata (`169.254.169.254`, `fd00:ec2::254`, `0.0.0.0`).
 */
export async function validateSsrfSafeAiBaseUrl(
	rawUrl: string,
	options?: ValidateSsrfAiBaseUrlOptions,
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

	const normalizedProvider = (options?.provider ?? "").trim().toLowerCase();
	const allowOnPremLocal =
		isOnPremDeploymentMode(options?.deploymentMode) &&
		ON_PREM_LOCAL_PROVIDERS.has(normalizedProvider);

	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return {
			valid: false,
			error: "Поддерживаются только протоколы HTTP и HTTPS",
		};
	}

	// Гейт HTTPS в production — через канон bypass.ts, а не сырой NODE_ENV.
	// БЫЛО: `process.env.NODE_ENV === "production"` — при пустом/незаданном
	// NODE_ENV на реальном сервере (apps/api start-скрипт его не задаёт) гейт
	// был ОТКЛЮЧЁН. Стало fail-closed: HTTP разрешён только при явно названном
	// режиме разработки/теста (namedDevelopmentModeActive) или для on-prem
	// локальных провайдеров; production и пустое/незнакомое окружение требуют
	// HTTPS.
	if (!allowOnPremLocal && !namedDevelopmentModeActive() && parsed.protocol !== "https:") {
		return {
			valid: false,
			error: "В production разрешены только HTTPS URL провайдеров ИИ",
		};
	}

	const rawHost = parsed.hostname.toLowerCase();
	const host =
		rawHost.startsWith("[") && rawHost.endsWith("]")
			? rawHost.slice(1, -1)
			: rawHost;

	if (!host || CLOUD_METADATA_HOSTNAMES.has(host) || host.endsWith(".internal")) {
		return {
			valid: false,
			error: "Служебные адреса метаданных и внутренние домены запрещены политикой SSRF",
		};
	}

	if (allowOnPremLocal) {
		const effectivePort = resolveEffectivePort(parsed);
		const allowedPorts = resolveAllowedOnPremPorts();
		if (!allowedPorts.has(effectivePort)) {
			return {
				valid: false,
				error: `Порт ${effectivePort} не входит в разрешённый список локальных ИИ-портов (допустимо: ${Array.from(allowedPorts).join(", ")})`,
			};
		}

		if (net.isIP(host) !== 0) {
			if (isCloudMetadataIp(host)) {
				return {
					valid: false,
					error: "Адреса облачных метаданных (169.254.169.254 / fd00:ec2::254) запрещены",
				};
			}
			return { valid: true, normalizedUrl: trimmed.replace(/\/+$/, "") };
		}

		try {
			const resolved = await dns.lookup(host, { all: true });
			for (const entry of resolved) {
				if (isCloudMetadataIp(entry.address)) {
					return {
						valid: false,
						error: "Домен разрешается в адрес облачных метаданных (SSRF)",
					};
				}
			}
		} catch (err) {
			logger.debug({ err: safeLogError(err), host }, "[aiModelAdapters] DNS lookup skipped for on-prem AI baseUrl");
		}

		return { valid: true, normalizedUrl: trimmed.replace(/\/+$/, "") };
	}

	if (
		FORBIDDEN_HOSTNAMES.has(host) ||
		host.endsWith(".localhost") ||
		host.endsWith(".local")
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
	const isLocalProv = ON_PREM_LOCAL_PROVIDERS.has(prov);
	const effectiveKey =
		typeof apiKey === "string" && apiKey.trim().length > 0
			? apiKey.trim()
			: isLocalProv
				? "ollama"
				: "";
	const keyMask = isLocalProv && effectiveKey === "ollama" ? "local" : maskApiKey(effectiveKey);
	const start = Date.now();

	if (!effectiveKey) {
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
		const ssrfCheck = await validateSsrfSafeAiBaseUrl(customBaseUrl, {
			provider: prov,
		});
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

	const rfKind = normalizeRfOrLocalChatProvider(prov, targetModel, customBaseUrl);
	if (rfKind === "yandexgpt") {
		const endpoint = resolveYandexGptEndpoint(customBaseUrl);
		const model =
			targetModel ||
			resolveDefaultRfModelFromManifest("yandexgpt") ||
			resolveActivePreferredModelForProvider("yandexgpt") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.yandexgpt ||
			"";
		const folderId = process.env.YANDEX_FOLDER_ID?.trim() || null;
		const modelUri = resolveYandexModelUri(model, folderId);
		const isBearer = effectiveKey.startsWith("t1.") || effectiveKey.startsWith("y0_");
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);
		timeout.unref?.();
		try {
			const response = await fetchFn(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: isBearer ? `Bearer ${effectiveKey}` : `Api-Key ${effectiveKey}`,
					...(folderId ? { "x-folder-id": folderId } : {}),
				},
				body: JSON.stringify(
					endpoint.endsWith("/chat/completions")
						? { model: modelUri, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }
						: {
								modelUri,
								completionOptions: { stream: false, temperature: 0.1, maxTokens: "1" },
								messages: [{ role: "user", text: "ping" }],
							},
				),
				signal: controller.signal,
			});
			const latencyMs = Date.now() - start;
			if (response.ok) {
				return { valid: true, provider: "yandexgpt", model, keyMask, latencyMs, baseUrl: endpoint };
			}
			const errBody = await safeReadErrorBody(response, "validateUniversalApiKeyLive:yandexgpt");
			return { valid: false, provider: "yandexgpt", model, keyMask, latencyMs, baseUrl: endpoint, error: `HTTP ${response.status}: ${scrubValidationErrorText(errBody, [effectiveKey]).slice(0, 150)}` };
		} catch (err) {
			return { valid: false, provider: "yandexgpt", model, keyMask, latencyMs: Date.now() - start, baseUrl: endpoint, error: scrubValidationErrorText(err instanceof Error ? err.message : String(err), [effectiveKey]) };
		} finally {
			clearTimeout(timeout);
		}
	}

	if (rfKind === "gigachat") {
		const endpoint = resolveGigaChatEndpoint(customBaseUrl);
		const model =
			targetModel ||
			resolveDefaultRfModelFromManifest("gigachat") ||
			resolveActivePreferredModelForProvider("gigachat") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.gigachat ||
			"";
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);
		timeout.unref?.();
		let resolvedToken: string | undefined;
		try {
			const token = await resolveGigaChatAccessToken(
				effectiveKey,
				fetchFn,
				controller.signal,
			);
			resolvedToken = token;
			const response = await fetchFn(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({ model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
				signal: controller.signal,
			});
			const latencyMs = Date.now() - start;
			if (response.ok) {
				return { valid: true, provider: "gigachat", model, keyMask, latencyMs, baseUrl: endpoint };
			}
			const errBody = await safeReadErrorBody(response, "validateUniversalApiKeyLive:gigachat");
			return { valid: false, provider: "gigachat", model, keyMask, latencyMs, baseUrl: endpoint, error: `HTTP ${response.status}: ${scrubValidationErrorText(errBody, [effectiveKey, resolvedToken]).slice(0, 150)}` };
		} catch (err) {
			return { valid: false, provider: "gigachat", model, keyMask, latencyMs: Date.now() - start, baseUrl: endpoint, error: scrubValidationErrorText(err instanceof Error ? err.message : String(err), [effectiveKey, resolvedToken]) };
		} finally {
			clearTimeout(timeout);
		}
	}

	if (rfKind === "ollama") {
		const { url, isNativeApiChat } = resolveOllamaEndpoint(customBaseUrl);
		const model =
			targetModel ||
			process.env.LOCAL_LLM_MODEL?.trim() ||
			resolveDefaultRfModelFromManifest("ollama") ||
			resolveActivePreferredModelForProvider("ollama") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.ollama ||
			"";
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);
		timeout.unref?.();
		try {
			const response = await fetchFn(url, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(
					isNativeApiChat
						? { model, messages: [{ role: "user", content: "ping" }], stream: false, options: { num_predict: 1 } }
						: { model, messages: [{ role: "user", content: "ping" }], max_tokens: 1, stream: false },
				),
				signal: controller.signal,
			});
			const latencyMs = Date.now() - start;
			if (response.ok) {
				return { valid: true, provider: prov, model, keyMask, latencyMs, baseUrl: url };
			}
			const errBody = await safeReadErrorBody(response, `validateUniversalApiKeyLive:${prov}`);
			return { valid: false, provider: prov, model, keyMask, latencyMs, baseUrl: url, error: `HTTP ${response.status}: ${scrubValidationErrorText(errBody, [effectiveKey]).slice(0, 150)}` };
		} catch (err) {
			return { valid: false, provider: prov, model, keyMask, latencyMs: Date.now() - start, baseUrl: url, error: scrubValidationErrorText(err instanceof Error ? err.message : String(err), [effectiveKey]) };
		} finally {
			clearTimeout(timeout);
		}
	}

	if (prov === "gemini") {
		const res = await validateGeminiApiKeyLive(
			apiKey,
			fetchFn,
			targetModel || resolveDefaultGeminiModel(),
		);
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
		// Native Anthropic Messages API (https://platform.claude.com/docs/en/api/messages):
		// POST /v1/messages requires x-api-key (or Authorization: Bearer) + anthropic-version.
		// Supported versions: https://platform.claude.com/docs/en/api/versioning ("2023-06-01" remains supported).
		const anthropicBaseUrl = normalizeAnthropicBaseUrl(customBaseUrl);
		const model =
			targetModel ||
			resolveActivePreferredModelForProvider("anthropic") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.anthropic ||
			"";
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);
		timeout.unref?.();
		try {
			const response = await fetchFn(`${anthropicBaseUrl}/messages`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-api-key": effectiveKey,
					"anthropic-version": ANTHROPIC_API_VERSION,
				},
				body: JSON.stringify({
					model,
					max_tokens: 1,
					messages: [{ role: "user", content: "ping" }],
				}),
				signal: controller.signal,
			});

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
				error: `HTTP ${response.status}: ${scrubValidationErrorText(errBody, [effectiveKey]).slice(0, 150)}`,
			};
		} catch (err) {
			return {
				valid: false,
				provider: "anthropic",
				model,
				keyMask,
				latencyMs: Date.now() - start,
				baseUrl: anthropicBaseUrl,
				error: scrubValidationErrorText(err instanceof Error ? err.message : String(err), [effectiveKey]),
			};
		} finally {
			clearTimeout(timeout);
		}
	}

	const normalizedCustomBase = customBaseUrl?.trim().replace(/\/+$/, "");
	const openRouterBase =
		normalizedCustomBase && prov === "openrouter" && normalizedCustomBase === "https://openrouter.ai"
			? "https://openrouter.ai/api/v1"
			: normalizedCustomBase;
	const baseUrl = (
		openRouterBase ||
		(prov === "deepseek"
			? "https://api.deepseek.com/v1"
			: prov === "openrouter"
				? "https://openrouter.ai/api/v1"
				: prov === "groq"
					? "https://api.groq.com/openai/v1"
					: prov === "openai"
						? "https://api.openai.com/v1"
						: "")
	).replace(/\/+$/, "");
	if (!baseUrl) {
		return {
			valid: false,
			provider: prov,
			model: targetModel || "default",
			keyMask,
			latencyMs: Date.now() - start,
			baseUrl: "",
			error: "Укажите адрес сервера (Base URL) для выбранного провайдера",
		};
	}
	const model =
		targetModel ||
		(prov === "deepseek"
			? resolveActivePreferredModelForProvider("deepseek") ||
				SEED_MODEL_MANIFEST_V2.providerDefaults?.deepseek ||
				""
			: prov === "openrouter"
				? resolveActivePreferredModelForProvider("openrouter") ||
					SEED_MODEL_MANIFEST_V2.providerDefaults?.openrouter ||
					""
				: prov === "groq"
					? resolveActivePreferredModelForProvider("groq") ||
						SEED_MODEL_MANIFEST_V2.providerDefaults?.groq ||
						""
					: prov === "openai"
						? resolveActivePreferredModelForProvider("openai") ||
							SEED_MODEL_MANIFEST_V2.providerDefaults?.openai ||
							""
						: resolveActivePreferredModelForProvider(prov) || "");

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 8000);
	timeout.unref?.();

	try {
		const response = await fetchFn(`${baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"User-Agent": resolveProviderUserAgent(baseUrl),
				Authorization: `Bearer ${apiKey.trim()}`,
			},
			body: JSON.stringify({
				model,
				messages: [{ role: "user", content: "ping" }],
				max_tokens: 1,
			}),
			signal: controller.signal,
		});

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
			error: `HTTP ${response.status}: ${scrubValidationErrorText(errBody, [effectiveKey]).slice(0, 150)}`,
		};
	} catch (err) {
		return {
			valid: false,
			provider: prov,
			model,
			keyMask,
			latencyMs: Date.now() - start,
			baseUrl,
			error: scrubValidationErrorText(err instanceof Error ? err.message : String(err), [effectiveKey]),
		};
	} finally {
		clearTimeout(timeout);
	}
}

function collectUniqueEnvKeys(envValues: readonly (string | undefined)[]): string[] {
	const candidates: string[] = [];
	for (const envVal of envValues) {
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

export const DEFAULT_MODULAR_BASE_URL = "https://api.modular.com/v1";
export const DEFAULT_CLOPTIMA_BASE_URL = "https://api.cloptima.ai/v1/ai";
export const DEFAULT_DL_NEW_BASE_URL = "https://api.dl.new/v1";
export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
/**
 * Supported Anthropic Messages API version header (`POST /v1/messages`).
 * Source: https://platform.claude.com/docs/en/api/versioning ("2023-06-01" remains supported; latest "2026-10-21").
 */
export const ANTHROPIC_API_VERSION = "2023-06-01";

/**
 * Normalizes Anthropic base URLs so bare `https://api.anthropic.com` / `https://api.anthropic.com/`
 * resolves to `https://api.anthropic.com/v1` (avoiding 404 on `/messages` and `/chat/completions`).
 */
export function normalizeAnthropicBaseUrl(rawUrl?: string | null): string {
	const trimmed = (rawUrl ?? "").trim().replace(/\/+$/, "");
	if (!trimmed) {
		return DEFAULT_ANTHROPIC_BASE_URL;
	}
	if (trimmed.toLowerCase() === "https://api.anthropic.com") {
		return DEFAULT_ANTHROPIC_BASE_URL;
	}
	return trimmed;
}

/**
 * Detects Anthropic OpenAI-SDK compatibility endpoints (`POST /v1/chat/completions`).
 * Source: https://platform.claude.com/docs/en/api/openai-sdk
 */
export function isAnthropicOpenAiCompatEndpoint(
	provider?: string | null,
	baseUrl?: string | null,
): boolean {
	const lowerBase = (baseUrl ?? "").trim().toLowerCase();
	if (lowerBase.includes("api.anthropic.com")) return true;
	const lowerProv = (provider ?? "").trim().toLowerCase();
	return lowerProv === "anthropic";
}

/**
 * Returns the effective base URL for Modular Platform OpenAI-compatible API.
 */
export function getModularBaseUrl(): string {
	const configured = process.env.MODULAR_BASE_URL;
	if (configured && typeof configured === "string" && configured.trim()) {
		return configured.trim().replace(/\/+$/, "");
	}
	return DEFAULT_MODULAR_BASE_URL;
}

/**
 * Returns the effective base URL for Cloptima Gemini OpenAI-compatible gateway.
 */
export function getCloptimaBaseUrl(): string {
	const configured = process.env.CLOPTIMA_BASE_URL;
	if (configured && typeof configured === "string" && configured.trim()) {
		return configured.trim().replace(/\/+$/, "");
	}
	return DEFAULT_CLOPTIMA_BASE_URL;
}

/**
 * Returns the effective base URL for dl.new OpenAI-compatible KV-cache gateway.
 */
export function getDlNewBaseUrl(): string {
	const configured = process.env.DL_NEW_BASE_URL;
	if (configured && typeof configured === "string" && configured.trim()) {
		return configured.trim().replace(/\/+$/, "");
	}
	return DEFAULT_DL_NEW_BASE_URL;
}

/**
 * Checks whether the given model targets Modular Platform (08R §7.1).
 */
export function isModularModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const manifestProvider = resolveModelProviderFromManifest(model);
	if (manifestProvider) {
		return manifestProvider === "modular";
	}
	const lower = model.trim().toLowerCase();
	if (!lower) return false;
	return (
		lower.startsWith("deepseek/") ||
		lower.startsWith("zai-org/") ||
		lower.startsWith("minimaxai/") ||
		lower.startsWith("google/gemma-") ||
		lower.startsWith("qwen/qwen3.8-")
	);
}

/**
 * Normalizes Cloptima model IDs by stripping legacy `vertex_ai/` prefix.
 * Live smoke confirmed both Cloptima keys expose bare Gemini model IDs (e.g. `gemini-3.5-flash-lite`).
 */
export function normalizeCloptimaModelName(model: string): string {
	return model.trim().replace(/^vertex_ai\//i, "");
}

/**
 * Checks whether the given model targets Cloptima Gemini-family endpoints (08R §7.2).
 * Prefers explicit `ModelManifestV2.modelProviders` routing overrides, falls back to
 * `SEED_MODEL_MANIFEST_V2.modelProviders` only when legacy manifests omit `modelProviders`,
 * and recognizes the version-free `vertex_ai/` gateway namespace prefix.
 */
export function isCloptimaModel(
	model?: string | null,
	manifest: ModelManifestV2 = getActiveModelManifestV2(),
): boolean {
	if (!model || typeof model !== "string") return false;
	const manifestProvider = resolveModelProviderFromManifest(model, manifest);
	if (manifestProvider) {
		return manifestProvider === "cloptima";
	}
	if (manifest.modelProviders === undefined) {
		const seedProvider = resolveModelProviderFromManifest(model, SEED_MODEL_MANIFEST_V2);
		if (seedProvider) {
			return seedProvider === "cloptima";
		}
	}
	const lower = model.trim().toLowerCase();
	if (!lower) return false;
	return lower.startsWith("vertex_ai/");
}

/**
 * Collects Modular API keys strictly isolated from Cloptima (`clop_vk_*`), dl.new (`dl_sk_*`), and Keenable (`keen_*`) keys.
 */
export function getModularApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}
	return collectUniqueEnvKeys([
		process.env.MODULAR_API_KEYS,
		process.env.MODULAR_CLOUD_API_KEYS,
		process.env.MODULAR_API_KEY,
	]).filter(
		(k) => !k.startsWith("clop_vk_") && !k.startsWith("dl_sk_") && !k.startsWith("keen_"),
	);
}

/**
 * Collects Cloptima API keys strictly isolated from Modular (`sk-mod-*`), dl.new (`dl_sk_*`), and Keenable (`keen_*`) keys.
 */
export function getCloptimaApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}
	return collectUniqueEnvKeys([
		process.env.CLOPTIMA_API_KEYS,
		process.env.CLOPTIMA_AI_TOKENS,
		process.env.CLOPTIMA_API_KEY,
	]).filter(
		(k) => !k.startsWith("sk-mod-") && !k.startsWith("dl_sk_") && !k.startsWith("keen_"),
	);
}

/**
 * Collects dl.new API keys strictly isolated from Modular (`sk-mod-*`), Cloptima (`clop_vk_*`), and Keenable (`keen_*`) keys.
 */
export function getDlNewApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}
	return collectUniqueEnvKeys([
		process.env.DL_NEW_API_KEYS,
		process.env.DL_NEW_API_KEY,
	]).filter(
		(k) => !k.startsWith("sk-mod-") && !k.startsWith("clop_vk_") && !k.startsWith("keen_"),
	);
}

/**
 * Collects AgentRouter API keys strictly isolated from Google (`AQ.*`), Modular (`sk-mod-*`),
 * Cloptima (`clop_vk_*`), dl.new (`dl_sk_*`), Keenable (`keen_*`), and Tavily (`tvly-*`) keys.
 */
export function getAgentRouterApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}
	return collectUniqueEnvKeys([
		process.env.AGENTROUTER_API_KEYS,
		process.env.AGENTROUTER_API_KEY,
	]).filter(
		(k) =>
			!k.startsWith("AQ.") &&
			!k.startsWith("sk-mod-") &&
			!k.startsWith("clop_vk_") &&
			!k.startsWith("dl_sk_") &&
			!k.startsWith("keen_") &&
			!k.startsWith("tvly-"),
	);
}

/**
 * Checks whether the given model name belongs to DeepSeek provider family.
 */
export function isDeepSeekModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const lower = model.trim().toLowerCase();
	return lower.includes("deepseek");
}

/**
 * Checks whether the given model name targets OpenRouter (provider-prefixed or `:free` models).
 */
export function isOpenRouterModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const lower = model.trim().toLowerCase();
	if (!lower) return false;
	return (
		lower.includes("openrouter") ||
		lower.includes(":free") ||
		lower.startsWith("qwen/") ||
		lower.startsWith("z-ai/") ||
		lower.startsWith("moonshotai/") ||
		lower.startsWith("meta-llama/") ||
		lower.startsWith("mistralai/")
	);
}

/**
 * Collects DeepSeek API key candidates from environment variables without throwing.
 */
export function getDeepSeekApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}
	return collectUniqueEnvKeys([
		process.env.DEEPSEEK_API_KEY,
		process.env.DEEPSEEK_API_KEYS,
	]);
}

/**
 * Collects OpenRouter API key candidates from environment variables without throwing.
 */
export function getOpenRouterApiKeyCandidates(explicitKey?: string | null): string[] {
	if (explicitKey && typeof explicitKey === "string" && explicitKey.trim()) {
		return [explicitKey.trim()];
	}
	return collectUniqueEnvKeys([
		process.env.OPENROUTER_API_KEY,
		process.env.OPENROUTER_API_KEYS,
	]);
}

/**
 * Checks whether the given model name belongs to Groq provider family.
 * Vendor-prefixed models (e.g. `qwen/qwen3.5-flash`, `meta-llama/...:free`) are NOT Groq.
 */
export function isGroqModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const lower = model.trim().toLowerCase();
	if (!lower) return false;
	if (lower.startsWith("groq/")) return true;
	if (lower.includes("/") || lower.includes(":free")) return false;
	return (
		lower.includes("llama") ||
		lower.includes("mixtral") ||
		lower.includes("gemma") ||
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
	return collectUniqueEnvKeys([
		process.env.GROQ_API_KEY,
		process.env.GROQ_API_KEYS,
	]);
}

/**
 * Resolves effective API keys based on explicit provider/baseUrl and target model.
 */
export function resolveEffectiveKeys(
	targetModel: string,
	configuredKeys: readonly string[],
	explicitProvider?: string | null,
	explicitBaseUrl?: string | null,
): string[] {
	const rfKind = normalizeRfOrLocalChatProvider(
		explicitProvider,
		targetModel,
		explicitBaseUrl,
	);
	if (rfKind === "ollama") {
		const localKey = process.env.LOCAL_LLM_API_KEY?.trim();
		return [localKey || "ollama"];
	}
	if (rfKind === "yandexgpt") {
		const yandexKeys = collectUniqueEnvKeys([
			process.env.YANDEX_GPT_API_KEY,
			process.env.YANDEX_CLOUD_API_KEY,
			process.env.YANDEX_SPEECHKIT_API_KEY,
		]);
		if (yandexKeys.length > 0) return yandexKeys;
	}
	if (rfKind === "gigachat") {
		const gcKeys = collectUniqueEnvKeys([
			process.env.GIGACHAT_API_KEY,
			process.env.GIGACHAT_CREDENTIALS,
			process.env.GIGACHAT_ACCESS_TOKEN,
		]);
		if (gcKeys.length > 0) return gcKeys;
	}

	const normProv = (explicitProvider ?? "").trim().toLowerCase();
	const normBase = (explicitBaseUrl ?? "").trim().toLowerCase();

	if (normProv === "dl_new" || normProv === "dl.new" || normBase.includes("api.dl.new")) {
		const dlNewKeys = getDlNewApiKeyCandidates();
		if (dlNewKeys.length > 0) return dlNewKeys;
		return configuredKeys.filter(
			(k) => !k.startsWith("clop_vk_") && !k.startsWith("sk-mod-") && !k.startsWith("keen_"),
		);
	}
	if (normProv === "modular" || normBase.includes("api.modular.com")) {
		const modularKeys = getModularApiKeyCandidates();
		if (modularKeys.length > 0) return modularKeys;
		return configuredKeys.filter(
			(k) => !k.startsWith("clop_vk_") && !k.startsWith("dl_sk_") && !k.startsWith("keen_"),
		);
	}
	if (normProv === "cloptima" || normBase.includes("api.cloptima.ai")) {
		const cloptimaKeys = getCloptimaApiKeyCandidates();
		if (cloptimaKeys.length > 0) return cloptimaKeys;
		return configuredKeys.filter(
			(k) => !k.startsWith("sk-mod-") && !k.startsWith("dl_sk_") && !k.startsWith("keen_"),
		);
	}
	if (normProv === "agentrouter" || normBase.includes("agentrouter.org")) {
		const arKeys = getAgentRouterApiKeyCandidates();
		if (arKeys.length > 0) return arKeys;
		return configuredKeys.filter(
			(k) =>
				!k.startsWith("AQ.") &&
				!k.startsWith("sk-mod-") &&
				!k.startsWith("clop_vk_") &&
				!k.startsWith("dl_sk_") &&
				!k.startsWith("keen_") &&
				!k.startsWith("tvly-"),
		);
	}
	if (normProv === "openrouter" || normBase.includes("openrouter.ai")) {
		const orKeys = getOpenRouterApiKeyCandidates();
		if (orKeys.length > 0) return orKeys;
		return configuredKeys.length > 0 ? [...configuredKeys] : [];
	}
	if (normProv === "deepseek" || normBase.includes("api.deepseek.com")) {
		const dsKeys = getDeepSeekApiKeyCandidates();
		if (dsKeys.length > 0) return dsKeys;
		return configuredKeys.length > 0 ? [...configuredKeys] : [];
	}
	if (normProv === "groq" || normBase.includes("api.groq.com")) {
		const groqKeys = getGroqApiKeyCandidates();
		if (groqKeys.length > 0) return groqKeys;
		return configuredKeys.length > 0 ? [...configuredKeys] : [];
	}
	if (normProv === "gemini" || normProv === "google" || normBase.includes("generativelanguage.googleapis.com")) {
		const geminiKeys = getGeminiApiKeyCandidates();
		if (geminiKeys.length > 0) return geminiKeys;
		return configuredKeys.length > 0 ? [...configuredKeys] : [];
	}

	if (isModularModel(targetModel)) {
		const modularKeys = getModularApiKeyCandidates();
		if (modularKeys.length > 0) return modularKeys;
		const filtered = configuredKeys.filter((k) => !k.startsWith("clop_vk_"));
		if (filtered.length > 0) return filtered;
	} else if (isCloptimaModel(targetModel)) {
		const cloptimaKeys = getCloptimaApiKeyCandidates();
		if (cloptimaKeys.length > 0) return cloptimaKeys;
		const filtered = configuredKeys.filter((k) => !k.startsWith("sk-mod-"));
		if (filtered.length > 0) return filtered;
	} else if (isOpenRouterModel(targetModel)) {
		const orKeys = getOpenRouterApiKeyCandidates();
		if (orKeys.length > 0) return orKeys;
		if (configuredKeys.length > 0) return [...configuredKeys];
	} else if (isDeepSeekModel(targetModel)) {
		const dsKeys = getDeepSeekApiKeyCandidates();
		if (dsKeys.length > 0) return dsKeys;
		if (configuredKeys.length > 0) return [...configuredKeys];
	} else if (isGeminiModel(targetModel)) {
		const geminiKeys = getGeminiApiKeyCandidates();
		if (geminiKeys.length > 0) return geminiKeys;
		const cloptimaKeys = getCloptimaApiKeyCandidates();
		if (cloptimaKeys.length > 0) return cloptimaKeys;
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
 * `honorExplicitBaseUrl` (F27/MP-2): when the routing decision explicitly supplied
 * a base URL (Sealed Relay, BYOK endpoint), it must win even for gemini-* models —
 * the previous behavior silently redirected gemini traffic to the direct Google
 * endpoint, bypassing the Sealed Relay and manifest endpoint enforcement.
 */
export function resolveRequestEndpoint(
	targetModel: string,
	defaultBaseUrl: string,
	key: string,
	stream: boolean,
	honorExplicitBaseUrl = false,
): ResolvedEndpoint {
	const isModular = isModularModel(targetModel);
	const isCloptima = isCloptimaModel(targetModel);
	const isGemini = !isModular && isGeminiModel(targetModel);
	const baseUrl = honorExplicitBaseUrl
		? defaultBaseUrl
		: isModular
			? getModularBaseUrl()
			: isCloptima
				? getCloptimaBaseUrl()
				: isGemini
					? getGeminiBaseUrl()
					: defaultBaseUrl;
	const lowerBaseUrl = baseUrl.toLowerCase();
	const accept = stream ? "text/event-stream" : "application/json";
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: accept,
		"User-Agent": resolveProviderUserAgent(baseUrl),
	};

	if (key.trim().length > 0) {
		headers.Authorization = `Bearer ${key}`;
	}

	// Never attach Google raw API key header when routing through an explicit relay/custom endpoint
	// or through Modular / Cloptima gateways.
	if (
		isGemini &&
		!isCloptima &&
		key.trim().length > 0 &&
		!honorExplicitBaseUrl &&
		!lowerBaseUrl.includes("api.cloptima.ai") &&
		!lowerBaseUrl.includes("api.modular.com") &&
		!lowerBaseUrl.includes("api.dl.new")
	) {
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
): T | null;
export function safeParseToolArguments(
	toolCall: AgentRouterToolCall | { function?: { arguments?: string } },
): unknown {
	const raw = toolCall?.function?.arguments;
	if (!raw || typeof raw !== "string") return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) {
			return null;
		}
		return parsed;
	} catch (err) {
		logger.debug({ err: safeLogError(err) }, "[aiModelAdapters] Failed to parse tool call arguments JSON");
		return null;
	}
}

const STREAM_USAGE_SUPPORTED_PROVIDERS = new Set([
	"deepseek",
	"openai",
	"openrouter",
	"groq",
	"gemini",
	"google",
	"anthropic",
	"agentrouter",
	"modular",
	"cloptima",
	"dl_new",
	"dl.new",
]);

/**
 * Returns true when an OpenAI-compatible SSE endpoint safely supports `stream_options.include_usage`.
 * Level-0 fail-safe default is `false` for unknown endpoints, `:free` models, local engines, and RF gateways.
 */
export function supportsStreamIncludeUsage(
	targetModel: string,
	provider?: string | null,
	baseUrl?: string | null,
	explicitOverride?: boolean | undefined,
): boolean {
	if (explicitOverride !== undefined) return explicitOverride;

	const lowerModel = targetModel.trim().toLowerCase();
	if (!lowerModel || lowerModel.includes(":free")) return false;
	if (lowerModel.includes("yandexgpt") || lowerModel.includes("gigachat")) return false;

	const lowerProv = (provider ?? "").trim().toLowerCase();
	if (
		ON_PREM_LOCAL_PROVIDERS.has(lowerProv) ||
		lowerProv === "local" ||
		lowerProv === "yandex" ||
		lowerProv === "yandexgpt" ||
		lowerProv === "gigachat" ||
		lowerProv === "sber"
	) {
		return false;
	}

	const lowerBase = (baseUrl ?? "").trim().toLowerCase();
	if (lowerBase) {
		if (
			lowerBase.includes("/rf-gateway/") ||
			lowerBase.includes(":11434") ||
			lowerBase.includes("/api/chat") ||
			lowerBase.includes("127.0.0.1") ||
			lowerBase.includes("localhost")
		) {
			return false;
		}
		if (
			lowerBase.includes("api.deepseek.com") ||
			lowerBase.includes("api.openai.com") ||
			lowerBase.includes("api.anthropic.com") ||
			lowerBase.includes("openrouter.ai") ||
			lowerBase.includes("api.groq.com") ||
			lowerBase.includes("generativelanguage.googleapis.com") ||
			lowerBase.includes("agentrouter.org") ||
			lowerBase.includes("api.modular.com") ||
			lowerBase.includes("api.cloptima.ai") ||
			lowerBase.includes("api.dl.new") ||
			lowerBase.includes("/ai-gateway/")
		) {
			return true;
		}
		if (!STREAM_USAGE_SUPPORTED_PROVIDERS.has(lowerProv)) {
			return false;
		}
	}

	if (lowerProv && STREAM_USAGE_SUPPORTED_PROVIDERS.has(lowerProv)) {
		return true;
	}

	return (
		isDeepSeekModel(lowerModel) ||
		isGeminiModel(lowerModel) ||
		isGroqModel(lowerModel) ||
		lowerModel.startsWith("gpt-") ||
		lowerModel.startsWith("o1") ||
		lowerModel.startsWith("o3") ||
		lowerModel.startsWith("o4")
	);
}

const OPENAI_REASONING_SERIES_RE = /^o[1-9]\d*(?:-|$)/;
const REASONER_FAMILY_RE = /(?:^|[-_.])(?:reasoner|r1)(?:[-_.]|$)/;
const GPT5_REASONING_SERIES_RE = /^gpt-5(?:-|\.|$)/;

/**
 * Returns true for reasoning models whose APIs reject or forbid explicit `temperature`.
 * Prefers explicit `ModelManifestV2.modelCapabilities[model].forbidsTemperature` overrides
 * before falling back to version-agnostic reasoning family patterns.
 */
export function modelForbidsTemperature(
	model?: string | null,
	manifest: ModelManifestV2 = getActiveModelManifestV2(),
): boolean {
	if (!model || typeof model !== "string") return false;
	const trimmed = model.trim();
	if (!trimmed) return false;
	const manifestFlag = resolveModelForbidsTemperatureFromManifest(trimmed, manifest);
	if (manifestFlag !== null) {
		return manifestFlag;
	}
	const lower = trimmed.toLowerCase();
	const stripped = lower.includes("/") ? (lower.split("/").pop() ?? lower) : lower;
	return (
		OPENAI_REASONING_SERIES_RE.test(stripped) ||
		REASONER_FAMILY_RE.test(stripped) ||
		GPT5_REASONING_SERIES_RE.test(stripped)
	);
}

export interface BuildChatPayloadOptions {
	readonly baseUrl?: string | undefined;
	readonly supportsStreamIncludeUsage?: boolean | undefined;
	readonly supportsStrictTools?: boolean | undefined;
	readonly preFlightAdjustedMaxTokens?: number | undefined;
	readonly stripReasoningEffort?: boolean | undefined;
	readonly stripResponseFormat?: boolean | undefined;
}

export const AR_CLINICAL_CONTEXT_PREFIX =
	"Clinical dentistry reference request from a licensed dentist " +
	"(peer-reviewed evidence and official manufacturer IFU). " +
	"Follow all task, format, and length instructions in the language of the input.\n\n";

const AR_FALSE_POSITIVE_WORD_RE = /(?<![а-яёА-ЯЁa-zA-Z0-9_])ключевое(?![а-яёА-ЯЁa-zA-Z0-9_])/gi;
const AR_CONTENT_BLOCKED_MARKERS = [
	"content-blocked",
	"sensitive words detected",
	"sensitive_words_detected",
	"content_filter",
	"content policy",
] as const;

/**
 * Outbound wire-only filter for AgentRouter (New API) HTTP 500 "sensitive words detected"
 * false positives on the innocent Russian word "ключевое" (confirmed live + 84/84 matches, 03_TRAPS #26).
 * Preserves case and leaves ICD-10, UUIDs, FDI teeth, dosages, and DB history intact.
 */
export function sanitizeAgentRouterText(text: string): string {
	if (!text) return text;
	return text.replace(AR_FALSE_POSITIVE_WORD_RE, (word) => {
		if (word === word.toUpperCase()) return "ГЛАВНОЕ";
		const first = word.charAt(0);
		if (first === first.toUpperCase()) return "Главное";
		return "главное";
	});
}

/**
 * Applies `sanitizeAgentRouterText` only to outbound message `content` strings (or text parts).
 * Never mutates input arrays/messages, `tool_calls[].function.arguments`, `name`, or `tool_call_id`.
 */
export function sanitizeAgentRouterMessages(
	messages: readonly AgentRouterChatMessage[],
): AgentRouterChatMessage[] {
	return messages.map((msg) => {
		if (typeof msg.content === "string") {
			const cleaned = sanitizeAgentRouterText(msg.content);
			return cleaned === msg.content ? msg : { ...msg, content: cleaned };
		}
		return msg;
	});
}

/**
 * Prepends clinical dentistry framing prefix on AgentRouter content-blocked retries (Turn 2 / false positive).
 * Never duplicates if already present.
 */
export function prependAgentRouterClinicalContext(
	messages: readonly AgentRouterChatMessage[],
): AgentRouterChatMessage[] {
	const sanitized = sanitizeAgentRouterMessages(messages);
	const firstSysIdx = sanitized.findIndex((m) => m.role === "system");
	if (firstSysIdx >= 0) {
		const sys = sanitized[firstSysIdx];
		if (sys && typeof sys.content === "string") {
			if (sys.content.includes("Clinical dentistry reference request")) {
				return sanitized;
			}
			const next = [...sanitized];
			next[firstSysIdx] = {
				...sys,
				content: `${AR_CLINICAL_CONTEXT_PREFIX}${sys.content}`,
			};
			return next;
		}
	}
	return [{ role: "system", content: AR_CLINICAL_CONTEXT_PREFIX.trimEnd() }, ...sanitized];
}

export function isAgentRouterContentBlockedError(
	status: number,
	errorText: string,
): boolean {
	if (status !== 400 && status !== 403 && status !== 500) return false;
	const lower = errorText.toLowerCase();
	return AR_CONTENT_BLOCKED_MARKERS.some((marker) => lower.includes(marker));
}

export function isAgentRouterEndpoint(
	provider?: string | null,
	baseUrl?: string | null,
): boolean {
	const lowerBase = (baseUrl ?? "").trim().toLowerCase();
	if (lowerBase.includes("agentrouter.org")) return true;
	const lowerProv = (provider ?? "").trim().toLowerCase();
	return (
		lowerProv === "agentrouter" &&
		(lowerBase.length === 0 || lowerBase.includes("/ai-gateway/"))
	);
}

export function isGroqEndpoint(
	targetModel: string,
	provider?: string | null,
	baseUrl?: string | null,
): boolean {
	const lowerProv = (provider ?? "").trim().toLowerCase();
	if (lowerProv === "groq") return true;
	const lowerBase = (baseUrl ?? "").trim().toLowerCase();
	if (lowerBase.includes("api.groq.com")) return true;
	if (
		lowerBase.includes("api.modular.com") ||
		lowerBase.includes("api.dl.new") ||
		lowerBase.includes("api.cloptima.ai") ||
		lowerBase.includes("openrouter.ai")
	) {
		return false;
	}
	return isGroqModel(targetModel);
}

export function isGroqGptOssModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	return model.trim().toLowerCase().includes("gpt-oss-120b");
}

export function isGroqQwenModel(model?: string | null): boolean {
	if (!model || typeof model !== "string") return false;
	const lower = model.trim().toLowerCase();
	return lower.includes("qwen3.8-27b") || lower.includes("qwen-3.8-27b");
}

/**
 * Detects Gemini HTTP 400 "Penalty is not enabled for this model" (`08S` §3, `summarize.py:850`).
 */
export function isGeminiPenaltyNotEnabledError(
	status: number,
	errorText: string,
): boolean {
	return status === 400 && /penalty\s+is\s+not\s+enabled/i.test(errorText);
}

/**
 * Strips stale `reasoning_content` from completed earlier turns (before the last `user` message)
 * while preserving active-turn `reasoning_content` for DeepSeek / Modular / dl.new tool round-trips.
 */
export function stripPriorTurnReasoningContent(
	messages: readonly AgentRouterChatMessage[],
): AgentRouterChatMessage[] {
	let lastUserIdx = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	return messages.map((msg, idx) => {
		const isPriorAssistant =
			msg.role === "assistant" && lastUserIdx !== -1 && idx < lastUserIdx;
		if (!isPriorAssistant || msg.reasoning_content === undefined) {
			return msg;
		}
		const clone: AgentRouterChatMessage = { role: msg.role };
		if (msg.content !== undefined) clone.content = msg.content;
		if (msg.name !== undefined) clone.name = msg.name;
		if (msg.tool_call_id !== undefined) clone.tool_call_id = msg.tool_call_id;
		if (msg.tool_calls !== undefined) clone.tool_calls = msg.tool_calls;
		return clone;
	});
}

function collectMessageTextForTokenEstimate(
	messages: readonly AgentRouterChatMessage[],
): string {
	const parts: string[] = [];
	for (const msg of messages) {
		const rawContent: unknown = msg.content;
		if (typeof rawContent === "string") {
			parts.push(rawContent);
		} else if (Array.isArray(rawContent)) {
			for (const item of rawContent) {
				if (item && typeof item === "object") {
					const text = Reflect.get(item, "text");
					if (typeof text === "string") parts.push(text);
				}
			}
		}
		if (typeof msg.reasoning_content === "string") {
			parts.push(msg.reasoning_content);
		}
		if (Array.isArray(msg.tool_calls)) {
			for (const tc of msg.tool_calls) {
				if (tc?.function?.name) parts.push(tc.function.name);
				if (tc?.function?.arguments) parts.push(tc.function.arguments);
			}
		}
	}
	return parts.join("\n");
}

/**
 * Cyrillic-aware input token estimator (`gemini_client.py:1665`) for pre-flight TPM guards.
 */
export function estimatePromptInputTokens(
	messages: readonly AgentRouterChatMessage[],
	modelName: string,
): number {
	const text = collectMessageTextForTokenEstimate(messages);
	if (!text) return 0;
	const lowerModel = modelName.trim().toLowerCase();
	if (lowerModel.includes("qwen")) {
		return Math.max(Math.floor(text.length / 2), Math.floor(text.length / 1.7));
	}
	let cyrChars = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code >= 0x0400 && code <= 0x04ff) {
			cyrChars += 1;
		}
	}
	const nonCyr = text.length - cyrChars;
	return Math.max(
		Math.floor(text.length / 3),
		Math.floor(cyrChars / 1.7 + nonCyr / 3.2),
	);
}

/**
 * Counts multimodal image attachments across message parts and `params.imageUrls`.
 */
export function countImageAttachments(
	messages: readonly AgentRouterChatMessage[],
	extraImageUrls?: readonly string[] | undefined,
): number {
	let count = Array.isArray(extraImageUrls) ? extraImageUrls.length : 0;
	for (const msg of messages) {
		const rawContent: unknown = msg.content;
		if (!Array.isArray(rawContent)) continue;
		for (const part of rawContent) {
			if (!part || typeof part !== "object") continue;
			const partType = Reflect.get(part, "type");
			if (partType === "image_url" || partType === "input_image") {
				count += 1;
			}
		}
	}
	return count;
}

export type PreFlightProviderGuardResult =
	| {
			readonly allow: true;
			readonly adjustedMaxTokens?: number | undefined;
			readonly stripReasoningEffort?: boolean | undefined;
			readonly stripResponseFormat?: boolean | undefined;
			readonly estimatedInputTokens?: number | undefined;
			readonly headroomTokens?: number | undefined;
	  }
	| {
			readonly allow: false;
			readonly code: PreFlightSkipCode;
			readonly reason: string;
			readonly provider: string;
			readonly estimatedInputTokens?: number | undefined;
			readonly headroomTokens?: number | undefined;
	  };

/**
 * Pre-flight provider hardware/TPM guard (`03_TRAPS` #3–#6) executed strictly BEFORE network I/O:
 * - Gemma 4: bans `image_url`, enforces `<= 12K` input tokens (`>= 512` headroom), strips `reasoning_effort` & `response_format`.
 * - Groq `openai/gpt-oss-120b`: `7.8K` TPM cap, skips when headroom `< 256`, strips `reasoning_effort`.
 * - Groq `qwen/qwen3.8-27b`: `950` OTPM cap, skips when `est_in > 6000` or `imageCount > 1`, strips `reasoning_effort`.
 */
export function evaluatePreFlightProviderGuard(
	params: AgentRouterChatParams,
	targetModel: string,
	resolvedBaseUrl?: string | null,
): PreFlightProviderGuardResult {
	const imageCount = countImageAttachments(params.messages, params.imageUrls);

	if (isGemmaModel(targetModel)) {
		if (imageCount > 0) {
			return {
				allow: false,
				code: "GEMMA_NO_VISION",
				provider: params.provider ?? "google",
				reason: `Model '${targetModel}' does not support multimodal image_url attachments (${imageCount} attached).`,
			};
		}
		const estIn = estimatePromptInputTokens(params.messages, targetModel);
		const headroom = GEMMA4_TPM_CAP - estIn;
		if (estIn > GEMMA4_MAX_INPUT_TOKENS || headroom < GEMMA4_MIN_HEADROOM) {
			return {
				allow: false,
				code: "GEMMA_TPM_PREFLIGHT_SKIP",
				provider: params.provider ?? "google",
				estimatedInputTokens: estIn,
				headroomTokens: headroom,
				reason: `Pre-flight skip for '${targetModel}': est input ${estIn} tokens exceeds 12K ceiling or leaves ${headroom} (<${GEMMA4_MIN_HEADROOM}) headroom.`,
			};
		}
		const adjustedMaxTokens =
			params.max_tokens !== undefined
				? Math.min(params.max_tokens, headroom)
				: headroom;
		return {
			allow: true,
			adjustedMaxTokens,
			stripReasoningEffort: true,
			stripResponseFormat: true,
			estimatedInputTokens: estIn,
			headroomTokens: headroom,
		};
	}

	const isGroq = isGroqEndpoint(targetModel, params.provider, resolvedBaseUrl);
	if (isGroq) {
		if (isGroqQwenModel(targetModel)) {
			if (imageCount > 1) {
				return {
					allow: false,
					code: "GROQ_QWEN_MULTIFRAME_SKIP",
					provider: "groq",
					reason: `Pre-flight skip for Groq '${targetModel}': multi-frame album (${imageCount} images) risks 950 OTPM truncation.`,
				};
			}
			const estIn = estimatePromptInputTokens(params.messages, targetModel);
			if (estIn > GROQ_QWEN_MAX_INPUT_TOKENS) {
				return {
					allow: false,
					code: "GROQ_QWEN_TPM_PREFLIGHT_SKIP",
					provider: "groq",
					estimatedInputTokens: estIn,
					reason: `Pre-flight skip for Groq '${targetModel}': est input ${estIn} tokens exceeds ${GROQ_QWEN_MAX_INPUT_TOKENS} token ceiling.`,
				};
			}
			return {
				allow: true,
				adjustedMaxTokens: Math.min(
					params.max_tokens ?? GROQ_QWEN_MAX_OUTPUT_TOKENS,
					GROQ_QWEN_MAX_OUTPUT_TOKENS,
				),
				stripReasoningEffort: true,
				estimatedInputTokens: estIn,
			};
		}

		if (isGroqGptOssModel(targetModel)) {
			const estIn = estimatePromptInputTokens(params.messages, targetModel);
			const headroom = GROQ_GPT_OSS_TPM_CAP - estIn;
			if (headroom < GROQ_GPT_OSS_MIN_HEADROOM) {
				return {
					allow: false,
					code: "GROQ_GPT_OSS_TPM_PREFLIGHT_SKIP",
					provider: "groq",
					estimatedInputTokens: estIn,
					headroomTokens: headroom,
					reason: `Pre-flight skip for Groq '${targetModel}': est input ${estIn} tokens leaves ${headroom} (<${GROQ_GPT_OSS_MIN_HEADROOM}) headroom.`,
				};
			}
			const adjustedMaxTokens =
				params.max_tokens !== undefined
					? Math.min(params.max_tokens, headroom)
					: estIn > 3_000
						? headroom
						: undefined;
			return {
				allow: true,
				adjustedMaxTokens,
				stripReasoningEffort: true,
				estimatedInputTokens: estIn,
				headroomTokens: headroom,
			};
		}

		return {
			allow: true,
			stripReasoningEffort: true,
		};
	}

	return { allow: true };
}

/**
 * Determines whether the target provider/model endpoint natively accepts
 * OpenAI's `tools[].function.strict: true` structured schema flag.
 * Non-OpenAI endpoints (Gemini OpenAI-compat, Ollama, YandexGPT, GigaChat,
 * OpenRouter `:free`, Groq) can reject or degrade when `strict: true` is sent.
 */
export function supportsStrictToolCalling(
	targetModel: string,
	provider?: string,
	baseUrl?: string,
	explicitOverride?: boolean,
): boolean {
	if (typeof explicitOverride === "boolean") {
		return explicitOverride;
	}
	const prov = (provider ?? "").trim().toLowerCase();
	const lowerBase = (baseUrl ?? "").trim().toLowerCase();
	const lowerModel = targetModel.trim().toLowerCase();

	if (
		isGeminiModel(targetModel) ||
		isOpenRouterModel(targetModel) ||
		isGroqModel(targetModel) ||
		prov === "gemini" ||
		prov === "google" ||
		prov === "anthropic" ||
		prov === "ollama" ||
		prov === "local_ollama" ||
		prov === "yandexgpt" ||
		prov === "yandex" ||
		prov === "gigachat" ||
		prov === "openrouter" ||
		prov === "groq" ||
		lowerBase.includes("generativelanguage.googleapis.com") ||
		lowerBase.includes("api.anthropic.com") ||
		lowerBase.includes("openrouter.ai") ||
		lowerBase.includes("api.groq.com") ||
		lowerBase.includes("11434") ||
		lowerBase.includes("yandex") ||
		lowerBase.includes("sberbank") ||
		lowerBase.includes("gigachat")
	) {
		return false;
	}

	if (
		prov === "openai" ||
		lowerBase.includes("api.openai.com") ||
		lowerBase.includes("openai.azure.com") ||
		(!prov &&
			!lowerBase &&
			(lowerModel.startsWith("gpt-") ||
				lowerModel.startsWith("o1") ||
				lowerModel.startsWith("o3") ||
				lowerModel.startsWith("o4")))
	) {
		return true;
	}

	return false;
}

/**
 * Build HTTP payload conforming to OpenAI Chat Completions standard.
 */
export function buildChatPayload(
	params: AgentRouterChatParams,
	defaultModel: string,
	stream: boolean,
	options?: BuildChatPayloadOptions,
): Record<string, unknown> {
	const targetModel = params.model || defaultModel;
	const effectiveBaseUrl = options?.baseUrl ?? params.baseUrl;
	const isGeminiThinking = isGeminiThinkingModel(targetModel);
	const isAnthropicCompat = isAnthropicOpenAiCompatEndpoint(
		params.provider,
		effectiveBaseUrl,
	);
	const isAgentRouter =
		isAgentRouterEndpoint(params.provider, effectiveBaseUrl) && !isGeminiThinking;
	const isGroq = isGroqEndpoint(targetModel, params.provider, effectiveBaseUrl);
	const isGemma = isGemmaModel(targetModel);

	let effectiveMaxTokens: number | undefined;
	if (options?.preFlightAdjustedMaxTokens !== undefined) {
		effectiveMaxTokens = options.preFlightAdjustedMaxTokens;
	} else if (isGroq && isGroqQwenModel(targetModel)) {
		effectiveMaxTokens = Math.min(
			params.max_tokens ?? GROQ_QWEN_MAX_OUTPUT_TOKENS,
			GROQ_QWEN_MAX_OUTPUT_TOKENS,
		);
	} else if (params.max_tokens !== undefined) {
		effectiveMaxTokens = params.max_tokens;
	} else if (isGeminiThinking) {
		// 03_TRAPS #1: Thinking Gemini models share max_tokens with reasoning tokens; omit default 4096 clamp.
		effectiveMaxTokens = undefined;
	} else if (isAgentRouter) {
		// 03_TRAPS #2: AgentRouter requires explicit high max_tokens (100,000) to avoid silent low-default truncation.
		effectiveMaxTokens = AGENTROUTER_DEFAULT_MAX_TOKENS;
	} else {
		effectiveMaxTokens = MIN_REASONING_MAX_TOKENS;
	}

	const strippedMessages = stripPriorTurnReasoningContent(params.messages);
	const cleanedMessages = isAgentRouter
		? sanitizeAgentRouterMessages(strippedMessages)
		: strippedMessages;
	const wireModel =
		typeof effectiveBaseUrl === "string" &&
		effectiveBaseUrl.toLowerCase().includes("api.cloptima.ai")
			? normalizeCloptimaModelName(targetModel)
			: targetModel;

	const payload: Record<string, unknown> = {
		model: wireModel,
		messages: cleanedMessages,
		...(effectiveMaxTokens !== undefined ? { max_tokens: effectiveMaxTokens } : {}),
		stream,
	};

	// Anthropic OpenAI-SDK compatibility (https://platform.claude.com/docs/en/api/openai-sdk):
	// - Omit default temperature (newer models reject temperature < 1 with HTTP 400).
	// - Never send temperature and top_p together (returns HTTP 400).
	if (!modelForbidsTemperature(targetModel)) {
		if (isAnthropicCompat) {
			if (params.temperature !== undefined) {
				payload.temperature = params.temperature;
			}
		} else {
			payload.temperature = params.temperature ?? DEFAULT_CLINICAL_TEMPERATURE;
		}
	}

	const forbidReasoningEffort =
		options?.stripReasoningEffort === true || isGroq || isGemma;
	if (params.reasoning_effort !== undefined && !forbidReasoningEffort) {
		// Google Gemini OpenAI-compat rejects reasoning_effort: "none" with HTTP 400
		if (!(isGeminiThinking && params.reasoning_effort === "none")) {
			payload.reasoning_effort = params.reasoning_effort;
		}
	}

	if (
		stream &&
		supportsStreamIncludeUsage(
			targetModel,
			params.provider,
			effectiveBaseUrl,
			options?.supportsStreamIncludeUsage ?? params.streamIncludeUsage,
		)
	) {
		payload.stream_options = { include_usage: true };
	}

	if (params.top_p !== undefined && !(isAnthropicCompat && "temperature" in payload)) {
		payload.top_p = params.top_p;
	}
	if (!isAnthropicCompat) {
		if (params.frequency_penalty !== undefined)
			payload.frequency_penalty = params.frequency_penalty;
		if (params.presence_penalty !== undefined)
			payload.presence_penalty = params.presence_penalty;
	}
	if (params.stop !== undefined) payload.stop = params.stop;
	if (params.response_format && !isGemma && options?.stripResponseFormat !== true) {
		const responseFormatType: string = params.response_format.type;
		// Anthropic /v1/chat/completions rejects response_format "text" and "json_object" with HTTP 400;
		// only strict json_schema is accepted (https://platform.claude.com/docs/en/api/openai-sdk).
		if (
			!isAnthropicCompat ||
			(responseFormatType !== "text" && responseFormatType !== "json_object")
		) {
			payload.response_format = params.response_format;
		}
	}

	if (params.tools && params.tools.length > 0) {
		const allowStrict = supportsStrictToolCalling(
			targetModel,
			params.provider,
			options?.baseUrl ?? params.baseUrl,
			options?.supportsStrictTools,
		);
		payload.tools = params.tools.map((tool) => {
			if (!tool || typeof tool !== "object" || !tool.function) {
				return tool;
			}
			const { strict: _prevStrict, ...fnRest } = tool.function as {
				strict?: boolean | undefined;
				name: string;
				description?: string | undefined;
				parameters?: Record<string, unknown> | undefined;
			};
			return {
				...tool,
				function: allowStrict ? { ...fnRest, strict: true } : fnRest,
			};
		});
		payload.tool_choice = params.tool_choice ?? "auto";
	}

	return payload;
}
