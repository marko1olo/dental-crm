/**
 * apps/api/src/migration/llmClient.ts
 *
 * Stage 3: Unified Built-in LLM Client for Omni-Migrator 2.0 (D-19).
 * Replaces legacy createAIPlanNeuralConfig() with DENTE's OmniLlmGateway + clinicalModelRouter
 * (SOTA_SMART_CASCADE / SOTA_FAST_CASCADE), stripReasoning(), BYOK support, BoundedTtlMap caching,
 * combineAbortSignals, and fail-closed 152-FZ Zero-PII payload inspection.
 */

import { z } from "zod";
import { stripReasoning } from "@dental/shared/ai";
import type { LlmPrivacyBarrierAudit, LlmPrivacyBarrierLevel } from "@dental/shared";
import { omniLlmGateway } from "../ai/omniGateway.js";
import type { ChatOptions } from "../ai/omniGatewayTypes.js";
import {
	getActiveSotaFastCascade,
	getActiveSotaSmartCascade,
	routeClinicalTask,
} from "../ai/clinicalModelRouter.js";
import { getActiveAiPrivacyContext } from "../ai/privacy/aiPrivacyFirewall.js";
import {
	getGeminiApiKeyCandidates,
	getGroqApiKeyCandidates,
	resolveDefaultGeminiModel,
} from "../ai/router/modelAdapters.js";
import { agentRouterClient } from "../ai/agentRouterClient.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { combineAbortSignals } from "../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { assertZeroPiiInLlmPayload, PiiLeakPreventionError } from "./piiAnonymizer.js";

const logger = createApiLogger("migrationLlmClient");

export interface GatewayChatMessage {
	role: string;
	content: string;
}

export interface MigrationLlmGatewayAdapter {
	generateStructuredJson<T>(
		schema: z.ZodType<T>,
		messages: GatewayChatMessage[],
		options?: ChatOptions,
	): Promise<{ data: T; rawText: string }>;
}

export interface LlmRequest<T> {
	systemPrompt: string;
	userPrompt: string;
	schema: z.ZodType<T>;
	tier?: "smart" | "fast" | undefined;
	level?: LlmPrivacyBarrierLevel | undefined;
	knownPiiWatchlist?: readonly string[] | undefined;
	maskedColumnCount?: number | undefined;
	dictionaryBatchSize?: number | undefined;
	maxTokens?: number | undefined;
	timeoutMs?: number | undefined;
	apiKey?: string | undefined;
	baseUrl?: string | undefined;
	gateway?: MigrationLlmGatewayAdapter | undefined;
	useCache?: boolean | undefined;
}

export interface LlmResponse<T> {
	ok: boolean;
	value: T | null;
	rawText: string;
	model: string;
	error: string | null;
	privacyAudit?: LlmPrivacyBarrierAudit | undefined;
}

const DEFAULT_LLM_TIMEOUT_MS = 4_500;

// Bounded LRU+TTL cache prevents duplicate LLM calls on re-analyzed identical anonymized schemas.
const responseCache = new BoundedTtlMap<string, LlmResponse<unknown>>({
	maxEntries: 120,
	ttlMs: 5 * 60_000,
});

function hasConfiguredRuntimeKey(explicitApiKey?: string): boolean {
	if (explicitApiKey && explicitApiKey.trim().length > 0) return true;
	if (getGeminiApiKeyCandidates().length > 0) return true;
	if (getGroqApiKeyCandidates().length > 0) return true;
	const extraEnv = [
		process.env.AGENTROUTER_API_KEY,
		process.env.OPENAI_API_KEY,
		process.env.DEEPSEEK_API_KEY,
	];
	return extraEnv.some((val) => typeof val === "string" && val.trim().length > 0);
}

/**
 * Checks whether any LLM route (env keys, BYOK, or custom injected gateway) is available.
 */
export function isLlmAvailable(options?: {
	apiKey?: string | undefined;
	gateway?: MigrationLlmGatewayAdapter | undefined;
}): boolean {
	if (options?.gateway) return true;
	return hasConfiguredRuntimeKey(options?.apiKey);
}

function buildModelCascade(tier: "smart" | "fast"): string[] {
	const routing = routeClinicalTask({
		messages: [
			{
				role: "user",
				content:
					tier === "smart"
						? "дифференциальная схема таблицы миграции"
						: "формулировка вопроса пользователю",
			},
		],
		speedMode: tier === "fast" ? "turbo" : "deep_reasoning",
		isModelBanned: (modelId) => agentRouterClient.isModelBanned(modelId),
	});
	const baseCascade =
		tier === "smart" ? getActiveSotaSmartCascade() : getActiveSotaFastCascade();

	const unique = new Set<string>();
	if (routing.model) unique.add(routing.model);
	for (const candidate of baseCascade) {
		if (!agentRouterClient.isModelBanned(candidate)) {
			unique.add(candidate);
		}
	}
	return unique.size > 0 ? [...unique] : baseCascade[0] ? [baseCascade[0]] : [];
}

/**
 * Sends a structured JSON request through OmniLlmGateway + clinicalModelRouter,
 * enforcing the 152-FZ Zero-PII payload check BEFORE any gateway invocation.
 */
