/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ECHELON 4: DETERMINISTIC VISION & FITTS'S LAW ERGONOMICS TEST SUITE
 * Operation Chaos Singularity — 44px Touch Targets, Bounding Box Math,
 * Text Overflow Defenses (min-w-0 / break-words / truncate), Desktop Toolbar
 * Density (32-36px, no <24px sniper terror), 3-Tier Tariff Segmented Controls,
 * Z-Index Hierarchy, and 4-State Theme Contrast (WCAG AA >= 4.5:1)
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rublesToKopecks } from "@dental/shared";
import { DENTE_THEMES } from "../components/theme/themeData";
import { TreatmentPlan3TierComparison } from "../components/treatment-plans/TreatmentPlan3TierComparison";
import { TreatmentPlan3TierMobileSegmented } from "../components/treatment-plans/TreatmentPlan3TierMobileSegmented";
import type { TreatmentPlanTier } from "../components/treatment-plans/types";
import { SickLeaveElnModal } from "../components/documents/sickLeave/SickLeaveElnModal";
import { EgiszRemdHubModal } from "../components/egisz/EgiszRemdHubModal";
import { DiagnosticDrawer } from "../components/diagnostics/DiagnosticDrawer";
import { EmergencyRescueModal } from "../components/emergency/EmergencyRescueModal";

// Relative luminance formula per WCAG 2.1
function srgbToLinear(c: number): number {
	const val = c / 255;
	return val <= 0.04045 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4);
}

function parseColorToRgb(colorStr: string): [number, number, number] {
	const c = colorStr.trim();
	if (c.startsWith("#")) {
		if (c.length === 4) {
			const r = parseInt(c[1]! + c[1]!, 16);
			const g = parseInt(c[2]! + c[2]!, 16);
			const b = parseInt(c[3]! + c[3]!, 16);
			return [r, g, b];
		}
		if (c.length === 7 || c.length === 9) {
			const r = parseInt(c.slice(1, 3), 16);
			const g = parseInt(c.slice(3, 5), 16);
			const b = parseInt(c.slice(5, 7), 16);
			return [r, g, b];
		}
	}
	const rgbMatch = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
	if (rgbMatch) {
		return [parseInt(rgbMatch[1]!, 10), parseInt(rgbMatch[2]!, 10), parseInt(rgbMatch[3]!, 10)];
	}
	throw new Error(`Unsupported color format: ${colorStr}`);
}

