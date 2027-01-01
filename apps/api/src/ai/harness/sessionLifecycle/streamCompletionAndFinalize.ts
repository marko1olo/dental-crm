/**
 * streamCompletionAndFinalize.ts — Streaming/non-streaming model call with DSML & turn-summary
 * guards, token/cache usage telemetry, abort handling, and final text/grounding emission.
 */

import { type AgentTurnSummary, sanitizeClinicalAiOutput, stripReasoning } from "@dental/shared";
import {
	type AgentRouterChatMessage,
	type AgentRouterChatResponse,
	type AgentRouterClient,
	computePromptCacheHitPct,
} from "../../agentRouterClient.js";
import {
	computeContextFillPct,
	estimateConversationTokens,
	estimateTextTokens,
	type resolveEffectiveContextBudget,
} from "../../tokenCounter.js";
import type { AgentHarnessResult } from "../harnessTypes.js";
import { StreamingDsmlLeakGuard } from "../resilience/index.js";
import { verifyAnswerGrounding } from "../stepOutcomeBuilder.js";
import {
	StreamingTurnSummaryFilter,
	extractTurnSummaryFromText,
	mergeTurnSummaryWithOutcomes,
	restoreTurnSummaryText,
} from "../turnSummaryExtractor.js";
import {
	type DeterministicReportReason,
	buildDeterministicActionReport,
	hasRecordedUndoableMutation,
} from "./toolClassificationAndReporting.js";
import { createStreamCleanDeltaEmitter } from "./privacyAndContextSupport.js";
import type { HarnessLoopState } from "./sessionInit.js";

export function emitAndResolveTurnSummary(
	state: HarnessLoopState,
	llmSummaryCandidate: AgentTurnSummary | null,
): AgentTurnSummary | undefined {
	const rawMerged = mergeTurnSummaryWithOutcomes(
		llmSummaryCandidate,
		state.recordedStepOutcomes,
		state.recordedToolCalls.length,
	);
	if (!rawMerged) return undefined;
	const { privacySession } = state;
	const resolved = privacySession
		? restoreTurnSummaryText(rawMerged, (t) => privacySession.restoreText(t))
		: rawMerged;
	state.emitHarnessEvent?.({
		type: "turn_summary",
		summary: rawMerged,
	});
	return resolved;
}

export function buildAbortedHarnessResult(state: HarnessLoopState): AgentHarnessResult {
	const reportText =
		state.finalResponseText.trim() ||
		(state.recordedToolCalls.length > 0
			? buildDeterministicActionReport(state.recordedToolCalls, {
					reason: "aborted",
					iterations: state.iteration,
					maxIterations: state.maxIterations,
					clinicTimezone: state.effectiveClinicTimezone,
					locale: state.effectiveToolContext.responseLocale,
				})
			: "");
	state.params.onEvent?.({
		type: "error",
		error: "Запрос был прерван клиентом (Connection aborted)",
		code: "ABORTED",
	});
	return {
		text: reportText,
		toolCalls: state.recordedToolCalls,
		iterations: state.iteration,
		undoBatchId: state.effectiveUndoBatchId,
		aborted: true,
		compacted: state.hasCompacted,
		summary: state.currentSummary || undefined,
		tokenUsage: state.lastRecordedUsage,
		plan: state.activePlan,
	};
}

export interface GuardedCompletionResult {
	readonly completion: AgentRouterChatResponse;
	readonly streamDsmlLeaked: boolean;
	readonly turnExtractedSummary: AgentTurnSummary | null;
}

