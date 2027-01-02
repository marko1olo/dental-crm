/**
 * copilotStreamProtocol.ts — Canonical SSOT parser, metadata extractor,
 * deduplication tracker, and live-step accumulator for DENTE Copilot SSE streams.
 *
 * Pure Layer-1/2 module: zero React, zero Zustand store, zero DOM/toast side effects.
 * Shared by both `copilotStreamEventHandler.ts` (drawer/hook stream) and
 * `copilotStudioStreamHelpers.ts` (CopilotStudioModal stream).
 */

import { isValidUuid } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import {
	type AgentStepOutcome,
	type AgentTurnSummary,
	type CopilotLiveStep,
	type CopilotToolCategory,
	type CopilotToolHumanLabel,
	extractStepResultSummaryRu,
	parseAgentStepOutcome,
	parseAgentTurnSummary,
	resolveToolHumanLabel,
	sanitizeHumanStepText,
} from "../copilotToolHumanLabels";

export const COMPACT_TRIGGERED_NOTICE_RU = "Контекст сжат, освобождено место для новых шагов";
export const BUDGET_EXCEEDED_NOTICE_RU =
	"Превышен месячный лимит запросов к ассистенту клиники.";
export const DEFAULT_STREAM_ERROR_RU = "Помощник не ответил — повторите запрос.";
export const DEFAULT_UNDO_BATCH_SUMMARY_RU = "Изменения ассистента в приёме";
const MAX_TAINTED_LABELS = 32;
const MAX_TAINTED_LABEL_LEN = 64;

export interface CopilotUndoBatchMeta {
	readonly undoBatchId: string;
	readonly summaryRu: string;
}

export interface CopilotSseMeta {
	readonly sessionId?: string | undefined;
	readonly runId?: string | undefined;
	readonly undoBatch?: CopilotUndoBatchMeta | undefined;
	readonly taintedLabels: readonly string[];
}

export interface ParsedStepNotePayload {
	readonly text: string;
	readonly iteration: number;
	readonly replacesStreamedInterim: boolean;
}

export interface ParsedToolStartPayload {
	readonly toolName: string;
	readonly callId: string;
	readonly hasExplicitCallId: boolean;
	readonly args: Record<string, unknown>;
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly summaryRu?: string | undefined;
	readonly narrationRu?: string | undefined;
	readonly humanMeta: CopilotToolHumanLabel;
}

export interface ParsedToolResultPayload {
	readonly toolName: string;
	readonly callId: string;
	readonly hasExplicitCallId: boolean;
	readonly directArgs: Record<string, unknown>;
	readonly result: unknown;
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly isAwaitingConfirm: boolean;
	readonly isOk: boolean;
	readonly durationMs?: number | undefined;
	readonly stepOutcome?: AgentStepOutcome | undefined;
	readonly explicitSummaryRu?: string | undefined;
}

export interface ParsedConfirmationPayload {
	readonly toolName: string;
	readonly callId: string;
	readonly hasExplicitCallId: boolean;
	readonly args: Record<string, unknown>;
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly summaryRu?: string | undefined;
	readonly descriptionRu: string;
	readonly humanMeta: CopilotToolHumanLabel;
}

export interface ParsedDonePayload {
	readonly text?: string | undefined;
	readonly turnSummary?: AgentTurnSummary | undefined;
	readonly plan?: unknown | undefined;
	readonly hasPlan: boolean;
}

export interface ParsedErrorPayload {
	readonly rawMessage: string;
	readonly displayMessage: string;
}

