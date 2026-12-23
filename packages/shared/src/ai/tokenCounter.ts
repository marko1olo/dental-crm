/**
 * @file packages/shared/src/ai/tokenCounter.ts
 * @description Master Token Counter, BPE Heuristics & Model Context Registry for DENTE AI.
 *
 * Implements:
 * 1. Dual-language BPE heuristic estimator (Cyrillic ~2.4 chars/token, Latin/Code ~4 chars/token).
 * 2. OpenAI / DeepSeek Tool Calling envelope overhead accounting.
 * 3. Actual token calibration against provider metadata (usage: prompt_tokens, completion_tokens).
 * 4. Model context window limits registry with configurable compaction thresholds (default 75-80%).
 */

import { isPlainRecord } from "../apiClient/httpClient.js";

export interface ModelContextSpec {
	readonly model: string;
	readonly contextLimit: number;
	/** Economic working context ceiling below Long-Context pricing cliffs and Context Rot. */
	readonly workingContextBudget: number;
	/** Tier-1 batch observation masking trigger (~65% of workingContextBudget). */
	readonly tier1MaskingThreshold: number;
	/** Tier-2 structured compaction trigger (~82% of workingContextBudget). */
	readonly defaultCompactThreshold: number;
}

function makeModelContextSpec(
	model: string,
	contextLimit: number,
	workingContextBudget: number,
): ModelContextSpec {
	return {
		model,
		contextLimit,
		workingContextBudget,
		tier1MaskingThreshold: Math.floor(workingContextBudget * 0.65),
		defaultCompactThreshold: Math.floor(workingContextBudget * 0.82),
	};
}

