/**
 * agentRouterCore.ts — Core High-Availability AgentRouter Client Implementation
 */

import {
	DEFAULT_AGENTROUTER_BASE_URL,
	DEFAULT_TIMEOUT_MS,
	DEFAULT_CHAIRSIDE_TIMEOUT_MS,
	RATE_LIMIT_COOLDOWN_MS,
	SERVER_ERROR_COOLDOWN_MS,
	AUTH_ERROR_COOLDOWN_MS,
	MODEL_OVERLOAD_COOLDOWN_MS,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
	type AgentRouterClientConfig,
	type AgentRouterStreamCallbacks,
	type AgentRouterUsage,
	type KeyHealthInfo,
	type ModelHealthInfo,
	type RouterRecordUsageInput,
	AgentRouterAllKeysExhaustedError,
	AgentRouterModelOverloadedError,
	AgentRouterProviderBudgetExhaustedError,
	AgentRouterPreFlightSkipError,
} from "./routerTypes.js";
import {
	isBudgetOrQuotaExceeded403,
	KeyPoolManager,
	maskApiKey,
	maskKeysInText,
	parseApiKeys,
	parseAllConfiguredApiKeys,
	parseRetryAfterMs,
	resolveProviderBudgetKey,
	sanitizeProviderBudgetMessage,
} from "./keyPoolManager.js";
import { isAbortError as isSharedAbortError } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	isPlainRecord,
	parseResponseJsonSafe,
	readResponseTextSafe,
} from "../../lib/safeHttpJson.js";
import { recordModelCallOutcome, getActiveModelManifestV2 } from "../modelManifestV2.js";
import { getSharedKeepAliveFetch } from "../network/proxyDispatcher.js";
import {
	executeSealedGatewayRequest,
	isDirectProviderFallbackAllowed,
	isLocalOnlyTarget,
	isSealedGatewayUrl,
	resolveSealedGatewayBaseUrl,
	splitGatewayUrlAndPath,
} from "../sealedGatewayTransport.js";
import {
	isCircuitBreakerOpenError,
	outboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	type AiPrivacySession,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
	prepareAiOutboundGuard,
	recordAiUsage,
	releaseAiQuotaReservation,
} from "../privacy/index.js";

const logger = createApiLogger("aiAgentRouterCore");
import {
	buildChatPayload,
	DEFAULT_ANTHROPIC_BASE_URL,
	evaluatePreFlightProviderGuard,
	getCloptimaBaseUrl,
	getDlNewBaseUrl,
	getGeminiBaseUrl,
	getModularBaseUrl,
	isCloptimaModel,
	isGeminiModel,
	isGeminiPenaltyNotEnabledError,
	isModularModel,
	normalizeAnthropicBaseUrl,
	normalizeCloptimaModelName,
	resolveDefaultGeminiModel,
	resolveEffectiveKeys,
	resolveRequestEndpoint,
} from "./modelAdapters.js";
import {
	executeRfOrLocalChatCompletion,
	executeRfOrLocalStreamingChatCompletion,
	normalizeRfOrLocalChatProvider,
} from "./rfProviderAdapters.js";
import { readSseStream } from "./streamParser.js";

function sanitizeMessagesWithPrivacy(
	messages: AgentRouterChatParams["messages"],
	session: AiPrivacySession,
): AgentRouterChatParams["messages"] {
	if (!session.enabled) return messages;
	// F27 scope note: multimodal (array-content) PHI masking is a SEPARATE package —
	// deliberately NOT duplicated here. String-content sanitization unchanged.
	return messages.map((msg) => ({
		...msg,
		...(typeof msg.content === "string"
			? { content: session.sanitizeText(msg.content) }
			: {}),
		...(typeof msg.reasoning_content === "string"
			? { reasoning_content: session.sanitizeText(msg.reasoning_content) }
			: {}),
		...(Array.isArray(msg.tool_calls)
			? {
					tool_calls: msg.tool_calls.map((tc) => ({
						...tc,
						function: {
							...tc.function,
							arguments: session.sanitizeText(tc.function.arguments),
						},
					})),
				}
			: {}),
	}));
}

function restoreResponseWithPrivacy(
	response: AgentRouterChatResponse,
	session: AiPrivacySession,
): AgentRouterChatResponse {
	if (!session.enabled || session.replacementCount === 0) return response;
	return {
		...response,
		choices: response.choices.map((choice) => ({
			...choice,
			message: {
				...choice.message,
				content:
					typeof choice.message.content === "string"
						? session.restoreText(choice.message.content)
						: choice.message.content,
				...(typeof choice.message.reasoning_content === "string"
					? {
							reasoning_content: session.restoreText(
								choice.message.reasoning_content,
							),
						}
					: {}),
				...(choice.message.tool_calls
					? {
							tool_calls: choice.message.tool_calls.map((tc) => ({
								...tc,
								function: {
									...tc.function,
									arguments: session.restoreText(tc.function.arguments),
								},
							})),
						}
					: {}),
			},
		})),
	};
}

function resolveLlmCircuitKey(endpointUrl: string): string {
	try {
		return `llm:${new URL(endpointUrl).hostname}`;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), endpointUrl }, "[aiAgentRouterCore] Invalid LLM endpoint URL, falling back to default circuit key");
		return "llm:agentrouter";
	}
}

function isAgentRouterChatResponse(
	value: unknown,
): value is AgentRouterChatResponse {
	return isPlainRecord(value) && Array.isArray(value.choices);
}

function toSafeTokenInt(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
	return Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(value));
}

function extractRouterUsageMetrics(
	usage: AgentRouterUsage | undefined,
	fallbackPromptTokens: number,
	fallbackCompletionTokens: number,
): {
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly cachedPromptTokens: number;
	readonly hasCacheTelemetry: boolean;
	readonly reasoningTokens: number;
} {
	const promptTokens =
		usage && typeof usage.prompt_tokens === "number" && Number.isFinite(usage.prompt_tokens)
			? toSafeTokenInt(usage.prompt_tokens)
			: toSafeTokenInt(fallbackPromptTokens);
	const completionTokens =
		usage && typeof usage.completion_tokens === "number" && Number.isFinite(usage.completion_tokens)
			? toSafeTokenInt(usage.completion_tokens)
			: toSafeTokenInt(fallbackCompletionTokens);
	const hasHitField =
		usage !== undefined &&
		typeof usage.prompt_cache_hit_tokens === "number" &&
		Number.isFinite(usage.prompt_cache_hit_tokens);
	const hasDetailsCachedField =
		usage !== undefined &&
		typeof usage.prompt_tokens_details?.cached_tokens === "number" &&
		Number.isFinite(usage.prompt_tokens_details.cached_tokens);
	const hasCacheTelemetry = hasHitField || hasDetailsCachedField;
	const rawCached = hasHitField
		? toSafeTokenInt(usage.prompt_cache_hit_tokens)
		: hasDetailsCachedField
			? toSafeTokenInt(usage.prompt_tokens_details?.cached_tokens)
			: 0;
	const cachedPromptTokens = Math.min(promptTokens, rawCached);
	const reasoningTokens =
		usage?.completion_tokens_details?.reasoning_tokens !== undefined
			? toSafeTokenInt(usage.completion_tokens_details.reasoning_tokens)
			: toSafeTokenInt(usage?.reasoning_tokens);
	return {
		promptTokens,
		completionTokens,
		cachedPromptTokens,
		hasCacheTelemetry,
		reasoningTokens,
	};
}

export const DL_NEW_PROMPT_CACHE_HIT_TARGET_PCT = 95.5;
export const DL_NEW_PROMPT_CACHE_MIN_TOKENS_WARN = 2_048;

export function computePromptCacheHitPct(
	promptTokens: number,
	cachedPromptTokens: number,
): number | null {
	if (!Number.isFinite(promptTokens) || promptTokens <= 0) {
		return null;
	}
	const safePrompt = Math.trunc(promptTokens);
	if (safePrompt <= 0) {
		return null;
	}
	const safeCached = Number.isFinite(cachedPromptTokens)
		? Math.min(safePrompt, Math.max(0, Math.trunc(cachedPromptTokens)))
		: 0;
	return Math.round((safeCached / safePrompt) * 1000) / 10;
}

