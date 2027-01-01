/**
 * @file apps/api/src/ai/harness/resilience/deepSeekMessageSanitizer.ts
 * @description Provider-aware message sanitization for DeepSeek V4/V4.1 reasoning round-trips,
 * strict tool-call pairing guarantees, streaming DSML/markup leak detection, and strict JSON Schema
 * normalization.
 *
 * Open-source & API spec references:
 * - DeepSeek Thinking Mode & Strict Tool Calling docs (`api-docs.deepseek.com`, 2025–2026) and
 *   DSML leakage reports (DeepSeek internal `<｜DSML｜` markup leaking into `delta.content`).
 * - Streaming tag-prefix buffering pattern reused from `packages/shared/src/ai/reasoningStripper.ts`
 *   (`StreamingReasoningFilter`), adapted for tool-markup tags without false positives on `<`.
 * - Pairing invariant inspired by `anomalyco/opencode` (MIT) and `cline/cline` (Apache-2.0).
 */

import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { hasUntrustedDataMarker } from "../../c1c4/untrustedDataGuard.js";
import { getActiveModelManifestV2 } from "../../modelManifestV2.js";
import type { AgentRouterChatMessage } from "../../router/routerTypes.js";

const logger = createApiLogger("deepSeekMessageSanitizer");

export interface ProviderMessageCapabilities {
	readonly provider?: string | undefined;
	readonly model?: string | undefined;
	/**
	 * Explicit reasoning field name from model capabilities (e.g. `"reasoning_content"` or `null`).
	 * When `null`, reasoning_content is never injected or preserved (universal OpenAI/Groq/Qwen/Ollama support).
	 */
	readonly reasoningField?: "reasoning_content" | "reasoning" | "thinking" | null | undefined;
	/** Retain `reasoning_content` inside the current user turn (default: inferred from reasoningField/model). */
	readonly requiresReasoningRoundTrip?: boolean | undefined;
	/** Strip `reasoning_content` from completed earlier user turns (default: true, saves 30–60% tokens). */
	readonly stripPriorTurnReasoning?: boolean | undefined;
	/** Fill `reasoning_content: ""` when missing on current-turn assistant messages with tool_calls (default: true when round-trip required). */
	readonly fillEmptyReasoningIfMissing?: boolean | undefined;
	/** Guarantee strict `assistant.tool_calls` <-> `tool` ordering and pairing (default: true). */
	readonly ensurePairedToolCalls?: boolean | undefined;
	/**
	 * Active tool names available in the current runtime/turn.
	 * Any historical `assistant.tool_calls` outside this set (e.g. `desktop_*` when
	 * continuing a PC chat on `android_capacitor` or `web_browser`) are deterministically
	 * folded into compact text summaries inside `assistant.content` and their paired
	 * `role: "tool"` messages are removed before sending to the LLM.
	 */
	readonly allowedToolNames?: ReadonlySet<string> | readonly string[] | undefined;
	/** Active runtime mode for cross-device context folding diagnostics. */
	readonly runtimeMode?: "web_browser" | "desktop_native" | "android_capacitor" | undefined;
}

export interface ToolCallPairingStats {
	readonly synthesizedMissing: number;
	readonly droppedOrphans: number;
	readonly droppedDuplicates: number;
	readonly reordered: number;
}

export interface SanitizedMessagesResult {
	readonly messages: AgentRouterChatMessage[];
	readonly reasoningStrippedCount: number;
	readonly reasoningFilledCount: number;
	readonly pairingStats: ToolCallPairingStats;
	readonly foldedIncompatibleToolCallsCount: number;
	readonly foldedTaintedToolCallsCount: number;
	readonly foldedToolNames: readonly string[];
}

export interface DsmlLeakDetectionResult {
	readonly leaked: boolean;
	readonly marker?: string | undefined;
	readonly index?: number | undefined;
	readonly cleanPrefix: string;
	readonly matchedText?: string | undefined;
}

export interface StreamingDsmlGuardCallbacks {
	readonly onCleanDelta?: ((text: string) => void) | undefined;
	readonly onLeakDetected?: ((detection: DsmlLeakDetectionResult) => void) | undefined;
}

