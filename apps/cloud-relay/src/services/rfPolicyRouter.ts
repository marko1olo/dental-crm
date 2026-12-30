/**
 * @file apps/cloud-relay/src/services/rfPolicyRouter.ts
 * @description Sovereign RF residency enforcement router, strict anti-SSRF upstream validator,
 * model allowlist, Anthropic/Gemini/OpenAI/RF path builders, multi-tier cost/quota guard,
 * and Zero-PHI billing ledger for Sealed AI Gateway Relay.
 */

import net from "node:net";
import {
	estimateModelCostMicroUsd,
	getModelCapabilities,
} from "@dental/shared/ai/harnessSync";
import { BoundedTtlMap } from "../boundedTtlMap.js";
import type { ClinicDataResidencyPolicy, ClinicLicensePlanTier, RegisteredAiGatewayLicense } from "./licenseAuthGuard.js";
import {
	buildProviderAuthHeader,
	collectRelayProviderKeys,
	fnv1aHash32,
	normalizeCloptimaModelName,
} from "./providerKeyPool.js";
import type { UsagePersistenceStore } from "./usagePersistence.js";

export { normalizeCloptimaModelName, collectRelayProviderKeys } from "./providerKeyPool.js";

export type AiGatewayUpstreamProvider =
	| "gemini"
	| "openai"
	| "anthropic"
	| "groq"
	| "deepseek"
	| "openrouter"
	| "modular"
	| "cloptima"
	| "dl_new"
	| "agentrouter"
	| "yandexgpt"
	| "gigachat"
	| "salutespeech";

export type AiGatewayRequestKind =
	| "chat"
	| "embeddings"
	| "audio"
	| "vision"
	| "gemini_native"
	| "decisions";

export interface ResolvedUpstreamTarget {
	readonly provider: AiGatewayUpstreamProvider;
	readonly model: string;
	readonly endpointUrl: string;
	readonly rfCompliant: boolean;
	readonly useEgressProxy: boolean;
	readonly authHeaderName: string;
	readonly authHeaderValue: string;
	readonly extraHeaders: Record<string, string>;
}

export interface UpstreamProviderKeys {
	readonly geminiApiKey?: string | undefined;
	readonly geminiApiKeys?: string | readonly string[] | undefined;
	readonly openaiApiKey?: string | undefined;
	readonly anthropicApiKey?: string | undefined;
	readonly groqApiKey?: string | undefined;
	readonly groqApiKeys?: string | readonly string[] | undefined;
	readonly deepseekApiKey?: string | undefined;
	readonly openrouterApiKey?: string | undefined;
	readonly modularApiKey?: string | undefined;
	readonly modularApiKeys?: string | readonly string[] | undefined;
	readonly cloptimaApiKey?: string | undefined;
	readonly cloptimaApiKeys?: string | readonly string[] | undefined;
	readonly dlNewApiKey?: string | undefined;
	readonly dlNewApiKeys?: string | readonly string[] | undefined;
	readonly agentRouterApiKey?: string | undefined;
	readonly agentRouterApiKeys?: string | readonly string[] | undefined;
	readonly yandexApiKey?: string | undefined;
	readonly gigachatApiKey?: string | undefined;
	readonly saluteSpeechApiKey?: string | undefined;
}

export interface UpstreamProviderBaseUrls {
	readonly geminiBaseUrl?: string | undefined;
	readonly openaiBaseUrl?: string | undefined;
	readonly anthropicBaseUrl?: string | undefined;
	readonly groqBaseUrl?: string | undefined;
	readonly deepseekBaseUrl?: string | undefined;
	readonly openrouterBaseUrl?: string | undefined;
	readonly modularBaseUrl?: string | undefined;
	readonly cloptimaBaseUrl?: string | undefined;
	readonly dlNewBaseUrl?: string | undefined;
	readonly agentRouterBaseUrl?: string | undefined;
	readonly yandexBaseUrl?: string | undefined;
	readonly gigachatBaseUrl?: string | undefined;
	readonly saluteSpeechBaseUrl?: string | undefined;
}

export interface RfPolicyDecisionOk {
	readonly allowed: true;
	readonly target: ResolvedUpstreamTarget;
}

export interface RfPolicyDecisionBlocked {
	readonly allowed: false;
	readonly statusCode: 403;
	readonly code: "RF_ONLY_POLICY_VIOLATION" | "MODEL_NOT_ALLOWED" | "SSRF_TARGET_BLOCKED";
	readonly message: string;
}

export type RfPolicyDecision = RfPolicyDecisionOk | RfPolicyDecisionBlocked;

export interface ZeroPhiBillingRecord {
	readonly licenseId: string;
	readonly orgId?: string | undefined;
	readonly deviceId?: string | undefined;
	readonly modelId: string;
	readonly provider: AiGatewayUpstreamProvider;
	readonly promptTokens: number;
	readonly cachedPromptTokens?: number | undefined;
	readonly completionTokens: number;
	readonly reasoningTokens?: number | undefined;
	readonly audioSeconds: number;
	readonly costMicroUsd: number;
	readonly timestampUtc: string;
}

export interface AiGatewayCostGuardConfig {
	readonly maxTokensPerRequest?: number | undefined;
	readonly defaultDemoDailyCapMicroUsd?: number | undefined;
	readonly defaultProDailyCapMicroUsd?: number | undefined;
	readonly globalDailySpendCapMicroUsd?: number | undefined;
	readonly defaultRpmLimit?: number | undefined;
	readonly defaultTpmLimit?: number | undefined;
	readonly defaultDeviceRpmLimit?: number | undefined;
	readonly defaultDeviceTpmLimit?: number | undefined;
	readonly persistence?: UsagePersistenceStore | undefined;
	readonly onGlobalCapAlert?: ((summary: { readonly dayKey: string; readonly totalMicroUsd: number; readonly capMicroUsd: number }) => void) | undefined;
	readonly nowFn?: (() => number) | undefined;
}

export type RelayRfCloudProvider = "yandexgpt" | "gigachat" | "salutespeech";

export const RELAY_RF_CLOUD_PROVIDERS: ReadonlySet<AiGatewayUpstreamProvider> = new Set<RelayRfCloudProvider>([
	"yandexgpt",
	"gigachat",
	"salutespeech",
]);

const RELAY_RF_CLOUD_PROVIDER_ALIASES: Readonly<Record<string, RelayRfCloudProvider>> = Object.freeze({
	yandex: "yandexgpt",
	yandexgpt: "yandexgpt",
	yandex_speechkit: "yandexgpt",
	gigachat: "gigachat",
	sber: "gigachat",
	salutespeech: "salutespeech",
	salute_speech: "salutespeech",
});

export function canonicalizeRelayRfCloudProvider(
	rawProvider?: string | null,
): RelayRfCloudProvider | null {
	const normalized = (rawProvider ?? "").trim().toLowerCase();
	if (!normalized) return null;
	return RELAY_RF_CLOUD_PROVIDER_ALIASES[normalized] ?? null;
}

const LOCAL_ON_PREM_PROVIDER_HINTS = new Set<string>([
	"ollama",
	"local",
	"local_ollama",
	"vllm",
	"local_vllm",
	"lmstudio",
	"llamacpp",
	"rf_custom",
	"sglang",
	"local_sglang",
	"local_self_hosted",
	"whisper_local",
	"local_whisper",
	"vosk_local",
	"on_device_stt",
]);

export function isLocalOnPremProviderHint(rawProvider?: string | null): boolean {
	const normalized = (rawProvider ?? "").trim().toLowerCase();
	if (!normalized) return false;
	return LOCAL_ON_PREM_PROVIDER_HINTS.has(normalized) || normalized.startsWith("local_");
}

export const ALLOWED_GLOBAL_UPSTREAM_HOSTS = new Set<string>([
	"generativelanguage.googleapis.com",
	"api.openai.com",
	"api.anthropic.com",
	"api.groq.com",
	"api.deepseek.com",
	"openrouter.ai",
	"api.modular.com",
	"api.cloptima.ai",
	"api.dl.new",
	"agentrouter.org",
]);

