/**
 * AgentRouter (DeepSeek) Resilient Industrial Network Client (Facade)
 *
 * Decomposed into modular architecture under apps/api/src/ai/router/ per Mandate 8b:
 * - routerTypes.ts: Type contracts, constants, and custom error types
 * - keyPoolManager.ts: Multi-key round-robin rotation, cooldown & model budget tracker
 * - modelAdapters.ts: Request payload formatter and tool call argument parser
 * - streamParser.ts: Server-Sent Events (SSE) stream reader & tool-call accumulator
 * - agentRouterCore.ts: Core high-availability AgentRouter client implementation
 */

export {
	DEFAULT_AGENTROUTER_BASE_URL,
	/** @deprecated Seed-only snapshot; prefer resolveDefaultGeminiModel(getActiveModelManifestV2()). */
	DEFAULT_AGENTROUTER_MODEL,
	DEFAULT_AGENTROUTER_KEYS,
	DEFAULT_GEMINI_BASE_URL,
	/** @deprecated Seed-only snapshot; prefer resolveDefaultGeminiModel(getActiveModelManifestV2()). */
	DEFAULT_GEMINI_MODEL,
	/** @deprecated Seed-only snapshot; prefer getActiveSupportedGeminiModels() / isGeminiModel(). */
	SUPPORTED_GEMINI_MODELS,
	type SupportedGeminiModel,
	type GeminiHealthCheckResult,
	DEFAULT_TIMEOUT_MS,
	DEFAULT_CHAIRSIDE_TIMEOUT_MS,
	MIN_REASONING_MAX_TOKENS,
	AGENTROUTER_DEFAULT_MAX_TOKENS,
	GROQ_QWEN_MAX_OUTPUT_TOKENS,
	GROQ_QWEN_MAX_INPUT_TOKENS,
	GROQ_GPT_OSS_TPM_CAP,
	GROQ_GPT_OSS_MIN_HEADROOM,
	GEMMA4_TPM_CAP,
	GEMMA4_MAX_INPUT_TOKENS,
	GEMMA4_MIN_HEADROOM,
	DEFAULT_CLINICAL_TEMPERATURE,
	RATE_LIMIT_COOLDOWN_MS,
	SERVER_ERROR_COOLDOWN_MS,
	AUTH_ERROR_COOLDOWN_MS,
	MODEL_OVERLOAD_COOLDOWN_MS,
	type AgentRouterRole,
	type AgentRouterToolCallFunction,
	type AgentRouterToolCall,
	type AgentRouterChatMessage,
	type AgentRouterToolDefinition,
	type AgentRouterToolChoice,
	type AgentRouterChatParams,
	type AgentRouterChoice,
	type AgentRouterUsage,
	type AgentRouterChatResponse,
	type AgentRouterToolCallDelta,
	type AgentRouterStreamCallbacks,
	type AgentRouterClientConfig,
	type KeyHealthInfo,
	type ModelHealthInfo,
	type PreFlightSkipCode,
	AgentRouterModelOverloadedError,
	AgentRouterProviderBudgetExhaustedError,
	AgentRouterAllKeysExhaustedError,
	AgentRouterPreFlightSkipError,
} from "./router/routerTypes.js";

export {
	maskApiKey,
	maskKeysInText,
	parseApiKeys,
	parseAllConfiguredApiKeys,
	parseRetryAfterMs,
	isBudgetOrQuotaExceeded403,
	isProviderBudgetExhaustedError,
	sanitizeProviderBudgetMessage,
	resolveProviderBudgetKey,
	type ParsedRetryAfter,
	type KeyFailureOptions,
	KeyPoolManager,
} from "./router/keyPoolManager.js";

export {
	safeParseToolArguments,
	buildChatPayload,
	resolveProviderUserAgent,
	AGENTROUTER_USER_AGENT,
	DEFAULT_DENTE_USER_AGENT,
	isGemmaModel,
	isGeminiThinkingModel,
	isGeminiModel,
	getActiveSupportedGeminiModels,
	resolveDefaultGeminiModel,
	isGroqModel,
	isGroqEndpoint,
	isGroqGptOssModel,
	isGroqQwenModel,
	isAgentRouterEndpoint,
	isGeminiPenaltyNotEnabledError,
	stripPriorTurnReasoningContent,
	estimatePromptInputTokens,
	countImageAttachments,
	evaluatePreFlightProviderGuard,
	type PreFlightProviderGuardResult,
	isModularModel,
	isCloptimaModel,
	DEFAULT_MODULAR_BASE_URL,
	DEFAULT_CLOPTIMA_BASE_URL,
	DEFAULT_DL_NEW_BASE_URL,
	getGeminiBaseUrl,
	getModularBaseUrl,
	getCloptimaBaseUrl,
	getDlNewBaseUrl,
	getGeminiApiKeyCandidates,
	getGroqApiKeyCandidates,
	getModularApiKeyCandidates,
	getCloptimaApiKeyCandidates,
	getDlNewApiKeyCandidates,
	validateGeminiApiKeyLive,
	validateSsrfSafeAiBaseUrl,
	validateUniversalApiKeyLive,
	resolveRequestEndpoint,
	resolveEffectiveKeys,
} from "./router/modelAdapters.js";