export type ParsedCopilotSseBody =
	| { readonly kind: "token"; readonly text: string }
	| { readonly kind: "thought"; readonly text: string }
	| { readonly kind: "step_note"; readonly payload: ParsedStepNotePayload }
	| { readonly kind: "turn_summary"; readonly summary: AgentTurnSummary | undefined }
	| { readonly kind: "compact_triggered"; readonly noticeRu: string }
	| { readonly kind: "status"; readonly statusText: string }
	| { readonly kind: "tool_start"; readonly payload: ParsedToolStartPayload }
	| { readonly kind: "tool_result"; readonly payload: ParsedToolResultPayload }
	| { readonly kind: "confirmation_required"; readonly payload: ParsedConfirmationPayload }
	| { readonly kind: "react_steps"; readonly data: Record<string, unknown> }
	| { readonly kind: "proactive_alert"; readonly data: Record<string, unknown> }
	| { readonly kind: "proactive_alert_resolved"; readonly id: string; readonly status: "approved" | "rejected" }
	| { readonly kind: "proactive_alert_dismissed"; readonly alertId: string }
	| { readonly kind: "plan_updated"; readonly plan: unknown }
	| { readonly kind: "done"; readonly payload: ParsedDonePayload }
	| { readonly kind: "budget_exceeded"; readonly messageRu: string }
	| { readonly kind: "error"; readonly payload: ParsedErrorPayload }
	| { readonly kind: "unknown"; readonly eventType: string };

export interface ParsedCopilotSseEvent {
	readonly eventType: string;
	readonly meta: CopilotSseMeta;
	readonly body: ParsedCopilotSseBody;
}

export interface CopilotSseDedupeTracker {
	readonly startedCallIds: Set<string>;
	readonly startedUnnamedToolNames: Set<string>;
	readonly finishedCallIds: Set<string>;
	readonly finishedToolSignatures: Set<string>;
	readonly finishedUnnamedToolSignatures: Set<string>;
	readonly argsByCallId: Map<string, Record<string, unknown>>;
	readonly argsByToolName: Map<string, Record<string, unknown>>;
	readonly taintedLabels: Set<string>;
	lastUndoBatchId?: string | undefined;
	lastRunId?: string | undefined;
	lastSessionId?: string | undefined;
}

export function createCopilotSseDedupeTracker(): CopilotSseDedupeTracker {
	return {
		startedCallIds: new Set<string>(),
		startedUnnamedToolNames: new Set<string>(),
		finishedCallIds: new Set<string>(),
		finishedToolSignatures: new Set<string>(),
		finishedUnnamedToolSignatures: new Set<string>(),
		argsByCallId: new Map<string, Record<string, unknown>>(),
		argsByToolName: new Map<string, Record<string, unknown>>(),
		taintedLabels: new Set<string>(),
	};
}

export function isStrictSseUuid(value: string): boolean {
	return value.trim() === value && isValidUuid(value);
}

export function resolveSseEventType(event: string, data: Record<string, unknown>): string {
	const dataType = typeof data.type === "string" ? data.type.trim() : "";
	return dataType || event;
}

export function resolveToolLogCategory(
	category: CopilotToolCategory,
): "clinical" | "workstation" | "financial" {
	if (category === "desktop") return "workstation";
	if (category === "finance") return "financial";
	return "clinical";
}

export function safeJsonPreview(value: unknown, maxLen = 120): string {
	if (value === null || value === undefined) return "null";
	try {
		const serialized = JSON.stringify(value);
		return typeof serialized === "string" ? serialized.slice(0, maxLen) : String(value).slice(0, maxLen);
	} catch (err) {
		clientLogger.debug("[copilotStreamProtocol] Failed to serialize tool result preview:", err);
		return "[unserializable]";
	}
}

/**
 * Deterministic full-payload fingerprint (dual 32-bit FNV-1a + length) for fallback
 * SSE deduplication without colliding on responses sharing a 120-char JSON prefix.
 */