export const ALLOWED_RF_UPSTREAM_HOSTS = new Set<string>([
	"llm.api.cloud.yandex.net",
	"stt.api.cloud.yandex.net",
	"tts.api.cloud.yandex.net",
	"gigachat.devices.sberbank.ru",
	"smartspeech.sber.ru",
]);

export const DEFAULT_ALLOWED_MODELS: ReadonlySet<string> = new Set<string>([
	"deepseek-v4.1-flash",
	"deepseek/deepseek-v4.1-flash-1214",
	"deepseek-v4.1-flash-1214",
	"deepseek/deepseek-v4.1-flash-1017",
	"qwen/qwen3.8-27b",
	"zai-org/glm-5.3",
	"zai-org/glm-5.3-flash",
	"MiniMaxAI/MiniMax-M3.1-Flash",
	"google/gemma-4-31b-it",
	"gemma-4-31b-it",
	"gemma-4-26b-a4b-it",
	"vertex_ai/gemini-3.5-flash-lite",
	"gemini-helium",
	"gemini-3.1-flash-lite",
	"gemini-3-flash-preview",
	"openai/gpt-oss-120b",
	"meta-llama/llama-4-scout-17b-16e-instruct",
	"deepseek-flash",
	"deepseek-v4-pro",
	"deepseek-chat",
	"deepseek-reasoner",
	"gemini-4-hydrogen",
	"gemini-4-neon",
	"gemini-4-carbon",
	"gemini-4-argon",
	"gemini-3.1-pro-preview",
	"gemini-3.7-flash",
	"gemini-3.5-transcribe",
	"gemini-3.5-transcribe-live",
	"gemini-transcribe-1",
	"gemini-transcribe-live-1",
	"gemini-decision-2",
	"gemini-decision-1",
	"gemini-3.8-flash-tts",
	"gemini-3.8-flash-lite-tts",
	"gemini-3.1-flash-tts-preview",
	"gemini-2.5-flash-preview-tts",
	"gemini-2.5-flash-image",
	"qwen/qwen3.5-flash",
	"qwen/qwen3.6-plus",
	"z-ai/glm-5",
	"moonshotai/kimi-k2",
	"gemini-3.6-flash",
	"gemini-3.8-flash",
	"gemini-3.5-flash",
	"gemini-3.5-flash-lite",
	"gemini-2.5-pro",
	"gemini-2.5-flash",
	"gemini-2.5-flash-lite",
	"gemini-2.0-flash",
	"gemini-2.0-flash-live-001",
	"text-embedding-004",
	"gemini-embedding-001",
	"gpt-4o",
	"gpt-4o-mini",
	"gpt-4.1",
	"gpt-4.1-mini",
	"gpt-6.2-sol",
	"o1",
	"o3-mini",
	"text-embedding-3-small",
	"text-embedding-3-large",
	"whisper-1",
	"claude-3-5-sonnet-20241022",
	"claude-3-7-sonnet-20250219",
	"claude-sonnet-4-20250514",
	"claude-opus-4-20250514",
	"claude-3-5-haiku-20241022",
	"llama-3.3-70b-versatile",
	"llama-3.2-11b-vision-preview",
	"llama-3.2-90b-vision-preview",
	"whisper-large-v3",
	"whisper-large-v3-turbo",
	"qwen/qwen3.6-27b",
	"yandexgpt",
	"yandexgpt-lite",
	"yandexgpt-pro",
	"yandex-speechkit",
	"GigaChat",
	"GigaChat-2",
	"GigaChat-2-Pro",
	"GigaChat-2-Max",
	"salutespeech",
]);

const GEMINI_MODEL_ACTION_REGEX = /^([a-zA-Z0-9._-]+):(generateContent|streamGenerateContent)$/;

const DEFAULT_PROVIDER_ENDPOINTS: Readonly<Record<AiGatewayUpstreamProvider, { readonly chat: string; readonly embeddings: string; readonly audio: string; readonly vision: string }>> = Object.freeze({
	gemini: {
		chat: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
		embeddings: "https://generativelanguage.googleapis.com/v1beta/openai/embeddings",
		audio: "https://generativelanguage.googleapis.com/v1beta/openai/audio/transcriptions",
		vision: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
	},
	openai: {
		chat: "https://api.openai.com/v1/chat/completions",
		embeddings: "https://api.openai.com/v1/embeddings",
		audio: "https://api.openai.com/v1/audio/transcriptions",
		vision: "https://api.openai.com/v1/chat/completions",
	},
	anthropic: {
		chat: "https://api.anthropic.com/v1/messages",
		embeddings: "https://api.anthropic.com/v1/messages",
		audio: "https://api.anthropic.com/v1/messages",
		vision: "https://api.anthropic.com/v1/messages",
	},
	groq: {
		chat: "https://api.groq.com/openai/v1/chat/completions",
		embeddings: "https://api.groq.com/openai/v1/embeddings",
		audio: "https://api.groq.com/openai/v1/audio/transcriptions",
		vision: "https://api.groq.com/openai/v1/chat/completions",
	},
	deepseek: {
		chat: "https://api.deepseek.com/chat/completions",
		embeddings: "https://api.deepseek.com/embeddings",
		audio: "https://api.deepseek.com/audio/transcriptions",
		vision: "https://api.deepseek.com/chat/completions",
	},
	openrouter: {
		chat: "https://openrouter.ai/api/v1/chat/completions",
		embeddings: "https://openrouter.ai/api/v1/embeddings",
		audio: "https://openrouter.ai/api/v1/audio/transcriptions",
		vision: "https://openrouter.ai/api/v1/chat/completions",
	},
	modular: {
		chat: "https://api.modular.com/v1/chat/completions",
		embeddings: "https://api.modular.com/v1/embeddings",
		audio: "https://api.modular.com/v1/audio/transcriptions",
		vision: "https://api.modular.com/v1/chat/completions",
	},
	cloptima: {
		chat: "https://api.cloptima.ai/v1/ai/chat/completions",
		embeddings: "https://api.cloptima.ai/v1/ai/embeddings",
		audio: "https://api.cloptima.ai/v1/ai/audio/transcriptions",
		vision: "https://api.cloptima.ai/v1/ai/chat/completions",
	},
	dl_new: {
		chat: "https://api.dl.new/v1/chat/completions",
		embeddings: "https://api.dl.new/v1/embeddings",
		audio: "https://api.dl.new/v1/audio/transcriptions",
		vision: "https://api.dl.new/v1/chat/completions",
	},
	agentrouter: {
		chat: "https://agentrouter.org/v1/chat/completions",
		embeddings: "https://agentrouter.org/v1/embeddings",
		audio: "https://agentrouter.org/v1/audio/transcriptions",
		vision: "https://agentrouter.org/v1/chat/completions",
	},
	yandexgpt: {
		chat: "https://llm.api.cloud.yandex.net/foundationModels/v1/completion",
		embeddings: "https://llm.api.cloud.yandex.net/foundationModels/v1/textEmbedding",
		audio: "https://stt.api.cloud.yandex.net/speech/v1/stt:recognize",
		vision: "https://llm.api.cloud.yandex.net/foundationModels/v1/completion",
	},
	gigachat: {
		chat: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
		embeddings: "https://gigachat.devices.sberbank.ru/api/v1/embeddings",
		audio: "https://smartspeech.sber.ru/rest/v1/speech:recognize",
		vision: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
	},
	salutespeech: {
		chat: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
		embeddings: "https://gigachat.devices.sberbank.ru/api/v1/embeddings",
		audio: "https://smartspeech.sber.ru/rest/v1/speech:recognize",
		vision: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
	},
});