function logPromptCacheTelemetry(
	provider: string,
	model: string,
	metrics: ReturnType<typeof extractRouterUsageMetrics>,
	endpointUrl: string,
): void {
	const cacheHitPct = metrics.hasCacheTelemetry
		? computePromptCacheHitPct(metrics.promptTokens, metrics.cachedPromptTokens)
		: null;
	const normProvider = provider.toLowerCase().trim();
	const isDlNewTarget =
		normProvider === "dl_new" ||
		normProvider === "dl.new" ||
		endpointUrl.toLowerCase().includes("api.dl.new");
	const payload = {
		provider: normProvider,
		model,
		promptTokens: metrics.promptTokens,
		cachedPromptTokens: metrics.hasCacheTelemetry ? metrics.cachedPromptTokens : undefined,
		cacheHitPct,
	};
	if (
		isDlNewTarget &&
		metrics.hasCacheTelemetry &&
		metrics.promptTokens >= DL_NEW_PROMPT_CACHE_MIN_TOKENS_WARN &&
		cacheHitPct !== null &&
		cacheHitPct < DL_NEW_PROMPT_CACHE_HIT_TARGET_PCT
	) {
		logger.warn(
			{ ...payload, targetPct: DL_NEW_PROMPT_CACHE_HIT_TARGET_PCT },
			"[aiAgentRouterCore] dl.new prompt cache hit rate below 95.5% free-tier target",
		);
		return;
	}
	logger.debug(payload, "[aiAgentRouterCore] prompt cache telemetry");
}

function buildUsageRecord(
	guard: Awaited<ReturnType<NonNullable<AgentRouterClientConfig["prepareGuard"]>>>,
	model: string,
	params: AgentRouterChatParams,
	metrics: ReturnType<typeof extractRouterUsageMetrics>,
): RouterRecordUsageInput {
	return {
		organizationId: guard.organizationId,
		userId: guard.userId,
		provider: guard.provider,
		model,
		feature: guard.feature,
		privacyMode: guard.policy.privacyMode,
		isByok: guard.isByok,
		promptTokens: metrics.promptTokens,
		completionTokens: metrics.completionTokens,
		cachedPromptTokens: metrics.cachedPromptTokens,
		reasoningTokens: metrics.reasoningTokens,
		...(params.routingTier !== undefined ? { routingTier: params.routingTier } : {}),
		...(params.costBucket !== undefined ? { costBucket: params.costBucket } : {}),
		reservationId: guard.quota.reservationId,
	};
}

function estimatePromptTokensForQuota(
	messages: AgentRouterChatParams["messages"],
): number {
	let chars = 0;
	for (const msg of messages) {
		if (typeof msg.content === "string") chars += msg.content.length;
		if (typeof msg.reasoning_content === "string") chars += msg.reasoning_content.length;
	}
	return Math.max(1, Math.ceil(chars / 3));
}

function defaultAbortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	if (signal?.aborted) {
		const abortErr = new Error("The operation was aborted");
		abortErr.name = "AbortError";
		return Promise.reject(abortErr);
	}
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			const abortErr = new Error("The operation was aborted");
			abortErr.name = "AbortError";
			reject(abortErr);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		timer.unref?.();
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

const BYOK_DEFAULT_BASE_URL_ERROR =
	"Укажите адрес сервера (Base URL) для выбранного провайдера";

interface ResolvedChatBaseUrl {
	readonly effectiveBaseUrl: string;
	readonly honorExplicitBaseUrl: boolean;
}

function resolveEffectiveChatBaseUrl(params: {
	readonly normalizedProvider: string;
	readonly isDlNewProvider: boolean;
	readonly trimmedBaseUrl: string;
	readonly targetModel: string;
	readonly defaultBaseUrl: string;
	readonly hasByokKey: boolean;
	readonly rfProviderKind: ReturnType<typeof normalizeRfOrLocalChatProvider>;
}): ResolvedChatBaseUrl {
	const {
		normalizedProvider,
		isDlNewProvider,
		trimmedBaseUrl,
		targetModel,
		defaultBaseUrl,
		hasByokKey,
		rfProviderKind,
	} = params;

	if (trimmedBaseUrl) {
		const normalizedUrl =
			normalizedProvider === "openrouter" &&
			trimmedBaseUrl === "https://openrouter.ai"
				? "https://openrouter.ai/api/v1"
				: normalizedProvider === "anthropic" ||
					  trimmedBaseUrl.toLowerCase() === "https://api.anthropic.com"
					? normalizeAnthropicBaseUrl(trimmedBaseUrl)
					: trimmedBaseUrl;
		return { effectiveBaseUrl: normalizedUrl, honorExplicitBaseUrl: true };
	}

	if (isDlNewProvider) {
		return { effectiveBaseUrl: getDlNewBaseUrl(), honorExplicitBaseUrl: true };
	}
	if (normalizedProvider === "modular") {
		return { effectiveBaseUrl: getModularBaseUrl(), honorExplicitBaseUrl: true };
	}
	if (normalizedProvider === "cloptima") {
		return { effectiveBaseUrl: getCloptimaBaseUrl(), honorExplicitBaseUrl: true };
	}
	if (normalizedProvider === "openai") {
		return {
			effectiveBaseUrl: "https://api.openai.com/v1",
			honorExplicitBaseUrl: true,
		};
	}
	if (normalizedProvider === "openrouter") {
		return {
			effectiveBaseUrl: "https://openrouter.ai/api/v1",
			honorExplicitBaseUrl: true,
		};
	}
	if (normalizedProvider === "deepseek") {
		return {
			effectiveBaseUrl: "https://api.deepseek.com/v1",
			honorExplicitBaseUrl: true,
		};
	}
	if (normalizedProvider === "groq") {
		return {
			effectiveBaseUrl: "https://api.groq.com/openai/v1",
			honorExplicitBaseUrl: true,
		};
	}
	if (normalizedProvider === "anthropic") {
		// Official Anthropic OpenAI-SDK compatibility endpoint:
		// https://platform.claude.com/docs/en/api/openai-sdk (Authorization: Bearer, POST /v1/chat/completions)
		return {
			effectiveBaseUrl: DEFAULT_ANTHROPIC_BASE_URL,
			honorExplicitBaseUrl: true,
		};
	}
	if (normalizedProvider === "gemini" || normalizedProvider === "google") {
		return {
			effectiveBaseUrl: getGeminiBaseUrl(),
			// Keep false for native Gemini models so resolveRequestEndpoint attaches x-goog-api-key;
			// set true when model maps to Cloptima/Modular so a direct Google key is never hijacked.
			honorExplicitBaseUrl:
				isCloptimaModel(targetModel) || isModularModel(targetModel),
		};
	}
	if (normalizedProvider === "agentrouter") {
		return { effectiveBaseUrl: defaultBaseUrl, honorExplicitBaseUrl: false };
	}
	if (!normalizedProvider) {
		if (isModularModel(targetModel)) {
			return { effectiveBaseUrl: getModularBaseUrl(), honorExplicitBaseUrl: true };
		}
		if (isCloptimaModel(targetModel)) {
			return { effectiveBaseUrl: getCloptimaBaseUrl(), honorExplicitBaseUrl: true };
		}
		return { effectiveBaseUrl: defaultBaseUrl, honorExplicitBaseUrl: false };
	}
	if (rfProviderKind) {
		return { effectiveBaseUrl: defaultBaseUrl, honorExplicitBaseUrl: false };
	}
	if (hasByokKey) {
		return { effectiveBaseUrl: "", honorExplicitBaseUrl: true };
	}
	return { effectiveBaseUrl: defaultBaseUrl, honorExplicitBaseUrl: false };
}

export class AgentRouterClient {
	private readonly baseUrl: string;
	private readonly explicitDefaultModel: string | undefined;
	private readonly customFetchFn: typeof fetch | undefined;
	private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
	private readonly keyPool: KeyPoolManager;
	private readonly hasExplicitApiKeys: boolean;
	private readonly prepareGuardFn: NonNullable<AgentRouterClientConfig["prepareGuard"]>;
	private readonly recordUsageFn: NonNullable<AgentRouterClientConfig["recordUsage"]>;
	private readonly releaseReservationFn: NonNullable<AgentRouterClientConfig["releaseReservation"]>;

	constructor(config?: AgentRouterClientConfig) {
		this.baseUrl = (
			config?.baseUrl ||
			process.env.AGENTROUTER_BASE_URL ||
			DEFAULT_AGENTROUTER_BASE_URL
		).replace(/\/+$/, "");

		this.explicitDefaultModel =
			config?.defaultModel ||
			process.env.AGENTROUTER_MODEL ||
			undefined;

		const hasExplicit = Boolean(config?.apiKeys && config.apiKeys.length > 0);
		this.hasExplicitApiKeys = hasExplicit;
		const keys = hasExplicit && config?.apiKeys
			? [...config.apiKeys]
			: parseAllConfiguredApiKeys();

		this.keyPool = new KeyPoolManager(keys);
		this.customFetchFn = config?.fetchFn;
		this.sleepFn = config?.sleepFn ?? defaultAbortableSleep;
		this.prepareGuardFn = config?.prepareGuard ?? prepareAiOutboundGuard;
		this.recordUsageFn = config?.recordUsage ?? recordAiUsage;
		this.releaseReservationFn = config?.releaseReservation ?? releaseAiQuotaReservation;
	}

	private resolveDefaultModel(): string {
		return (
			this.explicitDefaultModel ||
			resolveDefaultGeminiModel(getActiveModelManifestV2())
		);
	}

	private get fetchFn(): typeof fetch {
		return this.customFetchFn ?? getSharedKeepAliveFetch();
	}

