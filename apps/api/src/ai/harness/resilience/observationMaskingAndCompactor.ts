/**
 * @file apps/api/src/ai/harness/resilience/observationMaskingAndCompactor.ts
 * @description Hybrid Observation Masking with an immutable clinical SafetyAnchor.
 *
 * Open-source & SSOT references:
 * - Observation masking strategy inspired by JetBrains Research *The Complexity Trap*
 *   (`JetBrains-Research/the-complexity-trap`, NeurIPS DL4C): keep the latest `K=4` turns
 *   intact and deterministically mask bulky older `role: "tool"` outputs into 1-line descriptors
 *   while preserving `tool_call_id` pairing and JSON validity.
 * - Reuses `estimateTextTokens` and `extractEntitiesFromDialogue` from `@dental/shared/ai`.
 *
 * MINE-2 invariants:
 * - Masked tool descriptors ALWAYS preserve `ok`, `code` (on error/denial), `tainted`, `rows`,
 *   up to 5 `ids`, and `seq`.
 * - Never drops `assistant.tool_calls` or removes paired `role: "tool"` entries.
 */

import { estimateTextTokens, extractEntitiesFromDialogue } from "@dental/shared/ai";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import type { AgentRouterChatMessage } from "../../router/routerTypes.js";

const logger = createApiLogger("observationMasking");

export interface SafetyAnchor {
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly allergies: readonly string[];
	readonly activePlanSummary?: string | undefined;
	readonly kopeckAmounts: readonly string[];
	readonly fdiTeeth: readonly number[];
	readonly taintedLabels: readonly string[];
}

export interface ObservationMaskingOptions {
	/** Number of most recent logical turns to keep unmasked (default: 4). */
	readonly keepLastTurns?: number | undefined;
	/** Tool outputs longer than this character threshold in older turns are masked (default: 300). */
	readonly maxUnmaskedToolChars?: number | undefined;
	/** Base sequence index for `(full: seq=<n>)` pointers (default: 1). */
	readonly sequenceBase?: number | undefined;
	/** Optional authoritative anchor fields from session / patient state. */
	readonly seedAnchor?: Partial<SafetyAnchor> | undefined;
}

export interface ObservationMaskingResult {
	readonly messages: AgentRouterChatMessage[];
	readonly safetyAnchor: SafetyAnchor;
	readonly safetyAnchorBlock: string;
	readonly maskedCount: number;
	readonly tokensBefore: number;
	readonly tokensAfter: number;
	readonly tokensSaved: number;
	readonly savingsRatio: number;
}

const DEFAULT_KEEP_LAST_TURNS = 4;
const DEFAULT_MAX_UNMASKED_TOOL_CHARS = 300;
const MAX_PREVIEW_IDS = 5;
const MAX_ANCHOR_ALLERGIES = 12;
const MAX_ANCHOR_AMOUNTS = 24;
const MAX_ANCHOR_TEETH = 40;
const MAX_ANCHOR_TAINTED = 16;

function isValidFdiTooth(n: number): boolean {
	return (n >= 11 && n <= 48 && n % 10 >= 1 && n % 10 <= 8) || (n >= 51 && n <= 85 && n % 10 >= 1 && n % 10 <= 5);
}

function tryParseJson(text: string): unknown {
	const trimmed = text.trim();
	if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
		return undefined;
	}
	try {
		return JSON.parse(trimmed);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Tool output started with brace/bracket but is not valid JSON");
		return undefined;
	}
}

