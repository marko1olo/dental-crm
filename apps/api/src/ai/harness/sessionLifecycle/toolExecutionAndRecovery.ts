/**
 * toolExecutionAndRecovery.ts — Concurrent tool dispatch with DoomLoopDetector,
 * repeated-confirmation & max-iterations synthesis handling, plus Tier-3 overflow
 * recovery, provider budget cascade failover, and honest offline fallback.
 */

import { type AgentStepOutcome, sanitizeClinicalAiOutput, stripReasoning } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterClient,
	type AgentRouterToolCall,
	AgentRouterProviderBudgetExhaustedError,
	agentRouterClient,
	maskKeysInText,
} from "../../agentRouterClient.js";
import { normalizeToolName } from "../../dentalTools.js";
import type { AgentHarnessResult } from "../harnessTypes.js";
import {
	type ExecutableToolCall,
	detectDsmlOrMarkupToolLeak,
	executeToolCallsWithConcurrency,
	isContextLengthExceededError,
	redactPreviewPii,
	sanitizeMessagesForProvider,
} from "../resilience/index.js";
import { buildAgentStepOutcome } from "../stepOutcomeBuilder.js";
import { extractCleanInterimStepNote, extractTurnSummaryFromText } from "../turnSummaryExtractor.js";
import { runDeterministicClinicalFallback } from "../reactFallbackRunner.js";
import { routeClinicalTask } from "../../clinicalModelRouter.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
} from "../../privacy/index.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	buildDeterministicActionReport,
	classifyToolCallForConcurrency,
	hasRecordedUndoableMutation,
	isCloudLlmFailoverError,
	safeParseArgsObject,
	serializeToolOutputWithCap,
} from "./toolClassificationAndReporting.js";
import { runContextCompactionPass } from "./privacyAndContextSupport.js";
import type { HarnessLoopState } from "./sessionInit.js";
import type { PreparedTurnContext } from "./turnPreparation.js";
import { buildAbortedHarnessResult, emitAndResolveTurnSummary } from "./streamCompletionAndFinalize.js";

const logger = createApiLogger("sessionLifecycle");

export type ToolExecutionOutcome =
	| { readonly kind: "continue" }
	| { readonly kind: "break" }
	| { readonly kind: "return"; readonly result: AgentHarnessResult };