	/**
	 * F27/MP-1: enforced Sealed Relay endpoint resolution for server-managed traffic.
	 * Verifies the target model is present in the active ModelManifestV2 (manifest check)
	 * and returns the manifest/env-configured Sealed Relay base URL. Throws (fail-closed)
	 * on direct-model bypass attempts or missing relay configuration.
	 */
	private resolveEnforcedSealedRelayBaseUrl(
		targetModel: string,
		privacyMode?: AgentRouterChatParams["privacyMode"],
		requireManifestModel = true,
	): string {
		const manifest = getActiveModelManifestV2();
		if (requireManifestModel) {
			const manifestModels = new Set(
				Object.values(manifest.slots).flatMap((slot) => slot?.models ?? []),
			);
			if (!manifestModels.has(targetModel)) {
				throw new Error(
					`AI_RELAY_ENFORCED: model '${targetModel}' is not present in the active ModelManifestV2; direct model calls bypassing the Sealed Relay are refused.`,
				);
			}
		}
		const relayBaseUrl = resolveSealedGatewayBaseUrl({ privacyMode });
		logger.debug(
			{ targetModel, relayBaseUrl },
			"[aiAgentRouterCore] Sealed Relay enforced for server-managed chat call",
		);
		return relayBaseUrl;
	}

	private shouldUseSealedRelay(
		params: AgentRouterChatParams,
		isAuthOptionalLocal: boolean,
		rfProviderKind: ReturnType<typeof normalizeRfOrLocalChatProvider>,
	): boolean {
		const hasExplicitByokKey = Boolean(params.apiKey && params.apiKey.trim().length > 0);
		if (params.isByok || hasExplicitByokKey || isAuthOptionalLocal) {
			return false;
		}
		if (params.enforceSealedRelay === true) {
			return true;
		}
		if (params.baseUrl && isSealedGatewayUrl(params.baseUrl)) {
			return true;
		}
		if (params.baseUrl && isLocalOnlyTarget(params.provider ?? rfProviderKind, params.baseUrl)) {
			return false;
		}
		if (isDirectProviderFallbackAllowed()) {
			return false;
		}
		return true;
	}

	getKeys(): readonly string[] {
		return this.keyPool.getKeys();
	}

	clearCooldowns(): void {
		this.keyPool.clearCooldowns();
	}

	isModelBanned(model: string): boolean {
		return this.keyPool.isModelBanned(model);
	}

	banModel(model: string, durationSeconds: number): void {
		this.keyPool.banModel(model, durationSeconds);
	}

	getKeyHealthSnapshot(model?: string | undefined): KeyHealthInfo[] {
		return this.keyPool.getKeyHealthSnapshot(model);
	}

	getModelHealthSnapshot(): ModelHealthInfo[] {
		return this.keyPool.getModelHealthSnapshot();
	}

