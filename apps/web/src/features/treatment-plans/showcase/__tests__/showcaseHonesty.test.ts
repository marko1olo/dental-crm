import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildShowcasePayloadFromStudio } from "../buildShowcasePayloadFromStudio";
import { PatientShowcaseStudio } from "../PatientShowcaseStudio";
import { PhotoToothPinOverlay } from "../PhotoToothPinOverlay";

describe("Treatment plan showcase helpers & UI invariants (08Y-3)", () => {
	it("buildShowcasePayloadFromStudio reuses Russian warranty pluralization and prefers priceKopecks over priceRub", () => {
		const payload = buildShowcasePayloadFromStudio({
			computedTiers: [
				{
					tierId: "optimum",
					title: "Оптимум",
					subtitle: "Сбалансированный вариант",
					badge: "Рекомендуем",
					isRecommended: true,
					stages: [],
					totalRub: 12000,
					totalKopecks: 1_234_567,
					discountRub: 0,
					durationVisits: 2,
					durationWeeks: 2,
					warrantyYears: 2,
				},
			],
			selectedTierId: "optimum",
			stages: [
				{
					id: "st-1",
					title: "Этап 1",
					stageKind: "stage_1_therapy",
					stageNumber: 1,
					status: "draft",
					items: [
						{
							id: "item-1",
							name: "Реставрация зуба",
							toothNumber: 16,
							priceRub: 100,
							priceKopecks: 15_050,
							discountRub: 0,
							quantity: 2,
							stageKind: "stage_1_therapy",
						},
					],
				},
			],
		});

		assert.equal(payload.guarantees[0]?.periodLabel, "2 года");
		assert.equal(payload.items[0]?.priceKopecks, 15_050);
		assert.equal(payload.items[0]?.totalKopecks, 30_100);
		assert.equal(payload.tiers[0]?.netTotalKopecks, 1_234_567);
	});

	it("PatientShowcaseStudio formats priceFrozenUntil safely in clinic timezone and ignores invalid dates", () => {
		const basePayload = buildShowcasePayloadFromStudio({
			computedTiers: [],
			selectedTierId: "optimum",
			stages: [],
		});

		const validHtml = renderToStaticMarkup(
			React.createElement(PatientShowcaseStudio, {
				payload: {
					...basePayload,
					tiers: [
						{
							id: "optimum",
							title: "Оптимум",
							description: "Базовый",
							netTotalKopecks: 500_000,
							discountKopecks: 0,
							monthly12mKopecks: 41_667,
							taxDeduction13Kopecks: 65_000,
						},
					],
					priceFrozenUntil: "2026-12-31T22:30:00Z",
				},
			}),
		);
		// 2026-12-31T22:30:00Z in Europe/Samara (+04:00) or Europe/Moscow (+03:00) is 01.01.2027, never Invalid Date.
		assert.ok(validHtml.includes("01.01.2027"), `Expected clinic-tz date 01.01.2027, got: ${validHtml.slice(0, 600)}`);
		assert.equal(validHtml.includes("Invalid Date"), false);

		const invalidHtml = renderToStaticMarkup(
			React.createElement(PatientShowcaseStudio, {
				payload: {
					...basePayload,
					tiers: [
						{
							id: "optimum",
							title: "Оптимум",
							description: "Базовый",
							netTotalKopecks: 500_000,
							discountKopecks: 0,
							monthly12mKopecks: 41_667,
							taxDeduction13Kopecks: 65_000,
						},
					],
					priceFrozenUntil: "not-a-date",
				},
			}),
		);
		assert.equal(invalidHtml.includes("Цена зафиксирована до"), false);
		assert.equal(invalidHtml.includes("Invalid Date"), false);
	});

	it("PhotoToothPinOverlay clamps out-of-range pin coordinates and removes !important overrides", () => {
		const html = renderToStaticMarkup(
			React.createElement(PhotoToothPinOverlay, {
				photos: [
					{
						id: "p1",
						slotId: "front",
						label: "До лечения",
						stage: "before",
						imageUrl: "https://cdn.example.test/p1.jpg",
						toothNumbers: ["11"],
						pins: [{ id: "pin-11", toothNumber: "11", xPercent: -10, yPercent: 120 }],
					},
				],
				selectedTooth: "11",
				onSelectTooth: () => undefined,
			}),
		);

		assert.ok(html.includes("left:5%;top:95%"));
		assert.equal(html.includes("!border-"), false);
		assert.ok(html.includes("max-md:hidden"));
	});

	it("PatientShowcaseStudio shows honest Empty State without 0 ₽ cards/installments/CTA when plan has no items or amounts", () => {
		const emptyPayload = buildShowcasePayloadFromStudio({
			computedTiers: [
				{
					tierId: "economy",
					title: "Эконом",
					subtitle: "Базовый",
					badge: "Эконом",
					isRecommended: false,
					stages: [],
					totalRub: 0,
					totalKopecks: 0,
					discountRub: 0,
					durationVisits: 0,
					durationWeeks: 0,
					warrantyYears: 1,
				},
				{
					tierId: "optimum",
					title: "Оптимум",
					subtitle: "Оптимальный",
					badge: "Рекомендуем",
					isRecommended: true,
					stages: [],
					totalRub: 0,
					totalKopecks: 0,
					discountRub: 0,
					durationVisits: 0,
					durationWeeks: 0,
					warrantyYears: 3,
				},
				{
					tierId: "premium",
					title: "Премиум",
					subtitle: "Расширенный",
					badge: "Эстетика",
					isRecommended: false,
					stages: [],
					totalRub: 0,
					totalKopecks: 0,
					discountRub: 0,
					durationVisits: 0,
					durationWeeks: 0,
					warrantyYears: 5,
				},
			],
			selectedTierId: "optimum",
			stages: [],
		});

		assert.equal(emptyPayload.timelineSummaryText, "");

		const html = renderToStaticMarkup(
			React.createElement(PatientShowcaseStudio, {
				payload: emptyPayload,
				onPrimaryAction: () => undefined,
				onEditPlan: () => undefined,
			}),
		);

		assert.ok(html.includes('data-testid="showcase-empty-state"'));
		assert.ok(html.includes("В плане пока нет позиций для показа пациенту"));
		assert.ok(html.includes("Вернуться к этапам плана"));
		assert.equal(html.includes('data-testid="showcase-tiers-section"'), false);
		assert.equal(html.includes('data-testid="showcase-guarantees-section"'), false);
		assert.equal(html.includes('data-testid="showcase-primary-cta"'), false);
		assert.equal(html.includes("/ мес"), false);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false);
	});

	it("PatientShowcaseStudio keeps rendering a 100%-discounted warranty plan that has real items", () => {
		const discountedPayload = buildShowcasePayloadFromStudio({
			computedTiers: [
				{
					tierId: "optimum",
					title: "Оптимум",
					subtitle: "Гарантийное перелечивание",
					badge: "Рекомендуем",
					isRecommended: true,
					stages: [],
					totalRub: 0,
					totalKopecks: 0,
					discountRub: 5000,
					durationVisits: 1,
					durationWeeks: 1,
					warrantyYears: 2,
				},
			],
			selectedTierId: "optimum",
			stages: [
				{
					id: "st-w1",
					title: "Гарантийный осмотр",
					stageKind: "stage_1_therapy",
					stageNumber: 1,
					status: "agreed",
					items: [
						{
							id: "item-w1",
							name: "Коррекция пломбы по гарантии",
							toothNumber: 16,
							priceRub: 5000,
							priceKopecks: 500_000,
							discountRub: 5000,
							quantity: 1,
							stageKind: "stage_1_therapy",
						},
					],
				},
			],
		});

		const html = renderToStaticMarkup(
			React.createElement(PatientShowcaseStudio, {
				payload: discountedPayload,
			}),
		);

		assert.equal(html.includes('data-testid="showcase-empty-state"'), false);
		assert.ok(html.includes('data-testid="showcase-tiers-section"'));
		assert.ok(html.includes("Коррекция пломбы по гарантии"));
	});

	it("PatientShowcaseStudio rounds fractional monthly payments via shared roundKopecksToWholeRubles", () => {
		const basePayload = buildShowcasePayloadFromStudio({
			computedTiers: [],
			selectedTierId: "optimum",
			stages: [],
		});
		const html = renderToStaticMarkup(
			React.createElement(PatientShowcaseStudio, {
				payload: {
					...basePayload,
					tiers: [
						{
							id: "optimum",
							title: "Оптимум",
							description: "Базовый",
							netTotalKopecks: 500_000,
							discountKopecks: 0,
							monthly12mKopecks: 41_667,
							taxDeduction13Kopecks: 65_000,
						},
					],
				},
			}),
		);
		assert.ok(html.includes("417"));
		assert.equal(html.includes("416,67"), false);
	});
});