export async function executeCompletionWithGuards(
	state: HarnessLoopState,
	commonChatParams: Parameters<AgentRouterClient["createChatCompletion"]>[0],
	isStreamingRequested: boolean,
	onTokenEmitted: () => void,
): Promise<GuardedCompletionResult> {
	let completion: AgentRouterChatResponse;
	let streamDsmlLeaked = false;
	let turnExtractedSummary: AgentTurnSummary | null = null;

	const { emitCleanDelta, flushPendingTail } = createStreamCleanDeltaEmitter(
		state.privacySession,
		state.params.onEvent,
		state.emitHarnessEvent,
		onTokenEmitted,
	);

	const turnSummaryFilter = new StreamingTurnSummaryFilter({
		onCleanDelta: emitCleanDelta,
		onSummaryExtracted: (summary) => {
			turnExtractedSummary = summary;
			state.latestLlmTurnSummary = summary;
		},
	});

	const dsmlGuard = new StreamingDsmlLeakGuard({
		onCleanDelta: (cleanChunk) => {
			turnSummaryFilter.feed(cleanChunk);
		},
		onLeakDetected: () => {
			streamDsmlLeaked = true;
		},
	});

	if (isStreamingRequested) {
		completion = await state.client.createStreamingChatCompletion(
			commonChatParams,
			{
				onChunk: (chunk) => {
					dsmlGuard.feed(chunk);
				},
				onReasoningChunk: (reasoningChunk) => {
					state.emitHarnessEvent?.({ type: "reasoning", text: reasoningChunk });
				},
			},
		);
		dsmlGuard.flush();
		turnSummaryFilter.flush();
		flushPendingTail();
	} else {
		completion = await state.client.createChatCompletion(commonChatParams);
		const reasoning = completion.choices[0]?.message?.reasoning_content;
		if (reasoning) {
			state.emitHarnessEvent?.({ type: "reasoning", text: reasoning });
		}
	}

	return { completion, streamDsmlLeaked, turnExtractedSummary };
}

export function accumulateCompletionTokenUsage(
	state: HarnessLoopState,
	completion: AgentRouterChatResponse,
	choiceContent: string | null | undefined,
	sanitizedHistory: readonly AgentRouterChatMessage[],
	turnBudget: ReturnType<typeof resolveEffectiveContextBudget>,
): void {
	const estimatedTurnPromptTokens =
		estimateConversationTokens([...sanitizedHistory]) + state.frozenToolsTokenOverhead;
	if (completion.usage) {
		const hasHitField =
			typeof completion.usage.prompt_cache_hit_tokens === "number" &&
			Number.isFinite(completion.usage.prompt_cache_hit_tokens);
		const hasDetailsCachedField =
			typeof completion.usage.prompt_tokens_details?.cached_tokens === "number" &&
			Number.isFinite(completion.usage.prompt_tokens_details.cached_tokens);
		if (hasHitField || hasDetailsCachedField) {
			state.sawProviderCacheTelemetry = true;
		}
		const rawCachedTokens = hasHitField
			? completion.usage.prompt_cache_hit_tokens ?? 0
			: hasDetailsCachedField
				? completion.usage.prompt_tokens_details?.cached_tokens ?? 0
				: 0;
		const turnPromptTokens = Math.max(0, Math.trunc(completion.usage.prompt_tokens));
		const turnCompletionTokens = Math.max(0, Math.trunc(completion.usage.completion_tokens));
		const turnCachedTokens = Math.min(
			turnPromptTokens,
			Math.max(0, Math.trunc(rawCachedTokens)),
		);
		state.cumulativePromptTokens += turnPromptTokens;
		state.cumulativeCompletionTokens += turnCompletionTokens;
		state.cumulativeCachedPromptTokens += turnCachedTokens;
		state.lastTurnPromptTokens = turnPromptTokens;
	} else {
		const compEst = estimateTextTokens(choiceContent || "");
		state.cumulativePromptTokens += estimatedTurnPromptTokens;
		state.cumulativeCompletionTokens += compEst;
		state.lastTurnPromptTokens = estimatedTurnPromptTokens;
	}
	const cumulativeTotalTokens = state.cumulativePromptTokens + state.cumulativeCompletionTokens;
	const contextFillPct = computeContextFillPct(
		state.lastTurnPromptTokens,
		turnBudget.workingContextBudget,
	);
	const cacheHitPct = state.sawProviderCacheTelemetry
		? computePromptCacheHitPct(state.cumulativePromptTokens, state.cumulativeCachedPromptTokens)
		: null;
	state.lastRecordedUsage = {
		promptTokens: state.cumulativePromptTokens,
		completionTokens: state.cumulativeCompletionTokens,
		totalTokens: cumulativeTotalTokens,
		...(state.cumulativeCachedPromptTokens > 0
			? { cachedPromptTokens: state.cumulativeCachedPromptTokens }
			: {}),
		...(cacheHitPct !== null ? { cacheHitPct } : {}),
		estimatedPromptTokens: estimatedTurnPromptTokens,
		lastTurnPromptTokens: state.lastTurnPromptTokens,
		workingContextBudgetTokens: turnBudget.workingContextBudget,
		contextFillPct,
		...(state.lastCompactionTier ? { compactionTier: state.lastCompactionTier } : {}),
	};
}

