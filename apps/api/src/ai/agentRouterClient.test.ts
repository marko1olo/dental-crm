import test from "node:test";
import assert from "node:assert/strict";
import {
	AgentRouterClient,
	maskApiKey,
	parseApiKeys,
	safeParseToolArguments,
	isGeminiModel,
	getGeminiBaseUrl,
	resolveRequestEndpoint,
	validateGeminiApiKeyLive,
	DEFAULT_GEMINI_BASE_URL,
	DEFAULT_GEMINI_MODEL,
	AgentRouterModelOverloadedError,
	AgentRouterProviderBudgetExhaustedError,
	DEFAULT_AGENTROUTER_KEYS,
	DEFAULT_AGENTROUTER_BASE_URL,
	DEFAULT_AGENTROUTER_MODEL,
	DEFAULT_CLINICAL_TEMPERATURE,
	MIN_REASONING_MAX_TOKENS,
} from "./agentRouterClient.js";
import { AiPrivacySession } from "./privacy/index.js";
import type { AgentRouterClientConfig, RouterRecordUsageInput } from "./router/routerTypes.js";
import {
	buildChatPayload,
	getActiveSupportedGeminiModels,
	isGeminiThinkingModel,
	isGroqModel,
	modelForbidsTemperature,
	resolveEffectiveKeys,
	supportsStreamIncludeUsage,
	validateUniversalApiKeyLive,
} from "./router/modelAdapters.js";
import {
	applyModelManifestV2,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
} from "./modelManifestV2.js";
import { routeClinicalTask } from "./clinicalModelRouter.js";
import { resolveDefaultGeminiModel } from "./router/modelAdapters.js";
import { readSseStream } from "./router/streamParser.js";

function unitGuardOptions(): Pick<AgentRouterClientConfig, "prepareGuard" | "recordUsage" | "releaseReservation"> {
	return {
		prepareGuard: async (input) => ({
			organizationId: input.organizationId ?? "00000000-0000-4000-8000-000000000001",
			userId: input.userId ?? null,
			feature: input.feature ?? "unit_test",
			provider: input.provider ?? "agentrouter",
			policy: {
				privacyMode: "anonymized_cloud",
				maskPatientPhi: false,
				routingMode: input.isByok ? "custom_byok" : "server_managed",
				preferredSttProvider: "gemini_live",
			},
			quota: {
				allowed: true,
				isByok: Boolean(input.isByok),
				usedTokens: 0,
				budgetTokens: 1_000_000,
				remainingTokens: 1_000_000,
			},
			isByok: Boolean(input.isByok),
			session: new AiPrivacySession("anonymized_cloud", false),
			releaseReservation: async () => {},
		}),
		recordUsage: async () => {},
		releaseReservation: async () => {},
	};
}

test("maskApiKey masks raw secrets preserving only last 5 characters", () => {
	assert.equal(
		maskApiKey("sk-mock-test-key-0000000000000000000000000000000ytT3u"),
		"agentrouter...ytT3u",
	);
	assert.equal(
		maskApiKey("sk-mock-test-key-00000000000000000000000000000002cENL"),
		"agentrouter...2cENL",
	);
	assert.equal(maskApiKey("123"), "agentrouter...*****");
	assert.equal(maskApiKey(""), "agentrouter...none");
	assert.equal(maskApiKey(null), "agentrouter...none");
	assert.equal(maskApiKey(undefined), "agentrouter...none");
});

test("parseApiKeys handles comma-separated strings, trim, and defaults", () => {
	const defaultKeys = parseApiKeys();
	assert.deepEqual(defaultKeys, [...DEFAULT_AGENTROUTER_KEYS]);

	const emptyParsed = parseApiKeys("  ,  ,  ");
	assert.deepEqual(emptyParsed, [...DEFAULT_AGENTROUTER_KEYS]);

	const customKeys = parseApiKeys("sk-test-1,  sk-test-2 , sk-test-3  ");
	assert.deepEqual(customKeys, ["sk-test-1", "sk-test-2", "sk-test-3"]);
});

test("safeParseToolArguments safely parses JSON without throwing syntax errors", () => {
	const validCall = {
		id: "call_1",
		type: "function" as const,
		function: {
			name: "create_dental_formula",
			arguments: '{"tooth": 46, "diagnosis": "K02.1"}',
		},
	};
	const parsed = safeParseToolArguments<{ tooth: number; diagnosis: string }>(
		validCall,
	);
	assert.deepEqual(parsed, { tooth: 46, diagnosis: "K02.1" });

	const brokenCall = {
		id: "call_2",
		type: "function" as const,
		function: {
			name: "create_dental_formula",
			arguments: '{"tooth": 46, BROKEN_JSON',
		},
	};
	const brokenParsed = safeParseToolArguments(brokenCall);
	assert.equal(brokenParsed, null);

	assert.equal(safeParseToolArguments({}), null);
});

