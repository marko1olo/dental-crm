/**
 * rfProviderAdapters.ts — Нативные протокольные адаптеры РФ и локальных LLM:
 * YandexGPT Foundation Models API, Sber GigaChat (OAuth 2.0 + Chat) и Ollama / local_vllm.
 */

import crypto from "node:crypto";
import { parseStrictInteger } from "@dental/shared";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseJsonStringSafe,
	parseResponseJsonSafe,
	readResponseTextSafe,
} from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type {
	AgentRouterChatMessage,
	AgentRouterChatParams,
	AgentRouterChatResponse,
	AgentRouterStreamCallbacks,
	AgentRouterToolCall,
	AgentRouterToolDefinition,
} from "./routerTypes.js";
import { readSseStream } from "./streamParser.js";

const logger = createApiLogger("rfProviderAdapters");

export type RfOrLocalChatProviderKind = "yandexgpt" | "gigachat" | "ollama";

const LOCAL_OLLAMA_PROVIDERS = new Set([
	"ollama",
	"local_ollama",
	"local_vllm",
	"vllm",
	"sglang",
	"local_sglang",
	"local_self_hosted",
	"lmstudio",
	"llamacpp",
]);

const gigaChatTokenCache = new BoundedTtlMap<
	string,
	{ accessToken: string; expiresAtMs: number }
>({
	maxEntries: 64,
	ttlMs: 28 * 60_000,
});

export function clearGigaChatTokenCache(): void {
	gigaChatTokenCache.clear();
}

export function normalizeRfOrLocalChatProvider(
	provider?: string | null,
	model?: string | null,
	baseUrl?: string | null,
): RfOrLocalChatProviderKind | null {
	const prov = (provider ?? "").trim().toLowerCase();
	if (prov === "yandex" || prov === "yandexgpt") return "yandexgpt";
	if (prov === "gigachat" || prov === "sber") return "gigachat";
	if (LOCAL_OLLAMA_PROVIDERS.has(prov)) return "ollama";

	const lowerBase = (baseUrl ?? "").trim().toLowerCase();
	if (lowerBase.includes("llm.api.cloud.yandex.net")) return "yandexgpt";
	if (lowerBase.includes("gigachat.devices.sberbank.ru")) return "gigachat";
	if (
		lowerBase.includes(":11434") ||
		lowerBase.includes("/api/chat") ||
		prov === "local"
	) {
		return "ollama";
	}

	const lowerModel = (model ?? "").trim().toLowerCase();
	if (lowerModel.startsWith("gpt://") || lowerModel.includes("yandexgpt")) {
		return "yandexgpt";
	}
	if (lowerModel.includes("gigachat")) return "gigachat";
	if (lowerModel.includes("ollama") || lowerModel.startsWith("local/")) {
		return "ollama";
	}

	return null;
}

export function isLocalAuthOptionalProvider(
	provider?: string | null,
	model?: string | null,
	baseUrl?: string | null,
): boolean {
	return normalizeRfOrLocalChatProvider(provider, model, baseUrl) === "ollama";
}

function hashSecretKey(secret: string): string {
	return crypto.createHash("sha256").update(secret).digest("hex");
}

function extractYandexFolderId(
	model?: string | null,
): string | null {
	if (model && model.startsWith("gpt://")) {
		const rest = model.slice("gpt://".length);
		const slashIdx = rest.indexOf("/");
		if (slashIdx > 0) return rest.slice(0, slashIdx);
	}
	const envFolder = process.env.YANDEX_FOLDER_ID?.trim();
	return envFolder || null;
}

export function resolveYandexGptEndpoint(customBaseUrl?: string | null): string {
	const raw =
		customBaseUrl?.trim() ||
		process.env.YANDEX_GPT_BASE_URL?.trim() ||
		"https://llm.api.cloud.yandex.net/foundationModels/v1/completion";
	const clean = raw.replace(/\/+$/, "");
	if (clean.endsWith("/completion") || clean.endsWith("/chat/completions")) {
		return clean;
	}
	if (clean.endsWith("/foundationModels/v1")) {
		return `${clean}/completion`;
	}
	if (clean.endsWith("/v1")) {
		return `${clean}/chat/completions`;
	}
	return `${clean}/completion`;
}

