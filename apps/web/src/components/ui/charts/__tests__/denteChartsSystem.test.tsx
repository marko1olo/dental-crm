import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DenteAreaChart,
	DenteBarChart,
	DenteChartCard,
	DenteChartTooltip,
	DenteComposedPnlChart,
	DenteDonutChart,
	DenteFunnelChart,
	DenteHeatmapGrid,
	DenteProportionBar,
	DenteRechartsTooltipAdapter,
	DenteSparkline,
	DenteWaterfallChart,
	buildWaterfallChartModel,
	computeChartBrushRange,
	formatAxisKopecks,
	formatChartKopecks,
	formatCompactBarKopecks,
	readIsLowSpecChartMode,
	type ChartDateRange,
	type ChartVisualizationType,
} from "../index";
import { setupMockDom, findNodeByTestId, clickNode, type MockDomNode } from "../../../lab/__tests__/helpers/dentalLabTestDomHelper";
import {
	DenteAreaChartInner,
	DenteBarChartInner,
	DenteComposedPnlChartInner,
	DenteDonutChartInner,
	buildRoundedBarSvgPath,
	computeBarChartAxisDomain,
	formatBarValueLabel,
	resolveBarCellFill,
	resolveBarChartCategoryTickConfig,
	resolveStandardBarRadii,
	resolveWaterfallBarRadii,
} from "../DenteRechartsImpl";

function captureConsoleErrors(fn: () => void): string[] {
	const errors: string[] = [];
	const origError = console.error;
	console.error = (...args: unknown[]) => {
		errors.push(args.map((a) => String(a)).join(" "));
	};
	try {
		fn();
	} finally {
		console.error = origError;
	}
	return errors;
}

function extractSvgIds(html: string): string[] {
	return [...html.matchAll(/<(?:linearGradient|clipPath|radialGradient)\b[^>]*\bid="([^"]+)"/gi)]
		.map((m) => m[1] ?? "")
		.filter(Boolean);
}