export function finalizeWithoutToolCalls(
	state: HarnessLoopState,
	options: {
		readonly content: string | null | undefined;
		readonly rawFinishReason: string;
		readonly dsmlLeakCheck: { readonly leaked: boolean; readonly cleanPrefix: string };
		readonly isMalformedNativeTool: boolean;
		readonly turnExtractedSummary: AgentTurnSummary | null;
		readonly streamEmittedTokens: boolean;
	},
): { readonly kind: "retry" } | { readonly kind: "done"; readonly result: AgentHarnessResult } {
	const { content, rawFinishReason, dsmlLeakCheck, isMalformedNativeTool, turnExtractedSummary, streamEmittedTokens } = options;

	if (rawFinishReason === "length" && !state.lengthRetried) {
		state.lengthRetried = true;
		state.iteration = Math.max(0, state.iteration - 1);
		if (content && content.trim()) {
			state.history.push({ role: "assistant", content });
			if (streamEmittedTokens && !/\s$/u.test(content)) {
				const separator = /[.!?:;…]$/u.test(content) ? "\n\n" : " ";
				state.emitHarnessEvent?.({ type: "token", text: separator });
			}
		}
		state.history.push({
			role: "user",
			content: "Продолжи и кратко заверши ответ по сути без повторов уже написанного текста.",
		});
		return { kind: "retry" };
	}

	const cleanRawContent = dsmlLeakCheck.leaked
		? dsmlLeakCheck.cleanPrefix
		: content || "";
	const extractedFinal = extractTurnSummaryFromText(cleanRawContent);
	const resolvedLlmSummary =
		turnExtractedSummary ?? extractedFinal.summary ?? state.latestLlmTurnSummary;
	const restoredContent = state.privacySession
		? state.privacySession.restoreText(extractedFinal.cleanText)
		: extractedFinal.cleanText;
	let candidateText = sanitizeClinicalAiOutput(stripReasoning(restoredContent));

	if (!candidateText.trim() && state.recordedToolCalls.length > 0) {
		const reportReason: DeterministicReportReason = isMalformedNativeTool
			? "malformed_native_tool_call"
			: rawFinishReason === "length"
				? "length_truncated"
				: "empty_text";
		candidateText = buildDeterministicActionReport(state.recordedToolCalls, {
			reason: reportReason,
			iterations: state.iteration,
			maxIterations: state.maxIterations,
			clinicTimezone: state.effectiveClinicTimezone,
			locale: state.effectiveToolContext.responseLocale,
		});
	} else if (isMalformedNativeTool && candidateText.trim()) {
		candidateText = `${candidateText}\n\nПримечание: часть ответа модели была отброшена из-за сбоя разметки инструмента.`;
	} else if (rawFinishReason === "length" && candidateText.trim()) {
		candidateText = `${candidateText}\n\nПримечание: ответ был сокращён по лимиту длины — уточните вопрос, чтобы получить продолжение.`;
	} else if (isMalformedNativeTool && !candidateText.trim()) {
		candidateText = buildDeterministicActionReport(state.recordedToolCalls, {
			reason: "malformed_native_tool_call",
			iterations: state.iteration,
			maxIterations: state.maxIterations,
			clinicTimezone: state.effectiveClinicTimezone,
			locale: state.effectiveToolContext.responseLocale,
		});
	}

	state.finalResponseText = candidateText;
	if (state.recordedToolCalls.length > 0 && state.finalResponseText.trim()) {
		const grounding = verifyAnswerGrounding(
			state.finalResponseText,
			state.recordedToolCalls,
			state.effectiveClinicTimezone,
		);
		if (!grounding.grounded && grounding.correctionSuffixRu) {
			state.finalResponseText = `${state.finalResponseText}\n\n${grounding.correctionSuffixRu}`;
			if (streamEmittedTokens) {
				state.emitHarnessEvent?.({
					type: "token",
					text: `\n\n${grounding.correctionSuffixRu}`,
				});
			}
		}
	}
	if (state.finalResponseText && !streamEmittedTokens) {
		state.emitHarnessEvent?.({ type: "token", text: state.finalResponseText });
	}
	const finalTurnSummary = emitAndResolveTurnSummary(state, resolvedLlmSummary);
	const undoBatchForDone = hasRecordedUndoableMutation(state.recordedToolCalls)
		? state.effectiveUndoBatchId
		: undefined;
	state.emitHarnessEvent?.({
		type: "done",
		text: state.finalResponseText,
		toolCallsCount: state.recordedToolCalls.length,
		iterations: state.iteration,
		tokenUsage: state.lastRecordedUsage,
		compacted: state.hasCompacted,
		...(state.lastCompactionTier ? { compactionTier: state.lastCompactionTier } : {}),
		plan: state.activePlan,
		...(finalTurnSummary ? { turnSummary: finalTurnSummary } : {}),
		...(undoBatchForDone ? { undoBatchId: undoBatchForDone } : {}),
	});
	return {
		kind: "done",
		result: {
			text: state.finalResponseText,
			toolCalls: state.recordedToolCalls,
			iterations: state.iteration,
			undoBatchId: state.effectiveUndoBatchId,
			compacted: state.hasCompacted,
			...(state.lastCompactionTier ? { compactionTier: state.lastCompactionTier } : {}),
			summary: state.currentSummary || undefined,
			...(finalTurnSummary ? { turnSummary: finalTurnSummary } : {}),
			tokenUsage: state.lastRecordedUsage,
			plan: state.activePlan,
			...(state.suggestedCrmDomains ? { suggestedCrmDomains: state.suggestedCrmDomains } : {}),
		},
	};
}

