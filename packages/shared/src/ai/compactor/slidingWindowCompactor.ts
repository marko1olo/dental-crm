/**
 * @file packages/shared/src/ai/compactor/slidingWindowCompactor.ts
 * @description Levels 1-3 Auto-Compaction Pipeline: Tool Output Pruning, Executive Summary, Sliding Window, and Snapshots.
 */

import { isPlainRecord } from "../../apiClient/httpClient.js";
import {
	estimateConversationTokens,
	resolveEffectiveContextBudget,
	type ChatMessageLike,
} from "../tokenCounter.js";
import {
	type CompactedHistoryResult,
	type CompactMemorySnapshot,
	DEFAULT_MAX_SUMMARY_CHARS,
	DEFAULT_MAX_TOOL_OUTPUT_CHARS,
	DEFAULT_RETAINED_RECENT_TURNS,
	extractEntitiesFromDialogue,
	shouldCompactContext,
	type TokenCompactorOptions,
} from "./compactorTypesAndEntities.js";

/**
 * Level 1: Tool Output Pruning.
 * Scans older messages and replaces multi-line bulky tool results with concise, structured stubs.
 * Invariant: Never modifies messages inside the recent hot turns; preserves tool_call_id pairs.
 */
export function pruneOldToolOutputs<TMessage extends ChatMessageLike>(
	messages: TMessage[],
	retainedRecentTurns: number = DEFAULT_RETAINED_RECENT_TURNS,
	maxToolOutputChars: number = DEFAULT_MAX_TOOL_OUTPUT_CHARS,
): { prunedMessages: TMessage[]; prunedCount: number; bytesSaved: number } {
	if (!messages || messages.length <= retainedRecentTurns) {
		return { prunedMessages: messages, prunedCount: 0, bytesSaved: 0 };
	}

	const cutIndex = Math.max(1, messages.length - retainedRecentTurns);
	let prunedCount = 0;
	let bytesSaved = 0;

	const prunedMessages: TMessage[] = messages.map((msg, idx) => {
		// Only prune tool messages that are older than the hot context
		if (idx >= cutIndex || msg.role !== "tool") {
			return msg;
		}

		const rawContent = msg.content || "";
		if (rawContent.length <= maxToolOutputChars) {
			return msg;
		}

		const originalLength = rawContent.length;
		const lineCount = rawContent.split(/\r?\n/).length;

		// Extract clinical indicators or JSON status
		let statusIndicator = "выполнено успешно";
		let keyExtract = "";

		try {
			const parsed = JSON.parse(rawContent);
			if (typeof parsed === "object" && parsed !== null) {
				if (parsed.success === false || parsed.error) {
					statusIndicator = `ошибка: ${parsed.error || parsed.message || "сбой"}`;
				} else if (parsed.status) {
					statusIndicator = `статус: ${parsed.status}`;
				}

				const keys = Object.keys(parsed).filter((k) => k !== "success" && k !== "error");
				if (keys.length > 0) {
					keyExtract = `содержит поля [${keys.slice(0, 5).join(", ")}]`;
				}
			}
		} catch {
			// Plain text or log output
			const firstLine = rawContent.split(/\r?\n/)[0]?.slice(0, 80) || "";
			keyExtract = firstLine ? `фрагмент: "${firstLine}..."` : "";
		}

		const summaryStub = `[Результат инструмента сокращен: ${lineCount} строк (${originalLength} симв.). Статус: ${statusIndicator}. ${keyExtract}]`.trim();

		prunedCount++;
		bytesSaved += originalLength - summaryStub.length;

		return {
			...msg,
			content: summaryStub,
		};
	});

	return { prunedMessages, prunedCount, bytesSaved };
}

/**
 * Formats a clean, high-density executive summary line for a compressed turn.
 */
function formatTurnForExecutiveSummary(msg: ChatMessageLike): string | null {
	const role = msg.role;
	const content = (msg.content || "").trim().replace(/\s+/g, " ");

	if (!content && (!msg.tool_calls || msg.tool_calls.length === 0)) {
		return null;
	}

	const roleLabel =
		role === "user"
			? "Врач"
			: role === "assistant"
				? "Ассистент"
				: role === "tool"
					? "Инструмент"
					: "Система";

	const lines: string[] = [];

	if (content) {
		const truncated = content.length > 200 ? `${content.slice(0, 197)}...` : content;
		lines.push(`• [${roleLabel}]: ${truncated}`);
	}

	if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
		const toolNames = msg.tool_calls
			.map((tc: unknown) => {
				if (isPlainRecord(tc)) {
					const fnName = isPlainRecord(tc.function) && typeof tc.function.name === "string"
						? tc.function.name
						: "";
					const directName = typeof tc.name === "string" ? tc.name : "";
					return fnName || directName || "tool";
				}
				return "tool";
			})
			.join(", ");
		lines.push(`  ↳ Вызовы инструментов: ${toolNames}`);
	}

	return lines.join("\n");
}

