/**
 * @file apps/api/src/ai/harness/resilience/structuredCompactionEngine.ts
 * @description 4-Tier KV-Cache-First Context Compaction Engine (2026 Economics) for DENTE Agent Harness:
 * - Tier 1: Batch Observation Masking with hysteresis (zero per-turn KV-cache churn!)
 * - Tier 2: Structured 6-Section Clinical LLM Compaction via Lite offload + honest extractive fallback
 * - Tier 3: Reactive `context_length_exceeded` (HTTP 400) emergency recovery to 45% budget
 * - Manual `/compact` / `forceCompact` trigger + clean single-injection `initialSummary` handling.
 */

import {
	buildExecutiveSummaryBlock,
	computeContextFillPct,
	estimateConversationTokens,
	findCleanTurnCutIndex,
	pruneOldToolOutputs,
	resolveEffectiveContextBudget,
	type EffectiveContextBudget,
} from "@dental/shared/ai";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { offloadResearchTask } from "../../c1c4/offloadAndMarginShield.js";
import { isValidPrivacyOrgUuid } from "../../privacy/index.js";
import type { AgentRouterChatMessage } from "../../router/routerTypes.js";
import {
	extractSafetyAnchor,
	formatSafetyAnchorMessage,
	maskOldToolObservations,
} from "./observationMaskingAndCompactor.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

const logger = createApiLogger("structuredCompactionEngine");

export type CompactionTier =
	| "observation_masking"
	| "llm_structured"
	| "extractive_fallback"
	| "reactive_overflow";

export interface StructuredLlmSummaryRequest {
	readonly organizationId: string;
	readonly userId?: string | undefined;
	readonly topic: string;
	readonly promptText: string;
	readonly safetyAnchorBlock: string;
	readonly maxSummaryTokens: number;
	readonly signal?: AbortSignal | undefined;
	/** True when caller (`sessionLifecycle`) already applied `AiPrivacySession` masking to messages. */
	readonly alreadyPhiSanitized?: boolean | undefined;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
}

export type SummarizeWithLlmFn = (
	req: StructuredLlmSummaryRequest,
) => Promise<string | null>;

export interface ObservationMaskingHysteresisOptions {
	/** Economic working budget for hysteresis (65% trigger). */
	readonly workingContextBudget?: number | undefined;
	/** Effective prompt tokens (messages + tools + outputReserve). Computed automatically if omitted. */
	readonly effectivePromptTokens?: number | undefined;
	/** Keep last N logical turns unmasked (default: 4). */
	readonly keepLastTurns?: number | undefined;
	/** Tool outputs strictly longer than this char threshold count as heavy (default: 800). */
	readonly maxUnmaskedToolChars?: number | undefined;
	/** Min heavy unmasked tool outputs in old zone to trigger batch masking (default: 6). */
	readonly minHeavyToolOutputsForBatch?: number | undefined;
	/** Min combined chars of heavy unmasked tool outputs in old zone to trigger batch masking (default: 6000). */
	readonly minHeavyToolCharsForBatch?: number | undefined;
	/** Force batch masking regardless of hysteresis (e.g. before Tier-2 or emergency overflow). */
	readonly force?: boolean | undefined;
}

export interface ObservationMaskingPassResult {
	readonly history: AgentRouterChatMessage[];
	readonly maskedCount: number;
	readonly triggered: boolean;
	readonly safetyAnchorBlock: string;
}

export interface Tier2CompactionParams {
	readonly history: AgentRouterChatMessage[];
	readonly leadingSystemCount: number;
	readonly currentSummary: string;
	readonly model?: string | undefined;
	readonly contextLimitTokens?: number | undefined;
	readonly compactThresholdTokens?: number | undefined;
	readonly toolsTokens?: number | undefined;
	readonly outputReserveTokens?: number | undefined;
	readonly retainedRecentTurns?: number | undefined;
	readonly forceCompact?: boolean | undefined;
	readonly emergencyOverflow?: boolean | undefined;
	readonly organizationId?: string | undefined;
	readonly userId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly alreadyPhiSanitized?: boolean | undefined;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	readonly summarizeWithLlm?: SummarizeWithLlmFn | undefined;
}