function parseIpv4ToUint32(host: string): number | null {
	const cleaned = host.trim();
	// Decimal integer form (e.g. 2130706433) or hex integer form (0x7f000001)
	if (/^\d+$/.test(cleaned)) {
		const n = Number(cleaned);
		if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) return n >>> 0;
		return null;
	}
	if (/^0x[0-9a-f]+$/i.test(cleaned)) {
		const n = Number.parseInt(cleaned, 16);
		if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) return n >>> 0;
		return null;
	}
	const parts = cleaned.split(".");
	if (parts.length !== 4) return null;
	const octets: number[] = [];
	for (const p of parts) {
		if (!p || p.length > 4) return null;
		let val: number;
		if (/^0x[0-9a-f]+$/i.test(p)) {
			val = Number.parseInt(p, 16);
		} else if (/^0[0-7]+$/.test(p)) {
			val = Number.parseInt(p, 8);
		} else if (/^\d+$/.test(p)) {
			val = Number.parseInt(p, 10);
		} else {
			return null;
		}
		if (!Number.isInteger(val) || val < 0 || val > 255) return null;
		octets.push(val);
	}
	return (((octets[0] ?? 0) << 24) | ((octets[1] ?? 0) << 16) | ((octets[2] ?? 0) << 8) | (octets[3] ?? 0)) >>> 0;
}

function isPrivateOrReservedIpv4(ipv4: number): boolean {
	const a = (ipv4 >>> 24) & 0xff;
	const b = (ipv4 >>> 16) & 0xff;
	if (a === 0) return true; // 0.0.0.0/8
	if (a === 10) return true; // RFC1918
	if (a === 127) return true; // Loopback
	if (a === 169 && b === 254) return true; // Link-local / cloud metadata
	if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
	if (a === 192 && b === 168) return true; // RFC1918
	if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
	if (a >= 224) return true; // Multicast / reserved
	return false;
}

function normalizeShortIpv4ViaUrl(rawHost: string): string | null {
	try {
		const parsed = new URL(`http://${rawHost}`);
		const normalized = parsed.hostname.trim().toLowerCase();
		return net.isIPv4(normalized) ? normalized : null;
	} catch {
		return null;
	}
}

export function isBlockedSsrfHost(rawHostname: string): boolean {
	const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
	if (!host) return true;
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
		return true;
	}
	if (host === "metadata.google.internal" || host === "metadata.goog") {
		return true;
	}
	const ipv4 = parseIpv4ToUint32(host);
	if (ipv4 !== null) {
		return isPrivateOrReservedIpv4(ipv4);
	}
	if (!host.includes(":")) {
		const normalizedIpv4 = normalizeShortIpv4ViaUrl(host);
		if (normalizedIpv4 !== null) {
			const parsedShort = parseIpv4ToUint32(normalizedIpv4);
			if (parsedShort !== null) {
				return isPrivateOrReservedIpv4(parsedShort);
			}
		}
	}
	if (net.isIPv6(host) || host.includes(":")) {
		const lower = host.toLowerCase();
		if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
			return true;
		}
		const mappedMatch = /^::ffff:([0-9a-f.:]+)$/i.exec(lower);
		if (mappedMatch?.[1]) {
			const mappedIpv4 = parseIpv4ToUint32(mappedMatch[1]);
			if (mappedIpv4 !== null && isPrivateOrReservedIpv4(mappedIpv4)) {
				return true;
			}
		}
		// Any raw IPv6 literal is disallowed for AI upstream targets
		return true;
	}
	return false;
}

export function isPrivateOrReservedIpAddress(rawIp: string): boolean {
	const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
	if (!cleaned) return true;
	if (net.isIPv4(cleaned)) {
		const ipv4 = parseIpv4ToUint32(cleaned);
		return ipv4 === null || isPrivateOrReservedIpv4(ipv4);
	}
	if (net.isIPv6(cleaned)) {
		if (cleaned === "::1" || cleaned === "::") return true;
		const firstGroup = cleaned.split(":")[0] ?? "";
		if (/^fe[89ab][0-9a-f]?$/i.test(firstGroup)) return true; // fe80::/10 link-local
		if (/^f[cd][0-9a-f]{2}$/i.test(firstGroup)) return true; // fc00::/7 ULA
		if (/^ff[0-9a-f]{2}$/i.test(firstGroup)) return true; // multicast
		const mappedMatch = /^::ffff:([0-9a-f.:]+)$/i.exec(cleaned);
		if (mappedMatch?.[1]) {
			const tail = mappedMatch[1];
			if (net.isIPv4(tail)) {
				const mappedV4 = parseIpv4ToUint32(tail);
				return mappedV4 === null || isPrivateOrReservedIpv4(mappedV4);
			}
			const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
			if (hexMatch?.[1] && hexMatch[2]) {
				const high = Number.parseInt(hexMatch[1], 16);
				const low = Number.parseInt(hexMatch[2], 16);
				const combined = (((high & 0xffff) << 16) | (low & 0xffff)) >>> 0;
				return isPrivateOrReservedIpv4(combined);
			}
		}
		return false;
	}
	return true;
}

export function validateUpstreamEndpointUrl(
	rawUrl: string,
	options?: {
		readonly requireRfHost?: boolean | undefined;
		readonly trustedHosts?: ReadonlySet<string> | undefined;
		readonly allowInsecureLoopback?: boolean | undefined;
	},
): { readonly ok: true; readonly parsed: URL; readonly hostname: string } | { readonly ok: false; readonly reason: string } {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return { ok: false, reason: "Invalid upstream URL syntax." };
	}

	if (parsed.username || parsed.password) {
		return { ok: false, reason: "Userinfo credentials are forbidden in upstream URLs." };
	}

	const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
	if (!hostname) {
		return { ok: false, reason: "Upstream hostname is empty." };
	}

	const isLoopback = hostname === "127.0.0.1" || hostname === "localhost";
	if (parsed.protocol !== "https:") {
		if (!(options?.allowInsecureLoopback && isLoopback && parsed.protocol === "http:")) {
			return { ok: false, reason: "Only HTTPS upstream protocols are allowed." };
		}
	}

	if (!options?.allowInsecureLoopback && isBlockedSsrfHost(hostname)) {
		return { ok: false, reason: `Blocked private, loopback, or metadata host "${hostname}".` };
	}

	const allowedSet = new Set<string>(
		options?.requireRfHost
			? [...ALLOWED_RF_UPSTREAM_HOSTS]
			: [...ALLOWED_GLOBAL_UPSTREAM_HOSTS, ...ALLOWED_RF_UPSTREAM_HOSTS],
	);
	if (options?.trustedHosts) {
		for (const h of options.trustedHosts) {
			allowedSet.add(h.trim().toLowerCase().replace(/\.$/, ""));
		}
	}

	if (!allowedSet.has(hostname)) {
		return { ok: false, reason: `Upstream hostname "${hostname}" is not in the allowlist.` };
	}

	return { ok: true, parsed, hostname };
}

export function isForeignUpstreamUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		if (parsed.username || parsed.password) return true;
		const host = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
		if (!host) return true;
		return !ALLOWED_RF_UPSTREAM_HOSTS.has(host);
	} catch {
		return true;
	}
}

function selectStickyProviderKey(
	keys: readonly string[],
	sessionId?: string | undefined,
): string {
	if (keys.length === 0) return "";
	if (keys.length === 1) return keys[0] ?? "";
	const normalizedSession = sessionId?.trim();
	if (!normalizedSession) {
		return keys[0] ?? "";
	}
	const idx = fnv1aHash32(normalizedSession) % keys.length;
	return keys[idx] ?? keys[0] ?? "";
}

