/**
 * routerTypes.ts — Type definitions, constants, and custom errors for AgentRouter Client
 */

import { SEED_MODEL_MANIFEST_V2 } from "../modelManifestV2.js";

const EXCLUDED_SEED_GEMINI_RE = /(?:transcribe|tts|translate|image)/i;

function collectSeedGeminiModels(): readonly string[] {
	const seen = new Set<string>();
	const models: string[] = [];
	for (const slot of Object.values(SEED_MODEL_MANIFEST_V2.slots)) {
		if (!slot) continue;
		for (const raw of slot.models) {
			const model = raw.trim();
			const lower = model.toLowerCase();
			if (
				!model ||
				!lower.includes("gemini") ||
				EXCLUDED_SEED_GEMINI_RE.test(lower) ||
				seen.has(model)
			) {
				continue;
			}
			seen.add(model);
			models.push(model);
		}
	}
	return Object.freeze(models);
}

export const DEFAULT_AGENTROUTER_BASE_URL = "https://agentrouter.org/v1";
export const DEFAULT_GEMINI_BASE_URL =
	"https://generativelanguage.googleapis.com/v1beta/openai";

/**
 * @deprecated Seed-only compatibility snapshot derived from `SEED_MODEL_MANIFEST_V2`.
 * Runtime code MUST resolve active models dynamically via `getActiveModelManifestV2()`,
 * `resolveDefaultGeminiModel()`, or `resolveActivePreferredModelForProvider()`.
 */
export const DEFAULT_AGENTROUTER_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.agentrouter ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.gemini`. */
export const DEFAULT_GEMINI_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.gemini ?? "";
/** @deprecated Seed-only snapshot derived from `SEED_MODEL_MANIFEST_V2.slots.chairside_fast`. */
export const DEFAULT_GEMINI_FAST_MODEL =
	SEED_MODEL_MANIFEST_V2.slots.chairside_fast.models.find(
		(m) =>
			m.toLowerCase().includes("flash-lite") &&
			!m.toLowerCase().startsWith("vertex_ai/"),
	) ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.deepseek`. */
export const DEFAULT_DEEPSEEK_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.deepseek ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.groq`. */
export const DEFAULT_GROQ_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.groq ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.openai`. */
export const DEFAULT_OPENAI_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.openai ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.anthropic`. */
export const DEFAULT_ANTHROPIC_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.anthropic ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.openrouter`. */
export const DEFAULT_OPENROUTER_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.openrouter ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.yandexgpt`. */
export const DEFAULT_YANDEX_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.yandexgpt ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.gigachat`. */
export const DEFAULT_GIGACHAT_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.gigachat ?? "";
/** @deprecated Seed-only snapshot from `SEED_MODEL_MANIFEST_V2.providerDefaults.ollama`. */
export const DEFAULT_OLLAMA_MODEL =
	SEED_MODEL_MANIFEST_V2.providerDefaults?.ollama ?? "";
/**
 * @deprecated Seed-only compatibility snapshot derived from `SEED_MODEL_MANIFEST_V2.slots`.
 * Runtime checks MUST use `isGeminiModel()` / `getActiveSupportedGeminiModels()` against the live manifest.
 */
export const SUPPORTED_GEMINI_MODELS: readonly string[] =
	collectSeedGeminiModels();
export type SupportedGeminiModel = string;

export const DEFAULT_AGENTROUTER_KEYS: readonly string[] = Object.freeze(
	[
		process.env.AGENTROUTER_API_KEYS,
		process.env.GEMINI_API_KEY,
		process.env.GOOGLE_API_KEYS,
		process.env.GROQ_API_KEYS,
		process.env.OPENAI_API_KEYS,
	]
		.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
		.flatMap((v) => v.split(","))
		.map((k) => k.trim())
		.filter((k) => k.length > 0),
);

export const DEFAULT_TIMEOUT_MS = 120_000; // 120 seconds for deep reasoning models
export const DEFAULT_CHAIRSIDE_TIMEOUT_MS = 5000; // 5000ms SLA for chairside fast operations
export const MIN_REASONING_MAX_TOKENS = 4096;
export const AGENTROUTER_DEFAULT_MAX_TOKENS = 100_000;
export const GROQ_QWEN_MAX_OUTPUT_TOKENS = 950;
export const GROQ_QWEN_MAX_INPUT_TOKENS = 6_000;
export const GROQ_GPT_OSS_TPM_CAP = 7_800;
export const GROQ_GPT_OSS_MIN_HEADROOM = 256;
export const GEMMA4_TPM_CAP = 15_500;
export const GEMMA4_MAX_INPUT_TOKENS = 12_000;
export const GEMMA4_MIN_HEADROOM = 512;
export const DEFAULT_CLINICAL_TEMPERATURE = 0.2;

// Cooldown intervals
export const RATE_LIMIT_COOLDOWN_MS = 60_000; // 60s for 429
export const SERVER_ERROR_COOLDOWN_MS = 60_000; // 60s for 5xx / timeout
export const AUTH_ERROR_COOLDOWN_MS = 3_600_000; // 1 hour for 401/403 invalid key
export const MODEL_OVERLOAD_COOLDOWN_MS = 1_800_000; // 30 minutes (1800s) for 402 budget pool

