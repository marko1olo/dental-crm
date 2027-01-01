/**
 * apps/web/src/components/help/__tests__/knowledgeBaseAndRoleOnboarding08T.test.tsx
 *
 * Anti-Stale & Behavioral Verification Suite for Wave 08T (W81 Onboarding 2.0 + W82 Real-Screenshot KB 2.0 + VC-13..VC-21).
 * - Zero phantom-no-sut, zero source-grep: imports and executes real SUT components, helpers & real WebP disk checks.
 * - Verifies all 24 WebP screen assets (12 pairs Light/Dark) exist on disk, > 5 KB, with valid RIFF/WEBP header.
 * - Verifies VC-13 (0 invalid SVG height="auto"), VC-14 (0 line-clamp-2 & 0 "Рук."), VC-15 (whitespace-nowrap counter), VC-21 (unified ghost header actions).
 * - Verifies all 5 role tracks (5-8 steps, solo_doctor isolation, doctor 0px cashbox/P&L, assistant_autoclave -> #scanner?subTab=sterilization, owner prices -> #settings/prices).
 * - Verifies AnnotatedScreenIllustration (callout sync, Zoom button, SVG fallback), WelcomeSlideshowModal, ContextualScreenHint, SoftScreenBeacon.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resolveClinicRoute, resolvedClinicRouteToAppView } from "../../../router/routeResolver";
import { resolveSettingsRouteFromHash } from "../../../utils/routeUtils";
import {
	AnnotatedScreenIllustration,
	CLINICAL_GUIDES,
	CLINICAL_HOTKEYS_REGISTRY,
	GUIDE_CATEGORIES,
	ILLUSTRATED_KB_ARTICLES,
	KNOWLEDGE_ILLUSTRATION_IDS,
	KNOWLEDGE_ROLE_FILTERS,
	KnowledgeIllustration,
	IllustratedKnowledgeArticleView,
	buildKnowledgeScreenUrl,
	getGuideById,
	getGuidesByCategory,
	getKnowledgeArticleById,
	resolveKnowledgeArticleForView,
	resolveKnowledgeArticleId,
	searchClinicalGuides,
	searchKnowledgeArticles,
	type KnowledgeScreenAssetId,
} from "../index";
import { workspaceTopbarLabels } from "../../../workspaceUiLabels";
import { KnowledgeBaseHubModal } from "../../knowledge/KnowledgeBaseHubModal";
import { HelpDrawer } from "../../common/HelpDrawer";
import {
	CONTEXTUAL_SCREEN_HINTS,
	ContextualScreenHint,
	ROLE_ONBOARDING_TRACKS,
	RoleOnboardingPanel,
	SoftScreenBeacon,
	WelcomeSlideshowModal,
	buildOnboardingStepTargetHash,
	dismissContextualHint,
	dismissSoftScreenBeacon,
	getActiveSoftScreenBeacon,
	getRoleOnboardingTrack,
	getWelcomeSlidesForRole,
	isContextualHintDismissed,
	isWelcomeSlideshowDismissed,
	markWelcomeSlideshowDismissed,
	pluralizeOnboardingSteps,
	resetAllContextualScreenHints,
	resetWelcomeSlideshowDismissal,
	resolveOnboardingRoleKey,
	subscribeSoftScreenBeacon,
	triggerSoftScreenBeacon,
	type CanonicalOnboardingRoleKey,
} from "../../onboarding";
import {
	RoleWelcomeSheet,
	resolveRoleWelcomeProfile,
} from "../../../features/settings-onboarding/onboarding";
import {
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "../../../tests/helpers/htmlButtonAssertions.js";

const FORBIDDEN_SLANG_PATTERN =
	/043\/у|804н|54-ФЗ|257\/у|\bПСО\b|ФФД\s*1\.2|1\s*клик|\bUUID\b|\bAPI\b|\bLLM\b|\bRAG\b|\bReAct\b|\bIndexedDB\b|осуществлени[еяю]|данный\s|Рук\./i;

const FORBIDDEN_HEX_IN_SVG_PATTERN = /#(fff|ffffff|1e293b|0f172a|334155|2dd4bf)\b/i;

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

function withMemoryStorage(fn: () => void): void {
	const store = new Map<string, string>();
	const storageStub: Storage = {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, String(value));
		},
	};
	const originalWindow = globalThis.window;
	const originalStorage = globalThis.localStorage;
	Object.defineProperty(globalThis, "localStorage", {
		value: storageStub,
		configurable: true,
		writable: true,
	});
	if (typeof globalThis.window === "undefined") {
		Object.defineProperty(globalThis, "window", {
			value: { localStorage: storageStub },
			configurable: true,
			writable: true,
		});
	}
	try {
		fn();
	} finally {
		Object.defineProperty(globalThis, "localStorage", {
			value: originalStorage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: originalWindow,
			configurable: true,
			writable: true,
		});
	}
}

describe("Wave 08T (W82) — Real WebP KB Screenshots, SVG Fallback (VC-13), Synonyms & Hub Purity (VC-14/VC-21)", () => {
	it("1. All 24 WebP screen assets (11 in-app KB screens + sanpin_cycle, Light & Dark) exist on disk, > 5 KB, valid RIFF/WEBP", () => {
		const kbScreensDir = path.resolve(
			path.dirname(fileURLToPath(import.meta.url)),
			"../../../../public/kb-screens",
		);
		const webpArticleIds = ILLUSTRATED_KB_ARTICLES.filter((a) => !a.preferSvgIllustration).map(
			(a) => a.illustrationId,
		);
		const allScreenIds: readonly KnowledgeScreenAssetId[] = [
			...webpArticleIds,
			"sanpin_cycle",
		];
		assert.equal(allScreenIds.length, 12);

		for (const screenId of allScreenIds) {
			for (const theme of ["light", "dark"] as const) {
				const url = buildKnowledgeScreenUrl(screenId, theme);
				assert.equal(url, `/kb-screens/${screenId}_${theme}.webp`);

				const diskPath = path.join(kbScreensDir, `${screenId}_${theme}.webp`);
				assert.ok(fs.existsSync(diskPath), `Missing WebP KB screenshot on disk: ${diskPath}`);
				const stat = fs.statSync(diskPath);
				assert.ok(
					stat.size > 5 * 1024,
					`WebP KB screenshot ${diskPath} must be > 5 KB, got ${stat.size} bytes`,
				);
				const header = fs.readFileSync(diskPath).subarray(0, 12);
				assert.equal(header.subarray(0, 4).toString("ascii"), "RIFF");
				assert.equal(header.subarray(8, 12).toString("ascii"), "WEBP");
			}
		}
	});

	it("2. Renders all 13 SVG illustrations with valid <svg>, 0 invalid height='auto' (VC-13), 0 phantom FIO/banned terms & unique #ids", () => {
		assert.equal(KNOWLEDGE_ILLUSTRATION_IDS.length, 13);
		assert.equal(ILLUSTRATED_KB_ARTICLES.length, 13);

		const combinedHtml = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				...KNOWLEDGE_ILLUSTRATION_IDS.map((id) =>
					React.createElement(KnowledgeIllustration, { key: id, id }),
				),
			),
		);

		assert.equal(
			/\bheight="auto"/i.test(combinedHtml),
			false,
			"VC-13 regression: SVG illustrations must NEVER emit invalid height='auto' attribute",
		);

		const allIds = Array.from(combinedHtml.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1] ?? "");
		assert.ok(allIds.length >= 24, "Each SVG illustration must define scoped defs ids");
		assert.equal(new Set(allIds).size, allIds.length, "All SVG #ids must be unique via useId()");

		const bannedPhantomOrSlop =
			/крафт|азопирам|фенолфталеин|овердрафт|скрытую кровь|Смирнова|Иванов|Орлова|Соколов|Петров|Барабаш|30%/i;

		for (const id of KNOWLEDGE_ILLUSTRATION_IDS) {
			const html = renderToStaticMarkup(React.createElement(KnowledgeIllustration, { id }));
			assert.ok(html.startsWith("<svg"));
			assert.ok(html.includes(`data-testid="knowledge-illustration-${id}"`));
			assert.ok(html.includes("var(--paper)"));
			assert.ok(html.includes("var(--primary)"));
			assert.ok(html.includes("var(--ink)"));
			assert.equal(FORBIDDEN_HEX_IN_SVG_PATTERN.test(html), false);
			const textOnly = html.replace(/<[^>]+>/g, " ");
			assert.equal(FORBIDDEN_SLANG_PATTERN.test(textOnly), false);
			assert.equal(bannedPhantomOrSlop.test(textOnly), false, `Illustration ${id} leaked banned/phantom term`);
			assert.ok(textOnly.includes("1") && textOnly.includes("2") && textOnly.includes("3"));
			if (id === "quick_start") {
				assert.ok(textOnly.includes("Смена") && textOnly.includes("Записи") && textOnly.includes("Пациенты"));
			}
			if (id === "install_windows") {
				assert.ok(textOnly.includes("SmartScreen") && textOnly.includes("dente.local:4443"));
			}
			if (id === "leads_marketing") {
				assert.ok(textOnly.includes("Воронка обращений") && textOnly.includes("Источники и акции"));
			}
		}
	});

	it("3. AnnotatedScreenIllustration syncs active pin ①..③, renders Zoom button, and falls back cleanly to SVG without height='auto'", () => {
		const article = getKnowledgeArticleById("cashbox");
		const html = renderToStaticMarkup(
			React.createElement(AnnotatedScreenIllustration, {
				screenId: article.illustrationId,
				alt: article.title,
				callouts: article.callouts,
				activeStepNumber: 2,
			}),
		);

		assert.ok(html.includes('src="/kb-screens/cashbox_light.webp"'));
		assert.ok(html.includes('loading="lazy"'), "KB WebP images must use loading='lazy' for 4GB RAM budget");
		assert.ok(html.includes(`alt="${article.title}"`), "KB WebP images must carry descriptive Russian alt");
		assert.ok(html.includes('data-testid="kb-screen-pin-cashbox-1"'));
		assert.ok(html.includes('data-testid="kb-screen-pin-cashbox-2"'));
		assert.ok(html.includes('data-testid="kb-screen-pin-cashbox-3"'));
		assert.ok(
			html.includes('aria-pressed="true"') && html.includes(article.callouts[1]?.label ?? ""),
			"Active step 2 callout must be highlighted and mirrored in caption",
		);
		assert.ok(html.includes('data-testid="kb-screen-zoom-btn-cashbox"'));

		const fallbackHtml = renderToStaticMarkup(
			React.createElement(AnnotatedScreenIllustration, {
				screenId: article.illustrationId,
				alt: article.title,
				callouts: article.callouts,
				activeStepNumber: 2,
				forceSvgFallback: true,
			}),
		);
		assert.ok(fallbackHtml.includes('data-testid="knowledge-illustration-cashbox"'));
		assert.equal(/\bheight="auto"/i.test(fallbackHtml), false);
	});

	it("4. Searches live doctor/admin synonyms and filters strictly by role (0 'Рук.' abbreviation — VC-14)", () => {
		assert.equal(KNOWLEDGE_ROLE_FILTERS.length, 5);
		assert.equal(
			KNOWLEDGE_ROLE_FILTERS.some((f) => f.shortLabel.includes(".")),
			false,
			"VC-14: Role filter labels must not use dot-abbreviations like 'Рук.'",
		);

		const queries: ReadonlyArray<{ query: string; expectedTopId: string }> = [
			{ query: "возврат чека", expectedTopId: "cashbox" },
			{ query: "вычет", expectedTopId: "cashbox" },
			{ query: "пропал интернет", expectedTopId: "lan_backup" },
			{ query: "непривязанный снимок", expectedTopId: "imaging_cbct" },
			{ query: "удалить зуб", expectedTopId: "odontogram_plans" },
			{ query: "установка windows", expectedTopId: "install_windows" },
			{ query: "smartscreen", expectedTopId: "install_windows" },
			{ query: "пакет диагностики", expectedTopId: "install_windows" },
		];

		for (const { query, expectedTopId } of queries) {
			const results = searchKnowledgeArticles(query);
			assert.ok(results.length >= 1);
			assert.equal(results[0]?.id, expectedTopId);
		}

		assert.equal(searchKnowledgeArticles("щзхъфывапролджэ12345").length, 0);

		const assistantArticles = searchKnowledgeArticles("", "assistant");
		assert.ok(assistantArticles.some((a) => a.id === "warehouse_sanpin"));
		assert.equal(assistantArticles.some((a) => a.id === "analytics_payroll"), false);

		assert.equal(resolveKnowledgeArticleForView("finance"), "cashbox");
		assert.equal(resolveKnowledgeArticleForView("imaging"), "imaging_cbct");
		assert.equal(resolveKnowledgeArticleForView("scanner"), "warehouse_sanpin");
		assert.equal(resolveKnowledgeArticleId("unknown_xyz"), "quick_start");
	});

	it("5. Every KB article has valid routeResolver target, callouts, assistant prompt, unlocked Primary CTA, and clean Hub/Drawer SSR (VC-14/VC-21)", () => {
		for (const article of ILLUSTRATED_KB_ARTICLES) {
			assert.ok(article.steps.length >= 3 && article.steps.length <= 5);
			assert.ok(article.callouts.length >= 3);
			assert.ok(article.navSummary.length >= 8 && article.navSummary.length <= 42);
			assert.ok(article.assistantPrompt.length >= 15);
			assert.ok(article.troubleshooting.length >= 2);

			const targetHash =
				article.targetView === "settings" && article.targetSubTab
					? `#settings/${article.targetSubTab}`
					: `#${article.targetView}`;
			const resolvedAppView = resolvedClinicRouteToAppView(resolveClinicRoute("", targetHash));
			assert.equal(resolvedAppView, article.targetView);

			const html = renderToStaticMarkup(
				React.createElement(IllustratedKnowledgeArticleView, {
					article,
					onLaunchTour: () => {},
				}),
			);
			assert.ok(html.includes(`data-testid="kb-article-${article.id}"`));
			assert.ok(html.includes(`data-testid="kb-go-to-section-${article.id}"`));
			assert.ok(html.includes(`data-testid="kb-ask-assistant-${article.id}"`));
			assert.ok(html.includes("Спросить ассистента"));
			const goToSectionTag =
				findButtonTags(html).find((tag) => tag.includes(`data-testid="kb-go-to-section-${article.id}"`)) ?? "";
			assert.ok(goToSectionTag.length > 0);
			assert.equal(hasDisabledAttrOnTag(goToSectionTag), false);
			assert.equal(FORBIDDEN_SLANG_PATTERN.test(html.replace(/<[^>]+>/g, " ")), false);
		}

		const hubHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "cashbox",
			}),
		);
		assert.ok(hubHtml.includes('data-testid="knowledge-base-hub-modal"'));
		assert.ok(hubHtml.includes('data-testid="kb-overview-slideshow-btn"'));
		assert.ok(hubHtml.includes('data-testid="kb-shortcuts-btn"'));
		assert.ok(hubHtml.includes('data-testid="kb-print-btn"'));
		assert.ok(hubHtml.includes('data-testid="kb-reset-hints-btn"'));
		assert.ok(hubHtml.includes("Обзор программы"));
		assert.ok(hubHtml.includes("Показать подсказки снова"));
		assert.ok(hubHtml.includes("Владелец"));
		assert.equal(hubHtml.includes("line-clamp-2"), false, "VC-14: sidebar items must not use line-clamp-2");

		const drawerHtml = renderToStaticMarkup(
			React.createElement(HelpDrawer, {
				isOpen: true,
				onClose: () => {},
				initialTab: "imaging",
			}),
		);
		assert.ok(drawerHtml.includes('data-testid="help-drawer"'));
		assert.equal(
			drawerHtml.includes('data-testid="annotated-screen-imaging_cbct"'),
			true,
		);

		const installArticle = getKnowledgeArticleById("install_windows");
		assert.equal(installArticle.preferSvgIllustration, true);
		assert.deepEqual(installArticle.hotkeys, ["Win+Shift+S"]);
		const installHtml = renderToStaticMarkup(
			React.createElement(IllustratedKnowledgeArticleView, { article: installArticle }),
		);
		assert.equal(installHtml.includes("/kb-screens/install_windows_"), false);
		assert.equal(installHtml.includes("dentecrm.ru/download"), false);
		assert.ok(installHtml.includes('data-testid="knowledge-illustration-install_windows"'));
		assert.ok(installHtml.includes('data-testid="install-windows-mobile-cards"'));
		assert.ok(installHtml.includes("DENTE-Setup.exe"));
		assert.ok(installHtml.includes("DENTE-Portable.exe"));
		assert.equal(installHtml.includes("0.1.0"), false, "install_windows must not hardcode patch version 0.1.0");
		assert.ok(installHtml.includes(".dentalbackup"), "install_windows must reference .dentalbackup");
		assert.ok(installHtml.includes("SmartScreen"));
		assert.ok(installHtml.includes("Smart App Control"));
		assert.ok(installHtml.includes("4,5 ГБ ОЗУ"));
		assert.ok(installHtml.includes("папка с базой клиники (pgdata) не стирается"));
		assert.ok(installHtml.includes("backups/pre-update/"));
		assert.ok(installHtml.includes("https://dente.local:4443"));
		assert.ok(installHtml.includes("Скачать пакет диагностики"));
		assert.ok(installHtml.includes("Win+Shift+S"));
		const installVisibleText = installHtml.replace(/<[^>]+>/g, " ");
		assert.equal(
			/\bx64\b|\bNSIS\b|(?<!DENTE-)\bportable\b|\(potato\)|\bGPU\b|метрик|смен[еы]\s+IP|\bF5\b/i.test(
				installVisibleText,
			),
			false,
			"install_windows must not leak x64/NSIS/standalone portable/(potato)/GPU/метрики/смене IP/F5 jargon",
		);
		assert.equal(
			/крафт|азопирам|фенолфталеин|овердрафт/i.test(JSON.stringify(ILLUSTRATED_KB_ARTICLES)),
			false,
			"KB articles must not retain banned legacy synonyms",
		);
	});
});

describe("Wave 08T (W81) — 4-Layer Onboarding 2.0, Role Tracks, Autoclave Route, Slideshow, Beacon & Hints", () => {
	const expectedCounts: Readonly<Record<CanonicalOnboardingRoleKey, number>> = {
		solo_doctor: 8,
		doctor: 7,
		admin: 7,
		assistant: 5,
		accountant: 5,
		curator: 5,
		call_center_operator: 5,
		marketer: 5,
		dental_technician: 5,
		owner: 7,
	};

	it("1. All 5 role tracks have 5-8 rich practical steps, valid articleId, valid routeResolver target & fixed autoclave/prices subTabs", () => {
		const validArticleIds = new Set(ILLUSTRATED_KB_ARTICLES.map((a) => a.id));

		for (const [key, expectedLength] of Object.entries(expectedCounts) as Array<
			[CanonicalOnboardingRoleKey, number]
		>) {
			const track = ROLE_ONBOARDING_TRACKS[key];
			assert.equal(
				track.steps.length,
				expectedLength,
				`Role ${key} must have ${expectedLength} onboarding steps, got ${track.steps.length}`,
			);

			for (const step of track.steps) {
				assert.ok(validArticleIds.has(step.articleId), `Missing KB articleId ${step.articleId}`);
				assert.ok(step.targetSelector && step.targetSelector.length > 0);
				const hash = buildOnboardingStepTargetHash(step);
				const resolved = resolveClinicRoute("", hash);
				const resolvedAppView = resolvedClinicRouteToAppView(resolved);
				assert.equal(
					resolvedAppView,
					step.targetView,
					`Step ${step.id} hash ${hash} must resolve to ${step.targetView}`,
				);
				assert.equal(
					FORBIDDEN_SLANG_PATTERN.test(`${step.title} ${step.description}`),
					false,
					`Step ${step.id} must pass editorial copy purity`,
				);
			}
		}

		// Verify fixed assistant_autoclave route leads directly to sterilization journal (scanner + subTab=sterilization)
		const autoclaveStep = ROLE_ONBOARDING_TRACKS.assistant.steps.find(
			(step) => step.id === "assistant_autoclave",
		);
		assert.ok(autoclaveStep);
		assert.equal(autoclaveStep.targetView, "scanner");
		assert.equal(autoclaveStep.targetSubTab, "sterilization");
		const autoclaveHash = buildOnboardingStepTargetHash(autoclaveStep);
		assert.equal(autoclaveHash, "#scanner?subTab=sterilization");
		const resolvedAutoclave = resolveClinicRoute("", autoclaveHash);
		assert.equal(resolvedAutoclave.view, "warehouse");
		assert.equal(resolvedAutoclave.subTab, "sterilization");
		assert.equal(resolvedClinicRouteToAppView(resolvedAutoclave), "scanner");

		// Verify fixed owner_pricelist_team routes to canonical #settings/prices (not broken pricelist fallback)
		const ownerPricesStep = ROLE_ONBOARDING_TRACKS.owner.steps.find(
			(step) => step.id === "owner_pricelist_team",
		);
		assert.ok(ownerPricesStep);
		const ownerPricesHash = buildOnboardingStepTargetHash(ownerPricesStep);
		assert.equal(ownerPricesHash, "#settings/prices");
		assert.equal(resolveSettingsRouteFromHash(ownerPricesHash).subTab, "prices");

		// Verify Russian pluralization helper
		assert.equal(pluralizeOnboardingSteps(1), "1 шаг");
		assert.equal(pluralizeOnboardingSteps(3), "3 шага");
		assert.equal(pluralizeOnboardingSteps(5), "5 шагов");
		assert.equal(pluralizeOnboardingSteps(7), "7 шагов");
		assert.equal(pluralizeOnboardingSteps(8), "8 шагов");
	});

	it("2. Solo-doctor hides team/payroll/assistants/networks and non-solo doctor hides cashbox/P&L (Mandate 8n + VC-15)", () => {
		assert.equal(resolveOnboardingRoleKey("doctor", "solo_doctor"), "solo_doctor");
		assert.equal(resolveOnboardingRoleKey("owner", "solo_doctor"), "solo_doctor");
		assert.equal(getRoleOnboardingTrack("doctor", "solo_doctor").steps.length, 8);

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
		const soloRawTrackText = getRoleOnboardingTrack("doctor", "solo_doctor")
			.steps.map((s) => `${s.title} ${s.description} ${s.beaconText ?? ""}`)
			.join(" ");
		const forbiddenForSolo = /координатор|зарплат|ассистент|филиал|сеть кабинетов|ведомост|сетку кресел/i;
		assert.equal(forbiddenForSolo.test(combinedSoloVisible), false);
		assert.equal(forbiddenForSolo.test(soloRawTrackText), false);

		// VC-15 check: counter has whitespace-nowrap shrink-0 so "0 из 8" never wraps vertically
		assert.ok(soloPanelHtml.includes('data-testid="role-onboarding-counter"'));
		assert.ok(soloPanelHtml.includes("whitespace-nowrap shrink-0"));
		assert.ok(soloPanelHtml.includes("Показать на экране"));
		assert.ok(soloPanelHtml.includes("Открыть разбор"));
		assert.ok(soloPanelHtml.includes("Уже знаю"));
		assert.equal(hasDisabledButtonAttr(soloPanelHtml), false);

		// Non-solo clinic doctor: 0px cashbox / P&L / revenue / payroll / marketing
		const doctorTrack = getRoleOnboardingTrack("doctor", "small_clinic");
		const doctorText = doctorTrack.steps
			.map((s) => `${s.title} ${s.description} ${s.beaconText ?? ""} ${s.targetView}`)
			.join(" ");
		assert.equal(/касс|оплат|сплит|инкассац|z-отч|выручк|зарплат|маркетинг|p&l|finance|analytics|marketing/i.test(doctorText), false);
		assert.equal(
			doctorTrack.steps.some((s) => s.targetView === "finance" || s.targetView === "analytics" || s.targetView === "marketing"),
			false,
		);

		// Registrar / Admin: 0px analytics P&L and 0px clinical odontogram
		const adminTrack = getRoleOnboardingTrack("registrar");
		const adminText = adminTrack.steps
			.map((s) => `${s.title} ${s.description} ${s.beaconText ?? ""} ${s.targetView}`)
			.join(" ");
		assert.equal(
			adminTrack.steps.some((s) => s.targetView === "analytics" || s.targetView === "visit" || s.targetView === "pipeline"),
			false,
		);
		assert.equal(/выручк|прибыл|зарплат|p&l|одонтограмм|зубн/i.test(adminText), false);

		// Assistant / Senior nurse: 0px finance / analytics / payroll
		const assistantTrack = getRoleOnboardingTrack("assistant");
		const assistantText = assistantTrack.steps
			.map((s) => `${s.title} ${s.description} ${s.beaconText ?? ""} ${s.targetView}`)
			.join(" ");
		assert.equal(
			assistantTrack.steps.some((s) => s.targetView === "finance" || s.targetView === "analytics"),
			false,
		);
		assert.equal(/касс|выручк|зарплат|p&l/i.test(assistantText), false);
	});

	it("3. WelcomeSlideshowModal renders 5-6 real-screen slides per role, skips freely, and persists dismissal", () => {
		withMemoryStorage(() => {
			assert.equal(isWelcomeSlideshowDismissed(), false);

			for (const roleKey of Object.keys(expectedCounts) as CanonicalOnboardingRoleKey[]) {
				const slides = getWelcomeSlidesForRole(roleKey);
				assert.ok(
					slides.length >= 5 && slides.length <= 6,
					`Role ${roleKey} slideshow must have 5-6 slides, got ${slides.length}`,
				);

				const html = renderToStaticMarkup(
					React.createElement(WelcomeSlideshowModal, {
						open: true,
						onClose: () => {},
						role: roleKey,
					}),
				);
				assert.ok(html.includes('data-testid="welcome-slideshow-modal"'));
				assert.ok(html.includes('data-testid="welcome-slideshow-skip-btn"'));
				assert.ok(html.includes("Пропустить — сразу к работе"));
				assert.ok(html.includes('data-testid="welcome-slideshow-next-btn"'));
				assert.ok(html.includes(`/kb-screens/${slides[0]?.screenId}_light.webp`));
				const navTags = findButtonTags(html).filter(
					(tag) =>
						tag.includes('data-testid="welcome-slideshow-skip-btn"') ||
						tag.includes('data-testid="welcome-slideshow-next-btn"'),
				);
				assert.equal(navTags.length, 2);
				assert.equal(navTags.some(hasDisabledAttrOnTag), false);
			}

			markWelcomeSlideshowDismissed();
			assert.equal(isWelcomeSlideshowDismissed(), true);
			resetWelcomeSlideshowDismissal();
			assert.equal(isWelcomeSlideshowDismissed(), false);
		});
	});

	it("4. ContextualScreenHint renders strictly in-flow (0 fixed overlap on R2-01/VH-05/04b_sanpin), omits visit/analytics per bc0b801c, dismisses cleanly, and restores via resetAllContextualScreenHints", () => {
		withMemoryStorage(() => {
			assert.equal(Object.keys(CONTEXTUAL_SCREEN_HINTS).length, 5);
			assert.equal(CONTEXTUAL_SCREEN_HINTS.visit, undefined);
			assert.equal(CONTEXTUAL_SCREEN_HINTS.analytics, undefined);

			const inFlowHtml = renderToStaticMarkup(
				React.createElement(ContextualScreenHint, { activeView: "schedule" }),
			);
			assert.ok(inFlowHtml.includes('data-testid="contextual-screen-hint-schedule"'));
			assert.ok(inFlowHtml.includes('data-hint-mode="in-flow"'));
			assert.ok(inFlowHtml.includes("Подробнее"));
			assert.equal(inFlowHtml.includes("(F1)"), false);
			assert.ok(inFlowHtml.includes("Понятно"));
			assert.equal(/\bfixed\b/.test(inFlowHtml), false, "R2-01/VH-05/04b_sanpin: Hint must NEVER use position:fixed");

			// Suppressed while a modal, Copilot, or SoftScreenBeacon is open -> 0px
			const suppressedHtml = renderToStaticMarkup(
				React.createElement(ContextualScreenHint, { activeView: "schedule", suppressed: true }),
			);
			assert.equal(suppressedHtml, "");

			// Dismiss persists and hides hint
			dismissContextualHint("schedule");
			assert.equal(isContextualHintDismissed("schedule"), true);
			const dismissedHtml = renderToStaticMarkup(
				React.createElement(ContextualScreenHint, { activeView: "schedule" }),
			);
			assert.equal(dismissedHtml, "");

			// "Показать подсказки снова" restores it
			resetAllContextualScreenHints();
			assert.equal(isContextualHintDismissed("schedule"), false);
			const restoredHtml = renderToStaticMarkup(
				React.createElement(ContextualScreenHint, { activeView: "schedule" }),
			);
			assert.ok(restoredHtml.includes('data-testid="contextual-screen-hint-schedule"'));
		});
	});

	it("5. SoftScreenBeacon renders without fullscreen dark backdrop and dismisses cleanly via pub/sub", () => {
		const observed: Array<string | null> = [];
		const unsub = subscribeSoftScreenBeacon((req) => {
			observed.push(req?.id ?? null);
		});

		try {
			triggerSoftScreenBeacon({
				id: "solo_emr_norm",
				title: "Медкарта: норма и голос",
				description: "Нажмите Shift+N, чтобы выставить физиологическую норму сразу.",
				targetSelector: '[data-testid="visit-workspace"]',
				articleId: "medical_record",
			});
			assert.equal(getActiveSoftScreenBeacon()?.id, "solo_emr_norm");

			const html = renderToStaticMarkup(
				React.createElement(SoftScreenBeacon, {
					initialRequest: getActiveSoftScreenBeacon(),
				}),
			);
			assert.ok(html.includes('data-testid="soft-screen-beacon-card"'));
			assert.ok(html.includes('data-beacon-mode="in-flow"'));
			assert.ok(html.includes("Открыть разбор"));
			assert.ok(html.includes("Понятно"));
			assert.equal(
				/\bfixed\b|bg-black|inset-0/.test(html),
				false,
				"SoftScreenBeacon card must render strictly in-flow with 0 fixed overlap and 0 fullscreen dark backdrop",
			);

			dismissSoftScreenBeacon();
			assert.equal(getActiveSoftScreenBeacon(), null);
			assert.deepEqual(observed, ["solo_emr_norm", null]);

			const emptyHtml = renderToStaticMarkup(React.createElement(SoftScreenBeacon));
			assert.equal(emptyHtml, "");
		} finally {
			unsub();
			dismissSoftScreenBeacon();
		}
	});

	it("6. RoleWelcomeSheet uses correct Russian pluralization across all roles without disabled Primary CTA", () => {
		const roleSamples: ReadonlyArray<{ role: string; clinicMode?: string; expectedSteps: number }> = [
			{ role: "doctor", clinicMode: "solo_doctor", expectedSteps: 8 },
			{ role: "doctor", clinicMode: "small_clinic", expectedSteps: 7 },
			{ role: "registrar", expectedSteps: 7 },
			{ role: "assistant", expectedSteps: 5 },
			{ role: "senior_nurse", expectedSteps: 5 },
			{ role: "owner", clinicMode: "small_clinic", expectedSteps: 7 },
			{ role: "head_doctor", expectedSteps: 7 },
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
			assert.ok(html.includes(pluralizeOnboardingSteps(sample.expectedSteps)));
			const startTourTag =
				findButtonTags(html).find((tag) => tag.includes('data-testid="role-welcome-start-tour-btn"')) ?? "";
			assert.ok(startTourTag.length > 0);
			assert.equal(hasDisabledAttrOnTag(startTourTag), false);
		}
	});
});

describe("Legacy clinicalHelpCatalog.ts Registry, Synonyms, Closed Modal & Topbar Label (ported from knowledgeBaseHub.test.ts)", () => {
	it("1. Registers all 12 core clinical guides across 5 non-orphan categories with complete metadata", () => {
		assert.equal(CLINICAL_GUIDES.length, 12);
		const expectedIds: ReadonlyArray<Parameters<typeof getGuideById>[0]> = [
			"schedule", "odontogram", "medical_record", "cashier",
			"imaging", "treatment_plans", "dental_lab", "inventory",
			"sanpin", "leads", "lan_mesh", "analytics",
		];
		for (const expectedId of expectedIds) {
			const guide = getGuideById(expectedId);
			assert.ok(guide, `Guide '${expectedId}' must be present in registry`);
			assert.ok(guide.title.length > 5 && guide.shortTitle.length > 2 && guide.badge.length > 2);
			assert.ok(guide.description.length > 10 && Array.isArray(guide.keywords) && guide.keywords.length >= 3);
		}

		assert.equal(GUIDE_CATEGORIES.length, 5);
		const categoryIds = GUIDE_CATEGORIES.map((c) => c.id);
		assert.deepEqual(categoryIds, ["clinical", "finance", "diagnostics", "lab_warehouse", "infrastructure"]);
		for (const catId of categoryIds) {
			assert.ok(getGuidesByCategory(catId).length >= 1, `Category '${catId}' must not be orphan`);
		}
	});

	it("2. searchClinicalGuides handles Russian synonyms, ё/е normalization, and inflections without legacy jargon", () => {
		assert.equal(searchClinicalGuides("").length, 12);
		const cases: ReadonlyArray<readonly [string, Parameters<typeof getGuideById>[0]]> = [
			["одонтограмма", "odontogram"],
			["томография", "imaging"],
			["КЛКТ", "imaging"],
			["снимок", "imaging"],
			["сплит", "cashier"],
			["VITA", "dental_lab"],
			["остатки", "inventory"],
			["техкарта", "inventory"],
			["mesh", "lan_mesh"],
			["счёт", "cashier"],
			["счет", "cashier"],
			["оплата", "cashier"],
			["чек", "cashier"],
			["зубы", "odontogram"],
			["детский", "odontogram"],
		];
		for (const [query, expectedId] of cases) {
			assert.ok(
				searchClinicalGuides(query).some((g) => g.id === expectedId),
				`Search for '${query}' must include '${expectedId}'`,
			);
		}
		assert.equal(
			/овердрафт|крафт|азопирам|фенолфталеин/i.test(JSON.stringify(CLINICAL_GUIDES)),
			false,
			"CLINICAL_GUIDES must not retain banned legacy jargon removed in 30d65a6b26",
		);
	});

	it("3. KnowledgeBaseHubModal renders empty when closed and opens schedule/cashier tabs cleanly", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHtml, "");

		const scheduleHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, { isOpen: true, onClose: () => {}, initialTab: "schedule" }),
		);
		assert.ok(scheduleHtml.includes("Обучение и База знаний DENTE"));
		assert.ok(scheduleHtml.includes("Интерактивный тренажёр"));
		assert.ok(scheduleHtml.includes("Клавиши"));
		assert.ok(scheduleHtml.includes("Расписание и приём пациентов"));

		const cashierHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, { isOpen: true, onClose: () => {}, initialTab: "cashier" }),
		);
		assert.ok(cashierHtml.includes("Обучение и База знаний DENTE"));
	});

	it("4. workspaceTopbarLabels provides learning button configuration", () => {
		assert.ok(workspaceTopbarLabels.learning);
		assert.equal(workspaceTopbarLabels.learning.label, "Обучение");
		assert.ok(workspaceTopbarLabels.learning.title.includes("База знаний"));
	});
});

describe("Batch499 (Audit32-RO #18/#20) — KB/Onboarding Drift Guards", () => {
	it("1. Uses .dentalbackup (with .dente legacy note), canonical 134 °C · 5 мин autoclave cycle, 'Диктовка активна', and no 0.1.0.exe", () => {
		const warehouseSvg = renderToStaticMarkup(
			React.createElement(KnowledgeIllustration, { id: "warehouse_sanpin" }),
		);
		assert.ok(warehouseSvg.includes("134 °C · 5 мин"), "warehouse_sanpin must match standard 134 °C · 5 мин cycle");
		assert.equal(warehouseSvg.includes("134 °C · 20 мин"), false, "warehouse_sanpin must not mix 134 °C with 20 min");
		assert.equal(warehouseSvg.includes("12 пакетов"), false, "warehouse_sanpin must not show phantom '12 пакетов'");

		const assistantSlides = getWelcomeSlidesForRole("assistant");
		const autoclaveSlide = assistantSlides.find((s) => s.id === "slide_sanpin_cycle");
		assert.ok(autoclaveSlide?.callouts[0]?.hint?.includes("134°C"));
		assert.ok(autoclaveSlide?.callouts[0]?.hint?.includes("5 мин"));

		const emrSvg = renderToStaticMarkup(
			React.createElement(KnowledgeIllustration, { id: "medical_record" }),
		);
		assert.ok(emrSvg.includes("Диктовка активна"), "medical_record SVG must read 'Диктовка активна'");
		assert.equal(emrSvg.includes("Слушаю..."), false, "medical_record SVG must not contain ellipsis 'Слушаю...'");

		const installSvg = renderToStaticMarkup(
			React.createElement(KnowledgeIllustration, { id: "install_windows" }),
		);
		assert.ok(installSvg.includes(".dentalbackup"), "install_windows SVG must reference .dentalbackup");
		assert.equal(
			/\.dente\b(?!-)/.test(installSvg) && !installSvg.includes(".dentalbackup"),
			false,
			"install_windows SVG must not contain bare .dente without .dentalbackup",
		);

		const installMobileHtml = renderToStaticMarkup(
			React.createElement(AnnotatedScreenIllustration, {
				screenId: "install_windows",
				alt: "Установка Windows",
				callouts: getKnowledgeArticleById("install_windows").callouts,
				preferSvgIllustration: true,
			}),
		);
		assert.ok(installMobileHtml.includes(".dentalbackup"), "install_windows mobile cards must reference .dentalbackup");

		const allKbJson = JSON.stringify(ILLUSTRATED_KB_ARTICLES);
		assert.equal(/0\.1\.0\.exe/i.test(allKbJson), false, "KB articles must not hardcode 0.1.0.exe");
		const installArticleJson = JSON.stringify(getKnowledgeArticleById("install_windows"));
		assert.ok(installArticleJson.includes(".dentalbackup"));
		assert.equal(installArticleJson.includes("0.1.0"), false);
	});

	it("2. Every clinicalHelpCatalog guide and hotkey targetView/targetSubTab resolves to the real routeResolver view", () => {
		const expectedGuideRoutes: Readonly<Record<string, { view: string; subTab?: string }>> = {
			schedule: { view: "schedule" },
			odontogram: { view: "visit" },
			medical_record: { view: "visit" },
			treatment_plans: { view: "visit" },
			cashier: { view: "finance" },
			imaging: { view: "imaging" },
			leads: { view: "leads" },
			analytics: { view: "analytics" },
			dental_lab: { view: "lab" },
			inventory: { view: "inventory" },
			sanpin: { view: "scanner", subTab: "sterilization" },
			lan_mesh: { view: "settings", subTab: "hardware" },
		};

		for (const guide of CLINICAL_GUIDES) {
			const expected = expectedGuideRoutes[guide.id];
			assert.ok(expected, `Missing route expectation for guide ${guide.id}`);
			assert.equal(guide.targetView, expected.view, `Guide ${guide.id} targetView drift`);
			assert.equal(guide.targetSubTab, expected.subTab, `Guide ${guide.id} targetSubTab drift`);

			const hash =
				guide.targetView === "settings" && guide.targetSubTab
					? `#settings/${guide.targetSubTab}`
					: guide.targetSubTab
						? `#${guide.targetView}?subTab=${guide.targetSubTab}`
						: `#${guide.targetView}`;
			const resolved = resolveClinicRoute("", hash);
			assert.equal(
				resolvedClinicRouteToAppView(resolved),
				guide.targetView,
				`Guide ${guide.id} hash ${hash} must resolve to ${guide.targetView}`,
			);
			if (guide.id === "sanpin") {
				assert.equal(resolved.view, "warehouse");
				assert.equal(resolved.subTab, "sterilization");
			}
			if (guide.id === "lan_mesh") {
				assert.equal(resolveSettingsRouteFromHash(hash).section, "hardware");
			}
		}

		const f8Hotkey = CLINICAL_HOTKEYS_REGISTRY.find((h) => h.id === "warehouse-inventory");
		assert.ok(f8Hotkey);
		assert.equal(f8Hotkey.targetView, "inventory");

		for (const hk of CLINICAL_HOTKEYS_REGISTRY) {
			if (!hk.targetView) continue;
			const resolved = resolveClinicRoute("", `#${hk.targetView}`);
			assert.equal(
				resolvedClinicRouteToAppView(resolved),
				hk.targetView,
				`Hotkey ${hk.id} (${hk.keyCombination}) targetView #${hk.targetView} must resolve cleanly`,
			);
		}
	});

	it("3. Provides leads_marketing SVG article and links curator/marketer/call_center onboarding steps to it without hardcoded '11 разделам'", () => {
		const article = getKnowledgeArticleById("leads_marketing");
		assert.equal(article.id, "leads_marketing");
		assert.equal(article.preferSvgIllustration, true);
		assert.equal(article.targetView, "leads");
		assert.equal(article.tourTrack, "marketer");
		assert.equal(resolveKnowledgeArticleForView("leads"), "leads_marketing");
		assert.equal(resolveKnowledgeArticleForView("marketing"), "leads_marketing");
		assert.equal(resolveKnowledgeArticleForView("communications"), "leads_marketing");
		assert.equal(resolveKnowledgeArticleId("funnel"), "leads_marketing");

		const articleHtml = renderToStaticMarkup(
			React.createElement(IllustratedKnowledgeArticleView, { article }),
		);
		assert.equal(articleHtml.includes("/kb-screens/leads_marketing_"), false);
		assert.ok(articleHtml.includes('data-testid="knowledge-illustration-leads_marketing"'));
		assert.equal(FORBIDDEN_SLANG_PATTERN.test(articleHtml.replace(/<[^>]+>/g, " ")), false);

		const curatorLeads = ROLE_ONBOARDING_TRACKS.curator.steps.find((s) => s.id === "curator_leads_intake");
		const marketerLeads = ROLE_ONBOARDING_TRACKS.marketer.steps.find((s) => s.id === "marketer_leads");
		const marketerCampaigns = ROLE_ONBOARDING_TRACKS.marketer.steps.find((s) => s.id === "marketer_campaigns");
		const callCenterLeads = ROLE_ONBOARDING_TRACKS.call_center_operator.steps.find((s) => s.id === "call_center_leads");
		assert.equal(curatorLeads?.articleId, "leads_marketing");
		assert.equal(marketerLeads?.articleId, "leads_marketing");
		assert.equal(marketerCampaigns?.articleId, "leads_marketing");
		assert.equal(callCenterLeads?.articleId, "leads_marketing");

		const hubHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "leads_marketing",
			}),
		);
		assert.equal(hubHtml.includes("по 11 разделам"), false);
		assert.ok(hubHtml.includes("13 разделов с экранами и схемами"));
		assert.ok(hubHtml.includes('data-testid="kb-article-leads_marketing"'));
	});
});