export const MODEL_CONTEXT_REGISTRY: Record<string, ModelContextSpec> = {
	// --- 2026 1M+ Frontier & Fast Models (working ceiling 160k: below 256k/272k long-context cliffs & Context Rot) ---
	"deepseek/deepseek-v4.1-flash-1214": makeModelContextSpec("deepseek/deepseek-v4.1-flash-1214", 1_000_000, 160_000),
	"deepseek-ai/deepseek-v4.1-flash-1214": makeModelContextSpec("deepseek-ai/deepseek-v4.1-flash-1214", 1_000_000, 160_000),
	"deepseek-v4.1-flash": makeModelContextSpec("deepseek-v4.1-flash", 1_000_000, 160_000),
	"deepseek-v4-pro": makeModelContextSpec("deepseek-v4-pro", 1_000_000, 160_000),
	"deepseek-v4-flash": makeModelContextSpec("deepseek-v4-flash", 1_000_000, 160_000),
	"deepseek-v4": makeModelContextSpec("deepseek-v4", 1_000_000, 160_000),

	"gemini-4-argon": makeModelContextSpec("gemini-4-argon", 1_000_000, 160_000),
	"gemini-4-carbon": makeModelContextSpec("gemini-4-carbon", 1_000_000, 160_000),
	"gemini-4-neon": makeModelContextSpec("gemini-4-neon", 1_000_000, 160_000),
	"gemini-4-hydrogen": makeModelContextSpec("gemini-4-hydrogen", 1_000_000, 160_000),
	"gemini-4": makeModelContextSpec("gemini-4", 1_000_000, 160_000),
	"gemini-3.8-flash": makeModelContextSpec("gemini-3.8-flash", 1_000_000, 160_000),
	"gemini-3.6-pro": makeModelContextSpec("gemini-3.6-pro", 1_000_000, 160_000),
	"gemini-3.6-flash": makeModelContextSpec("gemini-3.6-flash", 1_000_000, 160_000),
	"gemini-3.5-flash": makeModelContextSpec("gemini-3.5-flash", 1_000_000, 160_000),
	"gemini-2.5-pro": makeModelContextSpec("gemini-2.5-pro", 1_000_000, 160_000),
	"gemini-2.5-flash": makeModelContextSpec("gemini-2.5-flash", 1_000_000, 160_000),

	"claude-5.6-opus": makeModelContextSpec("claude-5.6-opus", 1_000_000, 160_000),
	"claude-5.6-sonnet": makeModelContextSpec("claude-5.6-sonnet", 1_000_000, 160_000),
	// Haiku 5.5 has a 100k long-context pricing step -> keep working ceiling safely under 100k
	"claude-5.5-haiku": makeModelContextSpec("claude-5.5-haiku", 1_000_000, 96_000),
	"claude-5": makeModelContextSpec("claude-5", 1_000_000, 160_000),

	"gpt-6-mini": makeModelContextSpec("gpt-6-mini", 1_000_000, 160_000),
	"gpt-6": makeModelContextSpec("gpt-6", 1_000_000, 160_000),
	"gpt-5": makeModelContextSpec("gpt-5", 1_000_000, 160_000),

	"qwen4-max": makeModelContextSpec("qwen4-max", 1_000_000, 160_000),
	"qwen4": makeModelContextSpec("qwen4", 1_000_000, 160_000),
	"qwen-4": makeModelContextSpec("qwen-4", 1_000_000, 160_000),
	"qwen/qwen3.8-27b": makeModelContextSpec("qwen/qwen3.8-27b", 1_000_000, 160_000),
	"qwen3.8-27b": makeModelContextSpec("qwen3.8-27b", 1_000_000, 160_000),
	"qwen3.8-flash": makeModelContextSpec("qwen3.8-flash", 1_000_000, 160_000),
	"qwen3.8": makeModelContextSpec("qwen3.8", 1_000_000, 160_000),
	"qwen3.7-plus": makeModelContextSpec("qwen3.7-plus", 1_000_000, 160_000),
	"qwen3.7": makeModelContextSpec("qwen3.7", 1_000_000, 160_000),
	"zai-org/glm-5.3": makeModelContextSpec("zai-org/glm-5.3", 1_000_000, 160_000),
	"glm-5.3": makeModelContextSpec("glm-5.3", 1_000_000, 160_000),
	"minimaxai/minimax-m3.1-flash": makeModelContextSpec("minimaxai/minimax-m3.1-flash", 1_000_000, 160_000),
	"minimax-m3.1-flash": makeModelContextSpec("minimax-m3.1-flash", 1_000_000, 160_000),

	// --- 200k Models ---
	"claude-3-5-sonnet": makeModelContextSpec("claude-3-5-sonnet", 200_000, 140_000),
	"claude-3.5-sonnet": makeModelContextSpec("claude-3.5-sonnet", 200_000, 140_000),
	"claude-3-7-sonnet": makeModelContextSpec("claude-3-7-sonnet", 200_000, 140_000),
	"claude-3.7-sonnet": makeModelContextSpec("claude-3.7-sonnet", 200_000, 140_000),
	"claude-4": makeModelContextSpec("claude-4", 200_000, 140_000),

	// --- 128k Models ---
	"deepseek-v3": makeModelContextSpec("deepseek-v3", 128_000, 96_000),
	"deepseek-chat": makeModelContextSpec("deepseek-chat", 128_000, 96_000),
	"deepseek-reasoner": makeModelContextSpec("deepseek-reasoner", 128_000, 96_000),
	"deepseek-r1": makeModelContextSpec("deepseek-r1", 128_000, 96_000),
	"gigachat-2": makeModelContextSpec("gigachat-2", 128_000, 96_000),
	"gigachat-pro": makeModelContextSpec("gigachat-pro", 128_000, 96_000),
	gigachat: makeModelContextSpec("gigachat", 128_000, 96_000),
	"gpt-4o-mini": makeModelContextSpec("gpt-4o-mini", 128_000, 96_000),
	"gpt-4o": makeModelContextSpec("gpt-4o", 128_000, 96_000),

	// --- 32k RF & Local Ollama Models ---
	"yandexgpt-5": makeModelContextSpec("yandexgpt-5", 32_000, 24_000),
	yandexgpt: makeModelContextSpec("yandexgpt", 32_000, 24_000),
	ollama: makeModelContextSpec("ollama", 32_000, 24_000),
	local_ollama: makeModelContextSpec("local_ollama", 32_000, 24_000),
	llama3: makeModelContextSpec("llama3", 32_000, 24_000),
	"qwen2.5": makeModelContextSpec("qwen2.5", 32_000, 24_000),
	mistral: makeModelContextSpec("mistral", 32_000, 24_000),

	default: makeModelContextSpec("default", 64_000, 48_000),
};