export interface NormalizeStrictSchemaOptions {
	/**
	 * DeepSeek Beta strict mode rejects schemas where properties are omitted from `required`.
	 * When true, adds every property key to `required` and converts previously optional properties
	 * to accept `null`. Defaults to false to preserve optional-field semantics for non-beta callers.
	 */
	readonly forceAllRequired?: boolean | undefined;
}

const LEAK_MARKERS_LOWER: readonly string[] = [
	"<\uff5c\uff5cdsml\uff5c\uff5c",
	"<\uff5cdsml\uff5c",
	"</\uff5cdsml\uff5c",
	"<||dsml||",
	"<|dsml|",
	"</|dsml|",
	"<\uff5ctool\u2581calls\u2581begin\uff5c>",
	"<|tool_calls_begin|>",
	"<function_calls>",
	"</function_calls>",
	"<tool_call>",
	"</tool_call>",
	"</invoke>",
];

// `<invoke` requires trailing whitespace or `>` to avoid false positives on plain English text like "<invoke>" prose tags vs real markup
const INVOKE_OPEN_PREFIX = "<invoke";

const STRICT_FORBIDDEN_KEYWORDS: readonly string[] = [
	"minLength",
	"maxLength",
	"pattern",
	"format",
	"minimum",
	"maximum",
	"exclusiveMinimum",
	"exclusiveMaximum",
	"minItems",
	"maxItems",
	"patternProperties",
];

function resolveReasoningRoundTripFromManifest(
	model?: string | undefined,
): boolean | null {
	const trimmed = model?.trim().toLowerCase();
	if (!trimmed) return null;
	const table = getActiveModelManifestV2().modelCapabilities;
	if (!table) return null;
	const stripped = trimmed.includes("/")
		? (trimmed.split("/").pop() ?? trimmed)
		: trimmed;
	let suffixMatch: boolean | null = null;
	for (const [rawKey, caps] of Object.entries(table)) {
		const normKey = rawKey.trim().toLowerCase();
		if (!normKey || !caps || typeof caps !== "object") continue;
		const reqFlag: unknown = Reflect.get(caps, "requiresReasoningRoundTrip");
		const reasoningField: unknown = Reflect.get(caps, "reasoningField");
		let resolved: boolean | null = null;
		if (reasoningField === null) {
			resolved = false;
		} else if (typeof reqFlag === "boolean") {
			resolved = reqFlag;
		} else if (typeof reasoningField === "string" && reasoningField.trim().length > 0) {
			resolved = true;
		}
		if (resolved === null) continue;
		if (normKey === trimmed) return resolved;
		if (suffixMatch === null && normKey === stripped) {
			suffixMatch = resolved;
		}
	}
	return suffixMatch;
}

