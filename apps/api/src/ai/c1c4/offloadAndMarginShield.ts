import {
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	pruneToolResultToBudget,
} from "@dental/shared";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { aiUsageLedger } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	agentRouterClient,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
} from "../agentRouterClient.js";
import { resolveSealedAiGatewayRoute } from "../modelManifestV2.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
	estimateAiCostKopecks,
	isRfOrLocalAiTarget,
	isValidPrivacyOrgUuid,
	recordAiUsage,
	resolveClinicAiPrivacyPolicy,
	withAiOutboundGuard,
} from "../privacy/index.js";

const logger = createApiLogger("offloadAndMarginShield");

const DEFAULT_OFFLOAD_TIMEOUT_MS = 15_000;
const MAX_OFFLOAD_INPUT_CHARS = 60_000;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const OFFLOAD_COMPRESSION_SYSTEM_PROMPT = [
	"Ты клинический ассистент сжатия контекста DENTE CRM.",
	"Задача: кратко и точно сжать переданный рабочий материал по указанной теме без галлюцинаций и домыслов.",
	"Строгие правила:",
	"1. Сохраняй все клинические факты, номера зубов FDI, диагнозы, даты, суммы и количественные показатели без искажений.",
	"2. Сохраняй маркеры обезличивания вида [ФИО_1], [ТЕЛ_1], [ДР_1], [СНИЛС_1], [EMAIL_1], [АДРЕС_1] строго дословно, не изменяя их.",
	"3. Не добавляй вступлений, вежливости и технических метакомментариев — выдай сразу структурированную выжимку.",
].join("\n");

export interface OffloadResearchLlmClient {
	createChatCompletion(
		params: AgentRouterChatParams,
	): Promise<AgentRouterChatResponse>;
}

export interface OffloadResearchDeps {
	readonly llmClient?: OffloadResearchLlmClient | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface OffloadResearchInput {
	organizationId: string;
	userId?: string | undefined;
	topic: string;
	rawContext: string;
	maxSummaryTokens?: number | undefined;
	knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	signal?: AbortSignal | undefined;
}

export interface OffloadResearchResult {
	ok: boolean;
	model: string;
	provider: string;
	mode: "lite_model" | "offline_extractive_summary";
	summaryText: string;
	estimatedTokens: number;
	truncated: boolean;
	promptTokens: number;
	completionTokens: number;
	costKopecks: number;
	costKopecksExact: string;
	fallbackReason?: string | undefined;
}

export interface AiUsageBucketSummaryRow {
	costBucket: string;
	requestsCount: number;
	promptTokens: number;
	completionTokens: number;
	/** Safe integer kopecks (clamped to Number.MAX_SAFE_INTEGER) for legacy JSON DTO compatibility. */
	costKopecks: number;
	/** Lossless exact decimal string from BigInt (0n) aggregation (zero float drift). */
	costKopecksExact: string;
	/** Lossless exact decimal string for promptTokens. */
	promptTokensExact: string;
	/** Lossless exact decimal string for completionTokens. */
	completionTokensExact: string;
}

export interface AiMarginShieldSummary {
	sinceDays: number;
	buckets: AiUsageBucketSummaryRow[];
	totalRequestsCount: number;
	totalPromptTokensExact: string;
	totalCompletionTokensExact: string;
	totalCostKopecks: number;
	totalCostKopecksExact: string;
	budgetLimitKopecksExact?: string | undefined;
	withinBudget: boolean;
}

function parsePgBigInt(
	raw: string | number | bigint | null | undefined,
): bigint {
	if (typeof raw === "bigint") return raw;
	if (typeof raw === "number") {
		return Number.isFinite(raw) ? BigInt(Math.trunc(raw)) : 0n;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (/^-?\d+$/.test(trimmed)) {
			return BigInt(trimmed);
		}
	}
	return 0n;
}

function clampBigIntToSafeNonNegativeInt(value: bigint): number {
	if (value <= 0n) return 0;
	if (value >= MAX_SAFE_BIGINT) return Number.MAX_SAFE_INTEGER;
	return Number(value);
}

function classifyOffloadFallbackReason(err: unknown): string {
	if (err instanceof AiPrivacyBlockedError) return err.code;
	if (err instanceof AiQuotaExceededError) return "quota_exceeded";
	if (err instanceof AiByokKeyRequiredError) return "byok_key_required";
	if (err instanceof Error) {
		const msg = err.message.toLowerCase();
		if (err.name === "AbortError" || msg.includes("aborted") || msg.includes("timed out")) {
			return "llm_timeout";
		}
		if (msg.includes("503") || msg.includes("502") || msg.includes("500")) {
			return "llm_upstream_5xx";
		}
		if (msg.includes("exhausted all keys") || msg.includes("no api key")) {
			return "llm_keys_unavailable";
		}
		if (msg.includes("empty offload summary")) {
			return "llm_empty_response";
		}
	}
	return "llm_unavailable";
}

function buildExtractiveBriefSummary(
	topic: string,
	contextText: string,
	maxTokens: number,
): { summaryText: string; estimatedTokens: number; truncated: boolean } {
	const lines = contextText
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0);
	const keyLines = lines.slice(0, 12);
	const combined = `Сводка (${topic}):\n${keyLines.join("\n")}`;
	const pruned = pruneToolResultToBudget(combined, maxTokens);
	return {
		summaryText: pruned.prunedText,
		estimatedTokens: pruned.estimatedTokens,
		truncated: pruned.truncated,
	};
}