export interface Tier2CompactionResult {
	readonly compacted: boolean;
	readonly tier?: CompactionTier | undefined;
	readonly history: AgentRouterChatMessage[];
	readonly summary: string;
	readonly beforeTokens: number;
	readonly afterTokens: number;
	readonly tokensSaved: number;
	readonly prunedToolOutputsCount: number;
	readonly compressedMessagesCount: number;
	readonly workingContextBudgetTokens: number;
	readonly contextFillPct: number;
}

const DEFAULT_KEEP_LAST_TURNS = 4;
const DEFAULT_MAX_UNMASKED_TOOL_CHARS = 800;
const DEFAULT_MIN_HEAVY_TOOL_OUTPUTS = 6;
const DEFAULT_MIN_HEAVY_TOOL_CHARS = 6_000;
const DEFAULT_LLM_COMPACTION_TIMEOUT_MS = 12_000;
const DEFAULT_TIER2_MAX_SUMMARY_TOKENS = 900;
const DEFAULT_TIER2_MAX_SUMMARY_CHARS = 4_000;
const EMERGENCY_MAX_TOOL_CHARS = 350;

export const CONVERSATION_SUMMARY_MARKER = "<conversation_summary>";
const SAFETY_ANCHOR_PREFIX = "[SAFETY_ANCHOR]";

function isSafetyAnchorMessage(msg: AgentRouterChatMessage): boolean {
	return (
		msg.role === "system" &&
		typeof msg.content === "string" &&
		msg.content.trimStart().startsWith(SAFETY_ANCHOR_PREFIX)
	);
}

export function isConversationSummaryMessage(msg: AgentRouterChatMessage): boolean {
	return (
		msg.role === "system" &&
		typeof msg.content === "string" &&
		msg.content.includes(CONVERSATION_SUMMARY_MARKER)
	);
}

export function buildConversationSummarySystemMessage(
	summaryText: string,
): AgentRouterChatMessage {
	const trimmed = summaryText.trim();
	return {
		role: "system",
		content: `[РЕЗЮМЕ ПРЕДЫДУЩЕГО ЭТАПА ВИЗИТА И ДИАЛОГА]:\n<conversation_summary>\n${trimmed}\n</conversation_summary>`,
	};
}

/**
 * Injects persisted `initialSummary` right after `frozenStaticPrefix` ONLY when non-empty
 * and not already present in `history` (prevents cross-request summary loss AND duplication).
 */
export function injectInitialSummaryIfNeeded(
	history: AgentRouterChatMessage[],
	leadingSystemCount: number,
	initialSummary: string | undefined,
): AgentRouterChatMessage[] {
	const trimmed = initialSummary?.trim() ?? "";
	if (!trimmed) {
		return history;
	}
	const alreadyPresent = history.some((msg) => isConversationSummaryMessage(msg));
	if (alreadyPresent) {
		return history;
	}
	const head = history.slice(0, leadingSystemCount);
	const tail = history.slice(leadingSystemCount);
	return [...head, buildConversationSummarySystemMessage(trimmed), ...tail];
}

function findOldZoneCutoffIndex(
	messages: readonly AgentRouterChatMessage[],
	keepLastTurns: number,
): number {
	const turnStarts: number[] = [];
	for (let i = 0; i < messages.length; i++) {
		if (messages[i]?.role === "user") {
			turnStarts.push(i);
		}
	}
	if (turnStarts.length === 0) {
		for (let i = 0; i < messages.length; i++) {
			const m = messages[i];
			if (m?.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
				turnStarts.push(i);
			}
		}
	}
	if (turnStarts.length <= keepLastTurns) {
		return 0;
	}
	return turnStarts[turnStarts.length - keepLastTurns] ?? 0;
}

function countHeavyUnmaskedToolsInOldZone(
	messages: readonly AgentRouterChatMessage[],
	keepLastTurns: number,
	maxUnmaskedToolChars: number,
): { count: number; totalChars: number } {
	const oldEnd = findOldZoneCutoffIndex(messages, keepLastTurns);
	if (oldEnd <= 0) {
		return { count: 0, totalChars: 0 };
	}
	let count = 0;
	let totalChars = 0;
	for (let i = 0; i < oldEnd; i++) {
		const msg = messages[i];
		if (
			msg?.role === "tool" &&
			typeof msg.content === "string" &&
			msg.content.length > maxUnmaskedToolChars &&
			!msg.content.includes("[masked: call=")
		) {
			count++;
			totalChars += msg.content.length;
		}
	}
	return { count, totalChars };
}

