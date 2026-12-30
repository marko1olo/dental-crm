/**
 * sessionLifecycle.ts — Thin ReAct Loop Orchestrator Facade (Harness v2)
 *
 * Decomposed into 6 cohesive acyclic modules under `./sessionLifecycle/`:
 * - toolClassificationAndReporting.ts: concurrency classification, output cap, undo & reporting
 * - privacyAndContextSupport.ts: opt-in PHI session, `<turn_context>` KV-cache & compaction helpers
 * - sessionInit.ts: session initialization, Zone-1 index, split prompt & shared loop state
 * - turnPreparation.ts: per-turn Decisions pre-gate, compaction, sanitization & request params
 * - streamCompletionAndFinalize.ts: guarded streaming/completion, usage telemetry & final emission
 * - toolExecutionAndRecovery.ts: concurrent tool dispatch, DoomLoop, synthesis & error recovery
 */

import type { AgentHarnessParams, AgentHarnessResult } from "./harnessTypes.js";
import { detectDsmlOrMarkupToolLeak } from "./resilience/index.js";
import {
	type DeterministicReportReason,
	type RecordedToolCallEntry,
	buildDeterministicActionReport,
	classifyToolCallForConcurrency,
	isCloudLlmFailoverError,
	serializeToolOutputWithCap,
} from "./sessionLifecycle/toolClassificationAndReporting.js";
import { applyObservationMaskingPass } from "./sessionLifecycle/privacyAndContextSupport.js";
import { initializeHarnessSession } from "./sessionLifecycle/sessionInit.js";
import { prepareHarnessTurn } from "./sessionLifecycle/turnPreparation.js";
import {
	accumulateCompletionTokenUsage,
	buildAbortedHarnessResult,
	executeCompletionWithGuards,
	finalizeAfterMaxOrBreak,
	finalizeWithoutToolCalls,
} from "./sessionLifecycle/streamCompletionAndFinalize.js";
import {
	executeAndRecordToolCalls,
	handleHarnessTurnError,
} from "./sessionLifecycle/toolExecutionAndRecovery.js";

export {
	type DeterministicReportReason,
	type RecordedToolCallEntry,
	applyObservationMaskingPass,
	buildDeterministicActionReport,
	classifyToolCallForConcurrency,
	isCloudLlmFailoverError,
	serializeToolOutputWithCap,
};

/**
 * Runs the autonomous ReAct execution loop for the clinical dental assistant.
 */
export async function runAgentHarness(
	params: AgentHarnessParams,
): Promise<AgentHarnessResult> {
	const init = await initializeHarnessSession(params);
	if (init.kind === "early_return") {
		return init.result;
	}
	const { state } = init;

	while (state.iteration < state.maxIterations) {
		if (state.signal?.aborted) {
			return buildAbortedHarnessResult(state);
		}

		state.iteration++;

		let streamEmittedTokens = false;
		let activeModelForTurn: string | undefined =
			state.previousRoutingModel ?? state.initialRoutingModel;

		try {
			const turn = await prepareHarnessTurn(state, (model) => {
				activeModelForTurn = model;
			});

			const { completion, streamDsmlLeaked, turnExtractedSummary } =
				await executeCompletionWithGuards(
					state,
					turn.commonChatParams,
					turn.isStreamingRequested,
					() => {
						streamEmittedTokens = true;
					},
				);

			const choice = completion.choices[0];
			if (!choice?.message) {
				throw new Error("AgentRouter returned an empty choices array.");
			}

			accumulateCompletionTokenUsage(
				state,
				completion,
				choice.message.content,
				turn.sanitizedHistory,
				turn.turnBudget,
			);

			const message = choice.message;
			const toolCalls = message.tool_calls;
			const content = message.content;
			const rawFinishReason =
				typeof choice.finish_reason === "string"
					? choice.finish_reason.trim()
					: "";
			const dsmlLeakCheck = detectDsmlOrMarkupToolLeak(content || "");
			const isMalformedNativeTool =
				rawFinishReason.toUpperCase() === "MALFORMED_NATIVE_TOOL_CALL" ||
				streamDsmlLeaked ||
				dsmlLeakCheck.leaked;

			// Honest retry once on malformed native tool call / leaked DSML markup without burning user iteration budget
			if (isMalformedNativeTool && !state.malformedNativeRetried) {
				state.malformedNativeRetried = true;
				state.iteration = Math.max(0, state.iteration - 1);
				state.history.push({
					role: "user",
					content:
						"[Корректировка ответа] Предыдущий ответ содержал некорректную внутреннюю разметку вызова инструмента. Повтори корректный вызов инструмента либо дай короткий ясный отчёт на русском языке без служебных тегов.",
				});
				continue;
			}

			// CASE 1: Model returned text without tool calls -> Final Answer reached
			if (!toolCalls || toolCalls.length === 0) {
				const outcome = finalizeWithoutToolCalls(state, {
					content,
					rawFinishReason,
					dsmlLeakCheck,
					isMalformedNativeTool,
					turnExtractedSummary,
					streamEmittedTokens,
				});
				if (outcome.kind === "retry") {
					continue;
				}
				return outcome.result;
			}

			// CASE 2: Model returned tool_calls -> Execute via parallelReadExecutor + DoomLoopDetector
			const toolOutcome = await executeAndRecordToolCalls(state, {
				message,
				toolCalls,
				content,
				dsmlLeakCheck,
				streamEmittedTokens,
				turn,
			});
			if (toolOutcome.kind === "return") {
				return toolOutcome.result;
			}
			if (toolOutcome.kind === "break") {
				break;
			}
		} catch (turnErr: unknown) {
			const errOutcome = await handleHarnessTurnError(
				state,
				turnErr,
				activeModelForTurn,
				streamEmittedTokens,
			);
			if (errOutcome.kind === "return") {
				return errOutcome.result;
			}
			continue;
		}
	}

	return finalizeAfterMaxOrBreak(state);
}