function buildOfflineFallbackResult(params: {
	topic: string;
	contextText: string;
	maxSummaryTokens: number;
	model: string;
	provider: string;
	fallbackReason: string;
	restoreText?: ((text: string) => string) | undefined;
}): OffloadResearchResult {
	const extractive = buildExtractiveBriefSummary(
		params.topic,
		params.contextText,
		params.maxSummaryTokens,
	);
	return {
		ok: true,
		model: params.model,
		provider: params.provider,
		mode: "offline_extractive_summary",
		summaryText: params.restoreText
			? params.restoreText(extractive.summaryText)
			: extractive.summaryText,
		estimatedTokens: extractive.estimatedTokens,
		truncated: extractive.truncated,
		promptTokens: 0,
		completionTokens: 0,
		costKopecks: 0,
		costKopecksExact: "0",
		fallbackReason: params.fallbackReason,
	};
}

/**
 * Делегирует сжатие большого исследовательского контекста дешёвой Lite-модели по ModelManifestV2
 * через `agentRouterClient` строго ВНЕ PG-транзакции, с 152-ФЗ санитизацией, атомарной бронью
 * и гарантированным освобождением квоты при обрыве/503.
 */
export async function offloadResearchTask(
	input: OffloadResearchInput,
	deps?: OffloadResearchDeps,
): Promise<OffloadResearchResult> {
	if (!input.organizationId || !isValidPrivacyOrgUuid(input.organizationId)) {
		throw new AiQuotaOrganizationRequiredError();
	}

	const maxSummaryTokens = Math.min(
		Math.max(input.maxSummaryTokens ?? C1C4_SEMANTIC_PRUNER_MAX_TOKENS, 64),
		C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	);
	const timeoutMs = Math.max(1_000, deps?.timeoutMs ?? DEFAULT_OFFLOAD_TIMEOUT_MS);

	// Step 0: Short READ ONLY TX to resolve 152-FZ privacy policy; closed before any route/LLM work.
	const policy = await resolveClinicAiPrivacyPolicy(input.organizationId);
	if (policy.privacyMode === "disabled") {
		return buildOfflineFallbackResult({
			topic: input.topic,
			contextText: input.rawContext,
			maxSummaryTokens,
			model: "offline_extractive",
			provider: "local",
			fallbackReason: "privacy_disabled",
		});
	}

	let route: ReturnType<typeof resolveSealedAiGatewayRoute>;
	try {
		route = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: policy.privacyMode,
			routingMode: policy.routingMode,
		});
	} catch (err: unknown) {
		if (
			err instanceof AiPrivacyBlockedError ||
			err instanceof AiByokKeyRequiredError
		) {
			const fallbackReason = classifyOffloadFallbackReason(err);
			logger.warn(
				{
					err: safeLogError(err),
					organizationId: input.organizationId,
					privacyMode: policy.privacyMode,
					fallbackReason,
				},
				"[offloadAndMarginShield] Sealed AI route blocked by policy, using offline extractive summary",
			);
			return buildOfflineFallbackResult({
				topic: input.topic,
				contextText: input.rawContext,
				maxSummaryTokens,
				model: "offline_extractive",
				provider: "local",
				fallbackReason,
			});
		}
		throw err;
	}

	if (!route.model) {
		logger.warn(
			{
				organizationId: input.organizationId,
				provider: route.provider,
				privacyMode: policy.privacyMode,
			},
			"[offloadAndMarginShield] No active model available in manifest slot, using offline extractive summary",
		);
		return buildOfflineFallbackResult({
			topic: input.topic,
			contextText: input.rawContext,
			maxSummaryTokens,
			model: "offline_extractive",
			provider: "local",
			fallbackReason: "model_unavailable",
		});
	}

	if (
		policy.privacyMode === "rf_only" &&
		!isRfOrLocalAiTarget(route.provider, route.baseUrl)
	) {
		logger.warn(
			{
				organizationId: input.organizationId,
				provider: route.provider,
				privacyMode: policy.privacyMode,
			},
			"[offloadAndMarginShield] Non-RF target blocked under rf_only policy before quota reservation",
		);
		return buildOfflineFallbackResult({
			topic: input.topic,
			contextText: input.rawContext,
			maxSummaryTokens,
			model: route.model,
			provider: route.provider,
			fallbackReason: "AI_PRIVACY_RF_ONLY_BLOCKED",
		});
	}

	const boundedRawContext = input.rawContext.slice(0, MAX_OFFLOAD_INPUT_CHARS);
	const estimatedRequestedTokens = Math.max(
		256,
		Math.ceil((input.topic.length + boundedRawContext.length) / 3) + maxSummaryTokens,
	);
	const llmClient: OffloadResearchLlmClient = deps?.llmClient ?? agentRouterClient;

	// Step 1: Short PG TX via withAiOutboundGuard (152-FZ assert + atomic quota reservation).
	// The TX commits and closes strictly BEFORE the callback executes network I/O.
	try {
		return await withAiOutboundGuard(
			{
				organizationId: input.organizationId,
				userId: input.userId,
				provider: route.provider,
				model: route.model,
				baseUrl: route.baseUrl,
				feature: "subagent_offload",
				privacyModeOverride: policy.privacyMode,
				isByok: route.isByok,
				estimatedRequestedTokens,
				reserve: true,
				knownPiiNames: input.knownPiiNames,
			},
			async (guard) => {
				const sanitizedTopic = guard.session.sanitizeText(input.topic);
				const sanitizedContext = guard.session.sanitizeText(boundedRawContext);

				const abortController = new AbortController();
				const onExternalAbort = (): void => {
					abortController.abort();
				};
				if (input.signal) {
					if (input.signal.aborted) {
						abortController.abort();
					} else {
						input.signal.addEventListener("abort", onExternalAbort, { once: true });
					}
				}
				const timeoutHandle = setTimeout(() => {
					abortController.abort();
				}, timeoutMs);
				timeoutHandle.unref?.();

				const startedAt = Date.now();
				let usageCommitted = false;

				try {
					// Step 2: Real LLM call strictly OUTSIDE any PG transaction, with 152-FZ sanitized text.
					const completion = await llmClient.createChatCompletion({
						organizationId: input.organizationId,
						userId: input.userId,
						model: route.model,
						provider: route.provider,
						...(route.baseUrl !== undefined ? { baseUrl: route.baseUrl } : {}),
						enforceSealedRelay: !route.isByok,
						manifestSlot: "chairside_fast",
						privacyMode: guard.policy.privacyMode,
						isByok: route.isByok,
						feature: "subagent_offload",
						routingTier: "chairside_fast",
						costBucket: "subagent_offload",
						temperature: 0.1,
						max_tokens: maxSummaryTokens,
						timeoutMs,
						signal: abortController.signal,
						preparedGuard: guard,
						skipUsageAccounting: true,
						messages: [
							{
								role: "system",
								content: OFFLOAD_COMPRESSION_SYSTEM_PROMPT,
							},
							{
								role: "user",
								content: `Тема: ${sanitizedTopic}\nЛимит выжимки: не более ${maxSummaryTokens} токенов.\n\nМатериал для сжатия:\n${sanitizedContext}`,
							},
						],
					});

					const rawLlmContent = completion.choices?.[0]?.message?.content?.trim() ?? "";
					if (!rawLlmContent) {
						throw new Error("LLM returned empty offload summary");
					}

					const restoredSummary = guard.session.restoreText(rawLlmContent);
					const pruned = pruneToolResultToBudget(restoredSummary, maxSummaryTokens);
					const resolvedModel = completion.model || route.model;
					const promptTokens = Math.max(
						1,
						completion.usage?.prompt_tokens ??
							Math.ceil((sanitizedTopic.length + sanitizedContext.length) / 4),
					);
					const completionTokens = Math.max(
						1,
						completion.usage?.completion_tokens ??
							Math.max(1, pruned.estimatedTokens),
					);
					const estimatedCostKopecks = estimateAiCostKopecks({
						promptTokens,
						completionTokens,
						model: resolvedModel,
						provider: route.provider,
					});
					const costKopecksBig = BigInt(estimatedCostKopecks);
					const latencyMs = Math.max(1, Date.now() - startedAt);

					// Step 3: Short PG Write TX to finalize real usage & replace the reservation row in-place.
					await recordAiUsage({
						organizationId: input.organizationId,
						userId: input.userId,
						provider: route.provider,
						model: resolvedModel,
						feature: "subagent_offload",
						privacyMode: guard.policy.privacyMode,
						isByok: route.isByok,
						promptTokens,
						completionTokens,
						estimatedCostKopecks,
						latencyMs,
						routingTier: "chairside_fast",
						costBucket: "subagent_offload",
						reservationId: guard.quota.reservationId,
					});
					usageCommitted = true;

					return {
						ok: true,
						model: resolvedModel,
						provider: route.provider,
						mode: "lite_model",
						summaryText: pruned.prunedText,
						estimatedTokens: pruned.estimatedTokens,
						truncated: pruned.truncated,
						promptTokens,
						completionTokens,
						costKopecks: clampBigIntToSafeNonNegativeInt(costKopecksBig),
						costKopecksExact: costKopecksBig.toString(),
					};
				} catch (err: unknown) {
					// Step 4: Guaranteed reservation release + explicit warning log + honest offline fallback.
					const fallbackReason = classifyOffloadFallbackReason(err);
					logger.warn(
						{
							err: safeLogError(err),
							organizationId: input.organizationId,
							provider: route.provider,
							model: route.model,
							fallbackReason,
						},
						"[offloadAndMarginShield] Lite LLM offload failed; releasing quota reservation and falling back to offline extractive summary",
					);
					await guard.releaseReservation();
					return buildOfflineFallbackResult({
						topic: sanitizedTopic,
						contextText: sanitizedContext,
						maxSummaryTokens,
						model: route.model,
						provider: route.provider,
						fallbackReason,
						restoreText: (text) => guard.session.restoreText(text),
					});
				} finally {
					clearTimeout(timeoutHandle);
					input.signal?.removeEventListener("abort", onExternalAbort);
					if (!usageCommitted) {
						await guard.releaseReservation();
					}
				}
			},
		);
	} catch (err: unknown) {
		if (
			err instanceof AiPrivacyBlockedError ||
			err instanceof AiQuotaExceededError ||
			err instanceof AiByokKeyRequiredError
		) {
			const fallbackReason = classifyOffloadFallbackReason(err);
			logger.warn(
				{
					err: safeLogError(err),
					organizationId: input.organizationId,
					provider: route.provider,
					model: route.model,
					fallbackReason,
				},
				"[offloadAndMarginShield] Outbound AI guard declined offload; returning honest offline extractive summary",
			);
			return buildOfflineFallbackResult({
				topic: input.topic,
				contextText: boundedRawContext,
				maxSummaryTokens,
				model: route.model,
				provider: route.provider,
				fallbackReason,
			});
		}
		throw err;
	}
}

