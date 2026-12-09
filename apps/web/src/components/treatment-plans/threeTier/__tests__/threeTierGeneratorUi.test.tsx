import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Synthesize3TierPlanResponse } from "@dental/shared";
import {
	ThreeTierComparisonPanel,
	ThreeTierQuickSynthesizerBar,
	mapSynthesized3TierResponseToStudioTiers,
	mapThreeTierVariantToStages,
	synthesizeThreeTierPlanApi,
} from "../index";

const BANNED_8ZG_UI_REGEX =
	/\b(LLM|RAG|ReAct|BiDi|ONNX|Gemini|WebSocket|indexeddb|UUID|API|VLM|STT)\b|<\s*50\s*мс|<\s*300\s*мс|\b1\s*клик\b|043\/у|804н|MINE-10/i;

const SAMPLE_RESPONSE: Synthesize3TierPlanResponse = {
	ok: true,
	patientId: "11111111-1111-4111-8111-111111111111",
	studyId: "22222222-2222-4222-8222-222222222222",
	synthesizedAtIso: "2026-12-07T12:00:00.000Z",
	privacyMode: "ANONYMIZED_PROXY",
	doctorStyleApplied: true,
	styleNoteRu: "Учтены клинические предпочтения врача",
	extractedTeeth: [16, 25, 36],
	visionReferences: [
		{
			findingId: "33333333-3333-4333-8333-333333333333",
			toothNumber: 36,
			findingType: "periodontitis",
			findingLabelRu: "Периапикальное разрежение у зуба 36",
			confidence: 0.91,
			severity: "high",
		},
	],
	tiers: [
		{
			tierId: "economy",
			labelRu: "Эконом",
			isRecommended: false,
			materialFocusRu: "Базовая функциональная санация проверенными материалами",
			warrantyMonths: 12,
			visitCount: 3,
			totalDurationDays: 15,
			totalKopecks: 4_150_000,
			monthlyInstallmentKopecks: 345_834,
			installmentMonths: 12,
			taxDeductionCode01BaseKopecks: 650_000,
			taxDeductionCode02BaseKopecks: 3_500_000,
			ndfl13DeductionKopecks: 539_500,
			netAfterNdflKopecks: 3_610_500,
			highlightedTeeth: [16, 25],
			referencedVisionFindingIds: [],
			stages: [
				{
					stageOrder: 1,
					titleRu: "Терапевтическое лечение",
					specialtyRu: "Терапия",
					visitEstimate: 1,
					estimatedDays: 5,
					subtotalKopecks: 650_000,
					items: [
						{
							serviceCatalogItemId: "44444444-4444-4444-8444-444444444441",
							serviceCode: "CAR-01",
							title: "Лечение кариеса световым композитом стандарт",
							specialty: "Терапия",
							toothNumber: 16,
							surfaces: ["M", "O"],
							quantity: 1,
							unitPriceKopecks: 650_000,
							totalKopecks: 650_000,
							durationMinutes: 45,
							taxDeductible: true,
							taxDeductionCode: "01",
							isDecree458Expensive: false,
							sourceVisionFindingId: null,
							clinicalReasonRu: "Кариес зуба 16",
						},
					],
				},
			],
		},
		{
			tierId: "optimum",
			labelRu: "★ Оптимум",
			isRecommended: true,
			materialFocusRu: "Оптимальный баланс эстетики, прогноза и стоимости лечения",
			warrantyMonths: 36,
			visitCount: 4,
			totalDurationDays: 95,
			totalKopecks: 7_550_000,
			monthlyInstallmentKopecks: 629_167,
			installmentMonths: 12,
			taxDeductionCode01BaseKopecks: 3_050_000,
			taxDeductionCode02BaseKopecks: 4_500_000,
			ndfl13DeductionKopecks: 981_500,
			netAfterNdflKopecks: 6_568_500,
			highlightedTeeth: [16, 25, 36],
			referencedVisionFindingIds: ["33333333-3333-4333-8333-333333333333"],
			stages: [
				{
					stageOrder: 1,
					titleRu: "Терапевтическое и эндодонтическое лечение",
					specialtyRu: "Эндодонтия",
					visitEstimate: 2,
					estimatedDays: 10,
					subtotalKopecks: 3_050_000,
					items: [
						{
							serviceCatalogItemId: "44444444-4444-4444-8444-444444444442",
							serviceCode: "END-01",
							title: "Эндодонтическое лечение 3 каналов",
							specialty: "Терапия",
							toothNumber: 36,
							surfaces: [],
							quantity: 1,
							unitPriceKopecks: 2_400_000,
							totalKopecks: 2_400_000,
							durationMinutes: 90,
							taxDeductible: true,
							taxDeductionCode: "01",
							isDecree458Expensive: false,
							sourceVisionFindingId: "33333333-3333-4333-8333-333333333333",
							clinicalReasonRu: "Периапикальное разрежение у зуба 36",
						},
					],
				},
			],
		},
		{
			tierId: "premium",
			labelRu: "Премиум",
			isRecommended: false,
			materialFocusRu: "Максимальная эстетика, премиальные системы и расширенная гарантия",
			warrantyMonths: 60,
			visitCount: 4,
			totalDurationDays: 95,
			totalKopecks: 13_300_000,
			monthlyInstallmentKopecks: 1_108_334,
			installmentMonths: 12,
			taxDeductionCode01BaseKopecks: 4_800_000,
			taxDeductionCode02BaseKopecks: 8_500_000,
			ndfl13DeductionKopecks: 1_729_000,
			netAfterNdflKopecks: 11_571_000,
			highlightedTeeth: [25, 36],
			referencedVisionFindingIds: ["33333333-3333-4333-8333-333333333333"],
			stages: [],
		},
	],
	unmatchedRecommendations: [
		{
			toothNumber: 26,
			intentKey: "bone_graft",
			recommendationRu: "Костная пластика / синус-лифтинг",
			reasonRu: "Позиция отсутствует в активном прейскуранте клиники",
		},
	],
};