export function hashToolResultSignature(value: unknown): string {
	if (value === null || value === undefined) return "null";
	let serialized: string;
	try {
		const raw = JSON.stringify(value);
		serialized = typeof raw === "string" ? raw : String(value);
	} catch (err) {
		clientLogger.debug("[copilotStreamProtocol] Failed to serialize tool result for dedupe hash:", err);
		return "[unserializable]";
	}
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < serialized.length; i += 1) {
		const ch = serialized.charCodeAt(i);
		h1 ^= ch;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= ch ^ ((i + 1) & 0xff);
		h2 = Math.imul(h2, 0x85ebca6b);
	}
	return `${serialized.length}:${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function readToolArgs(data: Record<string, unknown>): Record<string, unknown> {
	if (isPlainRecord(data.args)) return data.args;
	if (isPlainRecord(data.arguments)) return data.arguments;
	return {};
}

function readTaintedLabelList(raw: unknown, out: Set<string>): void {
	if (Array.isArray(raw)) {
		for (const item of raw) {
			if (out.size >= MAX_TAINTED_LABELS) break;
			if (typeof item === "string") {
				const trimmed = item.trim().slice(0, MAX_TAINTED_LABEL_LEN);
				if (trimmed) out.add(trimmed);
			}
		}
		return;
	}
	if (typeof raw === "string" && out.size < MAX_TAINTED_LABELS) {
		const trimmed = raw.trim().slice(0, MAX_TAINTED_LABEL_LEN);
		if (trimmed) out.add(trimmed);
	}
}

export function extractTaintedLabels(data: Record<string, unknown>): readonly string[] {
	const out = new Set<string>();
	readTaintedLabelList(data.taintedLabels ?? data.tainted_labels, out);
	if (isPlainRecord(data.result)) {
		readTaintedLabelList(data.result.taintedLabels ?? data.result.tainted_labels, out);
	}
	return out.size > 0 ? [...out] : [];
}

export function mergeTaintedLabels(
	existing: Iterable<string> | undefined,
	incoming: readonly string[],
): { readonly merged: readonly string[]; readonly added: boolean } {
	const mergedSet = new Set<string>();
	if (existing) {
		for (const item of existing) {
			const trimmed = item.trim().slice(0, MAX_TAINTED_LABEL_LEN);
			if (trimmed && mergedSet.size < MAX_TAINTED_LABELS) {
				mergedSet.add(trimmed);
			}
		}
	}
	const sizeBefore = mergedSet.size;
	for (const item of incoming) {
		const trimmed = item.trim().slice(0, MAX_TAINTED_LABEL_LEN);
		if (trimmed && mergedSet.size < MAX_TAINTED_LABELS) {
			mergedSet.add(trimmed);
		}
	}
	return {
		merged: [...mergedSet],
		added: mergedSet.size > sizeBefore,
	};
}

export function extractUndoBatchMeta(data: Record<string, unknown>): CopilotUndoBatchMeta | undefined {
	const direct = typeof data.undoBatchId === "string" && isStrictSseUuid(data.undoBatchId)
		? data.undoBatchId
		: undefined;
	const nested = isPlainRecord(data.result) &&
		typeof data.result.undoBatchId === "string" &&
		isStrictSseUuid(data.result.undoBatchId)
		? data.result.undoBatchId
		: undefined;
	const undoBatchId = direct ?? nested;
	if (!undoBatchId) return undefined;
	return {
		undoBatchId,
		summaryRu: readOptionalStringProp(data, "actionSummaryRu") ?? DEFAULT_UNDO_BATCH_SUMMARY_RU,
	};
}

export function extractSseMeta(data: Record<string, unknown>): CopilotSseMeta {
	const sessionId =
		typeof data.sessionId === "string" && isStrictSseUuid(data.sessionId)
			? data.sessionId
			: undefined;
	const runId =
		typeof data.runId === "string" && isStrictSseUuid(data.runId)
			? data.runId
			: undefined;
	const undoBatch = extractUndoBatchMeta(data);
	const taintedLabels = extractTaintedLabels(data);
	return {
		...(sessionId ? { sessionId } : {}),
		...(runId ? { runId } : {}),
		...(undoBatch ? { undoBatch } : {}),
		taintedLabels,
	};
}

export function extractSseErrorMessage(data: Record<string, unknown>): ParsedErrorPayload {
	const candidate =
		readOptionalStringProp(data, "detail") ??
		readOptionalStringProp(data, "message") ??
		readOptionalStringProp(data, "errorRu") ??
		readOptionalStringProp(data, "error");
	const sanitized = candidate ? sanitizeHumanStepText(candidate) : "";
	const rawMessage = sanitized || candidate?.trim() || DEFAULT_STREAM_ERROR_RU;
	return {
		rawMessage,
		displayMessage: rawMessage.startsWith("Ошибка:") ? rawMessage : `Ошибка: ${rawMessage}`,
	};
}

function parseToolStartPayload(
	data: Record<string, unknown>,
	defaultToolName: string,
	nowMs: number,
): ParsedToolStartPayload {
	const toolName = String(data.toolName || data.tool || data.name || defaultToolName);
	const rawCallId = data.callId ?? data.call_id;
	const hasExplicitCallId = Boolean(rawCallId);
	const callId = hasExplicitCallId ? String(rawCallId) : `${toolName}-${nowMs}`;
	const args = readToolArgs(data);
	const domain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(args, "domain");
	const action = readOptionalStringProp(data, "action") ?? readOptionalStringProp(args, "action");
	const summaryRu =
		readOptionalStringProp(data, "summaryRu") ?? readOptionalStringProp(data, "descriptionRu");
	const narrationRaw = readOptionalStringProp(data, "narrationRu");
	const narrationRu = narrationRaw ? sanitizeHumanStepText(narrationRaw) : undefined;
	const humanMeta = resolveToolHumanLabel(toolName, { domain, action, args, summaryRu });
	return {
		toolName,
		callId,
		hasExplicitCallId,
		args,
		...(domain ? { domain } : {}),
		...(action ? { action } : {}),
		...(summaryRu ? { summaryRu } : {}),
		...(narrationRu ? { narrationRu } : {}),
		humanMeta,
	};
}

function parseToolResultPayload(
	data: Record<string, unknown>,
	fallbackToolName: string,
): ParsedToolResultPayload {
	const rawCallId = data.callId ?? data.call_id;
	const hasExplicitCallId = Boolean(rawCallId);
	const callId = hasExplicitCallId ? String(rawCallId) : "";
	const toolName = String(data.toolName || data.name || data.tool || fallbackToolName || "");
	const directArgs = readToolArgs(data);
	const result = data.result ?? data.data ?? data.payload;
	const resRec = isPlainRecord(result) ? result : undefined;
	const isAwaitingConfirm = Boolean(
		resRec?.status === "confirmation_required" ||
			resRec?.confirmationRequired === true ||
			resRec?.requiresConfirmation === true ||
			data.status === "confirmation_required" ||
			data.status === "awaiting_confirm",
	);
	const isOk = Boolean(
		!isAwaitingConfirm &&
			data.ok !== false &&
			data.status !== "failed" &&
			resRec?.success !== false &&
			resRec?.ok !== false,
	);
	const domain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(directArgs, "domain");
	const action = readOptionalStringProp(data, "action") ?? readOptionalStringProp(directArgs, "action");
	const durationMs =
		typeof data.durationMs === "number" && Number.isFinite(data.durationMs) && data.durationMs >= 0
			? Math.round(data.durationMs)
			: undefined;
	const stepOutcome = parseAgentStepOutcome(data.stepOutcome);
	const explicitSummaryRu = readOptionalStringProp(data, "summaryRu");
	return {
		toolName,
		callId,
		hasExplicitCallId,
		directArgs,
		result,
		...(domain ? { domain } : {}),
		...(action ? { action } : {}),
		isAwaitingConfirm,
		isOk,
		...(durationMs !== undefined ? { durationMs } : {}),
		...(stepOutcome ? { stepOutcome } : {}),
		...(explicitSummaryRu ? { explicitSummaryRu } : {}),
	};
}

function parseConfirmationPayload(
	data: Record<string, unknown>,
	defaultToolName: string,
	nowMs: number,
): ParsedConfirmationPayload {
	const toolName = String(data.toolName || data.tool || data.name || defaultToolName);
	const args = readToolArgs(data);
	const rawCallId = data.callId ?? data.call_id;
	const hasExplicitCallId = Boolean(rawCallId);
	const callId = hasExplicitCallId ? String(rawCallId) : `act-${nowMs}`;
	const domain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(args, "domain");
	const action = readOptionalStringProp(data, "action") ?? readOptionalStringProp(args, "action");
	const summaryRu =
		readOptionalStringProp(data, "summaryRu") ?? readOptionalStringProp(data, "descriptionRu");
	const humanMeta = resolveToolHumanLabel(toolName, { domain, action, args, summaryRu });
	const descriptionRu = sanitizeHumanStepText(summaryRu) || humanMeta.doneRu;
	return {
		toolName,
		callId,
		hasExplicitCallId,
		args,
		...(domain ? { domain } : {}),
		...(action ? { action } : {}),
		...(summaryRu ? { summaryRu } : {}),
		descriptionRu,
		humanMeta,
	};
}

export function parseCopilotSseEvent(
	event: string,
	data: Record<string, unknown>,
	options?: {
		readonly defaultToolName?: string | undefined;
		readonly fallbackToolName?: string | undefined;
		readonly nowMs?: number | undefined;
	},
): ParsedCopilotSseEvent {
	const eventType = resolveSseEventType(event, data);
	const meta = extractSseMeta(data);
	const nowMs = options?.nowMs ?? Date.now();
	const defaultToolName = options?.defaultToolName ?? "tool";
	const fallbackToolName = options?.fallbackToolName ?? "";

	switch (eventType) {
		case "token":
		case "delta":
			return {
				eventType,
				meta,
				body: { kind: "token", text: typeof data.text === "string" ? data.text : "" },
			};
		case "thought":
		case "thinking":
		case "reasoning":
			return {
				eventType,
				meta,
				body: { kind: "thought", text: typeof data.text === "string" ? data.text : "" },
			};
		case "step_note": {
			const noteText = typeof data.text === "string" ? sanitizeHumanStepText(data.text) : "";
			return {
				eventType,
				meta,
				body: {
					kind: "step_note",
					payload: {
						text: noteText,
						iteration: typeof data.iteration === "number" ? data.iteration : 1,
						replacesStreamedInterim: data.replacesStreamedInterim === true,
					},
				},
			};
		}
		case "turn_summary":
			return {
				eventType,
				meta,
				body: { kind: "turn_summary", summary: parseAgentTurnSummary(data.summary ?? data) },
			};
		case "compact_triggered":
			return {
				eventType,
				meta,
				body: { kind: "compact_triggered", noticeRu: COMPACT_TRIGGERED_NOTICE_RU },
			};
		case "status": {
			const statusText = sanitizeHumanStepText(
				readOptionalStringProp(data, "summaryRu") ??
					readOptionalStringProp(data, "message") ??
					readOptionalStringProp(data, "text"),
			);
			return { eventType, meta, body: { kind: "status", statusText } };
		}
		case "tool_call":
		case "tool_start":
		case "tool_call_started":
			return {
				eventType,
				meta,
				body: {
					kind: "tool_start",
					payload: parseToolStartPayload(data, defaultToolName, nowMs),
				},
			};
		case "tool_result":
		case "tool_end":
		case "tool_call_finished":
			return {
				eventType,
				meta,
				body: {
					kind: "tool_result",
					payload: parseToolResultPayload(data, fallbackToolName),
				},
			};
		case "confirmation_required":
		case "tool_confirmation_required":
		case "action_proposal":
			return {
				eventType,
				meta,
				body: {
					kind: "confirmation_required",
					payload: parseConfirmationPayload(data, defaultToolName, nowMs),
				},
			};
		case "react_steps":
		case "react_pipeline":
			return { eventType, meta, body: { kind: "react_steps", data } };
		case "proactive_alert":
			return { eventType, meta, body: { kind: "proactive_alert", data } };
		case "proactive_alert_resolved":
			return {
				eventType,
				meta,
				body: {
					kind: "proactive_alert_resolved",
					id: String(data.id || ""),
					status: data.status === "approved" ? "approved" : "rejected",
				},
			};
		case "proactive_alert_dismissed":
			return {
				eventType,
				meta,
				body: { kind: "proactive_alert_dismissed", alertId: String(data.alertId || "") },
			};
		case "plan_updated":
			return { eventType, meta, body: { kind: "plan_updated", plan: data.plan } };
		case "done":
		case "finish":
		case "final":
		case "final_answer":
			return {
				eventType,
				meta,
				body: {
					kind: "done",
					payload: {
						text: typeof data.text === "string" ? data.text : undefined,
						turnSummary: parseAgentTurnSummary(data.turnSummary),
						plan: data.plan,
						hasPlan: data.plan !== undefined,
					},
				},
			};
		case "budget_exceeded":
			return {
				eventType,
				meta,
				body: { kind: "budget_exceeded", messageRu: BUDGET_EXCEEDED_NOTICE_RU },
			};
		case "error":
			return {
				eventType,
				meta,
				body: { kind: "error", payload: extractSseErrorMessage(data) },
			};
		default:
			return { eventType, meta, body: { kind: "unknown", eventType } };
	}
}

export function registerToolStartDedupe(
	tracker: CopilotSseDedupeTracker,
	payload: ParsedToolStartPayload,
	eventType: string,
): { readonly isDuplicate: boolean; readonly upgradedCallId?: string | undefined } {
	if (Object.keys(payload.args).length > 0) {
		if (payload.hasExplicitCallId) {
			tracker.argsByCallId.set(payload.callId, payload.args);
		} else {
			tracker.argsByToolName.set(payload.toolName, payload.args);
		}
	}

	const isPairedEvent = eventType === "tool_call_started" || eventType === "tool_start";
	if (payload.hasExplicitCallId) {
		if (isPairedEvent && tracker.startedCallIds.has(payload.callId)) {
			return { isDuplicate: true };
		}
		if (isPairedEvent && tracker.startedUnnamedToolNames.has(payload.toolName)) {
			tracker.startedUnnamedToolNames.delete(payload.toolName);
			tracker.startedCallIds.add(payload.callId);
			return { isDuplicate: true, upgradedCallId: payload.callId };
		}
		tracker.startedCallIds.add(payload.callId);
		return { isDuplicate: false };
	}

	if (isPairedEvent && tracker.startedUnnamedToolNames.has(payload.toolName)) {
		return { isDuplicate: true };
	}
	tracker.startedUnnamedToolNames.add(payload.toolName);
	return { isDuplicate: false };
}

export function resolveToolResultArgs(
	tracker: CopilotSseDedupeTracker,
	payload: ParsedToolResultPayload,
): Record<string, unknown> {
	if (Object.keys(payload.directArgs).length > 0) {
		return payload.directArgs;
	}
	if (payload.hasExplicitCallId) {
		return tracker.argsByCallId.get(payload.callId) ?? {};
	}
	return tracker.argsByToolName.get(payload.toolName) ?? {};
}

export function registerToolResultDedupe(
	tracker: CopilotSseDedupeTracker,
	payload: ParsedToolResultPayload,
	eventType: string,
): { readonly isDuplicate: boolean } {
	const resultSig = hashToolResultSignature(payload.result);
	const fallbackToolSig = `${payload.toolName}:${resultSig}`;
	const explicitSig = payload.hasExplicitCallId
		? `${payload.callId}:${resultSig}`
		: fallbackToolSig;

	if (payload.hasExplicitCallId) {
		const isDupByCallId = tracker.finishedCallIds.has(payload.callId);
		const isDupByUnnamedPair =
			eventType === "tool_end" && tracker.finishedUnnamedToolSignatures.has(fallbackToolSig);
		tracker.finishedCallIds.add(payload.callId);
		tracker.finishedToolSignatures.add(explicitSig);
		if (isDupByUnnamedPair) {
			tracker.finishedUnnamedToolSignatures.delete(fallbackToolSig);
		}
		return { isDuplicate: isDupByCallId || isDupByUnnamedPair };
	}

	const isDup =
		tracker.finishedUnnamedToolSignatures.has(fallbackToolSig) ||
		(eventType === "tool_end" && tracker.finishedToolSignatures.has(fallbackToolSig));
	tracker.finishedUnnamedToolSignatures.add(fallbackToolSig);
	tracker.finishedToolSignatures.add(fallbackToolSig);
	return { isDuplicate: isDup };
}

export function stripInterimStepNoteText(
	accumulatedText: string,
	noteText: string,
	replacesStreamedInterim: boolean,
): string {
	if (!replacesStreamedInterim || !noteText) return accumulatedText;
	const trimmedAcc = accumulatedText.trim();
	if (trimmedAcc === noteText || trimmedAcc.endsWith(noteText)) {
		return trimmedAcc.slice(0, trimmedAcc.length - noteText.length).trim();
	}
	return accumulatedText;
}

export function upsertLiveStepFromStepNote(
	steps: readonly CopilotLiveStep[],
	payload: ParsedStepNotePayload,
	nowMs = Date.now(),
): { readonly steps: CopilotLiveStep[]; readonly added: boolean } {
	if (!payload.text) return { steps: [...steps], added: false };
	const alreadyExists = steps.some(
		(s) => s.kind === "note" && s.labelDoneRu === payload.text && s.iteration === payload.iteration,
	);
	if (alreadyExists) return { steps: [...steps], added: false };
	const next: CopilotLiveStep = {
		id: `step-note-${payload.iteration}-${steps.length}`,
		kind: "note",
		toolName: "step_note",
		category: "system",
		labelInProgressRu: payload.text,
		labelDoneRu: payload.text,
		narrationRu: payload.text,
		iteration: payload.iteration,
		status: "done",
		startedAtMs: nowMs,
	};
	return { steps: [...steps, next], added: true };
}

export function upsertLiveStepFromToolStart(
	steps: readonly CopilotLiveStep[],
	payload: ParsedToolStartPayload,
	nowMs = Date.now(),
): CopilotLiveStep[] {
	const nextList = [...steps];
	const existingIdx = nextList.findIndex(
		(s) =>
			(payload.hasExplicitCallId && s.id === payload.callId) ||
			(!payload.hasExplicitCallId && s.status === "running" && s.toolName === payload.toolName),
	);
	const existing = existingIdx >= 0 ? nextList[existingIdx] : undefined;
	const nextStep: CopilotLiveStep = {
		id: existing ? existing.id : payload.callId,
		kind: "tool",
		toolName: payload.toolName,
		...(payload.domain ? { domain: payload.domain } : {}),
		...(payload.action ? { action: payload.action } : {}),
		category: payload.humanMeta.category,
		labelInProgressRu: payload.humanMeta.inProgressRu,
		labelDoneRu: payload.humanMeta.doneRu,
		...(payload.narrationRu || existing?.narrationRu
			? { narrationRu: payload.narrationRu || existing?.narrationRu }
			: {}),
		status: "running",
		startedAtMs: existing ? existing.startedAtMs : nowMs,
		...(payload.humanMeta.technicalCode ? { technicalCode: payload.humanMeta.technicalCode } : {}),
	};
	if (existingIdx >= 0) {
		nextList[existingIdx] = nextStep;
	} else {
		nextList.push(nextStep);
	}
	return nextList;
}

export function upgradeUnnamedLiveStepCallId(
	steps: readonly CopilotLiveStep[],
	toolName: string,
	newCallId: string,
): CopilotLiveStep[] {
	const nextList = [...steps];
	for (let idx = nextList.length - 1; idx >= 0; idx -= 1) {
		const candidate = nextList[idx];
		if (candidate && candidate.toolName === toolName && candidate.status === "running" && candidate.id !== newCallId) {
			nextList[idx] = { ...candidate, id: newCallId };
			break;
		}
	}
	return nextList;
}

export function upsertLiveStepFromConfirmation(
	steps: readonly CopilotLiveStep[],
	payload: ParsedConfirmationPayload,
	nowMs = Date.now(),
): CopilotLiveStep[] {
	const nextList = [...steps];
	const existingIdx = nextList.findIndex(
		(s) =>
			(payload.hasExplicitCallId && s.id === payload.callId) ||
			(!payload.hasExplicitCallId && s.status === "running" && s.toolName === payload.toolName),
	);
	const existing = existingIdx >= 0 ? nextList[existingIdx] : undefined;
	const confirmStep: CopilotLiveStep = {
		id: existing ? existing.id : payload.callId,
		kind: "tool",
		toolName: payload.toolName,
		...(payload.domain ? { domain: payload.domain } : {}),
		...(payload.action ? { action: payload.action } : {}),
		category: payload.humanMeta.category,
		labelInProgressRu: payload.humanMeta.inProgressRu,
		labelDoneRu: payload.humanMeta.doneRu,
		status: "awaiting_confirm",
		startedAtMs: existing ? existing.startedAtMs : nowMs,
		...(payload.humanMeta.technicalCode ? { technicalCode: payload.humanMeta.technicalCode } : {}),
	};
	if (existingIdx >= 0) {
		nextList[existingIdx] = confirmStep;
	} else {
		nextList.push(confirmStep);
	}
	return nextList;
}

export function upsertLiveStepFromToolResult(
	steps: readonly CopilotLiveStep[],
	params: {
		readonly payload: ParsedToolResultPayload;
		readonly domain?: string | undefined;
		readonly action?: string | undefined;
		readonly humanMeta: CopilotToolHumanLabel;
		readonly resultSummaryRu?: string | undefined;
		readonly nowMs?: number | undefined;
	},
): CopilotLiveStep[] {
	const { payload, domain, action, humanMeta, resultSummaryRu, nowMs = Date.now() } = params;
	const nextList = [...steps];
	let matchIdx = payload.hasExplicitCallId
		? nextList.findIndex((s) => s.id === payload.callId)
		: -1;
	if (matchIdx < 0 && payload.toolName) {
		for (let idx = nextList.length - 1; idx >= 0; idx -= 1) {
			const candidate = nextList[idx];
			if (
				candidate &&
				candidate.toolName === payload.toolName &&
				candidate.status !== "done" &&
				candidate.status !== "error"
			) {
				matchIdx = idx;
				break;
			}
		}
	}
	const matched = matchIdx >= 0 ? nextList[matchIdx] : undefined;
	const resRec = isPlainRecord(payload.result) ? payload.result : undefined;
	const status: CopilotLiveStep["status"] =
		payload.isAwaitingConfirm ||
		(matched?.status === "awaiting_confirm" && resRec?.status === "confirmation_required")
			? "awaiting_confirm"
			: payload.isOk
				? "done"
				: "error";

	if (matched) {
		const computedDuration =
			payload.durationMs ??
			(matched.startedAtMs > 0 ? Math.max(1, nowMs - matched.startedAtMs) : undefined);
		nextList[matchIdx] = {
			...matched,
			kind: "tool",
			...(domain ? { domain } : {}),
			...(action ? { action } : {}),
			category: humanMeta.category,
			labelInProgressRu: humanMeta.inProgressRu,
			labelDoneRu: humanMeta.doneRu,
			...(payload.stepOutcome ? { outcome: payload.stepOutcome } : {}),
			status,
			...(computedDuration !== undefined ? { durationMs: computedDuration } : {}),
			...(resultSummaryRu ? { resultSummaryRu } : {}),
			...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
		};
		return nextList;
	}

	if (payload.toolName) {
		nextList.push({
			id: payload.callId || `${payload.toolName}-${nowMs}`,
			kind: "tool",
			toolName: payload.toolName,
			...(domain ? { domain } : {}),
			...(action ? { action } : {}),
			category: humanMeta.category,
			labelInProgressRu: humanMeta.inProgressRu,
			labelDoneRu: humanMeta.doneRu,
			...(payload.stepOutcome ? { outcome: payload.stepOutcome } : {}),
			status,
			startedAtMs: nowMs,
			...(payload.durationMs !== undefined ? { durationMs: payload.durationMs } : {}),
			...(resultSummaryRu ? { resultSummaryRu } : {}),
			...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
		});
	}
	return nextList;
}

export function resolveToolResultDisplayMeta(
	payload: ParsedToolResultPayload,
	resolvedArgs: Record<string, unknown>,
	rawEventData: Record<string, unknown>,
): {
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly humanMeta: CopilotToolHumanLabel;
	readonly resultSummaryRu?: string | undefined;
} {
	const domain = payload.domain ?? readOptionalStringProp(resolvedArgs, "domain");
	const action = payload.action ?? readOptionalStringProp(resolvedArgs, "action");
	const humanMeta = resolveToolHumanLabel(payload.toolName, {
		domain,
		action,
		args: resolvedArgs,
		summaryRu: payload.explicitSummaryRu,
	});
	const resultSummaryRu =
		payload.stepOutcome?.whatDoneRu ??
		extractStepResultSummaryRu(rawEventData, payload.result, payload.isOk);
	return {
		...(domain ? { domain } : {}),
		...(action ? { action } : {}),
		humanMeta,
		...(resultSummaryRu ? { resultSummaryRu } : {}),
	};
}

export function finalizeLiveSteps(
	steps?: readonly CopilotLiveStep[],
	nowMs = Date.now(),
): CopilotLiveStep[] {
	if (!steps || steps.length === 0) return [];
	return steps.map((step) => {
		if (step.status !== "running") return step;
		const elapsed =
			step.startedAtMs > 0 ? Math.max(1, nowMs - step.startedAtMs) : step.durationMs;
		return {
			...step,
			status: "done" as const,
			...(typeof elapsed === "number" ? { durationMs: elapsed } : {}),
		};
	});
}
