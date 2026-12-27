// Импорт по умолчанию, как в остальных 52 тестах репозитория: только у него
// assert.ok гарантированно сужает тип (сигнатура-утверждение asserts value), а
// проверки ниже на этом держатся.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TreatmentPlanPayload } from "@dental/shared";
import { withTenantWriteCtx } from "../db/rls.js";
import { organizations } from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../tests/support/fixtureOrganizations.js";
import { runWithAiPrivacyContext } from "./privacy/index.js";
import {
	buildDeterministicClinicalScenarios,
	personalizeTreatmentPlan,
} from "./treatmentPlanPersonalize.js";

const TP_TEST_ORG_ID = fixtureUuid("treatmentPlanPersonalizeTest", 1);

test("personalizeTreatmentPlan tests", async (t) => {
	const originalEnv = { ...process.env };

	t.before(async () => {
		await purgeFixtureOrganizations([TP_TEST_ORG_ID]);
		await withTenantWriteCtx(TP_TEST_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: TP_TEST_ORG_ID,
					name: "Treatment Plan Personalize Test Clinic",
				})
				.onConflictDoNothing({ target: organizations.id });
		});
	});

	t.after(async () => {
		await purgeFixtureOrganizations([TP_TEST_ORG_ID]);
	});

	t.afterEach(() => {
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) delete process.env[key];
		}
		for (const [k, v] of Object.entries(originalEnv)) {
			if (v !== undefined) process.env[k] = v;
		}
	});

	const withOrg = <T>(
		fn: () => Promise<T>,
		privacyMode: "anonymized_cloud" | "rf_only" = "anonymized_cloud",
	): Promise<T> =>
		runWithAiPrivacyContext(
			{
				organizationId: TP_TEST_ORG_ID,
				feature: "treatment_plan_personalize",
				privacyMode,
			},
			fn,
		);

	const basePayload: TreatmentPlanPayload = {
		clinicalToothRows: [],
		clinicalReason: "Caries",
		diagnosisSummary: "Dental caries",
		teethOrArea: "11",
		treatmentGoals: [],
		plannedStages: [],
		estimatedTotalRub: 0,
		alternatives: [],
		risksAndLimitations: [],
		plannedAt: "2026-12-26T00:00:00.000Z",
		patientQuestionsAnswered: true,
		planRequiresSeparateConsent: true,
		planRequiresNewApprovalOnChange: true,
		prognosisAndLimits: "",
	};

	await t.test(
		"returns rule-based fallback when neural configuration is disabled",
		async () => {
			process.env.DENTAL_AI_NEURAL_DRAFT = "false";
			const result = await personalizeTreatmentPlan(basePayload);
			assert.match(
				result.patientFriendlyExplanation,
				/\*\*Почему важно провести лечение:\*\*/,
			);
			assert.match(
				result.patientHygieneAdvice,
				/\*\*Базовые правила домашней гигиены от DENTE:\*\*/,
			);
		},
	);

	await t.test("uses primary explicitApiKey and calls fetch", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "true";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-api-key";
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";

		const fetchMock = t.mock.method(global, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									patientFriendlyExplanation: "AI Expl",
									patientHygieneAdvice: "AI Adv",
								}),
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const result = await withOrg(() => personalizeTreatmentPlan(basePayload));

		assert.strictEqual(fetchMock.mock.callCount(), 1);
		const firstCall = fetchMock.mock.calls[0];
		assert.ok(firstCall);
		const callArgs = firstCall.arguments;
		assert.strictEqual(
			callArgs[0],
			"https://api.openai.com/v1/chat/completions",
		);

		assert.strictEqual(result.patientFriendlyExplanation, "AI Expl");
		assert.strictEqual(result.patientHygieneAdvice, "AI Adv");
	});

	await t.test("handles non-JSON text wrapping from AI", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "true";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-api-key";
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";

		t.mock.method(global, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content:
									'Here is your response:\n\n```json\n{"patientFriendlyExplanation": "AI Expl2", "patientHygieneAdvice": "AI Adv2"}\n```',
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const result = await withOrg(() => personalizeTreatmentPlan(basePayload));
		assert.strictEqual(result.patientFriendlyExplanation, "AI Expl2");
		assert.strictEqual(result.patientHygieneAdvice, "AI Adv2");
	});

	await t.test(
		"cascades to fallback providers on primary provider failure",
		async () => {
			process.env.DENTAL_AI_NEURAL_DRAFT = "true";
			process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
			// Remove explicit API key so it tries to use the pool, but fails! Wait, it cascades regardless of explicit/pool if the attempt fails.
			process.env.DENTAL_SPEECH_POLISH_API_KEY = "fail-key";
			process.env.GOOGLE_API_KEY = "fallback-gemini-key";
			process.env.GROQ_API_KEY = "fallback-groq-key";
			process.env.OPENAI_API_KEY = "fallback-openai-key";

			// Mock console.warn to keep output clean
			t.mock.method(console, "warn", () => {});

			let fetchCalls = 0;
			const fetchMock = t.mock.method(global, "fetch", async () => {
				fetchCalls++;
				if (fetchCalls === 1) {
					// First call fails
					return new Response("{}", {
						status: 500,
						statusText: "Internal Server Error",
						headers: { "content-type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content: JSON.stringify({
										patientFriendlyExplanation: "Cascade Expl",
										patientHygieneAdvice: "Cascade Adv",
									}),
								},
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			});

			const result = await withOrg(() => personalizeTreatmentPlan(basePayload));

			assert.ok(fetchMock.mock.callCount() >= 2);
			const firstCall = fetchMock.mock.calls[0];
			assert.ok(firstCall);
			const secondCall = fetchMock.mock.calls[1];
			assert.ok(secondCall);
			const firstCallUrl = firstCall.arguments[0];
			const secondCallUrl = secondCall.arguments[0];
			assert.strictEqual(
				firstCallUrl,
				"https://api.openai.com/v1/chat/completions",
			);
			assert.strictEqual(
				secondCallUrl,
				"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
			);

			assert.strictEqual(result.patientFriendlyExplanation, "Cascade Expl");
		},
	);

	await t.test(
		"returns rule-based fallback when all AI calls fail",
		async () => {
			process.env.DENTAL_AI_NEURAL_DRAFT = "true";
			process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
			process.env.DENTAL_SPEECH_POLISH_API_KEY = "fail-key";
			process.env.GOOGLE_API_KEY = "fail-key2";
			process.env.GROQ_API_KEY = "fail-key3";

			// Mock console.warn and console.error
			t.mock.method(console, "warn", () => {});
			t.mock.method(console, "error", () => {});

			const fetchMock = t.mock.method(global, "fetch", async () => {
				return new Response("{}", {
					status: 500,
					statusText: "Internal Server Error",
					headers: { "content-type": "application/json" },
				});
			});

			const result = await withOrg(() => personalizeTreatmentPlan(basePayload));

			assert.ok(fetchMock.mock.callCount() >= 1);
			assert.match(
				result.patientFriendlyExplanation,
				/\*\*Ваш план лечения:\*\*/,
			);
		},
	);

	await t.test(
		"cascades in relay mode (!directAllowed) without skipping fallbacks when local provider keys are absent",
		async () => {
			delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			delete process.env.GOOGLE_API_KEY;
			delete process.env.GOOGLE_API_KEYS;
			delete process.env.GEMINI_API_KEY;
			delete process.env.GROQ_API_KEY;
			delete process.env.GROQ_API_KEYS;
			delete process.env.OPENAI_API_KEY;
			delete process.env.DENTAL_SPEECH_POLISH_API_KEY;
			process.env.DENTAL_AI_NEURAL_DRAFT = "true";
			process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
			process.env.DENTE_AI_GATEWAY_URL = "http://127.0.0.1:49999/ai-gateway/v1";
			process.env.DENTE_AI_GATEWAY_TOKEN = "dgt1.synthetic.test.token";

			const seenUrls: string[] = [];
			t.mock.method(global, "fetch", async (url: string | URL | Request) => {
				seenUrls.push(String(url));
				if (seenUrls.length === 1) {
					return new Response("upstream error", { status: 500, statusText: "Internal Server Error" });
				}
				return new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content: JSON.stringify({
										patientFriendlyExplanation: "Relay Cascade Expl",
										patientHygieneAdvice: "Relay Cascade Adv",
									}),
								},
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			});

			const result = await withOrg(() => personalizeTreatmentPlan(basePayload));
			assert.ok(seenUrls.length >= 2, `Expected relay cascade retry >= 2 calls, got ${seenUrls.length}`);
			assert.ok(seenUrls.every((u) => u.includes("/ai-gateway/v1/chat/completions")));
			assert.strictEqual(result.patientFriendlyExplanation, "Relay Cascade Expl");
		},
	);

	await t.test(
		"rf_only returns rule-based fallback with zero foreign calls when no RF provider is configured",
		async () => {
			delete process.env.GIGACHAT_API_KEY;
			delete process.env.YANDEX_GPT_API_KEY;
			delete process.env.LOCAL_LLM_BASE_URL;
			process.env.DENTAL_AI_NEURAL_DRAFT = "true";
			process.env.DENTAL_SPEECH_POLISH_PROVIDER = "openai";
			process.env.DENTAL_SPEECH_POLISH_API_KEY = "sk-foreign-must-not-run";

			const fetchMock = t.mock.method(global, "fetch", async () => {
				throw new Error("Foreign fetch must never happen in rf_only");
			});
			const result = await withOrg(() => personalizeTreatmentPlan(basePayload), "rf_only");
			assert.equal(fetchMock.mock.callCount(), 0);
			assert.match(result.patientFriendlyExplanation, /\*\*Ваш план лечения:\*\*/);
		},
	);

	await t.test(
		"rf_only blocks visiograph even when isByok=true with zero outbound calls",
		async () => {
			const { analyzeVisiographImage } = await import("./visiograph.js");
			const fetchMock = t.mock.method(global, "fetch", async () => {
				throw new Error("Foreign visiograph fetch must never happen in rf_only");
			});
			await assert.rejects(
				() =>
					withOrg(
						() =>
							analyzeVisiographImage("data:image/jpeg;base64,/9j/4AAQSkZJRg==", {
								isByok: true,
							}),
						"rf_only",
					),
				/rf_only/,
			);
			assert.strictEqual(fetchMock.mock.callCount(), 0);
		},
	);

	await t.test(
		"deterministic scenarios and fallback hygiene guidelines contain zero commercial brands",
		async () => {
			process.env.DENTAL_AI_NEURAL_DRAFT = "false";
			const brandRe =
				/Katana|Estelite|Duceram|Filtek|Ivoclar|E\.max|Prettau|Vita\s*VM9|Straumann|Nobel|Roxolid|SLActive|Harmonize|Enamel\s*Plus|Charisma|Gradia|ROCS|Tooth\s*Mousse|Lacalut|President|Colgate|Splat|Sensodyne|Parodontax|Холисал|Метрогил/i;

			const therapyOnly = buildDeterministicClinicalScenarios(20000, {
				hasTherapy: true,
			});
			const orthoSurgery = buildDeterministicClinicalScenarios(120000, {
				hasOrtho: true,
				hasSurgery: true,
			});
			const fallback = await personalizeTreatmentPlan(basePayload);

			const serialized = JSON.stringify({
				therapyOnly,
				orthoSurgery,
				explanation: fallback.patientFriendlyExplanation,
				hygiene: fallback.patientHygieneAdvice,
			});
			assert.equal(
				brandRe.test(serialized),
				false,
				`Commercial brand leaked into treatmentPlanPersonalize output: ${serialized.match(brandRe)?.[0] ?? ""}`,
			);
			assert.equal(therapyOnly.optimum.estimatedTotalRub, 20000);
			assert.equal(orthoSurgery.economy.estimatedTotalRub, 84000);
			assert.equal(orthoSurgery.premium.estimatedTotalRub, 180000);
		},
	);
});
