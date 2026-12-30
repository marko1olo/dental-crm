import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import { DentePrintHeader } from "../components/print/DentePrintHeader.js";
import { ImagingMobileAiAnalyzeButton } from "../ImagingView.js";
import { DicomQuickAccessActions } from "../components/imaging/dicomToolboxRibbonModules/DicomQuickAccessActions.js";
import { ImagingViewportControls } from "../views/imagingViewModules/ImagingViewportControls.js";
import { PricesImportDropzone } from "../components/settings/pricesAiImport/PricesImportDropzone.js";
import { ConsultationBottomDock } from "../components/radiology/ConsultationBottomDock.js";
import { useAppStore } from "../store/appStore.js";

const NOOP = () => {};
const MIDNIGHT_BOUNDARY_ISO = "2026-12-31T15:30:00.000Z";
// 2026-12-31T15:30:00Z -> Europe/Moscow (UTC+3): 31.12.2026
// 2026-12-31T15:30:00Z -> Asia/Vladivostok (UTC+10): 01.01.2027

function withStoreTimezone<T>(timezone: string, fn: () => T): T {
	const prevDraft = useAppStore.getState().clinicProfileDraft;
	const prevDashboard = useAppStore.getState().dashboard;
	useAppStore.setState({
		dashboard: undefined,
		clinicProfileDraft: { ...(prevDraft ?? {}), timezone } as typeof prevDraft,
	});
	try {
		return fn();
	} finally {
		useAppStore.setState({
			dashboard: prevDashboard,
			clinicProfileDraft: prevDraft,
		});
	}
}

const WEB_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function getCssDeclValues(relPath: string, selectorText: string, prop: string): string[] {
	const fullPath = path.resolve(WEB_ROOT_DIR, relPath);
	const root = postcss.parse(fs.readFileSync(fullPath, "utf8"), { from: fullPath });
	const values: string[] = [];
	root.walkRules((rule) => {
		if (rule.selector.trim() !== selectorText) return;
		rule.walkDecls(prop, (decl) => {
			values.push(decl.value.trim());
		});
	});
	return values;
}

describe("batch244: DentePrintHeader logoUrl XSS hygiene & single escaping", () => {
	it("omits <img> for javascript:, protocol-relative, svg data URI, entity-encoded, and attribute-breakout logo URLs", () => {
		const maliciousLogos: readonly string[] = [
			"javascript:alert(1)",
			"JAVASCRIPT:alert(1)",
			"//evil.com/logo.png",
			"data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			"&#x6a;avascript:alert(1)",
			'https://evil.com/logo.png" onerror="alert(1)',
			"data:text/html,<script>alert(1)</script>",
		];

		for (const badLogo of maliciousLogos) {
			const html = renderToStaticMarkup(
				React.createElement(DentePrintHeader, {
					clinicName: "Клиника Тест",
					showLogo: true,
					logoUrl: badLogo,
				}),
			);
			assert.equal(html.includes("<img"), false, `Must omit <img> for malicious logoUrl: ${badLogo}`);
			assert.equal(html.includes("dente-print-logo"), false);
			assert.equal(html.includes("onerror="), false);
		}
	});

	it("renders safe https URL with query params using single HTML escaping (no &amp;amp;)", () => {
		const safeLogo = "https://clinic.test/logo.png?a=1&b=2";
		const html = renderToStaticMarkup(
			React.createElement(DentePrintHeader, {
				clinicName: "Клиника Тест",
				showLogo: true,
				logoUrl: safeLogo,
			}),
		);
		assert.ok(html.includes('src="https://clinic.test/logo.png?a=1&amp;b=2"'), `Unexpected html: ${html}`);
		assert.equal(html.includes("&amp;amp;"), false, "Must not double-escape ampersand in JSX <img src>");

		const dataPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
		const dataHtml = renderToStaticMarkup(
			React.createElement(DentePrintHeader, {
				clinicName: "Клиника Тест",
				showLogo: true,
				logoUrl: dataPng,
			}),
		);
		assert.ok(dataHtml.includes(`src="${dataPng}"`));
	});
});

