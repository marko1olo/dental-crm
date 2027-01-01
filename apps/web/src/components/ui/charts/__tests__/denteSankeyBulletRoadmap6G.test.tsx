/**
 * apps/web/src/components/ui/charts/__tests__/denteSankeyBulletRoadmap6G.test.tsx
 *
 * 6G behavioral & mathematical tests for ROT-057:
 * 1. DenteSankeyFlow + buildSankeyLayout (anti-collision 1000/1/1/1, BigInt flow conservation, Bezier paths, empty/zero/NaN/negative guards, unique SVG IDs, table mode)
 * 2. DenteBulletBar + resolveBulletBarModel (corridor 65–85%, boundary values 0/64.9/65/85/85.1/140/-12/NaN, SettingsV2 overrides, unique IDs)
 * 3. TreatmentRoadmapPrintSvg + buildTreatmentRoadmapLayout + buildTreatmentRoadmapPrintSvgHtml (0/1/4/5/8 stages auto-wrap, zero card overlap, BigInt kopecks, XSS escaping, B&W print strokes)
 * 4. Live screen wiring: ExecutiveAnalyticsChartsSection (accounting-exact 3-column Sankey balancing debt vs advance + DenteBulletBar for doctors & recall + Russian plural) & TreatmentPlanContractPrint + DentePrintEngine.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { kopecksToRubles, toExactKopecks } from "@dental/shared";
import {
	DenteBulletBar,
	DenteFunnelChart,
	DenteProportionBar,
	DenteSankeyFlow,
	buildSankeyLayout,
	relaxVerticalLabelPositions,
	resolveBulletBarModel,
	wrapSvgLabelLines,
} from "../index";
import { ResponsiveModalSurface } from "../../ResponsiveModalSurface";
import {
	ExecutiveAnalyticsChartsSection,
	buildClinicCashflowSankeyModel,
} from "../../../analytics/studio/ExecutiveAnalyticsChartsSection";
import {
	createEmptyAnalyticsState,
	fetchClinicAnalyticsSSOT,
	type ClinicAnalyticsSSOT,
} from "../../../analytics/analyticsCatalogData";
import {
	TreatmentRoadmapPrintSvg,
	buildTreatmentRoadmapLayout,
	buildTreatmentRoadmapPrintSvgHtml,
	mapTreatmentPlanStagesToRoadmap,
	type TreatmentRoadmapStageInput,
} from "../../../treatment-plans/TreatmentRoadmapPrintSvg";
import { TreatmentPlanContractPrint } from "../../../treatment-plans/TreatmentPlanContractPrint";
import { formatContractToothStateRu } from "../../../treatment-plans/TreatmentPlanContractClinicPatientInfo";
import type { TreatmentPlanStage, TreatmentPlanTier } from "../../../treatment-plans/types";
import { buildTreatmentPlanPrintHtml } from "../../../print/DentePrintEngine";

function extractAllSvgElementIds(html: string): string[] {
	return [...html.matchAll(/<(?:linearGradient|clipPath|radialGradient|pattern)\b[^>]*\bid="([^"]+)"/gi)]
		.map((m) => m[1] ?? "")
		.filter(Boolean);
}

function assertCleanClinicalUiMarkup(html: string, contextName: string): void {
	const visibleText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
	assert.equal(
		/(?:043\/у|804н|54-ФЗ|257\/у)/i.test(visibleText),
		false,
		`[${contextName}] Regulatory codes leaked into UI: ${visibleText.slice(0, 180)}`,
	);
	assert.equal(
		/(?:в\s*1\s*клик|1-клик|\bindexeddb\b|\bUUID\b)/i.test(visibleText),
		false,
		`[${contextName}] Dev jargon leaked into UI: ${visibleText.slice(0, 180)}`,
	);
	assert.equal(html.includes("NaN"), false, `[${contextName}] NaN leaked into DOM`);
	assert.equal(html.includes("Infinity"), false, `[${contextName}] Infinity leaked into DOM`);
}

function buildAnalyticsFixture(overrides: Partial<ClinicAnalyticsSSOT> = {}): ClinicAnalyticsSSOT {
	const base = createEmptyAnalyticsState("month");
	return {
		...base,
		isEmpty: false,
		revenueKopecks: 32_000_000,
		revenueFormatted: "320 000 ₽",
		averageCheckKopecks: 1_600_000,
		averageCheckFormatted: "16 000 ₽",
		chairOccupancyPercent: 76,
		chairOccupancyStatus: "optimal",
		rebookingRatePercent: 74,
		rebookingStatus: "healthy",
		totalVisitsCount: 20,
		completedVisitsCount: 20,
		activeDoctorsCount: 2,
		paymentBreakdown: {
			cardDmsKopecks: 18_000_000,
			sbpKopecks: 8_000_000,
			cashKopecks: 4_000_000,
			depositKopecks: 2_000_000,
			totalKopecks: 32_000_000,
			methods: [
				{ id: "card", label: "Банковские карты", amountKopecks: 18_000_000, percent: 56, formatted: "180 000 ₽" },
				{ id: "sbp", label: "СБП QR-код", amountKopecks: 8_000_000, percent: 25, formatted: "80 000 ₽" },
				{ id: "cash", label: "Наличные (касса)", amountKopecks: 4_000_000, percent: 13, formatted: "40 000 ₽" },
				{ id: "deposit", label: "Аванс / Депозит", amountKopecks: 2_000_000, percent: 6, formatted: "20 000 ₽" },
			],
		},
		serviceStructure: [
			{ category: "Терапия", count: 10, revenueKopecks: 15_000_000, sharePercent: 50, formattedRevenue: "150 000 ₽" },
			{ category: "Ортопедия", count: 5, revenueKopecks: 11_000_000, sharePercent: 25, formattedRevenue: "110 000 ₽" },
			{ category: "Хирургия", count: 3, revenueKopecks: 4_000_000, sharePercent: 15, formattedRevenue: "40 000 ₽" },
			{ category: "Гигиена", count: 2, revenueKopecks: 2_000_000, sharePercent: 10, formattedRevenue: "20 000 ₽" },
		],
		doctors: [
			{
				id: "doc-1",
				name: "Орлов Алексей Викторович",
				specialty: "Терапевт",
				revenueKopecks: 20_000_000,
				revenueFormatted: "200 000 ₽",
				visitsCount: 1,
				chairHours: 14.5,
				averageCheckKopecks: 2_000_000,
				averageCheckFormatted: "20 000 ₽",
				rebookingPercent: 82,
			},
			{
				id: "doc-2",
				name: "Воронова Елена Сергеевна",
				specialty: "Ортопед",
				revenueKopecks: 12_000_000,
				revenueFormatted: "120 000 ₽",
				visitsCount: 2,
				chairHours: 9.0,
				averageCheckKopecks: 1_200_000,
				averageCheckFormatted: "12 000 ₽",
				rebookingPercent: 54,
			},
		],
		recallCohorts: [
			{
				cohortKey: "3m",
				cohortLabel: "Контроль 3 мес.",
				monthsInactive: 3,
				patientsCount: 14,
				recallRatePercent: 78,
				recommendedService: "Профосмотр после лечения",
				messageTemplate: "Приглашаем на осмотр.",
			},
			{
				cohortKey: "6m",
				cohortLabel: "Гигиена 6 мес.",
				monthsInactive: 6,
				patientsCount: 22,
				recallRatePercent: 58,
				recommendedService: "Профгигиена полости рта",
				messageTemplate: "Приглашаем на гигиену.",
			},
		],
		...overrides,
	};
}

function makePlanStages(count: number): readonly TreatmentPlanStage[] {
	return Array.from({ length: count }, (_, idx) => {
		const num = idx + 1;
		const kop = toExactKopecks(1_250_000 * num + 50); // fractional .50 kopecks to prove zero /100 float loss!
		const rub = Math.round(kopecksToRubles(kop));
		return {
			id: `st-${num}`,
			stageNumber: num,
			stageKind: "stage_1_therapy",
			title: `Этап ${num}: Клиническая реабилитация ${num}`,
			subtitle: "Комплексный этап",
			clinicalGoal: "Восстановление жевательной функции",
			totalRub: rub,
			totalKopecks: kop,
			estimatedVisits: num,
			estimatedWeeks: num + 1,
			status: num === 1 ? "completed" : num === 2 ? "in_progress" : "draft",
			items: [
				{
					id: `item-${num}`,
					serviceCode: `SRV-${num}`,
					name: `Процедура этапа ${num}`,
					code804n: "A16.07.002",
					toothNumber: 11 + idx,
					priceRub: rub,
					unitPriceRub: rub,
					priceKopecks: kop,
					quantity: 1,
					discountRub: 0,
					stageKind: "stage_1_therapy",
					isCompleted: num === 1,
				},
			],
		};
	});
}

describe("ROT-057 Part 1A: DenteSankeyFlow & buildSankeyLayout (pure math + UI)", () => {
	test("extreme skew 100_000_000n / 10_000n / 10_000n / 10_000n preserves exact BigInt balance and strictly prevents label Y collisions", () => {
		const minLabelGapPx = 32;
		const layout = buildSankeyLayout(
			[
				{ id: "card", label: "Банковские карты", column: 0 },
				{ id: "cash", label: "Наличные (касса)", column: 0 },
				{ id: "sbp", label: "СБП QR-код", column: 0 },
				{ id: "dep", label: "Аванс и депозит", column: 0 },
				{ id: "therapy", label: "Терапевтическая стоматология", column: 1 },
				{ id: "ortho", label: "Ортопедия и коронки", column: 1 },
				{ id: "surg", label: "Хирургическое отделение", column: 1 },
				{ id: "hyg", label: "Профессиональная гигиена", column: 1 },
			],
			[
				{ source: "card", target: "therapy", value: 100_000_000n },
				{ source: "cash", target: "ortho", value: 10_000n },
				{ source: "sbp", target: "surg", value: 10_000n },
				{ source: "dep", target: "hyg", value: 10_000n },
			],
			{ height: 220, minLabelGapPx },
		);

		assert.equal(layout.isEmpty, false);
		assert.equal(layout.totalValue, 100_030_000n, "Exact BigInt flow total must be preserved");
		assert.equal(layout.columnCount, 2);

		// Strict flow conservation: sum(left outflows) === sum(right inflows) === totalValue
		const col0Nodes = layout.nodes.filter((n) => n.column === 0).sort((a, b) => a.labelY - b.labelY);
		const col1Nodes = layout.nodes.filter((n) => n.column === 1).sort((a, b) => a.labelY - b.labelY);
		const sumOut = col0Nodes.reduce((acc, n) => acc + n.outflowValue, 0n);
		const sumIn = col1Nodes.reduce((acc, n) => acc + n.inflowValue, 0n);
		assert.equal(sumOut, 100_030_000n);
		assert.equal(sumIn, 100_030_000n);

		// Mathematical pairwise anti-collision check on BOTH columns + strict viewBox containment
		for (const colNodes of [col0Nodes, col1Nodes]) {
			assert.equal(colNodes.length, 4);
			for (let i = 0; i < colNodes.length; i += 1) {
				const node = colNodes[i];
				assert.ok(node);
				if (!node) continue;
				assert.ok(node.height >= 3, `Node ${node.id} bar height must be positive: ${node.height}`);
				assert.ok(
					node.labelY > 0 && node.labelY < layout.height,
					`Node ${node.id} labelY=${node.labelY} escaped [0, ${layout.height}]`,
				);
				if (i > 0) {
					const prev = colNodes[i - 1];
					assert.ok(prev);
					if (!prev) continue;
					const gap = node.labelY - prev.labelY;
					assert.ok(
						gap >= minLabelGapPx - 0.01,
						`Label collision between ${prev.id} (${prev.labelY}) and ${node.id} (${node.labelY}): gap=${gap} < ${minLabelGapPx}`,
					);
				}
			}
		}

		// Verify cubic Bezier paths M ... C ... L ... C ... Z with zero NaN/Infinity
		for (const link of layout.links) {
			assert.match(link.pathD, /^M\s+[\d.-]+\s+[\d.-]+\s+C\s+.+\s+L\s+.+\s+C\s+.+\s+Z$/);
			assert.equal(link.pathD.includes("NaN"), false);
			assert.equal(link.pathD.includes("Infinity"), false);
			assert.ok(link.sourceY1 > link.sourceY0, "Ribbon source slice must have positive height");
			assert.ok(link.targetY1 > link.targetY0, "Ribbon target slice must have positive height");
		}
	});

	test("relaxVerticalLabelPositions separates clustered points inside bounds and wrapSvgLabelLines wraps without ellipsis slicing", () => {
		const relaxed = relaxVerticalLabelPositions([210, 212, 214, 216], 20, 240, 30);
		assert.equal(relaxed.length, 4);
		for (let i = 0; i < relaxed.length; i += 1) {
			const val = relaxed[i] ?? 0;
			assert.ok(val >= 20 && val <= 240, `Relaxed Y=${val} escaped [20, 240]`);
			if (i > 0) {
				assert.ok(val - (relaxed[i - 1] ?? 0) >= 29.99, "Pairwise separation >= 30px violated");
			}
		}

		const wrapped = wrapSvgLabelLines("Авансы и нераспределённые оплаты", 18, 2);
		assert.equal(wrapped.length, 2);
		assert.equal(wrapped.join(" ").includes("..."), false);
		assert.equal(wrapped.join(" ").includes("…"), false);
	});

	test("buildSankeyLayout safely handles empty, all-zero, negative, NaN, self-loop, and single-link inputs", () => {
		const empty = buildSankeyLayout([], []);
		assert.equal(empty.isEmpty, true);
		assert.equal(empty.totalValue, 0n);

		const toxic = buildSankeyLayout(
			[
				{ id: "a", label: "Источник", column: 0 },
				{ id: "b", label: "Назначение", column: 1 },
			],
			[
				{ source: "a", target: "b", value: 0 },
				{ source: "a", target: "b", value: -500_000 },
				{ source: "a", target: "b", value: Number.NaN },
				{ source: "a", target: "b", value: Number.POSITIVE_INFINITY },
				{ source: "a", target: "a", value: 100_000 },
				{ source: "missing", target: "b", value: 100_000 },
			],
		);
		assert.equal(toxic.isEmpty, true);
		assert.equal(toxic.links.length, 0);

		const single = buildSankeyLayout(
			[
				{ id: "card", label: "Карта", column: 0 },
				{ id: "therapy", label: "Терапия", column: 1 },
			],
			[{ source: "card", target: "therapy", value: 450_050n }],
		);
		assert.equal(single.isEmpty, false);
		assert.equal(single.totalValue, 450_050n);
		assert.equal(single.nodes.length, 2);
		assert.equal(single.links.length, 1);
		assert.equal(single.links[0]?.shareOfTotalPct, 100);
	});

	test("DenteSankeyFlow isolates SVG gradient IDs across 2 instances, renders kopecks via money.ts, supports table mode & Empty State", () => {
		const nodes = [
			{ id: "card", label: "Банковские карты", column: 0 },
			{ id: "therapy", label: "Терапия", column: 1 },
		];
		const links = [{ source: "card", target: "therapy", value: 150_050n }];

		const dualHtml = renderToStaticMarkup(
			<div>
				<DenteSankeyFlow nodes={nodes} links={links} showKopecks testId="sankey-1" />
				<DenteSankeyFlow nodes={nodes} links={links} showKopecks testId="sankey-2" />
			</div>,
		);
		assertCleanClinicalUiMarkup(dualHtml, "DenteSankeyFlow.dual");
		const ids = extractAllSvgElementIds(dualHtml);
		assert.equal(ids.length, 2, "Two Sankey diagrams must emit 2 distinct linearGradient IDs");
		assert.equal(new Set(ids).size, ids.length, `Duplicate SVG gradient IDs: ${ids.join(", ")}`);
		assert.ok(dualHtml.includes("1\u00a0500,50\u00a0₽"), "Must format BigInt kopecks cleanly via money.ts");
		assert.ok(dualHtml.includes("Поток") && dualHtml.includes("Таблица"));
		assert.ok(dualHtml.includes('data-testid="sankey-1-mobile-list"'), "Must include 390px mobile grouped flow fallback");

		const tableHtml = renderToStaticMarkup(
			<DenteSankeyFlow
				nodes={nodes}
				links={links}
				defaultViewMode="table"
				showKopecks
				testId="sankey-tbl"
			/>,
		);
		assert.ok(tableHtml.includes('data-testid="sankey-tbl-table"'));
		assert.ok(tableHtml.includes("Банковские карты"));
		assert.ok(tableHtml.includes("100%"));

		const emptyHtml = renderToStaticMarkup(
			<DenteSankeyFlow
				nodes={nodes}
				links={[{ source: "card", target: "therapy", value: 0 }]}
				emptyTitle="Поток оплат появится после первых чеков"
				testId="sankey-empty"
			/>,
		);
		assertCleanClinicalUiMarkup(emptyHtml, "DenteSankeyFlow.empty");
		assert.ok(emptyHtml.includes("Поток оплат появится после первых чеков"));
		assert.equal(emptyHtml.includes('data-testid="sankey-empty-ribbons"'), false);
	});

	test("[P1-1 / P1-2 / P0-2] 3-column Sankey with 5+ multi-line labels has 0 SVG bounding-box overlaps, honest 'Откуда/Куда' table headers, and flex-col mobile buttons across Sankey/Funnel/ProportionBar", () => {
		const multiLineNodes = [
			{ id: "card", label: "Банковские карты", column: 0 },
			{ id: "sbp", label: "СБП QR-код", column: 0 },
			{ id: "cash", label: "Наличные (касса)", column: 0 },
			{ id: "dep", label: "Аванс и депозит", column: 0 },
			{ id: "hub", label: "Оборот клиники", column: 1 },
			{ id: "t1", label: "Терапевтическая стоматология", column: 2 },
			{ id: "t2", label: "Ортопедическое протезирование", column: 2 },
			{ id: "t3", label: "Хирургическая имплантация", column: 2 },
			{ id: "t4", label: "Профессиональная гигиена", column: 2 },
			{ id: "t5", label: "Авансы и нераспределено", column: 2 },
			{ id: "t6", label: "Прочие направления клиники", column: 2 },
		];
		const multiLineLinks = [
			{ source: "card", target: "hub", value: 30_000_000n },
			{ source: "sbp", target: "hub", value: 12_000_000n },
			{ source: "cash", target: "hub", value: 5_000_000n },
			{ source: "dep", target: "hub", value: 1_000_000n },
			{ source: "hub", target: "t1", value: 45_000_000n },
			{ source: "hub", target: "t2", value: 1_500_000n },
			{ source: "hub", target: "t3", value: 600_000n },
			{ source: "hub", target: "t4", value: 400_000n },
			{ source: "hub", target: "t5", value: 300_000n },
			{ source: "hub", target: "t6", value: 200_000n },
		];

		const layout = buildSankeyLayout(multiLineNodes, multiLineLinks, { height: 264 });
		assert.equal(layout.columnCount, 3);
		assert.ok(layout.height > 264, `Canvas height (${layout.height}) must grow dynamically for 6 multi-line nodes`);

		const col2 = layout.nodes.filter((n) => n.column === 2).sort((a, b) => a.labelY - b.labelY);
		assert.equal(col2.length, 6);
		// Reconstruct SVG rendered text bounding boxes using actual dy metrics from DenteSankeyFlow:
		// 1-line title + value line ~= 28px; 2-line title + value line ~= 41px
		const bboxOf = (n: (typeof col2)[number]) => {
			const linesCount = n.labelLines.length;
			const top = linesCount > 1 ? n.labelY - 19 : n.labelY - 13;
			const bottom = linesCount > 1 ? n.labelY + 22 : n.labelY + 15;
			return { top, bottom };
		};
		for (let i = 0; i < col2.length; i += 1) {
			const curr = col2[i];
			assert.ok(curr);
			if (!curr) continue;
			const bCurr = bboxOf(curr);
			assert.ok(bCurr.top >= 0, `Label top escaped viewBox for ${curr.id}: ${bCurr.top}`);
			assert.ok(bCurr.bottom <= layout.height, `Label bottom escaped viewBox for ${curr.id}: ${bCurr.bottom} > ${layout.height}`);
			if (i > 0) {
				const prev = col2[i - 1];
				assert.ok(prev);
				if (!prev) continue;
				const bPrev = bboxOf(prev);
				assert.ok(
					bPrev.bottom <= bCurr.top,
					`SVG multi-line label overlap between ${prev.id} (bottom=${bPrev.bottom}) and ${curr.id} (top=${bCurr.top})`,
				);
			}
		}

		// P1-2: 3-column table view must display honest "Откуда" / "Куда" column headers
		const table3Html = renderToStaticMarkup(
			<DenteSankeyFlow
				nodes={multiLineNodes}
				links={multiLineLinks}
				sourceColumnTitle="Оплаты (касса)"
				middleColumnTitle="Оборот"
				targetColumnTitle="Направления услуг"
				defaultViewMode="table"
				testId="sankey-3col-tbl"
			/>,
		);
		assert.ok(table3Html.includes(">Откуда<"), "3-column Sankey table must use 'Откуда' column header");
		assert.ok(table3Html.includes(">Куда<"), "3-column Sankey table must use 'Куда' column header");
		assert.equal(table3Html.includes(">Оплаты (касса)<"), false, "3-column table must not label 'Оборот клиники' rows as 'Оплаты (касса)'");

		// P0-2: Mobile flow buttons + Blast-Radius Funnel & ProportionBar must declare flex flex-col items-stretch
		const flowHtml = renderToStaticMarkup(
			<DenteSankeyFlow nodes={multiLineNodes} links={multiLineLinks} testId="sankey-mob" />,
		);
		assert.ok(flowHtml.includes("flex flex-col items-stretch"), "Sankey mobile row button must override mobile-touch.css inline-flex");

		const funnelHtml = renderToStaticMarkup(
			<DenteFunnelChart
				stages={[
					{ key: "s1", label: "Консультация", count: 10 },
					{ key: "s2", label: "План лечения", count: 6 },
				]}
				onStageClick={() => {}}
			/>,
		);
		assert.ok(funnelHtml.includes("flex flex-col items-stretch"), "DenteFunnelChart interactive button must use flex-col items-stretch");

		const propHtml = renderToStaticMarkup(
			<DenteProportionBar
				segments={[
					{ key: "card", label: "Карта", amountKopecks: 100_000n },
					{ key: "cash", label: "Наличные", amountKopecks: 50_000n },
				]}
				onSelectSegment={() => {}}
			/>,
		);
		assert.ok(propHtml.includes("flex flex-col items-stretch"), "DenteProportionBar interactive button must use flex-col items-stretch");
	});
});

describe("ROT-057 Part 1B: DenteBulletBar & resolveBulletBarModel", () => {
	test("boundary classification on 65–85% corridor: 0%, 64.9%, 65%, 85%, 85.1%, 140% (visual clamped, honest text), -12%, NaN", () => {
		const m0 = resolveBulletBarModel({ valuePct: 0, targetPreset: "chair_occupancy", mode: "corridor" });
		assert.equal(m0.status, "below");
		assert.equal(m0.barWidthPct, 0);
		assert.equal(m0.displayValue, "0%");
		assert.deepEqual(m0.corridor, [65, 85]);

		const m649 = resolveBulletBarModel({ valuePct: 64.9, targetPreset: "chair_occupancy", mode: "corridor" });
		assert.equal(m649.status, "below");
		assert.equal(m649.barColorVar, "var(--chart-warning, var(--warn-fg))");

		const m65 = resolveBulletBarModel({ valuePct: 65, targetPreset: "chair_occupancy", mode: "corridor" });
		assert.equal(m65.status, "optimal");
		assert.equal(m65.barColorVar, "var(--primary)");

		const m85 = resolveBulletBarModel({ valuePct: 85, targetPreset: "chair_occupancy", mode: "corridor" });
		assert.equal(m85.status, "optimal");

		const m851 = resolveBulletBarModel({ valuePct: 85.1, targetPreset: "chair_occupancy", mode: "corridor" });
		assert.equal(m851.status, "overload");
		assert.equal(m851.barColorVar, "var(--chart-negative)");

		const m140 = resolveBulletBarModel({ valuePct: 140, targetPreset: "rebooking", targetPct: 70, mode: "at_least" });
		assert.equal(m140.status, "optimal");
		assert.equal(m140.barWidthPct, 100, "Visual fill must clamp strictly to 100%");
		assert.equal(m140.displayValue, "140%", "Text figure must stay honest at 140%");

		const mNeg = resolveBulletBarModel({ valuePct: -12, targetPreset: "rebooking", targetPct: 70, mode: "at_least" });
		assert.equal(mNeg.status, "below");
		assert.equal(mNeg.barWidthPct, 0, "Negative values clamp visual fill to 0%");
		assert.equal(mNeg.displayValue, "-12%", "Negative text figure stays honest");

		const mNan = resolveBulletBarModel({ valuePct: Number.NaN, targetPreset: "rebooking" });
		assert.equal(mNan.isMissing, true);
		assert.equal(mNan.status, "empty");
		assert.equal(mNan.displayValue, "—");

		// SettingsV2 override takes effect via resolveChartTargetZone
		const overridden = resolveBulletBarModel({
			valuePct: 72,
			targetPreset: "rebooking",
			mode: "corridor",
			kpiOverrides: { "clinic.kpi.rebooking_norm_range": [75, 90] },
		});
		assert.deepEqual(overridden.corridor, [75, 90]);
		assert.equal(overridden.status, "below");
	});

	test("DenteBulletBar renders isolated label IDs across 2 instances, target corridor, target marker, and tabular figures", () => {
		const html = renderToStaticMarkup(
			<div>
				<DenteBulletBar
					valuePct={82}
					targetPreset="rebooking"
					targetPct={70}
					mode="at_least"
					label="Повторная явка (терапия)"
					showTargetLegend
					testId="bullet-1"
				/>
				<DenteBulletBar
					valuePct={54}
					targetPreset="rebooking"
					targetPct={70}
					mode="at_least"
					label="Повторная явка (ортопедия)"
					testId="bullet-2"
				/>
			</div>,
		);
		assertCleanClinicalUiMarkup(html, "DenteBulletBar");
		assert.ok(html.includes('data-bullet-status="optimal"'));
		assert.ok(html.includes('data-bullet-status="below"'));
		assert.ok(html.includes('data-bullet-corridor="65-85"'));
		assert.ok(html.includes('data-target-pct="70"'));
		assert.ok(html.includes("82%") && html.includes("54%"));
		assert.ok(html.includes("В норме") && html.includes("Ниже нормы"));
		assert.ok(html.includes("dente-money"));

		const labelIds = [...html.matchAll(/\bid="([^"]*bullet-label)"/g)].map((m) => m[1] ?? "");
		assert.equal(labelIds.length, 2);
		assert.equal(new Set(labelIds).size, 2, `Duplicate label IDs: ${labelIds.join(", ")}`);

		// P0-3: Real 0% renders a visible min-w-[3px] tick, while NaN renders "Без оценки" with no fill bar
		const zeroAndMissingHtml = renderToStaticMarkup(
			<div>
				<DenteBulletBar valuePct={0} targetPreset="rebooking" targetPct={70} mode="at_least" testId="bullet-zero" />
				<DenteBulletBar valuePct={Number.NaN} targetPreset="rebooking" targetPct={70} mode="at_least" testId="bullet-nan" />
			</div>,
		);
		assert.ok(zeroAndMissingHtml.includes('data-testid="bullet-zero-fill"') && zeroAndMissingHtml.includes("min-w-[3px]"));
		assert.equal(zeroAndMissingHtml.includes('data-testid="bullet-nan-fill"'), false);
		assert.ok(zeroAndMissingHtml.includes("Без оценки"));
	});

	test("[P0-3] fetchClinicAnalyticsSSOT preserves real rebookingPercent, null when doctor has 0 base, and honest attendance fallback", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					data: {
						isEmpty: false,
						kpis: {
							totalRevenueKopecks: 15_000_000,
							totalCompletedVisits: 10,
							totalAppointments: 12,
							chairOccupancyRatePercent: 75,
							paymentBreakdown: { cashKopecks: 5_000_000, cardDmsKopecks: 10_000_000, sbpKopecks: 0, depositKopecks: 0, totalKopecks: 15_000_000 },
						},
						topDoctors: [
							{ id: "d1", name: "Орлов А.В.", specialty: "Терапевт", revenueKopecks: 10_000_000, visitsCount: 6, chairHours: 5, attendancePercent: 92, rebookingPercent: 78 },
							{ id: "d2", name: "Новикова И.П.", specialty: "Хирург", revenueKopecks: 0, visitsCount: 0, chairHours: 0, attendancePercent: 100, rebookingPercent: null },
							{ id: "d3", name: "Воронов С.К.", specialty: "Ортопед", revenueKopecks: 5_000_000, visitsCount: 4, chairHours: 4, attendancePercent: 88 },
						],
						topProcedures: [],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		try {
			const res = await fetchClinicAnalyticsSSOT("month");
			assert.equal(res.doctors[0]?.rebookingPercent, 78);
			assert.equal(res.doctors[0]?.retentionMetricKind, "rebooking");
			assert.equal(res.doctors[1]?.rebookingPercent, null, "Explicit null from API must not turn into fake 0%");
			assert.equal(res.doctors[1]?.retentionMetricKind, "rebooking");
			assert.equal(res.doctors[2]?.rebookingPercent, 88, "Legacy payload without rebookingPercent falls back honestly to attendancePercent");
			assert.equal(res.doctors[2]?.retentionMetricKind, "attendance");

			const chartsHtml = renderToStaticMarkup(
				<ExecutiveAnalyticsChartsSection data={res} activeWhatsappCohort={null} onCopyWhatsapp={() => {}} />,
			);
			assert.ok(chartsHtml.includes("78%"));
			assert.ok(chartsHtml.includes("Без оценки"));
			assert.ok(chartsHtml.includes("Явка пациентов"));
			assert.ok(chartsHtml.includes("text-[var(--primary-text)]"), "Doctor rank/revenue must use --primary-text for WCAG dark contrast");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("ROT-057 Part 1C: TreatmentRoadmapPrintSvg (A4 vector print & XSS protection)", () => {
	test("0 stages -> null/empty; 1, 4, 5, and 8 stages auto-wrap at max 4/row with zero card overlaps inside viewBox", () => {
		assert.equal(buildTreatmentRoadmapLayout([]), null);
		assert.equal(renderToStaticMarkup(<TreatmentRoadmapPrintSvg stages={[]} />), "");
		assert.equal(buildTreatmentRoadmapPrintSvgHtml([]), "");

		for (const count of [1, 4, 5, 8]) {
			const stages: TreatmentRoadmapStageInput[] = Array.from({ length: count }, (_, idx) => ({
				stageNumber: idx + 1,
				title: `Этап ${idx + 1}: Клиническое восстановление ${idx + 1}`,
				estimatedWeeks: idx + 1,
				estimatedVisits: 2,
				totalKopecks: BigInt((idx + 1) * 1_500_000) + 50n,
				status: idx === 0 ? "completed" : idx === 1 ? "next" : "planned",
			}));
			const layout = buildTreatmentRoadmapLayout(stages);
			assert.ok(layout, `Layout must exist for ${count} stages`);
			if (!layout) continue;
			assert.equal(layout.cards.length, count);
			assert.equal(layout.rowCount, count <= 4 ? 1 : 2, `Expected ${count <= 4 ? 1 : 2} rows for ${count} stages`);

			const expectedTotalKop = stages.reduce((acc, s) => acc + BigInt(s.totalKopecks), 0n);
			assert.equal(layout.totalKopecks, expectedTotalKop, "Total BigInt kopecks must match exact sum");

			// Verify zero out-of-bounds and zero pairwise card overlaps
			for (let i = 0; i < layout.cards.length; i += 1) {
				const a = layout.cards[i];
				assert.ok(a);
				if (!a) continue;
				assert.ok(a.x >= 0 && a.x + a.width <= layout.width + 0.01, `Card ${a.stageNumber} escaped horizontal viewBox`);
				assert.ok(a.y >= 0 && a.y + a.height <= layout.height + 0.01, `Card ${a.stageNumber} escaped vertical viewBox`);
				assert.ok(a.amountText.includes(",50"), `Fractional kopecks must survive formatting: ${a.amountText}`);
				assert.ok(
					a.timingText.includes("2 визита"),
					`Patient A4 roadmap must use full Russian plural without 'виз.': ${a.timingText}`,
				);
				assert.equal(a.timingText.includes("виз."), false, "Abbreviation 'виз.' forbidden on patient A4 plan");

				for (let j = i + 1; j < layout.cards.length; j += 1) {
					const b = layout.cards[j];
					assert.ok(b);
					if (!b) continue;
					const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
					const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
					assert.equal(
						overlapsX && overlapsY,
						false,
						`Overlap detected between card ${a.stageNumber} and card ${b.stageNumber}`,
					);
				}
			}

			if (count > 4) {
				const wrapConnectors = layout.connectors.filter((c) => c.kind === "row_wrap");
				assert.equal(wrapConnectors.length, 1, `Expected 1 row-wrap connector for ${count} stages`);
				const wrap = wrapConnectors[0];
				assert.ok(wrap && wrap.gutterY !== undefined, "row_wrap connector must expose gutterY");
				const row0Cards = layout.cards.filter((c) => c.rowIndex === 0);
				const row1Cards = layout.cards.filter((c) => c.rowIndex === 1);
				const row0Bottom = Math.max(...row0Cards.map((c) => c.y + c.height));
				const row1Top = Math.min(...row1Cards.map((c) => c.y));
				const gutterY = wrap?.gutterY ?? 0;
				assert.ok(
					gutterY > row0Bottom && gutterY < row1Top,
					`row_wrap horizontal gutterY=${gutterY} must stay strictly inside gap (${row0Bottom}, ${row1Top})`,
				);
				// Verify no stage card is intersected vertically by the horizontal gutter segment
				for (const card of layout.cards) {
					assert.equal(
						gutterY >= card.y && gutterY <= card.y + card.height,
						false,
						`row_wrap horizontal segment at y=${gutterY} intersects stage card ${card.stageNumber} [${card.y}, ${card.y + card.height}]`,
					);
				}
			}
		}
	});

	test("mapTreatmentPlanStagesToRoadmap preserves explicit 0 ₽ warranty stage kopecks without falling back to stale totalRub", () => {
		const warrantyStage: TreatmentPlanStage = {
			id: "warranty-1",
			stageNumber: 1,
			stageKind: "stage_1_therapy",
			title: "Этап 1: Гарантийная коррекция пломбы",
			subtitle: "По гарантии",
			clinicalGoal: "Устранение скола по гарантии",
			totalRub: 8500, // stale pre-discount ruble field
			totalKopecks: toExactKopecks(0), // explicit 0 kopecks (100% warranty discount)
			estimatedVisits: 1,
			estimatedWeeks: 1,
			status: "agreed",
			items: [],
		};
		const mapped = mapTreatmentPlanStagesToRoadmap([warrantyStage]);
		assert.equal(mapped.length, 1);
		assert.equal(mapped[0]?.totalKopecks, 0, "Explicit totalKopecks: 0 must not fall back to legacy totalRub");
		const layout = buildTreatmentRoadmapLayout(mapped);
		assert.ok(layout);
		if (!layout) return;
		assert.equal(layout.totalKopecks, 0n);
		assert.equal(layout.cards[0]?.amountText, "0\u00a0₽");
		assert.ok(layout.cards[0]?.timingText.includes("1 визит"), `Expected '1 визит', got '${layout.cards[0]?.timingText}'`);
	});

	test("escapes malicious XSS payloads in both React SVG and HTML print string builder, and isolates clipPath IDs", () => {
		const maliciousStages: TreatmentRoadmapStageInput[] = [
			{
				stageNumber: 1,
				title: '<script>alert("xss")</script> & Терапия',
				timingLabel: '" onmouseover="evil()',
				totalKopecks: 2_500_050n,
				status: "next",
			},
		];

		const htmlStr = buildTreatmentRoadmapPrintSvgHtml(maliciousStages);
		assert.equal(htmlStr.includes("<script>"), false, "Raw <script> tag must be escaped in print HTML");
		assert.equal(htmlStr.includes('" onmouseover="'), false, "Raw attribute injection must be escaped");
		assert.ok(htmlStr.includes("&lt;script&gt;"));
		assert.ok(htmlStr.includes("25\u00a0000,50\u00a0₽"));
		assert.ok(htmlStr.includes("print-color-adjust:exact"));

		const reactDual = renderToStaticMarkup(
			<div>
				<TreatmentRoadmapPrintSvg stages={maliciousStages} testId="rm-1" />
				<TreatmentRoadmapPrintSvg stages={maliciousStages} testId="rm-2" />
			</div>,
		);
		assert.equal(reactDual.includes("<script>"), false);
		const clipIds = extractAllSvgElementIds(reactDual);
		assert.equal(clipIds.length, 2);
		assert.equal(new Set(clipIds).size, 2, `Duplicate clipPath IDs: ${clipIds.join(", ")}`);
	});
});

describe("ROT-057 Part 1D: Live CRM screen integration (Analytics + A4 Contract/Engine Print)", () => {
	test("buildClinicCashflowSankeyModel enforces strict accounting balance for balanced, debt_gap, advance_surplus, and empty states", () => {
		// 1) Balanced: 320k payments === 320k services
		const balancedData = buildAnalyticsFixture();
		const balanced = buildClinicCashflowSankeyModel(balancedData);
		assert.equal(balanced.balanceKind, "balanced");
		assert.equal(balanced.deltaKopecks, 0n);
		assert.equal(balanced.nodes.some((n) => n.id.startsWith("balance-")), false);
		const balancedLayout = buildSankeyLayout(balanced.nodes, balanced.links);
		const bLeft = balancedLayout.nodes.filter((n) => n.column === 0).reduce((a, n) => a + n.outflowValue, 0n);
		const bRight = balancedLayout.nodes.filter((n) => n.column === 2).reduce((a, n) => a + n.inflowValue, 0n);
		assert.equal(bLeft, 32_000_000n);
		assert.equal(bRight, 32_000_000n);

		// 2) Debt gap: services (400k) > payments (320k) -> left balancing node "В долг и рассрочку" (+80k)
		const debtData = buildAnalyticsFixture({
			serviceStructure: [
				{ category: "Имплантация", count: 4, revenueKopecks: 25_000_000, sharePercent: 63, formattedRevenue: "250 000 ₽" },
				{ category: "Ортопедия", count: 3, revenueKopecks: 15_000_000, sharePercent: 37, formattedRevenue: "150 000 ₽" },
			],
		});
		const debtModel = buildClinicCashflowSankeyModel(debtData);
		assert.equal(debtModel.balanceKind, "debt_gap");
		assert.equal(debtModel.deltaKopecks, 8_000_000n);
		const debtNode = debtModel.nodes.find((n) => n.id === "balance-debt");
		assert.ok(debtNode && debtNode.column === 0 && debtNode.label === "В долг и рассрочку");
		const debtLayout = buildSankeyLayout(debtModel.nodes, debtModel.links);
		const dLeft = debtLayout.nodes.filter((n) => n.column === 0).reduce((a, n) => a + n.outflowValue, 0n);
		const dRight = debtLayout.nodes.filter((n) => n.column === 2).reduce((a, n) => a + n.inflowValue, 0n);
		assert.equal(dLeft, 40_000_000n);
		assert.equal(dRight, 40_000_000n);

		// 3) Advance surplus: payments (320k) > services (200k) -> right balancing node "Авансы и нераспределено" (+120k)
		const advanceData = buildAnalyticsFixture({
			serviceStructure: [
				{ category: "Терапия", count: 5, revenueKopecks: 20_000_000, sharePercent: 100, formattedRevenue: "200 000 ₽" },
			],
		});
		const advanceModel = buildClinicCashflowSankeyModel(advanceData);
		assert.equal(advanceModel.balanceKind, "advance_surplus");
		assert.equal(advanceModel.deltaKopecks, 12_000_000n);
		const advNode = advanceModel.nodes.find((n) => n.id === "balance-unallocated");
		assert.ok(advNode && advNode.column === 2 && advNode.label === "Авансы и нераспределено");
		const advLayout = buildSankeyLayout(advanceModel.nodes, advanceModel.links);
		const aLeft = advLayout.nodes.filter((n) => n.column === 0).reduce((a, n) => a + n.outflowValue, 0n);
		const aRight = advLayout.nodes.filter((n) => n.column === 2).reduce((a, n) => a + n.inflowValue, 0n);
		assert.equal(aLeft, 32_000_000n);
		assert.equal(aRight, 32_000_000n);

		// 4) Empty clinic: 0 payments & 0 services -> empty
		const emptyModel = buildClinicCashflowSankeyModel(createEmptyAnalyticsState("month"));
		assert.equal(emptyModel.balanceKind, "empty");
		assert.equal(emptyModel.nodes.length, 0);
		assert.equal(emptyModel.links.length, 0);
	});

	test("ExecutiveAnalyticsChartsSection mounts DenteSankeyFlow, DenteBulletBar (doctors + cohorts), and fixes Russian visit plural", () => {
		const liveData = buildAnalyticsFixture();
		const html = renderToStaticMarkup(
			<ExecutiveAnalyticsChartsSection
				data={liveData}
				activeWhatsappCohort={null}
				onCopyWhatsapp={() => {}}
			/>,
		);
		assertCleanClinicalUiMarkup(html, "ExecutiveAnalyticsChartsSection.live");
		assert.ok(html.includes('data-testid="executive-cashflow-sankey"'), "Sankey cashflow must mount in live analytics");
		assert.ok(html.includes("Оборот клиники"));
		assert.ok(html.includes('data-testid="doctor-rebooking-bullet-doc-1"'));
		assert.ok(html.includes('data-testid="doctor-rebooking-bullet-doc-2"'));
		assert.ok(html.includes('data-testid="recall-cohort-bullet-3m"'));
		assert.ok(html.includes('data-testid="recall-cohort-bullet-6m"'));
		assert.ok(html.includes("1 визит"), "Russian singular plural for 1 visit must render cleanly");
		assert.ok(html.includes("2 визита"), "Russian few plural for 2 visits must render cleanly");
		assert.equal(html.includes("1 визитов"), false, "Broken plural '1 визитов' must never appear");

		// Empty clinic state -> honest Empty State, zero NaN
		const emptyHtml = renderToStaticMarkup(
			<ExecutiveAnalyticsChartsSection
				data={createEmptyAnalyticsState("month")}
				activeWhatsappCohort={null}
				onCopyWhatsapp={() => {}}
			/>,
		);
		assertCleanClinicalUiMarkup(emptyHtml, "ExecutiveAnalyticsChartsSection.empty");
		assert.ok(emptyHtml.includes("Поток оплат появится после первых чеков"));
	});

	test("TreatmentPlanContractPrint and DentePrintEngine embed TreatmentRoadmapPrintSvg cleanly on Page 1", () => {
		const sixStages = makePlanStages(6);
		const mapped = mapTreatmentPlanStagesToRoadmap(sixStages);
		assert.equal(mapped.length, 6);
		assert.equal(mapped[0]?.status, "completed");
		assert.equal(mapped[1]?.status, "next");
		assert.equal(mapped[2]?.status, "planned");

		const totalKop = sixStages.reduce((acc, s) => acc + s.totalKopecks, 0);
		const tier: TreatmentPlanTier = {
			tierId: "optimum",
			title: "Оптимум",
			subtitle: "Комплексное восстановление",
			warrantyYears: 3,
			totalRub: Math.round(kopecksToRubles(totalKop)),
			totalKopecks: toExactKopecks(totalKop),
			stages: sixStages,
		};

		const contractHtml = renderToStaticMarkup(
			<TreatmentPlanContractPrint
				isOpen={true}
				tier={tier}
				stages={sixStages}
				teethData={[
					{ toothNumber: 16, state: "Caries", surfaces: ["M", "O", "D"] },
					{ toothNumber: 26, state: "missing" },
					{ toothNumber: 36, state: "pulpitis" },
					{ toothNumber: 46, state: "Root_Canal_Treated" },
				]}
				patientName="Ковалёв Роман Станиславович"
				patientId="pat-42"
				doctorFullName="Орлов Алексей Викторович"
				clinicName="Клиника ДЕНТЕ"
				onClose={() => {}}
			/>,
		);
		assertCleanClinicalUiMarkup(contractHtml, "TreatmentPlanContractPrint");
		assert.ok(contractHtml.includes('data-testid="treatment-roadmap-print-svg"'));
		assert.ok(contractHtml.includes('data-testid="treatment-roadmap-print-svg-mobile-stack"'), "Must provide readable mobile stage stack on <=640px");
		assert.ok(contractHtml.includes('data-roadmap-rows="2"'), "6 stages must wrap into 2 rows on A4");
		assert.ok(contractHtml.includes("Дорожная карта лечения"));
		assert.ok(contractHtml.includes("утверждённая смета"));
		// P1-3: zero raw English ToothState, zero odontogram toggle chrome, zero "-0 ₽", proper plural visits, ё everywhere
		assert.ok(contractHtml.includes("Зуб 16: кариес (MOD)"));
		assert.ok(contractHtml.includes("Зуб 26: отсутствует"));
		assert.ok(contractHtml.includes("Зуб 36: пульпит"));
		assert.ok(contractHtml.includes("Зуб 46: лечены каналы"));
		assert.equal(contractHtml.includes("Зуб 16: Caries"), false, "Raw English ToothState must never appear on patient contract");
		assert.equal(contractHtml.includes("Зуб 26: missing"), false);
		assert.equal(contractHtml.includes("odontogram-perspective-switcher"), false, "Odontogram UI toggles must stay hidden on printable contract");
		assert.equal(contractHtml.includes("odontogram-render-mode-switcher"), false);
		assert.equal(contractHtml.includes("-0 ₽"), false, "Discount zero must render '0\u00a0₽', never '-0 ₽'");
		assert.equal(contractHtml.includes("-0\u00a0₽"), false, "Discount zero must render '0\u00a0₽', never '-0\u00a0₽'");
		assert.equal(contractHtml.includes("−0\u00a0₽"), false, "Discount zero must render '0\u00a0₽', never '−0\u00a0₽'");
		assert.ok(contractHtml.includes("0\u00a0₽"), "Expected typographic NBSP '0\\u00a0₽' from formatMajorDisplayMoney");
		assert.equal(contractHtml.includes("виз."), false, "Abbreviation 'виз.' must be replaced with formatPlural");
		assert.ok(contractHtml.includes("~4 визита"));
		assert.ok(contractHtml.includes("План составлен по клиническим стандартам"));
		assert.ok(contractHtml.includes("утверждённому") && contractHtml.includes("учёта") && contractHtml.includes("платёж") && contractHtml.includes("учётом") && contractHtml.includes("предупреждён"));
		// P0-4: watermark uses opacity instead of rgba-only color so Dark Mode never turns it solid black
		assert.ok(contractHtml.includes("opacity:0.06"), "Watermark must carry opacity:0.06");

		// P1-3 unit check for formatContractToothStateRu coverage
		assert.equal(formatContractToothStateRu("caries"), "кариес");
		assert.equal(formatContractToothStateRu("filling"), "пломба");
		assert.equal(formatContractToothStateRu("endo"), "лечены каналы");
		assert.equal(formatContractToothStateRu("implant"), "имплантат");
		assert.equal(formatContractToothStateRu("crown"), "коронка");
		assert.equal(formatContractToothStateRu("veneer"), "винир");
		assert.equal(formatContractToothStateRu("bridge"), "мостовидный протез");
		assert.equal(formatContractToothStateRu("root"), "разрушенный корень");

		// P0-1: ResponsiveModalSurface wraps headerActions onto row 2 on <=768px so titleBox + [X] stay on row 1
		const modalHtml = renderToStaticMarkup(
			<ResponsiveModalSurface
				open={true}
				onClose={() => {}}
				disablePortal
				title="Договор на оказание медицинских услуг"
				mobileTitle="Договор и смета"
				headerActions={<button type="button">Печать</button>}
				testId="test-responsive-header"
			>
				<div>Контент</div>
			</ResponsiveModalSurface>,
		);
		assert.ok(modalHtml.includes("flex-wrap"), "Header must allow wrapping on mobile/tablet");
		assert.ok(modalHtml.includes("max-lg:order-3 max-lg:basis-full"), "headerActions must drop to row 2 on <1024px");
		const closeBtnMatch = modalHtml.match(/<button[^>]*data-testid="test-responsive-header-close-btn"[^>]*>/);
		assert.ok(closeBtnMatch, "ResponsiveModalSurface must render header close button");
		assert.ok(closeBtnMatch[0].includes("order-3") && closeBtnMatch[0].includes("max-lg:order-2"), "Close [X] must stay next to title on row 1 on <1024px");

		const engineHtml = buildTreatmentPlanPrintHtml({
			clinicName: "Клиника ДЕНТЕ",
			patientName: "Ковалёв Роман Станиславович",
			doctorName: "Орлов Алексей Викторович",
			stages: sixStages.map((s) => ({
				stageNumber: s.stageNumber,
				stageTitle: s.title,
				stageTiming: `~${s.estimatedWeeks} нед.`,
				stageTotalKopecks: s.totalKopecks,
				services: [
					{
						name: s.items[0]?.name ?? "Услуга",
						toothOrArea: "16",
						priceKopecks: s.totalKopecks,
					},
				],
			})),
			totalWithoutDiscountKopecks: totalKop,
			totalWithDiscountKopecks: totalKop,
			locale: "ru-RU",
		});
		assert.ok(engineHtml.includes('data-testid="treatment-roadmap-print-svg"'));
		assert.ok(engineHtml.includes("Дорожная карта лечения"));
		assert.equal(engineHtml.includes("NaN"), false);
	});
});