export function resolveYandexModelUri(
	model?: string | null,
	folderId?: string | null,
): string {
	const trimmedModel = (model ?? "").trim() || "yandexgpt/latest";
	if (trimmedModel.startsWith("gpt://") || trimmedModel.startsWith("ds://")) {
		return trimmedModel;
	}
	if (folderId) {
		return `gpt://${folderId}/${trimmedModel}`;
	}
	return trimmedModel;
}

function buildYandexHeaders(
	apiKey: string,
	folderId: string | null,
): Record<string, string> {
	const trimmed = apiKey.trim();
	const isBearer = trimmed.startsWith("t1.") || trimmed.startsWith("y0_");
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Authorization: isBearer ? `Bearer ${trimmed}` : `Api-Key ${trimmed}`,
	};
	if (folderId) {
		headers["x-folder-id"] = folderId;
	}
	return headers;
}

function toYandexMessages(
	messages: readonly AgentRouterChatMessage[],
): Array<Record<string, unknown>> {
	const out: Array<Record<string, unknown>> = [];
	const systemParts: string[] = [];

	for (const msg of messages) {
		if (msg.role === "system") {
			if (typeof msg.content === "string" && msg.content.trim()) {
				systemParts.push(msg.content.trim());
			}
			continue;
		}
		if (msg.role === "tool") {
			out.push({
				role: "user",
				text: `[Результат инструмента ${msg.tool_call_id ?? ""}]: ${msg.content ?? ""}`,
			});
			continue;
		}
		if (msg.role === "assistant" && msg.tool_calls && msg.tool_calls.length > 0) {
			out.push({
				role: "assistant",
				toolCallList: {
					toolCalls: msg.tool_calls.map((tc) => {
						const parsedArgs = parseJsonStringSafe(tc.function.arguments, {
							logger,
							provider: "yandexgpt",
							operation: "serializeToolArgs",
						});
						return {
							functionCall: {
								name: tc.function.name,
								arguments:
									parsedArgs.ok && isPlainRecord(parsedArgs.data)
										? parsedArgs.data
										: {},
							},
						};
					}),
				},
			});
			continue;
		}
		out.push({
			role: msg.role === "assistant" ? "assistant" : "user",
			text: typeof msg.content === "string" ? msg.content : "",
		});
	}

	if (systemParts.length > 0) {
		out.unshift({
			role: "system",
			text: systemParts.join("\n\n"),
		});
	}
	return out;
}

function toYandexTools(
	tools: readonly AgentRouterToolDefinition[] | undefined,
): Array<Record<string, unknown>> | undefined {
	if (!tools || tools.length === 0) return undefined;
	return tools.map((tool) => ({
		function: {
			name: tool.function.name,
			description: tool.function.description ?? "",
			parameters: tool.function.parameters ?? { type: "object", properties: {} },
		},
	}));
}

function parseYandexResponse(
	payload: unknown,
	fallbackModel: string,
): AgentRouterChatResponse {
	if (!isPlainRecord(payload) || !isPlainRecord(payload.result)) {
		throw new Error("YandexGPT вернул некорректный формат ответа.");
	}
	const result = payload.result;
	const alternatives = Array.isArray(result.alternatives)
		? result.alternatives
		: [];
	const firstAlt = isPlainRecord(alternatives[0]) ? alternatives[0] : null;
	const message =
		firstAlt && isPlainRecord(firstAlt.message) ? firstAlt.message : null;
	const textContent =
		message && typeof message.text === "string" ? message.text : null;

	let parsedToolCalls: AgentRouterToolCall[] | undefined;
	const rawToolCallList =
		message && isPlainRecord(message.toolCallList)
			? message.toolCallList
			: null;
	if (rawToolCallList && Array.isArray(rawToolCallList.toolCalls)) {
		const mapped: AgentRouterToolCall[] = [];
		for (let idx = 0; idx < rawToolCallList.toolCalls.length; idx += 1) {
			const tc = rawToolCallList.toolCalls[idx];
			if (!isPlainRecord(tc) || !isPlainRecord(tc.functionCall)) continue;
			const fnName =
				typeof tc.functionCall.name === "string" ? tc.functionCall.name : "";
			if (!fnName) continue;
			const argsObj = isPlainRecord(tc.functionCall.arguments)
				? tc.functionCall.arguments
				: {};
			mapped.push({
				id: `yandex_call_${idx}_${Date.now()}`,
				type: "function",
				function: {
					name: fnName,
					arguments: JSON.stringify(argsObj),
				},
			});
		}
		if (mapped.length > 0) {
			parsedToolCalls = mapped;
		}
	}

	const parseUsageTokens = (val: unknown): number | null => {
		const parsed = parseStrictInteger(val, 10);
		return parsed !== null && parsed >= 0 ? parsed : null;
	};
	const usageRec = isPlainRecord(result.usage) ? result.usage : null;
	const inputTokens = usageRec ? (parseUsageTokens(usageRec.inputTextTokens) ?? 0) : 0;
	const completionTokens = usageRec ? (parseUsageTokens(usageRec.completionTokens) ?? 0) : 0;
	const totalTokens = usageRec
		? (parseUsageTokens(usageRec.totalTokens) ?? inputTokens + completionTokens)
		: inputTokens + completionTokens;

	return {
		id: `yandexgpt-${Date.now()}`,
		object: "chat.completion",
		created: Math.floor(Date.now() / 1000),
		model:
			typeof result.modelVersion === "string" && result.modelVersion
				? `${fallbackModel}@${result.modelVersion}`
				: fallbackModel,
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content: textContent,
					...(parsedToolCalls ? { tool_calls: parsedToolCalls } : {}),
				},
				finish_reason: parsedToolCalls ? "tool_calls" : "stop",
			},
		],
		usage: {
			prompt_tokens: inputTokens,
			completion_tokens: completionTokens,
			total_tokens: totalTokens,
		},
	};
}