	async createChatCompletion(
		params: AgentRouterChatParams,
	): Promise<AgentRouterChatResponse> {
		const defaultModel = this.resolveDefaultModel();
		const targetModel = params.model || defaultModel;

		if (this.isModelBanned(targetModel)) {
			const bannedUntil = this.keyPool.getModelBanExpiry(targetModel);
			const remainingSec = Math.max(
				1,
				Math.ceil((bannedUntil - Date.now()) / 1000),
			);
			throw new AgentRouterModelOverloadedError(
				targetModel,
				remainingSec,
				`Model is currently in 402 budget cooldown (${remainingSec}s remaining)`,
			);
		}

		const normalizedProvider = (params.provider ?? "").trim().toLowerCase();
		const isDlNewProvider =
			normalizedProvider === "dl_new" || normalizedProvider === "dl.new";
		const trimmedBaseUrl = params.baseUrl?.trim().replace(/\/+$/, "") || "";
		const trimmedByokKey = params.apiKey?.trim() || "";
		const hasByokKey = trimmedByokKey.length > 0;
		const rfProviderKind = normalizeRfOrLocalChatProvider(
			params.provider,
			targetModel,
			trimmedBaseUrl || undefined,
		);
		const isAuthOptionalLocal = rfProviderKind === "ollama";
		const useSealedRelay = this.shouldUseSealedRelay(
			params,
			isAuthOptionalLocal,
			rfProviderKind,
		);
		const baseUrlResolution = resolveEffectiveChatBaseUrl({
			normalizedProvider,
			isDlNewProvider,
			trimmedBaseUrl,
			targetModel,
			defaultBaseUrl: this.baseUrl,
			hasByokKey,
			rfProviderKind,
		});
		if (!useSealedRelay && !rfProviderKind && hasByokKey && !baseUrlResolution.effectiveBaseUrl) {
			throw new Error(BYOK_DEFAULT_BASE_URL_ERROR);
		}
		let effectiveBaseUrl = baseUrlResolution.effectiveBaseUrl;
		const isCloptimaTarget =
			!isDlNewProvider &&
			(normalizedProvider === "cloptima" ||
				(!normalizedProvider && isCloptimaModel(targetModel)) ||
				effectiveBaseUrl.toLowerCase().includes("api.cloptima.ai"));
		const isAgentRouterTarget =
			normalizedProvider === "agentrouter" ||
			effectiveBaseUrl.toLowerCase().includes("agentrouter.org");
		const poolModelKey = isCloptimaTarget
			? normalizeCloptimaModelName(targetModel)
			: targetModel;
		const useDirectRfProvider = Boolean(rfProviderKind) && !useSealedRelay;
		if (useSealedRelay) {
			const requireManifestModel = params.enforceSealedRelay === true;
			effectiveBaseUrl =
				trimmedBaseUrl && isSealedGatewayUrl(trimmedBaseUrl) && !requireManifestModel
					? trimmedBaseUrl
					: this.resolveEnforcedSealedRelayBaseUrl(
							targetModel,
							params.privacyMode,
							requireManifestModel,
						);
		}
		const effectiveKeys = useSealedRelay
			? []
			: hasByokKey
				? [trimmedByokKey]
				: isAuthOptionalLocal
					? resolveEffectiveKeys(targetModel, [], params.provider, trimmedBaseUrl || undefined)
					: this.hasExplicitApiKeys
						? [...this.keyPool.getKeys()]
						: resolveEffectiveKeys(
								targetModel,
								this.keyPool.getKeys(),
								params.provider,
								trimmedBaseUrl || undefined,
							);

		const attemptsLimit =
			useSealedRelay || hasByokKey || isAuthOptionalLocal
				? 1
				: Math.max(1, effectiveKeys.length);
		const errors: string[] = [];
		const isFastModel = targetModel.includes("lite") || targetModel.includes("fast");
		const defaultTimeout = isFastModel ? DEFAULT_CHAIRSIDE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
		const timeoutMs = params.timeoutMs ?? defaultTimeout;

		const ownsGuard = !params.preparedGuard;
		const guardBaseUrl =
			useDirectRfProvider && !trimmedBaseUrl
				? undefined
				: effectiveBaseUrl;
		const guard =
			params.preparedGuard ??
			(await this.prepareGuardFn({
				organizationId: params.organizationId,
				userId: params.userId,
				provider: params.provider ?? rfProviderKind ?? undefined,
				model: targetModel,
				baseUrl: guardBaseUrl,
				feature: params.feature,
				privacyModeOverride: params.privacyMode,
				isByok: params.isByok || hasByokKey,
				hasByokKey,
				estimatedRequestedTokens: estimatePromptTokensForQuota(params.messages),
				reserve: true,
				knownPiiNames: params.knownPiiNames,
			}));
		try {
		if (guard.isByok && !hasByokKey && !isAuthOptionalLocal) {
			throw new AiByokKeyRequiredError();
		}
		const sanitizedMessages = sanitizeMessagesWithPrivacy(
			params.messages,
			guard.session,
		);
		let outboundParams: AgentRouterChatParams = {
			...params,
			messages: sanitizedMessages,
		};

		const honorExplicitBaseUrl =
			useSealedRelay || baseUrlResolution.honorExplicitBaseUrl;
		const previewEndpoint = resolveRequestEndpoint(
			targetModel,
			effectiveBaseUrl,
			"",
			false,
			honorExplicitBaseUrl,
		);
		const providerBudgetKey = resolveProviderBudgetKey(
			normalizedProvider || guard.provider,
			previewEndpoint.url,
		);
		if (
			!params.apiKey &&
			!useSealedRelay &&
			this.keyPool.isProviderBudgetCoolingDown(providerBudgetKey)
		) {
			const remainingSec = Math.max(
				1,
				Math.ceil(
					(this.keyPool.getProviderBudgetCooldownExpiry(providerBudgetKey) -
						Date.now()) /
						1000,
				),
			);
			throw new AgentRouterProviderBudgetExhaustedError(
				normalizedProvider || guard.provider,
				targetModel,
				remainingSec,
			);
		}
		const preFlight = evaluatePreFlightProviderGuard(
			outboundParams,
			targetModel,
			previewEndpoint.url,
		);
		if (!preFlight.allow) {
			logger.warn(
				{
					targetModel,
					code: preFlight.code,
					provider: preFlight.provider,
					estimatedInputTokens: preFlight.estimatedInputTokens,
					headroomTokens: preFlight.headroomTokens,
				},
				preFlight.reason,
			);
			throw new AgentRouterPreFlightSkipError({
				code: preFlight.code,
				model: targetModel,
				provider: preFlight.provider,
				message: preFlight.reason,
				estimatedInputTokens: preFlight.estimatedInputTokens,
				headroomTokens: preFlight.headroomTokens,
			});
		}

		const shortRetryUsedKeys = new Set<string>();
		let retriedWithoutPenalties = false;

		for (let attempt = 0; attempt < attemptsLimit; attempt++) {
			let key: string;
			if (useSealedRelay) {
				key = "";
			} else if (hasByokKey) {
				key = trimmedByokKey;
			} else if (isAuthOptionalLocal) {
				key = effectiveKeys[0] ?? "ollama";
			} else {
				try {
					const selected = this.keyPool.selectNextKey(
						effectiveKeys,
						params.sessionId,
						poolModelKey,
					);
					key = selected.key;
				} catch (err) {
					if (err instanceof AgentRouterAllKeysExhaustedError) {
						throw err;
					}
					throw new Error(
						`Failed to select AgentRouter API key: ${err instanceof Error ? err.message : String(err)}`,
					);
				}
			}

			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			timer.unref?.();

			let linkedSignal: AbortSignal = controller.signal;
			let onExternalAbort: (() => void) | undefined;
			if (params.signal) {
				if (typeof AbortSignal.any === "function") {
					linkedSignal = AbortSignal.any([params.signal, controller.signal]);
				} else if (params.signal.aborted) {
					controller.abort();
				} else {
					onExternalAbort = () => controller.abort();
					params.signal.addEventListener("abort", onExternalAbort, {
						once: true,
					});
				}
			}

			try {
				if (useDirectRfProvider && rfProviderKind) {
					const circuitKey = `llm:${rfProviderKind}`;
					const rawRfResponse = await outboundCircuitBreakerRegistry.execute(
						circuitKey,
						() =>
							executeRfOrLocalChatCompletion({
								providerKind: rfProviderKind,
								params: outboundParams,
								defaultModel,
								apiKey: key,
								fetchFn: this.fetchFn,
								signal: linkedSignal,
							}),
						{
							requestTimeoutMs: timeoutMs,
							signal: linkedSignal,
						},
					);
					clearTimeout(timer);
					const data = restoreResponseWithPrivacy(rawRfResponse, guard.session);
					if (!params.apiKey && !isAuthOptionalLocal) {
						this.keyPool.noteKeySuccess(key, targetModel);
					}
					const usageMetrics = extractRouterUsageMetrics(
						data.usage,
						Math.ceil(JSON.stringify(outboundParams.messages).length / 4),
						Math.ceil((data.choices?.[0]?.message?.content?.length ?? 0) / 4),
					);
					logPromptCacheTelemetry(guard.provider, data.model || targetModel, usageMetrics, effectiveBaseUrl);
					if (!params.skipUsageAccounting) {
						await this.recordUsageFn(
							buildUsageRecord(guard, data.model || targetModel, params, usageMetrics),
						);
					}
					return data;
				}

				const endpoint = resolveRequestEndpoint(
					targetModel,
					effectiveBaseUrl,
					key,
					false,
					honorExplicitBaseUrl,
				);
				const body = JSON.stringify(
					buildChatPayload(outboundParams, defaultModel, false, {
						baseUrl: endpoint.url,
						...(preFlight.adjustedMaxTokens !== undefined
							? { preFlightAdjustedMaxTokens: preFlight.adjustedMaxTokens }
							: {}),
						...(preFlight.stripReasoningEffort !== undefined
							? { stripReasoningEffort: preFlight.stripReasoningEffort }
							: {}),
						...(preFlight.stripResponseFormat !== undefined
							? { stripResponseFormat: preFlight.stripResponseFormat }
							: {}),
					}),
				);
				const response = await outboundCircuitBreakerRegistry.execute(
					resolveLlmCircuitKey(endpoint.url),
					async () => {
						if (useSealedRelay) {
							const { gatewayBaseUrl, path } = splitGatewayUrlAndPath(endpoint.url);
							const sealedRes = await executeSealedGatewayRequest({
								gatewayBaseUrl,
								path,
								method: "POST",
								body,
								contentType: "application/json",
								privacyMode: guard.policy.privacyMode,
								fetchFn: this.fetchFn,
								signal: linkedSignal,
								extraHeaders: {
									Accept: endpoint.headers.Accept ?? "application/json",
									...(params.sessionId
										? { "X-Dente-Session-Id": params.sessionId }
										: {}),
								},
							});
							return sealedRes.response;
						}
						return this.fetchFn(endpoint.url, {
							method: "POST",
							headers: endpoint.headers,
							body,
							signal: linkedSignal,
						});
					},
					{
						requestTimeoutMs: timeoutMs,
						signal: linkedSignal,
						classifyResultFailure: (res) =>
							res.status >= 500
								? {
										failed: true,
										reason: `HTTP ${res.status}`,
										statusCode: res.status,
									}
								: null,
					},
				);

				clearTimeout(timer);

				if (response.ok) {
					const { data: parsedBody, parseFailed } = await parseResponseJsonSafe(
						response,
						{
							logger,
							provider: guard.provider,
							model: targetModel,
							operation: "createChatCompletion",
						},
					);
					if (parseFailed || !isAgentRouterChatResponse(parsedBody)) {
						throw new Error(
							"AgentRouter returned an invalid JSON chat completion payload",
						);
					}
					const data = restoreResponseWithPrivacy(parsedBody, guard.session);
					if (!params.apiKey) this.keyPool.noteKeySuccess(key, poolModelKey);
					const usageMetrics = extractRouterUsageMetrics(
						data.usage,
						Math.ceil(body.length / 4),
						Math.ceil((data.choices?.[0]?.message?.content?.length ?? 0) / 4),
					);
					logPromptCacheTelemetry(guard.provider, data.model || targetModel, usageMetrics, effectiveBaseUrl);
					if (!params.skipUsageAccounting) {
						await this.recordUsageFn(
							buildUsageRecord(guard, data.model || targetModel, params, usageMetrics),
						);
					}
					recordModelCallOutcome({
						slot: params.manifestSlot ?? "clinical_reasoning",
						modelId: data.model || targetModel,
						provider: guard.provider,
						ok: true,
						httpStatus: 200,
						endpointUrl: effectiveBaseUrl,
					});
					return data;
				}

				const status = response.status;
				const errorText = await readResponseTextSafe(response, {
					logger,
					provider: guard.provider,
					model: targetModel,
					operation: "createChatCompletion:errorBody",
				});
				const lowerErr = errorText.toLowerCase();
				const isWorkspaceBudget403 =
					status === 403 && isBudgetOrQuotaExceeded403(status, errorText);
				const sanitizedOutcomeDetail = isWorkspaceBudget403
					? "HTTP 403: provider_budget_exhausted"
					: `HTTP ${status}: ${sanitizeProviderBudgetMessage(maskKeysInText(errorText))}`;
				recordModelCallOutcome({
					slot: params.manifestSlot ?? "clinical_reasoning",
					modelId: targetModel,
					provider: guard.provider,
					ok: false,
					httpStatus: status,
					...(isWorkspaceBudget403 ? { reason: "quota_exhausted_402" as const } : {}),
					detail: sanitizedOutcomeDetail,
					endpointUrl: effectiveBaseUrl,
				});

				// 400 Gemini "Penalty is not enabled": strip penalties and retry once immediately on the same key
				if (
					isGeminiPenaltyNotEnabledError(status, errorText) &&
					!retriedWithoutPenalties &&
					(outboundParams.frequency_penalty !== undefined ||
						outboundParams.presence_penalty !== undefined)
				) {
					retriedWithoutPenalties = true;
					const {
						frequency_penalty: _fp,
						presence_penalty: _pp,
						...withoutPenalties
					} = outboundParams;
					outboundParams = withoutPenalties;
					logger.warn(
						{ targetModel, maskedKey: maskApiKey(key) },
						"Gemini 400 'Penalty is not enabled'; retrying once without frequency_penalty/presence_penalty",
					);
					attempt -= 1;
					continue;
				}

				// 402 Budget pool quota exhausted: for multi-key pools (e.g. 13 Modular keys),
				// cool down ONLY the exhausted key for 24h and fail over to the next healthy key.
				const isModularOrDlNew402 =
					isDlNewProvider ||
					normalizedProvider === "modular" ||
					(!normalizedProvider && isModularModel(targetModel)) ||
					effectiveBaseUrl.toLowerCase().includes("api.modular.com") ||
					effectiveBaseUrl.toLowerCase().includes("api.dl.new");
				if (
					status === 402 ||
					lowerErr.includes("budget pool") ||
					lowerErr.includes("quota has been exhausted")
				) {
					if (
						!params.apiKey &&
						!useSealedRelay &&
						(effectiveKeys.length > 1 || isModularOrDlNew402)
					) {
						this.keyPool.noteKeyFailure(
							key,
							24 * 3600_000,
							"HTTP 402 bucket exhausted",
							{ scope: "global" },
						);
						logger.warn(
							{
								targetModel,
								maskedKey: maskApiKey(key),
								poolSize: effectiveKeys.length,
							},
							"Key bucket exhausted (HTTP 402); placing ONLY the exhausted key on 24h cooldown without banning the model.",
						);
						errors.push(`Key ${maskApiKey(key)}: HTTP 402 bucket exhausted`);
						continue;
					}
					const banDurationSec = Math.floor(MODEL_OVERLOAD_COOLDOWN_MS / 1000);
					this.banModel(targetModel, banDurationSec);
					logger.warn(
						{ targetModel, banDurationSec, maskedKey: maskApiKey(key) },
						"Model budget pool exhausted (402). Model banned, key remains active.",
					);
					throw new AgentRouterModelOverloadedError(
						targetModel,
						banDurationSec,
						errorText,
					);
				}

				// 429: Rate limit hit — honor Retry-After, 1 fast bonus retry when < 2s, per-model cooldown
				if (status === 429 || lowerErr.includes("rate limit")) {
					const retryAfterHeader = response.headers.get("retry-after");
					const retryCapMs = endpoint.url.toLowerCase().includes("api.groq.com")
						? 300_000
						: 600_000;
					const parsedRetry = parseRetryAfterMs(
						retryAfterHeader,
						errorText,
						RATE_LIMIT_COOLDOWN_MS,
						retryCapMs,
					);
					if (
						parsedRetry.isShortRetry &&
						parsedRetry.rawDelayMs !== null &&
						!shortRetryUsedKeys.has(key)
					) {
						shortRetryUsedKeys.add(key);
						logger.info(
							{
								targetModel,
								maskedKey: maskApiKey(key),
								retryAfterMs: parsedRetry.rawDelayMs,
							},
							"HTTP 429 with short Retry-After (<2s); executing 1 fast bonus retry",
						);
						await this.sleepFn(parsedRetry.rawDelayMs, params.signal);
						attempt -= 1;
						continue;
					}
					if (!params.apiKey) {
						this.keyPool.noteModelRateLimitFailure(
							key,
							targetModel,
							parsedRetry.cooldownMs,
							effectiveKeys,
							`HTTP 429`,
						);
					}
					// F27/RL-1 (429 honesty): the rate-limit event is reported explicitly in the
					// log; the model is never silently substituted for the caller — any cascade
					// fallback is surfaced to the doctor by the harness as a visible notice.
					logger.warn(
						{
							targetModel,
							maskedKey: maskApiKey(key),
							status: 429,
							cooldownMs: parsedRetry.cooldownMs,
							detail: maskKeysInText(errorText).slice(0, 120),
						},
						"HTTP 429 rate limit on model call — reported honestly; no silent model substitution",
					);
					errors.push(
						`Key ${maskApiKey(key)}: 429 Rate Limit (${maskKeysInText(errorText).slice(0, 100)})`,
					);
					continue;
				}

				// 403 workspace-wide daily budget exceeded: fast-exit remaining keys on this provider
				// (distinct from per-key HTTP 402 credit exhaustion on Modular/dl.new).
				if (isWorkspaceBudget403) {
					const cooldownSec = Math.floor(AUTH_ERROR_COOLDOWN_MS / 1000);
					if (!params.apiKey && !useSealedRelay) {
						this.keyPool.noteKeyFailure(
							key,
							AUTH_ERROR_COOLDOWN_MS,
							"HTTP 403 workspace daily budget exceeded",
							{ scope: "global" },
						);
						this.keyPool.noteProviderBudgetExhausted(
							providerBudgetKey,
							AUTH_ERROR_COOLDOWN_MS,
							errorText,
						);
					}
					logger.warn(
						{
							targetModel,
							provider: normalizedProvider || guard.provider,
							providerBudgetKey,
							maskedKey: maskApiKey(key),
							status: 403,
							cooldownSec,
						},
						"HTTP 403 workspace daily budget exceeded — fast-exiting remaining keys on this provider",
					);
					throw new AgentRouterProviderBudgetExhaustedError(
						normalizedProvider || guard.provider,
						targetModel,
						cooldownSec,
					);
				}

				// 401 / 403 / Cloptima 404: handle per-key allowlist asymmetry on Cloptima (k1 != k2)
				if (isCloptimaTarget && (status === 403 || status === 404)) {
					if (!params.apiKey && !useSealedRelay) {
						this.keyPool.noteKeyFailure(
							key,
							30 * 60_000,
							`HTTP ${status} Cloptima model allowlist miss (${poolModelKey})`,
							{ model: poolModelKey, scope: "model" },
						);
					}
					errors.push(`Key ${maskApiKey(key)}: HTTP ${status} Cloptima model access denied`);
					continue;
				}
				// 03_TRAPS: AgentRouter 403 IP allowlist restriction applies to the token across calls;
				// skip immediately when cooling down (already enforced by KeyPoolManager global scope).
				if (status === 403 && isAgentRouterTarget) {
					if (!params.apiKey && !useSealedRelay) {
						this.keyPool.noteKeyFailure(
							key,
							AUTH_ERROR_COOLDOWN_MS,
							`HTTP 403 AgentRouter token/IP restriction`,
							{ scope: "global" },
						);
					}
					errors.push(`Key ${maskApiKey(key)}: HTTP 403 AgentRouter token/IP restriction`);
					continue;
				}
				if (status === 401 || status === 403) {
					if (!params.apiKey) {
						this.keyPool.noteKeyFailure(
							key,
							AUTH_ERROR_COOLDOWN_MS,
							`HTTP ${status} Auth Error`,
							{ scope: "global" },
						);
					}
					errors.push(`Key ${maskApiKey(key)}: HTTP ${status} Auth Error`);
					continue;
				}

				// 5xx: Server error
				if (status >= 500) {
					if (!params.apiKey) {
						this.keyPool.noteKeyFailure(
							key,
							SERVER_ERROR_COOLDOWN_MS,
							`HTTP ${status} Server Error`,
							{ scope: "global" },
						);
					}
					errors.push(
						`Key ${maskApiKey(key)}: HTTP ${status} (${maskKeysInText(errorText).slice(0, 100)})`,
					);
					continue;
				}

				throw new Error(
					`AgentRouter HTTP ${status} error with key ${maskApiKey(key)}: ${maskKeysInText(errorText).slice(0, 300)}`,
				);
			} catch (err: unknown) {
				clearTimeout(timer);
				if (
					err instanceof AgentRouterModelOverloadedError ||
					err instanceof AgentRouterProviderBudgetExhaustedError ||
					err instanceof AgentRouterPreFlightSkipError ||
					err instanceof AiByokKeyRequiredError ||
					err instanceof AiPrivacyBlockedError ||
					err instanceof AiQuotaExceededError ||
					err instanceof AiQuotaOrganizationRequiredError ||
					isCircuitBreakerOpenError(err)
				) {
					throw err;
				}

				const isAbort = isSharedAbortError(err, undefined, { matchMessage: true });

				if (isAbort && params.signal?.aborted) {
					throw err;
				}

				if (isAbort) {
					if (!params.apiKey) {
						this.keyPool.noteKeyFailure(
							key,
							SERVER_ERROR_COOLDOWN_MS,
							`Timeout after ${timeoutMs}ms`,
						);
					}
					errors.push(
						`Key ${maskApiKey(key)}: Request timed out (${timeoutMs}ms)`,
					);
					continue;
				}

				const msg = err instanceof Error ? err.message : String(err);
				if (!params.apiKey) {
					this.keyPool.noteKeyFailure(
						key,
						SERVER_ERROR_COOLDOWN_MS,
						`Network error: ${msg}`,
					);
				}
				errors.push(`Key ${maskApiKey(key)}: Network error: ${msg}`);
			} finally {
				clearTimeout(timer);
				if (onExternalAbort && params.signal) {
					params.signal.removeEventListener("abort", onExternalAbort);
				}
			}
		}

		throw new Error(
			`AgentRouter exhausted all keys (${attemptsLimit} attempts failed). Errors: [${errors.join("; ")}]`,
		);
		} catch (err: unknown) {
			if (ownsGuard && !params.skipUsageAccounting) {
				await this.releaseReservationFn(
					guard.organizationId,
					guard.quota.reservationId,
				);
			}
			throw err;
		}
	}