function collectSafetyFromJson(
	node: unknown,
	acc: {
		patientId?: string | undefined;
		visitId?: string | undefined;
		activePlanSummary?: string | undefined;
		allergies: Set<string>;
		kopeckAmounts: Set<string>;
		fdiTeeth: Set<number>;
		taintedLabels: Set<string>;
	},
	depth = 0,
): void {
	if (depth > 8 || node === null || node === undefined) return;
	if (Array.isArray(node)) {
		for (const item of node) {
			collectSafetyFromJson(item, acc, depth + 1);
		}
		return;
	}
	if (typeof node !== "object") return;

	for (const [key, value] of Object.entries(node)) {
		const lowerKey = key.toLowerCase();

		if ((lowerKey === "patientid" || lowerKey === "patient_id") && typeof value === "string" && value.trim()) {
			if (!acc.patientId) acc.patientId = value.trim();
		} else if ((lowerKey === "visitid" || lowerKey === "visit_id") && typeof value === "string" && value.trim()) {
			if (!acc.visitId) acc.visitId = value.trim();
		} else if (
			(lowerKey === "activeplan" || lowerKey === "active_plan" || lowerKey === "planid" || lowerKey === "plan_id") &&
			!acc.activePlanSummary
		) {
			if (typeof value === "string" && value.trim()) {
				acc.activePlanSummary = value.trim().slice(0, 120);
			} else if (value && typeof value === "object") {
				const planId = Reflect.get(value, "id") ?? Reflect.get(value, "planId");
				const title = Reflect.get(value, "title") ?? Reflect.get(value, "name");
				if (typeof planId === "string" || typeof title === "string") {
					acc.activePlanSummary = [planId, title]
						.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
						.join(" ")
						.slice(0, 120);
				}
			}
		} else if (lowerKey === "allergies" || lowerKey === "allergy" || lowerKey === "аллергии") {
			if (typeof value === "string" && value.trim()) {
				acc.allergies.add(value.trim().slice(0, 80));
			} else if (Array.isArray(value)) {
				for (const item of value) {
					if (typeof item === "string" && item.trim()) {
						acc.allergies.add(item.trim().slice(0, 80));
					} else if (item && typeof item === "object") {
						const label = Reflect.get(item, "name") ?? Reflect.get(item, "substance");
						if (typeof label === "string" && label.trim()) {
							acc.allergies.add(label.trim().slice(0, 80));
						}
					}
				}
			}
		} else if (
			(key.endsWith("Kopecks") || lowerKey.endsWith("_kopecks")) &&
			(typeof value === "number" || typeof value === "string" || typeof value === "bigint")
		) {
			if (acc.kopeckAmounts.size < MAX_ANCHOR_AMOUNTS) {
				acc.kopeckAmounts.add(`${key}=${String(value)}`);
			}
		} else if (
			lowerKey === "tooth" ||
			lowerKey === "toothnumber" ||
			lowerKey === "tooth_number" ||
			lowerKey === "activetooth" ||
			lowerKey === "active_tooth"
		) {
			const num = typeof value === "number" ? value : typeof value === "string" ? Number.parseInt(value, 10) : NaN;
			if (Number.isInteger(num) && isValidFdiTooth(num) && acc.fdiTeeth.size < MAX_ANCHOR_TEETH) {
				acc.fdiTeeth.add(num);
			}
		} else if (lowerKey === "targetteeth" || lowerKey === "target_teeth" || lowerKey === "teeth") {
			if (Array.isArray(value)) {
				for (const item of value) {
					const num = typeof item === "number" ? item : typeof item === "string" ? Number.parseInt(item, 10) : NaN;
					if (Number.isInteger(num) && isValidFdiTooth(num) && acc.fdiTeeth.size < MAX_ANCHOR_TEETH) {
						acc.fdiTeeth.add(num);
					}
				}
			}
		} else if (lowerKey === "tainted_labels" || lowerKey === "taintedlabels") {
			if (Array.isArray(value)) {
				for (const item of value) {
					if (typeof item === "string" && item.trim() && acc.taintedLabels.size < MAX_ANCHOR_TAINTED) {
						acc.taintedLabels.add(item.trim().slice(0, 64));
					}
				}
			} else if (typeof value === "string" && value.trim()) {
				acc.taintedLabels.add(value.trim().slice(0, 64));
			}
		} else if (lowerKey === "tainted" && value === true && acc.taintedLabels.size < MAX_ANCHOR_TAINTED) {
			acc.taintedLabels.add("untrusted_tool_output");
		}

		if (value && typeof value === "object") {
			collectSafetyFromJson(value, acc, depth + 1);
		}
	}
}

/**
 * Extracts an immutable clinical SafetyAnchor across the entire conversation history
 * (patientId, visitId, allergies, activePlan, `*Kopecks`, FDI teeth, `tainted_labels`).
 */