describe("batch244: zero ellipsis in loading states across 4 UI components", () => {
	it("renders ImagingMobileAiAnalyzeButton without ellipsis in loading and idle states", () => {
		const loadingHtml = renderToStaticMarkup(
			React.createElement(ImagingMobileAiAnalyzeButton, {
				isAnalyzingAI: true,
				onAnalyzeAI: NOOP,
			}),
		);
		assert.ok(loadingHtml.includes("Анализируем"));
		assert.ok(loadingHtml.includes('aria-busy="true"'));
		assert.equal(loadingHtml.includes("..."), false);
		assert.equal(loadingHtml.includes("…"), false);

		const idleHtml = renderToStaticMarkup(
			React.createElement(ImagingMobileAiAnalyzeButton, {
				isAnalyzingAI: false,
				onAnalyzeAI: NOOP,
			}),
		);
		assert.ok(idleHtml.includes("Анализ снимка"));
		assert.equal(idleHtml.includes("..."), false);
	});

	it("renders DicomQuickAccessActions without ellipsis in loading and idle states", () => {
		const loadingHtml = renderToStaticMarkup(
			React.createElement(DicomQuickAccessActions, {
				onAiAnalyze: NOOP,
				isAiAnalyzing: true,
				onToggleFullscreen: NOOP,
			}),
		);
		assert.ok(loadingHtml.includes("Анализируем"));
		assert.ok(loadingHtml.includes('aria-busy="true"'));
		assert.equal(loadingHtml.includes("..."), false);
		assert.equal(loadingHtml.includes("…"), false);

		const repeatHtml = renderToStaticMarkup(
			React.createElement(DicomQuickAccessActions, {
				onAiAnalyze: NOOP,
				isAiAnalyzing: false,
				aiReport: { summary: "ok" },
				onToggleFullscreen: NOOP,
			}),
		);
		assert.ok(repeatHtml.includes("ИИ-повтор"));
	});

	it("renders ImagingViewportControls without ellipsis in loading and idle states", () => {
		const loadingHtml = renderToStaticMarkup(
			React.createElement(ImagingViewportControls, {
				isRulerActive: false,
				setIsRulerActive: NOOP,
				isPanActive: false,
				setIsPanActive: NOOP,
				enhancementOn: false,
				setEnhancementOn: NOOP,
				onAnalyzeAI: NOOP,
				isAnalyzingAI: true,
			}),
		);
		assert.ok(loadingHtml.includes("Анализируем"));
		assert.ok(loadingHtml.includes('aria-busy="true"'));
		assert.equal(loadingHtml.includes("..."), false);
		assert.equal(loadingHtml.includes("…"), false);

		const idleHtml = renderToStaticMarkup(
			React.createElement(ImagingViewportControls, {
				isRulerActive: false,
				setIsRulerActive: NOOP,
				isPanActive: false,
				setIsPanActive: NOOP,
				enhancementOn: false,
				setEnhancementOn: NOOP,
				onAnalyzeAI: NOOP,
				isAnalyzingAI: false,
			}),
		);
		assert.ok(idleHtml.includes("ИИ-разметка"));
	});

	it("renders PricesImportDropzone excel_csv parsing status and text analyzing CTA without ellipsis", () => {
		const excelLoadingHtml = renderToStaticMarkup(
			React.createElement(PricesImportDropzone, {
				activeSourceMode: "excel_csv",
				setActiveSourceMode: NOOP,
				dragOver: false,
				setDragOver: NOOP,
				selectedFile: null,
				isParsingFile: true,
				handleFileSelect: NOOP,
				fileInputRef: { current: null },
			}),
		);
		assert.ok(excelLoadingHtml.includes("Анализируем книгу, распознаём колонки и сопоставляем услуги"));
		assert.equal(excelLoadingHtml.includes("..."), false);
		assert.equal(excelLoadingHtml.includes("…"), false);

		const textLoadingHtml = renderToStaticMarkup(
			React.createElement(PricesImportDropzone, {
				activeSourceMode: "text",
				setActiveSourceMode: NOOP,
				dragOver: false,
				setDragOver: NOOP,
				selectedFile: null,
				isParsingFile: false,
				handleFileSelect: NOOP,
				fileInputRef: { current: null },
				pricelistText: "Пломба световая 4500",
				isPricelistAnalyzing: true,
				analyzePricelist: NOOP,
			}),
		);
		assert.ok(textLoadingHtml.includes("Анализируем"));
		assert.equal(textLoadingHtml.includes("..."), false);
		assert.equal(textLoadingHtml.includes("…"), false);
	});
});