test("AgentRouterClient enforces clinical defaults: temperature 0.2 and max_tokens >= 4096", async () => {
	let capturedBody: any = null;
	let capturedAuth = "";

	const mockFetch: typeof fetch = async (_url, init) => {
		capturedAuth = (init?.headers as Record<string, string>)?.Authorization || "";
		capturedBody = JSON.parse(init?.body as string);
		return new Response(
			JSON.stringify({
				id: "chatcmpl-test-1",
				object: "chat.completion",
				created: 1728000000,
				model: "deepseek-v4-flash",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: "Клинический диагноз подтверждён.",
						},
						finish_reason: "stop",
					},
				],
				usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
			}),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	};

	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		const client = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-key-test-abcde"],
			fetchFn: mockFetch,
		});

		// Case 1: Default thinking Gemini model (gemini-3.6-flash) MUST NOT clamp max_tokens to 4096 (03_TRAPS #1)
		const res = await client.createChatCompletion({
			messages: [{ role: "user", content: "Привет" }],
		});

		assert.equal(res.choices[0]?.message.content, "Клинический диагноз подтверждён.");
		assert.equal(capturedAuth, "Bearer sk-key-test-abcde");
		assert.equal(capturedBody.temperature, DEFAULT_CLINICAL_TEMPERATURE);
		assert.equal("max_tokens" in capturedBody, false, "Thinking Gemini must omit default 4096 max_tokens clamp");
		assert.equal(capturedBody.model, DEFAULT_AGENTROUTER_MODEL);

		// Case 1b: Non-Gemini OpenAI-compat model retains default MIN_REASONING_MAX_TOKENS (4096)
		await client.createChatCompletion({
			model: "deepseek-chat",
			provider: "deepseek",
			baseUrl: "https://api.deepseek.com/v1",
			messages: [{ role: "user", content: "Привет" }],
		});
		assert.equal(capturedBody.max_tokens, MIN_REASONING_MAX_TOKENS);

		// Case 2: Explicit low max_tokens (e.g. 500) must be respected instead of forced to 4096
		await client.createChatCompletion({
			messages: [{ role: "user", content: "Короткий ответ" }],
			max_tokens: 500,
			temperature: 0.1,
		});

		assert.equal(capturedBody.max_tokens, 500);
		assert.equal(capturedBody.temperature, 0.1);
	} finally {
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("AgentRouterClient rotates keys automatically on HTTP 429 Rate Limit", async () => {
	const calledKeys: string[] = [];
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {

	const mockFetch: typeof fetch = async (_url, init) => {
		const auth = (init?.headers as Record<string, string>)?.Authorization || "";
		const token = auth.replace("Bearer ", "");
		calledKeys.push(token);

		if (token === "sk-key-primary-11111") {
			// First key hits rate limit
			return new Response(
				JSON.stringify({
					error: { message: "Rate limit reached for requests per minute" },
				}),
				{ status: 429, headers: { "Content-Type": "application/json" } },
			);
		}

		// Second key succeeds
		return new Response(
			JSON.stringify({
				id: "chatcmpl-test-2",
				object: "chat.completion",
				created: 1728000000,
				model: "deepseek-v4-flash",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: "Успешный ответ со второго ключа.",
						},
						finish_reason: "stop",
					},
				],
			}),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	};

	const client = new AgentRouterClient({
		...unitGuardOptions(),
		apiKeys: ["sk-key-primary-11111", "sk-key-secondary-22222"],
		fetchFn: mockFetch,
	});

	const response = await client.createChatCompletion({
		messages: [{ role: "user", content: "Лечение пульпита 3.6" }],
	});

	assert.equal(response.choices[0]?.message.content, "Успешный ответ со второго ключа.");
	assert.deepEqual(calledKeys, ["sk-key-primary-11111", "sk-key-secondary-22222"]);

	// Verify health snapshot: primary key is in cooldown, secondary key is healthy
	const health = client.getKeyHealthSnapshot();
	const primaryHealth = health.find((h) => h.keyMask === "agentrouter...11111");
	const secondaryHealth = health.find((h) => h.keyMask === "agentrouter...22222");

	assert.equal(primaryHealth?.isAvailable, false);
	assert.equal(primaryHealth?.failures, 1);
	assert.equal(secondaryHealth?.isAvailable, true);
	} finally {
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("AgentRouterClient HTTP 402 Budget pool quota exhausted: bans MODEL for 1800s, NEVER bans API KEY", async () => {
	let fetchCallCount = 0;

	const mockFetch: typeof fetch = async () => {
		fetchCallCount++;
		return new Response(
			JSON.stringify({
				error: {
					message:
						"Budget pool quota has been exhausted. Please ask an administrator to increase the limit",
				},
			}),
			{ status: 402, headers: { "Content-Type": "application/json" } },
		);
	};

	const client = new AgentRouterClient({
		...unitGuardOptions(),
		apiKeys: ["sk-active-key-33333"],
		fetchFn: mockFetch,
	});

	await assert.rejects(
		async () => {
			await client.createChatCompletion({
				messages: [{ role: "user", content: "Анализ КТ" }],
				model: "deepseek-v4-flash",
			});
		},
		(err: Error) => {
			assert.ok(err instanceof AgentRouterModelOverloadedError);
			assert.equal(err.status, 402);
			assert.equal(err.model, "deepseek-v4-flash");
			assert.equal(err.cooldownSeconds, 1800);
			return true;
		},
	);

	// 1. Verify model is banned
	assert.equal(client.isModelBanned("deepseek-v4-flash"), true);

	// 2. CRITICAL INVARIANT: API key MUST REMAIN ACTIVE!
	const health = client.getKeyHealthSnapshot();
	const firstHealth = health[0];
	assert.ok(firstHealth);
	assert.equal(firstHealth.keyMask, "agentrouter...33333");
	assert.equal(firstHealth.isAvailable, true, "API Key MUST NOT be placed on cooldown on 402");
	assert.equal(firstHealth.cooldownUntil, 0);
	assert.equal(firstHealth.failures, 0);

	// 3. Second call for the same model fails immediately due to model ban without hitting network
	const initialFetchCount = fetchCallCount;
	await assert.rejects(
		async () => {
			await client.createChatCompletion({
				messages: [{ role: "user", content: "Повторный запрос" }],
				model: "deepseek-v4-flash",
			});
		},
		(err: Error) => {
			assert.ok(err instanceof AgentRouterModelOverloadedError);
			return true;
		},
	);
	assert.equal(fetchCallCount, initialFetchCount, "Must not hit network for banned model");
});

test("AgentRouterClient rotates keys on HTTP 500 / 502 / 503 Server Errors", async () => {
	const calledTokens: string[] = [];

	const mockFetch: typeof fetch = async (_url, init) => {
		const auth = (init?.headers as Record<string, string>)?.Authorization || "";
		const token = auth.replace("Bearer ", "");
		calledTokens.push(token);

		if (token === "sk-key-srv-1") {
			return new Response("502 Bad Gateway: upstream server unavailable", {
				status: 502,
				headers: { "Content-Type": "text/plain" },
			});
		}

		return new Response(
			JSON.stringify({
				id: "chatcmpl-test-500",
				object: "chat.completion",
				created: 1728000000,
				model: "deepseek-v4-flash",
				choices: [
					{
						index: 0,
						message: { role: "assistant", content: "Успех после 502" },
						finish_reason: "stop",
					},
				],
			}),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	};

	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		const client = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-key-srv-1", "sk-key-srv-2"],
			fetchFn: mockFetch,
		});

		const response = await client.createChatCompletion({
			messages: [{ role: "user", content: "Проверка отказоустойчивости" }],
		});

		assert.equal(response.choices[0]?.message.content, "Успех после 502");
		assert.deepEqual(calledTokens, ["sk-key-srv-1", "sk-key-srv-2"]);
	} finally {
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("AgentRouterClient createStreamingChatCompletion streams SSE chunks, reasoning deltas, and tool calls", async () => {
	const ssePayload = [
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"Анализирую жалобу пациента: "},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"reasoning_content":"выявляем кариес дентина 1.6."},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"content":"Здравствуйте! "},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"content":"Потребуется осмотр зуба 1.6."},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_diag_123","type":"function","function":{"name":"record_diagnosis","arguments":"{\\"tooth\\": 16"}}]},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":", \\"code\\": \\"K02.1\\"}"}}]},"finish_reason":null}]}\n\n',
		'data: {"id":"chatcmpl-stream-1","created":1728000000,"model":"deepseek-v4-flash","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
		"data: [DONE]\n\n",
	].join("");

	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoder.encode(ssePayload));
			controller.close();
		},
	});

	const mockFetch: typeof fetch = async () => {
		return new Response(stream, {
			status: 200,
			headers: { "Content-Type": "text/event-stream" },
		});
	};

	const client = new AgentRouterClient({
		...unitGuardOptions(),
		apiKeys: ["sk-key-stream-11111"],
		fetchFn: mockFetch,
	});

	const textChunks: string[] = [];
	const reasoningChunks: string[] = [];
	const toolDeltas: any[] = [];

	const fullResponse = await client.createStreamingChatCompletion(
		{
			messages: [{ role: "user", content: "Осмотр" }],
			tools: [
				{
					type: "function",
					function: {
						name: "record_diagnosis",
						description: "Запись диагноза",
						parameters: { type: "object" },
					},
				},
			],
		},
		{
			onChunk: (chunk) => textChunks.push(chunk),
			onReasoningChunk: (reasoning) => reasoningChunks.push(reasoning),
			onToolCallDelta: (delta) => toolDeltas.push(delta),
		},
	);

	// 1. Text streaming verification
	assert.equal(textChunks.join(""), "Здравствуйте! Потребуется осмотр зуба 1.6.");
	// 2. DeepSeek reasoning streaming verification
	assert.equal(
		reasoningChunks.join(""),
		"Анализирую жалобу пациента: выявляем кариес дентина 1.6.",
	);
	// 3. Tool call delta verification
	assert.ok(toolDeltas.length >= 2);

	// 4. Aggregated full response verification
	const firstChoice = fullResponse.choices[0];
	assert.ok(firstChoice);
	assert.equal(
		firstChoice.message.content,
		"Здравствуйте! Потребуется осмотр зуба 1.6.",
	);
	assert.equal(
		firstChoice.message.reasoning_content,
		"Анализирую жалобу пациента: выявляем кариес дентина 1.6.",
	);
	assert.equal(firstChoice.finish_reason, "tool_calls");

	const toolCalls = firstChoice.message.tool_calls;
	assert.ok(Array.isArray(toolCalls) && toolCalls.length === 1);
	const firstToolCall = toolCalls[0];
	assert.ok(firstToolCall);
	assert.equal(firstToolCall.id, "call_diag_123");
	assert.equal(firstToolCall.function.name, "record_diagnosis");
	assert.equal(
		firstToolCall.function.arguments,
		'{"tooth": 16, "code": "K02.1"}',
	);

	// 5. Test safeParseToolArguments on aggregated tool call
	const parsedArgs = safeParseToolArguments<{ tooth: number; code: string }>(
		firstToolCall,
	);
	assert.deepEqual(parsedArgs, { tooth: 16, code: "K02.1" });
});