function insertBeforeLastUserMessage(
	messages: readonly AgentRouterChatMessage[],
	systemContent: string,
): AgentRouterChatMessage[] {
	const trimmed = systemContent.trim();
	if (!trimmed) {
		return [...messages];
	}
	const copy = [...messages];
	let lastUserIdx = -1;
	for (let i = copy.length - 1; i >= 0; i--) {
		if (copy[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	const sysMsg: AgentRouterChatMessage = { role: "system", content: trimmed };
	if (lastUserIdx <= 0) {
		return [sysMsg, ...copy];
	}
	copy.splice(lastUserIdx, 0, sysMsg);
	return copy;
}

/**
 * Tier 1: Batch Observation Masking with strict KV-Cache Hysteresis.
 *
 * ZERO-CHURN GUARANTEE:
 * - Does NOT mutate old `role: "tool"` messages on every turn!
 * - Fires ONLY in batch bursts when:
 *   (a) `effectivePromptTokens >= Math.floor(workingContextBudget * 0.65)`, OR
 *   (b) Old zone (before last `keepLastTurns=4`) accumulated `>= 6` heavy unmasked tool outputs
 *       (`> 800` chars each) OR `>= 6_000` combined chars of heavy unmasked tool outputs, OR
 *   (c) `options.force === true`.
 * - Between bursts, returns the EXACT SAME `history` reference byte-for-byte (100% KV-cache hit!).
 */
export function runObservationMaskingWithHysteresis(
	history: AgentRouterChatMessage[],
	leadingSystemCount: number,
	options: ObservationMaskingHysteresisOptions = {},
): ObservationMaskingPassResult {
	if (history.length <= leadingSystemCount + 3) {
		return { history, maskedCount: 0, triggered: false, safetyAnchorBlock: "" };
	}

	const keepLastTurns = Math.max(1, options.keepLastTurns ?? DEFAULT_KEEP_LAST_TURNS);
	const maxUnmaskedToolChars = Math.max(
		64,
		options.maxUnmaskedToolChars ?? DEFAULT_MAX_UNMASKED_TOOL_CHARS,
	);
	const minHeavyCount = Math.max(
		1,
		options.minHeavyToolOutputsForBatch ?? DEFAULT_MIN_HEAVY_TOOL_OUTPUTS,
	);
	const minHeavyChars = Math.max(
		maxUnmaskedToolChars,
		options.minHeavyToolCharsForBatch ?? DEFAULT_MIN_HEAVY_TOOL_CHARS,
	);

	const systemHead = history.slice(0, leadingSystemCount);
	const body = history.slice(leadingSystemCount);
	const existingAnchors = body.filter(isSafetyAnchorMessage);
	const bodyWithoutAnchor =
		existingAnchors.length > 0 ? body.filter((msg) => !isSafetyAnchorMessage(msg)) : body;

	const heavyStats = countHeavyUnmaskedToolsInOldZone(
		bodyWithoutAnchor,
		keepLastTurns,
		maxUnmaskedToolChars,
	);
	if (heavyStats.count === 0) {
		// Nothing eligible to mask in old zone -> NEVER rewrite existing history or anchor!
		return {
			history,
			maskedCount: 0,
			triggered: false,
			safetyAnchorBlock: existingAnchors[0]?.content ?? "",
		};
	}

	const workingBudget = options.workingContextBudget;
	const effectivePromptTokens =
		options.effectivePromptTokens ?? estimateConversationTokens(history);
	const tier1TokenThreshold =
		workingBudget !== undefined && workingBudget > 0
			? Math.floor(workingBudget * 0.65)
			: undefined;

	const exceedsTokenHysteresis =
		tier1TokenThreshold !== undefined && effectivePromptTokens >= tier1TokenThreshold;
	const exceedsBatchHysteresis =
		heavyStats.count >= minHeavyCount || heavyStats.totalChars >= minHeavyChars;

	if (!options.force && !exceedsTokenHysteresis && !exceedsBatchHysteresis) {
		// Stay byte-identical to preserve KV-cache prefix across turns!
		return {
			history,
			maskedCount: 0,
			triggered: false,
			safetyAnchorBlock: existingAnchors[0]?.content ?? "",
		};
	}

	const seedAnchor =
		existingAnchors.length > 0 ? extractSafetyAnchor(existingAnchors) : undefined;
	const masked = maskOldToolObservations(bodyWithoutAnchor, {
		keepLastTurns,
		maxUnmaskedToolChars,
		...(seedAnchor ? { seedAnchor } : {}),
	});

	if (masked.maskedCount === 0) {
		return {
			history,
			maskedCount: 0,
			triggered: false,
			safetyAnchorBlock: existingAnchors[0]?.content ?? masked.safetyAnchorBlock,
		};
	}

	const nextAnchor = masked.safetyAnchorBlock.trim();
	const nextBody = nextAnchor
		? insertBeforeLastUserMessage(masked.messages, nextAnchor)
		: masked.messages;

	return {
		history: [...systemHead, ...nextBody],
		maskedCount: masked.maskedCount,
		triggered: true,
		safetyAnchorBlock: nextAnchor,
	};
}

/**
 * Formats the 6-section structured clinical compaction prompt for Tier-2 Lite-LLM summarization.
 */
export function buildStructuredClinicalCompactionPrompt(params: {
	readonly olderMessages: readonly AgentRouterChatMessage[];
	readonly previousSummary: string;
	readonly safetyAnchorBlock: string;
}): string {
	const renderedTurns: string[] = [];
	for (const msg of params.olderMessages) {
		const roleLabel =
			msg.role === "user"
				? "Врач"
				: msg.role === "assistant"
					? "Ассистент"
					: msg.role === "tool"
						? "Инструмент"
						: "Система";
		const content = typeof msg.content === "string" ? msg.content.trim() : "";
		const clipped = content.length > 1_200 ? `${content.slice(0, 1_197)}...` : content;
		const toolCallNames = Array.isArray(msg.tool_calls)
			? msg.tool_calls.map((tc) => tc.function.name).join(", ")
			: "";
		if (clipped || toolCallNames) {
			const callNote = toolCallNames ? ` [вызовы: ${toolCallNames}]` : "";
			renderedTurns.push(`${roleLabel}${callNote}: ${clipped || "(без текста)"}`);
		}
	}

	return [
		"Сожми историю клинической сессии DENTE CRM строго в 6 кратких секций (без вступлений и воды):",
		"1. Цель врача — главная задача визита/запроса.",
		"2. Выполненные действия и ID — созданные/обновлённые записи, зубы FDI (11–48/51–85), диагнозы МКБ-10, суммы в копейках/рублях, ID записей/счетов/планов.",
		"3. Ошибки и отказы — какие шаги не прошли или требуют подтверждения.",
		"4. Открытые шаги — что ещё осталось сделать.",
		"5. Ограничения и факторы — аллергии, соматика, режим устройства, запреты.",
		"6. Клинический контекст — ключевые факты карты, если не вошли выше.",
		"Правила: не выдумывай факты, сохрани маркеры [ФИО_1]/[ТЕЛ_1] дословно, используй живой клинический русский без номеров ведомственных форм и приказов.",
		params.safetyAnchorBlock ? `\nОбязательный якорь фактов:\n${params.safetyAnchorBlock}` : "",
		params.previousSummary.trim()
			? `\nПредыдущее резюме сессии:\n${params.previousSummary.trim()}`
			: "",
		`\nСжимаемые ходы:\n${renderedTurns.join("\n")}`,
	]
		.filter((part) => part.length > 0)
		.join("\n");
}

function ensurePinnedAnchorInSummary(
	llmSummary: string,
	safetyAnchorBlock: string,
	extractiveReference: string,
	maxChars: number,
): string {
	const cleaned = llmSummary.trim();
	const trimmedAnchor = safetyAnchorBlock.trim();

	// Ensure [SAFETY_ANCHOR] is always pinned verbatim at line 1
	let assembled = cleaned;
	if (trimmedAnchor && !cleaned.includes(trimmedAnchor)) {
		assembled = `${trimmedAnchor}\n\n${cleaned}`;
	}

	// Preserve [Клинические и системные данные сессии] if LLM dropped FDI/ICD/amounts
	const clinicalHeaderIdx = extractiveReference.indexOf("[Клинические и системные данные сессии]:");
	if (clinicalHeaderIdx >= 0) {
		const rest = extractiveReference.slice(clinicalHeaderIdx);
		const endOfBlock = rest.indexOf("\n\n");
		const clinicalBlock = (endOfBlock >= 0 ? rest.slice(0, endOfBlock) : rest).trim();
		const hasFdiOrHeader =
			assembled.includes("[Клинические и системные данные сессии]:") ||
			assembled.includes("FDI");
		if (clinicalBlock && !hasFdiOrHeader) {
			assembled = trimmedAnchor
				? `${trimmedAnchor}\n\n${clinicalBlock}\n\n${cleaned.replace(trimmedAnchor, "").trim()}`
				: `${clinicalBlock}\n\n${cleaned}`;
		}
	}

	if (assembled.length <= maxChars) {
		return assembled.trim();
	}

	// Pin anchor + trim tail of narrative cleanly without touching the anchor
	if (trimmedAnchor && assembled.startsWith(trimmedAnchor)) {
		const narrativeBudget = Math.max(120, maxChars - trimmedAnchor.length - 4);
		const narrative = assembled.slice(trimmedAnchor.length).trim();
		return `${trimmedAnchor}\n\n${narrative.slice(0, narrativeBudget).trim()}`;
	}
	return assembled.slice(0, maxChars).trim();
}

/**
 * Default production Tier-2 LLM summarizer wired to `offloadResearchTask` (Lite model,
 * strictly OUTSIDE any PG transaction, `<= 12s` timeout, honest null return on offline fallback).
 */
export async function defaultOffloadLlmSummarizer(
	req: StructuredLlmSummaryRequest,
): Promise<string | null> {
	if (!isValidPrivacyOrgUuid(req.organizationId)) {
		return null;
	}
	try {
		const offloadRes = await offloadResearchTask(
			{
				organizationId: req.organizationId,
				userId: req.userId,
				topic: req.topic,
				rawContext: req.promptText,
				maxSummaryTokens: req.maxSummaryTokens,
				// Avoid double-masking PII when sessionLifecycle already scrubbed text with AiPrivacySession
				...(req.alreadyPhiSanitized ? {} : { knownPiiNames: req.knownPiiNames }),
				signal: req.signal,
			},
			{
				timeoutMs: DEFAULT_LLM_COMPACTION_TIMEOUT_MS,
			},
		);
		if (offloadRes.mode === "lite_model" && offloadRes.summaryText.trim().length >= 30) {
			return offloadRes.summaryText.trim();
		}
		return null;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: req.organizationId },
			"[structuredCompactionEngine] Tier-2 Lite LLM summarizer failed; falling back to deterministic clinical extractor",
		);
		return null;
	}
}

/**
 * Counts how many recent messages correspond to `retainedLogicalTurns` logical turns.
 * Ensures clean cut boundaries that preserve tool pairs.
 */
function computeRetainedSliceTargetIndex(
	dialogueMessages: readonly AgentRouterChatMessage[],
	retainedLogicalTurns: number,
): number {
	const userStarts: number[] = [];
	for (let i = 0; i < dialogueMessages.length; i++) {
		if (dialogueMessages[i]?.role === "user") {
			userStarts.push(i);
		}
	}
	if (userStarts.length > retainedLogicalTurns) {
		return userStarts[userStarts.length - retainedLogicalTurns] ?? 1;
	}
	// Single-user multi-step ReAct chain: keep roughly `retainedLogicalTurns * 2` tail messages
	return Math.max(1, dialogueMessages.length - Math.max(2, retainedLogicalTurns * 2));
}

function clipLongHotToolOutputsForEmergency(
	messages: readonly AgentRouterChatMessage[],
): { messages: AgentRouterChatMessage[]; prunedCount: number } {
	let prunedCount = 0;
	const next = messages.map((msg) => {
		if (
			msg.role === "tool" &&
			typeof msg.content === "string" &&
			msg.content.length > EMERGENCY_MAX_TOOL_CHARS
		) {
			prunedCount++;
			return {
				...msg,
				content: `${msg.content.slice(0, EMERGENCY_MAX_TOOL_CHARS)}… [сокращено из-за лимита окна контекста]`,
			};
		}
		return msg;
	});
	return { messages: next, prunedCount };
}

/**
 * Tier 2 + Tier 3 Structured Clinical Context Compaction Runner.
 *
 * - Runs strictly OUTSIDE any PostgreSQL transaction.
 * - First attempts Tier-1 batch observation masking; if still >= 82% of workingContextBudget
 *   (or `forceCompact` / `emergencyOverflow`), slices history at a clean turn boundary
 *   (never splitting `assistant.tool_calls` from `role: "tool"`), builds a pinned `[SAFETY_ANCHOR]`,
 *   calls Lite-LLM (`summarizeWithLlm` / `offloadResearchTask`, <= 12s timeout), and falls back
 *   honestly to `buildExecutiveSummaryBlock` with permanent clinical header pinning.
 */
export async function runStructuredCompactionPass(
	params: Tier2CompactionParams,
): Promise<Tier2CompactionResult> {
	const budget: EffectiveContextBudget = resolveEffectiveContextBudget({
		model: params.model,
		contextLimitTokens: params.contextLimitTokens,
		compactThresholdTokens: params.compactThresholdTokens,
		toolsTokens: params.toolsTokens,
		outputReserveTokens: params.outputReserveTokens,
	});

	const rawHistoryTokens = estimateConversationTokens(params.history);
	const beforeTokens = rawHistoryTokens + budget.toolsTokens + budget.outputReserveTokens;
	const initialFillPct = computeContextFillPct(beforeTokens, budget.workingContextBudget);

	const isEmergency = params.emergencyOverflow === true;
	const isForced = params.forceCompact === true || isEmergency;
	const triggerThreshold = isEmergency
		? budget.emergencyTargetTokens
		: budget.tier2ThresholdTokens;

	if (!isForced && beforeTokens < triggerThreshold) {
		return {
			compacted: false,
			history: params.history,
			summary: params.currentSummary,
			beforeTokens,
			afterTokens: beforeTokens,
			tokensSaved: 0,
			prunedToolOutputsCount: 0,
			compressedMessagesCount: 0,
			workingContextBudgetTokens: budget.workingContextBudget,
			contextFillPct: initialFillPct,
		};
	}

	// Step 1: Attempt Tier-1 batch masking first to shed bulky tool payloads cleanly
	const tier1KeepTurns = isEmergency ? 2 : 4;
	const tier1 = runObservationMaskingWithHysteresis(
		params.history,
		params.leadingSystemCount,
		{
			workingContextBudget: budget.workingContextBudget,
			effectivePromptTokens: beforeTokens,
			keepLastTurns: tier1KeepTurns,
			maxUnmaskedToolChars: isEmergency ? EMERGENCY_MAX_TOOL_CHARS : DEFAULT_MAX_UNMASKED_TOOL_CHARS,
			force: true,
		},
	);

	let workingHistory = tier1.history;
	let prunedToolOutputsCount = tier1.maskedCount;
	const afterTier1Tokens =
		estimateConversationTokens(workingHistory) + budget.toolsTokens + budget.outputReserveTokens;

	if (!isForced && afterTier1Tokens < budget.tier2ThresholdTokens) {
		return {
			compacted: tier1.maskedCount > 0,
			...(tier1.maskedCount > 0 ? { tier: "observation_masking" as const } : {}),
			history: workingHistory,
			summary: params.currentSummary,
			beforeTokens,
			afterTokens: afterTier1Tokens,
			tokensSaved: Math.max(0, beforeTokens - afterTier1Tokens),
			prunedToolOutputsCount,
			compressedMessagesCount: 0,
			workingContextBudgetTokens: budget.workingContextBudget,
			contextFillPct: computeContextFillPct(afterTier1Tokens, budget.workingContextBudget),
		};
	}

	// Step 2: Separate pinned static system head, prior summary/anchor messages, and dialogue body
	const systemHead = workingHistory.slice(0, params.leadingSystemCount);
	const tail = workingHistory.slice(params.leadingSystemCount);

	const dialogueMessages = tail.filter(
		(msg) => !isSafetyAnchorMessage(msg) && !isConversationSummaryMessage(msg),
	);

	if (dialogueMessages.length < 2) {
		// Even in emergency with 1-2 messages, try clipping oversized tool outputs
		if (isEmergency) {
			const clipped = clipLongHotToolOutputsForEmergency(workingHistory);
			const emergencyAfter =
				estimateConversationTokens(clipped.messages) +
				budget.toolsTokens +
				budget.outputReserveTokens;
			return {
				compacted: clipped.prunedCount > 0 || prunedToolOutputsCount > 0,
				tier: "reactive_overflow",
				history: clipped.messages,
				summary: params.currentSummary,
				beforeTokens,
				afterTokens: emergencyAfter,
				tokensSaved: Math.max(0, beforeTokens - emergencyAfter),
				prunedToolOutputsCount: prunedToolOutputsCount + clipped.prunedCount,
				compressedMessagesCount: 0,
				workingContextBudgetTokens: budget.workingContextBudget,
				contextFillPct: computeContextFillPct(emergencyAfter, budget.workingContextBudget),
			};
		}
		return {
			compacted: false,
			history: params.history,
			summary: params.currentSummary,
			beforeTokens,
			afterTokens: beforeTokens,
			tokensSaved: 0,
			prunedToolOutputsCount: 0,
			compressedMessagesCount: 0,
			workingContextBudgetTokens: budget.workingContextBudget,
			contextFillPct: initialFillPct,
		};
	}

	// Extract full-session SafetyAnchor across entire history + previousSummary (zero amnesia!)
	const anchorSources: AgentRouterChatMessage[] = [
		...(params.currentSummary.trim()
			? [{ role: "system" as const, content: params.currentSummary }]
			: []),
		...workingHistory,
	];
	const safetyAnchor = extractSafetyAnchor(anchorSources);
	const safetyAnchorBlock = formatSafetyAnchorMessage(safetyAnchor);

	const retainedTurns = isEmergency
		? 2
		: Math.max(1, params.retainedRecentTurns ?? DEFAULT_KEEP_LAST_TURNS);

	// Also run shared Level-1 pruning on older dialogue tool outputs
	const sharedPruned = pruneOldToolOutputs(
		dialogueMessages,
		Math.max(2, retainedTurns),
		isEmergency ? EMERGENCY_MAX_TOOL_CHARS : DEFAULT_MAX_UNMASKED_TOOL_CHARS,
	);
	prunedToolOutputsCount += sharedPruned.prunedCount;
	const prunedDialogue = sharedPruned.prunedMessages;

	const targetCut = computeRetainedSliceTargetIndex(prunedDialogue, retainedTurns);
	const cutIndex = findCleanTurnCutIndex(prunedDialogue, targetCut);

	const olderSlice = cutIndex > 0 ? prunedDialogue.slice(0, cutIndex) : [];
	let hotSlice = cutIndex > 0 ? prunedDialogue.slice(cutIndex) : prunedDialogue;

	if (isEmergency) {
		const clippedHot = clipLongHotToolOutputsForEmergency(hotSlice);
		hotSlice = clippedHot.messages;
		prunedToolOutputsCount += clippedHot.prunedCount;
	}

	// If single-turn dialogue had no split point and forceCompact was requested, summarize all except last user/assistant message
	const effectiveOlderSlice =
		olderSlice.length > 0
			? olderSlice
			: isForced && prunedDialogue.length >= 2
				? prunedDialogue.slice(0, 1)
				: [];
	const effectiveHotSlice =
		olderSlice.length > 0
			? hotSlice
			: isForced && prunedDialogue.length >= 2
				? prunedDialogue.slice(1)
				: hotSlice;

	if (effectiveOlderSlice.length === 0) {
		const unchangedAfter =
			estimateConversationTokens([...systemHead, ...effectiveHotSlice]) +
			budget.toolsTokens +
			budget.outputReserveTokens;
		return {
			compacted: prunedToolOutputsCount > 0,
			...(prunedToolOutputsCount > 0
				? { tier: isEmergency ? ("reactive_overflow" as const) : ("observation_masking" as const) }
				: {}),
			history: [...systemHead, ...effectiveHotSlice],
			summary: params.currentSummary,
			beforeTokens,
			afterTokens: unchangedAfter,
			tokensSaved: Math.max(0, beforeTokens - unchangedAfter),
			prunedToolOutputsCount,
			compressedMessagesCount: 0,
			workingContextBudgetTokens: budget.workingContextBudget,
			contextFillPct: computeContextFillPct(unchangedAfter, budget.workingContextBudget),
		};
	}

	// Build deterministic extractive summary first (serves both as safety reference and offline fallback)
	const extractiveSummary = buildExecutiveSummaryBlock(
		effectiveOlderSlice,
		params.currentSummary,
		DEFAULT_TIER2_MAX_SUMMARY_CHARS,
		{ safetyAnchorBlock },
	);

	let finalSummary = extractiveSummary;
	let usedTier: CompactionTier = isEmergency ? "reactive_overflow" : "extractive_fallback";

	// Attempt Tier-2 Structured Clinical LLM Compaction (via DI callback or default Lite offload)
	const llmSummarizer: SummarizeWithLlmFn | undefined =
		params.summarizeWithLlm ??
		(params.organizationId && isValidPrivacyOrgUuid(params.organizationId)
			? defaultOffloadLlmSummarizer
			: undefined);

	if (llmSummarizer && !params.signal?.aborted) {
		try {
			const promptText = buildStructuredClinicalCompactionPrompt({
				olderMessages: effectiveOlderSlice,
				previousSummary: params.currentSummary,
				safetyAnchorBlock,
			});
			const llmText = await llmSummarizer({
				organizationId: params.organizationId ?? "",
				userId: params.userId,
				topic: "Сжатие клинической сессии ассистента DENTE CRM",
				promptText,
				safetyAnchorBlock,
				maxSummaryTokens: DEFAULT_TIER2_MAX_SUMMARY_TOKENS,
				signal: params.signal,
				alreadyPhiSanitized: params.alreadyPhiSanitized,
				knownPiiNames: params.knownPiiNames,
			});
			if (typeof llmText === "string" && llmText.trim().length >= 20) {
				finalSummary = ensurePinnedAnchorInSummary(
					llmText,
					safetyAnchorBlock,
					extractiveSummary,
					DEFAULT_TIER2_MAX_SUMMARY_CHARS,
				);
				if (!isEmergency) {
					usedTier = "llm_structured";
				}
			}
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"[structuredCompactionEngine] Tier-2 summarizeWithLlm threw; falling back to extractive clinical summary",
			);
		}
	}

	const summaryMessage = buildConversationSummarySystemMessage(finalSummary);
	const nextHistory: AgentRouterChatMessage[] = [
		...systemHead,
		summaryMessage,
		...effectiveHotSlice,
	];

	const afterTokens =
		estimateConversationTokens(nextHistory) + budget.toolsTokens + budget.outputReserveTokens;

	return {
		compacted: true,
		tier: usedTier,
		history: nextHistory,
		summary: finalSummary,
		beforeTokens,
		afterTokens,
		tokensSaved: Math.max(0, beforeTokens - afterTokens),
		prunedToolOutputsCount,
		compressedMessagesCount: effectiveOlderSlice.length,
		workingContextBudgetTokens: budget.workingContextBudget,
		contextFillPct: computeContextFillPct(afterTokens, budget.workingContextBudget),
	};
}