export const DEFAULT_MODEL_CONTEXT_SPEC: ModelContextSpec = makeModelContextSpec(
	"default",
	64_000,
	48_000,
);

const SORTED_MODEL_REGISTRY_KEYS: readonly string[] = Object.keys(MODEL_CONTEXT_REGISTRY)
	.filter((key) => key !== "default")
	.sort((a, b) => b.length - a.length);

/**
 * Resolves context limit, economic working budget, and compaction thresholds
 * for a given model identifier using exact match first, then longest-prefix/needle match.
 */
export function getModelContextSpec(modelName?: string): ModelContextSpec {
	if (!modelName) {
		return DEFAULT_MODEL_CONTEXT_SPEC;
	}
	const normalized = modelName.trim().toLowerCase();
	if (!normalized) {
		return DEFAULT_MODEL_CONTEXT_SPEC;
	}
	const exact = MODEL_CONTEXT_REGISTRY[normalized];
	if (exact) {
		return exact;
	}
	for (const key of SORTED_MODEL_REGISTRY_KEYS) {
		if (normalized.includes(key)) {
			const matched = MODEL_CONTEXT_REGISTRY[key];
			if (matched) {
				return matched;
			}
		}
	}
	return DEFAULT_MODEL_CONTEXT_SPEC;
}

export interface EffectiveContextBudget {
	readonly model: string;
	readonly modelContextLimit: number;
	readonly workingContextBudget: number;
	readonly toolsTokens: number;
	readonly outputReserveTokens: number;
	/** Effective prompt token threshold (messages + tools + outputReserve) for Tier-1 observation masking (65%). */
	readonly tier1ThresholdTokens: number;
	/** Effective prompt token threshold (messages + tools + outputReserve) for Tier-2 structured compaction (<= 82%). */
	readonly tier2ThresholdTokens: number;
	/** Max message history tokens available before Tier-2 compaction triggers (tier2ThresholdTokens - tools - outputReserve). */
	readonly tier2HistoryTokenLimit: number;
	/** Target budget for Tier-3 reactive overflow recovery (45% of workingContextBudget). */
	readonly emergencyTargetTokens: number;
}

/**
 * Resolves the effective working context budget and compaction thresholds,
 * accounting for model context limits, user-provided `contextLimitTokens` (never 100%!),
 * frozen tool definitions overhead (`toolsTokens`), and output reserve (`outputReserveTokens`).
 */
export function resolveEffectiveContextBudget(options?: {
	readonly model?: string | undefined;
	readonly contextLimitTokens?: number | undefined;
	readonly compactThresholdTokens?: number | undefined;
	readonly toolsTokens?: number | undefined;
	readonly outputReserveTokens?: number | undefined;
}): EffectiveContextBudget {
	const spec = getModelContextSpec(options?.model);
	const rawLimitOverride =
		typeof options?.contextLimitTokens === "number" &&
		Number.isFinite(options.contextLimitTokens) &&
		options.contextLimitTokens > 0
			? Math.trunc(options.contextLimitTokens)
			: undefined;

	const workingContextBudget =
		rawLimitOverride !== undefined
			? Math.max(1_024, Math.min(rawLimitOverride, spec.contextLimit))
			: spec.workingContextBudget;

	const toolsTokens = Math.max(0, Math.trunc(options?.toolsTokens ?? 0));
	const outputReserveTokens =
		options?.outputReserveTokens !== undefined && Number.isFinite(options.outputReserveTokens)
			? Math.max(0, Math.trunc(options.outputReserveTokens))
			: Math.min(8_192, Math.floor(workingContextBudget * 0.12));

	const tier1ThresholdTokens = Math.floor(workingContextBudget * 0.65);
	const defaultTier2 = Math.floor(workingContextBudget * 0.82);

	const rawExplicitThreshold =
		typeof options?.compactThresholdTokens === "number" &&
		Number.isFinite(options.compactThresholdTokens) &&
		options.compactThresholdTokens > 0
			? Math.trunc(options.compactThresholdTokens)
			: undefined;

	// Explicit threshold can only tighten compaction (never push it to 100% of working budget)
	const tier2ThresholdTokens =
		rawExplicitThreshold !== undefined
			? Math.min(rawExplicitThreshold, defaultTier2)
			: defaultTier2;

	const tier2HistoryTokenLimit = Math.max(
		256,
		tier2ThresholdTokens - toolsTokens - outputReserveTokens,
	);
	const emergencyTargetTokens = Math.max(512, Math.floor(workingContextBudget * 0.45));

	return {
		model: spec.model,
		modelContextLimit: spec.contextLimit,
		workingContextBudget,
		toolsTokens,
		outputReserveTokens,
		tier1ThresholdTokens,
		tier2ThresholdTokens,
		tier2HistoryTokenLimit,
		emergencyTargetTokens,
	};
}