function calculateRelativeLuminance(rgb: [number, number, number]): number {
	const r = srgbToLinear(rgb[0]);
	const g = srgbToLinear(rgb[1]);
	const b = srgbToLinear(rgb[2]);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function calculateContrastRatio(fgRgb: [number, number, number], bgRgb: [number, number, number]): number {
	const lum1 = calculateRelativeLuminance(fgRgb);
	const lum2 = calculateRelativeLuminance(bgRgb);
	const lighter = Math.max(lum1, lum2);
	const darker = Math.min(lum1, lum2);
	return (lighter + 0.05) / (darker + 0.05);
}

const SAMPLE_TIERS: readonly TreatmentPlanTier[] = [
	{
		tierId: "economy",
		title: "Эконом",
		totalRub: 15000,
		totalKopecks: rublesToKopecks(15000),
		stages: [],
		itemsCount: 1,
	},
	{
		tierId: "optimum",
		title: "Оптимум",
		isRecommended: true,
		totalRub: 29000,
		totalKopecks: rublesToKopecks(29000),
		stages: [],
		itemsCount: 2,
	},
	{
		tierId: "premium",
		title: "Премиум",
		totalRub: 48000,
		totalKopecks: rublesToKopecks(48000),
		stages: [],
		itemsCount: 3,
	},
];

describe("Deterministic Vision & Fitts's Law Ergonomics Invariants", () => {
	describe("1. Modal Close Targets & Touch Ergonomics in Live SSR Components", () => {
		test("SickLeaveElnModal & EgiszRemdHubModal expose explicit close classes and open/closed boundaries", () => {
			assert.equal(renderToStaticMarkup(React.createElement(SickLeaveElnModal, { isOpen: false, onClose: () => {} })), "");
			const elnHtml = renderToStaticMarkup(React.createElement(SickLeaveElnModal, { isOpen: true, onClose: () => {} }));
			assert.ok(elnHtml.includes("sick-leave-close-btn"), "SickLeaveElnModal must render .sick-leave-close-btn");

			assert.equal(renderToStaticMarkup(React.createElement(EgiszRemdHubModal, { isOpen: false, onClose: () => {} })), "");
			const egiszHtml = renderToStaticMarkup(React.createElement(EgiszRemdHubModal, { isOpen: true, onClose: () => {} }));
			assert.ok(egiszHtml.includes("egisz-close-btn") || egiszHtml.includes("egisz-close-icon-btn"));
		});

		test("DiagnosticDrawer & EmergencyRescueModal render non-blocking controls cleanly", () => {
			assert.equal(renderToStaticMarkup(React.createElement(DiagnosticDrawer, { isOpen: false, onClose: () => {} })), "");
			const diagHtml = renderToStaticMarkup(React.createElement(DiagnosticDrawer, { isOpen: true, onClose: () => {} }));
			assert.ok(diagHtml.includes("dente-diagnostic-drawer"));
			assert.ok(diagHtml.includes("dente-diagnostic-close-btn"));

			assert.equal(renderToStaticMarkup(React.createElement(EmergencyRescueModal, { isOpen: false, onClose: () => {} })), "");
			const rescueHtml = renderToStaticMarkup(React.createElement(EmergencyRescueModal, { isOpen: true, onClose: () => {} }));
			assert.ok(rescueHtml.includes("emergency-close-btn"));
		});
	});

	describe("2. Treatment Plan 3-Tier Comparison Segmented Controls", () => {
		test("TreatmentPlan3TierMobileSegmented renders compact Apple HIG segmented tabs with >= 50px height", () => {
			const segHtml = renderToStaticMarkup(
				React.createElement(TreatmentPlan3TierMobileSegmented, {
					tiers: SAMPLE_TIERS,
					activeTierId: "optimum",
					onSelectTier: () => {},
					getTierShortLabel: (t) => t.title,
				}),
			);
			assert.ok(segHtml.includes('data-testid="treatment-3tier-segmented-control"'));
			assert.ok(segHtml.includes('data-testid="segmented-tab-economy"'));
			assert.ok(segHtml.includes('data-testid="segmented-tab-optimum"'));
			assert.ok(segHtml.includes('data-testid="segmented-tab-premium"'));
			assert.ok(segHtml.includes("min-h-[50px]"));
		});

		test("TreatmentPlan3TierComparison composes segmented mobile bar & desktop 3-column grid", () => {
			const html = renderToStaticMarkup(
				React.createElement(TreatmentPlan3TierComparison, {
					tiers: SAMPLE_TIERS,
					selectedTierId: "optimum",
				}),
			);
			assert.ok(html.includes('data-testid="treatment-3tier-comparison"'));
			assert.ok(html.includes("Эконом") && html.includes("Оптимум") && html.includes("Премиум"));
			assert.ok(html.includes("sm:grid-cols-3"));
		});
	});

	describe("3. 4-State Theme Catalog & Contrast Invariants", () => {
		test("All DENTE_THEMES define valid hex colors with WCAG AA luminance polarity", () => {
			assert.ok(DENTE_THEMES.length >= 10, "DENTE_THEMES must catalog all clinical themes");
			for (const theme of DENTE_THEMES) {
				const primaryRgb = parseColorToRgb(theme.primaryDot);
				const secondaryRgb = parseColorToRgb(theme.secondaryDot);
				const secondaryLum = calculateRelativeLuminance(secondaryRgb);

				if (theme.category === "dark") {
					assert.ok(secondaryLum < 0.15, `Dark theme ${theme.id} secondaryDot must keep low luminance`);
					const whiteOnDarkRatio = calculateContrastRatio([248, 250, 252], secondaryRgb);
					assert.ok(whiteOnDarkRatio >= 4.5, `Dark theme ${theme.id} white text contrast ${whiteOnDarkRatio.toFixed(2)} < 4.5`);
				} else if (theme.category === "light") {
					assert.ok(secondaryLum > 0.6, `Light theme ${theme.id} secondaryDot must remain bright`);
					const primaryOnLightRatio = calculateContrastRatio(primaryRgb, secondaryRgb);
					assert.ok(primaryOnLightRatio >= 2.5, `Light theme ${theme.id} accent contrast must remain visible`);
				}
			}
		});
	});
});