function buildErrorWithStatus(
	providerLabel: string,
	status: number,
	bodyText: string,
): Error & { status?: number; statusCode?: number } {
	const err: Error & { status?: number; statusCode?: number } = new Error(
		`${providerLabel} HTTP ${status}: ${bodyText.slice(0, 300)}`,
	);
	err.status = status;
	err.statusCode = status;
	return err;
}

export async function resolveGigaChatAccessToken(
	apiKeyOrToken: string,
	fetchFn: typeof fetch = globalThis.fetch,
	signal?: AbortSignal,
): Promise<string> {
	const trimmed = apiKeyOrToken.trim();
	const envAccessToken = process.env.GIGACHAT_ACCESS_TOKEN?.trim();
	if (envAccessToken && !trimmed) return envAccessToken;

	// Если передан уже готовый JWT или явный Bearer access token с точками
	if (trimmed.startsWith("eyJ") && trimmed.split(".").length === 3) {
		return trimmed;
	}

	const cacheKey = hashSecretKey(trimmed);
	const cached = gigaChatTokenCache.get(cacheKey);
	if (cached && cached.expiresAtMs - 60_000 > Date.now()) {
		return cached.accessToken;
	}

	const oauthUrl =
		process.env.GIGACHAT_OAUTH_URL?.trim() ||
		"https://ngw.devices.sberbank.ru:9443/api/v2/oauth";
	const scope = process.env.GIGACHAT_SCOPE?.trim() || "GIGACHAT_API_PERS";

	const response = await fetchFn(oauthUrl, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
			Accept: "application/json",
			RqUID: crypto.randomUUID(),
			Authorization: `Basic ${trimmed}`,
		},
		body: `scope=${encodeURIComponent(scope)}`,
		...(signal ? { signal } : {}),
	});

	if (!response.ok) {
		const errText = await readResponseTextSafe(response, {
			logger,
			provider: "gigachat",
			operation: "oauthToken",
		});
		throw buildErrorWithStatus("GigaChat OAuth", response.status, errText);
	}

	const { data, parseFailed, rawText } = await parseResponseJsonSafe(response, {
		logger,
		provider: "gigachat",
		operation: "oauthToken",
	});
	if (
		parseFailed ||
		!isPlainRecord(data) ||
		typeof data.access_token !== "string" ||
		!data.access_token.trim()
	) {
		throw new Error(
			`GigaChat OAuth вернул некорректный ответ: ${extractResponseErrorMessage(data, rawText)}`,
		);
	}

	const rawExpiresAt =
		typeof data.expires_at === "number" && Number.isFinite(data.expires_at)
			? data.expires_at
			: Date.now() + 25 * 60_000;
	gigaChatTokenCache.set(cacheKey, {
		accessToken: data.access_token,
		expiresAtMs: rawExpiresAt,
	});
	return data.access_token;
}

