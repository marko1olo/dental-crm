/**
 * apps/web/src/tests/knowledgeBaseHub.test.ts
 *
 * DENTE CRM — Knowledge Base & Learning Hub Red Team Unit Test
 * Updated after 2FP deletion of 12 legacy *Guide components (commit 30d65a6b26):
 * verifies live CLINICAL_GUIDES registry, ILLUSTRATED_KB_ARTICLES SSR via
 * IllustratedKnowledgeArticleView, KnowledgeBaseHubModal, and topbar label.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import {
	CLINICAL_GUIDES,
	GUIDE_CATEGORIES,
	ILLUSTRATED_KB_ARTICLES,
	IllustratedKnowledgeArticleView,
	getGuideById,
	getGuidesByCategory,
	searchClinicalGuides,
} from "../components/help";
import { KnowledgeBaseHubModal } from "../components/knowledge";
import { workspaceTopbarLabels } from "../workspaceUiLabels";

describe("Knowledge Base & Learning Hub — Metadata & Registry Audit", () => {
	it("registers exactly 12 core clinical guides with complete metadata", () => {
		assert.equal(CLINICAL_GUIDES.length, 12, "Should have exactly 12 guides registered");

		const expectedIds: ReadonlyArray<Parameters<typeof getGuideById>[0]> = [
			"schedule",
			"odontogram",
			"medical_record",
			"cashier",
			"imaging",
			"treatment_plans",
			"dental_lab",
			"inventory",
			"sanpin",
			"leads",
			"lan_mesh",
			"analytics",
		];

		for (const expectedId of expectedIds) {
			const guide = getGuideById(expectedId);
			assert.ok(guide, `Guide '${expectedId}' must be present in registry`);
			assert.ok(guide.title.length > 5, `Guide '${expectedId}' must have descriptive title`);
			assert.ok(guide.shortTitle.length > 2, `Guide '${expectedId}' must have short title`);
			assert.ok(guide.badge.length > 2, `Guide '${expectedId}' must have badge`);
			assert.ok(guide.description.length > 10, `Guide '${expectedId}' must have description`);
			assert.ok(Array.isArray(guide.keywords) && guide.keywords.length >= 3, `Guide '${expectedId}' must have keywords`);
		}
	});

	it("covers all 5 distinct operational categories without orphan categories", () => {
		assert.equal(GUIDE_CATEGORIES.length, 5, "Should define 5 categories");

		const categoryIds = GUIDE_CATEGORIES.map((c) => c.id);
		assert.deepEqual(categoryIds, [
			"clinical",
			"finance",
			"diagnostics",
			"lab_warehouse",
			"infrastructure",
		]);

		for (const catId of categoryIds) {
			const guidesInCat = getGuidesByCategory(catId);
			assert.ok(guidesInCat.length >= 1, `Category '${catId}' must contain at least 1 guide`);
		}
	});

	it("executes search across titles, short titles, badges, and keywords accurately", () => {
		assert.equal(searchClinicalGuides("").length, 12);

		assert.ok(searchClinicalGuides("одонтограмма").some((g) => g.id === "odontogram"));
		assert.ok(searchClinicalGuides("томография").some((g) => g.id === "imaging"));
		assert.ok(searchClinicalGuides("сплит").some((g) => g.id === "cashier"));
		assert.ok(searchClinicalGuides("VITA").some((g) => g.id === "dental_lab"));
		assert.ok(searchClinicalGuides("остатки").some((g) => g.id === "inventory"));
		assert.ok(searchClinicalGuides("mesh").some((g) => g.id === "lan_mesh"));
		assert.ok(searchClinicalGuides("счёт").some((g) => g.id === "cashier"), "Search for 'счёт' must find Cashier");
		assert.ok(searchClinicalGuides("счет").some((g) => g.id === "cashier"), "Search for 'счет' must find Cashier");
		assert.ok(searchClinicalGuides("оплата").some((g) => g.id === "cashier"), "Search for 'оплата' must find Cashier");
		assert.ok(searchClinicalGuides("чек").some((g) => g.id === "cashier"), "Search for 'чек' must find Cashier");
		assert.ok(searchClinicalGuides("зубы").some((g) => g.id === "odontogram"), "Search for 'зубы' must find Odontogram");
		assert.ok(searchClinicalGuides("детский").some((g) => g.id === "odontogram"), "Search for 'детский' must find Odontogram");
		assert.ok(searchClinicalGuides("снимок").some((g) => g.id === "imaging"), "Search for 'снимок' must find Imaging");
	});
});

describe("Knowledge Base & Learning Hub — Live Illustrated Articles SSR & Clinical Language Integrity", () => {
	it("renders all live illustrated KB articles without throwing or leaking decree codes", () => {
		assert.equal(ILLUSTRATED_KB_ARTICLES.length, 13);

		for (const article of ILLUSTRATED_KB_ARTICLES) {
			const html = renderToString(
				React.createElement(IllustratedKnowledgeArticleView, {
					article,
					onLaunchTour: () => {},
				}),
			);
			assert.ok(html.length > 500, `${article.id} HTML output should be rich and detailed (>500 chars)`);
			assert.ok(html.includes(article.title), `${article.id} must render its title`);
			assert.ok(html.includes("Спросить ассистента"), `${article.id} must expose assistant prompt action`);
			assert.doesNotMatch(
				html,
				/<h[12][^>]*>.*(?:Форма 043\/у|54-ФЗ|Приказ 804н).*<\/h[12]>/i,
				`${article.id} must not use bureaucratic decree codes in headings`,
			);
			assert.equal(/овердрафт|крафт|азопирам|фенолфталеин/i.test(html), false, `${article.id} leaked banned legacy term`);
		}
	});

	it("KnowledgeBaseHubModal renders clean closed state and open state", () => {
		const closedHtml = renderToString(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToString(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "schedule",
			}),
		);
		assert.ok(openHtml.includes("Обучение и база знаний DENTE"));
		assert.ok(openHtml.includes("Интерактивный тренажёр"));
		assert.ok(openHtml.includes("Клавиши"));
		assert.ok(openHtml.includes("Расписание и приём пациентов"));

		const cashierHtml = renderToString(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "cashier",
			}),
		);
		assert.equal(cashierHtml.includes("Обучение и база знаний DENTE"), true);
		assert.equal(searchClinicalGuides("КЛКТ").some((g) => g.id === "imaging"), true);
		assert.equal(getGuidesByCategory("finance").length >= 1, true);
		assert.equal(GUIDE_CATEGORIES.length >= 3, true);
	});
});

describe("Knowledge Base & Learning Hub — Topbar Integration & UI Labels", () => {
	it("workspaceTopbarLabels provides learning button configuration", () => {
		assert.ok(workspaceTopbarLabels.learning, "workspaceTopbarLabels must define learning");
		assert.equal(workspaceTopbarLabels.learning.label, "Обучение");
		assert.ok(workspaceTopbarLabels.learning.title.includes("База знаний"));
	});
});