export function extractSafetyAnchor(
	messages: readonly AgentRouterChatMessage[],
	seed?: Partial<SafetyAnchor>,
): SafetyAnchor {
	const acc: {
		patientId?: string | undefined;
		visitId?: string | undefined;
		activePlanSummary?: string | undefined;
		allergies: Set<string>;
		kopeckAmounts: Set<string>;
		fdiTeeth: Set<number>;
		taintedLabels: Set<string>;
	} = {
		patientId: seed?.patientId,
		visitId: seed?.visitId,
		activePlanSummary: seed?.activePlanSummary,
		allergies: new Set(seed?.allergies ?? []),
		kopeckAmounts: new Set(seed?.kopeckAmounts ?? []),
		fdiTeeth: new Set(seed?.fdiTeeth ?? []),
		taintedLabels: new Set(seed?.taintedLabels ?? []),
	};

	for (const msg of messages) {
		const content = msg.content;
		if (typeof content !== "string" || content.length === 0) continue;

		const parsed = tryParseJson(content);
		if (parsed !== undefined) {
			collectSafetyFromJson(parsed, acc);
		}

		// Extract clinical text entities (reuses @dental/shared/ai)
		const extracted = extractEntitiesFromDialogue(content);
		for (const tooth of extracted.teeth) {
			if (isValidFdiTooth(tooth) && acc.fdiTeeth.size < MAX_ANCHOR_TEETH) {
				acc.fdiTeeth.add(tooth);
			}
		}
		for (const allergy of extracted.allergies ?? []) {
			if (acc.allergies.size < MAX_ANCHOR_ALLERGIES) {
				acc.allergies.add(allergy);
			}
		}

		// Text-level fallbacks for patientId / visitId / *Kopecks / tainted_labels
		if (!acc.patientId) {
			const m = /\bpatientId\s*[:=]\s*["']?([A-Za-z0-9_-]{4,64})["']?/i.exec(content);
			if (m?.[1]) acc.patientId = m[1];
		}
		if (!acc.visitId) {
			const m = /\bvisitId\s*[:=]\s*["']?([A-Za-z0-9_-]{4,64})["']?/i.exec(content);
			if (m?.[1]) acc.visitId = m[1];
		}
		const kopeckRegex = /\b([A-Za-z][A-Za-z0-9_]*Kopecks)\s*[:=]\s*(\d+)\b/g;
		let kopMatch: RegExpExecArray | null;
		while ((kopMatch = kopeckRegex.exec(content)) !== null) {
			if (kopMatch[1] && kopMatch[2] && acc.kopeckAmounts.size < MAX_ANCHOR_AMOUNTS) {
				acc.kopeckAmounts.add(`${kopMatch[1]}=${kopMatch[2]}`);
			}
		}
		if (content.includes("<untrusted_data>") || content.includes("TAINT_LOCKED")) {
			if (acc.taintedLabels.size < MAX_ANCHOR_TAINTED) {
				acc.taintedLabels.add("untrusted_external_data");
			}
		}
	}

	return {
		...(acc.patientId !== undefined ? { patientId: acc.patientId } : {}),
		...(acc.visitId !== undefined ? { visitId: acc.visitId } : {}),
		allergies: Array.from(acc.allergies).slice(0, MAX_ANCHOR_ALLERGIES),
		...(acc.activePlanSummary !== undefined ? { activePlanSummary: acc.activePlanSummary } : {}),
		kopeckAmounts: Array.from(acc.kopeckAmounts).slice(0, MAX_ANCHOR_AMOUNTS),
		fdiTeeth: Array.from(acc.fdiTeeth).sort((a, b) => a - b).slice(0, MAX_ANCHOR_TEETH),
		taintedLabels: Array.from(acc.taintedLabels).slice(0, MAX_ANCHOR_TAINTED),
	};
}

/**
 * Formats the SafetyAnchor as a compact immutable block. Returns `""` when empty (zero noise).
 */
export function formatSafetyAnchorMessage(anchor: SafetyAnchor): string {
	const parts: string[] = [];
	if (anchor.patientId) parts.push(`patientId=${anchor.patientId}`);
	if (anchor.visitId) parts.push(`visitId=${anchor.visitId}`);
	if (anchor.allergies.length > 0) parts.push(`allergies=${anchor.allergies.join("; ")}`);
	if (anchor.activePlanSummary) parts.push(`activePlan=${anchor.activePlanSummary}`);
	if (anchor.fdiTeeth.length > 0) parts.push(`FDI=${anchor.fdiTeeth.join(",")}`);
	if (anchor.kopeckAmounts.length > 0) parts.push(`amounts=${anchor.kopeckAmounts.join(",")}`);
	if (anchor.taintedLabels.length > 0) parts.push(`tainted_labels=${anchor.taintedLabels.join(",")}`);

	if (parts.length === 0) return "";
	return `[SAFETY_ANCHOR] ${parts.join(" | ")}`;
}

function buildToolCallNameIndex(messages: readonly AgentRouterChatMessage[]): Map<string, string> {
	const map = new Map<string, string>();
	for (const msg of messages) {
		if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
			for (const tc of msg.tool_calls) {
				if (tc?.id && tc.function?.name) {
					map.set(tc.id, tc.function.name);
				}
			}
		}
	}
	return map;
}

function splitIntoLogicalTurnStartIndexes(messages: readonly AgentRouterChatMessage[]): number[] {
	const starts: number[] = [];
	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (!msg) continue;
		if (msg.role === "user") {
			starts.push(i);
		}
	}
	if (starts.length > 0) {
		return starts;
	}
	// Fallback when conversation contains only assistant/tool sequences without user turns
	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (msg?.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
			starts.push(i);
		}
	}
	return starts;
}