export function resolveGigaChatEndpoint(customBaseUrl?: string | null): string {
	const raw =
		customBaseUrl?.trim() ||
		process.env.GIGACHAT_BASE_URL?.trim() ||
		"https://gigachat.devices.sberbank.ru/api/v1";
	const clean = raw.replace(/\/+$/, "");
	if (clean.endsWith("/chat/completions")) return clean;
	return `${clean}/chat/completions`;
}

function buildGigaChatMessages(
	messages: readonly AgentRouterChatMessage[],
): Array<Record<string, unknown>> {
	const systemParts: string[] = [];
	const out: Array<Record<string, unknown>> = [];

	for (const msg of messages) {
		if (msg.role === "system") {
			if (typeof msg.content === "string" && msg.content.trim()) {
				systemParts.push(msg.content.trim());
			}
			continue;
		}
		if (msg.role === "tool") {
			out.push({
				role: "function",
				name: msg.name || "tool_result",
				content: typeof msg.content === "string" ? msg.content : "",
			});
			continue;
		}
		out.push({
			role: msg.role,
			content: typeof msg.content === "string" ? msg.content : "",
		});
	}

	if (systemParts.length > 0) {
		out.unshift({ role: "system", content: systemParts.join("\n\n") });
	}
	return out;
}

function normalizeGigaChatResponse(
	payload: unknown,
	fallbackModel: string,
): AgentRouterChatResponse {
	if (!isPlainRecord(payload) || !Array.isArray(payload.choices)) {
		throw new Error("GigaChat вернул некорректный ответ.");
	}
	const rawChoice = payload.choices[0];
	if (!isPlainRecord(rawChoice) || !isPlainRecord(rawChoice.message)) {
		throw new Error("GigaChat вернул пустой список choices.");
	}
	const msg = rawChoice.message;
	let toolCalls: AgentRouterToolCall[] | undefined;

	if (Array.isArray(msg.tool_calls)) {
		const mapped: AgentRouterToolCall[] = [];
		for (const tc of msg.tool_calls) {
			if (!isPlainRecord(tc) || !isPlainRecord(tc.function)) continue;
			const name = typeof tc.function.name === "string" ? tc.function.name : "";
			if (!name) continue;
			const args =
				typeof tc.function.arguments === "string"
					? tc.function.arguments
					: JSON.stringify(tc.function.arguments ?? {});
			mapped.push({
				id: typeof tc.id === "string" ? tc.id : `gc_call_${mapped.length}`,
				type: "function",
				function: { name, arguments: args },
			});
		}
		if (mapped.length > 0) toolCalls = mapped;
	} else if (isPlainRecord(msg.function_call)) {
		const name =
			typeof msg.function_call.name === "string"
				? msg.function_call.name
				: "";
		if (name) {
			const rawArgs = msg.function_call.arguments;
			toolCalls = [
				{
					id: `gc_fn_${Date.now()}`,
					type: "function",
					function: {
						name,
						arguments:
							typeof rawArgs === "string"
								? rawArgs
								: JSON.stringify(rawArgs ?? {}),
					},
				},
			];
		}
	}

	const parseUsageTokens = (val: unknown): number | null => {
		const parsed = parseStrictInteger(val, 10);
		return parsed !== null && parsed >= 0 ? parsed : null;
	};
	const usageRec = isPlainRecord(payload.usage) ? payload.usage : null;
	const promptTokens = usageRec ? (parseUsageTokens(usageRec.prompt_tokens) ?? 0) : 0;
	const completionTokens = usageRec ? (parseUsageTokens(usageRec.completion_tokens) ?? 0) : 0;
	const totalTokens = usageRec
		? (parseUsageTokens(usageRec.total_tokens) ?? promptTokens + completionTokens)
		: promptTokens + completionTokens;

	return {
		id: typeof payload.id === "string" ? payload.id : `gigachat-${Date.now()}`,
		object: "chat.completion",
		created:
			typeof payload.created === "number"
				? payload.created
				: Math.floor(Date.now() / 1000),
		model:
			typeof payload.model === "string" && payload.model
				? payload.model
				: fallbackModel,
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content: typeof msg.content === "string" ? msg.content : null,
					...(toolCalls ? { tool_calls: toolCalls } : {}),
				},
				finish_reason:
					typeof rawChoice.finish_reason === "string"
						? rawChoice.finish_reason
						: toolCalls
							? "tool_calls"
							: "stop",
			},
		],
		usage: {
			prompt_tokens: promptTokens,
			completion_tokens: completionTokens,
			total_tokens: totalTokens,
		},
	};
}