function inferRequiresReasoningRoundTrip(
	capabilities: ProviderMessageCapabilities | undefined,
	messages: readonly AgentRouterChatMessage[],
): boolean {
	if (capabilities?.reasoningField === null) {
		return false;
	}
	if (capabilities?.requiresReasoningRoundTrip !== undefined) {
		return capabilities.requiresReasoningRoundTrip;
	}
	if (
		capabilities?.reasoningField === "reasoning_content" ||
		capabilities?.reasoningField === "reasoning" ||
		capabilities?.reasoningField === "thinking"
	) {
		return true;
	}
	const manifestFlag = resolveReasoningRoundTripFromManifest(capabilities?.model);
	if (manifestFlag !== null) {
		return manifestFlag;
	}
	// Безопасный поведенческий фолбэк (без хардкода имён провайдеров/моделей):
	// сохраняем round-trip, если в активном ходе модель уже присылала reasoning_content.
	let lastUserIdx = -1;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		if (messages[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	for (let i = lastUserIdx + 1; i < messages.length; i += 1) {
		const msg = messages[i];
		if (msg?.role === "assistant" && typeof msg.reasoning_content === "string") {
			return true;
		}
	}
	return false;
}

function buildAbortedSyntheticToolMessage(toolCallId: string): AgentRouterChatMessage {
	return {
		role: "tool",
		tool_call_id: toolCallId,
		content: JSON.stringify({
			ok: false,
			code: "ABORTED",
			retryable: false,
			error: "Вызов инструмента прерван до получения ответа.",
		}),
	};
}

function cloneMessageWithoutReasoning(msg: AgentRouterChatMessage): AgentRouterChatMessage {
	const copy: AgentRouterChatMessage = { role: msg.role };
	if (msg.content !== undefined) copy.content = msg.content;
	if (msg.name !== undefined) copy.name = msg.name;
	if (msg.tool_call_id !== undefined) copy.tool_call_id = msg.tool_call_id;
	if (msg.tool_calls !== undefined) copy.tool_calls = msg.tool_calls;
	return copy;
}

function summarizeFoldedToolOutput(rawContent: string | null | undefined): {
	readonly text: string;
	readonly tainted: boolean;
	readonly failed: boolean;
} {
	if (!rawContent || !rawContent.trim()) {
		return { text: "выполнено ранее", tainted: false, failed: false };
	}
	const trimmed = rawContent.trim();
	let tainted = hasUntrustedDataMarker(trimmed);
	let failed = false;
	let errorCode: string | undefined;
	let candidate = trimmed;

	if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
		try {
			const parsed: unknown = JSON.parse(trimmed);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				const rawTainted = Reflect.get(parsed, "tainted");
				const rawTaintedLabels =
					Reflect.get(parsed, "taintedLabels") ?? Reflect.get(parsed, "tainted_labels");
				if (
					rawTainted === true ||
					(Array.isArray(rawTaintedLabels) && rawTaintedLabels.length > 0)
				) {
					tainted = true;
				}
				const rawOk = Reflect.get(parsed, "ok");
				const rawSuccess = Reflect.get(parsed, "success");
				const rawStatus = Reflect.get(parsed, "status");
				const rawError = Reflect.get(parsed, "error");
				const rawCode = Reflect.get(parsed, "errorCode") ?? Reflect.get(parsed, "code");
				if (
					rawOk === false ||
					rawSuccess === false ||
					rawStatus === "failed" ||
					(typeof rawError === "string" && rawError.trim().length > 0)
				) {
					failed = true;
				}
				if (typeof rawCode === "string" && rawCode.trim().length > 0) {
					errorCode = rawCode.trim();
				}
				const summaryRu = Reflect.get(parsed, "summaryRu");
				const message = Reflect.get(parsed, "message");
				if (typeof summaryRu === "string" && summaryRu.trim()) {
					candidate = summaryRu.trim();
				} else if (typeof message === "string" && message.trim()) {
					candidate = message.trim();
				} else if (typeof rawError === "string" && rawError.trim()) {
					candidate = rawError.trim();
				} else if (typeof rawStatus === "string" && rawStatus.trim()) {
					candidate = `статус ${rawStatus.trim()}`;
				}
			}
		} catch (parseErr: unknown) {
			logger.debug(
				{ err: safeLogError(parseErr) },
				"Folded tool output started with brace/bracket but is not valid JSON",
			);
		}
	}

	const tags: string[] = [];
	if (tainted) {
		tags.push("[TAINTED]");
	}
	if (failed) {
		tags.push(errorCode ? `[ok=false code=${errorCode}]` : "[ok=false]");
	}
	const prefix = tags.length > 0 ? `${tags.join(" ")} ` : "";
	const singleLine = `${prefix}${candidate.replace(/\s+/g, " ").trim()}`.trim();
	const clipped = singleLine.length > 240 ? `${singleLine.slice(0, 237)}...` : singleLine;
	return { text: clipped, tainted, failed };
}