export async function requestLlmJson<T>(
	request: LlmRequest<T>,
): Promise<LlmResponse<T>> {
	const activePrivacy = getActiveAiPrivacyContext();
	if (activePrivacy?.privacyMode === "rf_only" || activePrivacy?.privacyMode === "disabled") {
		return {
			ok: false,
			value: null,
			rawText: "",
			model: activePrivacy.privacyMode === "rf_only" ? "rf_local_only" : "disabled",
			error:
				activePrivacy.privacyMode === "rf_only"
					? "AI_PRIVACY_RF_ONLY_BLOCKED: в режиме «только РФ» зарубежные облачные модели для переноса отключены (используются локальные словари и уточняющие вопросы)."
					: "AI_PRIVACY_DISABLED: облачный ассистент отключён политикой клиники.",
		};
	}

	const level: LlmPrivacyBarrierLevel = request.level ?? "level1_schema";
	const tier = request.tier ?? "smart";
	const timeoutMs = request.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
	const cascade = buildModelCascade(tier);
	const primaryModel = cascade[0] ?? resolveDefaultGeminiModel();

	// Fail-closed 152-FZ Zero-PII barrier BEFORE calling gateway or checking cache.
	let privacyAudit: LlmPrivacyBarrierAudit;
	try {
		privacyAudit = assertZeroPiiInLlmPayload({
			level,
			payload: {
				system: request.systemPrompt,
				user: request.userPrompt,
			},
			knownPiiWatchlist: request.knownPiiWatchlist,
			maskedColumnCount: request.maskedColumnCount,
			dictionaryBatchSize: request.dictionaryBatchSize,
			modelUsed: primaryModel,
		});
	} catch (err) {
		if (err instanceof PiiLeakPreventionError) {
			logger.warn(
				{ err: safeLogError(err), level, leakedCount: err.leakedCount },
				"Blocked migration LLM payload due to 152-FZ Zero-PII policy",
			);
		}
		return {
			ok: false,
			value: null,
			rawText: "",
			model: primaryModel,
			error: err instanceof Error ? err.message : String(err),
		};
	}

	if (
		!isLlmAvailable({
			apiKey: request.apiKey,
			gateway: request.gateway,
		})
	) {
		return {
			ok: false,
			value: null,
			rawText: "",
			model: primaryModel,
			error: "Сервис распознавания схем не настроен (не заданы ключи провайдера).",
			privacyAudit,
		};
	}

	const cacheKey = `${level}::${tier}::${request.systemPrompt}::${request.userPrompt}`;
	if (request.useCache && !request.gateway) {
		const cached = responseCache.get(cacheKey);
		if (cached && cached.ok && cached.value !== null) {
			const reparsed = request.schema.safeParse(cached.value);
			if (reparsed.success) {
				return {
					ok: true,
					value: reparsed.data,
					rawText: cached.rawText,
					model: cached.model,
					error: null,
					privacyAudit,
				};
			}
		}
	}

	const activeGateway: MigrationLlmGatewayAdapter =
		request.gateway ?? omniLlmGateway;
	const messages: GatewayChatMessage[] = [
		{ role: "system", content: request.systemPrompt },
		{ role: "user", content: request.userPrompt },
	];

	let lastError: string | null = null;
	for (const modelId of cascade.slice(0, 3)) {
		const { signal, cleanup: cleanupAbort } = combineAbortSignals(timeoutMs);
		try {
			const result = await activeGateway.generateStructuredJson(
				request.schema,
				messages,
				{
					system: request.systemPrompt,
					modelId,
					model: modelId,
					temperature: 0,
					maxTokens: request.maxTokens ?? (tier === "smart" ? 2048 : 1024),
					responseFormat: { type: "json_object" },
					timeoutMs,
					signal,
					...(request.apiKey ? { apiKey: request.apiKey } : {}),
					...(request.baseUrl ? { baseUrl: request.baseUrl } : {}),
				},
			);

			const cleanedRaw = stripReasoning(result.rawText ?? "");
			const parsed = request.schema.safeParse(result.data);
			if (parsed.success) {
				const response: LlmResponse<T> = {
					ok: true,
					value: parsed.data,
					rawText: cleanedRaw,
					model: modelId,
					error: null,
					privacyAudit: {
						...privacyAudit,
						modelUsed: modelId,
					},
				};
				if (request.useCache && !request.gateway) {
					responseCache.set(cacheKey, response);
				}
				return response;
			}
			lastError = `LLM JSON schema mismatch: ${parsed.error.message}`;
		} catch (err) {
			lastError = err instanceof Error ? err.message : String(err);
			logger.warn(
				{ err: safeLogError(err), modelId, level },
				"Migration LLM cascade attempt failed; trying next model or fallback",
			);
			if (
				!request.gateway &&
				err instanceof Error &&
				(err.name === "TimeoutError" || err.name === "AbortError")
			) {
				break;
			}
		} finally {
			cleanupAbort();
		}
	}

	return {
		ok: false,
		value: null,
		rawText: "",
		model: primaryModel,
		error: lastError ?? "Все модели ассистента временно недоступны.",
		privacyAudit,
	};
}

export function clearMigrationLlmCache(): void {
	responseCache.clear();
}
