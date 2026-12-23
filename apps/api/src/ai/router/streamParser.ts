/**
 * streamParser.ts — Server-Sent Events (SSE) Stream Reader & Tool-Call Accumulator
 */

import {
	StreamingReasoningFilter,
	stripReasoning,
} from "@dental/shared/ai";
import { StreamingDsmlLeakGuard } from "../harness/resilience/deepSeekMessageSanitizer.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type {
	AgentRouterChatResponse,
	AgentRouterStreamCallbacks,
	AgentRouterToolCall,
	AgentRouterToolCallDelta,
	AgentRouterUsage,
} from "./routerTypes.js";

const logger = createApiLogger("aiStreamParser");

interface SseChatChunk {
	id?: string;
	created?: number;
	model?: string;
	usage?: AgentRouterUsage;
	choices?: Array<{
		index?: number;
		finish_reason?: string | null;
		delta?: {
			content?: string | null;
			reasoning_content?: string | null;
			reasoning?: string | null;
			thinking?: string | null;
			function_call?: {
				name?: string;
				arguments?: string | Record<string, unknown>;
			};
			tool_calls?: Array<{
				index?: number;
				id?: string;
				type?: "function";
				function?: {
					name?: string;
					arguments?: string;
				};
			}>;
		};
	}>;
}

/**
 * Reads and accumulates Server-Sent Events (SSE) stream from response body.
 */
