/**
 * streamParser.ts — Server-Sent Events (SSE) Stream Reader & Tool-Call Accumulator
 */

import {
	StreamingReasoningFilter,
	stripReasoning,
} from "@dental/shared/ai";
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

	// Tool calls accumulator indexed by tool call index
	const toolCallsMap = new Map<
		number,
		{
			id: string;
			name: string;
			arguments: string;
		}
	>();

	const reasoningFilter = new StreamingReasoningFilter({
		onTextDelta: (text) => {
			fullContent += text;
			callbacks.onChunk?.(text);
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

				if (choice.finish_reason) {
					finishReason = choice.finish_reason;
				}

				const delta = choice.delta;
				if (!delta) continue;

				// 1. Text content delta routed through real-time Reasoning/CoT filter
				if (delta.content) {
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
						const idx = tcDelta.index ?? 0;
						let current = toolCallsMap.get(idx);
						if (!current) {
							current = {
								id: tcDelta.id || `call_${idx}_${Date.now()}`,
								name: "",
								arguments: "",
							};
							toolCallsMap.set(idx, current);
						}

						if (tcDelta.id) {
							current.id = tcDelta.id;
						}
						if (tcDelta.function?.name) {
							current.name += tcDelta.function.name;
						}
						if (tcDelta.function?.arguments) {
							current.arguments += tcDelta.function.arguments;
						}

						callbacks.onToolCallDelta?.({
							index: idx,
							...(tcDelta.id ? { id: tcDelta.id } : {}),
							type: "function",
							...(tcDelta.function ? { function: tcDelta.function } : {}),
						});
					}
				}
			}
		}
	} finally {
		reader.releaseLock();
	}

	reasoningFilter.flush();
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