export async function getAiUsageBucketSummary(input: {
	organizationId: string;
	sinceDays?: number | undefined;
	tx?: TenantDb | undefined;
}): Promise<AiUsageBucketSummaryRow[]> {
	const days = Math.min(Math.max(input.sinceDays ?? 30, 1), 365);
	const sinceDate = new Date(Date.now() - days * 86_400_000);
	const run = async (tx: TenantDb): Promise<AiUsageBucketSummaryRow[]> => {
		const rows = await tx
			.select({
				costBucket: aiUsageLedger.costBucket,
				requestsCount: sql<number>`count(*)::int`,
				promptTokens: sql<string>`coalesce(sum(${aiUsageLedger.promptTokens}), 0)::text`,
				completionTokens: sql<string>`coalesce(sum(${aiUsageLedger.completionTokens}), 0)::text`,
				costKopecks: sql<string>`coalesce(sum(${aiUsageLedger.estimatedCostKopecks}), 0)::text`,
			})
			.from(aiUsageLedger)
			.where(
				and(
					eq(aiUsageLedger.organizationId, input.organizationId),
					ne(aiUsageLedger.feature, "__quota_reservation__"),
					gte(aiUsageLedger.createdAt, sinceDate),
				),
			)
			.groupBy(aiUsageLedger.costBucket);

		return rows.map((r) => {
			const promptTokensBig = parsePgBigInt(r.promptTokens);
			const completionTokensBig = parsePgBigInt(r.completionTokens);
			const costKopecksBig = parsePgBigInt(r.costKopecks);
			return {
				costBucket: r.costBucket,
				requestsCount: r.requestsCount,
				promptTokens: clampBigIntToSafeNonNegativeInt(promptTokensBig),
				completionTokens: clampBigIntToSafeNonNegativeInt(completionTokensBig),
				costKopecks: clampBigIntToSafeNonNegativeInt(costKopecksBig),
				costKopecksExact: costKopecksBig.toString(),
				promptTokensExact: promptTokensBig.toString(),
				completionTokensExact: completionTokensBig.toString(),
			};
		});
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

/**
 * Margin-shield aggregator across all AI usage buckets using pure BigInt (`0n`) arithmetic
 * without IEEE-754 float drift, returning a JSON-serializable summary contract.
 */
export async function checkAiMarginShield(input: {
	organizationId: string;
	sinceDays?: number | undefined;
	budgetLimitKopecks?: bigint | undefined;
	tx?: TenantDb | undefined;
}): Promise<AiMarginShieldSummary> {
	const days = Math.min(Math.max(input.sinceDays ?? 30, 1), 365);
	const buckets = await getAiUsageBucketSummary({
		organizationId: input.organizationId,
		sinceDays: days,
		tx: input.tx,
	});

	let totalRequestsCount = 0;
	let totalPromptTokensBig = 0n;
	let totalCompletionTokensBig = 0n;
	let totalCostKopecksBig = 0n;

	for (const bucket of buckets) {
		totalRequestsCount += bucket.requestsCount;
		totalPromptTokensBig += parsePgBigInt(bucket.promptTokensExact);
		totalCompletionTokensBig += parsePgBigInt(bucket.completionTokensExact);
		totalCostKopecksBig += parsePgBigInt(bucket.costKopecksExact);
	}

	const withinBudget =
		input.budgetLimitKopecks === undefined
			? true
			: totalCostKopecksBig <= input.budgetLimitKopecks;

	return {
		sinceDays: days,
		buckets,
		totalRequestsCount,
		totalPromptTokensExact: totalPromptTokensBig.toString(),
		totalCompletionTokensExact: totalCompletionTokensBig.toString(),
		totalCostKopecks: clampBigIntToSafeNonNegativeInt(totalCostKopecksBig),
		totalCostKopecksExact: totalCostKopecksBig.toString(),
		...(input.budgetLimitKopecks !== undefined
			? { budgetLimitKopecksExact: input.budgetLimitKopecks.toString() }
			: {}),
		withinBudget,
	};
}
