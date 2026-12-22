/**
 * sessionLifecycle.ts — ReAct Loop Runner and Agent Session Lifecycle
 */

import { randomUUID } from "node:crypto";
import {
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	type TaskPlan,
	pruneToolResultToBudget,
	sanitizeClinicalAiOutput,
	stripReasoning,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { buildC1C4Zone1IndexSection } from "../c1c4/zone1PromptInjector.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterChatResponse,
	agentRouterClient,
	maskKeysInText,
	AgentRouterAllKeysExhaustedError,
	AgentRouterModelOverloadedError,
	DEFAULT_CHAIRSIDE_TIMEOUT_MS,
	DEFAULT_TIMEOUT_MS,
} from "../agentRouterClient.js";
import {
	type DentalToolContext,
	selectRelevantDentalTools,
} from "../dentalTools.js";
import {
	compactConversationHistory,
	shouldCompactContext,
	type TokenCompactorOptions,
} from "../contextCompactor.js";
import {
	estimateConversationTokens,
	estimateTextTokens,
} from "../tokenCounter.js";
import {
	type AgentHarnessEvent,
	type AgentHarnessParams,
	type AgentHarnessResult,
	MAX_REACT_ITERATIONS,
} from "./harnessTypes.js";
import { buildSplitAgentSystemPrompt } from "./systemPromptBuilder.js";
import { ToolDispatcher } from "./toolDispatcher.js";
import { runDeterministicClinicalFallback } from "./reactFallbackRunner.js";
import { routeClinicalTask } from "../clinicalModelRouter.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiPrivacySession,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
	getActiveAiPrivacyContext,
} from "../privacy/index.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

const logger = createApiLogger("sessionLifecycle");

/**
 * Robustly matches all model overload, key exhaustion, rate limit, quota,
 * or network errors to trigger seamless deterministic clinical fallback (<100ms).
 */
export function isCloudLlmFailoverError(turnErr: unknown): boolean {
	if (!turnErr) return false;
	if (
		turnErr instanceof AiByokKeyRequiredError ||
		turnErr instanceof AiQuotaExceededError ||
		turnErr instanceof AiQuotaOrganizationRequiredError ||
		turnErr instanceof AiPrivacyBlockedError
	) {
		return false;
	}
	if (
		turnErr instanceof AgentRouterAllKeysExhaustedError ||
		turnErr instanceof AgentRouterModelOverloadedError
	) {
		return true;
	}
	const errRecord = isPlainRecord(turnErr) ? turnErr : undefined;
	const errName = typeof errRecord?.name === "string" ? errRecord.name : "";
	if (
		errName === "AgentRouterAllKeysExhaustedError" ||
		errName === "AgentRouterModelOverloadedError" ||
		errName === "AllKeysExhaustedError"
	) {
		return true;
	}
	const statusCode =
		typeof errRecord?.status === "number"
			? errRecord.status
			: typeof errRecord?.statusCode === "number"
				? errRecord.statusCode
				: undefined;
	if (statusCode === 429 || statusCode === 402 || statusCode === 503) {
		return true;
	}
	const msg = (turnErr instanceof Error ? turnErr.message : String(turnErr)).toLowerCase();
	return (
		msg.includes("agentrouterallkeysexhaustederror") ||
		msg.includes("agentroutermodeloverloadederror") ||
		msg.includes("allkeysexhaustederror") ||
		msg.includes("exhausted all keys") ||
		msg.includes("all agentrouter api keys are currently cooling down") ||
		msg.includes("failed to select agentrouter api key") ||
		msg.includes("all keys in pool are currently cooling down") ||
		msg.includes("model is currently in 402") ||
		msg.includes("budget pool") ||
		msg.includes("quota") ||
		msg.includes("rate limit") ||
		msg.includes("ratelimit") ||
		msg.includes("too many requests") ||
		/429|402|503|502|504|server error|auth error|401|403|unauthorized|forbidden|invalid api key|enotfound|econnrefused|etimedout|fetch failed|network|timed out|timeout|исчерпали лимиты|все 0 ключей/i.test(msg)
	);
}

