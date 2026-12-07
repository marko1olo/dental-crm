import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateClinicLoss } from "../data/lossCalculator";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { CASE_STUDIES, CHANGELOG_ENTRIES, FEATURE_PAGES, SUITABLE_ROLES } from "../data/siteCatalog";
import { TARIFF_PLANS, calculateTariffQuote } from "../data/tariffsConfig";
import { LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";
import { WheelerHeroIsland, computeHeroPlanTotals } from "../islands/WheelerHeroIsland";
import { WhiteLabelPhonePreviewIsland, buildShortClinicName } from "../islands/WhiteLabelPhonePreviewIsland";
import { BaseLayout } from "../layouts/BaseLayout";
import { HomePage } from "../pages/HomePage";
import {
	ChangelogPage,
	DemoPage,
	PartnerPage,
	TariffsPage,
	TrustPage,
} from "../pages/TariffsAndDemoPages";

const BANNED_8ZG_WORDS = [
	/\bLLM\b/i,
	/\bRAG\b/i,
	/\bReAct\b/i,
	/\bBiDi\b/i,
	/\bWebSocket\b/i,
	/\bindexeddb\b/i,
	/\bUUID\b/i,
	/\bAPI\b/,
	/043\/у/i,
	/804н/i,
	/1\s*клик/i,
	/->/,
];

function extractVisibleText(html: string): string {
	return html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

describe("Horizon-G2 Website Domain & Islands", () => {
	it("1. Tariff math uses exact integer kopecks across periods and chair counts", () => {
		const free = calculateTariffQuote({
			tariffCode: "start_free",
			chairsCount: 5,
			periodMonths: 12,
		});
		assert.equal(free.totalPayableKopecks, 0);
		assert.equal(free.chairsCount, 1);

		const solo12 = calculateTariffQuote({
			tariffCode: "solo_1_3",
			chairsCount: 3,
			periodMonths: 12,
		});
		assert.equal(solo12.totalPayableKopecks, 3_900 * 12 * 100);
		assert.equal(solo12.periodDiscountKopecks, (4_900 - 3_900) * 12 * 100);

		const pro6 = calculateTariffQuote({
			tariffCode: "clinic_pro",
			chairsCount: 7, // 5 included + 2 extra * 600 RUB
			periodMonths: 6,
		});
		const grossMonthlyKopecks = (6_500 + 2 * 600) * 100;
		const gross6 = grossMonthlyKopecks * 6;
		const expected6 = gross6 - Math.trunc((gross6 * 1000) / 10_000);
		assert.equal(pro6.totalPayableKopecks, expected6);
		assert.ok(Number.isInteger(pro6.totalPayableKopecks));
		assert.equal(TARIFF_PLANS.length, 4);
	});

	it("2. Loss calculator returns deterministic kopecks and clamps out-of-range inputs", () => {
		const baseline = calculateClinicLoss({
			chairsCount: 3,
			avgCheckRubles: 12_500,
			primaryPatientsPerMonth: 45,
		});
		assert.ok(Number.isInteger(baseline.totalMonthlyLeakKopecks));
		assert.equal(
			baseline.totalMonthlyLeakKopecks,
			baseline.stalledPlansLossKopecks +
				baseline.emptySlotsLossKopecks +
				baseline.missedRecallsLossKopecks,
		);
		assert.ok(baseline.annualRecoverableKopecks > baseline.totalMonthlyLeakKopecks);
		assert.ok(baseline.annualTcoSavingsVsCompetitorKopecks > 0);
		assert.equal(baseline.recommendedTariffName, "Соло и кабинет");

		const clamped = calculateClinicLoss({
			chairsCount: 99,
			avgCheckRubles: 100,
			primaryPatientsPerMonth: 1,
		});
		assert.equal(clamped.chairsCount, 15);
		assert.equal(clamped.avgCheckKopecks, 150_000);
		assert.equal(clamped.primaryPatientsPerMonth, 5);
	});

	it("3. WheelerHeroIsland scopes SVG shader #ids with unique useId() per instance", () => {
		const html = renderToStaticMarkup(
			<div>
				<WheelerHeroIsland initialScenario="implant_36" />
				<WheelerHeroIsland initialScenario="three_tier" />
			</div>,
		);

		const archMatches: string[] = [];
		const archRe = /data-arch-uid="([^"]+)"/g;
		let archMatch = archRe.exec(html);
		while (archMatch !== null) {
			if (archMatch[1]) archMatches.push(archMatch[1]);
			archMatch = archRe.exec(html);
		}
		assert.equal(archMatches.length, 2);
		assert.notEqual(archMatches[0], archMatches[1]);

		const defsIds: string[] = [];
		const defsRe = /<defs id="([^"]+)"/g;
		let defsMatch = defsRe.exec(html);
		while (defsMatch !== null) {
			if (defsMatch[1]) defsIds.push(defsMatch[1]);
			defsMatch = defsRe.exec(html);
		}
		assert.equal(defsIds.length, 2);
		assert.notEqual(defsIds[0], defsIds[1]);
		assert.ok(html.includes(`url(#${archMatches[0]}-titanium)`));
		assert.ok(html.includes(`url(#${archMatches[1]}-titanium)`));

		const norma = computeHeroPlanTotals([], "norma");
		assert.equal(norma.optimumTotalKopecks, 0);
		const plan = computeHeroPlanTotals([36, 24, 36], "three_tier");
		assert.equal(plan.rows.length, 2);
		assert.equal(plan.optimumTotalKopecks, (69_000 + 9_500) * 100);
	});

	it("4. WhiteLabelPhonePreviewIsland keeps push preview free of medical PHI and builds <=12 char short name", () => {
		assert.equal(buildShortClinicName(""), "Моя клиника");
		assert.equal(buildShortClinicName("Дента Люкс"), "Дента Люкс");
		assert.equal(buildShortClinicName("Стоматология Премиум Плюс").length <= 12, true);

		const html = renderToStaticMarkup(<WhiteLabelPhonePreviewIsland defaultClinicName="Белая Жемчужина" />);
		assert.ok(html.includes("Белая Жемчужина"));
		assert.ok(html.includes("Ждём вас завтра в 14:30"));
		assert.ok(!/пульпит|удаление|имплант/i.test(html));
	});

	it("5. All React islands render cleanly with Russian UI and zero dev-jargon (8zg)", () => {
		const islandsHtml = renderToStaticMarkup(
			<div>
				<WheelerHeroIsland />
				<LossCalculatorIsland />
				<WhiteLabelPhonePreviewIsland />
				<SelfServiceCheckoutIsland />
			</div>,
		);
		const text = extractVisibleText(islandsHtml);
		for (const pattern of BANNED_8ZG_WORDS) {
			assert.equal(
				pattern.test(text),
				false,
				`Обнаружен запрещённый 8zg маркер ${pattern} в UI островов`,
			);
		}
		assert.ok(text.includes("152-ФЗ"));
		assert.ok(text.includes("69"));
	});

	it("6. All core pages & SEO clusters render without 8zg jargon and cover all required vendors/roles/features", () => {
		assert.equal(COMPETITOR_MIGRATIONS.length, 6);
		assert.equal(FEATURE_PAGES.length, 7);
		assert.equal(SUITABLE_ROLES.length, 5);
		assert.ok(CASE_STUDIES.length >= 3);
		assert.ok(CHANGELOG_ENTRIES.length >= 3);

		const pagesHtml = renderToStaticMarkup(
			<BaseLayout
				title="Test"
				description="Test"
				canonicalPath="/"
				cssHref="/assets/style.css"
				currentPath="/"
			>
				<HomePage />
				<TariffsPage />
				<DemoPage />
				<TrustPage />
				<ChangelogPage />
				<PartnerPage />
			</BaseLayout>,
		);
		const visible = extractVisibleText(pagesHtml);
		for (const pattern of BANNED_8ZG_WORDS) {
			assert.equal(
				pattern.test(visible),
				false,
				`Обнаружен запрещённый 8zg маркер ${pattern} на страницах сайта`,
			);
		}
		assert.ok(visible.includes("Открыть живое демо"));
		assert.ok(visible.includes("20% от каждого платежа"));
		assert.ok(visible.includes("Серверы строго в России"));
	});
});
