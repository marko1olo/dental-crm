/**
 * turnSummaryExtractor.ts — Потоковый парсер трейлера `<<<TURN_SUMMARY: {...}>>>`
 * и детерминированный серверный fallback `buildDeterministicTurnSummary` (08S §13).
 *
 * Инварианты:
 * - НИКОГДА не пропускает сырой `<<<TURN_SUMMARY:` или обрывки JSON в поток `token` врачу,
 *   даже при разрыве маркера между 2–3+ чанками.
 * - Не ломает обычные клинические сравнения (`pH < 5.5`, `2 < 3`), кавычки `<<...>>`
 *   и маркер развилок `<<<SUGGESTIONS: [...]>>>`.
 * - При 0 шагов и отсутствии `findings`/`results`/`attention` возвращает `null` (0px шума).
 */

import {
	type AgentStepOutcome,
	type AgentTurnSummary,
	sanitizeClinicalAiOutput,
	stripReasoning,
} from "@dental/shared";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { repairJsonString } from "./resilience/argumentRepairAndValidator.js";
import { sanitizeStepTextRu } from "./stepOutcomeBuilder.js";

const MARKER_PREFIX = "<<<TURN_SUMMARY:";
const MARKER_PREFIX_LOWER = MARKER_PREFIX.toLowerCase();
const CLOSE_DELIMITER = ">>>";
const MAX_CAPTURE_CHARS = 16_000;

function sanitizeStringList(
	raw: unknown,
	maxItems: number,
	maxChars: number,
): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out: string[] = [];
	for (const item of raw) {
		if (typeof item !== "string") continue;
		const clean = sanitizeStepTextRu(item, maxChars);
		if (!clean || out.includes(clean)) continue;
		out.push(clean);
		if (out.length >= maxItems) break;
	}
	return out.length > 0 ? out : undefined;
}

export function normalizeAgentTurnSummary(raw: unknown): AgentTurnSummary | null {
	if (!isPlainRecord(raw)) return null;
	const findings = sanitizeStringList(raw.findings, 6, 260);
	const results = sanitizeStringList(raw.results, 6, 260);
	const attention = sanitizeStringList(raw.attention, 6, 260);
	const sources = sanitizeStringList(raw.sources, 8, 80);
	const nextSteps = sanitizeStringList(raw.nextSteps, 5, 140);

	if (!findings && !results && !attention && !sources && !nextSteps) {
		return null;
	}
	return {
		...(findings ? { findings } : {}),
		...(results ? { results } : {}),
		...(attention ? { attention } : {}),
		...(sources ? { sources } : {}),
		...(nextSteps ? { nextSteps } : {}),
	};
}

export function hasSubstantiveTurnSummary(
	summary: AgentTurnSummary | null | undefined,
	toolCallsCount: number,
): summary is AgentTurnSummary {
	if (!summary) return false;
	const hasPrimaryContent = Boolean(
		(summary.findings && summary.findings.length > 0) ||
			(summary.results && summary.results.length > 0) ||
			(summary.attention && summary.attention.length > 0),
	);
	if (toolCallsCount <= 0) {
		// 0px noise rule (8ba / 08S §13.3): never render empty/source-only card on simple 0-step chat answers
		return hasPrimaryContent;
	}
	return Boolean(
		hasPrimaryContent ||
			(summary.sources && summary.sources.length > 0) ||
			(summary.nextSteps && summary.nextSteps.length > 0),
	);
}

function parseRawTurnSummaryPayload(rawPayload: string): AgentTurnSummary | null {
	const trimmed = rawPayload.trim();
	if (!trimmed) return null;
	try {
		const direct: unknown = JSON.parse(trimmed);
		return normalizeAgentTurnSummary(direct);
	} catch {
		const repaired = repairJsonString(trimmed);
		if (repaired.parsed !== undefined) {
			return normalizeAgentTurnSummary(repaired.parsed);
		}
		return null;
	}
}

export interface StreamingTurnSummaryFilterCallbacks {
	readonly onCleanDelta?: ((text: string) => void) | undefined;
	readonly onSummaryExtracted?: ((summary: AgentTurnSummary) => void) | undefined;
}

/**
 * Потоковый фильтр `<<<TURN_SUMMARY: {...}>>>` с минимальной буферизацией только
 * потенциального префикса маркера. Обычный текст, `pH < 5.5` и `<<<SUGGESTIONS:` идут сразу.
 */
export class StreamingTurnSummaryFilter {
	private state: "normal" | "pending_prefix" | "capturing" = "normal";
	private pendingPrefix = "";
	private capturedPayload = "";
	private extractedSummary: AgentTurnSummary | null = null;
	private readonly callbacks: StreamingTurnSummaryFilterCallbacks;

	constructor(callbacks: StreamingTurnSummaryFilterCallbacks = {}) {
		this.callbacks = callbacks;
	}

	public getExtractedSummary(): AgentTurnSummary | null {
		return this.extractedSummary;
	}

