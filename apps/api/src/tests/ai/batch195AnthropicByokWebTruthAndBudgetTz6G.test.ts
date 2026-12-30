/**
 * batch195AnthropicByokWebTruthAndBudgetTz6G.test.ts
 *
 * Official Anthropic documentation references (verified via web search):
 * - OpenAI SDK compatibility layer (`POST https://api.anthropic.com/v1/chat/completions`,
 *   `Authorization: Bearer <key>`, `stream_options.include_usage` supported, `strict` ignored,
 *   `response_format` rejects `text`/`json_object` with HTTP 400, newer models reject
 *   `temperature < 1` or `top_p !== 0.99` or both together with HTTP 400,
 *   `frequency_penalty`/`presence_penalty` ignored):
 *   https://platform.claude.com/docs/en/api/openai-sdk
 * - Native Messages API (`POST https://api.anthropic.com/v1/messages`, `x-api-key`,
 *   `anthropic-version`, error envelopes `400 invalid_request_error`,
 *   `401 authentication_error`, `529 overloaded_error`):
 *   https://platform.claude.com/docs/en/api/messages
 * - API versioning (`anthropic-version: 2023-06-01` remains supported; latest `2026-10-21`):
 *   https://platform.claude.com/docs/en/api/versioning
 *
 * Coverage:
 * 1. `validateUniversalApiKeyLive("anthropic", ...)` follows documented Messages API
 *    (`POST /v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`, trimmed key,
 *    bare-origin normalization, masked error body on 401/529, network-error masking).
 * 2. `AgentRouterClient` Anthropic BYOK non-streaming & streaming follow documented
 *    OpenAI-SDK compatibility (`POST https://api.anthropic.com/v1/chat/completions`,
 *    `Authorization: Bearer <trimmedKey>`, no `anthropic-version`, no `x-goog-api-key`,
 *    bare-origin normalization, `stream_options: { include_usage: true }`, usage capture,
 *    tool_calls without `strict: true`, HTTP 401/400/529 error handling without key leak).
 * 3. `buildChatPayload` enforces Anthropic OpenAI-compat safety (no default `temperature: 0.2`,
 *    never sends `temperature` + `top_p` together, omits `frequency_penalty`/`presence_penalty`,
 *    omits `response_format` `"json_object"`/`"text"`, omits `tools[].function.strict`).
 * 4. `routeClinicalTask` resolves Anthropic BYOK default & bare-origin normalized `baseUrl`.
 * 5. `generateStatutoryEstimateA4Html` formats `budget.createdAt` in `options.clinicTimezone`
 *    across UTC, `Europe/Moscow`, `Europe/Samara`, and `Asia/Vladivostok` midnight boundaries.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AgentRouterClient } from "../../ai/router/agentRouterCore.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import {
	ANTHROPIC_API_VERSION,
	buildChatPayload,
	DEFAULT_ANTHROPIC_BASE_URL,
	isAnthropicOpenAiCompatEndpoint,
	normalizeAnthropicBaseUrl,
	supportsStreamIncludeUsage,
	supportsStrictToolCalling,
	validateUniversalApiKeyLive,
} from "../../ai/router/modelAdapters.js";
import type { AgentRouterClientConfig, RouterRecordUsageInput } from "../../ai/router/routerTypes.js";
import { AiPrivacySession } from "../../ai/privacy/index.js";
import {
	generateStatutoryEstimateA4Html,
	type TreatmentBudgetRecord,
} from "../../../../../packages/shared/src/finance/treatmentBudgetEngine.js";

const SYNTH_ANTHROPIC_KEY = "sk-ant-api03-SYNTHETIC-TEST-KEY-987654";

function makeUnitGuardOptions(
	recordedUsage?: RouterRecordUsageInput[],
): Pick<AgentRouterClientConfig, "prepareGuard" | "recordUsage" | "releaseReservation"> {
	return {
		prepareGuard: async (input) => ({
			organizationId: input.organizationId ?? "00000000-0000-4000-8000-0000000b1951",
			userId: input.userId ?? null,
			feature: input.feature ?? "batch195_unit",
			provider: input.provider ?? "anthropic",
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
		recordUsage: async (input) => {
			recordedUsage?.push(input);
		},
		releaseReservation: async () => {},
	};
}

function makeBudgetFixture(createdAtIso: string): TreatmentBudgetRecord {
	return {
		id: "00000000-0000-4000-8000-0000000b1952",
		clinicId: "00000000-0000-4000-8000-0000000b1951",
		patientId: "00000000-0000-4000-8000-0000000b1953",
		budgetNumber: "SM-2026-195",
		version: 1,
		title: "Тестовый план лечения",
		status: "proposed",
		clinic: {
			name: "Тестовая клиника",
			legalName: "ООО Тестовая клиника",
			inn: "7701234567",
			ogrn: "1027700000000",
			address: "г. Москва, ул. Тестовая, д. 1",
			phone: "+7 495 000-00-00",
			licenseInfo: "ЛО-TEST-195",
		},
		patient: {
			fullName: "Тестов Иван Иванович",
			cardNumber: "MK-195",
		},
		attendingDoctor: {
			fullName: "Врач Тестовый",
			specialty: "Врач-стоматолог",
		},
		stages: [
			{
				id: "00000000-0000-4000-8000-0000000b1954",
				stageNumber: 1,
				category: "therapeutic",
				title: "Терапия",
				status: "proposed",
				items: [
					{
						id: "00000000-0000-4000-8000-0000000b1955",
						name: "Профессиональная гигиена",
						toothNumber: null,
						surfaces: [],
						quantity: 1,
						unitPriceKopecks: 500000,
						discountPercent: 0,
						discountKopecks: 0,
						totalPriceKopecks: 500000,
					},
				],
				subtotalKopecks: 500000,
				discountKopecks: 0,
				totalPriceKopecks: 500000,
				paymentType: "stage_prepay",
			},
		],
		paymentType: "stage_prepay",
		globalDiscountType: "none",
		globalDiscountValue: 0,
		subtotalKopecks: 500000,
		totalDiscountKopecks: 0,
		grandTotalKopecks: 500000,
		createdAt: createdAtIso,
	};
}

describe("Batch195 — Anthropic BYOK WebTruth Protocol & Budget A4 Timezone (6G)", () => {
	it("1. normalizeAnthropicBaseUrl and validateUniversalApiKeyLive match documented /v1/messages contract", async () => {
		assert.equal(normalizeAnthropicBaseUrl(undefined), DEFAULT_ANTHROPIC_BASE_URL);
		assert.equal(normalizeAnthropicBaseUrl("https://api.anthropic.com"), DEFAULT_ANTHROPIC_BASE_URL);
		assert.equal(normalizeAnthropicBaseUrl("https://api.anthropic.com/"), DEFAULT_ANTHROPIC_BASE_URL);
		assert.equal(normalizeAnthropicBaseUrl("https://API.ANTHROPIC.COM/"), DEFAULT_ANTHROPIC_BASE_URL);
		assert.equal(
			normalizeAnthropicBaseUrl("https://api.anthropic.com/v1/"),
			DEFAULT_ANTHROPIC_BASE_URL,
		);
		assert.equal(
			normalizeAnthropicBaseUrl("https://gateway.example/anthropic/"),
			"https://gateway.example/anthropic",
		);

		let capturedUrl = "";
		let capturedMethod = "";
		let capturedHeaders = new Headers();
		let capturedBody: Record<string, unknown> = {};

		const okRes = await validateUniversalApiKeyLive(
			"anthropic",
			`  ${SYNTH_ANTHROPIC_KEY}  `,
			"synth-messages-model",
			"https://api.anthropic.com/",
			async (url, init) => {
				capturedUrl = String(url);
				capturedMethod = init?.method ?? "GET";
				capturedHeaders = new Headers(init?.headers);
				capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				return new Response(
					JSON.stringify({
						id: "msg_synth_1",
						type: "message",
						role: "assistant",
						model: "synth-messages-model",
						content: [{ type: "text", text: "pong" }],
						stop_reason: "end_turn",
						usage: { input_tokens: 1, output_tokens: 1 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		);

		assert.equal(okRes.valid, true);
		assert.equal(okRes.provider, "anthropic");
		assert.equal(okRes.baseUrl, DEFAULT_ANTHROPIC_BASE_URL);
		assert.equal(capturedUrl, "https://api.anthropic.com/v1/messages");
		assert.equal(capturedMethod, "POST");
		assert.equal(capturedHeaders.get("x-api-key"), SYNTH_ANTHROPIC_KEY);
		assert.equal(capturedHeaders.get("anthropic-version"), ANTHROPIC_API_VERSION);
		assert.equal(capturedHeaders.get("content-type"), "application/json");
		assert.equal(capturedHeaders.get("authorization"), null);
		assert.equal(capturedBody.model, "synth-messages-model");
		assert.equal(capturedBody.max_tokens, 1);
		assert.deepEqual(capturedBody.messages, [{ role: "user", content: "ping" }]);

		// Documented 401 authentication_error must mask echoed secret key
		const authErrRes = await validateUniversalApiKeyLive(
			"anthropic",
			SYNTH_ANTHROPIC_KEY,
			"synth-messages-model",
			undefined,
			async () =>
				new Response(
					JSON.stringify({
						type: "error",
						error: {
							type: "authentication_error",
							message: `invalid x-api-key ${SYNTH_ANTHROPIC_KEY}`,
						},
					}),
					{ status: 401, headers: { "Content-Type": "application/json" } },
				),
		);
		assert.equal(authErrRes.valid, false);
		assert.ok(authErrRes.error?.startsWith("HTTP 401:"));
		assert.equal(authErrRes.error?.includes(SYNTH_ANTHROPIC_KEY), false);

		// Documented 529 overloaded_error
		const overloadedRes = await validateUniversalApiKeyLive(
			"anthropic",
			SYNTH_ANTHROPIC_KEY,
			"synth-messages-model",
			undefined,
			async () =>
				new Response(
					JSON.stringify({
						type: "error",
						error: { type: "overloaded_error", message: "Overloaded" },
					}),
					{ status: 529, headers: { "Content-Type": "application/json" } },
				),
		);
		assert.equal(overloadedRes.valid, false);
		assert.ok(overloadedRes.error?.startsWith("HTTP 529:"));

		// Thrown network error containing key must be masked
		const netErrRes = await validateUniversalApiKeyLive(
			"anthropic",
			SYNTH_ANTHROPIC_KEY,
			"synth-messages-model",
			undefined,
			async () => {
				throw new Error(`connect failed with key=${SYNTH_ANTHROPIC_KEY}`);
			},
		);
		assert.equal(netErrRes.valid, false);
		assert.equal(netErrRes.error?.includes(SYNTH_ANTHROPIC_KEY), false);
	});

	it("2. AgentRouterClient Anthropic BYOK non-stream & stream follow /v1/chat/completions OpenAI-SDK compat contract", async () => {
		const recorded: RouterRecordUsageInput[] = [];
		let capturedUrl = "";
		let capturedHeaders = new Headers();
		let capturedBody: Record<string, unknown> = {};

		const client = new AgentRouterClient({
			...makeUnitGuardOptions(recorded),
			apiKeys: ["sk-server-pool-unused"],
			fetchFn: async (url, init) => {
				capturedUrl = String(url);
				capturedHeaders = new Headers(init?.headers);
				capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				return new Response(
					JSON.stringify({
						id: "chatcmpl_synth_ant_1",
						object: "chat.completion",
						created: 1798630000,
						model: "synth-compat-model",
						choices: [
							{
								index: 0,
								message: {
									role: "assistant",
									content: "Готово.",
									tool_calls: [
										{
											id: "toolu_synth_1",
											type: "function",
											function: { name: "find_patient", arguments: '{"q":"Иванов"}' },
										},
									],
								},
								finish_reason: "tool_calls",
							},
						],
						usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const res = await client.createChatCompletion({
			provider: "anthropic",
			model: "synth-compat-model",
			apiKey: `  ${SYNTH_ANTHROPIC_KEY}  `,
			baseUrl: "https://api.anthropic.com/",
			response_format: { type: "json_object" },
			frequency_penalty: 0.3,
			presence_penalty: 0.2,
			tools: [
				{
					type: "function",
					function: {
						name: "find_patient",
						description: "Поиск пациента",
						parameters: { type: "object", properties: { q: { type: "string" } } },
						strict: true,
					},
				},
			],
			messages: [{ role: "user", content: "Найди пациента" }],
		});

		assert.equal(capturedUrl, "https://api.anthropic.com/v1/chat/completions");
		assert.equal(capturedHeaders.get("authorization"), `Bearer ${SYNTH_ANTHROPIC_KEY}`);
		assert.equal(capturedHeaders.get("anthropic-version"), null);
		assert.equal(capturedHeaders.get("x-goog-api-key"), null);
		assert.equal(capturedHeaders.get("x-api-key"), null);
		assert.equal("temperature" in capturedBody, false);
		assert.equal("top_p" in capturedBody, false);
		assert.equal("frequency_penalty" in capturedBody, false);
		assert.equal("presence_penalty" in capturedBody, false);
		assert.equal("response_format" in capturedBody, false);
		const tools = capturedBody.tools as Array<{ function: Record<string, unknown> }>;
		assert.equal(tools.length, 1);
		assert.equal("strict" in (tools[0]?.function ?? {}), false);
		assert.equal(res.choices[0]?.message.tool_calls?.[0]?.id, "toolu_synth_1");
		assert.equal(recorded.length, 1);
		assert.equal(recorded[0]?.promptTokens, 40);
		assert.equal(recorded[0]?.completionTokens, 12);

		// Streaming path: stream_options.include_usage is supported on api.anthropic.com/v1/chat/completions
		let streamUrl = "";
		let streamHeaders = new Headers();
		let streamBody: Record<string, unknown> = {};
		const streamClient = new AgentRouterClient({
			...makeUnitGuardOptions(recorded),
			apiKeys: ["sk-server-pool-unused"],
			fetchFn: async (url, init) => {
				streamUrl = String(url);
				streamHeaders = new Headers(init?.headers);
				streamBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				const sse = [
					'data: {"id":"chatcmpl_synth_ant_s","model":"synth-compat-model","choices":[{"index":0,"delta":{"content":"Ответ "}}]}',
					"",
					'data: {"id":"chatcmpl_synth_ant_s","model":"synth-compat-model","choices":[{"index":0,"delta":{"content":"готов."},"finish_reason":"stop"}]}',
					"",
					'data: {"id":"chatcmpl_synth_ant_s","model":"synth-compat-model","choices":[],"usage":{"prompt_tokens":30,"completion_tokens":8,"total_tokens":38}}',
					"",
					"data: [DONE]",
					"",
				].join("\n");
				return new Response(sse, {
					status: 200,
					headers: { "Content-Type": "text/event-stream" },
				});
			},
		});

		const chunks: string[] = [];
		const streamRes = await streamClient.createStreamingChatCompletion(
			{
				provider: "anthropic",
				model: "synth-compat-model",
				apiKey: ` ${SYNTH_ANTHROPIC_KEY} `,
				baseUrl: "https://api.anthropic.com",
				response_format: { type: "text" },
				messages: [{ role: "user", content: "Привет" }],
			},
			{ onChunk: (c) => chunks.push(c) },
		);

		assert.equal(streamUrl, "https://api.anthropic.com/v1/chat/completions");
		assert.equal(streamHeaders.get("authorization"), `Bearer ${SYNTH_ANTHROPIC_KEY}`);
		assert.equal(streamHeaders.get("accept"), "text/event-stream");
		assert.equal(streamHeaders.get("anthropic-version"), null);
		assert.deepEqual(streamBody.stream_options, { include_usage: true });
		assert.equal("response_format" in streamBody, false);
		assert.equal("temperature" in streamBody, false);
		assert.equal(chunks.join(""), "Ответ готов.");
		assert.equal(streamRes.choices[0]?.message.content, "Ответ готов.");
		assert.equal(recorded.length, 2);
		assert.equal(recorded[1]?.promptTokens, 30);
		assert.equal(recorded[1]?.completionTokens, 8);

		// Documented HTTP 400 invalid_request_error / 529 overloaded_error mask key and never poison pool
		const poolHealthBefore = client.getKeyHealthSnapshot();
		const errClient = new AgentRouterClient({
			...makeUnitGuardOptions(),
			apiKeys: ["sk-server-pool-healthy-12345"],
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						type: "error",
						error: {
							type: "invalid_request_error",
							message: `Rejected for key ${SYNTH_ANTHROPIC_KEY}`,
						},
					}),
					{ status: 400, headers: { "Content-Type": "application/json" } },
				),
		});
		await assert.rejects(
			() =>
				errClient.createChatCompletion({
					provider: "anthropic",
					model: "synth-compat-model",
					apiKey: SYNTH_ANTHROPIC_KEY,
					messages: [{ role: "user", content: "Bad" }],
				}),
			(err: unknown) => {
				assert.ok(err instanceof Error);
				assert.ok(err.message.includes("HTTP 400"));
				assert.equal(err.message.includes(SYNTH_ANTHROPIC_KEY), false);
				return true;
			},
		);

		const overloadedClient = new AgentRouterClient({
			...makeUnitGuardOptions(),
			apiKeys: ["sk-server-pool-healthy-12345"],
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						type: "error",
						error: { type: "overloaded_error", message: "Overloaded" },
					}),
					{ status: 529, headers: { "Content-Type": "application/json" } },
				),
		});
		await assert.rejects(
			() =>
				overloadedClient.createChatCompletion({
					provider: "anthropic",
					model: "synth-compat-model",
					apiKey: SYNTH_ANTHROPIC_KEY,
					messages: [{ role: "user", content: "Load" }],
				}),
			(err: unknown) => err instanceof Error && err.message.includes("HTTP 529"),
		);
		assert.equal(overloadedClient.getKeyHealthSnapshot()[0]?.failures, 0);
		assert.equal(poolHealthBefore.length, 1);
	});

	it("3. buildChatPayload, supportsStreamIncludeUsage, supportsStrictToolCalling, and routeClinicalTask enforce Anthropic compat invariants", () => {
		assert.equal(isAnthropicOpenAiCompatEndpoint("anthropic", undefined), true);
		assert.equal(
			isAnthropicOpenAiCompatEndpoint("custom", "https://api.anthropic.com/v1"),
			true,
		);
		assert.equal(isAnthropicOpenAiCompatEndpoint("openai", "https://api.openai.com/v1"), false);

		assert.equal(
			supportsStreamIncludeUsage("synth-model", "anthropic", "https://api.anthropic.com/v1"),
			true,
		);
		assert.equal(
			supportsStreamIncludeUsage("synth-model", "custom", "https://api.anthropic.com/v1"),
			true,
		);
		assert.equal(
			supportsStrictToolCalling("synth-model", "anthropic", "https://api.anthropic.com/v1"),
			false,
		);
		assert.equal(
			supportsStrictToolCalling("gpt-4o", "openai", "https://api.anthropic.com/v1"),
			false,
		);

		// Neither temperature nor top_p set -> both omitted
		const defaultPayload = buildChatPayload(
			{
				provider: "anthropic",
				model: "synth-model",
				messages: [{ role: "user", content: "Hi" }],
			},
			"fallback-model",
			true,
		);
		assert.equal("temperature" in defaultPayload, false);
		assert.equal("top_p" in defaultPayload, false);
		assert.deepEqual(defaultPayload.stream_options, { include_usage: true });

		// Both temperature AND top_p set -> keep temperature, drop top_p (avoids HTTP 400)
		const bothPayload = buildChatPayload(
			{
				provider: "anthropic",
				model: "synth-model",
				temperature: 1,
				top_p: 0.9,
				messages: [{ role: "user", content: "Hi" }],
			},
			"fallback-model",
			false,
		);
		assert.equal(bothPayload.temperature, 1);
		assert.equal("top_p" in bothPayload, false);

		// Only top_p set -> keep top_p, do not inject default temperature: 0.2
		const topPOnlyPayload = buildChatPayload(
			{
				provider: "anthropic",
				model: "synth-model",
				top_p: 0.99,
				messages: [{ role: "user", content: "Hi" }],
			},
			"fallback-model",
			false,
		);
		assert.equal(topPOnlyPayload.top_p, 0.99);
		assert.equal("temperature" in topPOnlyPayload, false);

		// routeClinicalTask normalizes bare origin & populates default baseUrl
		const routedDefault = routeClinicalTask({
			messages: [{ role: "user", content: "Тест" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "anthropic",
			byokApiKey: SYNTH_ANTHROPIC_KEY,
		});
		assert.equal(routedDefault.baseUrl, DEFAULT_ANTHROPIC_BASE_URL);

		const routedBare = routeClinicalTask({
			messages: [{ role: "user", content: "Тест" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "anthropic",
			byokApiKey: SYNTH_ANTHROPIC_KEY,
			byokBaseUrl: "https://api.anthropic.com/",
		});
		assert.equal(routedBare.baseUrl, DEFAULT_ANTHROPIC_BASE_URL);
	});

	it("4. generateStatutoryEstimateA4Html honors clinicTimezone across midnight & year boundaries", () => {
		// 2026-12-31T21:30:00Z -> UTC: 2026-12-31, Moscow (+3)/Samara (+4)/Vladivostok (+10): 2027-01-01
		const lateUtc = makeBudgetFixture("2026-12-31T21:30:00.000Z");
		assert.ok(
			generateStatutoryEstimateA4Html(lateUtc, { clinicTimezone: "UTC" }).includes(
				"№ SM-2026-195 от 2026-12-31 г.",
			),
		);
		assert.ok(
			generateStatutoryEstimateA4Html(lateUtc).includes("№ SM-2026-195 от 2027-01-01 г."),
			"Default fallback must remain Europe/Moscow for backward compatibility",
		);
		assert.ok(
			generateStatutoryEstimateA4Html(lateUtc, { clinicTimezone: "Europe/Samara" }).includes(
				"№ SM-2026-195 от 2027-01-01 г.",
			),
		);
		assert.ok(
			generateStatutoryEstimateA4Html(lateUtc, { clinicTimezone: "Asia/Vladivostok" }).includes(
				"№ SM-2026-195 от 2027-01-01 г.",
			),
		);

		// 2026-12-31T20:30:00Z -> Moscow: 2026-12-31 23:30, Samara: 2027-01-01 00:30, Vladivostok: 2027-01-01 06:30
		const mskVsSamara = makeBudgetFixture("2026-12-31T20:30:00.000Z");
		assert.ok(
			generateStatutoryEstimateA4Html(mskVsSamara, { clinicTimezone: "Europe/Moscow" }).includes(
				"№ SM-2026-195 от 2026-12-31 г.",
			),
		);
		assert.ok(
			generateStatutoryEstimateA4Html(mskVsSamara, { clinicTimezone: "Europe/Samara" }).includes(
				"№ SM-2026-195 от 2027-01-01 г.",
			),
		);
		assert.ok(
			generateStatutoryEstimateA4Html(mskVsSamara, { clinicTimezone: "Asia/Vladivostok" }).includes(
				"№ SM-2026-195 от 2027-01-01 г.",
			),
		);

		// 2026-12-31T14:30:00Z -> Moscow: 2026-12-31 17:30, Samara: 2026-12-31 18:30, Vladivostok: 2027-01-01 00:30
		const vladivostokBoundary = makeBudgetFixture("2026-12-31T14:30:00.000Z");
		assert.ok(
			generateStatutoryEstimateA4Html(vladivostokBoundary, {
				clinicTimezone: "Europe/Moscow",
			}).includes("№ SM-2026-195 от 2026-12-31 г."),
		);
		assert.ok(
			generateStatutoryEstimateA4Html(vladivostokBoundary, {
				clinicTimezone: "Europe/Samara",
			}).includes("№ SM-2026-195 от 2026-12-31 г."),
		);
		assert.ok(
			generateStatutoryEstimateA4Html(vladivostokBoundary, {
				clinicTimezone: "Asia/Vladivostok",
			}).includes("№ SM-2026-195 от 2027-01-01 г."),
		);

		// Invalid timezone safely falls back to Europe/Moscow via resolveClinicTimeZone SSOT
		assert.ok(
			generateStatutoryEstimateA4Html(lateUtc, { clinicTimezone: "MSK+9" }).includes(
				"№ SM-2026-195 от 2027-01-01 г.",
			),
		);
	});
});
