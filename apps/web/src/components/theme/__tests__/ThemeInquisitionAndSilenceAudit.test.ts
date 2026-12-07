import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DENTE_THEMES } from "../themeData";
import { ThemeQuickAccessWidget } from "../../workspace/ThemeQuickAccessWidget";
import { ThemeSwitcherModal } from "../ThemeSwitcherModal";

describe("Theme System Inquisition & Law of System Silence Audit", () => {
	it("1. DENTE_THEMES defines exactly 10 noble clinical themes", () => {
		assert.equal(DENTE_THEMES.length, 10, "DENTE_THEMES must contain exactly 10 themes");

		const expectedThemes = [
			"light",
			"dark",
			"ocean",
			"cyber_xray",
			"emerald",
			"sakura",
			"warm_sand",
			"night",
			"calm_teal",
			"contrast",
		] as const;

		const actualIds: readonly string[] = DENTE_THEMES.map((t) => t.id);
		for (const expectedId of expectedThemes) {
			assert.ok(
				actualIds.includes(expectedId),
				`Expected theme "${expectedId}" must be present in DENTE_THEMES`,
			);
		}

		for (const theme of DENTE_THEMES) {
			assert.ok(theme.name.length > 0, `Theme ${theme.id} must have a valid name`);
			assert.ok(theme.shortLabel.length > 0, `Theme ${theme.id} must have a shortLabel`);
			assert.ok(theme.wcagRatio.length > 0, `Theme ${theme.id} must declare WCAG ratio`);
			assert.ok(theme.primaryDot.startsWith("#"), `Theme ${theme.id} must have hex primaryDot`);
			assert.ok(theme.secondaryDot.startsWith("#"), `Theme ${theme.id} must have hex secondaryDot`);
			assert.ok(theme.description.length > 10, `Theme ${theme.id} must have descriptive text`);
		}
	});

	it("2. Mandate 8d: 100% absence of cartoon emojis across theme definitions", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

		for (const theme of DENTE_THEMES) {
			assert.ok(
				!emojiRegex.test(theme.name),
				`Theme name "${theme.name}" contains forbidden emoji`,
			);
			assert.ok(
				!emojiRegex.test(theme.shortLabel),
				`Theme shortLabel "${theme.shortLabel}" contains forbidden emoji`,
			);
			assert.ok(
				!emojiRegex.test(theme.badge),
				`Theme badge "${theme.badge}" contains forbidden emoji`,
			);
			assert.ok(
				!emojiRegex.test(theme.description),
				`Theme description contains forbidden emoji`,
			);
		}
	});

	it("3. ThemeQuickAccessWidget renders collapsed, expanded, footer & topbar modes without neon shadows or double icons", () => {
		const collapsedHtml = renderToStaticMarkup(
			React.createElement(ThemeQuickAccessWidget, { collapsed: true }),
		);
		assert.ok(collapsedHtml.includes('data-testid="quick-theme-trigger-collapsed"'));
		assert.equal(collapsedHtml.includes("0 0 6px"), false);

		const footerExpandedHtml = renderToStaticMarkup(
			React.createElement(ThemeQuickAccessWidget, { variant: "footer", collapsed: false }),
		);
		assert.ok(footerExpandedHtml.includes('data-testid="sidebar-footer-theme-switcher-btn"'));
		assert.ok(footerExpandedHtml.includes("flex-1 min-w-0"));
		assert.ok(footerExpandedHtml.includes("h-8 min-h-[32px]"));
		assert.equal(footerExpandedHtml.includes("theme-footer-dot"), false, "light theme must not duplicate dot+sun");

		const footerCollapsedHtml = renderToStaticMarkup(
			React.createElement(ThemeQuickAccessWidget, { variant: "footer", collapsed: true }),
		);
		assert.ok(footerCollapsedHtml.includes('data-testid="sidebar-footer-theme-switcher-btn"'));
		assert.ok(footerCollapsedHtml.includes("w-8 h-8"));
		assert.equal(footerCollapsedHtml.includes("theme-footer-label"), false);

		const topbarHtml = renderToStaticMarkup(
			React.createElement(ThemeQuickAccessWidget, { variant: "topbar" }),
		);
		assert.ok(topbarHtml.length > 0);
		assert.equal(topbarHtml.includes("0 0 6px"), false);
	});

	it("4. ThemeSwitcherModal renders all 10 clinical themes cleanly with token styling", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		for (const theme of DENTE_THEMES) {
			assert.ok(openHtml.includes(theme.shortLabel) || openHtml.includes(theme.name));
		}
	});
	it("5. ThemeSwitcherModal renders active theme selection state, atmosphere picker, and zero dev jargon", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes('role="dialog"'));
		assert.equal(/<button\b[^>]*\sdisabled(?:=["'][^"']*["'])?(?=[\s>])/i.test(openHtml), false);
		assert.ok(openHtml.includes('data-testid="atmosphere-pack-all"'));
		assert.ok(openHtml.includes('data-testid="atmosphere-pack-nature"'));
		assert.ok(openHtml.includes('data-testid="atmosphere-pack-dental-epic"'));
		assert.ok(openHtml.includes('data-testid="atmosphere-pack-abstract"'));
		assert.ok(openHtml.includes('data-testid="atmosphere-pack-off"'));
		assert.equal(/\b(?:LQIP|AVIF|WebP|CLS|API|CacheStorage|1[- ]клик)\b/i.test(openHtml), false);
	});
});