test("Google Gemini pipeline: recognizes models, routes to OpenAI-compatible endpoint, sets x-goog-api-key", () => {
	assert.equal(isGeminiModel("gemini-2.5-flash"), true);
	assert.equal(isGeminiModel("gemini-2.5-pro"), true);
	assert.equal(isGeminiModel("gemini-live"), true);
	assert.equal(isGeminiModel("models/gemini-2.0-flash"), true);
	assert.equal(isGeminiModel("deepseek-v4-flash"), false);
	assert.equal(isGeminiModel(null), false);

	const ep = resolveRequestEndpoint(
		"gemini-2.5-flash",
		DEFAULT_AGENTROUTER_BASE_URL,
		"AIzaSyTestGeminiKey12345",
		true,
	);

	assert.equal(ep.isGemini, true);
	assert.equal(ep.url, `${DEFAULT_GEMINI_BASE_URL}/chat/completions`);
	assert.equal(ep.headers["x-goog-api-key"], "AIzaSyTestGeminiKey12345");
	assert.equal(ep.headers.Authorization, "Bearer AIzaSyTestGeminiKey12345");
	assert.equal(ep.headers.Accept, "text/event-stream");
});

test("Google Gemini live health-check: probes endpoint and preserves key masking without leakage", async () => {
	let capturedUrl = "";
	let capturedHeaderKey = "";

	const mockFetch: typeof fetch = async (url, init) => {
		capturedUrl = String(url);
		capturedHeaderKey = (init?.headers as Record<string, string>)?.["x-goog-api-key"] || "";
		return new Response(
			JSON.stringify({
				choices: [{ message: { content: "pong" } }],
			}),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	};

	const health = await validateGeminiApiKeyLive(
		"AIzaSyRealSecretKey998877",
		mockFetch,
		"gemini-2.5-flash",
	);

	assert.equal(health.valid, true);
	assert.equal(health.model, "gemini-2.5-flash");
	assert.equal(health.keyMask, "agentrouter...98877");
	assert.ok(!health.keyMask.includes("AIzaSyRealSecretKey"));
	assert.equal(capturedUrl, `${DEFAULT_GEMINI_BASE_URL}/chat/completions`);
	assert.equal(capturedHeaderKey, "AIzaSyRealSecretKey998877");
});

test("AgentRouterClient routes Gemini model call to Gemini endpoint with proper headers", async () => {
	let calledUrl = "";
	let calledHeaders: Record<string, string> = {};

	const mockFetch: typeof fetch = async (url, init) => {
		calledUrl = String(url);
		calledHeaders = init?.headers as Record<string, string>;
		return new Response(
			JSON.stringify({
				id: "chatcmpl-gemini-1",
				object: "chat.completion",
				created: 1728000000,
				model: "gemini-2.5-flash",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: "Анализ снимка зуба 2.6: патологии периодонта не выявлено.",
						},
						finish_reason: "stop",
					},
				],
			}),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	};

	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		const client = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["AIzaSyKeyForGemini77777"],
			fetchFn: mockFetch,
		});

		const res = await client.createChatCompletion({
			model: "gemini-2.5-flash",
			messages: [{ role: "user", content: "Опиши зуб 2.6" }],
		});

		assert.equal(calledUrl, `${DEFAULT_GEMINI_BASE_URL}/chat/completions`);
		assert.equal(calledHeaders["x-goog-api-key"], "AIzaSyKeyForGemini77777");
		assert.equal(calledHeaders.Authorization, "Bearer AIzaSyKeyForGemini77777");
		assert.equal(res.choices[0]?.message.content, "Анализ снимка зуба 2.6: патологии периодонта не выявлено.");
	} finally {
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("maskKeysInText preserves error diagnostics while masking raw secrets (ROUTER-07)", () => {
	const rawError =
		"AgentRouter HTTP 401 error with key sk-6osQfoRXk998877665544332211: Invalid key or Bearer token Bearer 1234567890abcdef. Quota exceeded.";
	const masked = maskApiKey(rawError);

	assert.ok(!masked.includes("sk-6osQfoRXk998877665544332211"), "Must not leak secret sk- key");
	assert.ok(masked.includes("sk-***2211"), "Must preserve safe masked key tail");
	assert.ok(masked.includes("AgentRouter HTTP 401 error with key"), "Must preserve diagnostic prefix");
	assert.ok(masked.includes("Quota exceeded."), "Must preserve error message suffix");
	assert.ok(masked.includes("Bearer ***REDACTED***"), "Must redact raw bearer token");
});

test("AgentRouterClient does NOT contaminate key pool when BYOK params.apiKey fails (ROUTER-06)", async () => {
	const mockFetch: typeof fetch = async () => {
		return new Response("Unauthorized", { status: 401 });
	};

	const client = new AgentRouterClient({
		...unitGuardOptions(),
		apiKeys: ["sk-clinic-global-valid-key-11111"],
		fetchFn: mockFetch,
	});

	const initialSnapshot = client.getKeyHealthSnapshot();
	assert.equal(initialSnapshot.length, 1);
	assert.equal(initialSnapshot[0]?.failures, 0);

	await assert.rejects(
		async () => {
			await client.createChatCompletion({
				messages: [{ role: "user", content: "test" }],
				apiKey: "sk-doctor-personal-byok-key-99999",
			});
		},
		/HTTP 401 Auth Error/,
	);

	const afterSnapshot = client.getKeyHealthSnapshot();
	assert.equal(afterSnapshot.length, 1);
	assert.equal(afterSnapshot[0]?.failures, 0, "Global clinic key pool must have 0 failures");
	assert.ok(
		!afterSnapshot.some((k) => k.keyMask.includes("99999")),
		"Doctor personal key must NEVER be recorded into server pool",
	);
});

test("AgentRouterClient connects and prioritizes GOOGLE_API_KEYS / GEMINI_API_KEYS for Gemini models (ROUTER-03)", async () => {
	const prevGoogle = process.env.GOOGLE_API_KEYS;
	const prevGemini = process.env.GEMINI_API_KEYS;
	const prevSingleGoogle = process.env.GOOGLE_API_KEY;
	const prevSingleGemini = process.env.GEMINI_API_KEY;
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;

	try {
		delete process.env.GOOGLE_API_KEY;
		delete process.env.GEMINI_API_KEY;
		delete process.env.GEMINI_API_KEYS;
		process.env.GOOGLE_API_KEYS = "AIzaSyPoolGoogleKey111,AIzaSyPoolGoogleKey222";
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";

		let usedHeaderKey = "";
		const mockFetch: typeof fetch = async (_url, init) => {
			usedHeaderKey = (init?.headers as Record<string, string>)?.["x-goog-api-key"] || "";
			return new Response(
				JSON.stringify({
					id: "chatcmpl-gemini-pool-1",
					object: "chat.completion",
					created: 1728000000,
					model: "gemini-3.6-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: "Клинический диагноз: средний кариес 1.6.",
							},
							finish_reason: "stop",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const client = new AgentRouterClient({
			...unitGuardOptions(),
			fetchFn: mockFetch,
		});

		const res = await client.createChatCompletion({
			model: "gemini-3.6-flash",
			messages: [{ role: "user", content: "Кариес 16" }],
		});

		assert.ok(
			usedHeaderKey === "AIzaSyPoolGoogleKey111" || usedHeaderKey === "AIzaSyPoolGoogleKey222",
			`Expected key from GOOGLE_API_KEYS pool, got: ${usedHeaderKey}`,
		);
		assert.ok(res.choices[0]?.message.content?.includes("средний кариес 1.6"));
	} finally {
		if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEYS;
		else process.env.GOOGLE_API_KEYS = prevGoogle;
		if (prevGemini === undefined) delete process.env.GEMINI_API_KEYS;
		else process.env.GEMINI_API_KEYS = prevGemini;
		if (prevSingleGoogle === undefined) delete process.env.GOOGLE_API_KEY;
		else process.env.GOOGLE_API_KEY = prevSingleGoogle;
		if (prevSingleGemini === undefined) delete process.env.GEMINI_API_KEY;
		else process.env.GEMINI_API_KEY = prevSingleGemini;
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("Neon-18: openrouter/deepseek routing, isGroqModel, User-Agent, stream_options, and temperature guard", async () => {
	const prevDeepSeek = process.env.DEEPSEEK_API_KEY;
	const prevOpenRouter = process.env.OPENROUTER_API_KEY;
	const prevGroq = process.env.GROQ_API_KEY;
	const prevGemini = process.env.GEMINI_API_KEY;

	try {
		process.env.DEEPSEEK_API_KEY = "sk-ds-env-key-1";
		process.env.OPENROUTER_API_KEY = "sk-or-env-key-2";
		process.env.GROQ_API_KEY = "gsk-groq-env-key-3";
		process.env.GEMINI_API_KEY = "AIza-gem-env-key-4";

		assert.equal(isGroqModel("qwen/qwen3.5-flash"), false);
		assert.equal(isGroqModel("qwen/qwen3.6-27b"), false);
		assert.equal(isGroqModel("meta-llama/llama-3.3-70b-instruct:free"), false);
		assert.equal(isGroqModel("llama-3.3-70b-versatile"), true);
		assert.equal(isGroqModel("groq/compound"), true);

		assert.deepEqual(
			resolveEffectiveKeys("qwen/qwen3.5-flash", [], "openrouter"),
			["sk-or-env-key-2"],
		);
		assert.deepEqual(
			resolveEffectiveKeys("google/gemini-4-hydrogen", [], "openrouter"),
			["sk-or-env-key-2"],
		);
		assert.deepEqual(
			resolveEffectiveKeys("deepseek-flash", [], "deepseek"),
			["sk-ds-env-key-1"],
		);
		assert.deepEqual(
			resolveEffectiveKeys("deepseek-v4-pro", []),
			["sk-ds-env-key-1"],
		);

		let capturedOrUrl = "";
		let capturedOrUa = "";
		let capturedOrBody: Record<string, unknown> = {};
		const orRes = await validateUniversalApiKeyLive(
			"openrouter",
			"sk-or-test-probe",
			undefined,
			undefined,
			async (url, init) => {
				capturedOrUrl = String(url);
				const headers = new Headers(init?.headers);
				capturedOrUa = headers.get("user-agent") ?? "";
				capturedOrBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				return new Response(JSON.stringify({ choices: [{ message: { content: "pong" } }] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		);
		assert.equal(orRes.valid, true);
		assert.equal(capturedOrUrl, "https://openrouter.ai/api/v1/chat/completions");
		assert.equal(capturedOrBody.model, "qwen/qwen3.5-flash");
		assert.equal(capturedOrUa, "DENTE-CRM/1.0");
		assert.ok(!capturedOrUa.includes("opencode"));

		const ep = resolveRequestEndpoint("deepseek-flash", "https://api.deepseek.com/v1", "sk-ds", true, true);
		assert.equal(ep.headers["User-Agent"], "DENTE-CRM/1.0");
		assert.equal(ep.headers["User-Agent"]?.includes("opencode"), false);

		assert.equal(supportsStreamIncludeUsage("deepseek-flash", "deepseek"), true);
		assert.equal(supportsStreamIncludeUsage("qwen/qwen3.5-flash", "openrouter"), true);
		assert.equal(supportsStreamIncludeUsage("qwen/qwen3.5-flash:free", "openrouter"), false);
		assert.equal(supportsStreamIncludeUsage("llama3.1:8b", "ollama", "http://127.0.0.1:11434/v1"), false);
		assert.equal(supportsStreamIncludeUsage("qwen3:8b", "vllm", "http://127.0.0.1:8000/v1"), false);
		assert.equal(supportsStreamIncludeUsage("qwen3:8b", "sglang", "http://127.0.0.1:8000/v1"), false);
		assert.equal(supportsStreamIncludeUsage("custom-model", "custom", "https://proxy.example/v1"), false);
		assert.equal(supportsStreamIncludeUsage("yandexgpt", "yandexgpt", "https://relay.dentecrm.ru/rf-gateway/v1"), false);
		assert.deepEqual(resolveEffectiveKeys("qwen3:8b", [], "vllm", "http://127.0.0.1:8000/v1"), ["ollama"]);
		assert.deepEqual(resolveEffectiveKeys("qwen3:8b", [], "sglang", "http://127.0.0.1:8000/v1"), ["ollama"]);

		assert.equal(modelForbidsTemperature("deepseek-reasoner"), true);
		assert.equal(modelForbidsTemperature("o3-mini"), true);
		assert.equal(modelForbidsTemperature("deepseek-flash"), false);

		const dsPayload = buildChatPayload(
			{
				model: "deepseek-reasoner",
				provider: "deepseek",
				max_tokens: 256,
				temperature: 0.2,
				messages: [{ role: "user", content: "Краткий разбор" }],
			},
			DEFAULT_AGENTROUTER_MODEL,
			true,
		);
		assert.equal(dsPayload.max_tokens, 256);
		assert.equal("temperature" in dsPayload, false);
		assert.deepEqual(dsPayload.stream_options, { include_usage: true });

		const freePayload = buildChatPayload(
			{
				model: "qwen/qwen3.5-flash:free",
				provider: "openrouter",
				max_tokens: 300,
				messages: [{ role: "user", content: "Тест" }],
			},
			DEFAULT_AGENTROUTER_MODEL,
			true,
		);
		assert.equal(freePayload.max_tokens, 300);
		assert.equal("stream_options" in freePayload, false);
	} finally {
		if (prevDeepSeek === undefined) delete process.env.DEEPSEEK_API_KEY;
		else process.env.DEEPSEEK_API_KEY = prevDeepSeek;
		if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
		else process.env.OPENROUTER_API_KEY = prevOpenRouter;
		if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
		else process.env.GROQ_API_KEY = prevGroq;
		if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
		else process.env.GEMINI_API_KEY = prevGemini;
	}
});

test("Neon-18: AgentRouterClient forwards cachedPromptTokens and reasoningTokens to recordUsage", async () => {
	const recorded: RouterRecordUsageInput[] = [];
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		// 1. Non-streaming DeepSeek prompt_cache_hit_tokens + completion_tokens_details.reasoning_tokens
		const nonStreamClient = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-ds-usage-1"],
			recordUsage: async (input) => {
				recorded.push(input);
			},
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						id: "chatcmpl-usage-1",
						object: "chat.completion",
						created: 1728000000,
						model: "deepseek-flash",
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "Осмотр завершён." },
								finish_reason: "stop",
							},
						],
						usage: {
							prompt_tokens: 1000,
							completion_tokens: 250,
							total_tokens: 1250,
							prompt_cache_hit_tokens: 800,
							completion_tokens_details: { reasoning_tokens: 120 },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});

		await nonStreamClient.createChatCompletion({
			model: "deepseek-flash",
			provider: "deepseek",
			baseUrl: "https://api.deepseek.com/v1",
			messages: [{ role: "user", content: "Итог осмотра" }],
		});

		assert.equal(recorded.length, 1);
		assert.equal(recorded[0]?.promptTokens, 1000);
		assert.equal(recorded[0]?.completionTokens, 250);
		assert.equal(recorded[0]?.cachedPromptTokens, 800);
		assert.equal(recorded[0]?.reasoningTokens, 120);

		// 2. Streaming SSE OpenAI-compat cached_tokens + reasoning_tokens + stream_options.include_usage
		let capturedStreamBody: Record<string, unknown> = {};
		const streamClient = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-ds-usage-2"],
			recordUsage: async (input) => {
				recorded.push(input);
			},
			fetchFn: async (_url, init) => {
				capturedStreamBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				const sse = [
					'data: {"id":"chatcmpl-usage-2","model":"deepseek-flash","choices":[{"index":0,"delta":{"content":"Готово."}}]}\n\n',
					'data: {"id":"chatcmpl-usage-2","model":"deepseek-flash","choices":[],"usage":{"prompt_tokens":500,"completion_tokens":80,"total_tokens":580,"prompt_tokens_details":{"cached_tokens":999},"completion_tokens_details":{"reasoning_tokens":30}}}\n\n',
					"data: [DONE]\n\n",
				].join("");
				return new Response(sse, {
					status: 200,
					headers: { "Content-Type": "text/event-stream" },
				});
			},
		});

		await streamClient.createStreamingChatCompletion({
			model: "deepseek-flash",
			provider: "deepseek",
			baseUrl: "https://api.deepseek.com/v1",
			messages: [{ role: "user", content: "Статус" }],
		});

		assert.deepEqual(capturedStreamBody.stream_options, { include_usage: true });
		assert.equal(recorded.length, 2);
		assert.equal(recorded[1]?.cachedPromptTokens, 500, "cachedPromptTokens must be clamped to promptTokens");
		assert.equal(recorded[1]?.reasoningTokens, 30);
	} finally {
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("Neon-18: streamParser suppresses split DSML/tool_call across 4 chunks and preserves pH < 5.5 and < 1 мм", async () => {
	const encoder = new TextEncoder();

	// Case 1: Split `<｜DSML｜` across 4 tiny chunks
	const leakedSse = [
		'data: {"choices":[{"delta":{"content":"Ответ врачу: <"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"｜D"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"SM"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"L｜function_calls><invoke name=\\"bad\\">"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"скрытый хвост"}}]}\n\n',
		"data: [DONE]\n\n",
	].join("");
	const leakedChunks: string[] = [];
	const leakedRes = await readSseStream(
		new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode(leakedSse));
				controller.close();
			},
		}),
		"deepseek-flash",
		{ onChunk: (chunk) => leakedChunks.push(chunk) },
	);
	assert.equal(leakedChunks.join(""), "Ответ врачу: ");
	assert.equal(leakedRes.choices[0]?.message.content, "Ответ врачу:");
	assert.equal(leakedRes.choices[0]?.finish_reason, "MALFORMED_NATIVE_TOOL_CALL");

	// Case 2: Split `<tool_call>` across 4 chunks
	const leakedToolSse = [
		'data: {"choices":[{"delta":{"content":"Начало <to"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"ol_"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"cal"}}]}\n\n',
		'data: {"choices":[{"delta":{"content":"l>{\\"name\\":\\"x\\"}"}}]}\n\n',
		"data: [DONE]\n\n",
	].join("");
	const leakedToolChunks: string[] = [];
	const leakedToolRes = await readSseStream(
		new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode(leakedToolSse));
				controller.close();
			},
		}),
		"qwen/qwen3.5-flash",
		{ onChunk: (chunk) => leakedToolChunks.push(chunk) },
	);
	assert.equal(leakedToolChunks.join(""), "Начало ");
	assert.equal(leakedToolRes.choices[0]?.finish_reason, "MALFORMED_NATIVE_TOOL_CALL");

	// Case 3: Single-character streaming of clinical comparisons must NOT trigger suppression
	const benignText = "При pH < 5.5 и зазоре < 1 мм, 2 < 3.";
	const benignSse =
		Array.from(benignText)
			.map((ch) => `data: ${JSON.stringify({ choices: [{ delta: { content: ch } }] })}\n\n`)
			.join("") + "data: [DONE]\n\n";
	const benignChunks: string[] = [];
	const benignRes = await readSseStream(
		new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode(benignSse));
				controller.close();
			},
		}),
		"deepseek-flash",
		{ onChunk: (chunk) => benignChunks.push(chunk) },
	);
	assert.equal(benignChunks.join(""), benignText);
	assert.equal(benignRes.choices[0]?.message.content, benignText);
	assert.equal(benignRes.choices[0]?.finish_reason, "stop");
});

