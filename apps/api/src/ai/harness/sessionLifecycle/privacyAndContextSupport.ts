/**
 * privacyAndContextSupport.ts — Opt-in privacy session masking/restoration,
 * KV-cache-safe `<turn_context>` injection, device-switch notes, and compaction helpers.
 */

import type { AgentRouterChatMessage } from "../../agentRouterClient.js";
import type { AgentRuntimeMode } from "../../dentalTools.js";
import type { AgentHarnessEvent, AgentHarnessParams } from "../harnessTypes.js";
import {
	type CompactionTier,
	type ObservationMaskingHysteresisOptions,
	runObservationMaskingWithHysteresis,
	runStructuredCompactionPass,
} from "../resilience/index.js";
import { restoreStepOutcomeText } from "../stepOutcomeBuilder.js";
import { restoreTurnSummaryText } from "../turnSummaryExtractor.js";
import { AiPrivacySession, getActiveAiPrivacyContext } from "../../privacy/index.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

/**
 * Opt-in privacy session: enabled ONLY when `params.maskPhiData === true`.
 */
export function createHarnessPrivacySession(params: AgentHarnessParams): AiPrivacySession | null {
	if (params.maskPhiData !== true) {
		return null;
	}
	const activePrivacy = getActiveAiPrivacyContext();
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

export function scrubChatMessageWithSession(
	session: AiPrivacySession,
	message: AgentRouterChatMessage,
): AgentRouterChatMessage {
	const scrubbedContent =
		typeof message.content === "string"
			? message.role === "tool"
				? session.sanitizeJsonString(message.content)
				: session.sanitizeText(message.content)
			: undefined;
	return {
		...message,
		...(scrubbedContent !== undefined ? { content: scrubbedContent } : {}),
		...(typeof message.reasoning_content === "string"
			? { reasoning_content: session.sanitizeText(message.reasoning_content) }
			: {}),
		...(Array.isArray(message.tool_calls)
			? {
					tool_calls: message.tool_calls.map((tc) => ({
						...tc,
						function: {
							...tc.function,
							arguments: session.sanitizeJsonString(tc.function.arguments),
						},
					})),
				}
			: {}),
	};
}

export function restoreRecordUnknown(
	session: AiPrivacySession | null,
	value: unknown,
): Record<string, unknown> {
	if (!session) {
		return isPlainRecord(value) ? value : {};
	}
	const restored = session.restoreUnknownValue(value);
	return isPlainRecord(restored) ? restored : {};
}

export function createPrivacyAwareEventEmitter(
	onEvent: AgentHarnessParams["onEvent"],
	privacySession: AiPrivacySession | null,
): ((event: AgentHarnessEvent) => void) | undefined {
	if (!onEvent) {
		return undefined;
	}
	return (event: AgentHarnessEvent): void => {
		if (!privacySession) {
			onEvent(event);
			return;
		}
		if (event.type === "token" || event.type === "reasoning" || event.type === "step_note") {
			onEvent({ ...event, text: privacySession.restoreText(event.text) });
			return;
		}
		if (event.type === "tool_start") {
			onEvent({
				...event,
				args: restoreRecordUnknown(privacySession, event.args),
				...(event.narrationRu ? { narrationRu: privacySession.restoreText(event.narrationRu) } : {}),
			});
			return;
		}
		if (event.type === "confirmation_required") {
			onEvent({
				...event,
				args: restoreRecordUnknown(privacySession, event.args),
			});
			return;
		}
		if (event.type === "tool_end") {
			onEvent({
				...event,
				...(event.args ? { args: restoreRecordUnknown(privacySession, event.args) } : {}),
				...(event.stepOutcome
					? {
							stepOutcome: restoreStepOutcomeText(event.stepOutcome, (t) =>
								privacySession.restoreText(t),
							),
						}
					: {}),
			});
			return;
		}
		if (event.type === "turn_summary") {
			onEvent({
				...event,
				summary: restoreTurnSummaryText(event.summary, (t) => privacySession.restoreText(t)),
			});
			return;
		}
		if (event.type === "done") {
			onEvent({
				...event,
				text: privacySession.restoreText(event.text),
				...(event.turnSummary
					? {
							turnSummary: restoreTurnSummaryText(event.turnSummary, (t) =>
								privacySession.restoreText(t),
							),
						}
					: {}),
			});
			return;
		}
		onEvent(event);
	};
}

export interface StreamCleanDeltaEmitter {
	readonly emitCleanDelta: (cleanChunk: string) => void;
	readonly flushPendingTail: () => void;
}

export function createStreamCleanDeltaEmitter(
	privacySession: AiPrivacySession | null,
	onEvent: AgentHarnessParams["onEvent"],
	emitHarnessEvent: ((event: AgentHarnessEvent) => void) | undefined,
	onTokenEmitted: () => void,
): StreamCleanDeltaEmitter {
	let pendingStreamTail = "";

	const emitCleanDelta = (cleanChunk: string): void => {
		if (!cleanChunk) return;
		if (!privacySession) {
			onTokenEmitted();
			onEvent?.({ type: "token", text: cleanChunk });
			return;
		}
		const combined = pendingStreamTail + cleanChunk;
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
				onTokenEmitted();
				emitHarnessEvent?.({ type: "token", text: emitPart });
			}
		} else {
			pendingStreamTail = "";
			onTokenEmitted();
			emitHarnessEvent?.({ type: "token", text: combined });
		}
	};

	const flushPendingTail = (): void => {
		if (pendingStreamTail) {
			onTokenEmitted();
			emitHarnessEvent?.({ type: "token", text: pendingStreamTail });
			pendingStreamTail = "";
		}
	};

	return { emitCleanDelta, flushPendingTail };
}