export {
	GoogleDecisionsClient,
	googleDecisionsClient,
	triageClinicalPromptWithDecisions,
	parseFiniteUnitScore,
	truncateDecisionInputText,
	DEFAULT_DECISION_MODELS,
	getActiveDecisionModels,
	DEFAULT_GOOGLE_DECISIONS_ENDPOINT,
	DECISION_MAX_INPUT_CHARS,
	DECISION_MAX_TIMEOUT_MS,
	isDecisionsPreGateEnabled,
	DECISIONS_COMPLEXITY_UPGRADE_THRESHOLD,
	DECISIONS_PROMPT_INJECTION_THRESHOLD,
	CLINICAL_PRE_TRIAGE_QUESTIONS,
	type GoogleDecisionQuestion,
	type GoogleDecisionQuestionsMap,
	type NormalizedDecisionAnswer,
	type GoogleDecisionResultMode,
	type GoogleDecisionResponse,
	type GoogleDecisionCallOptions,
	type GoogleDecisionsClientConfig,
	type ClinicalPreTriageResult,
} from "./router/googleDecisionsClient.js";

export {
	evaluateTurnDecisionsPreGateAndDomains,
	suggestCrmDomainsWithDecisions,
	triageIncomingLeadWithDecisions,
	verifyToolMutationMatchesIntentWithDecisions,
	isSanityCheckCandidateTool,
	containsPotentialPiiForMemory,
	evaluateMemoryWorthSavingWithDecisions,
	evaluateAndPersistPostTurnMemory,
	schedulePostTurnMemoryEvaluation,
	shutdownPostTurnMemoryEvaluations,
	getInFlightPostTurnMemoryCount,
	MAX_IN_FLIGHT_POST_TURN_MEMORY,
	computeScoreMaxRawValue,
	normalizeOrdinalDecisionScore,
	LEAD_TRIAGE_CATEGORIES,
	LEAD_URGENCY_CRITERIA,
	LEAD_URGENCY_MAX_RAW_SCORE,
	DOMAIN_SUGGESTION_MIN_CONFIDENCE,
	DOMAIN_SUGGESTION_MAX_COUNT,
	TURN_DECISIONS_DEFAULT_TIMEOUT_MS,
	MUTATION_INTENT_MISMATCH_THRESHOLD,
	MUTATION_INTENT_MISMATCH_KINDS,
	LEAD_PROMPT_INJECTION_THRESHOLD,
	MEMORY_WORTH_SAVING_THRESHOLD,
	MEMORY_CANDIDATE_CATEGORIES,
	type LeadTriageCategory,
	type MutationIntentMismatchKind,
	type MemoryCandidateCategory,
	type SuggestCrmDomainsOptions,
	type SuggestCrmDomainsResult,
	type TurnDecisionsMergedOptions,
	type TurnDecisionsMergedResult,
	type VerifyToolMutationIntentInput,
	type VerifyToolMutationIntentOptions,
	type VerifyToolMutationIntentResult,
	type TriageIncomingLeadOptions,
	type IncomingLeadTriageResult,
	type EvaluateMemoryWorthSavingInput,
	type EvaluateMemoryWorthSavingOptions,
	type MemoryWorthSavingResult,
	type PersistPostTurnMemoryParams,
	type PersistPostTurnMemoryOutcome,
} from "./router/decisionsWorkflows.js";

export {
	readSseStream,
} from "./router/streamParser.js";

export {
	AgentRouterClient,
	computePromptCacheHitPct,
	DL_NEW_PROMPT_CACHE_HIT_TARGET_PCT,
	DL_NEW_PROMPT_CACHE_MIN_TOKENS_WARN,
} from "./router/agentRouterCore.js";

import {
	AgentRouterClient,
} from "./router/agentRouterCore.js";
import type {
	AgentRouterChatParams,
	AgentRouterChatResponse,
	AgentRouterStreamCallbacks,
} from "./router/routerTypes.js";

/**
 * Global singleton instance with environment configuration
 */
export const agentRouterClient = new AgentRouterClient();

/**
 * Functional facade for standard non-streaming completions
 */
export async function createChatCompletion(
	params: AgentRouterChatParams,
): Promise<AgentRouterChatResponse> {
	return agentRouterClient.createChatCompletion(params);
}

/**
 * Functional facade for streaming completions
 */
export async function createStreamingChatCompletion(
	params: AgentRouterChatParams,
	callbacks: AgentRouterStreamCallbacks = {},
): Promise<AgentRouterChatResponse> {
	return agentRouterClient.createStreamingChatCompletion(params, callbacks);
}