export function resolveOllamaEndpoint(customBaseUrl?: string | null): {
	url: string;
	isNativeApiChat: boolean;
} {
	const raw =
		customBaseUrl?.trim() ||
		process.env.LOCAL_LLM_BASE_URL?.trim() ||
		process.env.OLLAMA_BASE_URL?.trim() ||
		"http://127.0.0.1:11434/v1";
	const clean = raw.replace(/\/+$/, "");
	if (clean.endsWith("/api/chat")) {
		return { url: clean, isNativeApiChat: true };
	}
	if (clean.endsWith("/chat/completions")) {
		return { url: clean, isNativeApiChat: false };
	}
	if (clean.endsWith("/v1")) {
		return { url: `${clean}/chat/completions`, isNativeApiChat: false };
	}
	return { url: `${clean}/v1/chat/completions`, isNativeApiChat: false };
}

function buildOllamaRequest(
	params: AgentRouterChatParams,
	defaultModel: string,
	stream: boolean,
	isNativeApiChat: boolean,
): Record<string, unknown> {
	const model = params.model || process.env.LOCAL_LLM_MODEL?.trim() || defaultModel;
	if (isNativeApiChat) {
		return {
			model,
			messages: params.messages.map((m) => {
				const base: Record<string, unknown> = {
					role: m.role,
					content: m.content ?? "",
				};
				if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
					base.tool_calls = m.tool_calls.map((tc) => {
						let parsedArgs: unknown = {};
						try {
							parsedArgs = JSON.parse(tc.function.arguments || "{}");
						} catch (parseErr: unknown) {
							logger.debug(
								{ err: safeLogError(parseErr), toolName: tc.function.name },
								"[rfProviderAdapters] Failed to parse Ollama tool_call arguments JSON",
							);
							parsedArgs = {};
						}
						return {
							function: {
								name: tc.function.name,
								arguments: isPlainRecord(parsedArgs) ? parsedArgs : {},
							},
						};
					});
				}
				return base;
			}),
			stream,
			options: {
				temperature: params.temperature ?? 0.2,
				...(params.max_tokens ? { num_predict: params.max_tokens } : {}),
			},
			...(params.response_format?.type === "json_object" ? { format: "json" } : {}),
			...(params.tools && params.tools.length > 0 ? { tools: params.tools } : {}),
		};
	}

	const payload: Record<string, unknown> = {
		model,
		messages: params.messages,
		temperature: params.temperature ?? 0.2,
		stream,
	};
	if (params.max_tokens !== undefined) payload.max_tokens = params.max_tokens;
	if (params.response_format) payload.response_format = params.response_format;
	if (params.tools && params.tools.length > 0) {
		payload.tools = params.tools;
		payload.tool_choice = params.tool_choice ?? "auto";
	}
	return payload;
}

function parseNativeOllamaResponse(
	payload: unknown,
	fallbackModel: string,
): AgentRouterChatResponse {
	if (!isPlainRecord(payload) || !isPlainRecord(payload.message)) {
		throw new Error("Локальная модель Ollama вернула некорректный формат ответа.");
	}
	const content =
		typeof payload.message.content === "string" ? payload.message.content : null;
	const rawToolCalls = Array.isArray(payload.message.tool_calls)
		? payload.message.tool_calls
		: [];
	const parsedToolCalls: AgentRouterToolCall[] = [];
	for (let i = 0; i < rawToolCalls.length; i += 1) {
		const tc = rawToolCalls[i];
		if (!isPlainRecord(tc) || !isPlainRecord(tc.function)) continue;
		const fnName = typeof tc.function.name === "string" ? tc.function.name.trim() : "";
		if (!fnName) continue;
		const rawArgs = tc.function.arguments;
		const serializedArgs =
			typeof rawArgs === "string"
				? rawArgs
				: isPlainRecord(rawArgs)
					? JSON.stringify(rawArgs)
					: "{}";
		parsedToolCalls.push({
			id: typeof tc.id === "string" && tc.id.trim() ? tc.id.trim() : `ollama_call_${i}_${Date.now()}`,
			type: "function",
			function: {
				name: fnName,
				arguments: serializedArgs,
			},
		});
	}
	const promptTokens =
		typeof payload.prompt_eval_count === "number"
			? payload.prompt_eval_count
			: 0;
	const completionTokens =
		typeof payload.eval_count === "number" ? payload.eval_count : 0;

	return {
		id: `ollama-${Date.now()}`,
		object: "chat.completion",
		created: Math.floor(Date.now() / 1000),
		model:
			typeof payload.model === "string" && payload.model
				? payload.model
				: fallbackModel,
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content,
					...(parsedToolCalls.length > 0 ? { tool_calls: parsedToolCalls } : {}),
				},
				finish_reason: parsedToolCalls.length > 0 ? "tool_calls" : "stop",
			},
		],
		usage: {
			prompt_tokens: promptTokens,
			completion_tokens: completionTokens,
			total_tokens: promptTokens + completionTokens,
		},
	};
}