function foldIncompatibleHistoryToolCalls(
	messages: readonly AgentRouterChatMessage[],
	allowedToolNames?: ReadonlySet<string> | readonly string[] | undefined,
): {
	readonly messages: AgentRouterChatMessage[];
	readonly foldedCount: number;
	readonly foldedTaintedCount: number;
	readonly foldedToolNames: readonly string[];
} {
	if (!allowedToolNames) {
		return {
			messages: messages.map((m) => ({ ...m })),
			foldedCount: 0,
			foldedTaintedCount: 0,
			foldedToolNames: [],
		};
	}

	const allowedSet: ReadonlySet<string> =
		allowedToolNames instanceof Set ? allowedToolNames : new Set(allowedToolNames);

	const toolContentByCallId = new Map<string, string>();
	for (const msg of messages) {
		if (msg.role === "tool" && typeof msg.tool_call_id === "string" && msg.tool_call_id.length > 0) {
			if (typeof msg.content === "string") {
				toolContentByCallId.set(msg.tool_call_id, msg.content);
			}
		}
	}

	const foldedCallIds = new Set<string>();
	const foldedToolNamesSet = new Set<string>();
	let foldedCount = 0;
	let foldedTaintedCount = 0;

	const firstPass: AgentRouterChatMessage[] = [];
	for (const msg of messages) {
		if (msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
			const keptCalls: NonNullable<AgentRouterChatMessage["tool_calls"]> = [];
			const foldedNotes: string[] = [];

			for (const tc of msg.tool_calls) {
				const fnName = tc?.function?.name ?? "";
				if (fnName && allowedSet.has(fnName)) {
					keptCalls.push(tc);
				} else {
					foldedCount++;
					if (fnName) foldedToolNamesSet.add(fnName);
					if (tc?.id) foldedCallIds.add(tc.id);
					const brief = summarizeFoldedToolOutput(tc?.id ? toolContentByCallId.get(tc.id) : undefined);
					if (brief.tainted) {
						foldedTaintedCount++;
					}
					foldedNotes.push(
						`[Ранее на другом устройстве выполнен инструмент ${fnName || "unknown"}: ${brief.text}]`,
					);
				}
			}

			if (foldedNotes.length === 0) {
				firstPass.push({ ...msg });
				continue;
			}

			const existingContent = typeof msg.content === "string" ? msg.content.trim() : "";
			const mergedContent = existingContent
				? `${existingContent}\n${foldedNotes.join("\n")}`
				: foldedNotes.join("\n");

			const nextMsg: AgentRouterChatMessage = {
				role: "assistant",
				content: mergedContent,
			};
			if (msg.name !== undefined) nextMsg.name = msg.name;
			if (msg.reasoning_content !== undefined) nextMsg.reasoning_content = msg.reasoning_content;
			if (keptCalls.length > 0) {
				nextMsg.tool_calls = keptCalls;
			}
			firstPass.push(nextMsg);
			continue;
		}

		firstPass.push({ ...msg });
	}

	if (foldedCount === 0) {
		return {
			messages: firstPass,
			foldedCount: 0,
			foldedTaintedCount: 0,
			foldedToolNames: [],
		};
	}

	const filtered = firstPass.filter(
		(msg) => !(msg.role === "tool" && msg.tool_call_id && foldedCallIds.has(msg.tool_call_id)),
	);

	return {
		messages: filtered,
		foldedCount,
		foldedTaintedCount,
		foldedToolNames: Array.from(foldedToolNamesSet),
	};
}

/**
 * Ensures every `assistant` message containing `tool_calls` is immediately followed
 * by exactly one `role: "tool"` message per call ID, strictly in the original order.
 * Orphaned or duplicate `role: "tool"` messages are dropped; missing ones receive
 * a synthetic `ABORTED` payload so providers never reject with HTTP 400.
 */