function createHarnessPrivacySession(params: AgentHarnessParams): AiPrivacySession | null {
	const activePrivacy = getActiveAiPrivacyContext();
	const shouldEnable =
		params.maskPhiData === true ||
		(params.maskPhiData !== false &&
			(activePrivacy?.privacyMode === "anonymized_cloud" ||
				(params.knownPiiNames?.length ?? 0) > 0));
	if (!shouldEnable) {
		return null;
	}
	const session = new AiPrivacySession(
		activePrivacy?.privacyMode ?? "anonymized_cloud",
		true,
	);
	session.registerKnownNames([
		...(activePrivacy?.knownPiiNames ?? []),
		...(params.knownPiiNames ?? []),
	]);
	return session;
}

function scrubChatMessageWithSession(
	session: AiPrivacySession,
	message: AgentRouterChatMessage,
): AgentRouterChatMessage {
	return {
		...message,
		...(typeof message.content === "string"
			? { content: session.sanitizeText(message.content) }
			: {}),
		...(typeof message.reasoning_content === "string"
			? { reasoning_content: session.sanitizeText(message.reasoning_content) }
			: {}),
		...(Array.isArray(message.tool_calls)
			? {
					tool_calls: message.tool_calls.map((tc) => ({
						...tc,
						function: {
							...tc.function,
							arguments: session.sanitizeText(tc.function.arguments),
						},
					})),
				}
			: {}),
	};
}

function restoreRecordUnknown(
	session: AiPrivacySession | null,
	value: unknown,
): Record<string, unknown> {
	if (!session) {
		return isPlainRecord(value) ? value : {};
	}
	const restored = session.restoreUnknownValue(value);
	return isPlainRecord(restored) ? restored : {};
}

function runContextCompactionPass(
	history: AgentRouterChatMessage[],
	currentSummary: string,
	params: Pick<
		AgentHarnessParams,
		| "contextLimitTokens"
		| "compactThresholdTokens"
		| "slidingWindowRetainedTurns"
		| "onEvent"
	>,
	privacySession: AiPrivacySession | null,
): { compacted: boolean; history: AgentRouterChatMessage[]; summary: string } {
	const compactorOpts: TokenCompactorOptions = {
		...(params.contextLimitTokens !== undefined ||
		params.compactThresholdTokens !== undefined
			? { thresholdTokens: params.contextLimitTokens ?? params.compactThresholdTokens }
			: {}),
		...(params.slidingWindowRetainedTurns !== undefined
			? { retainedRecentTurns: params.slidingWindowRetainedTurns }
			: {}),
		previousSummary: currentSummary,
	};

	if (!shouldCompactContext(history, compactorOpts)) {
		return { compacted: false, history, summary: currentSummary };
	}

	const compactResult = compactConversationHistory(history, compactorOpts);
	if (!compactResult.compacted) {
		return { compacted: false, history, summary: currentSummary };
	}

	const nextSummary = privacySession
		? privacySession.sanitizeText(compactResult.summary)
		: compactResult.summary;
	const compactedMessages = compactResult.compactedMessages;
	const nextHistory = privacySession
		? compactedMessages.map((msg) => scrubChatMessageWithSession(privacySession, msg))
		: compactedMessages;

	params.onEvent?.({
		type: "compact_triggered",
		beforeTokens: compactResult.beforeTokens,
		afterTokens: compactResult.afterTokens,
		tokensSaved: compactResult.tokensSaved,
		prunedToolOutputsCount: compactResult.prunedToolOutputsCount,
		compressedMessagesCount: compactResult.compressedMessagesCount,
		summary: nextSummary,
	});

	return { compacted: true, history: nextHistory, summary: nextSummary };
}

/**
 * Runs the autonomous ReAct execution loop for the clinical dental assistant.
 */
