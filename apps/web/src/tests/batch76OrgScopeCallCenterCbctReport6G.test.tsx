/**
 * batch76OrgScopeCallCenterCbctReport6G.test.tsx
 *
 * Real 6G Contract, Boundary & Negative Verification Suite for Batch 76:
 * 1. pricelistCatalogStorage + usePricelistStudioState + PricelistStudioModal + radiologyPriceSource:
 *    - strict orgScope isolation (orgA -> orgB on 503 / network error NEVER returns orgA cache),
 *    - stale in-flight response from orgA resolving after org switch to orgB NEVER poisons orgB or UI,
 *    - radiologyPriceSource respects organizationId,
 *    - PricelistStudioModal with organizationId="org-b" never renders org-a cached services.
 * 2. roleOnboardingCatalog + WelcomeSlideshowModal + RoleWelcomeSheet:
 *    - call_center & call_center_operator route to dedicated 5-step track & 5-slide deck (NOT admin),
 *    - 100% targetViews stay inside getFilteredAppViews("call_center_operator"),
 *    - 0 cashbox / refund / P&L / payroll / deletion / dictation / odontogram / autoclave / lab leakage.
 * 3. CbctHeaderBar + CbctHeaderStudioMenu + CbctProblemReportModal:
 *    - compact Secondary desktop button (h-8, w-4 h-4 icon, 0 ellipsis, 0 extra Primary CTA),
 *    - mobile overflow menu entry (md:hidden, >=44px) so 390x844 header does not expand,
 *    - initialProblemReportOpen mounts CbctProblemReportModal cleanly with 1 Primary CTA.
 * 4. CbctLeftToolDock + CbctDesktopWlFlyout:
 *    - zero host-theme-dependent var(--line)/var(--ink-muted) dividers/labels in darkroom flyout/dock,
 *    - WCAG 2.1 AA >= 4.5:1 verified with cssTokenContrast.ts on resolved --palette-graphite-900 / --palette-graphite-950 tokens (and proves old light/sakura/warm_sand tokens failed),
 *    - strictly 5 live measurement handlers (area R / arrow_label T stay unmounted).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	fetchPricelistFromBackend,
	loadCanonicalPricelist,
	resolvePricelistStorageKey,
	saveCanonicalPricelist,
} from "../components/catalog/pricelist/pricelistCatalogStorage";
import { PricelistStudioModal } from "../components/catalog/PricelistStudioModal";
import {
	resolveRadiologyPrice,
	warmRadiologyPriceCache,
} from "../components/radiology/radiologyPriceSource";
import {
	ROLE_ONBOARDING_TRACKS,
	buildOnboardingStepTargetHash,
	getRoleOnboardingTrack,
	resolveOnboardingRoleKey,
} from "../components/onboarding/roleOnboardingCatalog";
import { getWelcomeSlidesForRole } from "../components/onboarding/WelcomeSlideshowModal";
import {
	RoleWelcomeSheet,
	resolveRoleWelcomeProfile,
} from "../features/settings-onboarding/onboarding/RoleWelcomeSheet";
import {
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
} from "../router/routeResolver";
import { getFilteredAppViews } from "../utils/routeUtils";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { clearInMemoryStorageCache } from "../lib/safeLocalStorage";
import { CbctHeaderBar } from "../components/radiology/mpr/CbctHeaderBar";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens";
import {
	CbctDesktopWlFlyout,
	CbctLeftToolDock,
} from "../components/radiology/CbctLeftToolDock";
import {
	CbctMeasurementFlyout,
	getAvailableMeasurementItems,
} from "../components/radiology/mpr/toolRail/CbctMeasurementFlyout";
import { createEmptyCbctVolume } from "../components/radiology/cbctMprMath";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);
const DARKROOM_CSS = readFileSync(
	path.join(WEB_SRC, "styles/imagingStyles/viewer/viewerDarkHygiene.css"),
	"utf8",
);

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
}

describe("Batch 76: Pricelist orgScope, Call Center onboarding, CBCT Problem Report header & Darkroom contrast (6G)", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
		clearInMemoryStorageCache();
	});

	it("1. Isolates pricelist cache across orgA -> orgB on 503, network failure, in-flight switch race, radiology bridge & modal SSR", async () => {
		const origWindow = globalThis.window;
		const origLocalStorage = globalThis.localStorage;
		const origFetch = globalThis.fetch;
		const storage = createMemoryStorage();
		clearInMemoryStorageCache();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: storage },
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: storage,
		});
		try {
			setRuntimeDemoMode(false);
			storage.setItem("dente_organization_id", "org-a");

			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						items: [
							{
								id: "org-a-srv-1",
								code: "A06.07.013",
								title: "Услуга клиники А",
								category: "imaging",
								priceKopecks: 490000,
								durationMinutes: 20,
								active: true,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);

			const orgAItems = await fetchPricelistFromBackend(undefined, "org-a");
			assert.equal(orgAItems.length, 1);
			assert.equal(orgAItems[0]?.title, "Услуга клиники А");
			assert.ok(storage.getItem(resolvePricelistStorageKey("org-a"))?.includes("Услуга клиники А"));
			assert.equal(storage.getItem(resolvePricelistStorageKey("org-b")), null);
			assert.equal(storage.getItem("dente_canonical_pricelist_v3:unscoped_pending"), null);

			// Explicit org switch orgA -> orgB while backend returns 503 MUST NOT return orgA cache
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
			const orgBFallbackExplicit = await fetchPricelistFromBackend(undefined, "org-b");
			assert.deepEqual(orgBFallbackExplicit, []);

			// Implicit global org switch orgA -> orgB with 503 and rejected fetch MUST NOT return orgA cache
			storage.setItem("dente_organization_id", "org-b");
			const orgBFallback503 = await fetchPricelistFromBackend();
			assert.deepEqual(orgBFallback503, []);

			globalThis.fetch = async () => {
				throw new Error("ECONNRESET");
			};
			const orgBFallbackReject = await fetchPricelistFromBackend();
			assert.deepEqual(orgBFallbackReject, []);

			// Stale in-flight race: started under org-a, switched to org-b before 200 OK resolves
			storage.setItem("dente_organization_id", "org-a");
			let resolveDelayed: ((res: Response) => void) | undefined;
			globalThis.fetch = () =>
				new Promise<Response>((resolve) => {
					resolveDelayed = resolve;
				});

			const inFlightPromise = fetchPricelistFromBackend();
			storage.setItem("dente_organization_id", "org-b");
			resolveDelayed?.(
				new Response(
					JSON.stringify({
						items: [
							{
								id: "stale-org-a-item",
								code: "A16.07.002",
								title: "Устаревшая услуга А",
								category: "therapy",
								priceKopecks: 777700,
								active: true,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
			const raceResult = await inFlightPromise;
			assert.deepEqual(raceResult, [], "Stale orgA response must NOT leak into orgB after switch");
			assert.equal(storage.getItem(resolvePricelistStorageKey("org-b")), null);
			assert.equal(loadCanonicalPricelist("org-b").length, 0);
			assert.equal(
				storage.getItem(resolvePricelistStorageKey("org-a"))?.includes("stale-org-a-item"),
				false,
			);

			// Radiology bridge honors explicit organizationId (orgA price must NOT leak to orgB)
			assert.equal(resolveRadiologyPrice("A06.07.013", null, "org-a").priceKopecks, 490000);
			assert.equal(resolveRadiologyPrice("A06.07.013", null, "org-b").priceKopecks, null);

			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						items: [
							{
								id: "org-b-cbct",
								code: "A06.07.013",
								title: "КЛКТ клиники Б",
								category: "imaging",
								priceKopecks: 360000,
								active: true,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			await warmRadiologyPriceCache("org-b");
			assert.equal(resolveRadiologyPrice("A06.07.013", null, "org-a").priceKopecks, 490000);
			assert.equal(resolveRadiologyPrice("A06.07.013", null, "org-b").priceKopecks, 360000);

			// PricelistStudioModal honors explicit organizationId and never displays org-a cache for org-c
			saveCanonicalPricelist([], "org-c");
			const modalOrgCHtml = renderToStaticMarkup(
				React.createElement(PricelistStudioModal, {
					isOpen: true,
					onClose: () => {},
					organizationId: "org-c",
				}),
			);
			assert.ok(modalOrgCHtml.includes("Прайс-лист пуст"));
			assert.equal(modalOrgCHtml.includes("Услуга клиники А"), false);
			assert.equal(modalOrgCHtml.includes("КЛКТ клиники Б"), false);

			// Demo mode returns presets for empty org-d without returning org-a cache
			setRuntimeDemoMode(true);
			const demoItems = loadCanonicalPricelist("org-d");
			assert.ok(demoItems.length >= 14);
			assert.equal(demoItems.some((it) => it.title === "Услуга клиники А"), false);
		} finally {
			clearInMemoryStorageCache();
			globalThis.fetch = origFetch;
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: origWindow,
			});
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				writable: true,
				value: origLocalStorage,
			});
		}
	});

	it("2. Gives call_center_operator & call_center a dedicated 5-step track & 5-slide deck inside RBAC views with 0 cashbox/P&L leakage", () => {
		assert.equal(resolveOnboardingRoleKey("call_center_operator"), "call_center_operator");
		assert.equal(resolveOnboardingRoleKey("call_center"), "call_center_operator");
		assert.notEqual(resolveOnboardingRoleKey("call_center_operator"), "admin");

		const track = ROLE_ONBOARDING_TRACKS.call_center_operator;
		assert.equal(track.steps.length, 5);
		assert.equal(getRoleOnboardingTrack("call_center_operator").key, "call_center_operator");

		const allowedViews = new Set(getFilteredAppViews("call_center_operator"));
		const forbiddenCopy =
			/касс|оплат|сплит|инкассац|возврат|вычет|выручк|прибыл|зарплат|p&l|удалени|диктовк|одонтограмм|зубн(?:ая|ой)\s+формул|автоклав|лаборатор|shift\+n|1\s*клик|54-ФЗ|043\/у|804н|257\/у/i;

		for (const step of track.steps) {
			assert.ok(
				allowedViews.has(step.targetView),
				`call_center_operator step ${step.id} targetView=${step.targetView} must be permitted by routeUtils`,
			);
			const hash = buildOnboardingStepTargetHash(step);
			const resolved = resolvedClinicRouteToAppView(resolveClinicRoute("", hash));
			assert.equal(resolved, step.targetView);
			assert.equal(
				forbiddenCopy.test(`${step.title} ${step.description} ${step.beaconText ?? ""}`),
				false,
				`call_center_operator step ${step.id} leaked forbidden copy`,
			);
		}

		const slides = getWelcomeSlidesForRole("call_center_operator");
		assert.equal(slides.length, 5);
		for (const slide of slides) {
			assert.equal(
				forbiddenCopy.test(`${slide.title} ${slide.summary}`),
				false,
				`call_center_operator slide ${slide.id} leaked forbidden copy`,
			);
		}

		const profile = resolveRoleWelcomeProfile("call_center_operator");
		assert.equal(profile.steps.length, 5);
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(RoleWelcomeSheet, {
					open: true,
					onClose: () => {},
					role: "call_center_operator",
				}),
			),
		);
		assert.ok(html.includes("5 шагов"));
		assert.ok(html.includes("Оператор колл-центра"));
		assert.equal(html.includes("Закрытие кассовой смены"), false);
		assert.equal(html.includes("Сплит-оплата"), false);
	});

	it("3. Mounts CbctProblemReportModal in CbctHeaderBar (PC button + mobile menu entry) with zero extra Primary CTA", () => {
		const baseProps = {
			modalId: "b76-cbct",
			patientDisplayName: "Тест",
			resolvedPatientName: "Тест",
			loadedSliceCount: 10,
			volume: createEmptyCbctVolume(8, 8, 4, 0.5, -1000),
			studioMode: "diagnostic" as const,
			handleSelectStudioMode: () => {},
			handleExportToEmr: () => {},
			handleExportCbctToFinance: () => {},
			handleExportPdfReport: () => {},
			isSidebarOpen: false,
			setIsSidebarOpen: () => {},
			isStudioMenuOpen: true,
			setIsStudioMenuOpen: () => {},
			studioMenuRef: { current: null },
			handleResetAll: () => {},
			handleAutoDetectArch: () => {},
			showDentalArch: false,
			setShowDentalArch: () => {},
			maximizedViewport: null,
			setMaximizedViewport: () => {},
			viewLayout: "quad_view" as const,
			setViewLayout: () => {},
			isFullscreen: false,
			handleToggleFullscreenModal: () => {},
			onClose: () => {},
		};

		const closedHtml = renderToStaticMarkup(React.createElement(CbctHeaderBar, baseProps));
		const desktopBtnMatch =
			/<button[^>]*data-testid="cbct-header-problem-report-btn"[^>]*>[\s\S]*?<\/button>/.exec(closedHtml)?.[0] ?? "";
		assert.ok(desktopBtnMatch.length > 0, "PC header must mount problem report button");
		assert.ok(desktopBtnMatch.includes("hidden md:inline-flex"));
		assert.ok(desktopBtnMatch.includes("h-8"));
		assert.ok(desktopBtnMatch.includes("w-4 h-4"));
		assert.ok(desktopBtnMatch.includes('aria-label="Сообщить о проблеме"'));
		assert.equal(desktopBtnMatch.includes("..."), false);
		assert.equal(desktopBtnMatch.includes("…"), false);
		assert.equal(desktopBtnMatch.includes("bg-[var(--primary)]"), false, "Report button must NOT be a Primary CTA");

		const mobileMenuBtnMatch =
			/<button[^>]*data-testid="cbct-mobile-menu-problem-report-btn"[^>]*>[\s\S]*?<\/button>/.exec(closedHtml)?.[0] ?? "";
		assert.ok(mobileMenuBtnMatch.length > 0, "Mobile studio menu must expose problem report action");
		assert.ok(mobileMenuBtnMatch.includes("md:hidden"));
		assert.ok(mobileMenuBtnMatch.includes("max-md:min-h-[44px]"));
		assert.ok(mobileMenuBtnMatch.includes("Сообщить о проблеме"));

		const closedPrimaryMatches = closedHtml.match(/<button[^>]*\bbg-\[var\(--primary\)\](?![/\d])/g) ?? [];
		assert.equal(closedPrimaryMatches.length, 1, "CbctHeaderBar must keep strictly 1 Primary CTA");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderBar, {
				...baseProps,
				initialProblemReportOpen: true,
			}),
		);
		assert.ok(openHtml.includes('data-testid="cbct-problem-report-modal"'));
		assert.ok(openHtml.includes("Нашли ошибку? Сообщите нам"));
	});

	it("4. CbctDesktopWlFlyout & CbctLeftToolDock use host-theme-independent darkroom colors (>=4.5:1) and keep unwired area/arrow_label unmounted", () => {
		const flyoutHtml = renderToStaticMarkup(
			React.createElement(CbctDesktopWlFlyout, {
				windowWidth: 2600,
				windowLevel: 720,
				windowScope: "all",
				sharpenAmount: 0.25,
				onChangeSharpenAmount: () => {},
				gamma: 1.0,
				onChangeGamma: () => {},
				denoiseAmount: 0.1,
				onChangeDenoiseAmount: () => {},
				colorMap: "grayscale",
				metalArtifactReduction: false,
				onToggleMetalArtifactReduction: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(flyoutHtml.includes('data-testid="cbct-wl-flyout"'));
		assert.ok(flyoutHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(flyoutHtml.includes("--paper:var(--palette-graphite-900)"));
		assert.ok(flyoutHtml.includes("color-scheme:dark"));
		assert.equal(/#(?:0f1614|24312d|1f2926|0b100e|1a2421)\b/i.test(flyoutHtml), false);
		const qualitySectionMatch =
			/<div[^>]*border-t[^>]*>\s*<span[^>]*>Качество изображения<\/span>/.exec(flyoutHtml)?.[0] ?? "";
		assert.ok(qualitySectionMatch.length > 0, "Expected Качество изображения section header");
		assert.equal(qualitySectionMatch.includes("border-[var(--line)]"), false);
		assert.equal(qualitySectionMatch.includes("text-[var(--ink-muted)]"), false);
		assert.ok(qualitySectionMatch.includes("border-[rgba(150,180,172,0.22)]"));
		assert.ok(qualitySectionMatch.includes("text-[var(--palette-graphite-300)]"));

		// Resolve viewerDarkHygiene.css darkroom override tokens (var(--palette-*) or hex) for child DenteSlider/Histogram
		const resolveDarkroomDeclColor = (expr: string): string => {
			const trimmed = expr.trim();
			const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(trimmed);
			if (varMatch?.[1]) {
				const entry = resolveToken(PARSED_TOKENS, varMatch[1], "light");
				assert.ok(entry, `Expected ${varMatch[1]} in 01-tokens.css`);
				return entry.value;
			}
			return trimmed;
		};
		const darkroomBlock = /:root \[data-radiology-darkroom="true"\][^{]*\{([^}]*)\}/.exec(DARKROOM_CSS)?.[1] ?? "";
		const darkroomInkMutedExpr = /--ink-muted:\s*([^;]+)/i.exec(darkroomBlock)?.[1] ?? "";
		const darkroomPaperSoftExpr = /--paper-soft:\s*([^;]+)/i.exec(darkroomBlock)?.[1] ?? "";
		assert.ok(darkroomInkMutedExpr && darkroomPaperSoftExpr, "Darkroom CSS must define --ink-muted and --paper-soft");
		assert.equal(/#[0-9a-f]{3,8}\b/i.test(darkroomInkMutedExpr), false, "Darkroom --ink-muted must use palette token, not raw hex");
		assert.equal(/#[0-9a-f]{3,8}\b/i.test(darkroomPaperSoftExpr), false, "Darkroom --paper-soft must use palette token, not raw hex");
		assert.ok(
			contrastRatio(
				parseColor(resolveDarkroomDeclColor(darkroomInkMutedExpr)),
				parseColor(resolveDarkroomDeclColor(darkroomPaperSoftExpr)),
			) >= 4.5,
			"Darkroom --ink-muted on --paper-soft must satisfy AA >= 4.5:1",
		);

		// Resolve DARKROOM_TOKEN_SCOPE & immutable palette tokens from 01-tokens.css and verify WCAG 2.1 AA >= 4.5:1
		const resolvePaletteToken = (tokenName: string) => {
			const entry = resolveToken(PARSED_TOKENS, tokenName, "light");
			assert.ok(entry, `Expected ${tokenName} in 01-tokens.css`);
			return parseColor(entry.value);
		};
		assert.equal(DARKROOM_TOKEN_SCOPE["--paper"], "var(--palette-graphite-900)");
		assert.equal(DARKROOM_TOKEN_SCOPE["--bg"], "var(--palette-graphite-950)");
		const darkroomBg = resolvePaletteToken("--palette-graphite-900");
		const darkroomDockBg = resolvePaletteToken("--palette-graphite-950");
		for (const fgToken of [
			"--palette-graphite-300",
			"--palette-graphite-200",
			"--palette-graphite-100",
			"--palette-teal-300",
		] as const) {
			const fg = resolvePaletteToken(fgToken);
			const flyoutRatio = contrastRatio(fg, darkroomBg);
			const dockRatio = contrastRatio(fg, darkroomDockBg);
			assert.ok(
				flyoutRatio >= 4.5,
				`Darkroom foreground ${fgToken} on --palette-graphite-900 must be >=4.5:1, got ${flyoutRatio.toFixed(2)}:1`,
			);
			assert.ok(
				dockRatio >= 4.5,
				`Darkroom foreground ${fgToken} on --palette-graphite-950 must be >=4.5:1, got ${dockRatio.toFixed(2)}:1`,
			);
		}

		// Negative proof: host light/sakura/warm_sand --ink-muted (--ink-2) fails catastrophically on --palette-graphite-900
		for (const theme of ["light", "sakura", "warm_sand"] as const) {
			const hostInkMuted = resolveToken(PARSED_TOKENS, "--ink-muted", theme);
			assert.ok(hostInkMuted, `Expected --ink-muted token in ${theme}`);
			const brokenRatio = contrastRatio(parseColor(hostInkMuted.value), darkroomBg);
			assert.ok(
				brokenRatio < 4.5,
				`Host ${theme} --ink-muted (${hostInkMuted.value}) on --palette-graphite-900 should fail AA (<4.5:1), got ${brokenRatio.toFixed(2)}:1`,
			);
		}

		// Left tool dock uses DARKROOM_TOKEN_SCOPE & explicit --palette-graphite-750 dividers rather than host var(--line) or raw #1f2926
		const dockHtml = renderToStaticMarkup(
			React.createElement(CbctLeftToolDock, {
				activeTool: "crosshair",
				onSelectTool: () => {},
				onOpenRidgeWidth: () => {},
				onOpenLesionVolume: () => {},
			}),
		);
		assert.ok(dockHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(dockHtml.includes("--bg:var(--palette-graphite-950)"));
		assert.equal(dockHtml.includes("bg-[var(--line)]"), false);
		assert.equal(dockHtml.includes("bg-[#1f2926]"), false);
		assert.equal(dockHtml.includes("bg-[#0b100e]"), false);
		assert.ok(dockHtml.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(dockHtml.includes("bg-[var(--palette-graphite-750)]"));

		// Only 5 live measurement handlers are exposed; unwired area (R) and arrow_label (T) stay unmounted
		const liveHandlers = {
			distance: () => {},
			angle: () => {},
			density_point: () => {},
			ridge_width: () => {},
			lesion_volume: () => {},
		};
		assert.deepEqual(
			getAvailableMeasurementItems(liveHandlers).map((it) => it.id),
			["distance", "angle", "density_point", "ridge_width", "lesion_volume"],
		);
		const measurementFlyoutHtml = renderToStaticMarkup(
			React.createElement(CbctMeasurementFlyout, {
				handlers: liveHandlers,
				initialOpen: true,
			}),
		);
		assert.equal(measurementFlyoutHtml.includes('data-testid="cbct-measure-item-area"'), false);
		assert.equal(measurementFlyoutHtml.includes('data-testid="cbct-measure-item-arrow-label"'), false);
	});
});