export async function executeAndRecordToolCalls(
	state: HarnessLoopState,
	options: {
		readonly message: AgentRouterChatMessage;
		readonly toolCalls: readonly AgentRouterToolCall[];
		readonly content: string | null | undefined;
		readonly dsmlLeakCheck: { readonly leaked: boolean };
		readonly streamEmittedTokens: boolean;
		readonly turn: PreparedTurnContext;
	},
): Promise<ToolExecutionOutcome> {
	const { message, toolCalls, content, dsmlLeakCheck, streamEmittedTokens, turn } = options;
	const { privacySession, emitHarnessEvent } = state;

	const restoredToolCalls: AgentRouterToolCall[] = privacySession
		? toolCalls.map((tc) => ({
				...tc,
				function: {
					...tc.function,
					arguments: privacySession.restoreText(tc.function.arguments),
				},
			}))
		: [...toolCalls];

	const assistantToolMessage: AgentRouterChatMessage = {
		role: "assistant",
		content: content
			? privacySession
				? privacySession.sanitizeText(content)
				: content
			: null,
		...(typeof message.reasoning_content === "string"
			? {
					reasoning_content: privacySession
						? privacySession.sanitizeText(message.reasoning_content)
						: message.reasoning_content,
				}
			: {}),
		tool_calls: privacySession
			? restoredToolCalls.map((tc) => ({
					...tc,
					function: {
						...tc.function,
						arguments: privacySession.sanitizeJsonString(tc.function.arguments),
					},
				}))
			: restoredToolCalls,
	};
	state.history.push(assistantToolMessage);

	if (content && !dsmlLeakCheck.leaked) {
		const interimNote = extractCleanInterimStepNote(content);
		if (interimNote) {
			emitHarnessEvent?.({
				type: "step_note",
				text: interimNote,
				iteration: state.iteration,
				...(streamEmittedTokens ? { replacesStreamedInterim: true } : {}),
			});
		}
	}

	const callById = new Map<string, AgentRouterToolCall>(
		restoredToolCalls.map((tc) => [tc.id, tc]),
	);
	const executableCalls: ExecutableToolCall[] = restoredToolCalls.map((tc) => ({
		id: tc.id,
		name: tc.function.name,
		args: safeParseArgsObject(tc.function.arguments),
	}));

	const dispatchedByCallId = new Map<
		string,
		{
			tool: string;
			args: Record<string, unknown>;
			result: unknown;
			narrationRu?: string | undefined;
			stepOutcome?: AgentStepOutcome | undefined;
			isConfirmationRequired: boolean;
		}
	>();
	let doomLoopBroken = false;

	const outcomes = await executeToolCallsWithConcurrency(
		executableCalls,
		async (execCall) => {
			const routerCall = callById.get(execCall.id);
			if (!routerCall) {
				return { ok: false, code: "TOOL_EXECUTION_FAILED", error: "Вызов инструмента не найден." };
			}
			const cls = classifyToolCallForConcurrency(execCall.name, execCall.args);
			const preCheck = state.doomDetector.checkBeforeExecution({
				toolName: execCall.name,
				args: execCall.args,
				isReadOnly: cls.readOnly,
				isMutation: !cls.readOnly,
			});
			if (!preCheck.allowed) {
				const blockedSummary = redactPreviewPii(
					preCheck.reason ?? "Повторный вызов остановлен.",
					200,
				);
				const blockedPayload = {
					success: false,
					ok: false,
					code: preCheck.code ?? "DOOM_LOOP_BREAKER",
					error: preCheck.reason ?? "Повторный вызов остановлен.",
					message: preCheck.reason ?? "Повторный вызов остановлен.",
					summaryRu: blockedSummary,
				};
				const canonicalBlocked = normalizeToolName(execCall.name);
				const blockedDomain =
					(canonicalBlocked === "crm_call" || canonicalBlocked === "crm_discover") &&
					typeof execCall.args.domain === "string"
						? execCall.args.domain.trim()
						: undefined;
				const blockedAction =
					typeof execCall.args.action === "string"
						? execCall.args.action.trim()
						: undefined;
				const blockedOutcome = buildAgentStepOutcome({
					toolName: execCall.name,
					...(blockedDomain ? { domain: blockedDomain } : {}),
					...(blockedAction ? { action: blockedAction } : {}),
					args: execCall.args,
					result: blockedPayload,
					clinicTimezone: state.effectiveClinicTimezone,
				});
				emitHarnessEvent?.({
					type: "tool_end",
					tool: execCall.name,
					toolName: execCall.name,
					...(blockedDomain ? { domain: blockedDomain } : {}),
					...(blockedAction ? { action: blockedAction } : {}),
					args: execCall.args,
					ok: false,
					durationMs: 0,
					summaryRu: blockedSummary,
					stepOutcome: blockedOutcome,
					result: blockedPayload,
					callId: execCall.id,
				});
				dispatchedByCallId.set(execCall.id, {
					tool: execCall.name,
					args: execCall.args,
					result: blockedPayload,
					stepOutcome: blockedOutcome,
					isConfirmationRequired: false,
				});
				if (preCheck.circuitBreak) {
					doomLoopBroken = true;
				}
				return blockedPayload;
			}

			const dispatch = await state.toolDispatcher.dispatchToolCall(routerCall, state.activePlan);
			state.activePlan = dispatch.activePlan;

			const resRec = isPlainRecord(dispatch.result) ? dispatch.result : undefined;
			const callOk = !(
				resRec?.success === false ||
				resRec?.ok === false ||
				resRec?.status === "failed"
			);
			const errCode = typeof resRec?.code === "string" ? resRec.code : undefined;
			const outcomeStatus = state.doomDetector.recordOutcome({
				toolName: dispatch.toolName,
				args: dispatch.parsedArgs,
				ok: callOk,
				result: dispatch.result,
				isReadOnly: cls.readOnly,
				isMutation: !cls.readOnly && dispatch.isConfirmationRequired !== true,
				errorCode: errCode,
			});
			if (outcomeStatus.circuitBreak) {
				doomLoopBroken = true;
			}

			dispatchedByCallId.set(execCall.id, {
				tool: dispatch.toolName,
				args: dispatch.parsedArgs,
				result: dispatch.result,
				...(dispatch.narrationRu ? { narrationRu: dispatch.narrationRu } : {}),
				...(dispatch.stepOutcome ? { stepOutcome: dispatch.stepOutcome } : {}),
				isConfirmationRequired: dispatch.isConfirmationRequired === true,
			});
			return dispatch.result;
		},
		{
			maxConcurrency: 4,
			signal: state.signal,
			classifyCall: (call) => classifyToolCallForConcurrency(call.name, call.args),
			isCircuitBroken: () => doomLoopBroken,
		},
	);

	let shouldAbortRepeatedConfirmationLoop = false;
	let repeatedConfirmationMessage = "";

	for (const outcome of outcomes) {
		const recorded = dispatchedByCallId.get(outcome.callId);
		const effectiveTool = recorded?.tool ?? outcome.name;
		const effectiveArgs = recorded?.args ?? {};
		const effectiveResult = recorded?.result ?? outcome.result;

		state.recordedToolCalls.push({
			tool: effectiveTool,
			args: effectiveArgs,
			result: effectiveResult,
			...(recorded?.narrationRu ? { narrationRu: recorded.narrationRu } : {}),
			...(recorded?.stepOutcome ? { stepOutcome: recorded.stepOutcome } : {}),
		});
		if (recorded?.stepOutcome) {
			state.recordedStepOutcomes.push(recorded.stepOutcome);
		}

		const serializedResult = serializeToolOutputWithCap(effectiveResult);
		const toolMessageContent = privacySession
			? privacySession.sanitizeJsonString(serializedResult)
			: serializedResult;

		state.history.push({
			role: "tool",
			tool_call_id: outcome.callId,
			content: toolMessageContent,
		});

		const resultRecord = isPlainRecord(effectiveResult)
			? effectiveResult
			: undefined;
		const isConfirmationRequiredResult =
			recorded?.isConfirmationRequired === true ||
			resultRecord?.status === "confirmation_required";
		if (isConfirmationRequiredResult) {
			const routerCall = callById.get(outcome.callId);
			const signature = `${effectiveTool}::${routerCall?.function.arguments ?? ""}`;
			if (state.seenConfirmationCalls.has(signature)) {
				shouldAbortRepeatedConfirmationLoop = true;
				repeatedConfirmationMessage =
					typeof resultRecord?.message === "string"
						? resultRecord.message
						: "Действие требует подтверждения врача.";
			}
			state.seenConfirmationCalls.add(signature);
		}
	}

	if (state.signal?.aborted) {
		return { kind: "return", result: buildAbortedHarnessResult(state) };
	}

	if (doomLoopBroken) {
		state.finishReasonFallback = "doom_loop";
		state.finalResponseText = buildDeterministicActionReport(state.recordedToolCalls, {
			reason: "doom_loop",
			iterations: state.iteration,
			maxIterations: state.maxIterations,
			clinicTimezone: state.effectiveClinicTimezone,
			locale: state.effectiveToolContext.responseLocale,
		});
		emitHarnessEvent?.({ type: "token", text: state.finalResponseText });
		return { kind: "break" };
	}

	if (shouldAbortRepeatedConfirmationLoop) {
		state.finishReasonFallback = "repeated_confirmation";
		if (!state.finalResponseText.trim()) {
			state.finalResponseText = buildDeterministicActionReport(state.recordedToolCalls, {
				reason: "repeated_confirmation",
				iterations: state.iteration,
				maxIterations: state.maxIterations,
				clinicTimezone: state.effectiveClinicTimezone,
				locale: state.effectiveToolContext.responseLocale,
				extraNote: repeatedConfirmationMessage,
			});
			emitHarnessEvent?.({ type: "token", text: state.finalResponseText });
		}
		return { kind: "break" };
	}

	if (state.iteration >= state.maxIterations) {
		return {
			kind: "return",
			result: await synthesizeMaxIterationsResult(state, turn),
		};
	}

	return { kind: "continue" };
}