export async function readSseStream(
	body: ReadableStream<Uint8Array>,
	targetModel: string,
	callbacks: AgentRouterStreamCallbacks,
): Promise<AgentRouterChatResponse> {
	const reader = body.getReader();
	const decoder = new TextDecoder("utf-8");

	let buffer = "";
	let responseId = `agentrouter-${Date.now()}`;
	let createdTime = Math.floor(Date.now() / 1000);
	let responseModel = targetModel;
	let finishReason: string | null = null;
	let fullContent = "";
	let fullReasoning = "";
	let capturedUsage: AgentRouterUsage | undefined = undefined;

	// Tool calls accumulator keyed by canonical slot index (prevents corruption when proxies duplicate index:0 or omit index)
	const toolCallsMap = new Map<
		number,
		{
			id: string;
			hasExplicitId: boolean;
			name: string;
			arguments: string;
		}
	>();
	const providerIdxToSlot = new Map<number, number>();
	const toolIdToSlot = new Map<string, number>();
	let nextToolSlot = 0;

	const resolveToolCallSlot = (tcDelta: {
		index?: number;
		id?: string;
	}): number => {
		const explicitId =
			typeof tcDelta.id === "string" && tcDelta.id.trim().length > 0
				? tcDelta.id.trim()
				: undefined;
		if (explicitId) {
			const existingById = toolIdToSlot.get(explicitId);
			if (existingById !== undefined) {
				if (typeof tcDelta.index === "number" && Number.isInteger(tcDelta.index) && tcDelta.index >= 0) {
					providerIdxToSlot.set(tcDelta.index, existingById);
				}
				return existingById;
			}
		}

		const hasProviderIdx =
			typeof tcDelta.index === "number" && Number.isInteger(tcDelta.index) && tcDelta.index >= 0;
		if (hasProviderIdx && tcDelta.index !== undefined) {
			const mappedSlot = providerIdxToSlot.get(tcDelta.index);
			if (mappedSlot !== undefined) {
				const mappedEntry = toolCallsMap.get(mappedSlot);
				if (!explicitId || !mappedEntry?.hasExplicitId || mappedEntry.id === explicitId) {
					if (explicitId && mappedEntry && !mappedEntry.hasExplicitId) {
						mappedEntry.id = explicitId;
						mappedEntry.hasExplicitId = true;
						toolIdToSlot.set(explicitId, mappedSlot);
					}
					return mappedSlot;
				}
			}
		}

		if (hasProviderIdx && !explicitId && nextToolSlot === 0 && tcDelta.index !== undefined) {
			const slot = tcDelta.index;
			nextToolSlot = Math.max(nextToolSlot, slot + 1);
			providerIdxToSlot.set(tcDelta.index, slot);
			return slot;
		}

		let slot = nextToolSlot++;
		while (toolCallsMap.has(slot)) {
			slot = nextToolSlot++;
		}
		if (hasProviderIdx && tcDelta.index !== undefined) {
			providerIdxToSlot.set(tcDelta.index, slot);
		}
		if (explicitId) {
			toolIdToSlot.set(explicitId, slot);
		}
		return slot;
	};

	const dsmlGuard = new StreamingDsmlLeakGuard({
		onCleanDelta: (text) => {
			fullContent += text;
			callbacks.onChunk?.(text);
		},
		onLeakDetected: (detection) => {
			logger.warn(
				{ targetModel, marker: detection.marker },
				"[aiStreamParser] Suppressed leaked DSML/tool markup in SSE content stream",
			);
			if (!finishReason || finishReason === "stop") {
				finishReason = "MALFORMED_NATIVE_TOOL_CALL";
			}
		},
	});

	const reasoningFilter = new StreamingReasoningFilter({
		onTextDelta: (text) => {
			dsmlGuard.feed(text);
		},
		onThinkingDelta: (text) => {
			fullReasoning += text;
			callbacks.onReasoningChunk?.(text);
		},
	});

	try {
		outerLoop: while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;

			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";

			for (const rawLine of lines) {
				const line = rawLine.trim();
				if (!line || line.startsWith(":")) continue; // comment or empty
				if (!line.startsWith("data:")) continue;

				const dataStr = line.slice(5).trim();
				if (dataStr === "[DONE]") {
					try {
						await reader.cancel();
					} catch (cancelErr: unknown) {
						logger.debug(
							{ err: safeLogError(cancelErr), targetModel },
							"SSE reader cancel failed after [DONE]",
						);
					}
					break outerLoop;
				}

				let parsedChunk: SseChatChunk | null = null;
				try {
					parsedChunk = JSON.parse(dataStr);
				} catch (err: unknown) {
					// Incomplete or malformed JSON in SSE chunk, ignore
					logger.debug({ err: safeLogError(err), targetModel }, "[aiStreamParser] Ignored malformed SSE JSON chunk");
					continue;
				}

				if (!parsedChunk || typeof parsedChunk !== "object") {
					continue;
				}

				if (parsedChunk.id) responseId = parsedChunk.id;
				if (parsedChunk.created) createdTime = parsedChunk.created;
				if (parsedChunk.model) responseModel = parsedChunk.model;
				if (parsedChunk.usage) capturedUsage = parsedChunk.usage;

				const choice = parsedChunk.choices?.[0];
				if (!choice) continue;

				if (choice.finish_reason && !dsmlGuard.hasLeaked()) {
					finishReason = choice.finish_reason;
				}

				const delta = choice.delta;
				if (!delta) continue;

				// 1. Text content delta routed through Reasoning/CoT filter and DSML leak guard
				if (delta.content && !dsmlGuard.hasLeaked()) {
					reasoningFilter.feed(delta.content);
				}

				// 2. Explicit Reasoning / Thinking delta (DeepSeek & Google Gemini 2.5 thinking)
				const reasoningDelta =
					delta.reasoning_content || delta.reasoning || delta.thinking;
				if (reasoningDelta) {
					fullReasoning += reasoningDelta;
					callbacks.onReasoningChunk?.(reasoningDelta);
				}

				// 3. Tool call deltas
				if (Array.isArray(delta.tool_calls)) {
					for (const tcDelta of delta.tool_calls) {
						if (!tcDelta) continue;
						const slot = resolveToolCallSlot(tcDelta);
						const explicitId =
							typeof tcDelta.id === "string" && tcDelta.id.trim().length > 0
								? tcDelta.id.trim()
								: undefined;
						let current = toolCallsMap.get(slot);
						if (!current) {
							current = {
								id: explicitId ?? `call_${slot}_${Date.now()}`,
								hasExplicitId: Boolean(explicitId),
								name: "",
								arguments: "",
							};
							toolCallsMap.set(slot, current);
							if (explicitId) {
								toolIdToSlot.set(explicitId, slot);
							}
						} else if (explicitId && !current.hasExplicitId) {
							current.id = explicitId;
							current.hasExplicitId = true;
							toolIdToSlot.set(explicitId, slot);
						}

						if (tcDelta.function?.name) {
							current.name += tcDelta.function.name;
						}
						if (tcDelta.function?.arguments) {
							current.arguments += tcDelta.function.arguments;
						}

						callbacks.onToolCallDelta?.({
							index: slot,
							id: current.id,
							type: "function",
							...(tcDelta.function ? { function: tcDelta.function } : {}),
						});
					}
				} else if (delta.function_call && typeof delta.function_call === "object") {
					// GigaChat / legacy OpenAI streaming function_call delta
					const fc = delta.function_call;
					const slot = 0;
					let current = toolCallsMap.get(slot);
					if (!current) {
						current = {
							id: `call_fc_${Date.now()}`,
							hasExplicitId: false,
							name: "",
							arguments: "",
						};
						toolCallsMap.set(slot, current);
					}
					if (typeof fc.name === "string" && fc.name.length > 0) {
						current.name = current.name ? `${current.name}${fc.name}` : fc.name;
					}
					const argChunk =
						typeof fc.arguments === "string"
							? fc.arguments
							: fc.arguments && typeof fc.arguments === "object"
								? JSON.stringify(fc.arguments)
								: "";
					if (argChunk) {
						current.arguments += argChunk;
					}
					callbacks.onToolCallDelta?.({
						index: slot,
						id: current.id,
						type: "function",
						function: {
							...(typeof fc.name === "string" ? { name: fc.name } : {}),
							...(argChunk ? { arguments: argChunk } : {}),
						},
					});
				}
			}
		}
	} finally {
		reader.releaseLock();
	}

	if (!dsmlGuard.hasLeaked()) {
		reasoningFilter.flush();
	}
	dsmlGuard.flush();
	const cleanContent = stripReasoning(fullContent);

	const aggregatedToolCalls: AgentRouterToolCall[] = Array.from(
		toolCallsMap.entries(),
	)
		.sort(([a], [b]) => a - b)
		.map(([, tc]) => ({
			id: tc.id,
			type: "function" as const,
			function: {
				name: tc.name,
				arguments: tc.arguments,
			},
		}));

	if (dsmlGuard.hasLeaked() && aggregatedToolCalls.length === 0) {
		finishReason = "MALFORMED_NATIVE_TOOL_CALL";
	} else if (
		aggregatedToolCalls.length > 0 &&
		!dsmlGuard.hasLeaked() &&
		(!finishReason || finishReason === "stop" || finishReason === "function_call")
	) {
		finishReason = "tool_calls";
	}

	return {
		id: responseId,
		object: "chat.completion",
		created: createdTime,
		model: responseModel,
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content: cleanContent.length > 0 ? cleanContent : null,
					tool_calls:
						aggregatedToolCalls.length > 0 ? aggregatedToolCalls : undefined,
					reasoning_content:
						fullReasoning.length > 0 ? fullReasoning : undefined,
				},
				finish_reason: finishReason || "stop",
			},
		],
		...(capturedUsage ? { usage: capturedUsage } : {}),
	};
}