export function ensureToolCallPairing(
	messages: readonly AgentRouterChatMessage[],
): { readonly messages: AgentRouterChatMessage[]; readonly stats: ToolCallPairingStats } {
	const out: AgentRouterChatMessage[] = [];
	let synthesizedMissing = 0;
	let droppedOrphans = 0;
	let droppedDuplicates = 0;
	let reordered = 0;

	let i = 0;
	while (i < messages.length) {
		const msg = messages[i];
		if (!msg) {
			i++;
			continue;
		}

		if (msg.role === "tool") {
			droppedOrphans++;
			i++;
			continue;
		}

		if (msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
			const expectedIds: string[] = [];
			for (const tc of msg.tool_calls) {
				if (tc && typeof tc.id === "string" && tc.id.length > 0) {
					expectedIds.push(tc.id);
				}
			}

			out.push(msg);
			i++;

			const expectedSet = new Set(expectedIds);
			const matchedById = new Map<string, AgentRouterChatMessage>();
			const observedOrder: string[] = [];

			// Collect contiguous tool responses immediately following the assistant message
			while (i < messages.length) {
				const next = messages[i];
				if (!next || next.role !== "tool") break;

				const id = next.tool_call_id;
				if (!id || !expectedSet.has(id)) {
					droppedOrphans++;
				} else if (matchedById.has(id)) {
					droppedDuplicates++;
				} else {
					matchedById.set(id, next);
					observedOrder.push(id);
				}
				i++;
			}

			// Detect reordering relative to the assistant's tool_calls order
			let lastExpectedIdx = -1;
			let wasOutOfOrder = false;
			for (const observedId of observedOrder) {
				const idx = expectedIds.indexOf(observedId);
				if (idx < lastExpectedIdx) {
					wasOutOfOrder = true;
					break;
				}
				lastExpectedIdx = idx;
			}
			if (wasOutOfOrder) {
				reordered += observedOrder.length;
			}

			for (const id of expectedIds) {
				const existing = matchedById.get(id);
				if (existing) {
					out.push(existing);
				} else {
					out.push(buildAbortedSyntheticToolMessage(id));
					synthesizedMissing++;
				}
			}
			continue;
		}

		out.push(msg);
		i++;
	}

	return {
		messages: out,
		stats: {
			synthesizedMissing,
			droppedOrphans,
			droppedDuplicates,
			reordered,
		},
	};
}

/**
 * Sanitizes conversation history for provider-specific reasoning and tool-call invariants.
 * - Retains `reasoning_content` inside the current user turn (filling `""` if missing for DeepSeek).
 * - Strips stale `reasoning_content` from previous completed user turns to save 30–60% tokens.
 * - Repairs tool_call_id pairing and order.
 */
