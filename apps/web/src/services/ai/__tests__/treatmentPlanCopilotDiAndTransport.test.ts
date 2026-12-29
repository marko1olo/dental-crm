/**
 * treatmentPlanCopilotDiAndTransport.test.ts — 6Г тесты DI-транспорта и отказоустойчивости
 * requestTreatmentPlanAiValidationAndComment (без NODE_ENV/VITEST сниффинга).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ANNUAL_TAX_DEDUCTION_LIMIT_RUB, treatmentPlanValidateAndCommentResponseSchema } from "@dental/shared";
import { optimizePlanForBudget, requestTreatmentPlanAiValidationAndComment } from "../treatmentPlanCopilot";
import type { TreatmentPlanStage } from "../../../components/treatment-plans/types";

const sampleStages: readonly TreatmentPlanStage[] = [
	{
		stageNumber: 1,
		stageKind: "stage_1_therapy",
		title: "Этап 1: Терапия",
		subtitle: "Санация",
		clinicalGoal: "Лечение кариеса",
		items: [
			{
				id: "item-16",
				toothNumber: 16,
				code804n: "A16.07.002.001",
				name: "Лечение кариеса эмали",
				category: "Терапия",
				priceRub: 6500,
				unitPriceRub: 6500,
				discountRub: 0,
				quantity: 1,
				phase: 1,
				stageKind: "stage_1_therapy",
			},
		],
		totalRub: 6500,
		totalKopecks: 650000,
		estimatedVisits: 1,
		estimatedWeeks: 1,
		order804nCodes: ["A16.07.002.001"],
	},
];

describe("treatmentPlanCopilot — Explicit DI Transport & Resilience (6G)", () => {
	it("1. parses valid Fastify { success, data } envelope via injected fetchImpl", async () => {
		const serverPayload = treatmentPlanValidateAndCommentResponseSchema.parse({
			clinicalValidation: {
				overallStatus: "FULL_COMPLIANCE",
				complianceScorePercent: 98,
				totalChecksCount: 1,
				passedChecksCount: 1,
				warningsCount: 0,
				errorsCount: 0,
				criticalWarnings: [],
				clinicalRecommendations: ["Контрольный осмотр через 6 месяцев."],
				anatomicalChecks: [],
			},
			chairsideCommentary: {
				patientFriendlySummary: "План полностью соответствует стандарту.",
				urgencyArgument: "Рекомендуется плановое лечение в течение месяца.",
				hygieneAndCareAdvice: "Гигиена 2 раза в день.",
				stageByStageExplanation: [
					{
						stageNumber: 1,
						stageTitle: "Терапия",
						plainRussianDescription: "Пломбирование 16 зуба",
						patientBenefit: "Сохранение живого зуба",
					},
				],
			},
			financialArgumentation: {
				totalRub: 6500,
				ndflDeduction: {
					code01AmountRub: 6500,
					code01RefundRub: 845,
					code02AmountRub: 0,
					code02RefundRub: 0,
					totalRefundRub: 845,
					netPriceWithRefundRub: 5655,
					explanation: "Вычет 13%",
				},
				installments: {
					"12": {
						months: 12,
						monthlyPaymentRub: 542,
						totalPaymentRub: 6500,
						overpaymentRub: 0,
					},
				},
				stagedPaymentSchedule: {
					stage1AdvanceRub: 6500,
					stage2SurgicalRub: 0,
					stage3FinalRub: 0,
					explanation: "Полная оплата этапа",
				},
			},
			copilotSuggestions: {
				suggestedModifications: [],
			},
			modelUsed: "qwen3.6-clinic",
			providerUsed: "openrouter",
			validatedAtIso: "2026-12-04T12:00:00.000Z",
		});

		let requestedUrl = "";
		let hasIdempotencyHeader = false;
		const fetchImpl: typeof fetch = async (input, init) => {
			requestedUrl = String(input);
			const headers = new Headers(init?.headers);
			hasIdempotencyHeader = Boolean(headers.get("Idempotency-Key"));
			return new Response(JSON.stringify({ success: true, data: serverPayload }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const result = await requestTreatmentPlanAiValidationAndComment(sampleStages, {
			baseUrl: "http://localhost:4199",
			fetchImpl,
			timeoutMs: 1000,
			patientContext: { patientName: "Петрова А.С." },
		});

		assert.equal(requestedUrl, "http://localhost:4199/api/ai/treatment-plan-validate-and-comment");
		assert.equal(hasIdempotencyHeader, true);
		assert.equal(result.modelUsed, "qwen3.6-clinic");
		assert.equal(result.providerUsed, "openrouter");
		assert.equal(result.clinicalValidation.complianceScorePercent, 98);
	});

	it("2. falls back to deterministic engine on HTTP 503 or malformed payload", async () => {
		const fetch503: typeof fetch = async () =>
			new Response(JSON.stringify({ error: "UpstreamUnavailable" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});

		const res503 = await requestTreatmentPlanAiValidationAndComment(sampleStages, {
			fetchImpl: fetch503,
			timeoutMs: 500,
		});
		assert.equal(res503.modelUsed, "client_fallback");
		assert.equal(res503.financialArgumentation.totalRub, 6500);

		const fetchMalformed: typeof fetch = async () =>
			new Response(JSON.stringify({ success: true, data: { invalid: true } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const resMalformed = await requestTreatmentPlanAiValidationAndComment(sampleStages, {
			fetchImpl: fetchMalformed,
			timeoutMs: 500,
		});
		assert.equal(resMalformed.modelUsed, "client_fallback");
		assert.equal(resMalformed.providerUsed, "local");
	});

	it("3. enforces explicit timeoutMs via AbortSignal without test-runner env sniffing", async () => {
		let aborted = false;
		const slowFetch: typeof fetch = (_input, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					aborted = true;
					reject(new DOMException("Aborted", "AbortError"));
				});
			});

		const result = await requestTreatmentPlanAiValidationAndComment(sampleStages, {
			fetchImpl: slowFetch,
			timeoutMs: 30,
		});

		assert.equal(aborted, true, "Explicit timeoutMs must abort slow fetch");
		assert.equal(result.modelUsed, "client_fallback");
	});

	it("4. uses relative /api URL without 127.0.0.1:4100 SSR fallback and formats budget via money SSOT", async () => {
		let capturedUrl = "";
		const fetchImpl: typeof fetch = async (input) => {
			capturedUrl = String(input);
			return new Response(JSON.stringify({ error: "Offline" }), { status: 503 });
		};
		const prevApiBase = process.env.API_BASE_URL;
		delete process.env.API_BASE_URL;
		try {
			await requestTreatmentPlanAiValidationAndComment(sampleStages, {
				fetchImpl,
				timeoutMs: 200,
			});
		} finally {
			if (prevApiBase !== undefined) process.env.API_BASE_URL = prevApiBase;
		}
		assert.equal(capturedUrl, "/api/ai/treatment-plan-validate-and-comment");
		assert.equal(capturedUrl.includes("127.0.0.1:4100"), false);

		const opt = optimizePlanForBudget(sampleStages);
		assert.equal(opt.success, true);
		assert.ok(opt.explanation.includes(String(Math.round(ANNUAL_TAX_DEDUCTION_LIMIT_RUB / 1000))));
		assert.ok(opt.explanation.includes("₽"));
	});
});