export async function runContextCompactionPass(
	history: AgentRouterChatMessage[],
	leadingSystemCount: number,
	currentSummary: string,
	params: Pick<
		AgentHarnessParams,
		| "contextLimitTokens"
		| "compactThresholdTokens"
		| "slidingWindowRetainedTurns"
		| "forceCompact"
		| "summarizeWithLlm"
		| "knownPiiNames"
		| "signal"
		| "onEvent"
	>,
	meta: {
		readonly model?: string | undefined;
		readonly toolsTokens: number;
		readonly organizationId?: string | undefined;
		readonly userId?: string | undefined;
		readonly forceCompact?: boolean | undefined;
		readonly emergencyOverflow?: boolean | undefined;
	},
	privacySession: AiPrivacySession | null,
	emitEvent?: ((event: AgentHarnessEvent) => void) | undefined,
): Promise<{
	compacted: boolean;
	tier?: CompactionTier | undefined;
	history: AgentRouterChatMessage[];
	summary: string;
	beforeTokens: number;
	afterTokens: number;
	tokensSaved: number;
	workingContextBudgetTokens: number;
	contextFillPct: number;
}> {
	const compactResult = await runStructuredCompactionPass({
		history,
		leadingSystemCount,
		currentSummary,
		model: meta.model,
		contextLimitTokens: params.contextLimitTokens,
		compactThresholdTokens: params.compactThresholdTokens,
		toolsTokens: meta.toolsTokens,
		retainedRecentTurns: params.slidingWindowRetainedTurns,
		forceCompact: meta.forceCompact ?? params.forceCompact,
		emergencyOverflow: meta.emergencyOverflow,
		organizationId: meta.organizationId,
		userId: meta.userId,
		signal: params.signal,
		alreadyPhiSanitized: privacySession !== null,
		knownPiiNames: params.knownPiiNames,
		summarizeWithLlm: params.summarizeWithLlm,
	});

	if (!compactResult.compacted) {
		return {
			compacted: false,
			history,
			summary: currentSummary,
			beforeTokens: compactResult.beforeTokens,
			afterTokens: compactResult.afterTokens,
			tokensSaved: 0,
			workingContextBudgetTokens: compactResult.workingContextBudgetTokens,
			contextFillPct: compactResult.contextFillPct,
		};
	}

	const nextSummary = privacySession
		? privacySession.sanitizeText(compactResult.summary)
		: compactResult.summary;
	const compactedMessages = compactResult.history;
	const nextHistory = privacySession
		? compactedMessages.map((msg) => scrubChatMessageWithSession(privacySession, msg))
		: compactedMessages;

	const emitTarget = emitEvent ?? params.onEvent;
	emitTarget?.({
		type: "compact_triggered",
		beforeTokens: compactResult.beforeTokens,
		afterTokens: compactResult.afterTokens,
		tokensSaved: compactResult.tokensSaved,
		prunedToolOutputsCount: compactResult.prunedToolOutputsCount,
		compressedMessagesCount: compactResult.compressedMessagesCount,
		summary: nextSummary,
		...(compactResult.tier ? { compactionTier: compactResult.tier } : {}),
		workingContextBudgetTokens: compactResult.workingContextBudgetTokens,
		contextFillPct: compactResult.contextFillPct,
	});

	return {
		compacted: true,
		...(compactResult.tier ? { tier: compactResult.tier } : {}),
		history: nextHistory,
		summary: nextSummary,
		beforeTokens: compactResult.beforeTokens,
		afterTokens: compactResult.afterTokens,
		tokensSaved: compactResult.tokensSaved,
		workingContextBudgetTokens: compactResult.workingContextBudgetTokens,
		contextFillPct: compactResult.contextFillPct,
	};
}