export async function executeRfOrLocalChatCompletion(input: {
	providerKind: RfOrLocalChatProviderKind;
	params: AgentRouterChatParams;
	defaultModel: string;
	apiKey: string;
	fetchFn: typeof fetch;
	signal: AbortSignal;
}): Promise<AgentRouterChatResponse> {
	const targetModel = input.params.model || input.defaultModel;

	if (input.providerKind === "yandexgpt") {
		const endpoint = resolveYandexGptEndpoint(input.params.baseUrl);
		const isOpenAiCompat = endpoint.endsWith("/chat/completions");
		const folderId = extractYandexFolderId(targetModel);
		const headers = buildYandexHeaders(input.apiKey, folderId);

		const bodyPayload = isOpenAiCompat
			? {
					model: resolveYandexModelUri(targetModel, folderId),
					messages: input.params.messages,
					temperature: input.params.temperature ?? 0.2,
					max_tokens: input.params.max_tokens ?? 2048,
					stream: false,
					...(input.params.tools && input.params.tools.length > 0
						? {
								tools: input.params.tools,
								tool_choice: input.params.tool_choice ?? "auto",
						  }
						: {}),
				}
			: {
					modelUri: resolveYandexModelUri(targetModel, folderId),
					completionOptions: {
						stream: false,
						temperature: input.params.temperature ?? 0.2,
						maxTokens: String(input.params.max_tokens ?? 2048),
					},
					messages: toYandexMessages(input.params.messages),
					...(input.params.tools && input.params.tools.length > 0
						? { tools: toYandexTools(input.params.tools) }
						: {}),
				};

		const response = await input.fetchFn(endpoint, {
			method: "POST",
			headers,
			body: JSON.stringify(bodyPayload),
			signal: input.signal,
		});
		if (!response.ok) {
			const errText = await readResponseTextSafe(response, {
				logger,
				provider: "yandexgpt",
				model: targetModel,
				operation: "completion",
			});
			throw buildErrorWithStatus("YandexGPT", response.status, errText);
		}
		const { data, parseFailed } = await parseResponseJsonSafe(response, {
			logger,
			provider: "yandexgpt",
			model: targetModel,
			operation: "completion",
		});
		if (parseFailed || !data) {
			throw new Error("YandexGPT вернул некорректный JSON-ответ.");
		}
		if (isOpenAiCompat && isPlainRecord(data) && Array.isArray(data.choices)) {
			return normalizeGigaChatResponse(data, targetModel);
		}
		return parseYandexResponse(data, targetModel);
	}

	if (input.providerKind === "gigachat") {
		const endpoint = resolveGigaChatEndpoint(input.params.baseUrl);
		const sendWithToken = async (accessToken: string): Promise<Response> => {
			const bodyPayload: Record<string, unknown> = {
				model: targetModel || "GigaChat-Pro",
				messages: buildGigaChatMessages(input.params.messages),
				temperature: input.params.temperature ?? 0.2,
				stream: false,
			};
			if (input.params.max_tokens !== undefined) {
				bodyPayload.max_tokens = input.params.max_tokens;
			}
			if (input.params.tools && input.params.tools.length > 0) {
				bodyPayload.functions = input.params.tools.map((t) => ({
					name: t.function.name,
					description: t.function.description ?? "",
					parameters: t.function.parameters ?? { type: "object", properties: {} },
				}));
				bodyPayload.function_call = "auto";
			}
			return input.fetchFn(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: `Bearer ${accessToken}`,
				},
				body: JSON.stringify(bodyPayload),
				signal: input.signal,
			});
		};

		let token = await resolveGigaChatAccessToken(
			input.apiKey,
			input.fetchFn,
			input.signal,
		);
		let response = await sendWithToken(token);
		if (response.status === 401) {
			gigaChatTokenCache.delete(hashSecretKey(input.apiKey.trim()));
			token = await resolveGigaChatAccessToken(
				input.apiKey,
				input.fetchFn,
				input.signal,
			);
			response = await sendWithToken(token);
		}
		if (!response.ok) {
			const errText = await readResponseTextSafe(response, {
				logger,
				provider: "gigachat",
				model: targetModel,
				operation: "completion",
			});
			throw buildErrorWithStatus("GigaChat", response.status, errText);
		}
		const { data, parseFailed } = await parseResponseJsonSafe(response, {
			logger,
			provider: "gigachat",
			model: targetModel,
			operation: "completion",
		});
		if (parseFailed || !data) {
			throw new Error("GigaChat вернул некорректный JSON-ответ.");
		}
		return normalizeGigaChatResponse(data, targetModel);
	}

	// Ollama / local_vllm
	const { url, isNativeApiChat } = resolveOllamaEndpoint(input.params.baseUrl);
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json",
	};
	const cleanKey = input.apiKey.trim();
	if (cleanKey && cleanKey !== "ollama" && cleanKey !== "local") {
		headers.Authorization = `Bearer ${cleanKey}`;
	}
	const response = await input.fetchFn(url, {
		method: "POST",
		headers,
		body: JSON.stringify(
			buildOllamaRequest(input.params, targetModel, false, isNativeApiChat),
		),
		signal: input.signal,
	});
	if (!response.ok) {
		const errText = await readResponseTextSafe(response, {
			logger,
			provider: "ollama",
			model: targetModel,
			operation: "completion",
		});
		throw buildErrorWithStatus("Ollama", response.status, errText);
	}
	const { data, parseFailed } = await parseResponseJsonSafe(response, {
		logger,
		provider: "ollama",
		model: targetModel,
		operation: "completion",
	});
	if (parseFailed || !data) {
		throw new Error("Локальная модель Ollama вернула некорректный JSON-ответ.");
	}
	if (isNativeApiChat) {
		return parseNativeOllamaResponse(data, targetModel);
	}
	return normalizeGigaChatResponse(data, targetModel);
}

