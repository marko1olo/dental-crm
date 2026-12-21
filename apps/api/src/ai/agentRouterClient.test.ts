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
	DEFAULT_AGENTROUTER_KEYS,
	DEFAULT_AGENTROUTER_BASE_URL,
	DEFAULT_AGENTROUTER_MODEL,
	DEFAULT_CLINICAL_TEMPERATURE,
	MIN_REASONING_MAX_TOKENS,
} from "./agentRouterClient.js";
import { AiPrivacySession } from "./privacy/index.js";
import type { AgentRouterClientConfig } from "./router/routerTypes.js";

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

		// Case 1: Default call without explicit temperature / max_tokens
		const res = await client.createChatCompletion({
			messages: [{ role: "user", content: "Привет" }],
		});

		assert.equal(res.choices[0]?.message.content, "Клинический диагноз подтверждён.");
		assert.equal(capturedAuth, "Bearer sk-key-test-abcde");
		assert.equal(capturedBody.temperature, DEFAULT_CLINICAL_TEMPERATURE);
		assert.equal(capturedBody.max_tokens, MIN_REASONING_MAX_TOKENS);
		assert.equal(capturedBody.model, DEFAULT_AGENTROUTER_MODEL);

		// Case 2: Attempting low max_tokens (e.g. 500) gets raised to MIN_REASONING_MAX_TOKENS (4096)
		await client.createChatCompletion({
			messages: [{ role: "user", content: "Короткий ответ" }],
			max_tokens: 500,
			temperature: 0.1,
		});

		assert.equal(capturedBody.max_tokens, MIN_REASONING_MAX_TOKENS);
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