async function synthesizeMaxIterationsResult(
	state: HarnessLoopState,
	turn: PreparedTurnContext,
): Promise<AgentHarnessResult> {
	state.finishReasonFallback = "max_iterations";
	const restoredFinal = state.privacySession
		? state.privacySession.restoreText(state.finalResponseText)
		: state.finalResponseText;
	let synthesizedText = "";
	try {
		const synthesisMessages: AgentRouterChatMessage[] = [
			...sanitizeMessagesForProvider(state.history, {
				provider: turn.routing.provider,
				model: turn.routing.model,
				allowedToolNames: turn.allowedToolNames,
				runtimeMode: state.runtimeMode,
			}).messages,
			{
				role: "user",
				content:
					"Достигнут потолок шагов инструментов. Не вызывай инструменты — кратко и предметно отчитайся врачу на русском языке по выполненным действиям, найденным данным и следующим шагам.",
			},
		];
		const { tools: _omitTools, tool_choice: _omitChoice, ...synthesisBaseParams } = turn.commonChatParams;
		const synthesisParams: Parameters<AgentRouterClient["createChatCompletion"]>[0] = {
			...synthesisBaseParams,
			messages: synthesisMessages,
		};
		const synthCompletion = turn.isStreamingRequested
			? await state.client.createStreamingChatCompletion(synthesisParams, {})
			: await state.client.createChatCompletion(synthesisParams);
		const synthMsg = synthCompletion.choices[0]?.message;
		const synthHasToolCalls = Boolean(synthMsg?.tool_calls && synthMsg.tool_calls.length > 0);
		if (!synthHasToolCalls && typeof synthMsg?.content === "string" && synthMsg.content.trim()) {
			const synthLeak = detectDsmlOrMarkupToolLeak(synthMsg.content);
			const cleanSynth = synthLeak.leaked ? synthLeak.cleanPrefix : synthMsg.content;
			const extractedSynth = extractTurnSummaryFromText(cleanSynth);
			if (extractedSynth.summary) {
				state.latestLlmTurnSummary = extractedSynth.summary;
			}
			const restoredSynth = state.privacySession
				? state.privacySession.restoreText(extractedSynth.cleanText)
				: extractedSynth.cleanText;
			synthesizedText = sanitizeClinicalAiOutput(stripReasoning(restoredSynth)).trim();
		}
	} catch (synthErr: unknown) {
		logger.warn(
			{ err: safeLogError(synthErr), iteration: state.iteration, maxIterations: state.maxIterations },
			"[sessionLifecycle] Final max-iterations synthesis call failed; falling back to deterministic report",
		);
	}

	const report = synthesizedText
		? synthesizedText
		: buildDeterministicActionReport(state.recordedToolCalls, {
				reason: "max_iterations",
				iterations: state.iteration,
				maxIterations: state.maxIterations,
				clinicTimezone: state.effectiveClinicTimezone,
				locale: state.effectiveToolContext.responseLocale,
			});
	state.finalResponseText = restoredFinal.trim()
		? `${restoredFinal.trim()}\n\n${report}`
		: report;
	state.emitHarnessEvent?.({ type: "token", text: report });
	const maxIterSummary = emitAndResolveTurnSummary(state, state.latestLlmTurnSummary);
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
		...(maxIterSummary ? { turnSummary: maxIterSummary } : {}),
		...(undoBatchForDone ? { undoBatchId: undoBatchForDone } : {}),
	});
	return {
		text: state.finalResponseText,
		toolCalls: state.recordedToolCalls,
		iterations: state.iteration,
		undoBatchId: state.effectiveUndoBatchId,
		compacted: state.hasCompacted,
		...(state.lastCompactionTier ? { compactionTier: state.lastCompactionTier } : {}),
		summary: state.currentSummary || undefined,
		...(maxIterSummary ? { turnSummary: maxIterSummary } : {}),
		tokenUsage: state.lastRecordedUsage,
		plan: state.activePlan,
		...(state.suggestedCrmDomains ? { suggestedCrmDomains: state.suggestedCrmDomains } : {}),
	};
}