export async function executeRfOrLocalStreamingChatCompletion(input: {
	providerKind: RfOrLocalChatProviderKind;
	params: AgentRouterChatParams;
	defaultModel: string;
	apiKey: string;
	fetchFn: typeof fetch;
	signal: AbortSignal;
	callbacks: AgentRouterStreamCallbacks;
}): Promise<AgentRouterChatResponse> {
	const targetModel = input.params.model || input.defaultModel;

	if (input.providerKind === "gigachat") {
		const endpoint = resolveGigaChatEndpoint(input.params.baseUrl);
		const token = await resolveGigaChatAccessToken(
			input.apiKey,
			input.fetchFn,
			input.signal,
		);
		const bodyPayload: Record<string, unknown> = {
			model: targetModel || "GigaChat-Pro",
			messages: buildGigaChatMessages(input.params.messages),
			temperature: input.params.temperature ?? 0.2,
			stream: true,
		};
		if (input.params.max_tokens !== undefined) {
			bodyPayload.max_tokens = input.params.max_tokens;
		}
		if (input.params.tools && input.params.tools.length > 0) {
			bodyPayload.functions = input.params.tools.map((t) => ({
				name: t.function.name,
				description: t.function.description ?? "",
				parameters: t.function.parameters ?? { type: "object", properties: {} },
			}));
			bodyPayload.function_call = "auto";
		}
		const response = await input.fetchFn(endpoint, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "text/event-stream",
				Authorization: `Bearer ${token}`,
			},
			body: JSON.stringify(bodyPayload),
			signal: input.signal,
		});
		if (!response.ok) {
			const errText = await readResponseTextSafe(response, {
				logger,
				provider: "gigachat",
				model: targetModel,
				operation: "stream",
			});
			throw buildErrorWithStatus("GigaChat", response.status, errText);
		}
		if (!response.body) {
			throw new Error("GigaChat не вернул тело потока SSE.");
		}
		return readSseStream(response.body, targetModel, input.callbacks);
	}

	if (input.providerKind === "ollama") {
		const { url, isNativeApiChat } = resolveOllamaEndpoint(input.params.baseUrl);
		if (!isNativeApiChat) {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				Accept: "text/event-stream",
			};
			const cleanKey = input.apiKey.trim();
			if (cleanKey && cleanKey !== "ollama" && cleanKey !== "local") {
				headers.Authorization = `Bearer ${cleanKey}`;
			}
			const response = await input.fetchFn(url, {
				method: "POST",
				headers,
				body: JSON.stringify(
					buildOllamaRequest(input.params, targetModel, true, false),
				),
				signal: input.signal,
			});
			if (!response.ok) {
				const errText = await readResponseTextSafe(response, {
					logger,
					provider: "ollama",
					model: targetModel,
					operation: "stream",
				});
				throw buildErrorWithStatus("Ollama", response.status, errText);
			}
			if (!response.body) {
				throw new Error("Ollama не вернула тело потока SSE.");
			}
			return readSseStream(response.body, targetModel, input.callbacks);
		}
	}

	// YandexGPT / native Ollama fallback to non-streaming completion + emit chunk
	const full = await executeRfOrLocalChatCompletion({
		providerKind: input.providerKind,
		params: input.params,
		defaultModel: input.defaultModel,
		apiKey: input.apiKey,
		fetchFn: input.fetchFn,
		signal: input.signal,
	});
	const content = full.choices[0]?.message?.content;
	if (content) {
		input.callbacks.onChunk?.(content);
	}
	return full;
}