function inspectToolOutputMeta(rawContent: string): {
	readonly ok: boolean;
	readonly code?: string | undefined;
	readonly tainted: boolean;
	readonly rows: number;
	readonly ids: string[];
} {
	const parsed = tryParseJson(rawContent);
	const rawLower = rawContent.toLowerCase();
	let ok = true;
	let code: string | undefined = undefined;
	let tainted =
		rawLower.includes("<untrusted_data>") ||
		rawLower.includes("tainted_labels") ||
		rawLower.includes('"tainted":true');
	let rows = 0;
	const ids: string[] = [];

	const pushId = (candidate: unknown): void => {
		if (ids.length >= MAX_PREVIEW_IDS) return;
		if (typeof candidate === "string" && candidate.trim().length > 0) {
			const clean = candidate.trim().slice(0, 40);
			if (!ids.includes(clean)) ids.push(clean);
		} else if (typeof candidate === "number" && Number.isFinite(candidate)) {
			const str = String(candidate);
			if (!ids.includes(str)) ids.push(str);
		}
	};

	const inspectRows = (arr: readonly unknown[]): void => {
		rows = Math.max(rows, arr.length);
		for (const item of arr) {
			if (ids.length >= MAX_PREVIEW_IDS) break;
			if (item && typeof item === "object" && !Array.isArray(item)) {
				pushId(
					Reflect.get(item, "id") ??
						Reflect.get(item, "patientId") ??
						Reflect.get(item, "visitId") ??
						Reflect.get(item, "invoiceId") ??
						Reflect.get(item, "planId"),
				);
			}
		}
	};

	if (Array.isArray(parsed)) {
		inspectRows(parsed);
	} else if (parsed && typeof parsed === "object") {
		const okVal = Reflect.get(parsed, "ok");
		const successVal = Reflect.get(parsed, "success");
		const statusVal = Reflect.get(parsed, "status");
		const errorVal = Reflect.get(parsed, "error");
		const codeVal = Reflect.get(parsed, "code");
		const taintedVal = Reflect.get(parsed, "tainted");
		const taintedLabelsVal = Reflect.get(parsed, "tainted_labels") ?? Reflect.get(parsed, "taintedLabels");

		if (
			okVal === false ||
			successVal === false ||
			statusVal === "failed" ||
			statusVal === "error" ||
			(typeof errorVal === "string" && errorVal.length > 0)
		) {
			ok = false;
		}
		if (typeof codeVal === "string" && codeVal.trim().length > 0) {
			code = codeVal.trim();
		}
		if (
			taintedVal === true ||
			(Array.isArray(taintedLabelsVal) && taintedLabelsVal.length > 0)
		) {
			tainted = true;
		}

		pushId(Reflect.get(parsed, "id") ?? Reflect.get(parsed, "patientId") ?? Reflect.get(parsed, "visitId"));

		for (const listKey of ["rows", "items", "data", "results", "patients", "appointments", "records"]) {
			const maybeArr = Reflect.get(parsed, listKey);
			if (Array.isArray(maybeArr)) {
				inspectRows(maybeArr);
			}
		}
	}

	return {
		ok,
		...(code !== undefined ? { code } : {}),
		tainted,
		rows,
		ids,
	};
}

function estimateMessagesTokens(messages: readonly AgentRouterChatMessage[]): number {
	let total = 0;
	for (const msg of messages) {
		total += 4; // message envelope
		if (typeof msg.content === "string") total += estimateTextTokens(msg.content);
		if (typeof msg.reasoning_content === "string") total += estimateTextTokens(msg.reasoning_content);
		if (typeof msg.tool_call_id === "string") total += 2 + estimateTextTokens(msg.tool_call_id);
		if (Array.isArray(msg.tool_calls)) {
			for (const tc of msg.tool_calls) {
				total += 12 + estimateTextTokens(tc.function.name) + estimateTextTokens(tc.function.arguments);
			}
		}
	}
	return total;
}

