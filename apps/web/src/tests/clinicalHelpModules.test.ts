/**
 * apps/web/src/tests/clinicalHelpModules.test.ts
 *
 * DENTE CRM — Unit Tests for Decomposed Clinical Help Micro-Modules
 *
 * Mandates:
 * - Mandate 8b: Micro-modules <= 120 lines, facade index.ts <= 15 lines
 * - Mandate 8x: Living Human Clinical Language, zero bureaucratic decree codes
 * - Mandate 8e: Doctor Autonomy & Honest Routing Links (Zero Potemkin Mocks)
 * - Apple HIG: Touch targets >= 44x44px, Grouped List Cards on Mobile
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import {
	CLINICAL_HOTKEYS_REGISTRY,
	ClinicalHelpHotkeyBadge,
	GUIDE_CATEGORIES,
	ILLUSTRATED_KB_ARTICLES,
	IllustratedKnowledgeArticleView,
	getCategoryById,
	getHotkeysByCategory,
	normalizeSearchTerm,
	searchClinicalGuides,
	type ClinicalGuideCategory,
} from "../components/help";

describe("1. Clinical Help Micro-Modules — Category & Data Registry", () => {
	it("provides all 5 operational categories with clean Russian language", () => {
		assert.equal(GUIDE_CATEGORIES.length, 5);

		const expectedCategories: readonly { readonly id: ClinicalGuideCategory; readonly label: string }[] = [
			{ id: "clinical", label: "Приём врача" },
			{ id: "finance", label: "Касса и чеки" },
			{ id: "diagnostics", label: "Диагностика и снимки" },
			{ id: "lab_warehouse", label: "Склад и стерилизация" },
			{ id: "infrastructure", label: "Сеть и безопасность" },
		];

		for (const exp of expectedCategories) {
			const found = getCategoryById(exp.id);
			assert.ok(found, `Category ${exp.id} must be found`);
			assert.equal(found.label, exp.label);
			assert.ok(!found.description.includes("54-ФЗ"), "Description must not have raw 54-ФЗ");
			assert.ok(!found.description.includes("804н"), "Description must not have raw 804н");
			assert.ok(!found.description.includes("043/у"), "Description must not have raw 043/у");
			assert.ok(!found.description.includes("257/у"), "Description must not have raw 257/у");
		}
	});

	it("retrieves hotkeys catalog with chairside speed shortcuts", () => {
		assert.ok(CLINICAL_HOTKEYS_REGISTRY.length >= 10);
		const chairsideHotkeys = getHotkeysByCategory("chairside");
		assert.ok(chairsideHotkeys.length >= 3);

		const normShortcut = CLINICAL_HOTKEYS_REGISTRY.find((h) => h.keyCombination === "Shift+N");
		assert.ok(normShortcut, "Shift+N autonorm shortcut must be registered");
		assert.equal(normShortcut.title, "Физиологическая норма формулы");
	});
});

describe("2. Clinical Help Search Engine & Normalization", () => {
	it("normalizes search terms properly", () => {
		assert.equal(normalizeSearchTerm("  План ЛЕЧЕНИЯ! "), "план лечения");
		assert.equal(normalizeSearchTerm("Зубной налёт"), "зубной налет");
		assert.equal(normalizeSearchTerm("Чек-лист"), "чек лист");
	});

	it("searches guides across shortTitle, description and keywords accurately", () => {
		const results = searchClinicalGuides("касса");
		assert.ok(results.some((g) => g.id === "cashier"));

		const empty = searchClinicalGuides("xyznonexistentterm12345");
		assert.equal(empty.length, 0);
	});
});

describe("3. SSR Rendering of Decomposed React Components", () => {
	it("renders ClinicalHelpHotkeyBadge as tactile key", () => {
		const html = renderToString(React.createElement(ClinicalHelpHotkeyBadge, { hotkey: "Ctrl+K" }));
		assert.ok(html.includes("Ctrl+K"));
		assert.ok(html.includes("<kbd"));
	});

	it("renders IllustratedKnowledgeArticleView for a live KB article without throwing", () => {
		const article = ILLUSTRATED_KB_ARTICLES[0];
		assert.ok(article, "ILLUSTRATED_KB_ARTICLES must contain at least one article");
		const html = renderToString(React.createElement(IllustratedKnowledgeArticleView, { article }));
		assert.ok(html.includes(article.title));
		assert.ok(html.includes(`data-testid="kb-article-${article.id}"`));
	});
});
