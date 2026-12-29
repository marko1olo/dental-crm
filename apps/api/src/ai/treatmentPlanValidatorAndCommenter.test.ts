import assert from "node:assert/strict";
import { test } from "node:test";
import {
	kopecksToRubles,
	rublesToKopecks,
	splitKopecks,
} from "@dental/shared";
import {
	AiPrivacySession,
} from "./privacy/index.js";
import { OutboundCircuitBreakerRegistry } from "../lib/outboundCircuitBreaker.js";
import { AgentRouterClient } from "./router/agentRouterCore.js";
import {
	getAnatomicalRootCanalCount,
	isDeciduousTooth,
	runDeterministicClinicalValidation,
	calculateDeterministicFinancialArgumentation,
	validateAndCommentTreatmentPlan,
} from "./treatmentPlanValidatorAndCommenter.js";

test("Treatment Plan Validator and Commenter Suite", async (t) => {
	const originalEnv = process.env;

	t.afterEach(() => {
		process.env = { ...originalEnv };
	});

	await t.test("FDI Anatomical canal counts are correct", () => {
		assert.strictEqual(getAnatomicalRootCanalCount(11), 1);
		assert.strictEqual(getAnatomicalRootCanalCount(14), 2);
		assert.strictEqual(getAnatomicalRootCanalCount(16), 3);
		assert.strictEqual(getAnatomicalRootCanalCount(36), 3);
		assert.strictEqual(getAnatomicalRootCanalCount(41), 1);
		assert.strictEqual(isDeciduousTooth(55), true);
		assert.strictEqual(isDeciduousTooth(16), false);
	});

	await t.test("Detects endodontic canal count mismatch and missing crown on devitalized tooth", () => {
		const sampleStages = [
			{
				stageNumber: 1,
				title: "Терапевтический этап",
				totalRub: 25000,
				items: [
					{
						id: "endo-item-1",
						toothNumber: 16, // Upper molar (3-4 canals)
						code804n: "A16.07.030.001", // Mismatch: 1 canal code instead of 3 canals!
						name: "Инструментальная обработка корневого канала",
						quantity: 1,
						category: "Терапия",
						priceRub: 8000,
					},
					{
						id: "endo-item-2",
						toothNumber: 46, // Lower molar (3 canals)
						code804n: "A16.07.008.003",
						name: "Пломбирование корневых каналов зуба 46",
						quantity: 1,
						category: "Терапия",
						priceRub: 12000,
					},
				],
			},
		];

		const val = runDeterministicClinicalValidation(sampleStages);

		// 1. Should flag canal count mismatch for tooth 16
		const mismatchCheck = val.anatomicalChecks.find(
			(c) => c.toothNumber === 16 && c.rule === "FDI_ENDO_CANAL_PREPARATION_COUNT",
		);
		assert.ok(mismatchCheck, "Must detect canal count mismatch for tooth 16");
		assert.strictEqual(mismatchCheck.status, "warning");

		// 2. Should flag devitalized tooth 46 missing crown/onlay protection
		const crownCheck = val.anatomicalChecks.find(
			(c) => c.toothNumber === 46 && c.rule === "DEVITALIZED_POSTERIOR_CROWN_PROTECTION",
		);
		assert.ok(crownCheck, "Must detect missing crown on devitalized tooth 46");
		assert.strictEqual(crownCheck.status, "warning");
		assert.ok(val.criticalWarnings.length > 0);

		// 3. Should require A06.07.013 (CBCT) and A16.07.051 (hygiene), not OPTG/bleaching
		const implantPlan = runDeterministicClinicalValidation([
			{
				stageNumber: 2,
				title: "Хирургия",
				totalRub: 35000,
				items: [
					{
						id: "imp-1",
						toothNumber: 46,
						code804n: "A16.07.054",
						name: "Установка дентального имплантата",
						quantity: 1,
						category: "Хирургия",
						priceRub: 35000,
					},
				],
			},
		]);
		const ctCheck = implantPlan.anatomicalChecks.find((c) => c.rule === "STAR_CT_DIAGNOSTICS");
		assert.ok(ctCheck);
		assert.deepStrictEqual(ctCheck.code804nRelated, ["A06.07.013"]);
		assert.strictEqual(ctCheck.message.includes("A06.07.004"), false);
		const hygieneCheck = implantPlan.anatomicalChecks.find((c) => c.rule === "STAR_HYGIENE_PREPARATION");
		assert.ok(hygieneCheck);
		assert.strictEqual(hygieneCheck.code804nRelated?.includes("A16.07.050"), false);
		assert.ok(hygieneCheck.code804nRelated?.includes("A16.07.051"));
	});

	await t.test("Calculates 13% NDFL tax deduction Code 01 vs Code 02 and 0% installments", () => {
		const stages = [
			{
				stageNumber: 1,
				title: "Санация и терапия",
				totalRub: 60000,
				items: [
					{
						id: "t1",
						toothNumber: 11,
						code804n: "A16.07.002.001",
						name: "Лечение кариеса",
						quantity: 1,
						category: "Терапия",
						priceRub: 60000,
					},
				],
			},
			{
				stageNumber: 2,
				title: "Хирургия и имплантация",
				totalRub: 200000,
				items: [
					{
						id: "s1",
						toothNumber: 36,
						code804n: "A16.07.054.001",
						name: "Дентальная имплантация системы Straumann",
						quantity: 1,
						category: "Хирургия",
						priceRub: 150000,
					},
					{
						id: "s2",
						toothNumber: 36,
						code804n: "A16.07.041",
						name: "Костная пластика Bio-Oss",
						quantity: 1,
						category: "Хирургия",
						priceRub: 50000,
					},
				],
			},
		];

		const fin = calculateDeterministicFinancialArgumentation(stages, 12);
		assert.strictEqual(fin.totalRub, 260000);
		// Code 01: 60 000 руб (under 150k limit) -> 13% = 7 800 руб
		assert.strictEqual(fin.ndflDeduction.code01AmountRub, 60000);
		assert.strictEqual(fin.ndflDeduction.code01RefundRub, 7800);
		// Code 02: 200 000 руб (expensive treatment, no limit) -> 13% = 26 000 руб
		assert.strictEqual(fin.ndflDeduction.code02AmountRub, 200000);
		assert.strictEqual(fin.ndflDeduction.code02RefundRub, 26000);
		// Total refund: 7800 + 26000 = 33 800 руб
		assert.strictEqual(fin.ndflDeduction.totalRefundRub, 33800);
		assert.strictEqual(fin.ndflDeduction.netPriceWithRefundRub, 260000 - 33800);

		// Installment 12m: канонический splitKopecks без потери рублей
		const expectedSplits = splitKopecks(rublesToKopecks(260000), 12);
		assert.strictEqual(fin.installments["12"]?.monthlyPaymentRub, kopecksToRubles(expectedSplits[0]));
		assert.strictEqual(fin.installments["12"]?.overpaymentRub, 0);
		assert.strictEqual(fin.installments["12"]?.totalPaymentRub, 260000);
		// Проверка строгой сходимости суммы частей до копейки
		const totalSplitKop = expectedSplits.reduce((acc, part) => acc + part, 0);
		assert.strictEqual(totalSplitKop, rublesToKopecks(260000));

		// Staged 30/40/30 split exact balancing
		assert.strictEqual(
			fin.stagedPaymentSchedule.stage1AdvanceRub +
				fin.stagedPaymentSchedule.stage2SurgicalRub +
				fin.stagedPaymentSchedule.stage3FinalRub,
			260000,
		);

		// Custom tax profile overrides hardcoded 13% / 150000 / RUB formatting
		const customFin = calculateDeterministicFinancialArgumentation(
			[
				{
					stageNumber: 1,
					title: "Терапия",
					totalRub: 300000,
					items: [
						{
							id: "c1",
							toothNumber: 11,
							code804n: "A16.07.002.001",
							name: "Терапевтическое лечение",
							quantity: 1,
							category: "Терапия",
							priceRub: 300000,
						},
					],
				},
			],
			6,
			{
				profileId: "TEST_15",
				rateBasisPoints: 1500,
				code01AnnualLimitRub: 200000,
				locale: "en-US",
				currencyCode: "USD",
				legalReferenceLabel: "Test Tax Code §1",
				expensiveCodePrefixes: ["EXP."],
				expensiveKeywordPattern: /$^/,
				expensiveStagePattern: /$^/,
				installTermsMonths: [6],
			},
		);
		assert.strictEqual(customFin.ndflDeduction.code01AmountRub, 300000);
		assert.strictEqual(customFin.ndflDeduction.code01RefundRub, 30000);
		assert.ok(customFin.ndflDeduction.explanation.includes("15%"));
		assert.ok(customFin.ndflDeduction.explanation.includes("Test Tax Code §1"));
		assert.ok(customFin.ndflDeduction.explanation.includes("$30,000"));
		assert.strictEqual(customFin.ndflDeduction.explanation.includes("19 500"), false);
		assert.ok(customFin.installments["6"]);
	});

	await t.test("validateAndCommentTreatmentPlan falls back to rule-engine when AI disabled", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "false";

		const request = {
			stages: [
				{
					stageNumber: 1,
					title: "Терапевтический этап",
					totalRub: 35000,
					items: [
						{
							id: "item-1",
							toothNumber: 16,
							code804n: "A16.07.002.001",
							name: "Лечение кариеса жевательной поверхности зуба 16",
							quantity: 1,
							category: "Терапия",
							priceRub: 35000,
						},
					],
				},
			],
		};

		const res = await validateAndCommentTreatmentPlan(request);
		assert.ok(res);
		assert.strictEqual(res.financialArgumentation.totalRub, 35000);
		assert.ok(res.chairsideCommentary.patientFriendlySummary.length > 0);
		assert.ok(res.chairsideCommentary.urgencyArgument.includes("Математика здоровья"));
		assert.strictEqual(res.providerUsed, "local_rules");
	});

	await t.test("validateAndCommentTreatmentPlan uses LLM when available", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "true";
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GROQ_API_KEY = "test-groq-key";
		delete process.env.GEMINI_API_KEY;
		delete process.env.GOOGLE_API_KEY;
		delete process.env.HTTPS_PROXY;
		delete process.env.HTTP_PROXY;
		delete process.env.ALL_PROXY;
		delete process.env.GLOBAL_LLM_PROXY_URL;
		delete process.env.PROXY_URL;
		delete process.env.LLM_PROXY;

		// Isolate env for deterministic test so pooled GEMINI keys in host env do not preempt explicit Groq test
		const testEnv: NodeJS.ProcessEnv = {
			DENTAL_AI_NEURAL_DRAFT: "true",
			DENTE_AI_ALLOW_DIRECT_FALLBACK: "1",
			GROQ_API_KEY: "test-groq-key",
		};
		const fetchMock = t.mock.method(global, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									chairsideCommentary: {
										patientFriendlySummary: "Умное объяснение плана от модели Gemini",
										urgencyArgument: "Аргумент срочности от ИИ",
										hygieneAndCareAdvice: "ИИ гигиенический совет",
									},
								}),
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const diClient = new AgentRouterClient({
			apiKeys: ["test-groq-key"],
			fetchFn: fetchMock,
			prepareGuard: async (input) => ({
				organizationId: input.organizationId ?? "01950000-0000-7000-8000-000000000001",
				userId: input.userId ?? null,
				feature: input.feature ?? "treatment_plan_commentary",
				provider: input.provider ?? "groq",
				policy: {
					privacyMode: "anonymized_cloud",
					maskPatientPhi: false,
					routingMode: "custom_byok",
					preferredSttProvider: "gemini_live",
				},
				quota: {
					allowed: true,
					isByok: true,
					usedTokens: 0,
					budgetTokens: 1_000_000,
					remainingTokens: null,
				},
				isByok: true,
				session: new AiPrivacySession("anonymized_cloud", false),
				releaseReservation: async () => {},
			}),
			recordUsage: async () => {},
			releaseReservation: async () => {},
		});

		const request = {
			stages: [
				{
					stageNumber: 1,
					title: "Терапия",
					totalRub: 15000,
					items: [
						{
							id: "it-1",
							toothNumber: 21,
							code804n: "A16.07.002.001",
							name: "Эстетическая реставрация зуба 21",
							quantity: 1,
							category: "Терапия",
							priceRub: 15000,
						},
					],
				},
			],
		};

		// Production path without org context MUST stay fail-closed (0 network calls, falls back to local_rules)
		// Isolate circuitBreaker so the fail-closed check does not trip global circuits before the DI call below.
		const failClosedRes = await validateAndCommentTreatmentPlan(request, {
			circuitBreaker: new OutboundCircuitBreakerRegistry(),
			env: testEnv,
		});
		assert.strictEqual(fetchMock.mock.callCount(), 0);
		assert.strictEqual(failClosedRes.providerUsed, "local_rules");

		// With explicit DI completionExecutor supplying tenant guard, neural cascade invokes fetch once and merges response
		const res = await validateAndCommentTreatmentPlan(request, {
			circuitBreaker: new OutboundCircuitBreakerRegistry(),
			completionExecutor: diClient.createChatCompletion.bind(diClient),
			env: testEnv,
		});
		assert.strictEqual(fetchMock.mock.callCount(), 1);
		assert.strictEqual(
			res.chairsideCommentary.patientFriendlySummary,
			"Умное объяснение плана от модели Gemini",
		);
		assert.strictEqual(res.providerUsed, "gemini");
	});
});