function assertCleanChartMarkup(html: string, contextName: string): void {
	const visibleText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
	assert.equal(
		/(?:043\/у|804н|54-ФЗ|257\/у)/i.test(visibleText),
		false,
		`[${contextName}] Регуляторные коды в UI: ${visibleText.slice(0, 160)}`,
	);
	assert.equal(
		/(?:в\s*1\s*клик|1-клик|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност)/i.test(visibleText),
		false,
		`[${contextName}] Дев-жаргон в UI: ${visibleText.slice(0, 160)}`,
	);

	const classMatches = [...html.matchAll(/\bclass="([^"]*)"/gi)].map((m) => m[1] ?? "");
	for (const cls of classMatches) {
		assert.equal(
			/\bbg-\[var\(--teal(?:,[^\]/]+)?\)\](?!\/)/.test(cls),
			false,
			`[${contextName}] Запрещённый фон bg-[var(--teal)]: ${cls}`,
		);
		assert.equal(
			/(?:bg-\[#(?:1e293b|334155|0f172a|2dd4bf)\]|bg-slate-(?:800|900)|bg-white(?![/\w-])|bg-gradient-to-)/.test(cls),
			false,
			`[${contextName}] Запрещённый класс цвета/градиента: ${cls}`,
		);
		assert.equal(
			/\buppercase\b/.test(cls),
			false,
			`[${contextName}] Запрещённый uppercase: ${cls}`,
		);
	}
}

test("Chart money formatters format BIGINT kopecks accurately without float division", () => {
	assert.equal(formatChartKopecks(150050n), "1\u00a0500,50\u00a0₽");
	assert.equal(formatChartKopecks(150500n, { showKopecks: true }), "1\u00a0505,00\u00a0₽");
	assert.equal(formatChartKopecks(150500, { showKopecks: false }), "1\u00a0505\u00a0₽");
	assert.equal(formatChartKopecks(null), "—");
	assert.equal(formatChartKopecks(undefined), "—");
	assert.equal(formatChartKopecks(Number.NaN), "—");

	assert.equal(formatAxisKopecks(0n), "0");
	assert.equal(formatAxisKopecks(25_000_000n), "250К\u00a0₽");
	assert.equal(formatAxisKopecks(150_000_000n), "1,5М\u00a0₽");
	assert.equal(formatAxisKopecks(-50_000n), "−500\u00a0₽");

	const tooltipHtml = renderToStaticMarkup(
		React.createElement(DenteChartTooltip, {
			title: "18 ноября",
			items: [
				{ key: "rev", label: "Факт выручки", valueKopecks: 150050n },
				{ key: "zero", label: "Возвраты", valueKopecks: 0n },
				{ key: "missing", label: "Прогноз", valueKopecks: null },
			],
		}),
	);
	assert.ok(tooltipHtml.includes("1\u00a0500,50\u00a0₽"), `Expected 1 500,50 ₽ in tooltip: ${tooltipHtml}`);
	assert.ok(tooltipHtml.includes("0\u00a0₽"));
	assert.ok(tooltipHtml.includes("—"));

	const adapterHtml = renderToStaticMarkup(
		React.createElement(DenteRechartsTooltipAdapter, {
			active: true,
			label: "19 ноября",
			valueMode: "kopecks",
			payload: [{ dataKey: "fact", name: "Выручка", value: 150050, color: "var(--chart-series-1)" }],
		}),
	);
	assert.ok(adapterHtml.includes("1\u00a0500,50\u00a0₽"));
});

test("DenteSparkline isolates SVG gradient IDs across multiple instances and degrades gracefully on 0–1 points", () => {
	const consoleErrors = captureConsoleErrors(() => {
		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(DenteSparkline, { values: [120, 150, 140, 190, 210], ariaLabel: "Спарклайн 1" }),
				React.createElement(DenteSparkline, { values: [80, 95, 110, 105, 130], ariaLabel: "Спарклайн 2" }),
				React.createElement(DenteSparkline, { values: [100, 100, 100], ariaLabel: "Плоский тренд" }),
				React.createElement(DenteSparkline, { values: [42], ariaLabel: "Одна точка" }),
				React.createElement(DenteSparkline, { values: [], ariaLabel: "Пусто" }),
			),
		);

		assertCleanChartMarkup(html, "DenteSparkline");
		const ids = extractSvgIds(html);
		assert.equal(ids.length, 3, "Three filled sparklines should produce 3 linearGradient ids");
		assert.equal(new Set(ids).size, ids.length, `Duplicate SVG gradient IDs detected: ${ids.join(", ")}`);
		for (const id of ids) {
			assert.ok(html.includes(`url(#${id})`), `Missing url(#${id}) reference`);
		}
		assert.ok(html.includes('aria-label="Пусто: нет данных"'));
		assert.ok(html.includes("<circle"));
	});
	assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join(" | ")}`);
});

test("DenteProportionBar, DenteFunnelChart, DenteHeatmapGrid, and DenteChartCard render all states cleanly", () => {
	const consoleErrors = captureConsoleErrors(() => {
		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(DenteChartCard, {
					title: "Выручка клиники",
					subtitle: "Итоги за текущий месяц",
					primaryMetricKopecks: 150050n,
					showKopecks: true,
					delta: { valuePct: 12.4, comparisonLabel: "к прошлому месяцу" },
					period: "month",
					onPeriodChange: () => {},
					legend: [
						{ key: "fact", label: "Факт", colorVar: "var(--chart-series-1)" },
						{ key: "plan", label: "План", colorVar: "var(--chart-series-3)" },
					],
					onToggleSeries: () => {},
					children: React.createElement(DenteProportionBar, {
						onSelectSegment: () => {},
						segments: [
							{ key: "card", label: "Карта", amountKopecks: 950_000_00n },
							{ key: "sbp", label: "СБП", amountKopecks: 450_000_00n },
							{ key: "cash", label: "Наличные", amountKopecks: 100_000_00n },
							{ key: "deposit", label: "Депозит", amountKopecks: 0n },
						],
					}),
				}),
				React.createElement(DenteFunnelChart, {
					onStageSelect: () => {},
					stages: [
						{ key: "created", label: "Составлено", count: 40, amountKopecks: 2_400_000_00n },
						{ key: "presented", label: "Презентовано", count: 30, amountKopecks: 1_900_000_00n },
						{ key: "approved", label: "Согласовано", count: 12, amountKopecks: 820_000_00n },
					],
				}),
				React.createElement(DenteHeatmapGrid, {
					mode: "occupancy",
					onCellSelect: () => {},
					cells: [
						{ dayIndex: 0, hour: 9, valuePct: 45, occupiedCount: 1, capacityCount: 2 },
						{ dayIndex: 1, hour: 11, valuePct: 92, occupiedCount: 3, capacityCount: 3 },
					],
				}),
				React.createElement(DenteChartCard, {
					title: "Загрузка",
					loading: true,
					children: React.createElement("div", null, "Скрыто"),
				}),
				React.createElement(DenteChartCard, {
					title: "Пустой график",
					isEmpty: true,
					emptyState: {
						title: "График появится после первых приёмов",
						description: "Добавьте оплаченный визит, чтобы увидеть динамику.",
						actionLabel: "Открыть расписание",
						onAction: () => {},
					},
					children: React.createElement("div", null, "Скрыто"),
				}),
			),
		);

		assertCleanChartMarkup(html, "ChartCardAndZeroDepCharts");
		assert.ok(html.includes("1\u00a0500,50\u00a0₽"), "Card KPI must render exact kopecks");
		assert.ok(html.includes("+12,4%"));
		assert.ok(html.includes("Зона потерь"), "Funnel step <50% conversion must mark bottleneck");
		assert.ok(html.includes('role="grid"') && html.includes('role="gridcell"'));
		assert.ok(html.includes("dente-skeleton"));
		assert.ok(html.includes("График появится после первых приёмов"));
		// Ensure segmented period buttons never use Primary CTA bg-[var(--primary)]
		assert.equal(/role="tab"[^>]*bg-\[var\(--primary\)\]/.test(html), false);
	});
	assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join(" | ")}`);
});