/**
 * Computes normalized context fill percentage (0..100) relative to the economic working budget.
 */
export function computeContextFillPct(
	effectivePromptTokens: number,
	workingContextBudget: number,
): number {
	if (!Number.isFinite(workingContextBudget) || workingContextBudget <= 0) {
		return 0;
	}
	const rawPct = Math.round((Math.max(0, effectivePromptTokens) / workingContextBudget) * 100);
	return Math.min(100, Math.max(0, rawPct));
}

/**
 * Estimates token count of a text string using byte-pair / alphabet heuristics:
 * - Cyrillic characters (Russian / Ukrainian): ~2.4 characters per token (approx 0.42 tokens/char)
 * - Latin / ASCII digits / common symbols: ~4 characters per token (approx 0.25 tokens/char)
 * - Whitespace sequences & newlines: accounted with minimal token boundaries
 * - Other Unicode (CJK, emojis): ~1-1.5 tokens per char
 */
export function estimateTextTokens(text: string | null | undefined): number {
	if (!text) {
		return 0;
	}
	const str = String(text);
	if (str.length === 0) {
		return 0;
	}

	let cyrillicCount = 0;
	let latinAndDigitsCount = 0;
	let whitespaceCount = 0;
	let otherUnicodeCount = 0;
	let punctuationCount = 0;

	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);

		// Cyrillic range: U+0400 to U+04FF (and Extended U+0500 to U+052F)
		if ((code >= 0x0400 && code <= 0x04ff) || (code >= 0x0500 && code <= 0x052f)) {
			cyrillicCount++;
		}
		// ASCII Latin: a-z, A-Z, 0-9
		else if (
			(code >= 0x41 && code <= 0x5a) ||
			(code >= 0x61 && code <= 0x7a) ||
			(code >= 0x30 && code <= 0x39)
		) {
			latinAndDigitsCount++;
		}
		// Whitespace: space, tab, newline
		else if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
			whitespaceCount++;
		}
		// Common punctuation & symbols in ASCII
		else if (code >= 0x21 && code <= 0x2f || (code >= 0x3a && code <= 0x40) || (code >= 0x5b && code <= 0x60) || (code >= 0x7b && code <= 0x7e)) {
			punctuationCount++;
		}
		// Other Unicode (emojis, CJK, special symbols)
		else {
			otherUnicodeCount++;
		}
	}

	// Token approximations:
	// - Russian Cyrillic: ~2.4 chars per token -> 0.417 tokens / char
	// - Latin & digits: ~4.0 chars per token -> 0.25 tokens / char
	// - Whitespace: words separated by space, average 1 token per 3 spaces/newlines
	// - Punctuation: ~0.5 tokens per char
	// - Other Unicode: ~1.2 tokens per char
	const cyrillicTokens = cyrillicCount * 0.42;
	const latinTokens = latinAndDigitsCount * 0.25;
	const whitespaceTokens = whitespaceCount * 0.33;
	const punctuationTokens = punctuationCount * 0.5;
	const otherTokens = otherUnicodeCount * 1.2;

	const rawTotal = cyrillicTokens + latinTokens + whitespaceTokens + punctuationTokens + otherTokens;
	return Math.max(1, Math.ceil(rawTotal));
}

/**
 * Estimates tokens for an individual tool call object:
 * - Function name
 * - Arguments (JSON string or object)
 * - OpenAI protocol envelope overhead (~12 tokens)
 */