export type AgentRouterRole = "system" | "user" | "assistant" | "tool";

export interface AgentRouterToolCallFunction {
	name: string;
	arguments: string; // JSON string payload per OpenAI spec
}

export interface AgentRouterToolCall {
	id: string;
	type: "function";
	function: AgentRouterToolCallFunction;
}

export interface AgentRouterChatMessage {
	role: AgentRouterRole;
	content?: string | null;
	name?: string;
	tool_call_id?: string;
	tool_calls?: AgentRouterToolCall[];
	reasoning_content?: string | null;
}

export interface AgentRouterToolDefinition {
	type: "function";
	function: {
		name: string;
		description?: string;
		parameters?: Record<string, unknown>;
		strict?: boolean;
	};
}

export type AgentRouterToolChoice =
	| "auto"
	| "none"
	| "required"
	| { type: "function"; function: { name: string } };

export interface AgentRouterChatParams {
	messages: AgentRouterChatMessage[];
	model?: string | undefined;
	tools?: AgentRouterToolDefinition[] | undefined;
	tool_choice?: AgentRouterToolChoice | undefined;
	temperature?: number | undefined; // default 0.2
	max_tokens?: number | undefined; // default >= 4096
	top_p?: number | undefined;
	frequency_penalty?: number | undefined;
	presence_penalty?: number | undefined;
	stop?: string | string[] | undefined;
	response_format?: { type: "text" | "json_object" } | undefined;
	reasoning_effort?: "low" | "medium" | "high" | "none" | undefined;
	/** Optional multimodal image URLs/data-URLs attached to the request (checked by Gemma/Qwen pre-flight guards). */
	imageUrls?: readonly string[] | undefined;
	timeoutMs?: number | undefined; // default 120s
	signal?: AbortSignal | undefined;
	apiKey?: string | undefined;
	baseUrl?: string | undefined;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	/** Stable session identifier for sticky multi-key routing and KV-cache prefix affinity. */
	sessionId?: string | undefined;
	feature?: string | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	isByok?: boolean | undefined;
	provider?: string | undefined;
	knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	routingTier?: string | undefined;
	/** F27/RL-3: actual manifest slot for availability telemetry (defaults to "clinical_reasoning" only for legacy callers). */
	manifestSlot?: ModelRouteSlotKind | undefined;
	/** F27/MP-1: when true, server-managed calls must go through the Sealed Relay with an active-manifest model; direct provider endpoints are refused. */
	enforceSealedRelay?: boolean | undefined;
	costBucket?: RecordAiUsageInput["costBucket"];
	/** Override `stream_options: { include_usage: true }` for OpenAI-compatible SSE endpoints. */
	streamIncludeUsage?: boolean | undefined;
	/** Pre-authorized outbound guard (avoids duplicate PG TX / quota reservation when caller manages guard lifecycle). */
	preparedGuard?: PreparedAiOutboundGuard | undefined;
	/** When true, caller owns `recordAiUsage` and `releaseReservation`; router skips duplicate ledger writes. */
	skipUsageAccounting?: boolean | undefined;
}

export interface AgentRouterChoice {
	index: number;
	message: {
		role: "assistant";
		content: string | null;
		tool_calls?: AgentRouterToolCall[] | undefined;
		reasoning_content?: string | null | undefined;
	};
	finish_reason: string | null;
}

export interface AgentRouterUsage {
	prompt_tokens: number;
	completion_tokens: number;
	total_tokens: number;
	prompt_cache_hit_tokens?: number | undefined;
	prompt_cache_miss_tokens?: number | undefined;
	reasoning_tokens?: number | undefined;
	prompt_tokens_details?: {
		cached_tokens?: number | undefined;
	} | undefined;
	completion_tokens_details?: {
		reasoning_tokens?: number | undefined;
	} | undefined;
}

export interface AgentRouterChatResponse {
	id: string;
	object: string;
	created: number;
	model: string;
	choices: AgentRouterChoice[];
	usage?: AgentRouterUsage;
	system_fingerprint?: string | null;
}

export interface AgentRouterToolCallDelta {
	index: number;
	id?: string | undefined;
	type?: "function" | undefined;
	function?: {
		name?: string | undefined;
		arguments?: string | undefined;
	} | undefined;
}

export interface AgentRouterStreamCallbacks {
	onChunk?: (contentChunk: string) => void;
	onReasoningChunk?: (reasoningChunk: string) => void;
	onToolCallDelta?: (delta: AgentRouterToolCallDelta) => void;
	onComplete?: (fullResponse: AgentRouterChatResponse) => void;
	onError?: (error: Error) => void;
}

import type {
	PreparedAiOutboundGuard,
	RecordAiUsageInput,
} from "../privacy/aiQuotaService.js";
import type { ModelRouteSlotKind } from "@dental/shared";