test("Recharts wrappers isolate gradient IDs across 2+ charts and disable animations in .low-spec-mode", () => {
	const areaData = [
		{ day: "1 ноя", fact: 12_000_000, prev: 10_500_000 },
		{ day: "8 ноя", fact: 18_500_000, prev: 14_000_000 },
		{ day: "15 ноя", fact: 15_200_000, prev: 16_000_000 },
	];

	const consoleErrors = captureConsoleErrors(() => {
		const html = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(DenteAreaChartInner, {
					data: areaData,
					xKey: "day",
					disableAnimation: true,
					series: [
						{ dataKey: "fact", label: "Факт" },
						{ dataKey: "prev", label: "Прошлый период", dashed: true },
					],
				}),
				React.createElement(DenteAreaChartInner, {
					data: areaData,
					xKey: "day",
					disableAnimation: true,
					series: [{ dataKey: "fact", label: "Повторная серия" }],
				}),
				React.createElement(DenteBarChartInner, {
					data: [
						{ chair: "Кресло 1", occupancy: 78 },
						{ chair: "Кресло 2", occupancy: 64 },
					],
					xKey: "chair",
					layout: "vertical",
					valueMode: "percent",
					disableAnimation: true,
					series: [{ dataKey: "occupancy", label: "Загрузка" }],
				}),
				React.createElement(DenteComposedPnlChartInner, {
					data: [
						{ month: "Окт", net: 42_000_000, cum: 42_000_000 },
						{ month: "Ноя", net: 51_500_000, cum: 93_500_000 },
					],
					xKey: "month",
					disableAnimation: true,
					bars: [{ dataKey: "net", label: "Чистая прибыль" }],
					lines: [{ dataKey: "cum", label: "Накопительно" }],
				}),
				React.createElement(DenteDonutChartInner, {
					disableAnimation: true,
					centerLabel: "Всего",
					data: [
						{ key: "card", label: "Карта", valueKopecks: 150050 },
						{ key: "sbp", label: "СБП", valueKopecks: 200000 },
					],
				}),
				React.createElement(DenteAreaChart, {
					data: areaData,
					xKey: "day",
					series: [{ dataKey: "fact", label: "Факт" }],
				}),
				React.createElement(DenteBarChart, {
					data: areaData,
					xKey: "day",
					series: [{ dataKey: "fact", label: "Факт" }],
				}),
				React.createElement(DenteComposedPnlChart, {
					data: areaData,
					xKey: "day",
					bars: [{ dataKey: "fact", label: "Факт" }],
				}),
				React.createElement(DenteDonutChart, {
					data: [{ key: "card", label: "Карта", valueKopecks: 100000 }],
				}),
			),
		);

		assertCleanChartMarkup(html, "RechartsWrappers");
		assert.ok(html.includes("recharts-wrapper"), "Area/Bar/Composed wrappers must mount Recharts containers");
		assert.ok(html.includes("3\u00a0500,50\u00a0₽"), `Donut center should render 3 500,50 ₽: ${html}`);
	});
	assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join(" | ")}`);

	// Verify .low-spec-mode detection helper activates instant non-animated chart mode
	const prevDoc = Reflect.get(globalThis, "document");
	try {
		const fakeRoot = {
			classList: { contains: (cls: string) => cls === "low-spec-mode" },
			getAttribute: () => null,
		};
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { documentElement: fakeRoot },
		});
		assert.equal(readIsLowSpecChartMode(), true);
	} finally {
		if (prevDoc === undefined) {
			Reflect.deleteProperty(globalThis, "document");
		} else {
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				writable: true,
				value: prevDoc,
			});
		}
	}
});

test("DenteBarChart anchors 0 for negative ROMI, includes 100% reference in domain, colors negative bars, and keeps <=6 X-axis ticks", () => {
	const romiData = [
		{ channel: "2GIS", romiPercent: -100 },
		{ channel: "Яндекс Карты", romiPercent: -100 },
		{ channel: "ПроДокторов", romiPercent: -100 },
	];
	const domain = computeBarChartAxisDomain({
		data: romiData,
		series: [{ dataKey: "romiPercent", label: "ROMI %" }],
		referenceValue: 100,
		valueMode: "percent",
	});
	assert.deepEqual(domain, [-120, 120], "Domain for -100% ROMI with 100% reference must include both -100 and +100");

	const chairsDomain = computeBarChartAxisDomain({
		data: [{ chairName: "Кабинет 1", utilizationPercent: 8 }],
		series: [{ dataKey: "utilizationPercent", label: "Загрузка" }],
		referenceValue: 75,
		valueMode: "percent",
	});
	assert.deepEqual(chairsDomain, [0, 100], "Domain for 8% occupancy with 75% norm must include reference 75%");

	assert.equal(resolveBarCellFill(-100, "var(--chart-series-1)"), "var(--chart-negative)");
	assert.equal(resolveBarCellFill(-0.1, "var(--chart-series-1)"), "var(--chart-negative)");
	assert.equal(resolveBarCellFill(0, "var(--chart-series-1)"), "var(--chart-series-1)");
	assert.equal(resolveBarCellFill(140, "var(--chart-series-1)"), "var(--chart-series-1)");

	assert.deepEqual(resolveBarChartCategoryTickConfig(3), { interval: 0, minTickGap: 6, fontSize: 10 });
	assert.deepEqual(resolveBarChartCategoryTickConfig(8), { interval: "preserveStartEnd", minTickGap: 16, fontSize: 11 });

	const consoleErrors = captureConsoleErrors(() => {
		const html = renderToStaticMarkup(
			React.createElement(DenteBarChartInner, {
				data: [
					{ channel: "2GIS", romiPercent: -100 },
					{ channel: "Яндекс Карты", romiPercent: -100 },
					{ channel: "ПроДокторов", romiPercent: 140 },
				],
				xKey: "channel",
				valueMode: "percent",
				referenceValue: 100,
				referenceLabel: "Окупаемость 100%",
				disableAnimation: true,
				series: [{ dataKey: "romiPercent", label: "ROMI %", color: "var(--chart-series-1)" }],
			}),
		);
		assert.ok(html.includes("recharts-wrapper"), "DenteBarChartInner mounts Recharts wrapper cleanly");
	});
	assert.equal(consoleErrors.length, 0);
});

test("DenteHeatmapGrid in noshow mode uses rose palette in both grid cells and legend (0%..50%+)", () => {
	const html = renderToStaticMarkup(
		React.createElement(DenteHeatmapGrid, {
			mode: "noshow",
			cells: [
				{ dayIndex: 0, hour: 9, valuePct: 0 },
				{ dayIndex: 1, hour: 10, valuePct: 10 },
				{ dayIndex: 2, hour: 11, valuePct: 25 },
				{ dayIndex: 3, hour: 12, valuePct: 40 },
				{ dayIndex: 4, hour: 13, valuePct: 75 },
			],
		}),
	);
	assert.ok(html.includes('data-testid="heatmap-legend-noshow"'));
	assert.ok(html.includes("50%+"));
	assert.ok(html.includes("var(--chart-noshow-1)") && html.includes("var(--chart-noshow-4)"));
	const legendMatch = html.match(/data-testid="heatmap-legend-noshow"[\s\S]*?<\/div>/);
	assert.ok(legendMatch, "Noshow legend container must render");
	assert.equal(legendMatch[0].includes("--chart-heat-1"), false, "Noshow legend must not render green occupancy tokens");
	assert.ok(legendMatch[0].includes("--chart-noshow-4"), "Noshow legend must render rose tokens");
});

test("DenteWaterfallChart & buildWaterfallChartModel compute kopecks waterfall offsets including zero-crossing losses and mount lazy Suspense boundary", () => {
	const profitModel = buildWaterfallChartModel([
		{ key: "rev", label: "Выручка", kind: "inflow", valueKopecks: 100_000_00 },
		{ key: "cogs", label: "Себест.", kind: "outflow", valueKopecks: 35_000_00 },
		{ key: "gp", label: "Вал. приб.", kind: "subtotal", valueKopecks: 65_000_00 },
		{ key: "opex", label: "Расходы", kind: "outflow", valueKopecks: 25_000_00 },
		{ key: "net", label: "Чист. приб.", kind: "result", valueKopecks: 40_000_00 },
	]);
	assert.equal(profitModel.hasData, true);
	assert.equal(profitModel.rows.length, 5);
	assert.equal(profitModel.rows[0]?.inflowKopecks, 10_000_000);
	assert.equal(profitModel.rows[1]?.wfOffsetKopecks, 6_500_000);
	assert.equal(profitModel.rows[1]?.outflowKopecks, 3_500_000);
	assert.equal(profitModel.rows[4]?.resultPositiveKopecks, 4_000_000);

	// Zero-crossing loss case: revenue 500k, COGS 700k -> gross profit -200k
	const lossModel = buildWaterfallChartModel([
		{ key: "rev", label: "Выручка", kind: "inflow", valueKopecks: 50_000_00 },
		{ key: "cogs", label: "Себест.", kind: "outflow", valueKopecks: 70_000_00 },
		{ key: "net", label: "Чист. приб.", kind: "result", valueKopecks: -20_000_00 },
	]);
	assert.equal(lossModel.rows[1]?.outflowKopecks, 5_000_000);
	assert.equal(lossModel.rows[1]?.deficitKopecks, -2_000_000);
	assert.equal(lossModel.rows[2]?.deficitKopecks, -2_000_000);

	const lazyHtml = renderToStaticMarkup(
		React.createElement(DenteWaterfallChart, {
			steps: [
				{ key: "rev", label: "Выручка", kind: "inflow", valueKopecks: 100_000_00 },
				{ key: "net", label: "Чист. приб.", kind: "result", valueKopecks: 60_000_00 },
			],
		}),
	);
	assert.ok(
		lazyHtml.includes("dente-skeleton") || lazyHtml.includes("recharts-wrapper"),
		"DenteWaterfallChart must mount inside Suspense boundary or Recharts container",
	);
});

test("DenteSparkline clamps cubic Bezier control points so non-negative series never dip below zero baseline", () => {
	const height = 42;
	const padY = 4;
	const maxBaselineY = height - padY;
	const html = renderToStaticMarkup(
		React.createElement(DenteSparkline, {
			values: [0, 0, 0, 0, 860_000],
			width: 156,
			height,
		}),
	);
	const pathMatch = html.match(/<path[^>]*\bd="([^"]+)"[^>]*\bfill="none"/) ?? html.match(/<path[^>]*\bfill="none"[^>]*\bd="([^"]+)"/);
	assert.ok(pathMatch && pathMatch[1], "Must render sparkline stroke path");
	const commands = pathMatch[1].match(/[MC]\s+[^MC]+/g) ?? [];
	assert.ok(commands.length >= 2, "Must emit cubic Bezier segments");
	for (const cmd of commands) {
		const nums = cmd.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
		for (let idx = 1; idx < nums.length; idx += 2) {
			const yCoord = nums[idx] ?? 0;
			assert.ok(
				yCoord >= padY - 0.01 && yCoord <= maxBaselineY + 0.01,
				`Sparkline y=${yCoord} escaped [${padY}, ${maxBaselineY}] in segment "${cmd}"`,
			);
		}
	}
});

test("Chart System 2.0: Waterfall grounds zero-based bars [6,6,0,0], emits step connectors, and formats compact labels", () => {
	assert.equal(formatCompactBarKopecks(3_440_000), "34,4К");
	assert.equal(formatCompactBarKopecks(-1_270_000), "−12,7К");
	assert.equal(formatCompactBarKopecks(15_000_000), "150К");
	assert.equal(formatBarValueLabel(3_440_000, "kopecks"), "34,4К");
	assert.equal(formatBarValueLabel(0, "kopecks"), "");

	const model = buildWaterfallChartModel([
		{ key: "rev", label: "Выручка", kind: "inflow", valueKopecks: 3_440_000 },
		{ key: "cogs", label: "Себест.", kind: "outflow", valueKopecks: 1_270_000 },
		{ key: "gp", label: "Вал. пр.", kind: "subtotal", valueKopecks: 2_170_000 },
		{ key: "net", label: "Прибыль", kind: "result", valueKopecks: 1_550_000 },
	]);
	assert.equal(model.connectors.length, 3);
	assert.deepEqual(model.connectors[0], { fromX: "Выручка", toX: "Себест.", y: 3_440_000 });
	assert.deepEqual(model.connectors[1], { fromX: "Себест.", toX: "Вал. пр.", y: 2_170_000 });

	// Anchored bars on y=0 get [6,6,0,0], floating delta gets [6,6,6,6], negative from 0 gets [0,0,6,6]
	assert.deepEqual(resolveWaterfallBarRadii(model.rows[0], "inflowKopecks"), [6, 6, 0, 0]);
	assert.deepEqual(resolveWaterfallBarRadii(model.rows[1], "outflowKopecks"), [6, 6, 6, 6]);
	assert.deepEqual(resolveWaterfallBarRadii(model.rows[2], "subtotalKopecks"), [6, 6, 0, 0]);
	assert.deepEqual(resolveWaterfallBarRadii(model.rows[3], "resultPositiveKopecks"), [6, 6, 0, 0]);
	assert.deepEqual(resolveWaterfallBarRadii({ wfOffsetKopecks: 0, deficitKopecks: -500_000 }, "deficitKopecks"), [0, 0, 6, 6]);

	assert.deepEqual(resolveStandardBarRadii(120, "horizontal"), [6, 6, 0, 0]);
	assert.deepEqual(resolveStandardBarRadii(-50, "horizontal"), [0, 0, 6, 6]);
	assert.deepEqual(resolveStandardBarRadii(75, "vertical"), [0, 6, 6, 0]);
	assert.deepEqual(resolveStandardBarRadii(-25, "vertical"), [6, 0, 0, 6]);

	const svgPath = buildRoundedBarSvgPath(10, 20, 32, 80, [6, 6, 0, 0]);
	assert.ok(svgPath.startsWith("M ") && svgPath.endsWith("Z"));
	assert.equal(buildRoundedBarSvgPath(0, 0, 0, 10, [6, 6, 0, 0]), "");
});

test("Chart System 2.0: DenteBarChart targetRange & DenteSparkline bars/sparse mode render cleanly", () => {
	const domainWithTarget = computeBarChartAxisDomain({
		data: [{ chair: "Кресло 1", load: 42 }],
		series: [{ dataKey: "load", label: "Загрузка" }],
		targetRange: [65, 85],
		valueMode: "percent",
	});
	assert.ok(domainWithTarget[1] >= 100, `Target range [65, 85] must expand domain: ${JSON.stringify(domainWithTarget)}`);

	const barHtml = renderToStaticMarkup(
		React.createElement(DenteBarChartInner, {
			data: [
				{ chair: "Кр. 1", load: 74 },
				{ chair: "Кр. 2", load: 82 },
			],
			xKey: "chair",
			valueMode: "percent",
			targetRange: [65, 85],
			targetRangeLabel: "Норма 65–85%",
			showValueLabels: true,
			disableAnimation: true,
			series: [{ dataKey: "load", label: "Загрузка" }],
		}),
	);
	assertCleanChartMarkup(barHtml, "DenteBarChart.targetRange");
	assert.ok(barHtml.includes("recharts-wrapper"));

	const sparkBarsHtml = renderToStaticMarkup(
		React.createElement(DenteSparkline, {
			variant: "bars",
			values: [0, 0, 12, 0, 24, 0, 18],
			width: 120,
			height: 32,
			ariaLabel: "Смены врача",
		}),
	);
	assertCleanChartMarkup(sparkBarsHtml, "DenteSparkline.bars");
	assert.ok(sparkBarsHtml.includes('data-sparkline-variant="bars"'));
	const rectMatches = sparkBarsHtml.match(/<rect\b/g) ?? [];
	assert.equal(rectMatches.length, 7, "Sparkline bars mode must render one rounded bar per data point");

	const sparseLineHtml = renderToStaticMarkup(
		React.createElement(DenteSparkline, {
			variant: "line",
			values: [0, 0, 0, 45, 0, 0, 0, 80, 0],
			width: 120,
			height: 32,
		}),
	);
	assertCleanChartMarkup(sparseLineHtml, "DenteSparkline.sparseLine");
	const circleMatches = sparseLineHtml.match(/<circle\b/g) ?? [];
	assert.ok(circleMatches.length >= 2, "Sparse sparkline must highlight non-zero days with markers");
});

test("Clinic KPI targetPreset unifies 65-85% corridor and respects settings cache overrides across DenteBarChart and DenteHeatmapGrid", async () => {
	const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
	const { clinicQueryKeys } = await import(
		"../../../../lib/query/clinicQueryKeys"
	);
	const { readClinicKpiOverridesFromQueryClient, resolveChartTargetZone } = await import(
		"../clinicKpiTargetPreset"
	);

	// 1) Default targetPreset renders identical 65-85% corridor across chair_occupancy, rebooking, plan_execution
	for (const preset of ["chair_occupancy", "rebooking", "plan_execution"] as const) {
		const barHtml = renderToStaticMarkup(
			React.createElement(DenteBarChartInner, {
				data: [
					{ name: "Кр. 1", pct: 74 },
					{ name: "Кр. 2", pct: 58 },
				],
				xKey: "name",
				valueMode: "percent",
				targetPreset: preset,
				disableAnimation: true,
				series: [{ dataKey: "pct", label: "Показатель" }],
			}),
		);
		assertCleanChartMarkup(barHtml, `DenteBarChartInner.targetPreset.${preset}`);
		assert.ok(barHtml.includes("recharts-wrapper"));
		assert.ok(barHtml.includes(`data-kpi-preset="${preset}"`));
		assert.ok(barHtml.includes('data-kpi-norm-range="65-85"'));
		assert.ok(barHtml.includes('data-kpi-norm-label="Целевая норма: 65–85%"'));

		// Verify lazy wrapper accepts targetPreset cleanly in React tree
		const lazyHtml = renderToStaticMarkup(
			React.createElement(DenteBarChart, {
				data: [{ name: "Кр. 1", pct: 74 }],
				xKey: "name",
				valueMode: "percent",
				targetPreset: preset,
				series: [{ dataKey: "pct", label: "Показатель" }],
			}),
		);
		assert.ok(lazyHtml.length > 0);
	}

	// 2) React Query settings cache override updates the norm range automatically without RLS leaks
	const { resolveActiveClinicQueryOrgId } = await import("../../../../lib/query/clinicQueryKeys");
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const queryClient = new QueryClient();
	queryClient.setQueryData(clinicQueryKeys.settings.resolved(activeOrgId), {
		values: {
			"clinic.kpi.target_norm_presets": {
				chair_occupancy: [70, 90],
				rebooking: [68, 86],
				plan_execution: [62, 82],
			},
			"clinic.kpi.chair_occupancy_norm_range": [72, 91],
		},
	});
	const extractedOverrides = readClinicKpiOverridesFromQueryClient(queryClient);
	const resolvedFromCache = resolveChartTargetZone({
		targetPreset: "chair_occupancy",
		kpiOverrides: extractedOverrides,
	});
	assert.deepEqual(resolvedFromCache.range, [72, 91]);
	const resolvedRebookingFromCache = resolveChartTargetZone({
		targetPreset: "rebooking",
		kpiOverrides: extractedOverrides,
	});
	assert.deepEqual(resolvedRebookingFromCache.range, [68, 86]);

	const customGridHtml = renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: queryClient },
			React.createElement(DenteHeatmapGrid, {
				mode: "occupancy",
				targetPreset: "chair_occupancy",
				cells: [
					{ dayIndex: 0, hour: 9, valuePct: 68, occupiedCount: 2, capacityCount: 3 },
					{ dayIndex: 0, hour: 10, valuePct: 80, occupiedCount: 4, capacityCount: 5 },
					{ dayIndex: 0, hour: 11, valuePct: 95, occupiedCount: 5, capacityCount: 5 },
				],
			}),
		),
	);
	assertCleanChartMarkup(customGridHtml, "DenteHeatmapGrid.targetPresetOverride");
	assert.ok(customGridHtml.includes("Загрузка кресел: норма 72–91%"), `Expected cached override legend: ${customGridHtml}`);
	assert.ok(customGridHtml.includes("91%+"));

	// 3) Explicitly passed normRange takes precedence over targetPreset defaults
	const resolvedExplicit = resolveChartTargetZone({
		targetPreset: "rebooking",
		normRange: [55, 75],
	});
	assert.deepEqual(resolvedExplicit.range, [55, 75]);
	assert.equal(resolvedExplicit.label, "Целевая норма: 55–75%");
});

test("DenteRechartsTooltipAdapter resolveFooter renders hint for under-corridor bar and hides above threshold", () => {
	const underHtml = renderToStaticMarkup(
		<DenteRechartsTooltipAdapter
			active
			label="Кресло 4"
			valueMode="percent"
			payload={[
				{
					dataKey: "utilizationPercent",
					name: "Загрузка кресла",
					value: 52,
					color: "var(--chart-series-1)",
				},
			]}
			resolveFooter={(entries) => {
				const raw = entries[0]?.value;
				const val = typeof raw === "number" ? raw : Number(raw ?? 0);
				return val < 65 ? <span>Нажмите, чтобы открыть свободные окна</span> : null;
			}}
		/>,
	);
	assert.ok(underHtml.includes("52%"));
	assert.ok(underHtml.includes("Нажмите, чтобы открыть свободные окна"));

	const optimalHtml = renderToStaticMarkup(
		<DenteRechartsTooltipAdapter
			active
			label="Кресло 1"
			valueMode="percent"
			payload={[
				{
					dataKey: "utilizationPercent",
					name: "Загрузка кресла",
					value: 78,
					color: "var(--chart-series-1)",
				},
			]}
			resolveFooter={(entries) => {
				const raw = entries[0]?.value;
				const val = typeof raw === "number" ? raw : Number(raw ?? 0);
				return val < 65 ? <span>Нажмите, чтобы открыть свободные окна</span> : null;
			}}
		/>,
	);
	assert.ok(optimalHtml.includes("78%"));
	assert.ok(!optimalHtml.includes("Нажмите, чтобы открыть свободные окна"));
});

test("H-33 Charts: DenteAreaChart line/smooth, Donut/Bar SVG hatch patterns, and DenteProportionBar hatch", () => {
	const areaData = [
		{ day: "01.12", rev: 10_000_00 },
		{ day: "02.12", rev: 15_000_00 },
		{ day: "03.12", rev: 12_000_00 },
	];

	const lineHtml = renderToStaticMarkup(
		<DenteAreaChartInner
			data={areaData}
			xKey="day"
			variant="line"
			smooth={false}
			disableAnimation
			series={[{ dataKey: "rev", label: "Выручка" }]}
		/>,
	);
	assertCleanChartMarkup(lineHtml, "DenteAreaChartInner.line");
	assert.ok(lineHtml.includes('data-chart-variant="line"'));
	assert.ok(lineHtml.includes('data-chart-smooth="false"'));
	assert.equal(lineHtml.includes("recharts-area-area"), false, "Line variant disables area fill");
	assert.ok(lineHtml.includes("recharts-wrapper"), "Line variant renders Recharts container");

	const smoothAreaHtml = renderToStaticMarkup(
		<DenteAreaChartInner
			data={areaData}
			xKey="day"
			variant="area"
			smooth={true}
			disableAnimation
			series={[{ dataKey: "rev", label: "Выручка" }]}
		/>,
	);
	assert.ok(smoothAreaHtml.includes('data-chart-variant="area"'));
	assert.ok(smoothAreaHtml.includes('data-chart-smooth="true"'));

	const donutHtml = renderToStaticMarkup(
		<div className="space-y-4">
			<DenteDonutChartInner
				disableAnimation
				data={[
					{ key: "cash", label: "Наличные", valueKopecks: 500_000 },
					{ key: "card", label: "Карты", valueKopecks: 800_000 },
				]}
			/>
			<DenteDonutChartInner
				disableAnimation
				data={[
					{ key: "cash", label: "Наличные", valueKopecks: 200_000 },
					{ key: "sbp", label: "СБП", valueKopecks: 300_000 },
				]}
			/>
		</div>,
	);
	assertCleanChartMarkup(donutHtml, "DenteDonutChartInner.hatchPatterns");
	assert.ok(donutHtml.includes("<pattern"), "Donut renders accessible SVG <pattern> hatch definitions");
	const patternIds = [...donutHtml.matchAll(/<pattern[^>]+id="([^"]+)"/g)].map((m) => m[1]);
	assert.ok(patternIds.length >= 4);
	assert.equal(new Set(patternIds).size, patternIds.length, "SVG hatch pattern IDs must be isolated per instance");

	const propHtml = renderToStaticMarkup(
		<DenteProportionBar
			segments={[
				{ key: "cash", label: "Наличные", amountKopecks: 400_000 },
				{ key: "card", label: "Карты", amountKopecks: 600_000 },
			]}
		/>,
	);
	assert.ok(propHtml.includes("repeating-linear-gradient") || propHtml.includes("radial-gradient"));
});

test("H-33 Charts: DenteChartCard switches area|line|bar, toggles smooth, and commits drag-brush range", async () => {
	const points = [
		{ date: "2026-12-01", label: "01.12" },
		{ date: "2026-12-02", label: "02.12" },
		{ date: "2026-12-03", label: "03.12" },
		{ date: "2026-12-04", label: "04.12" },
	];
	assert.deepEqual(computeChartBrushRange(points, 3, 1), {
		fromDate: "2026-12-02",
		toDate: "2026-12-04",
	});

	const prevWindow = Reflect.get(globalThis, "window");
	const prevDoc = Reflect.get(globalThis, "document");
	const hasExistingDoc = typeof document !== "undefined" && typeof document.createElement === "function";
	const mockSetup = hasExistingDoc ? null : setupMockDom();
	try {
		const targetDoc = mockSetup ? mockSetup.doc : document;
		const mountContainer = targetDoc.createElement("div");
		if (targetDoc.body && "appendChild" in targetDoc.body && typeof targetDoc.body.appendChild === "function") {
			Reflect.apply(targetDoc.body.appendChild, targetDoc.body, [mountContainer]);
		}
		Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
		const root = createRoot(Reflect.get({ el: mountContainer }, "el"));
		const chartTypes: ChartVisualizationType[] = [];
		const smoothValues: boolean[] = [];
		const ranges: (ChartDateRange | null)[] = [];

		const Harness: React.FC = () => {
			const [chartType, setChartType] = React.useState<ChartVisualizationType>("area");
			const [smooth, setSmooth] = React.useState<boolean>(false);
			const [range, setRange] = React.useState<ChartDateRange | null>(null);
			return (
				<DenteChartCard
					title="Динамика выручки"
					chartType={chartType}
					onChartTypeChange={(next) => {
						chartTypes.push(next);
						setChartType(next);
					}}
					smooth={smooth}
					onSmoothChange={(next) => {
						smoothValues.push(next);
						setSmooth(next);
					}}
					brushPoints={points}
					selectedRange={range}
					onRangeSelect={(next) => {
						ranges.push(next);
						setRange(next);
					}}
				>
					<div data-testid="mock-chart-body">{`${chartType}:${String(smooth)}`}</div>
				</DenteChartCard>
			);
		};

		await act(async () => {
			root.render(<Harness />);
		});

		if (hasExistingDoc) {
			const containerEl: HTMLElement = Reflect.get({ el: mountContainer }, "el");
			const buttons = Array.from(containerEl.querySelectorAll("button"));
			const lineTab = buttons.find((b) => b.textContent?.includes("Линия"));
			const barTab = buttons.find((b) => b.textContent?.includes("Столбцы"));
			const smoothBtn = buttons.find((b) => b.textContent?.includes("Сглаживание"));
			assert.ok(lineTab && barTab && smoothBtn, "Card must render type tabs and smooth toggle");

			await act(async () => {
				smoothBtn.click();
				lineTab.click();
				barTab.click();
			});
			assert.deepEqual(smoothValues, [true]);
			assert.deepEqual(chartTypes, ["line", "bar"]);

			const canvasEl = containerEl.querySelector('[data-testid="dente-chart-canvas"]');
			assert.ok(canvasEl instanceof HTMLElement, "Brushable chart canvas must exist");
			canvasEl.getBoundingClientRect = () => ({
				left: 0,
				width: 400,
				top: 0,
				right: 400,
				bottom: 240,
				height: 240,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			});

			const makeMouseEvt = (type: string, clientX: number) => {
				const EvtCtor = globalThis.MouseEvent ?? Event;
				return new EvtCtor(type, {
					bubbles: true,
					cancelable: true,
					button: 0,
					clientX,
				});
			};

			await act(async () => {
				canvasEl.dispatchEvent(makeMouseEvt("mousedown", 50));
			});
			await act(async () => {
				canvasEl.dispatchEvent(makeMouseEvt("mousemove", 250));
			});
			await act(async () => {
				canvasEl.dispatchEvent(makeMouseEvt("mouseup", 250));
			});
			assert.deepEqual(ranges.at(-1), { fromDate: "2026-12-01", toDate: "2026-12-03" });

			const resetBtn = containerEl.querySelector('[data-testid="dente-chart-reset-range"]');
			assert.ok(resetBtn instanceof HTMLElement, "Reset range button must appear after selecting range");
			await act(async () => {
				resetBtn.click();
			});
			assert.equal(ranges.at(-1), null);
			containerEl.remove();
		} else if (mockSetup) {
			const readMockNodeText = (node: MockDomNode): string => {
				const own = node.textContent ?? "";
				const kids = (node.children ?? []).map(readMockNodeText).join("");
				return own + kids;
			};
			const findButtonsByText = (node: MockDomNode, text: string, acc: MockDomNode[] = []): MockDomNode[] => {
				if (node.tagName === "BUTTON" && readMockNodeText(node).includes(text)) acc.push(node);
				for (const child of node.children ?? []) findButtonsByText(child, text, acc);
				return acc;
			};
			const dispatchBubble = (start: MockDomNode, ev: Record<string, unknown> & { type: string }) => {
				let cur: MockDomNode | null | undefined = start;
				const fullEv = { target: start, currentTarget: start, preventDefault: () => {}, stopPropagation: () => {}, ...ev };
				while (cur) {
					fullEv.currentTarget = cur;
					cur.dispatchEvent(fullEv);
					cur = cur.parentNode;
				}
			};

			const lineTab = findButtonsByText(mockSetup.doc.body, "Линия")[0];
			const barTab = findButtonsByText(mockSetup.doc.body, "Столбцы")[0];
			const smoothBtn = findButtonsByText(mockSetup.doc.body, "Сгладить")[0];
			assert.ok(lineTab && barTab && smoothBtn, "Card must render type tabs and smooth toggle");

			await act(async () => {
				dispatchBubble(smoothBtn, { type: "click", button: 0, bubbles: true });
				dispatchBubble(lineTab, { type: "click", button: 0, bubbles: true });
				dispatchBubble(barTab, { type: "click", button: 0, bubbles: true });
			});
			assert.deepEqual(smoothValues, [true]);
			assert.deepEqual(chartTypes, ["line", "bar"]);

			const canvas = findNodeByTestId(mockSetup.doc.body, "dente-chart-canvas");
			assert.ok(canvas, "Brushable chart canvas must exist");
			Object.assign(canvas, {
				getBoundingClientRect: () => ({
					left: 0,
					width: 400,
					top: 0,
					right: 400,
					bottom: 240,
					height: 240,
					x: 0,
					y: 0,
					toJSON: () => ({}),
				}),
			});

			await act(async () => {
				dispatchBubble(canvas, { type: "mousedown", button: 0, clientX: 50, bubbles: true });
			});
			await act(async () => {
				dispatchBubble(canvas, { type: "mousemove", clientX: 250, bubbles: true });
			});
			await act(async () => {
				dispatchBubble(canvas, { type: "mouseup", button: 0, clientX: 250, bubbles: true });
			});

			assert.deepEqual(ranges.at(-1), { fromDate: "2026-12-01", toDate: "2026-12-03" });

			const resetBtn = findNodeByTestId(mockSetup.doc.body, "dente-chart-reset-range");
			assert.ok(resetBtn, "Reset range button must appear after selecting range");
			await act(async () => {
				dispatchBubble(resetBtn, { type: "click", button: 0, bubbles: true });
			});
			assert.equal(ranges.at(-1), null);
		}

		await act(async () => {
			root.unmount();
		});
	} finally {
		if (!hasExistingDoc) {
			if (prevDoc === undefined) {
				Reflect.deleteProperty(globalThis, "document");
			} else {
				Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: prevDoc });
			}
			if (prevWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: prevWindow });
			}
		}
	}
});
