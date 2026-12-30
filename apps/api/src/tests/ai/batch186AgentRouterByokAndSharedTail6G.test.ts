/**
 * batch186AgentRouterByokAndSharedTail6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch186:
 * 1. P0 BYOK key leak guard in `AgentRouterClient` (`agentRouterCore.ts`) for BOTH
 *    non-streaming (`createChatCompletion`) and streaming (`createStreamingChatCompletion`):
 *    - Unknown/future providers with BYOK `apiKey` and missing/whitespace `baseUrl`
 *      fail closed with 0 `fetch` calls and 0 `prepareGuard` calls (never falling back
 *      to `agentrouter.org` or hijacking into Google Gemini via model name).
 *    - Known providers (`openai`, `openrouter`, `deepseek`, `groq`, `gemini`, `anthropic`)
 *      resolve to their canonical endpoints (no `agentrouter.org` leak), bare
 *      `https://openrouter.ai/` normalizes to `https://openrouter.ai/api/v1`,
 *      and `provider: "gemini"` keeps `x-goog-api-key` for native Gemini models while
 *      preventing Cloptima hijacking on manifest-aliased Gemini models.
 *    - Explicit `baseUrl` works for future BYOK providers; server-managed calls without
 *      `apiKey` remain unaffected (`batch163` parity).
 * 2. SSOT dedup of `modelCapabilitiesEntrySchema` in `modelManifestV2.ts`:
 *    - Reuses `ModelCapabilitiesEntrySchema` from `@dental/shared/ai` with `.strict()`
 *      and preserves `modelManifestV2Schema` validation and capability lookup.
 * 3. `treatmentBudgetEngine.ts` `calculateInstallmentSchedule`:
 *    - Eliminates silent `2026` default in `addDaysYmdUtc` and rejects invalid/non-existent
 *      calendar dates with `RangeError` while handling year boundaries and leap years cleanly.
 * 4. WCAG-safe `#0f766e` (zero `#0d9488`) in the 4 remaining `packages/shared/src/` files.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { ModelCapabilitiesEntrySchema } from "@dental/shared/ai";
import {
	AgentRouterClient,
} from "../../ai/router/agentRouterCore.js";
import type { AgentRouterClientConfig } from "../../ai/router/routerTypes.js";
import {
	modelCapabilitiesEntrySchema,
	modelManifestV2Schema,
	resolveModelForbidsTemperatureFromManifest,
	SEED_MODEL_MANIFEST_V2,
} from "../../ai/modelManifestV2.js";
import { AiPrivacySession } from "../../ai/privacy/index.js";
import { calculateInstallmentSchedule } from "../../../../../packages/shared/src/finance/treatmentBudgetEngine.js";
import {
	CANONICAL_STAMP_MATRIX,
	PATHOLOGY_STAMPS,
} from "../../../../../packages/shared/src/clinical/dentalFormulaStates.js";
import { EXECUTIVE_DEPARTMENT_DEFINITIONS } from "../../../../../packages/shared/src/analytics/executiveModules/executiveDepartmentDefinitions.js";
import { SHOWCASE_DOCTORS } from "../../../../../packages/shared/src/demo/showcaseSeedData.js";
import { calculateFefoStatus } from "../../../../../packages/shared/src/warehouse/warehouseAcceptance.js";

const EXPECTED_BASE_URL_ERROR =
	"Укажите адрес сервера (Base URL) для выбранного провайдера";

function makeUnitGuardOptions(counters?: { prepareGuard: number }): Pick<
	AgentRouterClientConfig,
	"prepareGuard" | "recordUsage" | "releaseReservation"
> {
	return {
		prepareGuard: async (input) => {
			if (counters) counters.prepareGuard += 1;
			return {
				organizationId: input.organizationId ?? "00000000-0000-4000-8000-0000000b1861",
				userId: input.userId ?? null,
				feature: input.feature ?? "batch186_unit",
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
			};
		},
		recordUsage: async () => {},
		releaseReservation: async () => {},
	};
}

function makeOkChatFetch(captured: {
	urls: string[];
	headers: Headers[];
	bodies: string[];
}): typeof fetch {
	return async (url, init) => {
		captured.urls.push(String(url));
		captured.headers.push(new Headers(init?.headers));
		captured.bodies.push(typeof init?.body === "string" ? init.body : "");
		return new Response(
			JSON.stringify({
				id: "chatcmpl-b186",
				object: "chat.completion",
				created: 1798630000,
				model: "synth-model",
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
	};
}

function makeOkSseFetch(captured: {
	urls: string[];
	headers: Headers[];
}): typeof fetch {
	return async (url, init) => {
		captured.urls.push(String(url));
		captured.headers.push(new Headers(init?.headers));
		const sse = [
			'data: {"id":"chatcmpl-b186-s","model":"synth-model","choices":[{"index":0,"delta":{"content":"OK"}}]}',
			"",
			"data: [DONE]",
			"",
		].join("\n");
		return new Response(sse, {
			status: 200,
			headers: { "Content-Type": "text/event-stream" },
		});
	};
}

function computeWcagContrast(fgHex: string, bgHex: string): number {
	const relLum = (hex: string): number => {
		const raw = hex.replace("#", "");
		const channels = [0, 2, 4].map((idx) => {
			const v = Number.parseInt(raw.slice(idx, idx + 2), 16) / 255;
			return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
	};
	const [l1, l2] = [relLum(fgHex), relLum(bgHex)].sort((a, b) => b - a);
	return ((l1 ?? 0) + 0.05) / ((l2 ?? 0) + 0.05);
}

describe("Batch186 — AgentRouterCore BYOK Leak Guard, Manifest SSOT, Budget Date & Shared Teal (6G)", () => {
	const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;

	afterEach(() => {
		if (prevAllowDirect === undefined) {
			delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		} else {
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
		}
	});

	it("1. createChatCompletion fails closed for unknown BYOK providers without baseUrl (0 fetch, 0 guard)", async () => {
		const captured = { urls: [] as string[], headers: [] as Headers[], bodies: [] as string[] };
		const counters = { prepareGuard: 0 };
		const client = new AgentRouterClient({
			...makeUnitGuardOptions(counters),
			apiKeys: ["sk-server-pool-unused"],
			fetchFn: makeOkChatFetch(captured),
		});

		for (const provider of ["future_ai", "qwen", "custom", "vendor_2030"] as const) {
			for (const baseUrl of [undefined, "", "   "] as const) {
				await assert.rejects(
					() =>
						client.createChatCompletion({
							provider,
							model: "gemini-3.6-flash",
							apiKey: "sk-synth-byok-do-not-leak",
							baseUrl,
							messages: [{ role: "user", content: "Привет" }],
						}),
					(err: unknown) =>
						err instanceof Error && err.message === EXPECTED_BASE_URL_ERROR,
				);
			}
		}

		assert.equal(captured.urls.length, 0, "Zero outbound fetch calls allowed for unknown BYOK without baseUrl");
		assert.equal(counters.prepareGuard, 0, "Must fail closed before quota guard reservation");
	});

	it("2. createStreamingChatCompletion fails closed for unknown BYOK providers without baseUrl and notifies onError", async () => {
		const captured = { urls: [] as string[], headers: [] as Headers[] };
		const counters = { prepareGuard: 0 };
		const client = new AgentRouterClient({
			...makeUnitGuardOptions(counters),
			apiKeys: ["sk-server-pool-unused"],
			fetchFn: makeOkSseFetch(captured),
		});

		for (const provider of ["future_ai", "qwen", "custom"] as const) {
			for (const baseUrl of [undefined, "", "   "] as const) {
				let seenError: Error | null = null;
				await assert.rejects(
					() =>
						client.createStreamingChatCompletion(
							{
								provider,
								model: "gemini-3.6-flash",
								apiKey: "sk-synth-stream-byok-do-not-leak",
								baseUrl,
								messages: [{ role: "user", content: "Поток" }],
							},
							{
								onError: (err) => {
									seenError = err;
								},
							},
						),
					(err: unknown) => {
						assert.ok(err instanceof Error);
						assert.equal(err.message, EXPECTED_BASE_URL_ERROR);
						assert.strictEqual(seenError, err, "onError must receive the exact fail-closed error");
						return true;
					},
				);
			}
		}

		assert.equal(captured.urls.length, 0, "Zero streaming fetch calls allowed for unknown BYOK without baseUrl");
		assert.equal(counters.prepareGuard, 0, "Streaming must fail closed before quota guard reservation");
	});

	it("3. Known providers route to canonical endpoints, normalize OpenRouter, protect direct Gemini keys, and allow explicit future baseUrl", async () => {
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		const captured = { urls: [] as string[], headers: [] as Headers[], bodies: [] as string[] };
		const client = new AgentRouterClient({
			...makeUnitGuardOptions(),
			apiKeys: ["sk-server-pool-synth"],
			fetchFn: makeOkChatFetch(captured),
		});

		await client.createChatCompletion({
			provider: "openrouter",
			model: "google/gemini-3-flash",
			apiKey: "sk-or-synth-1",
			baseUrl: "https://openrouter.ai/",
			messages: [{ role: "user", content: "OR norm" }],
		});
		assert.equal(captured.urls[0], "https://openrouter.ai/api/v1/chat/completions");
		assert.equal(captured.headers[0]?.get("x-goog-api-key"), null);

		await client.createChatCompletion({
			provider: "openrouter",
			model: "qwen/qwen3.5-flash",
			apiKey: "sk-or-synth-2",
			messages: [{ role: "user", content: "OR default" }],
		});
		assert.equal(captured.urls[1], "https://openrouter.ai/api/v1/chat/completions");

		await client.createChatCompletion({
			provider: "openai",
			model: "gpt-4o-mini",
			apiKey: "sk-oa-synth",
			messages: [{ role: "user", content: "OpenAI" }],
		});
		assert.equal(captured.urls[2], "https://api.openai.com/v1/chat/completions");

		await client.createChatCompletion({
			provider: "deepseek",
			model: "deepseek-chat",
			apiKey: "sk-ds-synth",
			messages: [{ role: "user", content: "DeepSeek" }],
		});
		assert.equal(captured.urls[3], "https://api.deepseek.com/v1/chat/completions");

		await client.createChatCompletion({
			provider: "groq",
			model: "openai/gpt-oss-120b",
			apiKey: "gsk-synth",
			messages: [{ role: "user", content: "Groq" }],
		});
		assert.equal(captured.urls[4], "https://api.groq.com/openai/v1/chat/completions");

		await client.createChatCompletion({
			provider: "gemini",
			model: "gemini-3.6-flash",
			apiKey: "AIza-synth-native",
			messages: [{ role: "user", content: "Gemini native" }],
		});
		assert.equal(
			captured.urls[5],
			"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
		);
		assert.equal(captured.headers[5]?.get("x-goog-api-key"), "AIza-synth-native");

		await client.createChatCompletion({
			provider: "gemini",
			model: "gemini-4-argon",
			apiKey: "AIza-synth-direct-argon",
			messages: [{ role: "user", content: "Gemini cloptima-mapped" }],
		});
		assert.equal(
			captured.urls[6],
			"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
			"Direct Google BYOK key for a manifest cloptima-mapped model must not be hijacked to api.cloptima.ai",
		);

		await client.createChatCompletion({
			provider: "anthropic",
			model: "claude-sonnet-test",
			apiKey: "sk-ant-synth",
			messages: [{ role: "user", content: "Anthropic" }],
		});
		assert.equal(captured.urls[7], "https://api.anthropic.com/v1/chat/completions");
		assert.equal(captured.urls[7]?.includes("agentrouter.org"), false);

		await client.createChatCompletion({
			provider: "future_ai",
			model: "future-llm-v9",
			apiKey: "sk-future-synth",
			baseUrl: "https://api.future-llm.example/v1/",
			messages: [{ role: "user", content: "Future explicit" }],
		});
		assert.equal(captured.urls[8], "https://api.future-llm.example/v1/chat/completions");

		// Server-managed (no apiKey) with custom provider name must keep working (batch163 parity)
		await client.createChatCompletion({
			provider: "vendor_x",
			model: "vendor-x-2029-ultra",
			messages: [{ role: "user", content: "Server-managed" }],
		});
		assert.equal(captured.urls[9], "https://agentrouter.org/v1/chat/completions");

		// Streaming OpenRouter bare origin normalization
		const streamCaptured = { urls: [] as string[], headers: [] as Headers[] };
		const streamClient = new AgentRouterClient({
			...makeUnitGuardOptions(),
			apiKeys: ["sk-server-pool-synth"],
			fetchFn: makeOkSseFetch(streamCaptured),
		});
		await streamClient.createStreamingChatCompletion({
			provider: "openrouter",
			model: "google/gemini-3-flash",
			apiKey: "sk-or-stream-synth",
			baseUrl: "https://openrouter.ai/",
			messages: [{ role: "user", content: "OR stream" }],
		});
		assert.equal(streamCaptured.urls[0], "https://openrouter.ai/api/v1/chat/completions");
		assert.equal(streamCaptured.headers[0]?.get("x-goog-api-key"), null);
	});

	it("4. modelManifestV2 reuses ModelCapabilitiesEntrySchema SSOT from @dental/shared/ai", () => {
		assert.strictEqual(modelCapabilitiesEntrySchema, ModelCapabilitiesEntrySchema);

		assert.equal(modelCapabilitiesEntrySchema.safeParse({ forbidsTemperature: true }).success, true);
		assert.equal(modelCapabilitiesEntrySchema.safeParse({}).success, true);
		assert.equal(
			modelCapabilitiesEntrySchema.safeParse({ forbidsTemperature: true, extraFlag: 1 }).success,
			false,
			".strict() must reject unknown capability fields",
		);

		const validManifest = modelManifestV2Schema.safeParse({
			...SEED_MODEL_MANIFEST_V2,
			modelCapabilities: {
				"future-reasoner-x": { forbidsTemperature: true },
			},
		});
		assert.equal(validManifest.success, true);
		if (validManifest.success) {
			assert.equal(
				resolveModelForbidsTemperatureFromManifest("future-reasoner-x", validManifest.data),
				true,
			);
		}

		const invalidManifest = modelManifestV2Schema.safeParse({
			...SEED_MODEL_MANIFEST_V2,
			modelCapabilities: {
				"future-reasoner-x": { forbidsTemperature: true, rogue: true },
			},
		});
		assert.equal(invalidManifest.success, false);
	});

	it("5. calculateInstallmentSchedule rejects invalid dates with RangeError (no 2026 silent fallback) and handles year/leap boundaries", () => {
		for (const badDate of ["2026-02-30", "2026-13-01", "not-a-date"]) {
			assert.throws(
				() =>
					calculateInstallmentSchedule({
						grandTotalKopecks: 300000,
						installmentsCount: 2,
						startDateIso: badDate,
						frequency: "biweekly",
					}),
				RangeError,
				`Expected RangeError for invalid date "${badDate}"`,
			);
		}

		const crossYear = calculateInstallmentSchedule({
			grandTotalKopecks: 300001,
			installmentsCount: 3,
			startDateIso: "2026-12-25",
			frequency: "biweekly",
		});
		assert.deepEqual(
			crossYear.map((s) => s.paymentDateIso),
			["2026-12-25", "2027-01-08", "2027-01-22"],
		);
		assert.equal(
			crossYear.reduce((sum, s) => sum + s.amountKopecks, 0),
			300001,
		);

		const leapDay = calculateInstallmentSchedule({
			grandTotalKopecks: 200000,
			installmentsCount: 2,
			startDateIso: "2028-02-29",
			frequency: "biweekly",
		});
		assert.deepEqual(
			leapDay.map((s) => s.paymentDateIso),
			["2028-02-29", "2028-03-14"],
		);

		const pastYear = calculateInstallmentSchedule({
			grandTotalKopecks: 200000,
			installmentsCount: 2,
			startDateIso: "2024-01-01",
			frequency: "biweekly",
		});
		assert.deepEqual(
			pastYear.map((s) => s.paymentDateIso),
			["2024-01-01", "2024-01-15"],
		);
	});

	it("6. Remaining 4 packages/shared/src files emit WCAG #0f766e with zero #0d9488", () => {
		const filled = CANONICAL_STAMP_MATRIX.Filled;
		assert.equal(filled.badgeColor, "#0f766e");
		assert.equal(filled.strokeColor, "#0f766e");
		assert.equal(filled.colorDotClass, "bg-[#0f766e]");
		assert.equal(filled.badgeText, "#0f766e");
		assert.ok(computeWcagContrast("#ffffff", filled.badgeColor) >= 4.5);

		const doneStamp = PATHOLOGY_STAMPS.find((s) => s.id === "done");
		assert.equal(doneStamp?.color, "#0f766e");

		const therapyDept = EXECUTIVE_DEPARTMENT_DEFINITIONS.find((d) => d.key === "therapy");
		assert.equal(therapyDept?.accentColor, "var(--teal, #0f766e)");

		assert.equal(SHOWCASE_DOCTORS[0]?.color, "var(--teal, #0f766e)");

		const freshFefo = calculateFefoStatus("2028-12-30", "2026-12-30");
		assert.equal(freshFefo.hexColor, "var(--teal, #0f766e)");

		const serialized = JSON.stringify({
			filled,
			doneStamp,
			therapyDept,
			doctorColor: SHOWCASE_DOCTORS[0]?.color,
			freshFefo,
		});
		assert.equal(serialized.includes("#0d9488"), false);
	});
});