export async function runAgentHarness(
	params: AgentHarnessParams,
): Promise<AgentHarnessResult> {
	const {
		messages,
		context,
		runtimeMode = context.runtimeMode || "web_browser",
		client = agentRouterClient,
		maxIterations = MAX_REACT_ITERATIONS,
		onEvent,
		signal,
		initialPlan,
		swarmRole,
	} = params;

	let activePlan: TaskPlan | undefined = initialPlan;

	const effectiveActiveTooth =
		params.activeTooth !== undefined
			? (params.activeTooth ?? undefined)
			: context.activeTooth !== undefined
				? (context.activeTooth ?? undefined)
				: undefined;

	const effectiveUndoBatchId = params.undoBatchId ?? context.undoBatchId ?? randomUUID();
	const effectiveToolContext: DentalToolContext = {
		...context,
		runtimeMode,
		activeTooth: effectiveActiveTooth,
		undoBatchId: effectiveUndoBatchId,
		...(params.sessionId !== undefined
			? { copilotSessionId: params.sessionId }
			: {}),
	};

	const interactionMode = params.interactionMode ?? "agent";
	const normalizedTrustLevel: "confirm_all" | "balanced" | "autonomous" | undefined =
		!params.trustLevel
			? undefined
			: params.trustLevel === "autonomous"
				? "autonomous"
				: params.trustLevel === "confirm_all" || params.trustLevel === "cautious"
					? "confirm_all"
					: "balanced";

	const privacySession = createHarnessPrivacySession(params);
	let c1c4DynamicIndexSection = "";
	const hasValidOrgUuid =
		typeof effectiveToolContext.organizationId === "string" &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			effectiveToolContext.organizationId,
		);
	if (hasValidOrgUuid) {
		try {
			c1c4DynamicIndexSection = await buildC1C4Zone1IndexSection({
				organizationId: effectiveToolContext.organizationId,
				userRole: effectiveToolContext.userRole,
				userId: effectiveToolContext.userId,
				branchId: effectiveToolContext.branchId,
			});
		} catch (zone1Err: unknown) {
			logger.warn(
				{ err: safeLogError(zone1Err) },
				"[sessionLifecycle] Failed to build C1-C4 Zone 1 index",
			);
		}
	}

	const splitPrompt = buildSplitAgentSystemPrompt(
		runtimeMode,
		effectiveToolContext,
		activePlan,
		swarmRole,
		params.customInstructions,
		params.memoryFacts,
		params.doctorSpecialization,
		effectiveActiveTooth,
		effectiveToolContext.activeVisitId,
		messages,
		normalizedTrustLevel,
		interactionMode,
		params.doctorStylePrompt,
		c1c4DynamicIndexSection,
	);

	// 152-ФЗ: обратимое маскирование ПДн и разделение промпта на кэшируемый статический префикс и динамический контекст
	const effectiveStaticPrompt = privacySession
		? privacySession.sanitizeText(splitPrompt.staticPrefix)
		: splitPrompt.staticPrefix;
	const effectiveDynamicPrompt = privacySession
		? privacySession.sanitizeText(splitPrompt.dynamicContext)
		: splitPrompt.dynamicContext;

	const effectiveMessages = privacySession
		? messages.map((msg) => scrubChatMessageWithSession(privacySession, msg))
		: messages;

	// Working history for this ReAct execution turn
	let history: AgentRouterChatMessage[] = [
		{ role: "system", content: effectiveStaticPrompt },
		...(effectiveDynamicPrompt.trim().length > 0
			? [{ role: "system" as const, content: effectiveDynamicPrompt }]
			: []),
		...effectiveMessages,
	];

	let hasCompacted = false;
	let currentSummary =
		privacySession && params.initialSummary
			? privacySession.sanitizeText(params.initialSummary)
			: params.initialSummary || "";
	let lastRecordedUsage: AgentHarnessResult["tokenUsage"] | undefined;

	// Level 1 + Level 2 initial check: compact before the first inference turn if dialogue exceeds threshold
	if (params.enableAutoCompaction !== false) {
		const initialCompact = runContextCompactionPass(
			history,
			currentSummary,
			params,
			privacySession,
		);
		if (initialCompact.compacted) {
			hasCompacted = true;
			history = initialCompact.history;
			currentSummary = initialCompact.summary;
		}
	}

	const emitHarnessEvent = onEvent
		? (event: AgentHarnessEvent): void => {
				if (!privacySession) {
					onEvent(event);
					return;
				}
				if (event.type === "token" || event.type === "reasoning") {
					onEvent({ ...event, text: privacySession.restoreText(event.text) });
					return;
				}
				if (event.type === "tool_start" || event.type === "confirmation_required") {
					onEvent({
						...event,
						args: restoreRecordUnknown(privacySession, event.args),
					});
					return;
				}
				if (event.type === "done") {
					onEvent({ ...event, text: privacySession.restoreText(event.text) });
					return;
				}
				onEvent(event);
			}
		: undefined;

	const toolDispatcher = new ToolDispatcher(
		effectiveToolContext,
		Boolean(params.requireConfirmationForDestructive),
		emitHarnessEvent,
		params.trustLevel || "balanced",
		params.granularPermissions,
		Boolean(params.autoApplyDraftClinicalSteps),
	);

	const recordedToolCalls: Array<{
		tool: string;
		args: Record<string, unknown>;
		result: unknown;
	}> = [];

	let iteration = 0;
	// F27/RL-2: tracks the model used in the previous ReAct iteration so that any
	// 429-driven cascade switch is reported to the doctor instead of staying silent.
	let previousRoutingModel: string | null = null;
	// 08S P0 H-01: keep tools[] frozen byte-identically across all iterations of a run.
	let frozenRunTools: ReturnType<typeof selectRelevantDentalTools> | undefined;
	let finalResponseText = "";
	const seenConfirmationCalls = new Set<string>();

	while (iteration < maxIterations) {
		if (signal?.aborted) {
			onEvent?.({
				type: "error",
				error: "Запрос был прерван клиентом (Connection aborted)",
				code: "ABORTED",
			});
			return {
				text: finalResponseText,
				toolCalls: recordedToolCalls,
				iterations: iteration,
				undoBatchId: effectiveUndoBatchId,
				aborted: true,
				compacted: hasCompacted,
				summary: currentSummary || undefined,
				tokenUsage: lastRecordedUsage,
			};
		}

		iteration++;

		// Mid-execution compaction check if tool outputs swelled context during multi-step ReAct
		if (params.enableAutoCompaction !== false && iteration > 1) {
			const midCompact = runContextCompactionPass(
				history,
				currentSummary,
				params,
				privacySession,
			);
			if (midCompact.compacted) {
				hasCompacted = true;
				history = midCompact.history;
				currentSummary = midCompact.summary;
			}
		}

		try {
			const routing = routeClinicalTask({
				messages: effectiveMessages,
				speedMode: params.speedMode,
				doctorSpecialization: params.doctorSpecialization,
				modelRoutingMode: params.modelRoutingMode,
				byokProvider: params.byokProvider,
				byokApiKey: params.byokApiKey,
				byokModel: params.byokModel,
				byokBaseUrl: params.byokBaseUrl,
			});

			// F27/RL-2 (429 honesty): between ReAct iterations the cascade may select a
			// different model after a 429. The switch is never silent — the doctor sees an
			// explicit notice naming the unavailable model and the reserve model now used.
			if (
				iteration > 1 &&
				previousRoutingModel !== null &&
				routing.model !== previousRoutingModel
			) {
				const switchNotice = `Модель ${previousRoutingModel} временно недоступна (лимит провайдера). Автопереключение на резервную модель ${routing.model}.`;
				emitHarnessEvent?.({ type: "reasoning", text: switchNotice });
				if (interactionMode === "chat") {
					emitHarnessEvent?.({ type: "token", text: switchNotice });
				}
				logger.warn(
					{ previousModel: previousRoutingModel, newModel: routing.model },
					"Model switched between ReAct iterations after provider rate limit — reported to the doctor",
				);
			}
			previousRoutingModel = routing.model;

			// 08S P0 H-01: Freeze tools[] byte-identically across iterations within a single run
			// so DeepSeek/Gemini/Qwen prefix KV cache never invalidates on iteration 1 -> 2.
			const turnTools =
				interactionMode === "chat"
					? undefined
					: (frozenRunTools ??= selectRelevantDentalTools(runtimeMode, messages, effectiveToolContext, {
							includeAllOnMultiStep: false,
						}));
			const effectiveTurnTools =
				turnTools && turnTools.length > 0 ? turnTools : undefined;

			const isStreamingRequested =
				params.stream !== false &&
				typeof client.createStreamingChatCompletion === "function";

			const effectiveTimeoutMs =
				params.timeoutMs ??
				(routing.tier === "chairside_fast"
					? DEFAULT_CHAIRSIDE_TIMEOUT_MS
					: DEFAULT_TIMEOUT_MS);

			const commonChatParams = {
				messages: history,
				model: routing.model,
				provider: routing.provider,
				apiKey: routing.apiKey,
				baseUrl: routing.baseUrl,
				// F27/MP-1: server-managed copilot chat enters AI exclusively via the
				// Sealed Relay with an active-manifest model; direct endpoints are refused.
				...(routing.tier !== "custom_byok"
					? {
							enforceSealedRelay: true as const,
							manifestSlot: routing.tier,
						}
					: {}),
				isByok: routing.tier === "custom_byok",
				organizationId: effectiveToolContext.organizationId,
				userId: effectiveToolContext.doctorId,
				feature: "agent_copilot",
				knownPiiNames: params.knownPiiNames,
				...(effectiveTurnTools
					? { tools: effectiveTurnTools, tool_choice: "auto" as const }
					: {}),
				temperature: params.temperature ?? 0.2,
				signal,
				timeoutMs: effectiveTimeoutMs,
			};

			let completion: AgentRouterChatResponse;
			let streamEmittedTokens = false;
			let pendingStreamTail = "";

			if (isStreamingRequested) {
				completion = await client.createStreamingChatCompletion(
					commonChatParams,
					{
						onChunk: (chunk) => {
							streamEmittedTokens = true;
							if (!privacySession) {
								onEvent?.({ type: "token", text: chunk });
								return;
							}
							const combined = pendingStreamTail + chunk;
							const openBracket = combined.lastIndexOf("[");
							const tailCandidate = openBracket >= 0 ? combined.slice(openBracket) : "";
							const hasUnclosedTag =
								openBracket >= 0 &&
								!tailCandidate.includes("]") &&
								/^\[(?:[А-ЯЁA-Z0-9_]*)$/.test(tailCandidate);
							if (hasUnclosedTag) {
								const emitPart = combined.slice(0, openBracket);
								pendingStreamTail = combined.slice(openBracket);
								if (emitPart) {
									emitHarnessEvent?.({ type: "token", text: emitPart });
								}
							} else {
								pendingStreamTail = "";
								emitHarnessEvent?.({ type: "token", text: combined });
							}
						},
						onReasoningChunk: (reasoningChunk) => {
							emitHarnessEvent?.({ type: "reasoning", text: reasoningChunk });
						},
					},
				);
				if (pendingStreamTail) {
					emitHarnessEvent?.({ type: "token", text: pendingStreamTail });
					pendingStreamTail = "";
				}
			} else {
				completion = await client.createChatCompletion(commonChatParams);

				const reasoning = completion.choices[0]?.message?.reasoning_content;
				if (reasoning) {
					emitHarnessEvent?.({ type: "reasoning", text: reasoning });
				}
			}

			const choice = completion.choices[0];
			if (!choice?.message) {
				throw new Error("AgentRouter returned an empty choices array.");
			}

			if (completion.usage) {
				lastRecordedUsage = {
					promptTokens: completion.usage.prompt_tokens,
					completionTokens: completion.usage.completion_tokens,
					totalTokens: completion.usage.total_tokens,
					estimatedPromptTokens: estimateConversationTokens(history),
				};
			} else {
				const est = estimateConversationTokens(history);
				const compEst = estimateTextTokens(choice.message.content || "");
				lastRecordedUsage = {
					promptTokens: est,
					completionTokens: compEst,
					totalTokens: est + compEst,
					estimatedPromptTokens: est,
				};
			}

			const message = choice.message;
			const toolCalls = message.tool_calls;
			const content = message.content;

			// CASE 1: Model returned text without tool calls -> Final Answer reached
			if (!toolCalls || toolCalls.length === 0) {
				const rawContent = privacySession
					? privacySession.restoreText(content || "")
					: content || "";
				finalResponseText = sanitizeClinicalAiOutput(stripReasoning(rawContent));
				if (finalResponseText && !streamEmittedTokens) {
					emitHarnessEvent?.({ type: "token", text: finalResponseText });
				}
				emitHarnessEvent?.({
					type: "done",
					text: finalResponseText,
					toolCallsCount: recordedToolCalls.length,
					iterations: iteration,
					tokenUsage: lastRecordedUsage,
					compacted: hasCompacted,
					plan: activePlan,
				});
				return {
					text: finalResponseText,
					toolCalls: recordedToolCalls,
					iterations: iteration,
					undoBatchId: effectiveUndoBatchId,
					compacted: hasCompacted,
					summary: currentSummary || undefined,
					tokenUsage: lastRecordedUsage,
					plan: activePlan,
				};
			}

			// CASE 2: Model returned tool_calls -> Execute tools in ReAct loop
			const restoredToolCalls = privacySession
				? toolCalls.map((tc) => ({
						...tc,
						function: {
							...tc.function,
							arguments: privacySession.restoreText(tc.function.arguments),
						},
					}))
				: toolCalls;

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
								arguments: privacySession.sanitizeText(tc.function.arguments),
							},
						}))
					: restoredToolCalls,
			};
			history.push(assistantToolMessage);

			if (content && !streamEmittedTokens) {
				emitHarnessEvent?.({ type: "token", text: content });
			}

			let shouldAbortRepeatedConfirmationLoop = false;
			let repeatedConfirmationMessage = "";

			for (const call of restoredToolCalls) {
				const dispatch = await toolDispatcher.dispatchToolCall(call, activePlan);
				activePlan = dispatch.activePlan;

				recordedToolCalls.push({
					tool: dispatch.toolName,
					args: dispatch.parsedArgs,
					result: dispatch.result,
				});

				const rawSerializedResult = JSON.stringify(dispatch.result) ?? "null";
				const serializedResult =
					rawSerializedResult.length > C1C4_SEMANTIC_PRUNER_MAX_TOKENS * 3
						? pruneToolResultToBudget(
								dispatch.result,
								C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
							).prunedText
						: rawSerializedResult;
				const toolMessageContent = privacySession
					? privacySession.sanitizeText(serializedResult)
					: serializedResult;

				// Append tool execution result message for model's next turn
				history.push({
					role: "tool",
					tool_call_id: call.id,
					content: toolMessageContent,
				});

				if (signal?.aborted) {
					onEvent?.({
						type: "error",
						error: "Запрос был прерван клиентом (Connection aborted)",
						code: "ABORTED",
					});
					return {
						text: finalResponseText,
						toolCalls: recordedToolCalls,
						iterations: iteration,
						aborted: true,
						compacted: hasCompacted,
						summary: currentSummary || undefined,
						tokenUsage: lastRecordedUsage,
						plan: activePlan,
					};
				}

				const resultRecord = isPlainRecord(dispatch.result)
					? dispatch.result
					: undefined;
				const isConfirmationRequiredResult =
					dispatch.isConfirmationRequired === true ||
					resultRecord?.status === "confirmation_required";

				if (isConfirmationRequiredResult) {
					const signature = `${call.function.name}::${call.function.arguments ?? ""}`;
					if (seenConfirmationCalls.has(signature)) {
						shouldAbortRepeatedConfirmationLoop = true;
						repeatedConfirmationMessage =
							typeof resultRecord?.message === "string"
								? resultRecord.message
								: "Действие требует подтверждения врача.";
						break;
					}
					seenConfirmationCalls.add(signature);
				}
			}

			if (shouldAbortRepeatedConfirmationLoop) {
				if (!finalResponseText.trim()) {
					finalResponseText = repeatedConfirmationMessage;
					onEvent?.({ type: "token", text: finalResponseText });
				}
				break;
			}

			// Check if iteration limit is reached after tool executions
			if (iteration >= maxIterations) {
				const fallbackNotice =
					"\n\n[Достигнут предел клинических итераций (maxIterations = 6). Все промежуточные вызовы инструментов сохранены.]";
				const restoredFinal = privacySession
					? privacySession.restoreText(finalResponseText)
					: finalResponseText;
				finalResponseText = `${restoredFinal}${fallbackNotice}`;
				emitHarnessEvent?.({ type: "token", text: fallbackNotice });
				emitHarnessEvent?.({
					type: "done",
					text: finalResponseText,
					toolCallsCount: recordedToolCalls.length,
					iterations: iteration,
					tokenUsage: lastRecordedUsage,
					compacted: hasCompacted,
					plan: activePlan,
				});
				return {
					text: finalResponseText,
					toolCalls: recordedToolCalls,
					iterations: iteration,
					undoBatchId: effectiveUndoBatchId,
					compacted: hasCompacted,
					summary: currentSummary || undefined,
					tokenUsage: lastRecordedUsage,
					plan: activePlan,
				};
			}
		} catch (turnErr: unknown) {
			if (signal?.aborted) {
				onEvent?.({
					type: "error",
					error: "Запрос был прерван клиентом (Connection aborted)",
					code: "ABORTED",
				});
				return {
					text: finalResponseText,
					toolCalls: recordedToolCalls,
					iterations: iteration,
					aborted: true,
					compacted: hasCompacted,
					summary: currentSummary || undefined,
					tokenUsage: lastRecordedUsage,
					plan: activePlan,
				};
			}

			const safeErrMsg =
				turnErr instanceof Error
					? maskKeysInText(turnErr.message)
					: "Внутренняя ошибка выполнения модели";

			// Fallback to high-IQ deterministic clinical ReAct engine when cloud LLM is unreachable or keys are exhausted
			const isKeyOrAuthError = isCloudLlmFailoverError(turnErr);

			if (isKeyOrAuthError && params.fallbackToDeterministicAgent !== false) {
				return await runDeterministicClinicalFallback(
					params,
					safeErrMsg,
					recordedToolCalls,
					activePlan,
					hasCompacted,
					currentSummary,
				);
			}

			if (
				turnErr instanceof AiByokKeyRequiredError ||
				turnErr instanceof AiQuotaExceededError ||
				turnErr instanceof AiQuotaOrganizationRequiredError ||
				turnErr instanceof AiPrivacyBlockedError
			) {
				onEvent?.({
					type: "error",
					error: safeErrMsg,
					code: turnErr.code,
				});
				throw turnErr;
			}

			onEvent?.({
				type: "error",
				error: safeErrMsg,
			});

			throw new Error(safeErrMsg);
		}
	}

	const restoredLoopText = privacySession
		? privacySession.restoreText(finalResponseText)
		: finalResponseText;
	finalResponseText = sanitizeClinicalAiOutput(stripReasoning(restoredLoopText));

	emitHarnessEvent?.({
		type: "done",
		text: finalResponseText,
		toolCallsCount: recordedToolCalls.length,
		iterations: iteration,
		tokenUsage: lastRecordedUsage,
		compacted: hasCompacted,
		plan: activePlan,
	});

	return {
		text: finalResponseText,
		toolCalls: recordedToolCalls,
		iterations: iteration,
		undoBatchId: effectiveUndoBatchId,
		compacted: hasCompacted,
		summary: currentSummary || undefined,
		tokenUsage: lastRecordedUsage,
		plan: activePlan,
	};
}
