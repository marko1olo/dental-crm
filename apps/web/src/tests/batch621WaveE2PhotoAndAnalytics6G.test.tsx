/**
 * apps/web/src/tests/batch621WaveE2PhotoAndAnalytics6G.test.tsx
 *
 * 6G SSR + PostCSS AST regression suite for Batch621 (waveE2_r1):
 * - 045 Clinical Photo Protocol (mobile header compression, dark segmented pill,
 *   neutral slot badges, single border, touch copy without "перетащите", no "3:2",
 *   2-button mobile footer with QR preserved in mobile add menu).
 * - 013 Analytics (unified "Экспорт" menu, no duplicate CSV inside chart card,
 *   font-sans tabular-nums KPIs, honest empty states without dead donut/legend,
 *   mobile Primary CTA moved to bottom Thumb Zone, plain DenteEmptyState inside DenteChartCard).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExecutiveDashboard } from "../components/analytics/ExecutiveDashboard";
import { ExecutiveFinancialSummary } from "../components/analytics/ExecutiveFinancialSummary";
import { ClinicalPhotoProtocolHeader } from "../components/photography/ClinicalPhotoProtocolHeader";
import { ClinicalPhotoProtocolModal } from "../components/photography/ClinicalPhotoProtocolModal";
import { PhotoGridSixSlots } from "../components/photography/PhotoGridSixSlots";
import { PhotoSlotCard } from "../components/photography/PhotoSlotCard";
import { EXPRESS_6_SLOT_PROTOCOL } from "../components/photography/photoGridPresets";
import { DenteStatTile } from "../components/ui/DenteStatTile";
import { DenteChartCard } from "../components/ui/charts/DenteChartCard";
import { DenteDonutChartInner } from "../components/ui/charts/DenteDonutChartImpl";
import { setRuntimeDemoMode } from "../lib/demoMode";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webSrcDir = path.resolve(__dirname, "..");

function readCss(relPath: string): string {
	return fs.readFileSync(path.join(webSrcDir, relPath), "utf8");
}

function getMobileSectionRules(css: string, selectorSubstr: string): postcss.Rule[] {
	const root = postcss.parse(css);
	const hits: postcss.Rule[] = [];
	root.walkAtRules("media", (at) => {
		if (!at.params.includes("768px") && !at.params.includes("767.98px")) return;
		at.walkRules((rule) => {
			if (rule.selector.includes(selectorSubstr)) hits.push(rule);
		});
	});
	return hits;
}

describe("Batch621 waveE2_r1 fixes — 045 Photo Protocol & 013 Analytics", () => {
	it("045: PhotoSlotCard & Modal remove 'перетащите' and '3:2' / '1:10' visible jargon, preserve title hint", () => {
		const slotDef = EXPRESS_6_SLOT_PROTOCOL.slots[0];
		assert.ok(slotDef);
		const slotHtml = renderToStaticMarkup(
			React.createElement(PhotoSlotCard, {
				slotDef,
				record: { slotId: slotDef.id },
				isDragActive: false,
				onUploadClick: () => {},
				onEditClick: () => {},
				onDeleteClick: () => {},
				onDragOver: () => {},
				onDragLeave: () => {},
				onDrop: () => {},
			}),
		);
		assert.equal(slotHtml.includes("Нажмите, чтобы добавить фото"), true);
		assert.equal(/перетащите/i.test(slotHtml), false, "Empty slot must not show 'перетащите'");
		assert.equal(slotHtml.includes("3:2"), false, "Empty slot must not show aspect ratio '3:2'");
		assert.equal(slotHtml.includes("• 3:2"), false);
		assert.equal(slotHtml.includes(`title="${slotDef.titleRu} · ${slotDef.magnification}"`), true);

		const modalHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-621",
				patientName: "Тестовый Пациент",
			}),
		);
		assert.equal(/перетащите/i.test(modalHtml), false);
		assert.equal(modalHtml.includes("3:2"), false);
		assert.equal(modalHtml.includes('data-testid="tab-dsd-aesthetic"'), true);
	});

	it("045: Header uses canonical DenteSegmented, omits mobile [↗] duplicate, footer keeps clean Отмена + Сохранить pair", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolHeader, {
				patientName: "Тестовый Пациент",
				patientCardNumber: "К-621",
				doctorName: "Врач Тестов",
				clinicName: "Клиника",
				activeViewMode: "grid",
				setActiveViewMode: () => {},
				slotsData: {},
				activePresetId: EXPRESS_6_SLOT_PROTOCOL.id,
				onSaveProtocol: () => {},
				onClose: () => {},
				onOpenQrBridge: () => {},
				showSaveInHeader: false,
			}),
		);
		assert.equal(headerHtml.includes('role="tablist"'), true, "Photo protocol tabs must use DenteSegmented");
		assert.equal(headerHtml.includes("photo-protocol-tab-btn"), false, "Legacy custom tab buttons removed");
		const mobileRightStart = headerHtml.indexOf('class="photo-protocol-header-right-mobile"');
		assert.ok(mobileRightStart >= 0);
		const mobileRightChunk = headerHtml.slice(mobileRightStart, mobileRightStart + 600);
		assert.equal(mobileRightChunk.includes("На весь экран"), false, "Mobile header must omit duplicate [↗] button");
		assert.equal(mobileRightChunk.includes('aria-label="Закрыть"'), true);
		assert.equal(headerHtml.includes('data-testid="btn-patient-presentation-popout"'), true, "Desktop popout preserved");

		const modalHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-621",
			}),
		);
		const footerIdx = modalHtml.indexOf('class="photo-protocol-footer"');
		assert.ok(footerIdx >= 0);
		const footerChunk = modalHtml.slice(footerIdx);
		assert.equal(footerChunk.includes("Отмена"), true);
		assert.equal(footerChunk.includes("Сохранить"), true);
		assert.equal(footerChunk.includes("С телефона"), false, "Footer must not carry 3rd QR button on mobile");
		assert.equal(modalHtml.includes('data-testid="btn-photo-mobile-filter"'), true);
		assert.equal(modalHtml.includes('data-testid="btn-photo-mobile-add"'), true);
		assert.equal(modalHtml.includes('data-testid="btn-open-photo-qr-bridge"'), true, "Desktop QR button preserved");

		const gridHtml = renderToStaticMarkup(
			React.createElement(PhotoGridSixSlots, {
				preset: EXPRESS_6_SLOT_PROTOCOL,
				slotsData: {},
				activeFilter: "all",
				dragOverSlotId: null,
				onSelectPreset: () => {},
				onFilterChange: () => {},
				onBatchUploadClick: () => {},
				onNativeCameraCapture: () => {},
				onOpenQrBridge: () => {},
				onTriggerUploadSlot: () => {},
				onEditSlot: () => {},
				onDeleteSlot: () => {},
				onSlotDragOver: () => {},
				onSlotDragLeave: () => {},
				onSlotDrop: () => {},
			}),
		);
		assert.equal(gridHtml.includes("Добавить"), true);
		assert.equal(gridHtml.includes("Фильтр"), true);
		assert.equal(gridHtml.includes('data-testid="btn-mobile-photo-qr-bridge"'), true, "Mobile 1-tap QR button must be visible in toolbar");
		assert.equal(gridHtml.includes("Загрузить"), true);
		assert.equal(gridHtml.includes("Камера"), true);
	});

	it("045 CSS & Foundation Dark Pill: wrapped in @layer legacy, neutral badges, single solid border, 2-col compact mobile grid, dark pill rim highlight", () => {
		for (const rel of [
			"components/photography/clinicalPhotography.css",
			"components/photography/styles/photoHeader.css",
			"components/photography/styles/photoGrid.css",
			"components/photography/styles/photoGridActions.css",
		]) {
			const root = postcss.parse(readCss(rel));
			let hasLayerLegacy = false;
			root.walkAtRules("layer", (at) => {
				if (at.params.trim() === "legacy") hasLayerLegacy = true;
			});
			assert.equal(hasLayerLegacy, true, `${rel} must be wrapped in @layer legacy`);
		}

		const gridCss = readCss("components/photography/styles/photoGrid.css");
		const gridRoot = postcss.parse(gridCss);
		let cardBorder = "";
		let badgeColorUsesInfoOrOk = false;
		gridRoot.walkRules((rule) => {
			if (rule.selector.trim() === ".photo-slot-card") {
				rule.walkDecls("border", (d) => {
					cardBorder = d.value.trim();
				});
			}
			if (rule.selector.includes(".photo-category-pill")) {
				rule.walkDecls((d) => {
					if (d.value.includes("--info-") || d.value.includes("--ok-")) {
						badgeColorUsesInfoOrOk = true;
					}
				});
			}
		});
		assert.equal(cardBorder.includes("dashed"), false, "Empty photo slot card must use single solid border");
		assert.equal(badgeColorUsesInfoOrOk, false, "Category pills must use neutral tokens");

		const mobileSlotRules = getMobileSectionRules(gridCss, ".photo-slot-card");
		assert.ok(mobileSlotRules.some((r) => {
			let compact = false;
			r.walkDecls("min-height", (d) => {
				if (Number.parseInt(d.value, 10) <= 150) compact = true;
			});
			return compact;
		}), "Mobile empty slot card must have compact min-height <= 150px");

		const clinicalCss = readCss("components/photography/clinicalPhotography.css");
		const mobileGridRules = getMobileSectionRules(clinicalCss, ".photo-slots-grid");
		assert.ok(mobileGridRules.some((r) => {
			let twoCol = false;
			r.walkDecls("grid-template-columns", (d) => {
				if (d.value.includes("repeat(2")) twoCol = true;
			});
			return twoCol;
		}), "Mobile photo grid must use 2 columns");

		const actionsRoot = postcss.parse(readCss("components/photography/styles/photoGridActions.css"));
		let hasSilhouetteDasharray = false;
		actionsRoot.walkRules((rule) => {
			if (!rule.selector.includes(".photo-silhouette-svg")) return;
			rule.walkDecls("stroke-dasharray", () => {
				hasSilhouetteDasharray = true;
			});
		});
		assert.equal(hasSilhouetteDasharray, false, "Silhouette SVG must not add dashed inner border");

		const motionRoot = postcss.parse(readCss("styles/layers/02-motion.css"));
		let darkPillShadowHits = 0;
		motionRoot.walkRules((rule) => {
			if (
				(rule.selector.includes(".dente-segmented-pill") || rule.selector.includes(".dente-segmented-tab--active-surface")) &&
				rule.selector.includes('[data-theme="dark"]')
			) {
				rule.walkDecls("box-shadow", (d) => {
					if (d.value.includes("inset 0 0 0 1px")) darkPillShadowHits += 1;
				});
			}
		});
		assert.equal(darkPillShadowHits, 2, "Both dark segmented pill rules must carry crisp rim highlight");
	});

	it("013: ExecutiveDashboard unifies exports in 'Экспорт' popover and moves mobile Primary CTA to bottom Thumb Zone", () => {
		setRuntimeDemoMode(false);
		const dashHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDashboard, { period: "month", initialTab: "financial" }),
		);
		assert.equal((dashHtml.match(/data-testid="executive-export-menu-btn"/g) ?? []).length, 1);
		assert.equal((dashHtml.match(/data-testid="executive-mobile-export-menu-btn"/g) ?? []).length, 1);
		assert.equal(dashHtml.includes("Экспорт"), true);
		assert.equal(dashHtml.includes('data-testid="dente-chart-export-csv"'), false, "Chart card must not duplicate CSV button");
		const mobileCtaIdx = dashHtml.indexOf('data-testid="executive-mobile-pnl-cta"');
		const contentWrapperIdx = dashHtml.indexOf("executive-active-view-wrapper");
		assert.ok(contentWrapperIdx > 0 && mobileCtaIdx > contentWrapperIdx, "Mobile Primary CTA must render below content in Thumb Zone");
		assert.equal(dashHtml.includes("min-h-[52px]"), true, "Mobile bottom Primary CTA must be >=52px");
	});

	it("013: ExecutiveFinancialSummary uses font-sans tabular-nums, honest empty state without dead donut/legend/comparison subtitle", () => {
		setRuntimeDemoMode(false);
		const summaryHtml = renderToStaticMarkup(
			React.createElement(ExecutiveFinancialSummary, { period: "month" }),
		);
		assert.equal(summaryHtml.includes("font-mono"), false, "No font-mono slashed zeros in ExecutiveFinancialSummary");
		assert.equal(summaryHtml.includes("Текущий месяц к прошлому"), false, "No comparison subtitle when period is empty");
		assert.equal(summaryHtml.includes("Текущий период"), false, "No dead legend pill when empty");
		assert.equal(summaryHtml.includes("Прошлый период"), false, "No dead legend pill when empty");
		assert.equal(summaryHtml.includes('data-testid="dente-donut-chart"'), false, "No dead 0% donut ring when empty");
		assert.equal(summaryHtml.includes("dente-chart-export-csv"), false, "No duplicate CSV inside revenue chart card");

		const tileHtml = renderToStaticMarkup(
			React.createElement(DenteStatTile, { label: "Счетов за месяц", value: "0", delta: "0%" }),
		);
		assert.equal(tileHtml.includes("font-mono"), false, "DenteStatTile must use font-sans tabular-nums");
		assert.equal(tileHtml.includes("font-sans tabular-nums"), true);

		const donutHtml = renderToStaticMarkup(
			React.createElement(DenteDonutChartInner, {
				data: [{ key: "card", label: "Карты", valueKopecks: 100000 }],
				activeKey: "card",
			}),
		);
		assert.equal(donutHtml.includes("font-mono"), false, "Donut chart shares must use font-sans tabular-nums");

		const emptyChartHtml = renderToStaticMarkup(
			React.createElement(DenteChartCard, {
				title: "Пустой график",
				subtitle: "Сравнение",
				primaryMetricKopecks: 0,
				legend: [{ key: "a", label: "Серия А", colorVar: "var(--chart-series-1)" }],
				chartType: "area",
				onChartTypeChange: () => {},
				dataTableColumns: [{ key: "l", header: "L", format: "text", align: "left" }],
				dataTableRows: [{ l: "x" }],
				csvExport: { filename: "x.csv" },
				isEmpty: true,
				emptyState: {
					title: "Нет движений",
					description: "Проведите оплату",
					actionLabel: "Перейти в кассу",
					onAction: () => {},
				},
				children: React.createElement("div", null, "hidden"),
			}),
		);
		assert.equal(emptyChartHtml.includes("Сравнение"), false, "Empty DenteChartCard must hide comparison subtitle");
		assert.equal(emptyChartHtml.includes("Серия А"), false, "Empty DenteChartCard must hide legend pills");
		assert.equal(emptyChartHtml.includes('data-testid="dente-chart-export-csv"'), false, "Empty DenteChartCard must hide CSV button");
		assert.equal(emptyChartHtml.includes("Область"), false, "Empty DenteChartCard must hide chart type segmented control");
		assert.equal(emptyChartHtml.includes("bg-transparent border-0"), true, "Empty DenteChartCard must use plain borderless DenteEmptyState");
		assert.equal(emptyChartHtml.includes("Перейти в кассу"), true);

		const populatedChartHtml = renderToStaticMarkup(
			React.createElement(DenteChartCard, {
				title: "Выручка",
				subtitle: "Текущий месяц к прошлому",
				primaryMetricKopecks: 500000,
				legend: [{ key: "a", label: "Серия А", colorVar: "var(--chart-series-1)" }],
				chartType: "area",
				onChartTypeChange: () => {},
				dataTableColumns: [{ key: "l", header: "L", format: "text", align: "left" }],
				dataTableRows: [{ l: "x" }],
				csvExport: { filename: "x.csv" },
				isEmpty: false,
				children: React.createElement("div", null, "chart-body"),
			}),
		);
		assert.equal(populatedChartHtml.includes("Текущий месяц к прошлому"), true, "Populated DenteChartCard keeps subtitle");
		assert.equal(populatedChartHtml.includes("Серия А"), true, "Populated DenteChartCard keeps legend");
		assert.equal(populatedChartHtml.includes('data-testid="dente-chart-export-csv"'), true, "Populated DenteChartCard keeps CSV");
		assert.equal(populatedChartHtml.includes("Область"), true, "Populated DenteChartCard keeps chart type control");
	});

	it("013: net-zero revenue with real movements (paymentsCount > 0 after full refund) is NOT hidden as empty state", async () => {
		const { buildExecutiveFinancialChartModel, createEmptySummary } = await import(
			"../components/analytics/ExecutiveFinancialSummary"
		);
		const refundedNetZero = {
			...createEmptySummary(),
			totalRevenueKopecks: 0,
			cashInflowKopecks: 0,
			invoicesCount: 1,
			totalInvoicedKopecks: 1_000_000,
			paymentBreakdown: {
				cash: { method: "cash" as const, label: "Наличные", amountKopecks: 0, percent: 0, count: 1 },
				card: { method: "card" as const, label: "Банковские карты", amountKopecks: 0, percent: 0, count: 0 },
				sbp: { method: "sbp" as const, label: "Оплата по СБП", amountKopecks: 0, percent: 0, count: 0 },
				deposit: { method: "deposit" as const, label: "Авансы и депозиты", amountKopecks: 0, percent: 0, count: 0 },
			},
			timeseries: [
				{
					bucketKey: "2026-12-01",
					label: "01.12",
					revenueKopecks: 0,
					previousPeriodKopecks: 0,
					paymentsCount: 2,
				},
			],
			isEmpty: false,
		};
		const model = buildExecutiveFinancialChartModel(refundedNetZero);
		assert.equal(model.hasSeriesData, true, "paymentsCount > 0 must keep chart series visible even when net === 0");
		assert.equal(model.paymentSegments.some((s) => (s.count ?? 0) > 0), true, "payment count > 0 must keep payment breakdown visible");
	});
});