/**
 * Tier-1 Batch Observation Masking with KV-Cache hysteresis.
 * When `options` is provided, uses hysteresis (`>= 65%` budget or `>= 6` heavy old tools) so the
 * prompt prefix remains byte-identical across turns and never churns KV-cache.
 * When called directly without options (legacy unit tests), preserves safe single-pass masking
 * with `keepLastTurns: 2` and `maxUnmaskedToolChars: 600` (and zero `[SAFETY_ANCHOR]` churn).
 */
export function applyObservationMaskingPass(
	history: AgentRouterChatMessage[],
	leadingSystemCount: number,
	options?: ObservationMaskingHysteresisOptions,
): AgentRouterChatMessage[] {
	const effectiveOptions: ObservationMaskingHysteresisOptions = options
		? options
		: {
				keepLastTurns: 2,
				maxUnmaskedToolChars: 600,
				minHeavyToolOutputsForBatch: 1,
				minHeavyToolCharsForBatch: 601,
			};
	const result = runObservationMaskingWithHysteresis(
		history,
		leadingSystemCount,
		effectiveOptions,
	);
	return result.history;
}

export function injectDynamicContextIntoLastUser(
	messages: readonly AgentRouterChatMessage[],
	dynamicContextContent: string,
): AgentRouterChatMessage[] {
	const trimmed = dynamicContextContent.trim();
	const copy = messages.map((m) => ({ ...m }));
	if (!trimmed) {
		return copy;
	}
	let lastUserIdx = -1;
	for (let i = copy.length - 1; i >= 0; i--) {
		if (copy[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	const contextBlock = `<turn_context>\n${trimmed}\n</turn_context>`;
	if (lastUserIdx === -1) {
		copy.push({ role: "user", content: contextBlock });
		return copy;
	}
	const target = copy[lastUserIdx];
	if (target) {
		const existingContent = typeof target.content === "string" ? target.content : "";
		copy[lastUserIdx] = {
			...target,
			content: existingContent.trim()
				? `${contextBlock}\n\n${existingContent}`
				: contextBlock,
		};
	}
	return copy;
}

export function appendNoteToLastUserTurnContext(
	messages: readonly AgentRouterChatMessage[],
	note: string,
): AgentRouterChatMessage[] {
	const trimmed = note.trim();
	if (!trimmed) return messages.map((m) => ({ ...m }));
	const copy = messages.map((m) => ({ ...m }));
	let lastUserIdx = -1;
	for (let i = copy.length - 1; i >= 0; i--) {
		if (copy[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	if (lastUserIdx === -1) {
		copy.push({ role: "user", content: `<turn_context>\n${trimmed}\n</turn_context>` });
		return copy;
	}
	const target = copy[lastUserIdx];
	if (target) {
		const existing = typeof target.content === "string" ? target.content : "";
		const closeTag = "</turn_context>";
		const closeIdx = existing.indexOf(closeTag);
		if (closeIdx >= 0) {
			copy[lastUserIdx] = {
				...target,
				content: `${existing.slice(0, closeIdx)}\n${trimmed}\n${existing.slice(closeIdx)}`,
			};
		} else {
			copy[lastUserIdx] = {
				...target,
				content: existing.trim()
					? `<turn_context>\n${trimmed}\n</turn_context>\n\n${existing}`
					: `<turn_context>\n${trimmed}\n</turn_context>`,
			};
		}
	}
	return copy;
}

export function buildDeviceSwitchContextNote(runtimeMode: AgentRuntimeMode): string {
	if (runtimeMode === "desktop_native") {
		return "[Смена устройства: ранее в этом диалоге использовались инструменты другого устройства; сейчас сессия открыта в DENTE Desktop (ПК): доступны все CRM-инструменты и локальные ПК-инструменты (с учётом уровня доверия и подтверждений), но мобильные инструменты телефона (mobile_ops) недоступны.]";
	}
	if (runtimeMode === "android_capacitor") {
		return "[Смена устройства: ранее в этом диалоге использовались локальные инструменты другого устройства; сейчас сессия открыта в мобильном приложении (android_capacitor): доступны CRM-инструменты и mobile_ops, локальные ПК-инструменты недоступны — честно предложи выполнить ПК-действие на компьютере.]";
	}
	return "[Смена устройства: ранее в этом диалоге использовались локальные инструменты другого устройства; сейчас сессия открыта в браузере (web_browser): доступны CRM-инструменты, локальные ПК- и мобильные инструменты недоступны — честно скажи, если действие требует настольного приложения или телефона.]";
}