const PINNED_CLINICAL_HEADER = "[Клинические и системные данные сессии]:";
const CHRONOLOGY_TRUNCATED_MARKER = "[...ранняя хронология сокращена...]";

function extractSafetyAnchorLines(text: string): string[] {
	if (!text) return [];
	const seen = new Set<string>();
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (trimmed.startsWith("[SAFETY_ANCHOR]") && trimmed.length > "[SAFETY_ANCHOR]".length) {
			seen.add(trimmed);
		}
	}
	return Array.from(seen);
}

/**
 * Strips previously pinned `[SAFETY_ANCHOR]` and `[Клинические и системные данные сессии]`
 * sections from `previousSummary` before re-merging chronology, so repeated compactions
 * never duplicate headers while all clinical facts are re-extracted and pinned fresh at top.
 */
function extractNarrativeChronologyFromPreviousSummary(previousSummary: string): string {
	const blocks = previousSummary
		.trim()
		.split(/\n{2,}/)
		.map((b) => b.trim())
		.filter((b) => b.length > 0);
	const kept: string[] = [];
	for (const block of blocks) {
		if (block.startsWith("[SAFETY_ANCHOR]")) {
			continue;
		}
		if (block.startsWith(PINNED_CLINICAL_HEADER)) {
			continue;
		}
		kept.push(block);
	}
	return kept.join("\n\n").trim();
}

/**
 * Trims ONLY the oldest start of `chronologyText` to fit `maxChars`, keeping the latest
 * dialogue turns intact and preferring clean line boundaries.
 */
function trimOldestChronology(chronologyText: string, maxChars: number): string {
	if (maxChars <= 0) return "";
	if (chronologyText.length <= maxChars) return chronologyText;

	const prefix = `${CHRONOLOGY_TRUNCATED_MARKER}\n`;
	const available = maxChars - prefix.length;
	if (available <= 32) {
		return "";
	}

	const lines = chronologyText.split("\n");
	const keptReversed: string[] = [];
	let used = 0;

	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i] ?? "";
		const cost = line.length + (keptReversed.length > 0 ? 1 : 0);
		if (used + cost > available) {
			if (keptReversed.length === 0) {
				// Even the newest single line exceeds budget: keep its tail
				keptReversed.push(line.slice(Math.max(0, line.length - available)));
			}
			break;
		}
		keptReversed.push(line);
		used += cost;
	}

	return `${prefix}${keptReversed.reverse().join("\n")}`;
}

export interface BuildExecutiveSummaryOptions {
	readonly safetyAnchorBlock?: string | null | undefined;
}

/**
 * Synthesizes an executive structured summary block from compressed messages.
 *
 * P0 Invariant (R3): `[SAFETY_ANCHOR]` and `[Клинические и системные данные сессии]`
 * (FDI teeth, ICD-10 codes, financial amounts, allergies, files) are PERMANENTLY PINNED
 * at the top of the summary and are NEVER sliced off on overflow — only the oldest
 * chronology turns are trimmed.
 */