export interface AgentRouterOutboundGuardInput {
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly provider?: string | undefined;
	readonly model?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly feature?: string | undefined;
	readonly privacyModeOverride?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	readonly isByok?: boolean | undefined;
	readonly hasByokKey?: boolean | undefined;
	readonly estimatedRequestedTokens?: number | undefined;
	readonly reserve?: boolean | undefined;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
}

export interface RouterRecordUsageInput extends RecordAiUsageInput {
	readonly reasoningTokens?: number | undefined;
}

export interface AgentRouterClientConfig {
	baseUrl?: string;
	defaultModel?: string;
	apiKeys?: string[];
	fetchFn?: typeof fetch;
	prepareGuard?: ((input: AgentRouterOutboundGuardInput) => Promise<PreparedAiOutboundGuard>) | undefined;
	recordUsage?: ((input: RouterRecordUsageInput) => Promise<void>) | undefined;
	releaseReservation?: ((organizationId: string | null | undefined, reservationId: string | undefined) => Promise<void>) | undefined;
	/** Optional injectable abortable sleep for deterministic unit tests (e.g. Retry-After < 2s fast retry). */
	sleepFn?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}

export interface KeyHealthInfo {
	keyMask: string;
	cooldownUntil: number;
	isAvailable: boolean;
	failures: number;
}

export interface ModelHealthInfo {
	model: string;
	bannedUntil: number;
	isBanned: boolean;
}

export interface GeminiHealthCheckResult {
	valid: boolean;
	model: string;
	keyMask: string;
	latencyMs: number;
	baseUrl: string;
	error?: string;
}

/**
 * Error raised when a model's budget pool quota is exhausted (HTTP 402).
 * Note: the API key itself is NOT banned; only the specific model enters cooldown.
 */
export class AgentRouterModelOverloadedError extends Error {
	readonly status = 402;
	readonly model: string;
	readonly cooldownSeconds: number;

	constructor(model: string, cooldownSeconds: number, rawMessage?: string) {
		super(
			`AgentRouter model '${model}' budget pool quota exhausted (HTTP 402). Model banned for ${cooldownSeconds}s. Raw: ${rawMessage ?? "Budget pool quota has been exhausted"}`,
		);
		this.name = "AgentRouterModelOverloadedError";
		this.model = model;
		this.cooldownSeconds = cooldownSeconds;
	}
}

/**
 * Error raised when a provider returns workspace-wide HTTP 403 daily budget exhaustion.
 * Distinct from per-key HTTP 402 credit exhaustion on Modular/dl.new: remaining keys
 * sharing the same provider workspace are skipped immediately so the cascade moves on.
 */
export class AgentRouterProviderBudgetExhaustedError extends Error {
	readonly status = 403;
	readonly code = "provider_budget_exhausted" as const;
	readonly provider: string;
	readonly model: string;
	readonly cooldownSeconds: number;

	constructor(provider: string, model: string, cooldownSeconds: number) {
		super(
			`Исчерпан дневной лимит бюджета внешнего провайдера модели (${model}). Повторите запрос позже или переключите провайдера.`,
		);
		this.name = "AgentRouterProviderBudgetExhaustedError";
		this.provider = provider;
		this.model = model;
		this.cooldownSeconds = cooldownSeconds;
	}
}

/**
 * Error raised when all API keys in the pool are on cooldown or exhausted.
 */
export class AgentRouterAllKeysExhaustedError extends Error {
	readonly status = 429;
	readonly availableInMs: number;

	constructor(availableInMs: number) {
		super(
			`All AgentRouter API keys are currently cooling down. Next available in ${Math.ceil(availableInMs / 1000)}s.`,
		);
		this.name = "AgentRouterAllKeysExhaustedError";
		this.availableInMs = availableInMs;
	}
}

export type PreFlightSkipCode =
	| "GEMMA_NO_VISION"
	| "GEMMA_TPM_PREFLIGHT_SKIP"
	| "GROQ_GPT_OSS_TPM_PREFLIGHT_SKIP"
	| "GROQ_QWEN_TPM_PREFLIGHT_SKIP"
	| "GROQ_QWEN_MULTIFRAME_SKIP";

/**
 * Raised strictly BEFORE network I/O when a provider/model hard hardware ceiling
 * (e.g. Groq 8K TPM / Qwen 950 OTPM / Gemma 4 16K TPM or no-vision) would guarantee a 400/413/429 failure.
 */
export class AgentRouterPreFlightSkipError extends Error {
	readonly status = 422;
	readonly code: PreFlightSkipCode;
	readonly model: string;
	readonly provider: string;
	readonly estimatedInputTokens?: number | undefined;
	readonly headroomTokens?: number | undefined;

	constructor(input: {
		code: PreFlightSkipCode;
		model: string;
		provider: string;
		message: string;
		estimatedInputTokens?: number | undefined;
		headroomTokens?: number | undefined;
	}) {
		super(input.message);
		this.name = "AgentRouterPreFlightSkipError";
		this.code = input.code;
		this.model = input.model;
		this.provider = input.provider;
		this.estimatedInputTokens = input.estimatedInputTokens;
		this.headroomTokens = input.headroomTokens;
	}
}