export interface ConfiguredRfTarget {
	provider: RfOrLocalChatProviderKind;
	model: string;
	baseUrl: string;
	apiKey: string;
}

/**
 * Единая резолв-точка РФ/локального LLM из окружения для 152-ФЗ режима `rf_only`
 * (Ollama on-prem -> GigaChat -> YandexGPT).
 */
export function resolveConfiguredRfFallbackTarget(): ConfiguredRfTarget | null {
	const localUrl = process.env.LOCAL_LLM_BASE_URL?.trim();
	if (localUrl) {
		return {
			provider: "ollama",
			model: process.env.LOCAL_LLM_MODEL?.trim() || "llama3.1:8b",
			baseUrl: localUrl,
			apiKey: process.env.LOCAL_LLM_API_KEY?.trim() || "ollama",
		};
	}
	const gigaKey = process.env.GIGACHAT_API_KEY?.trim();
	if (gigaKey) {
		return {
			provider: "gigachat",
			model: process.env.GIGACHAT_MODEL?.trim() || "GigaChat-Pro",
			baseUrl:
				process.env.GIGACHAT_BASE_URL?.trim() ||
				"https://gigachat.devices.sberbank.ru/api/v1",
			apiKey: gigaKey,
		};
	}
	const yandexKey = process.env.YANDEX_GPT_API_KEY?.trim();
	if (yandexKey) {
		return {
			provider: "yandexgpt",
			model: process.env.YANDEX_GPT_MODEL?.trim() || "yandexgpt",
			baseUrl:
				process.env.YANDEX_GPT_BASE_URL?.trim() ||
				"https://llm.api.cloud.yandex.net/foundationModels/v1",
			apiKey: yandexKey,
		};
	}
	return null;
}

/**
 * Извлекает HTTP статус из ошибки единого роутера (если запрос завершился 4xx/5xx)
 * для совместимости с политикой повторных попыток и keyPool.
 */
export function extractHttpStatusFromError(err: unknown): number | undefined {
	if (isPlainRecord(err)) {
		if (typeof err.statusCode === "number" && Number.isFinite(err.statusCode)) {
			return err.statusCode;
		}
		if (typeof err.status === "number" && Number.isFinite(err.status)) {
			return err.status;
		}
	}
	if (err instanceof Error) {
		const record = Object.fromEntries(Object.entries(err));
		if (typeof record.statusCode === "number" && Number.isFinite(record.statusCode)) {
			return record.statusCode;
		}
		if (typeof record.status === "number" && Number.isFinite(record.status)) {
			return record.status;
		}
		const match = err.message.match(/\bHTTP\s+(\d{3})\b/i);
		if (match?.[1]) {
			const parsed = Number(match[1]);
			if (Number.isFinite(parsed) && parsed >= 400 && parsed <= 599) {
				return parsed;
			}
		}
	}
	return undefined;
}