test("Neon-18: streamParser separates tool_calls with duplicate index:0 and handles missing id/index", async () => {
	const encoder = new TextEncoder();
	const sse = [
		'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","type":"function","function":{"name":"patient_search","arguments":"{\\"q\\":\\"Иванов\\"}"}}]}}]}\n\n',
		'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_b","type":"function","function":{"name":"get_schedule","arguments":"{\\"date\\":"}}]}}]}\n\n',
		'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"2026-12-23\\"}"}}]}}]}\n\n',
		'data: {"choices":[{"delta":{"tool_calls":[{"type":"function","function":{"name":"ping_status","arguments":"{}"}}]}}]}\n\n',
		'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
		"data: [DONE]\n\n",
	].join("");

	const res = await readSseStream(
		new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode(sse));
				controller.close();
			},
		}),
		"ollama-qwen",
		{},
	);

	const calls = res.choices[0]?.message.tool_calls ?? [];
	assert.equal(calls.length, 3);
	assert.equal(calls[0]?.id, "call_a");
	assert.equal(calls[0]?.function.name, "patient_search");
	assert.equal(calls[0]?.function.arguments, '{"q":"Иванов"}');
	assert.equal(calls[1]?.id, "call_b");
	assert.equal(calls[1]?.function.name, "get_schedule");
	assert.equal(calls[1]?.function.arguments, '{"date":"2026-12-23"}');
	assert.ok((calls[2]?.id ?? "").startsWith("call_"));
	assert.equal(calls[2]?.function.name, "ping_status");
	assert.equal(calls[2]?.function.arguments, "{}");
});