export function finalizeAfterMaxOrBreak(state: HarnessLoopState): AgentHarnessResult {
	const restoredLoopText = state.privacySession
		? state.privacySession.restoreText(state.finalResponseText)
		: state.finalResponseText;
	state.finalResponseText = sanitizeClinicalAiOutput(stripReasoning(restoredLoopText));
	if (!state.finalResponseText.trim() && state.recordedToolCalls.length > 0) {
		state.finalResponseText = buildDeterministicActionReport(state.recordedToolCalls, {
			reason: state.finishReasonFallback ?? "empty_text",
			iterations: state.iteration,
			maxIterations: state.maxIterations,
			clinicTimezone: state.effectiveClinicTimezone,
			locale: state.effectiveToolContext.responseLocale,
		});
	}

	const loopEndTurnSummary = emitAndResolveTurnSummary(state, state.latestLlmTurnSummary);
	const finalUndoBatchId = hasRecordedUndoableMutation(state.recordedToolCalls)
		? state.effectiveUndoBatchId
		: undefined;
	state.emitHarnessEvent?.({
		type: "done",
		text: state.finalResponseText,
		toolCallsCount: state.recordedToolCalls.length,
		iterations: state.iteration,
		tokenUsage: state.lastRecordedUsage,
		compacted: state.hasCompacted,
		...(state.lastCompactionTier ? { compactionTier: state.lastCompactionTier } : {}),
		plan: state.activePlan,
		...(loopEndTurnSummary ? { turnSummary: loopEndTurnSummary } : {}),
		...(finalUndoBatchId ? { undoBatchId: finalUndoBatchId } : {}),
	});

	return {
		text: state.finalResponseText,
		toolCalls: state.recordedToolCalls,
		iterations: state.iteration,
		undoBatchId: state.effectiveUndoBatchId,
		compacted: state.hasCompacted,
		...(state.lastCompactionTier ? { compactionTier: state.lastCompactionTier } : {}),
		summary: state.currentSummary || undefined,
		...(loopEndTurnSummary ? { turnSummary: loopEndTurnSummary } : {}),
		tokenUsage: state.lastRecordedUsage,
		plan: state.activePlan,
		...(state.suggestedCrmDomains ? { suggestedCrmDomains: state.suggestedCrmDomains } : {}),
	};
}