/**
 * Masks bulky `role: "tool"` outputs older than `keepLastTurns` into deterministic 1-line JSON markers,
 * while preserving `tool_call_id` pairing, `ok`/`code`/`tainted` flags (MINE-2), and extracting
 * an immutable SafetyAnchor covering all 40+ turns.
 */
export function maskOldToolObservations(
	messages: readonly AgentRouterChatMessage[],
	options: ObservationMaskingOptions = {},
): ObservationMaskingResult {
	const keepLastTurns = Math.max(1, options.keepLastTurns ?? DEFAULT_KEEP_LAST_TURNS);
	const maxUnmaskedToolChars = Math.max(64, options.maxUnmaskedToolChars ?? DEFAULT_MAX_UNMASKED_TOOL_CHARS);
	const sequenceBase = options.sequenceBase ?? 1;

	const tokensBefore = estimateMessagesTokens(messages);
	const safetyAnchor = extractSafetyAnchor(messages, options.seedAnchor);
	const safetyAnchorBlock = formatSafetyAnchorMessage(safetyAnchor);
	const callNameById = buildToolCallNameIndex(messages);

	const turnStarts = splitIntoLogicalTurnStartIndexes(messages);
	const keepFromIndex =
		turnStarts.length > keepLastTurns
			? (turnStarts[turnStarts.length - keepLastTurns] ?? 0)
			: 0;

	let maskedCount = 0;
	let lastUserIdx = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}

	const out: AgentRouterChatMessage[] = messages.map((msg, idx) => {
		// Strip bulky reasoning_content from completed earlier user turns (DeepSeek R1/V4 spec:
		// reasoning_content is only needed inside the active current user turn, never prior turns).
		if (
			msg.role === "assistant" &&
			lastUserIdx > 0 &&
			idx < lastUserIdx &&
			"reasoning_content" in msg &&
			msg.reasoning_content !== undefined
		) {
			const stripped: AgentRouterChatMessage = { role: msg.role };
			if (msg.content !== undefined) stripped.content = msg.content;
			if (msg.name !== undefined) stripped.name = msg.name;
			if (msg.tool_call_id !== undefined) stripped.tool_call_id = msg.tool_call_id;
			if (msg.tool_calls !== undefined) stripped.tool_calls = msg.tool_calls;
			return stripped;
		}

		if (
			msg.role !== "tool" ||
			idx >= keepFromIndex ||
			typeof msg.content !== "string" ||
			msg.content.length <= maxUnmaskedToolChars
		) {
			return { ...msg };
		}

		// Already masked: keep idempotent without double-wrapping
		if (msg.content.includes("[masked: call=")) {
			return { ...msg };
		}

		const seq = sequenceBase + idx;
		const callName = (msg.tool_call_id ? callNameById.get(msg.tool_call_id) : undefined) ?? msg.name ?? "tool";
		const meta = inspectToolOutputMeta(msg.content);

		const markerParts: string[] = [`call=${callName}`, `ok=${String(meta.ok)}`];
		if (meta.code) markerParts.push(`code=${meta.code}`);
		if (meta.tainted) markerParts.push("tainted=true");
		markerParts.push(`rows=${meta.rows}`);
		markerParts.push(`ids=${meta.ids.length > 0 ? meta.ids.join(",") : "none"}`);
		const summary = `[masked: ${markerParts.join(" ")} (full: seq=${seq})]`;

		// Keep JSON structure, tool_call_id, and safety flags intact (MINE-2)
		const maskedPayload: Record<string, unknown> = {
			masked: true,
			ok: meta.ok,
			...(meta.code !== undefined ? { code: meta.code } : {}),
			...(meta.tainted ? { tainted: true } : {}),
			rows: meta.rows,
			ids: meta.ids,
			seq,
			summary,
		};

		maskedCount++;
		return {
			...msg,
			content: JSON.stringify(maskedPayload),
		};
	});

	const tokensAfter = estimateMessagesTokens(out);
	const tokensSaved = Math.max(0, tokensBefore - tokensAfter);
	const savingsRatio = tokensBefore > 0 ? Number((tokensSaved / tokensBefore).toFixed(4)) : 0;

	return {
		messages: out,
		safetyAnchor,
		safetyAnchorBlock,
		maskedCount,
		tokensBefore,
		tokensAfter,
		tokensSaved,
		savingsRatio,
	};
}