test("HTTP 403 Workspace daily budget exceeded: fast-exits remaining keys on same provider, scrubs litellm, skips next call, keeps Modular 402 per-key and other providers isolated", async () => {
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		const seenUrls: string[] = [];
		const mockFetch: typeof fetch = async (url) => {
			const urlStr = typeof url === "string" ? url : url.toString();
			seenUrls.push(urlStr);
			if (urlStr.includes("openrouter.ai")) {
				return new Response(
					JSON.stringify({
						error: {
							message: "litellm.APIError: OpenrouterException - Workspace daily budget of $7000.00 exceeded. key=sk-or-secret-9999",
						},
					}),
					{ status: 403, headers: { "Content-Type": "application/json" } },
				);
			}
			if (urlStr.includes("api.modular.com") && seenUrls.filter((u) => u.includes("api.modular.com")).length === 1) {
				return new Response(
					JSON.stringify({ error: { message: "Key credit exhausted" } }),
					{ status: 402, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					id: "chatcmpl-ok",
					object: "chat.completion",
					created: 1728000000,
					model: "ok-model",
					choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const client = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-or-key-1", "sk-or-key-2", "sk-or-key-3"],
			fetchFn: mockFetch,
		});

		// 1) OpenRouter 403 daily budget exceeded -> 1 HTTP call ONLY (does NOT burn key #2 or #3!)
		await assert.rejects(
			() =>
				client.createChatCompletion({
					provider: "openrouter",
					baseUrl: "https://openrouter.ai/api/v1",
					model: "qwen/qwen3.5-flash",
					messages: [{ role: "user", content: "Тест" }],
				}),
			(err: unknown) => {
				assert.ok(err instanceof AgentRouterProviderBudgetExhaustedError);
				assert.equal(err.status, 403);
				assert.equal(err.code, "provider_budget_exhausted");
				assert.equal(/litellm|openrouterexception|sk-or-secret/i.test(err.message), false);
				return true;
			},
		);
		assert.equal(seenUrls.length, 1, "Must fast-exit after 1st HTTP 403 budget error without probing remaining keys");

		// 2) Second call to same provider skips network completely (0 extra HTTP calls)
		await assert.rejects(
			() =>
				client.createChatCompletion({
					provider: "openrouter",
					baseUrl: "https://openrouter.ai/api/v1",
					model: "qwen/qwen3.5-flash",
					messages: [{ role: "user", content: "Повтор" }],
				}),
			AgentRouterProviderBudgetExhaustedError,
		);
		assert.equal(seenUrls.length, 1, "Provider budget cooldown must short-circuit with 0 HTTP calls");

		// 3) Streaming path also fast-exits and notifies callbacks.onError
		const streamState: { error: Error | null } = { error: null };
		const streamClient = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-or-stream-1", "sk-or-stream-2", "sk-or-stream-3"],
			fetchFn: mockFetch,
		});
		await assert.rejects(
			() =>
				streamClient.createStreamingChatCompletion(
					{
						provider: "openrouter",
						baseUrl: "https://openrouter.ai/api/v1",
						model: "qwen/qwen3.5-flash",
						messages: [{ role: "user", content: "Стрим" }],
					},
					{
						onError: (err) => {
							streamState.error = err;
						},
					},
				),
			AgentRouterProviderBudgetExhaustedError,
		);
		assert.equal(seenUrls.length, 2, "Streaming must fast-exit after 1st HTTP 403 budget error");
		assert.ok(streamState.error instanceof AgentRouterProviderBudgetExhaustedError);

		// 4) Other providers remain unaffected even on same client instance
		const geminiRes = await client.createChatCompletion({
			provider: "gemini",
			baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
			model: "gemini-3.5-flash-lite",
			messages: [{ role: "user", content: "Резерв" }],
		});
		assert.equal(geminiRes.choices[0]?.message.content, "OK");

		// 5) Modular HTTP 402 STILL fails over per-key (NOT confused with workspace 403)
		const modClient = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-mod-o-synth-key-1", "sk-mod-o-synth-key-2"],
			fetchFn: mockFetch,
		});
		const modRes = await modClient.createChatCompletion({
			provider: "modular",
			baseUrl: "https://api.modular.com/v1",
			model: "deepseek/deepseek-v4.1-flash-1214",
			messages: [{ role: "user", content: "Modular" }],
		});
		assert.equal(modRes.choices[0]?.message.content, "OK");
		assert.equal(
			seenUrls.filter((u) => u.includes("api.modular.com")).length,
			2,
			"Modular 402 must fail over from exhausted key #1 to healthy key #2",
		);

		// 6) clearCooldowns() resets provider budget cooldown
		client.clearCooldowns();
		const retriedAfterClear = await assert.rejects(
			() =>
				client.createChatCompletion({
					provider: "openrouter",
					baseUrl: "https://openrouter.ai/api/v1",
					model: "qwen/qwen3.5-flash",
					messages: [{ role: "user", content: "После сброса" }],
				}),
			AgentRouterProviderBudgetExhaustedError,
		);
		assert.equal(retriedAfterClear, undefined);
		assert.equal(
			seenUrls.filter((u) => u.includes("openrouter.ai")).length,
			3,
			"After clearCooldowns(), OpenRouter must be probed again",
		);

		// 7) Negative boundary: unrelated 403 sentences containing "budget" and "exceeded" separately MUST NOT trip budget cooldown
		let allowAttempts = 0;
		const allowClient = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["sk-allow-1", "sk-allow-2"],
			fetchFn: async () => {
				allowAttempts += 1;
				return new Response(
					JSON.stringify({ error: { message: "Workspace budget ok. IP limit exceeded." } }),
					{ status: 403, headers: { "Content-Type": "application/json" } },
				);
			},
		});
		await assert.rejects(
			() =>
				allowClient.createChatCompletion({
					provider: "openrouter",
					baseUrl: "https://openrouter.ai/api/v1",
					model: "qwen/qwen3.5-flash",
					messages: [{ role: "user", content: "Allowlist" }],
				}),
			(err: unknown) => !(err instanceof AgentRouterProviderBudgetExhaustedError),
		);
		assert.equal(allowAttempts, 2, "Non-budget 403 must still rotate through keys instead of fast-exiting");
	} finally {
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
	}
});