describe("batch244: ConsultationBottomDock clinicTimezone reactivity", () => {
	it("formats both captured and follow-up study dates in explicit clinicTimezone and falls back to store timezone", () => {
		const study = {
			id: "st-b244-1",
			title: "RVG 16",
			modality: "intraoral_rvg",
			studyDate: MIDNIGHT_BOUNDARY_ISO,
			teethFdi: ["16"],
		};

		const mskHtml = renderToStaticMarkup(
			React.createElement(ConsultationBottomDock, {
				activeSlot: "left",
				patientStudiesHistory: [study],
				selectedDiscipline: "therapy",
				onSelectDiscipline: NOOP,
				onSelectCapturedStudy: NOOP,
				onSelectPathology: NOOP,
				splitMode: "comparison",
				clinicTimezone: "Europe/Moscow",
			}),
		);
		const mskMatches = mskHtml.match(/31\.12\.2026/g) ?? [];
		assert.equal(mskMatches.length, 2, "Both left and right dock panes must render Moscow date");
		assert.equal(mskHtml.includes("01.01.2027"), false);

		const vvoHtml = renderToStaticMarkup(
			React.createElement(ConsultationBottomDock, {
				activeSlot: "left",
				patientStudiesHistory: [study],
				selectedDiscipline: "therapy",
				onSelectDiscipline: NOOP,
				onSelectCapturedStudy: NOOP,
				onSelectPathology: NOOP,
				splitMode: "comparison",
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		const vvoMatches = vvoHtml.match(/01\.01\.2027/g) ?? [];
		assert.equal(vvoMatches.length, 2, "Both left and right dock panes must render Vladivostok date");
		assert.equal(vvoHtml.includes("31.12.2026"), false);

		withStoreTimezone("Asia/Vladivostok", () => {
			const storeVvoHtml = renderToStaticMarkup(
				React.createElement(ConsultationBottomDock, {
					activeSlot: "left",
					patientStudiesHistory: [study],
					selectedDiscipline: "therapy",
					onSelectDiscipline: NOOP,
					onSelectCapturedStudy: NOOP,
					onSelectPathology: NOOP,
					splitMode: "comparison",
				}),
			);
			assert.equal((storeVvoHtml.match(/01\.01\.2027/g) ?? []).length, 2);
		});
	});
});

describe("batch244: CSS AST check for --info-border without legacy fallbacks", () => {
	it("uses bare var(--info-border) or color-mix() in loungeCabinetRow.css and marketingRomiBadgesAndTotals.css", () => {
		const loungeBorders = getCssDeclValues(
			"src/components/lounge/loungeCabinetRow.css",
			".lounge-status-badge--treatment",
			"border",
		);
		assert.deepEqual(loungeBorders, [
			"1px solid color-mix(in srgb, var(--info-border) 40%, transparent)",
		]);

		const romiLightBorders = getCssDeclValues(
			"src/components/marketing/romiStyles/marketingRomiBadgesAndTotals.css",
			".romi-badge.organic",
			"border",
		);
		assert.deepEqual(romiLightBorders, ["1px solid var(--info-border)"]);

		const romiDarkBorderColors = getCssDeclValues(
			"src/components/marketing/romiStyles/marketingRomiBadgesAndTotals.css",
			':is([data-theme="dark"], [data-theme="night"], .dark) .romi-badge.organic',
			"border-color",
		);
		assert.deepEqual(romiDarkBorderColors, ["var(--info-border)"]);
	});
});