export function buildExecutiveSummaryBlock(
	olderMessages: ChatMessageLike[],
	previousSummary?: string | null,
	maxSummaryChars: number = DEFAULT_MAX_SUMMARY_CHARS,
	options?: BuildExecutiveSummaryOptions,
): string {
	const messagesText = olderMessages.map((m) => m.content || "").join("\n");
	const combinedForExtraction = previousSummary
		? `${previousSummary}\n${messagesText}`
		: messagesText;
	const entities = extractEntitiesFromDialogue(combinedForExtraction);

	// 1. Pinned immutable header: [SAFETY_ANCHOR] + [Клинические и системные данные сессии]
	const pinnedParts: string[] = [];
	const anchorLines = new Set<string>();
	if (options?.safetyAnchorBlock && options.safetyAnchorBlock.trim()) {
		for (const line of extractSafetyAnchorLines(options.safetyAnchorBlock)) {
			anchorLines.add(line);
		}
	}
	if (previousSummary) {
		for (const line of extractSafetyAnchorLines(previousSummary)) {
			anchorLines.add(line);
		}
	}
	for (const line of extractSafetyAnchorLines(messagesText)) {
		anchorLines.add(line);
	}
	if (anchorLines.size > 0) {
		pinnedParts.push(Array.from(anchorLines).join("\n"));
	}

	const clinicalLines: string[] = [];
	if (entities.allergies && entities.allergies.length > 0) {
		clinicalLines.push(`- ⚠️ Аллергоанамнез: ${entities.allergies.join(", ")}`);
	}
	if (entities.somaticRisks && entities.somaticRisks.length > 0) {
		clinicalLines.push(`- ⚠️ Соматические факторы: ${entities.somaticRisks.join(", ")}`);
	}
	if (entities.teeth.length > 0) {
		clinicalLines.push(`- Зубная формула (FDI): ${entities.teeth.map((t) => `#${t}`).join(", ")}`);
	}
	if (entities.icdCodes.length > 0) {
		clinicalLines.push(`- Диагнозы (МКБ): ${entities.icdCodes.join(", ")}`);
	}
	if (entities.financials.length > 0) {
		clinicalLines.push(`- Финансовые операции: ${entities.financials.join("; ")}`);
	}
	if (entities.workstationFiles.length > 0) {
		clinicalLines.push(`- Файлы на рабочей станции: ${entities.workstationFiles.join(", ")}`);
	}
	if (entities.workstationApps.length > 0) {
		clinicalLines.push(`- Стоматологический софт: ${entities.workstationApps.join(", ")}`);
	}

	if (clinicalLines.length > 0) {
		pinnedParts.push(`${PINNED_CLINICAL_HEADER}\n${clinicalLines.join("\n")}`);
	}

	const pinnedHeader = pinnedParts.join("\n\n").trim();

	// 2. Trimmable chronology body: previous narrative + newly compressed turns
	const chronologyParts: string[] = [];
	if (previousSummary && previousSummary.trim()) {
		const narrativePrev = extractNarrativeChronologyFromPreviousSummary(previousSummary);
		if (narrativePrev) {
			const normalizedPrev = narrativePrev.startsWith("[Ранее сохраненный контекст]:")
				? narrativePrev
				: `[Ранее сохраненный контекст]:\n${narrativePrev}`;
			chronologyParts.push(normalizedPrev);
		}
	}

	const turnLines: string[] = [];
	for (const msg of olderMessages) {
		const line = formatTurnForExecutiveSummary(msg);
		if (line) {
			turnLines.push(line);
		}
	}

	if (turnLines.length > 0) {
		chronologyParts.push(`[Сжатая хронология визита]:\n${turnLines.join("\n")}`);
	}

	const chronologyBody = chronologyParts.join("\n\n").trim();

	if (!pinnedHeader) {
		return chronologyBody.length > maxSummaryChars
			? trimOldestChronology(chronologyBody, maxSummaryChars)
			: chronologyBody;
	}
	if (!chronologyBody) {
		return pinnedHeader;
	}

	const fullConsolidated = `${pinnedHeader}\n\n${chronologyBody}`;
	if (fullConsolidated.length <= maxSummaryChars) {
		return fullConsolidated;
	}

	// Overflow guard: NEVER slice pinnedHeader; trim ONLY oldest chronology lines!
	const remainingForChronology = maxSummaryChars - pinnedHeader.length - 2;
	if (remainingForChronology <= 60) {
		return pinnedHeader;
	}

	const trimmedChronology = trimOldestChronology(chronologyBody, remainingForChronology);
	return trimmedChronology ? `${pinnedHeader}\n\n${trimmedChronology}` : pinnedHeader;
}

function isAssistantToolCallStart(msg: ChatMessageLike | undefined): boolean {
	return (
		msg?.role === "assistant" &&
		Array.isArray(msg.tool_calls) &&
		msg.tool_calls.length > 0
	);
}

/**
 * Checks whether cutting right before `idx` is safe:
 * - Never lands on a `role: "tool"` message.
 * - Never separates an `assistant(tool_calls)` message from its `role: "tool"` results.
 */
function isSafeCutBoundary(messages: readonly ChatMessageLike[], idx: number): boolean {
	if (idx <= 0 || idx >= messages.length) {
		return false;
	}
	if (messages[idx]?.role === "tool") {
		return false;
	}
	const prev = messages[idx - 1];
	if (isAssistantToolCallStart(prev) && messages[idx]?.role === "tool") {
		return false;
	}
	return true;
}

/**
 * Finds a clean turn boundary for sliding-window compaction.
 *
 * P0 Invariants (R3):
 * 1. Prefers cutting right before a `role: "user"` message (nearest forward, then backward).
 * 2. In long single-user ReAct chains (`1 user` + `10× assistant(tool_calls) + tool`), falls back
 *    to the nearest clean `role: "assistant"` boundary instead of blind `total - retained` slicing.
 * 3. NEVER splits an `assistant(tool_calls)` from its paired `role: "tool"` messages and NEVER
 *    returns a `cutIndex` where `messages[cutIndex]?.role === "tool"` (prevents HTTP 400 orphaned tool).
 */
export function findCleanTurnCutIndex(
	messages: ChatMessageLike[],
	targetCutIndex: number,
): number {
	const total = messages.length;
	if (total <= 1) {
		return 0;
	}

	const clampedTarget = Math.max(1, Math.min(total - 1, Math.trunc(targetCutIndex)));

	// Pass 1: Prefer cutting right before a user message (forward first, then backward)
	for (let i = clampedTarget; i < total; i++) {
		if (messages[i]?.role === "user" && isSafeCutBoundary(messages, i)) {
			return i;
		}
	}
	for (let i = clampedTarget - 1; i >= 1; i--) {
		if (messages[i]?.role === "user" && isSafeCutBoundary(messages, i)) {
			return i;
		}
	}

	// Pass 2: Single-user multi-step ReAct chain -> find clean assistant boundary (never mid-tool-group)
	for (let i = clampedTarget; i < total; i++) {
		if (messages[i]?.role === "assistant" && isSafeCutBoundary(messages, i)) {
			return i;
		}
	}
	for (let i = clampedTarget - 1; i >= 1; i--) {
		if (messages[i]?.role === "assistant" && isSafeCutBoundary(messages, i)) {
			return i;
		}
	}

	// Pass 3: Any safe non-tool boundary nearest to clampedTarget
	for (let i = clampedTarget; i < total; i++) {
		if (isSafeCutBoundary(messages, i)) {
			return i;
		}
	}
	for (let i = clampedTarget - 1; i >= 1; i--) {
		if (isSafeCutBoundary(messages, i)) {
			return i;
		}
	}

	// No safe internal boundary exists (e.g., single atomic assistant+tool group) -> do not split
	return 0;
}

/**
 * Master Auto-Compaction Pipeline:
 * Level 1: Tool Output Pruning
 * Level 2: Sliding Window & Executive Summarization (Pinned Anchor: system prompt at index 0)
 */
export function compactConversationHistory<TMessage extends ChatMessageLike>(
	messages: TMessage[],
	options?: TokenCompactorOptions,
): CompactedHistoryResult<TMessage> {
	const totalMessagesCount = messages.length;
	const retainedTurns = options?.retainedRecentTurns ?? DEFAULT_RETAINED_RECENT_TURNS;
	const beforeTokens = estimateConversationTokens(messages);

	// If message count is minimal or below threshold, return uncompacted
	if (totalMessagesCount <= 2 || !shouldCompactContext(messages, options)) {
		return {
			compacted: false,
			beforeTokens,
			afterTokens: beforeTokens,
			tokensSaved: 0,
			prunedToolOutputsCount: 0,
			compressedMessagesCount: 0,
			summary: options?.previousSummary || "",
			compactedMessages: messages,
			hotMessages: messages,
		};
	}

	// Step 1: Run Level 1 Tool Output Pruning on older tool results
	const { prunedMessages, prunedCount } = pruneOldToolOutputs(
		messages,
		retainedTurns,
		options?.maxToolOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS,
	);

	const tokensAfterPruning = estimateConversationTokens(prunedMessages);
	const budget = resolveEffectiveContextBudget({
		model: options?.model,
		contextLimitTokens: options?.contextLimitTokens,
		compactThresholdTokens: options?.thresholdTokens,
		toolsTokens: options?.toolsTokens,
		outputReserveTokens: options?.outputReserveTokens,
	});
	const targetTokens =
		options?.targetTokens ?? Math.floor(budget.workingContextBudget * 0.5);

	// Step 2: Check if Level 1 alone brought context comfortably below threshold (unless forceCompact)
	if (
		options?.forceCompact !== true &&
		tokensAfterPruning < targetTokens &&
		totalMessagesCount <= retainedTurns + 2
	) {
		return {
			compacted: true,
			beforeTokens,
			afterTokens: tokensAfterPruning,
			tokensSaved: beforeTokens - tokensAfterPruning,
			prunedToolOutputsCount: prunedCount,
			compressedMessagesCount: 0,
			summary: options?.previousSummary || "",
			compactedMessages: prunedMessages,
			hotMessages: prunedMessages,
		};
	}

	// Step 3: Run Level 2 Sliding Window & Executive Summarization
	// Extract Pinned System Prompt at index 0
	let pinnedSystemPromptMsg: TMessage | null = null;
	let dialogueMessages: TMessage[] = prunedMessages;

	if (prunedMessages[0]?.role === "system") {
		pinnedSystemPromptMsg = prunedMessages[0];
		dialogueMessages = prunedMessages.slice(1);
	}

	const targetCutIndex = Math.max(1, dialogueMessages.length - retainedTurns);
	const cutIndex = findCleanTurnCutIndex(dialogueMessages, targetCutIndex);

	if (cutIndex <= 0 || cutIndex >= dialogueMessages.length) {
		// Atomic single turn that cannot be safely split without breaking tool_call pairs
		if (prunedCount > 0) {
			return {
				compacted: true,
				beforeTokens,
				afterTokens: tokensAfterPruning,
				tokensSaved: Math.max(0, beforeTokens - tokensAfterPruning),
				prunedToolOutputsCount: prunedCount,
				compressedMessagesCount: 0,
				summary: options?.previousSummary || "",
				compactedMessages: prunedMessages,
				hotMessages: prunedMessages,
			};
		}
		return {
			compacted: false,
			beforeTokens,
			afterTokens: beforeTokens,
			tokensSaved: 0,
			prunedToolOutputsCount: 0,
			compressedMessagesCount: 0,
			summary: options?.previousSummary || "",
			compactedMessages: messages,
			hotMessages: messages,
		};
	}

	const olderSlice = dialogueMessages.slice(0, cutIndex);
	const hotSlice = dialogueMessages.slice(cutIndex);

	const executiveSummaryText = buildExecutiveSummaryBlock(
		olderSlice,
		options?.previousSummary,
		options?.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS,
		options?.safetyAnchorBlock !== undefined
			? { safetyAnchorBlock: options.safetyAnchorBlock }
			: undefined,
	);

	// Construct structured summary message
	const summaryMessageContent = `<conversation_summary>\n${executiveSummaryText}\n</conversation_summary>`;
	const anchorMsg = pinnedSystemPromptMsg ?? messages[0];
	if (!anchorMsg) {
		return {
			compacted: false,
			beforeTokens,
			afterTokens: beforeTokens,
			tokensSaved: 0,
			prunedToolOutputsCount: 0,
			compressedMessagesCount: 0,
			summary: options?.previousSummary || "",
			compactedMessages: messages,
			hotMessages: messages,
		};
	}
	const summaryMessage: TMessage = {
		...anchorMsg,
		role: "system",
		content: `[РЕЗЮМЕ ПРЕДЫДУЩЕГО ЭТАПА ВИЗИТА И ДИАЛОГА]:\n${summaryMessageContent}`,
	};

	// Assemble final compacted history:
	// [Pinned System Prompt] -> [Context Summary] -> [...Hot Context]
	const finalMessages: TMessage[] = [];
	if (pinnedSystemPromptMsg) {
		finalMessages.push(pinnedSystemPromptMsg);
	}
	finalMessages.push(summaryMessage);
	finalMessages.push(...hotSlice);

	const afterTokens = estimateConversationTokens(finalMessages);
	const tokensSaved = Math.max(0, beforeTokens - afterTokens);

	return {
		compacted: true,
		beforeTokens,
		afterTokens,
		tokensSaved,
		prunedToolOutputsCount: prunedCount,
		compressedMessagesCount: olderSlice.length,
		summary: executiveSummaryText,
		compactedMessages: finalMessages,
		hotMessages: hotSlice,
	};
}

/**
 * Level 3: Creates a structured persistent memory snapshot for local storage or DB persistence.
 */
export function createMemorySnapshot(params: {
	sessionId: string;
	organizationId?: string;
	patientId?: string;
	messages: ChatMessageLike[];
	compactResult: CompactedHistoryResult;
	compactionCount?: number;
}): CompactMemorySnapshot {
	const allText = params.messages.map((m) => m.content || "").join("\n");
	const entities = extractEntitiesFromDialogue(allText);

	return {
		sessionId: params.sessionId,
		organizationId: params.organizationId,
		patientId: params.patientId,
		timestamp: Date.now(),
		summary: params.compactResult.summary,
		clinicalEntities: entities,
		tokenMetrics: {
			beforeTokens: params.compactResult.beforeTokens,
			afterTokens: params.compactResult.afterTokens,
			tokensSaved: params.compactResult.tokensSaved,
			compactionCount: params.compactionCount ?? 1,
		},
	};
}