test("Timeless manifest runtime: AgentRouterClient, validateGeminiApiKeyLive, and clinicalModelRouter pick up hot manifest updates dynamically", async () => {
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	const prevModelEnv = process.env.AGENTROUTER_MODEL;
	delete process.env.AGENTROUTER_MODEL;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		const seenModels: string[] = [];
		const client = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["AIzaSyRuntimeHotManifest11111"],
			fetchFn: async (_url, init) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
				if (parsed.model) seenModels.push(parsed.model);
				return new Response(
					JSON.stringify({
						id: "chatcmpl-hot-manifest",
						object: "chat.completion",
						created: 1728000000,
						model: parsed.model ?? "unknown",
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "OK" },
								finish_reason: "stop",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		// Default resolves from seed manifest before hot reload
		await client.createChatCompletion({
			messages: [{ role: "user", content: "До обновления" }],
		});
		assert.equal(seenModels[0], resolveDefaultGeminiModel(SEED_MODEL_MANIFEST_V2));

		// Hot-reload manifest with a brand-new Gemini model while deprecating the previous one
		const nextModel = "gemini-9.9-flash-preview";
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 1,
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				clinical_vision: {
					...SEED_MODEL_MANIFEST_V2.slots.clinical_vision,
					models: [nextModel, ...SEED_MODEL_MANIFEST_V2.slots.clinical_vision.models],
					deprecatedModels: ["gemini-3.6-flash"],
				},
			},
		});

		// Existing client instance picks up the hot-reloaded model with zero reconstruction
		await client.createChatCompletion({
			messages: [{ role: "user", content: "После обновления" }],
		});
		assert.equal(seenModels[1], nextModel);

		// validateGeminiApiKeyLive default targetModel follows active manifest
		const probe = await validateGeminiApiKeyLive(
			"AIzaSyProbeHotManifest22222",
			async (_url, init) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
				if (parsed.model) seenModels.push(parsed.model);
				return new Response(JSON.stringify({ choices: [{ message: { content: "pong" } }] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		);
		assert.equal(probe.valid, true);
		assert.equal(probe.model, nextModel);
		assert.equal(seenModels[2], nextModel);

		// clinicalModelRouter BYOK Gemini fallback follows active manifest
		const routed = routeClinicalTask({
			messages: [{ role: "user", content: "Осмотр" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "gemini",
			byokApiKey: "AIzaSyByokHotManifest33333",
		});
		assert.equal(routed.model, nextModel);
	} finally {
		resetModelManifestV2Cache();
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
		if (prevModelEnv === undefined) delete process.env.AGENTROUTER_MODEL;
		else process.env.AGENTROUTER_MODEL = prevModelEnv;
	}
});

test("Timeless manifest runtime: isGeminiModel, getActiveSupportedGeminiModels, and deprecated defaults stay synced on hot-swap", async () => {
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	const prevModelEnv = process.env.AGENTROUTER_MODEL;
	delete process.env.AGENTROUTER_MODEL;
	process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	try {
		assert.equal(DEFAULT_AGENTROUTER_MODEL, SEED_MODEL_MANIFEST_V2.providerDefaults?.agentrouter);
		assert.equal(DEFAULT_GEMINI_MODEL, SEED_MODEL_MANIFEST_V2.providerDefaults?.gemini);

		const customAlias = "aurora-dental-v9";
		assert.equal(isGeminiModel(customAlias), false);
		assert.equal(getActiveSupportedGeminiModels().includes(customAlias), false);
		// Heterogeneous vision slots carry non-Gemini models; they MUST stay false
		assert.equal(isGeminiModel("gpt-6.2-sol"), false);
		assert.equal(isGeminiModel("qwen2.5-vl:7b"), false);
		// Cloptima-routed Gemini models remain recognized as Gemini thinking models
		assert.equal(isGeminiModel("gemini-4-argon"), true);
		assert.equal(isGeminiThinkingModel("gemini-4-argon"), true);

		const sentModels: string[] = [];
		const client = new AgentRouterClient({
			...unitGuardOptions(),
			apiKeys: ["AIzaSyAliasHotSwap11111"],
			fetchFn: async (_url, init) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
				if (parsed.model) sentModels.push(parsed.model);
				return new Response(
					JSON.stringify({
						id: "chatcmpl-alias-swap",
						object: "chat.completion",
						created: 1728000000,
						model: parsed.model ?? "unknown",
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "OK" },
								finish_reason: "stop",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		// Hot-swap a non-"gemini"-named model routed via modelProviders + providerDefaults
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 1,
			providerDefaults: {
				...SEED_MODEL_MANIFEST_V2.providerDefaults,
				gemini: customAlias,
			},
			modelProviders: {
				...SEED_MODEL_MANIFEST_V2.modelProviders,
				[customAlias]: "gemini",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				clinical_vision: {
					...SEED_MODEL_MANIFEST_V2.slots.clinical_vision,
					models: [customAlias, ...SEED_MODEL_MANIFEST_V2.slots.clinical_vision.models],
					deprecatedModels: ["gemini-3.6-flash"],
				},
			},
		});

		assert.equal(isGeminiModel(customAlias), true);
		assert.equal(isGeminiThinkingModel(customAlias), true);
		assert.equal(getActiveSupportedGeminiModels().includes(customAlias), true);
		assert.equal(getActiveSupportedGeminiModels().includes("gemini-3.6-flash"), false);
		assert.equal(resolveDefaultGeminiModel(), customAlias);

		await client.createChatCompletion({
			messages: [{ role: "user", content: "Проверка алиаса" }],
		});
		assert.equal(sentModels[0], customAlias);

		// Custom manifest passed directly to resolveDefaultGeminiModel must evaluate isGeminiThinkingModel against that manifest
		const customInlineManifest = {
			...SEED_MODEL_MANIFEST_V2,
			modelProviders: {
				...SEED_MODEL_MANIFEST_V2.modelProviders,
				"inline-zenith-x1": "google",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				clinical_vision: {
					...SEED_MODEL_MANIFEST_V2.slots.clinical_vision,
					models: ["inline-zenith-x1"],
				},
			},
		};
		assert.equal(resolveDefaultGeminiModel(customInlineManifest), "inline-zenith-x1");

		// Hot-swap remapping alias to another non-proxy provider flips isGeminiModel back to false immediately
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 2,
			modelProviders: {
				...SEED_MODEL_MANIFEST_V2.modelProviders,
				[customAlias]: "openai",
			},
		});
		assert.equal(isGeminiModel(customAlias), false);
		assert.equal(getActiveSupportedGeminiModels().includes(customAlias), false);

		// Hot-swap fictional future Gemini model "gemini-99-live" -> picked up live without restart
		const futureLiveModel = "gemini-99-live";
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 3,
			providerDefaults: {
				...SEED_MODEL_MANIFEST_V2.providerDefaults,
				gemini: futureLiveModel,
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				clinical_vision: {
					...SEED_MODEL_MANIFEST_V2.slots.clinical_vision,
					models: [futureLiveModel, ...SEED_MODEL_MANIFEST_V2.slots.clinical_vision.models],
				},
			},
		});
		assert.equal(isGeminiModel(futureLiveModel), true);
		assert.equal(isGeminiThinkingModel(futureLiveModel), true);
		assert.equal(getActiveSupportedGeminiModels().includes(futureLiveModel), true);
		assert.equal(resolveDefaultGeminiModel(), futureLiveModel);
		await client.createChatCompletion({
			messages: [{ role: "user", content: "Проверка будущей модели" }],
		});
		assert.equal(sentModels[1], futureLiveModel);
	} finally {
		resetModelManifestV2Cache();
		if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
		if (prevModelEnv === undefined) delete process.env.AGENTROUTER_MODEL;
		else process.env.AGENTROUTER_MODEL = prevModelEnv;
	}
});