export async function handleHarnessTurnError(
	state: HarnessLoopState,
	turnErr: unknown,
	activeModelForTurn: string | undefined,
	streamEmittedTokens: boolean,
): Promise<{ readonly kind: "continue" } | { readonly kind: "return"; readonly result: AgentHarnessResult }> {
	if (state.signal?.aborted) {
		return { kind: "return", result: buildAbortedHarnessResult(state) };
	}

	// Tier-3 Reactive Recovery: HTTP 400 context_length_exceeded -> emergency compact to 45% & retry ONCE
	// Strictly gated on !streamEmittedTokens so an already-started SSE response is never corrupted.
	if (
		!state.overflowRetried &&
		!streamEmittedTokens &&
		isContextLengthExceededError(turnErr)
	) {
		state.overflowRetried = true;
		logger.warn(
			{
				err: safeLogError(turnErr),
				iteration: state.iteration,
				model: activeModelForTurn,
				historyLength: state.history.length,
			},
			"[sessionLifecycle] Provider returned context_length_exceeded — running Tier-3 emergency compaction to 45% budget and retrying once",
		);
		const emergencyCompact = await runContextCompactionPass(
			state.history,
			state.leadingSystemCount,
			state.currentSummary,
			state.params,
			{
				model: activeModelForTurn,
				toolsTokens: state.frozenToolsTokenOverhead,
				organizationId: state.effectiveToolContext.organizationId,
				userId: state.effectiveToolContext.userId ?? state.effectiveToolContext.doctorId,
				forceCompact: true,
				emergencyOverflow: true,
			},
			state.privacySession,
			state.emitHarnessEvent,
		);
		if (emergencyCompact.compacted) {
			state.hasCompacted = true;
			state.lastCompactionTier = "reactive_overflow";
			state.history = emergencyCompact.history;
			state.currentSummary = emergencyCompact.summary;
			// Allow one extra retry turn without consuming user's logical iteration budget
			if (state.iteration >= state.maxIterations) {
				state.iteration = Math.max(0, state.maxIterations - 1);
			}
			return { kind: "continue" };
		}
	}

	// Workspace-wide HTTP 403 daily budget exhaustion: advance immediately to the next live cascade model/provider
	if (
		turnErr instanceof AgentRouterProviderBudgetExhaustedError &&
		!streamEmittedTokens &&
		state.params.modelRoutingMode !== "custom_byok" &&
		state.budgetFailoverCount < 3
	) {
		if (activeModelForTurn) {
			state.budgetSkippedModels.add(activeModelForTurn);
		}
		const nextRoute = routeClinicalTask({
			messages: state.effectiveMessages,
			speedMode: state.params.speedMode,
			doctorSpecialization: state.params.doctorSpecialization,
			modelRoutingMode: state.params.modelRoutingMode,
			isModelBanned: (m) =>
				state.budgetSkippedModels.has(m) || agentRouterClient.isModelBanned(m),
		});
		if (!state.budgetSkippedModels.has(nextRoute.model)) {
			state.budgetFailoverCount += 1;
			state.emitHarnessEvent?.({
				type: "reasoning",
				text: `Провайдер модели ${activeModelForTurn ?? turnErr.model} исчерпал дневной лимит — переключаемся на резервную модель ${nextRoute.model}.`,
			});
			if (state.iteration >= state.maxIterations) {
				state.iteration = Math.max(0, state.maxIterations - 1);
			} else {
				state.iteration -= 1;
			}
			return { kind: "continue" };
		}
	}

	const safeErrMsg =
		turnErr instanceof Error
			? maskKeysInText(turnErr.message)
			: "Внутренняя ошибка выполнения модели";

	const isKeyOrAuthError = isCloudLlmFailoverError(turnErr);
	if (isKeyOrAuthError && state.params.fallbackToDeterministicAgent !== false) {
		return {
			kind: "return",
			result: await runDeterministicClinicalFallback(
				state.params,
				safeErrMsg,
				state.recordedToolCalls,
				state.activePlan,
				state.hasCompacted,
				state.currentSummary,
			),
		};
	}

	if (
		turnErr instanceof AiByokKeyRequiredError ||
		turnErr instanceof AiQuotaExceededError ||
		turnErr instanceof AiQuotaOrganizationRequiredError ||
		turnErr instanceof AiPrivacyBlockedError
	) {
		state.params.onEvent?.({
			type: "error",
			error: safeErrMsg,
			code: turnErr.code,
		});
		throw turnErr;
	}

	state.params.onEvent?.({
		type: "error",
		error: safeErrMsg,
	});

	throw new Error(safeErrMsg);
}