	async createStreamingChatCompletion(
		params: AgentRouterChatParams,
		callbacks: AgentRouterStreamCallbacks = {},
	): Promise<AgentRouterChatResponse> {
		const defaultModel = this.resolveDefaultModel();
		const targetModel = params.model || defaultModel;

		if (this.isModelBanned(targetModel)) {
			const bannedUntil = this.keyPool.getModelBanExpiry(targetModel);
			const remainingSec = Math.max(
				1,
				Math.ceil((bannedUntil - Date.now()) / 1000),
			);
			const err = new AgentRouterModelOverloadedError(
				targetModel,
				remainingSec,
				`Model is currently in 402 budget cooldown (${remainingSec}s remaining)`,
			);
			callbacks.onError?.(err);
			throw err;
		}

		const normalizedProvider = (params.provider ?? "").trim().toLowerCase();
		const isDlNewProvider =
			normalizedProvider === "dl_new" || normalizedProvider === "dl.new";
		const trimmedBaseUrl = params.baseUrl?.trim().replace(/\/+$/, "") || "";
		const trimmedByokKey = params.apiKey?.trim() || "";
		const hasByokKey = trimmedByokKey.length > 0;
		const rfProviderKind = normalizeRfOrLocalChatProvider(
			params.provider,
			targetModel,
			trimmedBaseUrl || undefined,
		);
		const isAuthOptionalLocal = rfProviderKind === "ollama";
		const useSealedRelay = this.shouldUseSealedRelay(
			params,
			isAuthOptionalLocal,
			rfProviderKind,
		);
		const baseUrlResolution = resolveEffectiveChatBaseUrl({
			normalizedProvider,
			isDlNewProvider,
			trimmedBaseUrl,
			targetModel,
			defaultBaseUrl: this.baseUrl,
			hasByokKey,
			rfProviderKind,
		});
		if (!useSealedRelay && !rfProviderKind && hasByokKey && !baseUrlResolution.effectiveBaseUrl) {
			const baseUrlErr = new Error(BYOK_DEFAULT_BASE_URL_ERROR);
			callbacks.onError?.(baseUrlErr);
			throw baseUrlErr;
		}
		let effectiveBaseUrl = baseUrlResolution.effectiveBaseUrl;
		const isCloptimaTarget =
			!isDlNewProvider &&
			(normalizedProvider === "cloptima" ||
				(!normalizedProvider && isCloptimaModel(targetModel)) ||
				effectiveBaseUrl.toLowerCase().includes("api.cloptima.ai"));
		const isAgentRouterTarget =
			normalizedProvider === "agentrouter" ||
			effectiveBaseUrl.toLowerCase().includes("agentrouter.org");
		const poolModelKey = isCloptimaTarget
			? normalizeCloptimaModelName(targetModel)
			: targetModel;
		const useDirectRfProvider = Boolean(rfProviderKind) && !useSealedRelay;
		if (useSealedRelay) {
			const requireManifestModel = params.enforceSealedRelay === true;
			effectiveBaseUrl =
				trimmedBaseUrl && isSealedGatewayUrl(trimmedBaseUrl) && !requireManifestModel
					? trimmedBaseUrl
					: this.resolveEnforcedSealedRelayBaseUrl(
							targetModel,
							params.privacyMode,
							requireManifestModel,
						);
		}
		const effectiveKeys = useSealedRelay
			? []
			: hasByokKey
				? [trimmedByokKey]
				: isAuthOptionalLocal
					? resolveEffectiveKeys(targetModel, [], params.provider, trimmedBaseUrl || undefined)
					: this.hasExplicitApiKeys
						? [...this.keyPool.getKeys()]
						: resolveEffectiveKeys(
								targetModel,
								this.keyPool.getKeys(),
								params.provider,
								trimmedBaseUrl || undefined,
							);

		const attemptsLimit =
			useSealedRelay || hasByokKey || isAuthOptionalLocal
				? 1
				: Math.max(1, effectiveKeys.length);
		const errors: string[] = [];
		const isFastModel = targetModel.includes("lite") || targetModel.includes("fast");
		const defaultTimeout = isFastModel ? DEFAULT_CHAIRSIDE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
		const timeoutMs = params.timeoutMs ?? defaultTimeout;

		const ownsGuard = !params.preparedGuard;
		const guardBaseUrl =
			useDirectRfProvider && !trimmedBaseUrl
				? undefined
				: effectiveBaseUrl;
		const guard =
			params.preparedGuard ??
			(await this.prepareGuardFn({
				organizationId: params.organizationId,
				userId: params.userId,
				provider: params.provider ?? rfProviderKind ?? undefined,
				model: targetModel,
				baseUrl: guardBaseUrl,
				feature: params.feature,
				privacyModeOverride: params.privacyMode,
				isByok: params.isByok || hasByokKey,
				hasByokKey,
				estimatedRequestedTokens: estimatePromptTokensForQuota(params.messages),
				reserve: true,
				knownPiiNames: params.knownPiiNames,
			}));
		try {
		if (guard.isByok && !hasByokKey && !isAuthOptionalLocal) {
			const byokErr = new AiByokKeyRequiredError();
			callbacks.onError?.(byokErr);
			throw byokErr;
		}
		const sanitizedMessages = sanitizeMessagesWithPrivacy(
			params.messages,
			guard.session,
		);
		let outboundParams: AgentRouterChatParams = {
			...params,
			messages: sanitizedMessages,
		};

		const honorExplicitBaseUrl =
			useSealedRelay || baseUrlResolution.honorExplicitBaseUrl;
		const previewEndpoint = resolveRequestEndpoint(
			targetModel,
			effectiveBaseUrl,
			"",
			true,
			honorExplicitBaseUrl,
		);
		const providerBudgetKey = resolveProviderBudgetKey(
			normalizedProvider || guard.provider,
			previewEndpoint.url,
		);
		if (
			!params.apiKey &&
			!useSealedRelay &&
			this.keyPool.isProviderBudgetCoolingDown(providerBudgetKey)
		) {
			const remainingSec = Math.max(
				1,
				Math.ceil(
					(this.keyPool.getProviderBudgetCooldownExpiry(providerBudgetKey) -
						Date.now()) /
						1000,
				),
			);
			const budgetErr = new AgentRouterProviderBudgetExhaustedError(
				normalizedProvider || guard.provider,
				targetModel,
				remainingSec,
			);
			callbacks.onError?.(budgetErr);
			throw budgetErr;
		}
		const preFlight = evaluatePreFlightProviderGuard(
			outboundParams,
			targetModel,
			previewEndpoint.url,
		);
		if (!preFlight.allow) {
			logger.warn(
				{
					targetModel,
					code: preFlight.code,
					provider: preFlight.provider,
					estimatedInputTokens: preFlight.estimatedInputTokens,
					headroomTokens: preFlight.headroomTokens,
				},
				preFlight.reason,
			);
			const preFlightErr = new AgentRouterPreFlightSkipError({
				code: preFlight.code,
				model: targetModel,
				provider: preFlight.provider,
				message: preFlight.reason,
				estimatedInputTokens: preFlight.estimatedInputTokens,
				headroomTokens: preFlight.headroomTokens,
			});
			callbacks.onError?.(preFlightErr);
			throw preFlightErr;
		}

		const shortRetryUsedKeys = new Set<string>();
		let retriedWithoutPenalties = false;

		for (let attempt = 0; attempt < attemptsLimit; attempt++) {
			let key: string;
			if (useSealedRelay) {
				key = "";
			} else if (hasByokKey) {
				key = trimmedByokKey;
			} else if (isAuthOptionalLocal) {
				key = effectiveKeys[0] ?? "ollama";
			} else {
				try {
					const selected = this.keyPool.selectNextKey(
						effectiveKeys,
						params.sessionId,
						poolModelKey,
					);
					key = selected.key;
				} catch (err) {
					if (err instanceof AgentRouterAllKeysExhaustedError) {
						callbacks.onError?.(err);
						throw err;
					}
					const selectErr = new Error(
						`Failed to select AgentRouter API key: ${err instanceof Error ? err.message : String(err)}`,
					);
					callbacks.onError?.(selectErr);
					throw selectErr;
				}
			}

			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			timer.unref?.();

			let linkedSignal: AbortSignal = controller.signal;
			let onExternalAbort: (() => void) | undefined;
			if (params.signal) {
				if (typeof AbortSignal.any === "function") {
					linkedSignal = AbortSignal.any([params.signal, controller.signal]);
				} else if (params.signal.aborted) {
					controller.abort();
				} else {
					onExternalAbort = () => controller.abort();
					params.signal.addEventListener("abort", onExternalAbort, {
						once: true,
					});
				}
			}

			try {
				if (useDirectRfProvider && rfProviderKind) {
					const streamChunkRestorer = guard.session.createStreamingRestorer();
					const streamCallbacks: AgentRouterStreamCallbacks = {
						...(callbacks.onError ? { onError: callbacks.onError } : {}),
						...(callbacks.onChunk
							? {
									onChunk: (chunk: string) => {
										const restored = streamChunkRestorer.push(chunk);
										if (restored) callbacks.onChunk?.(restored);
									},
								}
							: {}),
						...(callbacks.onReasoningChunk
							? {
									onReasoningChunk: (chunk: string) => {
										callbacks.onReasoningChunk?.(guard.session.restoreText(chunk));
									},
								}
							: {}),
						...(callbacks.onToolCallDelta
							? {
									onToolCallDelta: (delta) => {
										if (delta.function?.arguments) {
											callbacks.onToolCallDelta?.({
												...delta,
												function: {
													...delta.function,
													arguments: guard.session.restoreText(
														delta.function.arguments,
													),
												},
											});
											return;
										}
										callbacks.onToolCallDelta?.(delta);
									},
								}
							: {}),
					};
					const rawFullResponse = await outboundCircuitBreakerRegistry.execute(
						`llm:${rfProviderKind}`,
						() =>
							executeRfOrLocalStreamingChatCompletion({
								providerKind: rfProviderKind,
								params: outboundParams,
								defaultModel,
								apiKey: key,
								fetchFn: this.fetchFn,
								signal: linkedSignal,
								callbacks: streamCallbacks,
							}),
						{
							requestTimeoutMs: timeoutMs,
							signal: linkedSignal,
						},
					);
					clearTimeout(timer);
					const trailingChunk = streamChunkRestorer.flush();
					if (trailingChunk) {
						callbacks.onChunk?.(trailingChunk);
					}
					const fullResponse = restoreResponseWithPrivacy(
						rawFullResponse,
						guard.session,
					);
					if (!params.apiKey && !isAuthOptionalLocal) {
						this.keyPool.noteKeySuccess(key, targetModel);
					}
					const usageMetrics = extractRouterUsageMetrics(
						fullResponse.usage,
						Math.ceil(JSON.stringify(outboundParams.messages).length / 4),
						Math.ceil((fullResponse.choices?.[0]?.message?.content?.length ?? 0) / 4),
					);
					logPromptCacheTelemetry(guard.provider, fullResponse.model || targetModel, usageMetrics, effectiveBaseUrl);
					if (!params.skipUsageAccounting) {
						await this.recordUsageFn(
							buildUsageRecord(guard, fullResponse.model || targetModel, params, usageMetrics),
						);
					}
					callbacks.onComplete?.(fullResponse);
					return fullResponse;
				}

				const endpoint = resolveRequestEndpoint(
					targetModel,
					effectiveBaseUrl,
					key,
					true,
					honorExplicitBaseUrl,
				);
				const body = JSON.stringify(
					buildChatPayload(outboundParams, defaultModel, true, {
						baseUrl: endpoint.url,
						...(params.streamIncludeUsage !== undefined
							? { supportsStreamIncludeUsage: params.streamIncludeUsage }
							: {}),
						...(preFlight.adjustedMaxTokens !== undefined
							? { preFlightAdjustedMaxTokens: preFlight.adjustedMaxTokens }
							: {}),
						...(preFlight.stripReasoningEffort !== undefined
							? { stripReasoningEffort: preFlight.stripReasoningEffort }
							: {}),
						...(preFlight.stripResponseFormat !== undefined
							? { stripResponseFormat: preFlight.stripResponseFormat }
							: {}),
					}),
				);
				const response = await outboundCircuitBreakerRegistry.execute(
					resolveLlmCircuitKey(endpoint.url),
					async () => {
						if (useSealedRelay) {
							const { gatewayBaseUrl, path } = splitGatewayUrlAndPath(endpoint.url);
							const sealedRes = await executeSealedGatewayRequest({
								gatewayBaseUrl,
								path,
								method: "POST",
								body,
								contentType: "application/json",
								privacyMode: guard.policy.privacyMode,
								fetchFn: this.fetchFn,
								signal: linkedSignal,
								extraHeaders: {
									Accept: endpoint.headers.Accept ?? "text/event-stream",
									...(params.sessionId
										? { "X-Dente-Session-Id": params.sessionId }
										: {}),
								},
							});
							return sealedRes.response;
						}
						return this.fetchFn(endpoint.url, {
							method: "POST",
							headers: endpoint.headers,
							body,
							signal: linkedSignal,
						});
					},
					{
						requestTimeoutMs: timeoutMs,
						signal: linkedSignal,
						classifyResultFailure: (res) =>
							res.status >= 500
								? {
										failed: true,
										reason: `HTTP ${res.status}`,
										statusCode: res.status,
									}
								: null,
					},
				);

				clearTimeout(timer);

				if (!response.ok) {
					const status = response.status;
					const errorText = await readResponseTextSafe(response, {
						logger,
						provider: guard.provider,
						model: targetModel,
						operation: "createStreamingChatCompletion:errorBody",
					});
					const lowerErr = errorText.toLowerCase();
					const isWorkspaceBudget403 =
						status === 403 && isBudgetOrQuotaExceeded403(status, errorText);
					const sanitizedOutcomeDetail = isWorkspaceBudget403
						? "HTTP 403: provider_budget_exhausted"
						: `HTTP ${status}: ${sanitizeProviderBudgetMessage(maskKeysInText(errorText))}`;
					recordModelCallOutcome({
						slot: params.manifestSlot ?? "clinical_reasoning",
						modelId: targetModel,
						provider: guard.provider,
						ok: false,
						httpStatus: status,
						...(isWorkspaceBudget403 ? { reason: "quota_exhausted_402" as const } : {}),
						detail: sanitizedOutcomeDetail,
						endpointUrl: effectiveBaseUrl,
					});

					// 400 Gemini "Penalty is not enabled": strip penalties and retry once immediately on the same key
					if (
						isGeminiPenaltyNotEnabledError(status, errorText) &&
						!retriedWithoutPenalties &&
						(outboundParams.frequency_penalty !== undefined ||
							outboundParams.presence_penalty !== undefined)
					) {
						retriedWithoutPenalties = true;
						const {
							frequency_penalty: _fp,
							presence_penalty: _pp,
							...withoutPenalties
						} = outboundParams;
						outboundParams = withoutPenalties;
						logger.warn(
							{ targetModel, maskedKey: maskApiKey(key) },
							"Streaming Gemini 400 'Penalty is not enabled'; retrying once without frequency_penalty/presence_penalty",
						);
						attempt -= 1;
						continue;
					}

					const isModularOrDlNew402 =
						isDlNewProvider ||
						normalizedProvider === "modular" ||
						(!normalizedProvider && isModularModel(targetModel)) ||
						effectiveBaseUrl.toLowerCase().includes("api.modular.com") ||
						effectiveBaseUrl.toLowerCase().includes("api.dl.new");
					if (
						status === 402 ||
						lowerErr.includes("budget pool") ||
						lowerErr.includes("quota has been exhausted")
					) {
						if (
							!params.apiKey &&
							!useSealedRelay &&
							(effectiveKeys.length > 1 || isModularOrDlNew402)
						) {
							this.keyPool.noteKeyFailure(
								key,
								24 * 3600_000,
								"HTTP 402 bucket exhausted",
								{ scope: "global" },
							);
							logger.warn(
								{
									targetModel,
									maskedKey: maskApiKey(key),
									poolSize: effectiveKeys.length,
								},
								"Streaming key bucket exhausted (HTTP 402); placing ONLY the exhausted key on 24h cooldown without banning the model.",
							);
							errors.push(`Key ${maskApiKey(key)}: HTTP 402 bucket exhausted`);
							continue;
						}
						const banDurationSec = Math.floor(
							MODEL_OVERLOAD_COOLDOWN_MS / 1000,
						);
						this.banModel(targetModel, banDurationSec);
						logger.warn(
							{ targetModel, banDurationSec, maskedKey: maskApiKey(key) },
							"Model budget pool exhausted (402). Model banned, key remains active.",
						);
						const overloadErr = new AgentRouterModelOverloadedError(
							targetModel,
							banDurationSec,
							errorText,
						);
						callbacks.onError?.(overloadErr);
						throw overloadErr;
					}

					if (status === 429 || lowerErr.includes("rate limit")) {
						const retryAfterHeader = response.headers.get("retry-after");
						const retryCapMs = endpoint.url.toLowerCase().includes("api.groq.com")
							? 300_000
							: 600_000;
						const parsedRetry = parseRetryAfterMs(
							retryAfterHeader,
							errorText,
							RATE_LIMIT_COOLDOWN_MS,
							retryCapMs,
						);
						if (
							parsedRetry.isShortRetry &&
							parsedRetry.rawDelayMs !== null &&
							!shortRetryUsedKeys.has(key)
						) {
							shortRetryUsedKeys.add(key);
							logger.info(
								{
									targetModel,
									maskedKey: maskApiKey(key),
									retryAfterMs: parsedRetry.rawDelayMs,
								},
								"Streaming HTTP 429 with short Retry-After (<2s); executing 1 fast bonus retry",
							);
							await this.sleepFn(parsedRetry.rawDelayMs, params.signal);
							attempt -= 1;
							continue;
						}
						if (!params.apiKey) {
							this.keyPool.noteModelRateLimitFailure(
								key,
								targetModel,
								parsedRetry.cooldownMs,
								effectiveKeys,
								`HTTP 429`,
							);
						}
						// F27/RL-1 (429 honesty): the rate-limit event is reported explicitly in the
						// log; the model is never silently substituted for the caller — any cascade
						// fallback is surfaced to the doctor by the harness as a visible notice.
						logger.warn(
							{
								targetModel,
								maskedKey: maskApiKey(key),
								status: 429,
								cooldownMs: parsedRetry.cooldownMs,
								detail: maskKeysInText(errorText).slice(0, 120),
							},
							"HTTP 429 rate limit on model call — reported honestly; no silent model substitution",
						);
						errors.push(
							`Key ${maskApiKey(key)}: 429 Rate Limit (${maskKeysInText(errorText).slice(0, 100)})`,
						);
						continue;
					}


					if (isWorkspaceBudget403) {
						const cooldownSec = Math.floor(AUTH_ERROR_COOLDOWN_MS / 1000);
						if (!params.apiKey && !useSealedRelay) {
							this.keyPool.noteKeyFailure(
								key,
								AUTH_ERROR_COOLDOWN_MS,
								"HTTP 403 workspace daily budget exceeded",
								{ scope: "global" },
							);
							this.keyPool.noteProviderBudgetExhausted(
								providerBudgetKey,
								AUTH_ERROR_COOLDOWN_MS,
								errorText,
							);
						}
						logger.warn(
							{
								targetModel,
								provider: normalizedProvider || guard.provider,
								providerBudgetKey,
								maskedKey: maskApiKey(key),
								status: 403,
								cooldownSec,
							},
							"Streaming HTTP 403 workspace daily budget exceeded — fast-exiting remaining keys on this provider",
						);
						const budgetErr = new AgentRouterProviderBudgetExhaustedError(
							normalizedProvider || guard.provider,
							targetModel,
							cooldownSec,
						);
						throw budgetErr;
					}

					if (isCloptimaTarget && (status === 403 || status === 404)) {
						if (!params.apiKey && !useSealedRelay) {
							this.keyPool.noteKeyFailure(
								key,
								30 * 60_000,
								`HTTP ${status} Cloptima model allowlist miss (${poolModelKey})`,
								{ model: poolModelKey, scope: "model" },
							);
						}
						errors.push(`Key ${maskApiKey(key)}: HTTP ${status} Cloptima model access denied`);
						continue;
					}
					if (status === 403 && isAgentRouterTarget) {
						if (!params.apiKey && !useSealedRelay) {
							this.keyPool.noteKeyFailure(
								key,
								AUTH_ERROR_COOLDOWN_MS,
								`HTTP 403 AgentRouter token/IP restriction`,
								{ scope: "global" },
							);
						}
						errors.push(`Key ${maskApiKey(key)}: HTTP 403 AgentRouter token/IP restriction`);
						continue;
					}
					if (status === 401 || status === 403) {
						if (!params.apiKey) {
							this.keyPool.noteKeyFailure(
								key,
								AUTH_ERROR_COOLDOWN_MS,
								`HTTP ${status} Auth Error`,
								{ scope: "global" },
							);
						}
						errors.push(`Key ${maskApiKey(key)}: HTTP ${status} Auth Error`);
						continue;
					}

					if (status >= 500) {
						if (!params.apiKey) {
							this.keyPool.noteKeyFailure(
								key,
								SERVER_ERROR_COOLDOWN_MS,
								`HTTP ${status} Server Error`,
								{ scope: "global" },
							);
						}
						errors.push(
							`Key ${maskApiKey(key)}: HTTP ${status} (${maskKeysInText(errorText).slice(0, 100)})`,
						);
						continue;
					}

					throw new Error(
						`AgentRouter streaming HTTP ${status} error with key ${maskApiKey(key)}: ${maskKeysInText(errorText).slice(0, 300)}`,
					);
				}

				if (!response.body) {
					throw new Error("AgentRouter streaming response has no body");
				}

				const streamChunkRestorer = guard.session.createStreamingRestorer();
				const streamCallbacks: AgentRouterStreamCallbacks = {
					...(callbacks.onError ? { onError: callbacks.onError } : {}),
					...(callbacks.onChunk
						? {
								onChunk: (chunk: string) => {
									const restored = streamChunkRestorer.push(chunk);
									if (restored) callbacks.onChunk?.(restored);
								},
							}
						: {}),
					...(callbacks.onReasoningChunk
						? {
								onReasoningChunk: (chunk: string) => {
									callbacks.onReasoningChunk?.(guard.session.restoreText(chunk));
								},
							}
						: {}),
					...(callbacks.onToolCallDelta
						? {
								onToolCallDelta: (delta) => {
									if (delta.function?.arguments) {
										callbacks.onToolCallDelta?.({
											...delta,
											function: {
												...delta.function,
												arguments: guard.session.restoreText(
													delta.function.arguments,
												),
											},
										});
										return;
									}
									callbacks.onToolCallDelta?.(delta);
								},
							}
						: {}),
				};

				const rawFullResponse = await readSseStream(
					response.body,
					targetModel,
					streamCallbacks,
				);
				const trailingChunk = streamChunkRestorer.flush();
				if (trailingChunk) {
					callbacks.onChunk?.(trailingChunk);
				}
				const fullResponse = restoreResponseWithPrivacy(
					rawFullResponse,
					guard.session,
				);
				if (!params.apiKey) this.keyPool.noteKeySuccess(key, targetModel);
				const usageMetrics = extractRouterUsageMetrics(
					fullResponse.usage,
					Math.ceil(body.length / 4),
					Math.ceil((fullResponse.choices?.[0]?.message?.content?.length ?? 0) / 4),
				);
				logPromptCacheTelemetry(guard.provider, fullResponse.model || targetModel, usageMetrics, effectiveBaseUrl);
				if (!params.skipUsageAccounting) {
					await this.recordUsageFn(
						buildUsageRecord(guard, fullResponse.model || targetModel, params, usageMetrics),
					);
				}
				recordModelCallOutcome({
						slot: params.manifestSlot ?? "clinical_reasoning",
					modelId: fullResponse.model || targetModel,
					provider: guard.provider,
					ok: true,
					httpStatus: 200,
					endpointUrl: effectiveBaseUrl,
				});
				callbacks.onComplete?.(fullResponse);
				return fullResponse;
			} catch (err: unknown) {
				clearTimeout(timer);
				if (
					err instanceof AgentRouterModelOverloadedError ||
					err instanceof AgentRouterProviderBudgetExhaustedError ||
					err instanceof AgentRouterPreFlightSkipError ||
					err instanceof AiByokKeyRequiredError ||
					err instanceof AiPrivacyBlockedError ||
					err instanceof AiQuotaExceededError ||
					err instanceof AiQuotaOrganizationRequiredError ||
					isCircuitBreakerOpenError(err)
				) {
					if (
						isCircuitBreakerOpenError(err) ||
						err instanceof AgentRouterProviderBudgetExhaustedError ||
						err instanceof AgentRouterPreFlightSkipError ||
						err instanceof AiByokKeyRequiredError ||
						err instanceof AiPrivacyBlockedError ||
						err instanceof AiQuotaExceededError ||
						err instanceof AiQuotaOrganizationRequiredError
					) {
						callbacks.onError?.(err);
					}
					throw err;
				}

				const isAbort = isSharedAbortError(err, undefined, { matchMessage: true });

				if (isAbort && params.signal?.aborted) {
					throw err;
				}

				if (isAbort) {
					if (!params.apiKey) {
						this.keyPool.noteKeyFailure(
							key,
							SERVER_ERROR_COOLDOWN_MS,
							`Stream timed out after ${timeoutMs}ms`,
						);
					}
					errors.push(
						`Key ${maskApiKey(key)}: Stream timed out (${timeoutMs}ms)`,
					);
					continue;
				}

				const msg = err instanceof Error ? err.message : String(err);
				if (!params.apiKey) {
					this.keyPool.noteKeyFailure(
						key,
						SERVER_ERROR_COOLDOWN_MS,
						`Stream error: ${msg}`,
					);
				}
				errors.push(`Key ${maskApiKey(key)}: Stream error: ${msg}`);
			} finally {
				clearTimeout(timer);
				if (onExternalAbort && params.signal) {
					params.signal.removeEventListener("abort", onExternalAbort);
				}
			}
		}

		const aggregatedError = new Error(
			`AgentRouter exhausted all keys for streaming (${attemptsLimit} attempts failed). Errors: [${errors.join("; ")}]`,
		);
		callbacks.onError?.(aggregatedError);
		throw aggregatedError;
		} catch (err: unknown) {
			if (ownsGuard && !params.skipUsageAccounting) {
				await this.releaseReservationFn(
					guard.organizationId,
					guard.quota.reservationId,
				);
			}
			throw err;
		}
	}
}