export function estimateToolCallTokens(toolCall: unknown): number {
	if (!isPlainRecord(toolCall)) {
		return 0;
	}

	const directName = typeof toolCall.name === "string" ? toolCall.name : "";
	const fnRecord = isPlainRecord(toolCall.function) ? toolCall.function : null;
	const fnName = fnRecord && typeof fnRecord.name === "string" ? fnRecord.name : "";
	const funcName = fnName || directName;
	const rawArgs =
		fnRecord && fnRecord.arguments !== undefined
			? fnRecord.arguments
			: toolCall.arguments;
	const argsStr = typeof rawArgs === "string" ? rawArgs : rawArgs ? JSON.stringify(rawArgs) : "";

	// Envelope overhead (id, type: 'function', wrapper tags) ~ 12 tokens
	const envelopeTokens = 12;
	const nameTokens = estimateTextTokens(funcName);
	const argsTokens = estimateTextTokens(argsStr);

	return envelopeTokens + nameTokens + argsTokens;
}

export interface ChatMessageLike {
	role?: string;
	content?: string | null;
	reasoning_content?: string | null;
	tool_call_id?: string;
	tool_calls?: unknown[];
	name?: string;
}

/**
 * Estimates tokens for a single chat message (role, content, CoT, tool calls, tool responses).
 */
export function estimateMessageTokens(message: ChatMessageLike): number {
	if (!message || typeof message !== "object") {
		return 0;
	}

	// Standard ChatML / OpenAI message envelope: <|im_start|>role\n...<|im_end|>\n = 4 tokens
	let tokens = 4;

	if (message.name) {
		tokens += estimateTextTokens(message.name);
	}

	if (message.content) {
		tokens += estimateTextTokens(message.content);
	}

	if (message.reasoning_content) {
		tokens += estimateTextTokens(message.reasoning_content);
	}

	if (message.tool_call_id) {
		tokens += 2 + estimateTextTokens(message.tool_call_id);
	}

	if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
		for (const tc of message.tool_calls) {
			tokens += estimateToolCallTokens(tc);
		}
	}

	return tokens;
}

/**
 * Estimates total conversation tokens across an array of messages and an optional system prompt.
 */
export function estimateConversationTokens(
	messages: ChatMessageLike[],
	systemPrompt?: string | null,
): number {
	let total = 3; // Priming tokens for assistant generation turn (<|im_start|>assistant\n)

	if (systemPrompt && (!messages[0] || messages[0].role !== "system")) {
		total += estimateMessageTokens({ role: "system", content: systemPrompt });
	}

	for (const msg of messages) {
		total += estimateMessageTokens(msg);
	}

	return total;
}

export interface ProviderUsageMetadata {
	prompt_tokens: number;
	completion_tokens: number;
	total_tokens: number;
	prompt_tokens_details?: {
		cached_tokens?: number;
	};
	completion_tokens_details?: {
		reasoning_tokens?: number;
	};
}

export interface TokenUsageReport {
	estimatedPromptTokens: number;
	actualPromptTokens?: number | undefined;
	completionTokens?: number | undefined;
	totalTokens: number;
	cachedTokens?: number | undefined;
	reasoningTokens?: number | undefined;
	calibrationRatio?: number | undefined; // actual / estimated
}

/**
 * Creates a calibrated token usage report combining heuristic estimation and provider metadata.
 */
export function buildTokenUsageReport(
	messages: ChatMessageLike[],
	providerUsage?: ProviderUsageMetadata | null,
	systemPrompt?: string | null,
): TokenUsageReport {
	const estimatedPrompt = estimateConversationTokens(messages, systemPrompt);

	if (!providerUsage) {
		return {
			estimatedPromptTokens: estimatedPrompt,
			totalTokens: estimatedPrompt,
		};
	}

	const actualPrompt = providerUsage.prompt_tokens;
	const completion = providerUsage.completion_tokens;
	const total = providerUsage.total_tokens || actualPrompt + completion;
	const calibrationRatio =
		estimatedPrompt > 0 ? Number((actualPrompt / estimatedPrompt).toFixed(2)) : 1.0;

	return {
		estimatedPromptTokens: estimatedPrompt,
		actualPromptTokens: actualPrompt,
		completionTokens: completion,
		totalTokens: total,
		cachedTokens: providerUsage.prompt_tokens_details?.cached_tokens,
		reasoningTokens: providerUsage.completion_tokens_details?.reasoning_tokens,
		calibrationRatio,
	};
}export const estimateTokenCount = estimateTextTokens;
export const calculateTokenUsageReport = buildTokenUsageReport;
