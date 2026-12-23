/**
 * apps/web/src/components/help/__tests__/knowledgeBaseAndRoleOnboarding08T.test.tsx
 *
 * Anti-Stale & Behavioral Verification Suite for Wave 08T (W81 Role Onboarding + W82 Illustrated KB).
 * - Zero phantom-no-sut, zero source-grep: imports and executes real SUT components & pure helpers.
 * - Verifies all 11 SVG illustrations (valid <svg>, unique useId() #id, 0 hardcoded #1e293b/#fff, 0 jargon).
 * - Verifies live doctor/admin synonym search ranking & role filtering.
 * - Verifies role onboarding tracks (solo_doctor isolation, 3-4 steps, valid articleId, valid routeResolver target).
 * - Verifies zero disabled Primary CTAs (Mandate 8e) and clean KnowledgeBaseHubModal / HelpDrawer SSR.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resolveClinicRoute, resolvedClinicRouteToAppView } from "../../../router/routeResolver";
import {
	ILLUSTRATED_KB_ARTICLES,
	KNOWLEDGE_ILLUSTRATION_IDS,
	KNOWLEDGE_ROLE_FILTERS,
	KnowledgeIllustration,
	IllustratedKnowledgeArticleView,
	getKnowledgeArticleById,
	resolveKnowledgeArticleForView,
	resolveKnowledgeArticleId,
	searchKnowledgeArticles,
} from "../index";
import { KnowledgeBaseHubModal } from "../../knowledge/KnowledgeBaseHubModal";
import { HelpDrawer } from "../../common/HelpDrawer";
import {
	ROLE_ONBOARDING_TRACKS,
	RoleOnboardingPanel,
	buildOnboardingStepTargetHash,
	getRoleOnboardingTrack,
	resolveOnboardingRoleKey,
	type CanonicalOnboardingRoleKey,
} from "../../onboarding";
import {
	RoleWelcomeSheet,
	resolveRoleWelcomeProfile,
} from "../../../features/settings-onboarding/onboarding";

const FORBIDDEN_SLANG_PATTERN =
	/043\/у|804н|54-ФЗ|257\/у|\bПСО\b|ФФД\s*1\.2|1\s*клик|\bUUID\b|\bAPI\b|\bLLM\b|\bRAG\b|\bReAct\b|\bIndexedDB\b|осуществлени[еяю]|данный\s/i;

const FORBIDDEN_HEX_IN_SVG_PATTERN = /#(fff|ffffff|1e293b|0f172a|334155|2dd4bf)\b/i;

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

describe("Wave 08T (W82) — Illustrated Knowledge Base SVG Schemes, Synonyms & Role Filters", () => {
	it("1. Renders all 11 SVG illustrations with valid <svg>, unique useId() #ids, CSS tokens only, and 0 jargon", () => {
		assert.equal(KNOWLEDGE_ILLUSTRATION_IDS.length, 11);
		assert.equal(ILLUSTRATED_KB_ARTICLES.length, 11);

		// Render all 11 illustrations together in one tree to verify zero SVG #id collisions
		const combinedHtml = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				...KNOWLEDGE_ILLUSTRATION_IDS.map((id) =>
					React.createElement(KnowledgeIllustration, { key: id, id }),
				),
			),
		);

		const allIds = Array.from(combinedHtml.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1] ?? "");
		assert.ok(allIds.length >= 22, "Each SVG illustration must define scoped defs ids (marker + clipPath)");
		assert.equal(
			new Set(allIds).size,
			allIds.length,
			"All SVG #id values across rendered illustrations must be strictly unique via useId()",
		);

		for (const id of KNOWLEDGE_ILLUSTRATION_IDS) {
			const html = renderToStaticMarkup(React.createElement(KnowledgeIllustration, { id }));
			assert.ok(html.startsWith("<svg"), `Illustration ${id} must render a root <svg>`);
			assert.ok(html.includes(`data-testid="knowledge-illustration-${id}"`));
			assert.ok(html.includes("var(--paper)"), `Illustration ${id} must use var(--paper) token`);
			assert.ok(html.includes("var(--primary)"), `Illustration ${id} must use var(--primary) token`);
			assert.ok(html.includes("var(--ink)"), `Illustration ${id} must use var(--ink) token`);
			assert.equal(
				FORBIDDEN_HEX_IN_SVG_PATTERN.test(html),
				false,
				`Illustration ${id} must not hardcode #fff/#1e293b/#2dd4bf colors`,
			);
			const textOnly = html.replace(/<[^>]+>/g, " ");
			assert.equal(
				FORBIDDEN_SLANG_PATTERN.test(textOnly),
				false,
				`Illustration ${id} text must not contain banned codes or dev jargon`,
			);
			// Callouts 1, 2, 3 must be present on every diagram
			assert.ok(textOnly.includes("1") && textOnly.includes("2") && textOnly.includes("3"));
		}
	});

	it("2. Searches live doctor/admin synonyms and ranks the canonical article first", () => {
		const queries: ReadonlyArray<{ query: string; expectedTopId: string }> = [
			{ query: "возврат чека", expectedTopId: "cashbox" },
			{ query: "вычет", expectedTopId: "cashbox" },
			{ query: "пропал интернет", expectedTopId: "lan_backup" },
			{ query: "непривязанный снимок", expectedTopId: "imaging_cbct" },
			{ query: "удалить зуб", expectedTopId: "odontogram_plans" },
		];

		for (const { query, expectedTopId } of queries) {
			const results = searchKnowledgeArticles(query);
			assert.ok(results.length >= 1, `Query "${query}" must return at least 1 article`);
			assert.equal(
				results[0]?.id,
				expectedTopId,
				`Query "${query}" must rank "${expectedTopId}" first, got "${results[0]?.id ?? "none"}"`,
			);
		}

		// Negative case: gibberish returns empty list honestly
		const empty = searchKnowledgeArticles("щзхъфывапролджэ12345");
		assert.equal(empty.length, 0, "Non-matching query must return empty array");
	});

	it("3. Filters articles strictly by role and maps every AppView context to a valid KB article", () => {
		assert.equal(KNOWLEDGE_ROLE_FILTERS.length, 5);

		const assistantArticles = searchKnowledgeArticles("", "assistant");
		assert.ok(assistantArticles.length >= 3);
		assert.ok(assistantArticles.some((a) => a.id === "warehouse_sanpin"));
		assert.equal(
			assistantArticles.some((a) => a.id === "analytics_payroll"),
			false,
			"Assistant filter must not expose owner-only P&L/payroll article",
		);

		const ownerArticles = searchKnowledgeArticles("", "owner");
		assert.ok(ownerArticles.some((a) => a.id === "analytics_payroll"));
		assert.ok(ownerArticles.some((a) => a.id === "lan_backup"));

		// Context mapping for F1 / TopBar ? button
		assert.equal(resolveKnowledgeArticleForView("finance"), "cashbox");
		assert.equal(resolveKnowledgeArticleForView("imaging"), "imaging_cbct");
		assert.equal(resolveKnowledgeArticleForView("schedule"), "schedule");
		assert.equal(resolveKnowledgeArticleForView("inventory"), "warehouse_sanpin");
		assert.equal(resolveKnowledgeArticleForView("lab"), "dental_lab");
		assert.equal(resolveKnowledgeArticleForView("analytics"), "analytics_payroll");
		assert.equal(resolveKnowledgeArticleId("unknown_xyz"), "quick_start");
	});

	it("4. Every KB article has valid routeResolver target, 3-5 steps, troubleshooting, 0 jargon, and unlocked Primary CTA", () => {
		for (const article of ILLUSTRATED_KB_ARTICLES) {
			assert.ok(
				article.steps.length >= 3 && article.steps.length <= 5,
				`Article ${article.id} must have 3-5 steps`,
			);
			assert.ok(
				article.troubleshooting.length >= 2,
				`Article ${article.id} must have >=2 troubleshooting entries`,
			);
			assert.equal(getKnowledgeArticleById(article.id).id, article.id);

			const targetHash =
				article.targetView === "settings" && article.targetSubTab
					? `#settings/${article.targetSubTab}`
					: `#${article.targetView}`;
			const resolvedRoute = resolveClinicRoute("", targetHash);
			const resolvedAppView = resolvedClinicRouteToAppView(resolvedRoute);
			assert.equal(
				resolvedAppView,
				article.targetView,
				`Article ${article.id} targetRoute ${targetHash} must resolve cleanly in routeResolver`,
			);

			const html = renderToStaticMarkup(
				React.createElement(IllustratedKnowledgeArticleView, {
					article,
					onLaunchTour: () => {},
				}),
			);
			assert.ok(html.includes(`data-testid="kb-article-${article.id}"`));
			assert.ok(html.includes(`data-testid="kb-go-to-section-${article.id}"`));
			assert.ok(html.includes("Перейти в раздел"));
			assert.equal(
				/<button\b[^>]*data-testid="kb-go-to-section-[^"]+"[^>]*\bdisabled\b/i.test(html),
				false,
				`Primary navigation CTA for ${article.id} must never be disabled`,
			);

			const visibleText = html.replace(/<[^>]+>/g, " ");
			assert.equal(
				FORBIDDEN_SLANG_PATTERN.test(visibleText),
				false,
				`Article ${article.id} must pass editorial copy purity without codes/jargon`,
			);
		}
	});

	it("5. KnowledgeBaseHubModal and HelpDrawer share the single SSOT illustrated view without errors", () => {
		const hubHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "cashbox",
			}),
		);
		assert.ok(hubHtml.includes('data-testid="knowledge-base-hub-modal"'));
		assert.ok(hubHtml.includes('data-testid="knowledge-illustration-cashbox"'));
		assert.ok(hubHtml.includes("Если что-то пошло не так"));
		assert.ok(hubHtml.includes("Перейти в раздел"));

		const drawerHtml = renderToStaticMarkup(
			React.createElement(HelpDrawer, {
				isOpen: true,
				onClose: () => {},
				initialTab: "imaging",
			}),
		);
		assert.ok(drawerHtml.includes('data-testid="help-drawer"'));
		assert.ok(drawerHtml.includes('data-testid="knowledge-illustration-imaging_cbct"'));
		assert.ok(drawerHtml.includes("Перейти в раздел"));
	});
});

describe("Wave 08T (W81) — Role Onboarding Tracks, Solo-Doctor Isolation & Anti-Stale Contracts", () => {
	const allRoleKeys: readonly CanonicalOnboardingRoleKey[] = [
		"solo_doctor",
		"doctor",
		"admin",
		"assistant",
		"owner",
	];

	it("1. Every canonical role has 3-4 steps with valid KB articleId and valid routeResolver target", () => {
		const validArticleIds = new Set(ILLUSTRATED_KB_ARTICLES.map((a) => a.id));

		for (const key of allRoleKeys) {
			const track = ROLE_ONBOARDING_TRACKS[key];
			assert.ok(
				track.steps.length >= 3 && track.steps.length <= 4,
				`Role ${key} must have 3-4 onboarding steps, got ${track.steps.length}`,
			);

			for (const step of track.steps) {
				assert.ok(
					validArticleIds.has(step.articleId),
					`Onboarding step ${step.id} references missing articleId "${step.articleId}"`,
				);
				assert.ok(
					step.title.trim().split(/\s+/).length <= 5,
					`Step title "${step.title}" should be concise (<= 5 words)`,
				);

				const hash = buildOnboardingStepTargetHash(step);
				const resolved = resolveClinicRoute("", hash);
				const resolvedAppView = resolvedClinicRouteToAppView(resolved);
				assert.equal(
					resolvedAppView,
					step.targetView,
					`Step ${step.id} hash ${hash} must resolve to ${step.targetView} in routeResolver`,
				);

				const combinedText = `${step.title} ${step.description}`;
				assert.equal(
					FORBIDDEN_SLANG_PATTERN.test(combinedText),
					false,
					`Step ${step.id} must not contain bureaucratic codes or dev jargon`,
				);
			}
		}
	});

	it("2. Solo-doctor onboarding strictly hides coordinators, payroll, assistants, and networks (Mandate 8n)", () => {
		assert.equal(resolveOnboardingRoleKey("doctor", "solo_doctor"), "solo_doctor");
		assert.equal(resolveOnboardingRoleKey("owner", "solo_doctor"), "solo_doctor");
		assert.equal(resolveOnboardingRoleKey("solo_doctor"), "solo_doctor");

		const soloTrack = getRoleOnboardingTrack("doctor", "solo_doctor");
		assert.equal(soloTrack.key, "solo_doctor");
		assert.equal(soloTrack.steps.length, 4);

		const soloPanelHtml = renderToStaticMarkup(
			React.createElement(RoleOnboardingPanel, {
				role: "doctor",
				clinicMode: "solo_doctor",
				forceVisible: true,
			}),
		);
		const soloWelcomeHtml = renderWithQuery(
			React.createElement(RoleWelcomeSheet, {
				open: true,
				onClose: () => {},
				role: "doctor",
				clinicMode: "solo_doctor",
			}),
		);

		const combinedSoloVisible = `${soloPanelHtml} ${soloWelcomeHtml}`.replace(/<[^>]+>/g, " ");
		const forbiddenForSolo = /координатор|зарплат|ассистент|филиал|сеть кабинетов|ведомост/i;
		assert.equal(
			forbiddenForSolo.test(combinedSoloVisible),
			false,
			`Solo-doctor onboarding must have 0 mentions of coordinators/payroll/assistants/networks: ${combinedSoloVisible}`,
		);
		assert.ok(soloPanelHtml.includes("Открыть"));
		assert.ok(soloPanelHtml.includes("Как это работает"));
		assert.equal(
			/<button\b[^>]*\bdisabled(?:\s*=|\s|>)/i.test(soloPanelHtml),
			false,
			"RoleOnboardingPanel must have zero disabled buttons",
		);
	});

	it("3. RoleWelcomeSheet links every role step to 'Открыть' and 'Как это работает' without disabled Primary CTA", () => {
		const roleSamples: ReadonlyArray<{ role: string; clinicMode?: string; expectedSteps: number }> = [
			{ role: "doctor", clinicMode: "solo_doctor", expectedSteps: 4 },
			{ role: "doctor", clinicMode: "small_clinic", expectedSteps: 4 },
			{ role: "registrar", expectedSteps: 4 },
			{ role: "assistant", expectedSteps: 3 },
			{ role: "senior_nurse", expectedSteps: 3 },
			{ role: "owner", clinicMode: "small_clinic", expectedSteps: 4 },
			{ role: "head_doctor", expectedSteps: 4 },
		];

		for (const sample of roleSamples) {
			const profile = resolveRoleWelcomeProfile(sample.role, sample.clinicMode);
			assert.equal(profile.steps.length, sample.expectedSteps);

			const html = renderWithQuery(
				React.createElement(RoleWelcomeSheet, {
					open: true,
					onClose: () => {},
					role: sample.role,
					clinicMode: sample.clinicMode,
				}),
			);
			assert.ok(html.includes('data-testid="role-welcome-sheet"'));
			assert.ok(html.includes("Открыть"));
			assert.ok(html.includes("Как это работает"));
			assert.equal(
				/<button\b[^>]*data-testid="role-welcome-start-tour-btn"[^>]*\bdisabled\b/i.test(html),
				false,
				`Primary CTA in RoleWelcomeSheet for ${sample.role} must never be disabled`,
			);
		}
	});
});