export function sanitizeMessagesForProvider(
	messages: readonly AgentRouterChatMessage[],
	capabilities?: ProviderMessageCapabilities,
): SanitizedMessagesResult {
	const folded = foldIncompatibleHistoryToolCalls(messages, capabilities?.allowedToolNames);
	const workingMessages = folded.messages;
	const requiresRoundTrip = inferRequiresReasoningRoundTrip(capabilities, workingMessages);
	const stripPrior = capabilities?.stripPriorTurnReasoning ?? true;
	const fillEmpty = capabilities?.fillEmptyReasoningIfMissing ?? requiresRoundTrip;
	const enforcePairing = capabilities?.ensurePairedToolCalls ?? true;

	// Last user message marks the boundary of the active turn
	let lastUserIdx = -1;
	for (let i = workingMessages.length - 1; i >= 0; i--) {
		if (workingMessages[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}

	let reasoningStrippedCount = 0;
	let reasoningFilledCount = 0;

	const transformed: AgentRouterChatMessage[] = workingMessages.map((msg, idx) => {
		if (msg.role !== "assistant") {
			return { ...msg };
		}

		const isPriorTurn = lastUserIdx !== -1 && idx < lastUserIdx;
		const hasReasoningField = "reasoning_content" in msg && msg.reasoning_content !== undefined;
		const hasToolCalls = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;

		if (isPriorTurn && stripPrior) {
			if (hasReasoningField) {
				reasoningStrippedCount++;
			}
			return cloneMessageWithoutReasoning(msg);
		}

		// Inside current user turn (or no user message yet)
		if (requiresRoundTrip) {
			if (fillEmpty && (msg.reasoning_content === undefined || msg.reasoning_content === null)) {
				if (hasToolCalls || hasReasoningField) {
					reasoningFilledCount++;
					return { ...msg, reasoning_content: "" };
				}
			}
			return { ...msg };
		}

		// Providers without reasoning round-trip: drop reasoning_content to save tokens
		if (hasReasoningField) {
			reasoningStrippedCount++;
		}
		return cloneMessageWithoutReasoning(msg);
	});

	if (!enforcePairing) {
		return {
			messages: transformed,
			reasoningStrippedCount,
			reasoningFilledCount,
			pairingStats: {
				synthesizedMissing: 0,
				droppedOrphans: 0,
				droppedDuplicates: 0,
				reordered: 0,
			},
			foldedIncompatibleToolCallsCount: folded.foldedCount,
			foldedTaintedToolCallsCount: folded.foldedTaintedCount,
			foldedToolNames: folded.foldedToolNames,
		};
	}

	const paired = ensureToolCallPairing(transformed);
	return {
		messages: paired.messages,
		reasoningStrippedCount,
		reasoningFilledCount,
		pairingStats: paired.stats,
		foldedIncompatibleToolCallsCount: folded.foldedCount,
		foldedTaintedToolCallsCount: folded.foldedTaintedCount,
		foldedToolNames: folded.foldedToolNames,
	};
}

function findInvokeTagIndex(lowerContent: string): number {
	let searchFrom = 0;
	while (searchFrom < lowerContent.length) {
		const idx = lowerContent.indexOf(INVOKE_OPEN_PREFIX, searchFrom);
		if (idx === -1) return -1;
		const nextChar = lowerContent[idx + INVOKE_OPEN_PREFIX.length] ?? "";
		if (nextChar === ">" || nextChar === " " || nextChar === "\t" || nextChar === "\n") {
			return idx;
		}
		searchFrom = idx + INVOKE_OPEN_PREFIX.length;
	}
	return -1;
}

/**
 * Detects leaked internal tool-call markup (`<｜DSML｜`, `<function_calls>`, `<tool_call>`,
 * `<invoke ...>`, `</invoke>`) inside assistant message content without false positives
 * on clinical comparisons (`2 < 3`, `pH < 7.4`) or basic HTML tags (`<b>`, `<br>`).
 */
export function detectDsmlOrMarkupToolLeak(content: string): DsmlLeakDetectionResult {
	if (!content) {
		return { leaked: false, cleanPrefix: "" };
	}

	const lower = content.toLowerCase();
	let earliestIdx = -1;
	let earliestMarker = "";

	for (const marker of LEAK_MARKERS_LOWER) {
		const idx = lower.indexOf(marker);
		if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
			earliestIdx = idx;
			earliestMarker = marker;
		}
	}

	const invokeIdx = findInvokeTagIndex(lower);
	if (invokeIdx !== -1 && (earliestIdx === -1 || invokeIdx < earliestIdx)) {
		earliestIdx = invokeIdx;
		earliestMarker = "<invoke>";
	}

	if (earliestIdx === -1) {
		return { leaked: false, cleanPrefix: content };
	}

	return {
		leaked: true,
		marker: earliestMarker,
		index: earliestIdx,
		cleanPrefix: content.slice(0, earliestIdx),
		matchedText: content.slice(earliestIdx),
	};
}

function isPotentialLeakPrefix(candidate: string): boolean {
	const lower = candidate.toLowerCase();
	if (LEAK_MARKERS_LOWER.some((marker) => marker.startsWith(lower))) {
		return true;
	}
	if (INVOKE_OPEN_PREFIX.startsWith(lower)) {
		return true;
	}
	if (lower.startsWith(INVOKE_OPEN_PREFIX)) {
		const nextChar = lower[INVOKE_OPEN_PREFIX.length];
		return nextChar === undefined || nextChar === " " || nextChar === "\t" || nextChar === "\n" || nextChar === ">";
	}
	return false;
}

function isCompleteInvokeOpening(candidate: string): boolean {
	const lower = candidate.toLowerCase();
	if (!lower.startsWith(INVOKE_OPEN_PREFIX)) return false;
	const nextChar = lower[INVOKE_OPEN_PREFIX.length];
	return nextChar === " " || nextChar === "\t" || nextChar === "\n" || nextChar === ">";
}

/**
 * Streaming SSE guard that holds only minimal tag prefixes starting with `<`.
 * Normal text and benign `<` comparisons (`2 < 3`, `<b>`) flush immediately.
 * Once a tool-markup leak is confirmed across chunk boundaries, all subsequent text
 * in the current stream is suppressed so doctors never see raw DSML garbage.
 */
export class StreamingDsmlLeakGuard {
	private pending = "";
	private leaked = false;
	private detection: DsmlLeakDetectionResult | null = null;
	private readonly callbacks: StreamingDsmlGuardCallbacks;

	constructor(callbacks: StreamingDsmlGuardCallbacks = {}) {
		this.callbacks = callbacks;
	}

	public hasLeaked(): boolean {
		return this.leaked;
	}

	public getDetection(): DsmlLeakDetectionResult | null {
		return this.detection;
	}

	public feed(chunk: string): void {
		if (!chunk || this.leaked) return;

		let i = 0;
		while (i < chunk.length && !this.leaked) {
			if (this.pending.length === 0 && chunk[i] !== "<") {
				const nextLt = chunk.indexOf("<", i);
				if (nextLt === -1) {
					this.callbacks.onCleanDelta?.(chunk.slice(i));
					break;
				}
				if (nextLt > i) {
					this.callbacks.onCleanDelta?.(chunk.slice(i, nextLt));
				}
				i = nextLt;
			}

			this.pending += chunk[i] ?? "";
			i++;

			const lower = this.pending.toLowerCase();
			const matchedMarker = LEAK_MARKERS_LOWER.find((marker) => marker === lower);
			if (matchedMarker || isCompleteInvokeOpening(lower)) {
				this.leaked = true;
				this.detection = {
					leaked: true,
					marker: matchedMarker ?? "<invoke>",
					index: 0,
					cleanPrefix: "",
					matchedText: this.pending + chunk.slice(i),
				};
				this.pending = "";
				this.callbacks.onLeakDetected?.(this.detection);
				return;
			}

			if (!isPotentialLeakPrefix(this.pending)) {
				// Not a leak prefix: flush everything before any later `<` inside pending
				const firstChar = this.pending[0] ?? "";
				const rest = this.pending.slice(1);
				this.callbacks.onCleanDelta?.(firstChar);
				this.pending = "";
				if (rest.length > 0) {
					this.feed(rest);
				}
			}
		}
	}

	public flush(): void {
		if (this.leaked || this.pending.length === 0) {
			this.pending = "";
			return;
		}
		this.callbacks.onCleanDelta?.(this.pending);
		this.pending = "";
	}

	public reset(): void {
		this.pending = "";
		this.leaked = false;
		this.detection = null;
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatConstraintHint(key: string, value: unknown): string | null {
	switch (key) {
		case "minLength":
			return `minLen=${String(value)}`;
		case "maxLength":
			return `maxLen=${String(value)}`;
		case "pattern":
			return `pattern=${String(value)}`;
		case "format":
			return `format=${String(value)}`;
		case "minimum":
			return `min=${String(value)}`;
		case "maximum":
			return `max=${String(value)}`;
		case "exclusiveMinimum":
			return `>${String(value)}`;
		case "exclusiveMaximum":
			return `<${String(value)}`;
		case "minItems":
			return `minItems=${String(value)}`;
		case "maxItems":
			return `maxItems=${String(value)}`;
		case "patternProperties":
			return "dynamic keys restricted";
		default:
			return null;
	}
}

function makeSchemaNullable(schema: Record<string, unknown>): Record<string, unknown> {
	const rawType = schema.type;
	if (rawType === "null") {
		return schema;
	}
	if (typeof rawType === "string") {
		return { ...schema, type: [rawType, "null"] };
	}
	if (Array.isArray(rawType)) {
		if (rawType.includes("null")) return schema;
		return { ...schema, type: [...rawType, "null"] };
	}
	if (Array.isArray(schema.anyOf)) {
		const alreadyNullable = schema.anyOf.some(
			(branch) => isPlainObject(branch) && branch.type === "null",
		);
		if (alreadyNullable) return schema;
		return { ...schema, anyOf: [...schema.anyOf, { type: "null" }] };
	}
	return { anyOf: [schema, { type: "null" }] };
}

function normalizeSchemaNode(
	node: unknown,
	options: NormalizeStrictSchemaOptions,
): unknown {
	if (Array.isArray(node)) {
		return node.map((item) => normalizeSchemaNode(item, options));
	}
	if (!isPlainObject(node)) {
		return node;
	}

	const hints: string[] = [];
	const out: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(node)) {
		if (STRICT_FORBIDDEN_KEYWORDS.includes(key)) {
			const hint = formatConstraintHint(key, value);
			if (hint) hints.push(hint);
			continue;
		}

		if (key === "properties" && isPlainObject(value)) {
			const normalizedProps: Record<string, unknown> = {};
			for (const [propKey, propSchema] of Object.entries(value)) {
				normalizedProps[propKey] = normalizeSchemaNode(propSchema, options);
			}
			out.properties = normalizedProps;
			continue;
		}

		if ((key === "$defs" || key === "definitions") && isPlainObject(value)) {
			const normalizedDefs: Record<string, unknown> = {};
			for (const [defKey, defSchema] of Object.entries(value)) {
				normalizedDefs[defKey] = normalizeSchemaNode(defSchema, options);
			}
			out[key] = normalizedDefs;
			continue;
		}

		if (key === "items" || key === "additionalProperties") {
			out[key] = isPlainObject(value) ? normalizeSchemaNode(value, options) : value;
			continue;
		}

		if (key === "anyOf" || key === "oneOf" || key === "allOf" || key === "prefixItems") {
			out[key] = Array.isArray(value)
				? value.map((branch) => normalizeSchemaNode(branch, options))
				: value;
			continue;
		}

		out[key] = value;
	}

	const rawType = out.type;
	const isObjectSchema =
		rawType === "object" ||
		(Array.isArray(rawType) && rawType.includes("object")) ||
		isPlainObject(out.properties);

	if (isObjectSchema) {
		out.additionalProperties = false;
		if (options.forceAllRequired && isPlainObject(out.properties)) {
			const propKeys = Object.keys(out.properties);
			const existingRequired = Array.isArray(out.required)
				? new Set(out.required.filter((entry): entry is string => typeof entry === "string"))
				: new Set<string>();

			const updatedProps: Record<string, unknown> = {};
			for (const [propKey, propVal] of Object.entries(out.properties)) {
				if (!existingRequired.has(propKey) && isPlainObject(propVal)) {
					updatedProps[propKey] = makeSchemaNullable(propVal);
				} else {
					updatedProps[propKey] = propVal;
				}
			}
			out.properties = updatedProps;
			out.required = propKeys;
		}
	}

	if (hints.length > 0) {
		const existingDesc = typeof out.description === "string" ? out.description.trim() : "";
		const suffix = `[constraints: ${hints.join(", ")}]`;
		out.description = existingDesc.length > 0 ? `${existingDesc} ${suffix}` : suffix;
	}

	return out;
}

/**
 * Recursively normalizes a JSON Schema for strict tool-calling modes (e.g. DeepSeek `strict: true`):
 * - Removes unsupported constraint keywords (`minLength`, `maxLength`, `pattern`, `format`,
 *   `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minItems`, `maxItems`,
 *   `patternProperties`) and preserves them as concise hints in `description`.
 * - Sets `additionalProperties: false` on every object schema.
 * - Walks `properties`, `items`, `prefixItems`, `anyOf`, `oneOf`, `allOf`, `$defs`, `definitions`.
 * - Preserves `nullable` unions cleanly.
 */
export function normalizeSchemaForStrictToolMode(
	jsonSchema: Record<string, unknown>,
	options: NormalizeStrictSchemaOptions = {},
): Record<string, unknown> {
	const normalized = normalizeSchemaNode(jsonSchema, options);
	return isPlainObject(normalized) ? normalized : { type: "object", additionalProperties: false };
}