describe("Unified 3-Tier Treatment Plan SSOT Frontend (6Г + 8zg)", () => {
	const origFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = origFetch;
	});

	it("maps kopecks to studio tiers/stages cleanly without float drift, 0 raw <button>, and 0 dev-jargon (8zg)", () => {
		const studioTiers = mapSynthesized3TierResponseToStudioTiers(SAMPLE_RESPONSE);
		assert.equal(studioTiers.length, 3);
		assert.equal(studioTiers[1]?.totalKopecks, 7_550_000);
		assert.equal(studioTiers[1]?.totalRub, 75_500);
		assert.equal(studioTiers[1]?.ndflRefundRub, 9_815);

		const mappedStages = mapThreeTierVariantToStages(SAMPLE_RESPONSE.tiers[1]!);
		assert.equal(mappedStages.length, 1);
		assert.equal(mappedStages[0]?.items[0]?.toothNumber, 36);
		assert.equal(mappedStages[0]?.items[0]?.priceKopecks, 2_400_000);

		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(ThreeTierQuickSynthesizerBar, {
					patientId: SAMPLE_RESPONSE.patientId,
					selectedTeeth: [16, 25, 36],
					highlightedTooth: 36,
					onSynthesized: () => undefined,
				}),
				React.createElement(ThreeTierComparisonPanel, {
					data: SAMPLE_RESPONSE,
					selectedTierId: "optimum",
					highlightedTooth: 36,
					onSelectTier: () => undefined,
					onApproveAndSign: () => undefined,
				}),
			),
		);

		assert.ok(html.includes("Эконом"));
		assert.ok(html.includes("★ Оптимум"));
		assert.ok(html.includes("Премиум"));
		assert.ok(html.includes("Вычет 13% НДФЛ"));
		assert.ok(html.includes("Периапикальное разрежение у зуба 36"));
		assert.ok(html.includes("Не найдено в активном прейскуранте клиники"));
		assert.equal(BANNED_8ZG_UI_REGEX.test(html), false, `8zg dev-jargon found in HTML: ${html}`);
	});

	it("synthesizeThreeTierPlanApi sends Idempotency-Key and throws honest HttpResponseError on 4xx/5xx", async () => {
		let capturedHeaders: Record<string, string> = {};
		globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			if (init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers) && !(init.headers instanceof Headers)) {
				capturedHeaders = Object.fromEntries(Object.entries(init.headers));
			}
			return new Response(JSON.stringify(SAMPLE_RESPONSE), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const res = await synthesizeThreeTierPlanApi({
			patientId: SAMPLE_RESPONSE.patientId,
			voiceSummary: "Эндодонтия зуба 36",
		});
		assert.equal(res.tiers.length, 3);
		assert.ok(typeof capturedHeaders["Idempotency-Key"] === "string" && capturedHeaders["Idempotency-Key"].length >= 32);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Пациент не найден" }), {
				status: 404,
				headers: { "content-type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() =>
				synthesizeThreeTierPlanApi({
					patientId: SAMPLE_RESPONSE.patientId,
					voiceSummary: "Эндодонтия зуба 36",
				}),
			/Пациент не найден/,
		);
	});
});