/**
 * Tier-3 detector: matches HTTP 400 / provider errors caused by context window overflow
 * (`context_length_exceeded`, `maximum context length`, `too many tokens`, `prompt is too long`, etc.).
 */
export function isContextLengthExceededError(err: unknown): boolean {
	if (!err) return false;
	const rec = isPlainRecord(err) ? err : undefined;
	const statusCode =
		typeof rec?.status === "number"
			? rec.status
			: typeof rec?.statusCode === "number"
				? rec.statusCode
				: undefined;
	const errCode = typeof rec?.code === "string" ? rec.code.toLowerCase() : "";
	if (errCode === "context_length_exceeded" || errCode === "prompt_too_long") {
		return true;
	}

	const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
	const matchesOverflowPattern =
		msg.includes("context_length_exceeded") ||
		msg.includes("maximum context length") ||
		msg.includes("token count exceeds") ||
		msg.includes("exceeds the maximum number of tokens") ||
		msg.includes("exceeds the maximum context") ||
		msg.includes("prompt is too long") ||
		msg.includes("too many tokens") ||
		(msg.includes("context window") && (msg.includes("exceed") || msg.includes("limit"))) ||
		(msg.includes("token limit") && (msg.includes("exceed") || msg.includes("400")));

	if (!matchesOverflowPattern) {
		return false;
	}
	// Do not confuse HTTP 429 rate-limit TPM messages with HTTP 400 context overflow
	if (statusCode === 429 || msg.includes("rate limit") || msg.includes("429")) {
		return false;
	}
	return statusCode === undefined || statusCode === 400 || statusCode === 413 || statusCode === 422;
}

/**
 * Checks whether the latest user message is an explicit manual `/compact` slash command.
 */
export function isManualCompactCommand(messages: readonly AgentRouterChatMessage[]): boolean {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg?.role === "user") {
			const content = typeof msg.content === "string" ? msg.content.trim() : "";
			return /^\/compact(?:\s+.*)?$/i.test(content);
		}
	}
	return false;
}