export function inferProviderFromModelAndHint(
	model: string,
	providerHint?: string | undefined,
): AiGatewayUpstreamProvider | null {
	const hint = (providerHint ?? "").trim().toLowerCase();
	const lowerModel = model.trim().toLowerCase();

	// 1. Honor explicit RF cloud aliases and local on-prem providers FIRST so
	//    cloud-relay NEVER silently falls local providers through to "gemini".
	const rfCloudProvider = canonicalizeRelayRfCloudProvider(hint);
	if (rfCloudProvider) return rfCloudProvider;
	if (isLocalOnPremProviderHint(hint)) return null;
	if (hint === "dl_new" || hint === "dl.new") return "dl_new";
	if (hint === "agentrouter") return "agentrouter";
	if (hint === "modular") return "modular";
	if (hint === "cloptima") return "cloptima";
	if (hint === "groq") return "groq";
	if (hint === "gemini" || hint === "google") return "gemini";
	if (hint === "anthropic" || hint === "claude") return "anthropic";
	if (hint === "openai") return "openai";
	if (hint === "deepseek") return "deepseek";
	if (hint === "openrouter") return "openrouter";

	// 2. Fallback model-ID inference when no explicit provider hint was given
	if (lowerModel.includes("yandex")) return "yandexgpt";
	if (lowerModel.includes("gigachat")) return "gigachat";
	if (lowerModel.includes("salute")) return "salutespeech";
	if (
		lowerModel.startsWith("ollama/") ||
		lowerModel.startsWith("local/") ||
		lowerModel.startsWith("vllm/") ||
		lowerModel.startsWith("lmstudio/") ||
		lowerModel.startsWith("llamacpp/")
	) {
		return null;
	}
	if (lowerModel.includes("gpt-oss") || lowerModel.includes("llama") || lowerModel.includes("whisper-large")) {
		return "groq";
	}
	if (
		lowerModel.startsWith("deepseek/") ||
		lowerModel.startsWith("zai-org/") ||
		lowerModel.startsWith("minimaxai/") ||
		lowerModel.startsWith("google/gemma-") ||
		lowerModel.startsWith("qwen/qwen3.8-")
	) {
		return "modular";
	}
	if (
		lowerModel.startsWith("vertex_ai/") ||
		lowerModel === "gemini-4-argon" ||
		lowerModel === "gemini-3.7-flash" ||
		lowerModel === "gemini-3.1-pro-preview" ||
		lowerModel === "gemini-2.5-flash-image" ||
		lowerModel.startsWith("gemini-3.5-transcribe")
	) {
		return "cloptima";
	}
	if (lowerModel.startsWith("claude-")) return "anthropic";
	if (
		lowerModel.startsWith("gpt-") ||
		lowerModel.startsWith("o1") ||
		lowerModel.startsWith("o3") ||
		lowerModel.startsWith("text-embedding-3") ||
		lowerModel === "whisper-1"
	) {
		return "openai";
	}
	if (lowerModel.startsWith("deepseek-")) return "deepseek";
	if (
		lowerModel.startsWith("qwen/") ||
		lowerModel.startsWith("z-ai/") ||
		lowerModel.startsWith("moonshotai/") ||
		lowerModel.startsWith("minimax/")
	) {
		return "openrouter";
	}
	return "gemini";
}