	public feed(chunk: string): void {
		if (!chunk) return;
		let i = 0;

		while (i < chunk.length) {
			if (this.state === "capturing") {
				const remaining = chunk.slice(i);
				const combined = this.capturedPayload + remaining;
				const closeIdx = combined.indexOf(CLOSE_DELIMITER);
				if (closeIdx === -1) {
					this.capturedPayload =
						combined.length > MAX_CAPTURE_CHARS
							? combined.slice(0, MAX_CAPTURE_CHARS)
							: combined;
					return;
				}
				const payloadText = combined.slice(0, closeIdx);
				const afterClose = combined.slice(closeIdx + CLOSE_DELIMITER.length);
				const parsed = parseRawTurnSummaryPayload(payloadText);
				if (parsed) {
					this.extractedSummary = parsed;
					this.callbacks.onSummaryExtracted?.(parsed);
				}
				this.capturedPayload = "";
				this.state = "normal";
				if (afterClose.length > 0) {
					this.feed(afterClose);
				}
				return;
			}

			if (this.state === "normal") {
				const ltIdx = chunk.indexOf("<", i);
				if (ltIdx === -1) {
					this.callbacks.onCleanDelta?.(chunk.slice(i));
					return;
				}
				if (ltIdx > i) {
					this.callbacks.onCleanDelta?.(chunk.slice(i, ltIdx));
				}
				this.state = "pending_prefix";
				this.pendingPrefix = "<";
				i = ltIdx + 1;
				continue;
			}

			// state === "pending_prefix"
			this.pendingPrefix += chunk[i] ?? "";
			i += 1;

			const lower = this.pendingPrefix.toLowerCase();
			if (lower === MARKER_PREFIX_LOWER) {
				this.state = "capturing";
				this.pendingPrefix = "";
				this.capturedPayload = "";
				continue;
			}

			if (!MARKER_PREFIX_LOWER.startsWith(lower)) {
				// Not `<<<TURN_SUMMARY:` — flush leading char and re-scan the remainder so nested `<` isn't missed
				const firstChar = this.pendingPrefix[0] ?? "";
				const rest = this.pendingPrefix.slice(1);
				this.pendingPrefix = "";
				this.state = "normal";
				this.callbacks.onCleanDelta?.(firstChar);
				if (rest.length > 0) {
					this.feed(rest);
				}
			}
		}
	}

	public flush(): void {
		if (this.state === "pending_prefix" && this.pendingPrefix.length > 0) {
			const toEmit = this.pendingPrefix;
			this.pendingPrefix = "";
			this.state = "normal";
			this.callbacks.onCleanDelta?.(toEmit);
			return;
		}
		if (this.state === "capturing") {
			// Incomplete `<<<TURN_SUMMARY:` at EOF: NEVER leak raw JSON to the doctor; try to salvage silently.
			if (this.capturedPayload.trim().length > 0) {
				const parsed = parseRawTurnSummaryPayload(this.capturedPayload);
				if (parsed) {
					this.extractedSummary = parsed;
					this.callbacks.onSummaryExtracted?.(parsed);
				}
			}
			this.capturedPayload = "";
			this.state = "normal";
		}
	}

	public reset(): void {
		this.state = "normal";
		this.pendingPrefix = "";
		this.capturedPayload = "";
		this.extractedSummary = null;
	}
}

export function extractTurnSummaryFromText(rawText: string): {
	readonly cleanText: string;
	readonly summary: AgentTurnSummary | null;
} {
	if (!rawText) {
		return { cleanText: "", summary: null };
	}
	let clean = "";
	const filter = new StreamingTurnSummaryFilter({
		onCleanDelta: (delta) => {
			clean += delta;
		},
	});
	filter.feed(rawText);
	filter.flush();
	return {
		cleanText: clean.replace(/\n{3,}/g, "\n\n").trim(),
		summary: filter.getExtractedSummary(),
	};
}

/**
 * Детерминированный серверный fallback: честно собирает `results`, `attention`, `sources`
 * и `nextSteps` из реальных серверных `stepOutcome[]`, если модель опустила или сломала трейлер.
 */
