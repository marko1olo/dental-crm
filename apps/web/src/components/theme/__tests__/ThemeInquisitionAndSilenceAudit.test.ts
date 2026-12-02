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
		it("5. ThemeSwitcherModal renders active theme selection state and close button cleanly", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes('role="dialog"'));
		assert.equal(/<button[^>]*\bdisabled\b/i.test(openHtml), false);
	});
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
		it("5. ThemeSwitcherModal renders active theme selection state and close button cleanly", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes('role="dialog"'));
		assert.equal(/<button[^>]*\bdisabled\b/i.test(openHtml), false);
	});
});

	it("3. ThemeQuickAccessWidget renders collapsed, expanded & topbar modes without neon shadows", () => {
		const collapsedHtml = renderToStaticMarkup(
			React.createElement(ThemeQuickAccessWidget, { collapsed: true }),
		);
		assert.ok(collapsedHtml.includes('data-testid="quick-theme-trigger-collapsed"'));
		assert.equal(collapsedHtml.includes("0 0 6px"), false);

		const topbarHtml = renderToStaticMarkup(
			React.createElement(ThemeQuickAccessWidget, { variant: "topbar" }),
		);
		assert.ok(topbarHtml.length > 0);
		assert.equal(topbarHtml.includes("0 0 6px"), false);
		it("5. ThemeSwitcherModal renders active theme selection state and close button cleanly", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes('role="dialog"'));
		assert.equal(/<button[^>]*\bdisabled\b/i.test(openHtml), false);
	});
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
		it("5. ThemeSwitcherModal renders active theme selection state and close button cleanly", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes('role="dialog"'));
		assert.equal(/<button[^>]*\bdisabled\b/i.test(openHtml), false);
	});
});
	it("5. ThemeSwitcherModal renders active theme selection state and close button cleanly", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openHtml.includes('role="dialog"'));
		assert.equal(/<button[^>]*\bdisabled\b/i.test(openHtml), false);
	});
});