export function buildProviderEndpointUrl(input: {
	readonly provider: AiGatewayUpstreamProvider;
	readonly kind: AiGatewayRequestKind;
	readonly model: string;
	readonly geminiAction?: string | undefined;
	readonly customBase?: string | undefined;
}): string {
	const cleanBase = input.customBase?.trim().replace(/\/+$/, "");

	if (input.kind === "gemini_native") {
		const action = input.geminiAction ?? "generateContent";
		if (cleanBase) {
			return `${cleanBase}/v1beta/models/${encodeURIComponent(input.model)}:${action}`;
		}
		return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:${action}`;
	}

	if (input.kind === "decisions") {
		if (cleanBase) {
			return `${cleanBase}/v1beta/decisions`;
		}
		return "https://generativelanguage.googleapis.com/v1beta/decisions";
	}

	if (!cleanBase) {
		return DEFAULT_PROVIDER_ENDPOINTS[input.provider][input.kind];
	}

	switch (input.provider) {
		case "anthropic":
			return `${cleanBase}/v1/messages`;
		case "yandexgpt":
			if (input.kind === "audio") return `${cleanBase}/speech/v1/stt:recognize`;
			if (input.kind === "embeddings") return `${cleanBase}/foundationModels/v1/textEmbedding`;
			return `${cleanBase}/foundationModels/v1/completion`;
		case "gigachat":
		case "salutespeech":
			if (input.kind === "audio") return `${cleanBase}/rest/v1/speech:recognize`;
			if (input.kind === "embeddings") return `${cleanBase}/api/v1/embeddings`;
			return `${cleanBase}/api/v1/chat/completions`;
		case "openrouter": {
			const v1Base = cleanBase.endsWith("/api/v1") ? cleanBase : `${cleanBase}/api/v1`;
			if (input.kind === "audio") return `${v1Base}/audio/transcriptions`;
			if (input.kind === "embeddings") return `${v1Base}/embeddings`;
			return `${v1Base}/chat/completions`;
		}
		case "modular":
		case "dl_new":
		case "agentrouter": {
			const v1Base = cleanBase.endsWith("/v1") ? cleanBase : `${cleanBase}/v1`;
			if (input.kind === "audio") return `${v1Base}/audio/transcriptions`;
			if (input.kind === "embeddings") return `${v1Base}/embeddings`;
			return `${v1Base}/chat/completions`;
		}
		case "cloptima": {
			const aiBase = cleanBase.endsWith("/v1/ai") ? cleanBase : `${cleanBase}/v1/ai`;
			if (input.kind === "audio") return `${aiBase}/audio/transcriptions`;
			if (input.kind === "embeddings") return `${aiBase}/embeddings`;
			return `${aiBase}/chat/completions`;
		}
		case "deepseek":
		case "gemini":
		case "openai":
		case "groq":
		default: {
			if (input.kind === "audio") return `${cleanBase}/audio/transcriptions`;
			if (input.kind === "embeddings") return `${cleanBase}/embeddings`;
			return `${cleanBase}/chat/completions`;
		}
	}
}

export function parseGeminiModelAction(rawModelAction: string): {
	readonly model: string;
	readonly action: "generateContent" | "streamGenerateContent";
} | null {
	const trimmed = rawModelAction.trim();
	if (!trimmed || trimmed.includes("/") || trimmed.includes("..") || trimmed.includes("\\")) {
		return null;
	}
	const match = GEMINI_MODEL_ACTION_REGEX.exec(trimmed);
	if (!match?.[1] || !match[2]) return null;
	const action = match[2] === "streamGenerateContent" ? "streamGenerateContent" : "generateContent";
	return { model: match[1], action };
}

export function resolveRfPolicyUpstreamRoute(input: {
	readonly kind: AiGatewayRequestKind;
	readonly model: string;
	readonly providerHint?: string | undefined;
	readonly geminiAction?: "generateContent" | "streamGenerateContent" | undefined;
	readonly forceRfGateway?: boolean | undefined;
	readonly licenseDataResidency: ClinicDataResidencyPolicy;
	readonly headerDataResidency?: string | null | undefined;
	readonly sessionId?: string | undefined;
	readonly providerKeys?: UpstreamProviderKeys | undefined;
	readonly baseUrls?: UpstreamProviderBaseUrls | undefined;
	readonly allowedModels?: ReadonlySet<string> | undefined;
	readonly trustedUpstreamHosts?: ReadonlySet<string> | undefined;
	readonly allowInsecureLoopback?: boolean | undefined;
}): RfPolicyDecision {
	const model = input.model.trim();
	if (!model || model.length > 160 || model.includes("..") || model.includes("\\")) {
		return {
			allowed: false,
			statusCode: 403,
			code: "MODEL_NOT_ALLOWED",
			message: "Requested model identifier is invalid.",
		};
	}

	const allowedModels = input.allowedModels ?? DEFAULT_ALLOWED_MODELS;
	if (!allowedModels.has(model)) {
		return {
			allowed: false,
			statusCode: 403,
			code: "MODEL_NOT_ALLOWED",
			message: `Model "${model}" is not permitted by the gateway allowlist.`,
		};
	}

	const enforceRfOnly =
		Boolean(input.forceRfGateway) ||
		input.licenseDataResidency === "rf_only" ||
		(input.headerDataResidency ?? "").trim().toLowerCase() === "rf_only";

	const provider =
		input.kind === "gemini_native" || input.kind === "decisions"
			? "gemini"
			: inferProviderFromModelAndHint(model, input.providerHint);
	if (provider === null) {
		return {
			allowed: false,
			statusCode: 403,
			code: enforceRfOnly ? "RF_ONLY_POLICY_VIOLATION" : "MODEL_NOT_ALLOWED",
			message: enforceRfOnly
				? `Local or on-prem provider for model "${model}" cannot be routed through cloud-relay under sovereign RF residency policy.`
				: `Local or on-prem provider for model "${model}" is not supported by cloud-relay.`,
		};
	}
	const rfCompliant = RELAY_RF_CLOUD_PROVIDERS.has(provider);

	const customBaseMap: Record<AiGatewayUpstreamProvider, string | undefined> = {
		gemini: input.baseUrls?.geminiBaseUrl,
		openai: input.baseUrls?.openaiBaseUrl,
		anthropic: input.baseUrls?.anthropicBaseUrl,
		groq: input.baseUrls?.groqBaseUrl,
		deepseek: input.baseUrls?.deepseekBaseUrl,
		openrouter: input.baseUrls?.openrouterBaseUrl,
		modular: input.baseUrls?.modularBaseUrl,
		cloptima: input.baseUrls?.cloptimaBaseUrl,
		dl_new: input.baseUrls?.dlNewBaseUrl,
		agentrouter: input.baseUrls?.agentRouterBaseUrl,
		yandexgpt: input.baseUrls?.yandexBaseUrl,
		gigachat: input.baseUrls?.gigachatBaseUrl,
		salutespeech: input.baseUrls?.saluteSpeechBaseUrl,
	};

	const endpointUrl = buildProviderEndpointUrl({
		provider,
		kind: input.kind,
		model,
		geminiAction: input.geminiAction,
		customBase: customBaseMap[provider],
	});

	const urlCheck = validateUpstreamEndpointUrl(endpointUrl, {
		requireRfHost: enforceRfOnly,
		trustedHosts: input.trustedUpstreamHosts,
		allowInsecureLoopback: input.allowInsecureLoopback,
	});
	if (!urlCheck.ok) {
		if (enforceRfOnly && (!rfCompliant || isForeignUpstreamUrl(endpointUrl))) {
			return {
				allowed: false,
				statusCode: 403,
				code: "RF_ONLY_POLICY_VIOLATION",
				message: `Model "${model}" (${provider}) is physically blocked under sovereign RF residency policy.`,
			};
		}
		return {
			allowed: false,
			statusCode: 403,
			code: "SSRF_TARGET_BLOCKED",
			message: urlCheck.reason,
		};
	}

	if (enforceRfOnly && (!rfCompliant || isForeignUpstreamUrl(endpointUrl))) {
		return {
			allowed: false,
			statusCode: 403,
			code: "RF_ONLY_POLICY_VIOLATION",
			message: `Model "${model}" (${provider}) is physically blocked under sovereign RF residency policy. Allowed RF providers: YandexGPT, GigaChat, SaluteSpeech.`,
		};
	}

	const keys = input.providerKeys ?? {};
	const providerPool = collectRelayProviderKeys(provider, keys);
	const rawKey = selectStickyProviderKey(providerPool, input.sessionId);
	const normalizedModel =
		provider === "cloptima" ? normalizeCloptimaModelName(model) : model;
	const authHeader = buildProviderAuthHeader(provider, input.kind, rawKey);

	return {
		allowed: true,
		target: {
			provider,
			model: normalizedModel,
			endpointUrl,
			rfCompliant,
			// Sovereign RF routes MUST exit directly from RF, never through foreign egress proxy
			useEgressProxy: !rfCompliant && !input.forceRfGateway,
			authHeaderName: authHeader.authHeaderName,
			authHeaderValue: authHeader.authHeaderValue,
			extraHeaders: authHeader.extraHeaders,
		},
	};
}

function isDeepSeekOffPeakUtc(timestampMs: number): boolean {
	const d = new Date(timestampMs);
	const day = d.getUTCDay();
	if (day === 0 || day === 6) return true;
	const hour = d.getUTCHours();
	return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

/**
 * Estimates micro-USD cost using late-2026 provider rates with prefix-cache hit discounts
 * (DeepSeek disk cache 96.7–98% off; Gemini 4 implicit cache 95% off; OpenRouter ~90% off).
 */
export function estimateCostMicroUsd(input: {
	readonly provider: AiGatewayUpstreamProvider;
	readonly modelId?: string | undefined;
	readonly promptTokens: number;
	readonly cachedPromptTokens?: number | undefined;
	readonly completionTokens: number;
	readonly reasoningTokens?: number | undefined;
	readonly reasoningIncludedInCompletion?: boolean | undefined;
	readonly audioSeconds?: number | undefined;
	readonly offPeak?: boolean | undefined;
	readonly nowMs?: number | undefined;
}): number {
	const audioMicroPerSecond = 250;
	const audioCost = Math.ceil(Math.max(0, input.audioSeconds ?? 0) * audioMicroPerSecond);
	const rawModelId = (input.modelId ?? "").trim();

	// SSOT pricing path: delegate all registered models to `@dental/shared/ai/harnessSync`
	// (`modelCapabilitiesRegistry.ts`) so Gemini 4, DeepSeek V4, Qwen 3.5/3.6, GLM-5, Kimi K2,
	// YandexGPT, and GigaChat share one authoritative micro-USD tariff + reasoningTokens model.
	const ssotModelLookupId =
		rawModelId ||
		(input.provider === "yandexgpt"
			? "yandexgpt"
			: input.provider === "gigachat"
				? "gigachat"
				: "");
	if (ssotModelLookupId) {
		const capabilitySpec = getModelCapabilities(ssotModelLookupId);
		if (capabilitySpec) {
			const tokenCost = estimateModelCostMicroUsd({
				modelId: capabilitySpec.model,
				promptTokens: input.promptTokens,
				cachedPromptTokens: input.cachedPromptTokens,
				completionTokens: input.completionTokens,
				reasoningTokens: input.reasoningTokens,
				reasoningIncludedInCompletion: input.reasoningIncludedInCompletion,
				timestampMs: input.nowMs ?? Date.now(),
				offPeak: input.offPeak,
			});
			if (tokenCost !== null) {
				return Math.max(1, tokenCost + audioCost);
			}
		}
	}

	const lowerModel = rawModelId.toLowerCase();
	let missRate = 350_000;
	let hitRate = 35_000;
	let outputRate = 1_050_000;
	let defaultReasoningIncluded = true;

	if (input.provider === "deepseek") {
		const offPeak = input.offPeak ?? isDeepSeekOffPeakUtc(input.nowMs ?? Date.now());
		const isPro = lowerModel.includes("pro") || lowerModel.includes("reasoner");
		if (isPro) {
			missRate = offPeak ? 660_000 : 1_320_000;
			hitRate = offPeak ? 22_000 : 44_000;
			outputRate = offPeak ? 1_980_000 : 3_960_000;
		} else {
			missRate = offPeak ? 150_000 : 300_000;
			hitRate = offPeak ? 3_000 : 6_000;
			outputRate = offPeak ? 600_000 : 1_200_000;
		}
	} else if (input.provider === "gemini" && lowerModel.startsWith("gemini-4-")) {
		defaultReasoningIncluded = false;
		if (lowerModel.includes("carbon")) {
			missRate = 4_000_000;
			hitRate = 200_000;
			outputRate = 20_000_000;
		} else if (lowerModel.includes("neon")) {
			missRate = 3_000_000;
			hitRate = 150_000;
			outputRate = 15_000_000;
		} else {
			missRate = 1_500_000;
			hitRate = 75_000;
			outputRate = 7_500_000;
		}
	} else if (input.provider === "openai" || input.provider === "anthropic") {
		missRate = 2_500_000;
		hitRate = 250_000;
		outputRate = 10_000_000;
	} else if (input.provider === "yandexgpt") {
		missRate = 2_110_000;
		hitRate = 2_110_000;
		outputRate = 2_110_000;
	} else if (input.provider === "gigachat") {
		missRate = 1_050_000;
		hitRate = 1_050_000;
		outputRate = 1_050_000;
	}

	const safePrompt = Math.max(0, input.promptTokens);
	const safeCached = Math.min(safePrompt, Math.max(0, input.cachedPromptTokens ?? 0));
	const uncachedPrompt = safePrompt - safeCached;
	const safeCompletion = Math.max(0, input.completionTokens);
	const safeReasoning = Math.max(0, input.reasoningTokens ?? 0);
	const reasoningIncluded = input.reasoningIncludedInCompletion ?? defaultReasoningIncluded;
	const billableOutputTokens = reasoningIncluded
		? safeCompletion
		: safeCompletion + safeReasoning;
	const promptCost = Math.ceil((uncachedPrompt * missRate + safeCached * hitRate) / 1_000_000);
	const completionCost = Math.ceil((billableOutputTokens * outputRate) / 1_000_000);
	return Math.max(1, promptCost + completionCost + audioCost);
}

export interface LicenseUsageSummary {
	readonly licenseId: string;
	readonly dayKey: string;
	readonly monthKey: string;
	readonly dailySpendMicroUsd: number;
	readonly dailyCapMicroUsd: number;
	readonly monthlySpendMicroUsd: number;
	readonly monthlyCapMicroUsd: number;
	readonly remainingDailyMicroUsd: number;
	readonly rpmLimit: number;
	readonly tpmLimit: number;
	readonly requestsThisMinute: number;
	readonly tokensThisMinute: number;
}

export interface BudgetReservation {
	readonly licenseId: string;
	readonly dayKey: string;
	readonly monthKey: string;
	readonly reservedMicroUsd: number;
	settled: boolean;
}

export class AiGatewayCostGuard {
	private readonly maxTokensPerRequest: number;
	private readonly defaultDemoDailyCapMicroUsd: number;
	private readonly defaultProDailyCapMicroUsd: number;
	private readonly globalDailySpendCapMicroUsd: number;
	private readonly defaultRpmLimit: number;
	private readonly defaultTpmLimit: number;
	private readonly defaultDeviceRpmLimit: number;
	private readonly defaultDeviceTpmLimit: number;
	private readonly persistence: UsagePersistenceStore | undefined;
	private readonly onGlobalCapAlert: AiGatewayCostGuardConfig["onGlobalCapAlert"];
	private readonly nowFn: () => number;

	private readonly minuteBuckets = new BoundedTtlMap<
		string,
		{ requests: number; tokens: number }
	>({
		maxEntries: 50_000,
		ttlMs: 65_000,
	});
	private readonly deviceMinuteBuckets = new BoundedTtlMap<
		string,
		{ requests: number; tokens: number }
	>({
		maxEntries: 100_000,
		ttlMs: 65_000,
	});
	private readonly dailyLicenseSpend = new BoundedTtlMap<string, number>({
		maxEntries: 50_000,
		ttlMs: 36 * 60 * 60_000,
	});
	private readonly monthlyLicenseSpend = new BoundedTtlMap<string, number>({
		maxEntries: 50_000,
		ttlMs: 35 * 24 * 60 * 60_000,
	});
	private readonly dailyGlobalSpend = new BoundedTtlMap<string, number>({
		maxEntries: 16,
		ttlMs: 36 * 60 * 60_000,
	});
	private readonly inFlightLicenseDaily = new BoundedTtlMap<string, number>({
		maxEntries: 50_000,
		ttlMs: 10 * 60_000,
	});
	private readonly inFlightLicenseMonthly = new BoundedTtlMap<string, number>({
		maxEntries: 50_000,
		ttlMs: 10 * 60_000,
	});
	private readonly inFlightGlobalDaily = new BoundedTtlMap<string, number>({
		maxEntries: 16,
		ttlMs: 10 * 60_000,
	});
	private readonly billingLedger: ZeroPhiBillingRecord[] = [];
	private readonly maxLedgerEntries = 5_000;
	private readonly globalAlertSentForDay = new Set<string>();

	constructor(config: AiGatewayCostGuardConfig = {}) {
		this.maxTokensPerRequest = Math.max(256, config.maxTokensPerRequest ?? 16_384);
		this.defaultDemoDailyCapMicroUsd = Math.max(
			1_000,
			config.defaultDemoDailyCapMicroUsd ?? 500_000,
		);
		this.defaultProDailyCapMicroUsd = Math.max(
			100_000,
			config.defaultProDailyCapMicroUsd ?? 25_000_000,
		);
		this.globalDailySpendCapMicroUsd = Math.max(
			100_000,
			config.globalDailySpendCapMicroUsd ??
				Number(process.env.GLOBAL_DAILY_SPEND_CAP_MICRO_USD || 500_000_000),
		);
		this.defaultRpmLimit = Math.max(1, config.defaultRpmLimit ?? 60);
		this.defaultTpmLimit = Math.max(1_000, config.defaultTpmLimit ?? 120_000);
		this.defaultDeviceRpmLimit = Math.max(1, config.defaultDeviceRpmLimit ?? 30);
		this.defaultDeviceTpmLimit = Math.max(1_000, config.defaultDeviceTpmLimit ?? 60_000);
		this.persistence = config.persistence;
		this.onGlobalCapAlert = config.onGlobalCapAlert;
		this.nowFn = config.nowFn ?? Date.now;
	}

	private utcDayKey(): string {
		const now = new Date(this.nowFn());
		const year = now.getUTCFullYear();
		const month = String(now.getUTCMonth() + 1).padStart(2, "0");
		const day = String(now.getUTCDate()).padStart(2, "0");
		return `${year}-${month}-${day}`;
	}

	private utcMonthKey(): string {
		const now = new Date(this.nowFn());
		const year = now.getUTCFullYear();
		const month = String(now.getUTCMonth() + 1).padStart(2, "0");
		return `${year}-${month}`;
	}

	private resolveDailyCapMicroUsd(license: RegisteredAiGatewayLicense): number {
		if (typeof license.dailyCapMicroUsd === "number" && license.dailyCapMicroUsd > 0) {
			return license.dailyCapMicroUsd;
		}
		const tierCaps: Record<ClinicLicensePlanTier, number> = {
			demo: this.defaultDemoDailyCapMicroUsd,
			solo: 5_000_000,
			clinic_pro: this.defaultProDailyCapMicroUsd,
			enterprise: 150_000_000,
		};
		return tierCaps[license.planTier];
	}

	private resolveMonthlyCapMicroUsd(license: RegisteredAiGatewayLicense): number {
		if (typeof license.monthlyCapMicroUsd === "number" && license.monthlyCapMicroUsd > 0) {
			return license.monthlyCapMicroUsd;
		}
		return this.resolveDailyCapMicroUsd(license) * 30;
	}

	private getStoredDailyGlobal(dayKey: string): number {
		if (this.persistence) {
			return Math.max(this.persistence.getDailyGlobalSpend(dayKey), this.dailyGlobalSpend.get(dayKey) ?? 0);
		}
		return this.dailyGlobalSpend.get(dayKey) ?? 0;
	}

	private getStoredDailyLicense(licenseId: string, dayKey: string): number {
		const key = `${licenseId}:${dayKey}`;
		if (this.persistence) {
			return Math.max(this.persistence.getDailyLicenseSpend(key), this.dailyLicenseSpend.get(key) ?? 0);
		}
		return this.dailyLicenseSpend.get(key) ?? 0;
	}

	private getStoredMonthlyLicense(licenseId: string, monthKey: string): number {
		const key = `${licenseId}:${monthKey}`;
		if (this.persistence) {
			return Math.max(this.persistence.getMonthlyLicenseSpend(key), this.monthlyLicenseSpend.get(key) ?? 0);
		}
		return this.monthlyLicenseSpend.get(key) ?? 0;
	}

	public releaseReservation(reservation: BudgetReservation | null | undefined): void {
		if (!reservation || reservation.settled || reservation.reservedMicroUsd <= 0) {
			return;
		}
		reservation.settled = true;
		const delta = reservation.reservedMicroUsd;
		const licDayKey = `${reservation.licenseId}:${reservation.dayKey}`;
		const licMonthKey = `${reservation.licenseId}:${reservation.monthKey}`;

		const nextLicDay = Math.max(0, (this.inFlightLicenseDaily.get(licDayKey) ?? 0) - delta);
		if (nextLicDay === 0) this.inFlightLicenseDaily.delete(licDayKey);
		else this.inFlightLicenseDaily.set(licDayKey, nextLicDay);

		const nextLicMonth = Math.max(0, (this.inFlightLicenseMonthly.get(licMonthKey) ?? 0) - delta);
		if (nextLicMonth === 0) this.inFlightLicenseMonthly.delete(licMonthKey);
		else this.inFlightLicenseMonthly.set(licMonthKey, nextLicMonth);

		const nextGlobal = Math.max(0, (this.inFlightGlobalDaily.get(reservation.dayKey) ?? 0) - delta);
		if (nextGlobal === 0) this.inFlightGlobalDaily.delete(reservation.dayKey);
		else this.inFlightGlobalDaily.set(reservation.dayKey, nextGlobal);
	}

	public checkPreRequest(input: {
		readonly license: RegisteredAiGatewayLicense;
		readonly deviceId?: string | undefined;
		readonly requestedMaxTokens?: number | undefined;
		readonly estimatedPromptTokens?: number | undefined;
		readonly estimatedCostMicroUsd?: number | undefined;
	}):
		| { readonly allowed: true; readonly clampedMaxTokens: number; readonly reservation: BudgetReservation }
		| {
				readonly allowed: false;
				readonly statusCode: 429 | 503;
				readonly code: "RATE_LIMIT_EXCEEDED" | "LICENSE_QUOTA_EXCEEDED" | "GLOBAL_SPEND_CAP_EXCEEDED";
				readonly message: string;
				readonly retryAfterSec: number;
		  } {
		const nowMs = this.nowFn();
		const dayKey = this.utcDayKey();
		const monthKey = this.utcMonthKey();
		const minuteSlot = Math.floor(nowMs / 60_000);
		const retryAfterMinuteSec = Math.max(1, 60 - Math.floor((nowMs % 60_000) / 1000));
		const reserveAmount = Math.max(0, Math.trunc(input.estimatedCostMicroUsd ?? 0));
		const licDayKey = `${input.license.licenseId}:${dayKey}`;
		const licMonthKey = `${input.license.licenseId}:${monthKey}`;

		// Global emergency platform cap (including synchronous in-flight reservations)
		const globalUsed = this.getStoredDailyGlobal(dayKey) + (this.inFlightGlobalDaily.get(dayKey) ?? 0);
		if (globalUsed >= this.globalDailySpendCapMicroUsd || (reserveAmount > 0 && globalUsed + reserveAmount > this.globalDailySpendCapMicroUsd)) {
			if (!this.globalAlertSentForDay.has(dayKey)) {
				this.globalAlertSentForDay.add(dayKey);
				this.onGlobalCapAlert?.({
					dayKey,
					totalMicroUsd: globalUsed,
					capMicroUsd: this.globalDailySpendCapMicroUsd,
				});
			}
			return {
				allowed: false,
				statusCode: 503,
				code: "GLOBAL_SPEND_CAP_EXCEEDED",
				message: "Platform daily AI spend safety fuse reached.",
				retryAfterSec: 3600,
			};
		}

		// Daily and monthly per-license cost cap (including synchronous in-flight reservations)
		const licenseUsed = this.getStoredDailyLicense(input.license.licenseId, dayKey) + (this.inFlightLicenseDaily.get(licDayKey) ?? 0);
		const licenseCap = this.resolveDailyCapMicroUsd(input.license);
		if (licenseUsed >= licenseCap || (reserveAmount > 0 && licenseUsed + reserveAmount > licenseCap)) {
			return {
				allowed: false,
				statusCode: 429,
				code: "LICENSE_QUOTA_EXCEEDED",
				message: `Daily AI quota exceeded for license plan "${input.license.planTier}".`,
				retryAfterSec: 3600,
			};
		}
		const monthlyUsed = this.getStoredMonthlyLicense(input.license.licenseId, monthKey) + (this.inFlightLicenseMonthly.get(licMonthKey) ?? 0);
		const monthlyCap = this.resolveMonthlyCapMicroUsd(input.license);
		if (monthlyUsed >= monthlyCap || (reserveAmount > 0 && monthlyUsed + reserveAmount > monthlyCap)) {
			return {
				allowed: false,
				statusCode: 429,
				code: "LICENSE_QUOTA_EXCEEDED",
				message: `Monthly AI quota exceeded for license plan "${input.license.planTier}".`,
				retryAfterSec: 3600,
			};
		}

		// Per-license minute RPM / TPM bucket
		const rpmLimit = input.license.rpmLimit ?? (input.license.planTier === "demo" ? 15 : this.defaultRpmLimit);
		const tpmLimit = input.license.tpmLimit ?? (input.license.planTier === "demo" ? 20_000 : this.defaultTpmLimit);
		const bucketKey = `${input.license.licenseId}:${minuteSlot}`;
		const bucket = this.minuteBuckets.get(bucketKey) ?? { requests: 0, tokens: 0 };
		const estTokens = Math.max(0, input.estimatedPromptTokens ?? 0);
		if (bucket.requests + 1 > rpmLimit || bucket.tokens + estTokens > tpmLimit) {
			return {
				allowed: false,
				statusCode: 429,
				code: "RATE_LIMIT_EXCEEDED",
				message: "Per-minute AI gateway rate limit exceeded.",
				retryAfterSec: retryAfterMinuteSec,
			};
		}

		// Per-device minute RPM / TPM bucket
		const deviceId = input.deviceId?.trim();
		if (deviceId) {
			const devRpmLimit = input.license.rpmLimitPerDevice ?? Math.min(rpmLimit, this.defaultDeviceRpmLimit);
			const devTpmLimit = input.license.tpmLimitPerDevice ?? Math.min(tpmLimit, this.defaultDeviceTpmLimit);
			const devKey = `${input.license.licenseId}:${deviceId}:${minuteSlot}`;
			const devBucket = this.deviceMinuteBuckets.get(devKey) ?? { requests: 0, tokens: 0 };
			if (devBucket.requests + 1 > devRpmLimit || devBucket.tokens + estTokens > devTpmLimit) {
				return {
					allowed: false,
					statusCode: 429,
					code: "RATE_LIMIT_EXCEEDED",
					message: "Per-device AI gateway rate limit exceeded.",
					retryAfterSec: retryAfterMinuteSec,
				};
			}
			this.deviceMinuteBuckets.set(devKey, {
				requests: devBucket.requests + 1,
				tokens: devBucket.tokens + estTokens,
			});
		}

		this.minuteBuckets.set(bucketKey, {
			requests: bucket.requests + 1,
			tokens: bucket.tokens + estTokens,
		});

		if (reserveAmount > 0) {
			this.inFlightLicenseDaily.set(licDayKey, (this.inFlightLicenseDaily.get(licDayKey) ?? 0) + reserveAmount);
			this.inFlightLicenseMonthly.set(licMonthKey, (this.inFlightLicenseMonthly.get(licMonthKey) ?? 0) + reserveAmount);
			this.inFlightGlobalDaily.set(dayKey, (this.inFlightGlobalDaily.get(dayKey) ?? 0) + reserveAmount);
		}

		const requested =
			typeof input.requestedMaxTokens === "number" && input.requestedMaxTokens > 0
				? Math.trunc(input.requestedMaxTokens)
				: 4096;
		const clampedMaxTokens = Math.min(this.maxTokensPerRequest, requested);

		return {
			allowed: true,
			clampedMaxTokens,
			reservation: {
				licenseId: input.license.licenseId,
				dayKey,
				monthKey,
				reservedMicroUsd: reserveAmount,
				settled: reserveAmount === 0,
			},
		};
	}

	public isQuotaExhausted(license: RegisteredAiGatewayLicense): boolean {
		const dayKey = this.utcDayKey();
		const monthKey = this.utcMonthKey();
		const globalUsed = this.getStoredDailyGlobal(dayKey) + (this.inFlightGlobalDaily.get(dayKey) ?? 0);
		if (globalUsed >= this.globalDailySpendCapMicroUsd) return true;
		const dailyUsed = this.getStoredDailyLicense(license.licenseId, dayKey) + (this.inFlightLicenseDaily.get(`${license.licenseId}:${dayKey}`) ?? 0);
		if (dailyUsed >= this.resolveDailyCapMicroUsd(license)) return true;
		const monthlyUsed = this.getStoredMonthlyLicense(license.licenseId, monthKey) + (this.inFlightLicenseMonthly.get(`${license.licenseId}:${monthKey}`) ?? 0);
		if (monthlyUsed >= this.resolveMonthlyCapMicroUsd(license)) return true;
		return false;
	}

	public recordUsage(input: {
		readonly licenseId: string;
		readonly orgId?: string | undefined;
		readonly deviceId?: string | undefined;
		readonly modelId: string;
		readonly provider: AiGatewayUpstreamProvider;
		readonly promptTokens: number;
		readonly cachedPromptTokens?: number | undefined;
		readonly completionTokens: number;
		readonly reasoningTokens?: number | undefined;
		readonly audioSeconds?: number | undefined;
		readonly explicitCostMicroUsd?: number | undefined;
		readonly reservation?: BudgetReservation | null | undefined;
	}): ZeroPhiBillingRecord {
		this.releaseReservation(input.reservation);
		const nowMs = this.nowFn();
		const dayKey = this.utcDayKey();
		const monthKey = this.utcMonthKey();
		const safeCached = Math.min(
			Math.max(0, Math.trunc(input.promptTokens)),
			Math.max(0, Math.trunc(input.cachedPromptTokens ?? 0)),
		);
		const safeReasoning = Math.max(0, Math.trunc(input.reasoningTokens ?? 0));
		const costMicroUsd =
			typeof input.explicitCostMicroUsd === "number" && input.explicitCostMicroUsd >= 0
				? Math.trunc(input.explicitCostMicroUsd)
				: estimateCostMicroUsd({
						provider: input.provider,
						modelId: input.modelId,
						promptTokens: input.promptTokens,
						cachedPromptTokens: safeCached,
						completionTokens: input.completionTokens,
						reasoningTokens: safeReasoning,
						audioSeconds: input.audioSeconds,
						nowMs,
					});

		let nextGlobal: number;
		if (this.persistence) {
			const updated = this.persistence.addSpend({
				licenseId: input.licenseId,
				dayKey,
				monthKey,
				costMicroUsd,
			});
			this.dailyLicenseSpend.set(`${input.licenseId}:${dayKey}`, updated.licenseDailyMicroUsd);
			this.monthlyLicenseSpend.set(`${input.licenseId}:${monthKey}`, updated.licenseMonthlyMicroUsd);
			this.dailyGlobalSpend.set(dayKey, updated.globalDailyMicroUsd);
			nextGlobal = updated.globalDailyMicroUsd;
		} else {
			const licenseDayKey = `${input.licenseId}:${dayKey}`;
			const licenseMonthKey = `${input.licenseId}:${monthKey}`;
			this.dailyLicenseSpend.set(
				licenseDayKey,
				(this.dailyLicenseSpend.get(licenseDayKey) ?? 0) + costMicroUsd,
			);
			this.monthlyLicenseSpend.set(
				licenseMonthKey,
				(this.monthlyLicenseSpend.get(licenseMonthKey) ?? 0) + costMicroUsd,
			);
			nextGlobal = (this.dailyGlobalSpend.get(dayKey) ?? 0) + costMicroUsd;
			this.dailyGlobalSpend.set(dayKey, nextGlobal);
		}

		if (nextGlobal >= this.globalDailySpendCapMicroUsd && !this.globalAlertSentForDay.has(dayKey)) {
			this.globalAlertSentForDay.add(dayKey);
			this.onGlobalCapAlert?.({
				dayKey,
				totalMicroUsd: nextGlobal,
				capMicroUsd: this.globalDailySpendCapMicroUsd,
			});
		}

		const record: ZeroPhiBillingRecord = {
			licenseId: input.licenseId,
			...(input.orgId ? { orgId: input.orgId } : {}),
			...(input.deviceId ? { deviceId: input.deviceId } : {}),
			modelId: input.modelId,
			provider: input.provider,
			promptTokens: Math.max(0, Math.trunc(input.promptTokens)),
			...(safeCached > 0 ? { cachedPromptTokens: safeCached } : {}),
			completionTokens: Math.max(0, Math.trunc(input.completionTokens)),
			...(safeReasoning > 0 ? { reasoningTokens: safeReasoning } : {}),
			audioSeconds: Math.max(0, input.audioSeconds ?? 0),
			costMicroUsd,
			timestampUtc: new Date(nowMs).toISOString(),
		};

		this.billingLedger.push(record);
		if (this.billingLedger.length > this.maxLedgerEntries) {
			this.billingLedger.splice(0, this.billingLedger.length - this.maxLedgerEntries);
		}
		return record;
	}

	public getBillingLedger(): readonly ZeroPhiBillingRecord[] {
		return this.billingLedger;
	}

	public getLicenseDailySpendMicroUsd(licenseId: string): number {
		return this.getStoredDailyLicense(licenseId, this.utcDayKey());
	}

	public getUsageSummary(license: RegisteredAiGatewayLicense): LicenseUsageSummary {
		const nowMs = this.nowFn();
		const dayKey = this.utcDayKey();
		const monthKey = this.utcMonthKey();
		const minuteSlot = Math.floor(nowMs / 60_000);
		const dailySpendMicroUsd = this.getStoredDailyLicense(license.licenseId, dayKey);
		const dailyCapMicroUsd = this.resolveDailyCapMicroUsd(license);
		const monthlySpendMicroUsd = this.getStoredMonthlyLicense(license.licenseId, monthKey);
		const monthlyCapMicroUsd = this.resolveMonthlyCapMicroUsd(license);
		const bucket = this.minuteBuckets.get(`${license.licenseId}:${minuteSlot}`) ?? { requests: 0, tokens: 0 };
		return {
			licenseId: license.licenseId,
			dayKey,
			monthKey,
			dailySpendMicroUsd,
			dailyCapMicroUsd,
			monthlySpendMicroUsd,
			monthlyCapMicroUsd,
			remainingDailyMicroUsd: Math.max(0, dailyCapMicroUsd - dailySpendMicroUsd),
			rpmLimit: license.rpmLimit ?? (license.planTier === "demo" ? 15 : this.defaultRpmLimit),
			tpmLimit: license.tpmLimit ?? (license.planTier === "demo" ? 20_000 : this.defaultTpmLimit),
			requestsThisMinute: bucket.requests,
			tokensThisMinute: bucket.tokens,
		};
	}
}