export function buildDeterministicTurnSummary(
	stepOutcomes: readonly AgentStepOutcome[],
): AgentTurnSummary | null {
	if (stepOutcomes.length === 0) return null;

	const results: string[] = [];
	const attention: string[] = [];
	const sources: string[] = [];
	const nextSteps: string[] = [];

	const addUnique = (arr: string[], value: string | undefined, maxLen: number, limit: number): void => {
		if (!value || arr.length >= limit) return;
		const clean = sanitizeStepTextRu(value, maxLen);
		if (clean && !arr.includes(clean)) arr.push(clean);
	};

	let hasAwaitingConfirm = false;
	let hasErrors = false;

	for (const outcome of stepOutcomes) {
		if (outcome.sources) {
			for (const src of outcome.sources) {
				addUnique(sources, src, 80, 8);
			}
		}

		if (outcome.status === "done") {
			const chipSuffix =
				outcome.chips && outcome.chips.length > 0
					? ` (${outcome.chips.slice(0, 3).join(", ")})`
					: "";
			const diffSuffix =
				outcome.diff?.before && outcome.diff?.after
					? ` — ${outcome.diff.before} → ${outcome.diff.after}`
					: "";
			addUnique(results, `${outcome.whatDoneRu}${diffSuffix}${chipSuffix}`, 260, 6);
		} else if (outcome.status === "awaiting_confirm") {
			hasAwaitingConfirm = true;
			const awaitLine = /подтвержд/i.test(outcome.whatDoneRu)
				? outcome.whatDoneRu
				: `Ожидает подтверждения: ${outcome.whatDoneRu}`;
			addUnique(attention, awaitLine, 260, 6);
		} else {
			hasErrors = true;
			const errLine = outcome.whatDoneRu.toLowerCase().startsWith("не ")
				? outcome.whatDoneRu
				: `Не выполнено: ${outcome.whatDoneRu}`;
			addUnique(attention, errLine, 260, 6);
		}

		if (outcome.warnings) {
			for (const warn of outcome.warnings) {
				addUnique(attention, warn, 260, 6);
			}
		}
	}

	if (hasAwaitingConfirm) {
		addUnique(nextSteps, "Проверить и подтвердить предложенные действия", 140, 5);
	}
	if (hasErrors) {
		addUnique(nextSteps, "Уточнить параметры и повторить неудавшийся шаг", 140, 5);
	}

	return normalizeAgentTurnSummary({
		...(results.length > 0 ? { results } : {}),
		...(attention.length > 0 ? { attention } : {}),
		...(sources.length > 0 ? { sources } : {}),
		...(nextSteps.length > 0 ? { nextSteps } : {}),
	});
}

/**
 * Обогащает итоговую сводку модели серверными источниками и критическими предупреждениями,
 * чтобы модель не могла скрыть ошибку шага или требование подтверждения.
 */
export function mergeTurnSummaryWithOutcomes(
	llmSummary: AgentTurnSummary | null,
	stepOutcomes: readonly AgentStepOutcome[],
	toolCallsCount: number,
): AgentTurnSummary | null {
	const deterministic = buildDeterministicTurnSummary(stepOutcomes);
	if (!llmSummary) {
		return hasSubstantiveTurnSummary(deterministic, toolCallsCount) ? deterministic : null;
	}
	if (!deterministic) {
		return hasSubstantiveTurnSummary(llmSummary, toolCallsCount) ? llmSummary : null;
	}

	const mergeArr = (
		primary: readonly string[] | undefined,
		secondary: readonly string[] | undefined,
		limit: number,
	): string[] | undefined => {
		const out: string[] = [];
		for (const item of [...(primary ?? []), ...(secondary ?? [])]) {
			if (!out.includes(item)) out.push(item);
			if (out.length >= limit) break;
		}
		return out.length > 0 ? out : undefined;
	};

	const merged: AgentTurnSummary = {
		...(llmSummary.findings && llmSummary.findings.length > 0
			? { findings: llmSummary.findings }
			: {}),
		...(mergeArr(llmSummary.results, deterministic.results, 6)
			? { results: mergeArr(llmSummary.results, deterministic.results, 6) }
			: {}),
		...(mergeArr(llmSummary.attention, deterministic.attention, 6)
			? { attention: mergeArr(llmSummary.attention, deterministic.attention, 6) }
			: {}),
		...(mergeArr(llmSummary.sources, deterministic.sources, 8)
			? { sources: mergeArr(llmSummary.sources, deterministic.sources, 8) }
			: {}),
		...(mergeArr(llmSummary.nextSteps, deterministic.nextSteps, 5)
			? { nextSteps: mergeArr(llmSummary.nextSteps, deterministic.nextSteps, 5) }
			: {}),
	};

	return hasSubstantiveTurnSummary(merged, toolCallsCount) ? merged : null;
}

export function restoreTurnSummaryText(
	summary: AgentTurnSummary,
	restoreText: (text: string) => string,
): AgentTurnSummary {
	return {
		...(summary.findings ? { findings: summary.findings.map((s) => restoreText(s)) } : {}),
		...(summary.results ? { results: summary.results.map((s) => restoreText(s)) } : {}),
		...(summary.attention ? { attention: summary.attention.map((s) => restoreText(s)) } : {}),
		...(summary.sources ? { sources: summary.sources.map((s) => restoreText(s)) } : {}),
		...(summary.nextSteps ? { nextSteps: summary.nextSteps.map((s) => restoreText(s)) } : {}),
	};
}

export function extractCleanInterimStepNote(rawContent: string): string {
	const { cleanText } = extractTurnSummaryFromText(rawContent);
	const stripped = sanitizeClinicalAiOutput(
		stripReasoning(cleanText.replace(/<<<SUGGESTIONS:[\s\S]*?(?:>>>|$)/gi, "")),
	).trim();
	if (!stripped) return "";
	if (
		stripped.startsWith("{") ||
		stripped.startsWith("[") ||
		stripped.includes('"tool_calls"') ||
		stripped.includes("```json")
	) {
		return "";
	}
	const sanitized = sanitizeStepTextRu(stripped, 240);
	return sanitized.length >= 4 ? sanitized : "";
}
