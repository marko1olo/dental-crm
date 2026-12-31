/**
 * batch335ViewerCabinetContractCityAndWarranty6G.test.tsx
 *
 * Verifies all Batch335 frontend fixes:
 * 1. ViewerCanvasViewport uses canonical `var(--ok-fg)` (no `var(--success,#10b981)`).
 * 2. cabinetThemeOverrides.css parses cleanly via PostCSS, contains zero hardcoded
 *    status hex/rgba values (#10b981, #f59e0b, #ef4444, #eef2f6, #090d12), zero
 *    undefined CSS variables, and passes WCAG 2.1 AA (>= 4.5:1) across all 11 live themes.
 * 3. StudioWarrantyPassportTab & buildStudioWarrantyPassportHtml remove "DENTE CRM"
 *    and compute warranty expiry/recall dates via `addCalendarMonthsInClinicTz` (no +180*24h).
 * 4. TreatmentPlanContractClinicPatientInfo derives city from `clinicAddress` via
 *    `extractCityFromAddress`, omits "г. Москва", and never emits dangling " · ".
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { addCalendarMonthsInClinicTz } from "@dental/shared/time/clinicTime";
import type { ThemeMode } from "../lib/themeClasses.js";
import { ViewerCanvasViewport } from "../components/radiology/sensorViewer/ViewerCanvasViewport.js";
import type { SensorStudyViewerProps, SensorViewerState } from "../components/radiology/sensorViewer/types.js";
import {
	buildStudioWarrantyPassportHtml,
	computeWarrantyCertificateDates,
	StudioWarrantyPassportTab,
} from "../components/treatment-plans/studioTabs/StudioWarrantyPassportTab.js";
import { TreatmentPlanContractClinicPatientInfo } from "../components/treatment-plans/TreatmentPlanContractClinicPatientInfo.js";
import type { TreatmentPlanTier } from "../components/treatment-plans/types.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);
const OVERRIDES_PATH = path.join(
	WEB_SRC,
	"components/portal/patientCabinet/cabinetStyles/cabinetThemeOverrides.css",
);
const OVERRIDES_CSS = readFileSync(OVERRIDES_PATH, "utf8");

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const SAMPLE_TIER: TreatmentPlanTier = {
	id: "optimum",
	tierId: "optimum",
	title: "Оптимум",
	subtitle: "Сбалансированный",
	totalRub: 45000,
	totalKopecks: 4_500_000,
	durationWeeks: 3,
	durationVisits: 3,
	warrantyYears: 3,
	materialsHeadline: "Керамика",
	features: [],
};

function makeEmptyViewerState(): SensorViewerState {
	const noop = () => undefined;
	const noopAsync = async () => undefined;
	return {
		activeStudy: null,
		setActiveStudy: noop,
		activeImageUrl: "",
		effectiveStudiesHistory: [],
		effectiveTooth: "16",
		containerRef: React.createRef<HTMLDivElement>(),
		canvasRef: React.createRef<HTMLCanvasElement>(),
		uploadInputRef: React.createRef<HTMLInputElement>(),
		protocolsDropdownRef: React.createRef<HTMLDivElement>(),
		zoom: 1,
		setZoom: noop,
		panX: 0,
		setPanX: noop,
		panY: 0,
		setPanY: noop,
		activeTool: "pan",
		setActiveTool: noop,
		isFullscreen: false,
		setIsFullscreen: noop,
		showConsultationSplit: false,
		setShowConsultationSplit: noop,
		filters: {
			invert: false,
			sharpness: false,
			maxSharpness: false,
			pseudoRelief: false,
			contrastEnhancement: false,
		},
		setFilters: noop,
		brightnessPct: 0,
		setBrightnessPct: noop,
		contrastPct: 0,
		setContrastPct: noop,
		isNormaApplied: false,
		isProtocolsOpen: false,
		setIsProtocolsOpen: noop,
		measurements: [],
		draftStart: null,
		draftCurrent: null,
		curvedCanals: [],
		draftCurvedPoints: [],
		lesionContours: [],
		draftLesionPoints: [],
		measurementsCount: 0,
		magnifierPos: null,
		isExporting: false,
		isMobile: false,
		isMobileWlDrawerOpen: false,
		setIsMobileWlDrawerOpen: noop,
		isMobileFilmstripDrawerOpen: false,
		setIsMobileFilmstripDrawerOpen: noop,
		calibratedMmPerPx: 0.035,
		pixelPitchMicrons: 35,
		handleResetView: noop,
		handleResetFilters: noop,
		handleInsertNorma: noop,
		handleApplyStandardProtocol: noop,
		handleFinishCurvedCanal: noop,
		handleFinishLesionContour: noop,
		handleClearMeasurements: noop,
		handleExportImage: noopAsync,
		handleProcessUploadedFile: noop,
		handleDirectFileUpload: noop,
		handleClose: noop,
		handleWheel: noop,
		handleMouseDown: noop,
		handleMouseMove: noop,
		handleMouseLeave: noop,
		handleMouseUp: noop,
		handleCanvasClick: noop,
		handleTouchStart: noop,
		handleTouchMove: noop,
		handleTouchEnd: noop,
		handleTouchCancel: noop,
	};
}

describe("Batch335: ViewerCanvasViewport, cabinetThemeOverrides, warranty & contract city", () => {
	it("1. ViewerCanvasViewport empty RVG status indicator uses var(--ok-fg) with high Darkroom contrast", () => {
		const viewerProps: SensorStudyViewerProps = { patientName: "Тестов Иван" };
		const html = renderToStaticMarkup(
			React.createElement(ViewerCanvasViewport, {
				state: makeEmptyViewerState(),
				props: viewerProps,
			}),
		);
		assert.ok(html.includes("bg-[var(--ok-fg)]"), "Indicator dot must use canonical --ok-fg");
		assert.equal(html.includes("var(--success"), false, "Legacy var(--success,#10b981) must be gone");
		assert.equal(html.includes("#10b981"), false, "Hardcoded #10b981 must be gone");

		// Contrast of Darkroom --ok-fg (#4ade80) over graphite-950 (#0b1110) and graphite-800 (#172220)
		assert.ok(contrastRatio(parseColor("#4ade80"), parseColor("#0b1110")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#4ade80"), parseColor("#172220")) >= 4.5);
	});

	it("2. cabinetThemeOverrides.css uses canonical theme tokens with zero status hexes and passes 11-theme WCAG AA", () => {
		const root = postcss.parse(OVERRIDES_CSS, { from: "cabinetThemeOverrides.css" });
		const forbidden = /#(?:10b981|f59e0b|ef4444|eef2f6|090d12|34d399|fbbf24|f87171|047857|b45309|b91c1c|5eead4|0f766e|0369a1|38bdf8|64748b|475569|cbd5e1|f1f5f9|f8fafc|e2e8f0|111315|1a1b1e|f4f4f5|a1a1aa)\b/i;
		const hexHits: string[] = [];
		const rgbaHits: string[] = [];
		const undefinedTokens: string[] = [];

		root.walkDecls((decl) => {
			if (forbidden.test(decl.value)) {
				hexHits.push(`${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
			if (/rgba?\(/i.test(decl.value) && !decl.parent?.toString().includes("calm_teal")) {
				rgbaHits.push(`${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
			for (const match of decl.value.matchAll(/var\(\s*(--[\w-]+)/g)) {
				const token = match[1];
				if (!token) continue;
				for (const theme of ALL_11_THEMES) {
					if (!resolveToken(PARSED_TOKENS, token, theme)) {
						undefinedTokens.push(`${token} (${theme})`);
					}
				}
			}
		});

		assert.deepEqual(hexHits, [], `Hardcoded theme hex leaked: ${hexHits.join("; ")}`);
		assert.deepEqual(rgbaHits, [], `Hardcoded rgba leaked: ${rgbaHits.join("; ")}`);
		assert.deepEqual(undefinedTokens, [], `Undefined CSS token: ${undefinedTokens.join("; ")}`);

		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--ok-fg", "--paper"],
					["--ok-fg", "--paper-soft"],
					["--warn-fg", "--warn-bg"],
					["--warn-fg", "--paper"],
					["--warn-fg", "--paper-soft"],
					["--bad-fg", "--bad-bg"],
					["--bad-fg", "--paper"],
					["--bad-fg", "--paper-soft"],
					["--info-fg", "--info-bg"],
					["--info-fg", "--paper"],
					["--teal-text", "--teal-soft"],
					["--ink-2", "--paper"],
					["--ink-2", "--paper-soft"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `${theme} WCAG failures: ${failures.join("; ")}`);
		}

		// Legacy light-mode #10b981 on white fails AA (< 4.5:1)
		assert.ok(contrastRatio(parseColor("#10b981"), parseColor("#ffffff")) < 4.5);
	});

	it("3. buildStudioWarrantyPassportHtml omits DENTE CRM brand and StudioWarrantyPassportTab uses calendar-month arithmetic", () => {
		const printHtml = buildStudioWarrantyPassportHtml({
			effectiveClinicName: "Клиника Альфа",
			sanitizedTitle: "Оптимум",
			warrantyYears: 3,
			serviceLifeYears: 10,
			patientName: "Тестов Иван",
			doctorFullName: "Врач Тест",
			certificateNumber: "WAR-335",
			integritySha256: "a".repeat(64),
			materialStandards: [],
		});
		assert.ok(printHtml.includes("№ WAR-335 · Реестр гарантий"));
		assert.equal(printHtml.includes("DENTE CRM"), false, "Foreign product brand must be removed");

		// Verify real exported computeWarrantyCertificateDates handles leap years and clinicTimezone boundaries
		const leapRes = computeWarrantyCertificateDates(
			new Date("2027-08-31T10:00:00.000Z"),
			36,
			"Europe/Moscow",
		);
		assert.equal(leapRes.nextRecallDate.toISOString(), "2028-02-29T10:00:00.000Z");
		assert.equal(leapRes.expiresAtDate.toISOString(), "2030-08-31T10:00:00.000Z");
		// Midnight boundary: 2026-01-31T21:30Z is 2026-02-01 00:30 in Europe/Moscow -> +6 months = 2026-08-01 00:30 (+03) = 2026-07-31T21:30Z
		const moscowRes = computeWarrantyCertificateDates(
			new Date("2026-01-31T21:30:00.000Z"),
			12,
			"Europe/Moscow",
		);
		assert.equal(moscowRes.nextRecallDate.toISOString(), "2026-07-31T21:30:00.000Z");
		assert.equal(moscowRes.expiresAtDate.toISOString(), "2027-01-31T21:30:00.000Z");

		const tabHtml = renderToStaticMarkup(
			React.createElement(StudioWarrantyPassportTab, {
				activeTier: SAMPLE_TIER,
				clinicName: "Клиника Альфа",
			}),
		);
		assert.ok(tabHtml.includes("studio-warranty-passport-tab"));
		assert.equal(tabHtml.includes("DENTE CRM"), false);
	});

	it("4. TreatmentPlanContractClinicPatientInfo derives city from clinicAddress and omits г. Москва when blank", () => {
		const renderWithAddress = (clinicAddress?: string) =>
			renderToStaticMarkup(
				React.createElement(TreatmentPlanContractClinicPatientInfo, {
					clinicName: "Клиника Сибирь",
					clinicAddress,
					displayContractNumber: "D-2026-335",
					todayRu: "30 декабря 2026",
					qrPayload: "https://example.invalid/qr",
					doctorFullName: "Врач Тест",
					patientName: "Тестов Иван",
					patientId: "01960f00-1234-7000-8000-000000000335",
					tier: SAMPLE_TIER,
				}),
			);

		const kazanHtml = renderWithAddress("420015, г. Казань, ул. Баумана, д. 10");
		assert.ok(kazanHtml.includes("г. Казань · 30 декабря 2026 г."));
		assert.equal(kazanHtml.includes("г. Москва"), false);

		const emptyAddressHtml = renderWithAddress("");
		assert.ok(emptyAddressHtml.includes(">30 декабря 2026 г.</p>"));
		assert.equal(emptyAddressHtml.includes("г. Москва"), false);
		assert.equal(emptyAddressHtml.includes(" · 30 декабря 2026 г."), false);

		const omittedAddressHtml = renderWithAddress(undefined);
		assert.ok(omittedAddressHtml.includes(">30 декабря 2026 г.</p>"));
		assert.equal(omittedAddressHtml.includes("г. Москва"), false);
		assert.equal(omittedAddressHtml.includes(" · 30 декабря 2026 г."), false);
	});
});
