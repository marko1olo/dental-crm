import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../testCssStub.mjs";
import { buildMarketingTabHash, resolveMarketingTabFromLocation } from "../MarketingView";
import { ClinicBrandingAndSaveBar } from "../components/settings/clinic/legalModules/ClinicBrandingAndSaveBar";
import { ClinicRequisitesCard } from "../components/settings/clinic/legalModules/ClinicRequisitesCard";
import {
	ClinicMobileAppAndLicenseCard,
	canPersistMobileAppDraft,
} from "../components/settings/clinicTabModules/ClinicMobileAppAndLicenseCard";
import {
	clearStudioFromBrowserUrl,
	parseTopLevelSurface,
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
	STUDIO_QUERY_FLAGS,
} from "../router/routeResolver";
import { resolveModalSurfaceFromLocation } from "../store/modalOrchestratorStore";
import {
	MAX_CHECKOUT_CHAIRS,
	parseCheckoutDeepLinkParams,
} from "../../../website/src/islands/SelfServiceCheckoutIsland";
import { calculateTariffQuote, getTariffPlan } from "../../../website/src/data/tariffsConfig";

function withBrowserUrl(url: string, run: () => void): string {
	const parsed = new URL(url);
	const replaceCalls: string[] = [];
	const mockWindow = {
		location: { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash },
		history: {
			replaceState: (_state: unknown, _title: unknown, next: string | URL) => {
				replaceCalls.push(String(next));
			},
		},
	};
	const globalSlot = globalThis as { window?: unknown };
	const prevWindow = globalSlot.window;
	globalSlot.window = mockWindow;
	try {
		run();
	} finally {
		if (prevWindow === undefined) delete globalSlot.window;
		else globalSlot.window = prevWindow;
	}
	return replaceCalls[replaceCalls.length - 1] ?? "";
}

describe("Batch407: Router, Lounge TV, Website Checkout & Settings Guards", () => {
	it("1. ClinicBrandingAndSaveBar links to /#reception-board and lounge aliases avoid ?next= false positives", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicBrandingAndSaveBar, {
				clinicProfileDraft: {},
				updateClinicProfileDraft: () => {},
				saveClinicProfileFromDraft: () => {},
			}),
		);
		const hrefMatch = /href="([^"]+)"/.exec(html);
		assert.equal(hrefMatch?.[1], "/#reception-board");
		assert.equal(html.includes("lounge-display"), false);

		for (const hash of ["#reception-board", "#lounge-display", "#waiting-lounge"]) {
			assert.deepEqual(parseTopLevelSurface({ pathname: "/", search: "", hash }), {
				surface: "aux_display",
				kind: "reception_board",
			});
		}

		// ?next=reception-board and #patients?ref=waiting-lounge must NOT hijack clinic workspace into public lounge TV
		const nextParamSurface = parseTopLevelSurface({
			pathname: "/",
			search: "?next=reception-board",
			hash: "#schedule",
		});
		assert.equal(nextParamSurface.surface, "clinic_workspace");
		if (nextParamSurface.surface === "clinic_workspace") {
			assert.equal(nextParamSurface.route.view, "schedule");
		}

		const refParamSurface = parseTopLevelSurface({
			pathname: "/",
			search: "",
			hash: "#patients?ref=waiting-lounge",
		});
		assert.equal(refParamSurface.surface, "clinic_workspace");
		if (refParamSurface.surface === "clinic_workspace") {
			assert.equal(refParamSurface.route.view, "patients");
		}
	});

	it("2. #marketing?subTab=romi preserves subTab through build -> resolve -> AppView -> MarketingView", () => {
		const built = buildMarketingTabHash("romi");
		assert.equal(built, "#marketing?subTab=romi");
		const resolved = resolveClinicRoute("", built);
		assert.equal(resolved.view, "analytics");
		assert.equal(resolved.subTab, "marketing:romi");
		assert.equal(resolvedClinicRouteToAppView(resolved), "marketing");
		assert.equal(
			resolveMarketingTabFromLocation("promos", new URLSearchParams(`subTab=${resolved.subTab}`)),
			"romi",
		);

		const analyticsSection = resolveClinicRoute("", "#analytics/marketing");
		assert.equal(analyticsSection.view, "analytics");
		assert.equal(analyticsSection.subTab, "marketing");
		assert.equal(resolvedClinicRouteToAppView(analyticsSection), "analytics");

		const plainMarketing = resolveClinicRoute("", "#marketing");
		assert.equal(plainMarketing.subTab, "marketing_view");
		assert.equal(resolvedClinicRouteToAppView(plainMarketing), "marketing");

		// Closing a query-flag modal on #marketing?subTab=romi&tasks=1 must keep #marketing?subTab=romi
		const afterMarketingClose = withBrowserUrl(
			"https://crm.local/#marketing?subTab=romi&tasks=1&patientId=pat-7",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(afterMarketingClose, "/#marketing?subTab=romi&patientId=pat-7");

		const afterMarketingSearchClose = withBrowserUrl(
			"https://crm.local/?tasks=1#marketing?subTab=romi",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(afterMarketingSearchClose, "/#marketing?subTab=romi");
	});

	it("3. clearStudioFromBrowserUrl clears every STUDIO_QUERY_FLAGS entry from search and hash so modals do not resurrect on F5", () => {
		const requiredFlags = [
			"ct-selector",
			"ct_selector",
			"visiograph",
			"rvg",
			"direct-rvg",
			"imaging-export",
			"lab-create",
			"tooth-drawer",
			"tooth-card",
			"tasks",
			"clinical-tasks",
			"doctor-portal",
			"mobile-shift",
			"rapid-onboarding",
			"shift-journal",
			"shift-closing",
			"z-report",
			"zreport",
		] as const;

		for (const flag of requiredFlags) {
			assert.ok(
				STUDIO_QUERY_FLAGS.includes(flag),
				`STUDIO_QUERY_FLAGS must include '${flag}'`,
			);
			const nextSearch = withBrowserUrl(
				`https://crm.local/?${flag}=1&patientId=pat-42#patients`,
				() => clearStudioFromBrowserUrl(),
			);
			const afterSearchUrl = new URL(nextSearch, "https://crm.local");
			assert.equal(afterSearchUrl.searchParams.has(flag), false, `search param '${flag}' leaked`);
			assert.equal(afterSearchUrl.searchParams.get("patientId"), "pat-42");
			assert.equal(
				resolveModalSurfaceFromLocation(afterSearchUrl.search, afterSearchUrl.hash),
				null,
				`modal resurrected from '${flag}' after close`,
			);

			const nextHash = withBrowserUrl(
				`https://crm.local/#visit?${flag}=1&subTab=emk&patientId=pat-99`,
				() => clearStudioFromBrowserUrl(),
			);
			const afterHashUrl = new URL(nextHash, "https://crm.local");
			const hashQs = afterHashUrl.hash.includes("?")
				? afterHashUrl.hash.slice(afterHashUrl.hash.indexOf("?") + 1)
				: "";
			const hp = new URLSearchParams(hashQs);
			assert.equal(hp.has(flag), false, `hash param '${flag}' leaked`);
			assert.equal(hp.get("subTab"), "emk");
			assert.equal(hp.get("patientId"), "pat-99");
		}
	});

	it("4. ClinicMobileAppAndLicenseCard blocks empty overwrite and renders error + retry on rejected load", () => {
		assert.deepEqual(
			canPersistMobileAppDraft({ appConfig: null, mobileAppLoadError: null }).allowed,
			false,
		);
		assert.deepEqual(
			canPersistMobileAppDraft({
				appConfig: null,
				mobileAppLoadError: "Сервер временно недоступен",
			}).allowed,
			false,
		);
		assert.equal(
			canPersistMobileAppDraft({
				appConfig: {
					clinicSlug: "smile",
					appName: "Улыбка",
					shortName: "Улыбка",
					themeColor: "#0f766e",
					backgroundColor: "#ffffff",
					androidPackageId: null,
					isEnabled: true,
					hasSigningKeystore: false,
					apkBuildStatus: "idle",
				},
				mobileAppLoadError: "Ошибка сети",
			}).allowed,
			false,
		);
		assert.equal(
			canPersistMobileAppDraft({
				appConfig: {
					clinicSlug: "smile",
					appName: "Улыбка",
					shortName: "Улыбка",
					themeColor: "#0f766e",
					backgroundColor: "#ffffff",
					androidPackageId: null,
					isEnabled: true,
					hasSigningKeystore: false,
					apkBuildStatus: "idle",
				},
				mobileAppLoadError: null,
			}).allowed,
			true,
		);

		const html = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "owner",
				clinicModeOverride: "small_clinic",
				initialMobileAppError: "Не удалось загрузить настройки приложения.",
			}),
		);
		assert.ok(html.includes('data-testid="clinic-mobile-app-load-error"'));
		assert.ok(html.includes('data-testid="clinic-mobile-app-load-retry-btn"'));
		assert.ok(html.includes("Повторить"));
	});

	it("5. ClinicRequisitesCard avoids claiming ООО/АО when INN is empty on Day 1", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(ClinicRequisitesCard, {
				clinicProfileDraft: { inn: "" },
				updateClinicProfileDraft: () => {},
			}),
		);
		assert.ok(emptyHtml.includes("Форма не определена"));
		assert.equal(emptyHtml.includes("Форма: Юрлицо (ООО/АО)"), false);
		assert.equal(emptyHtml.includes("Форма: ИП"), false);

		const oooHtml = renderToStaticMarkup(
			React.createElement(ClinicRequisitesCard, {
				clinicProfileDraft: { inn: "7700000016" },
				updateClinicProfileDraft: () => {},
			}),
		);
		assert.ok(oooHtml.includes("Форма: Юрлицо (ООО/АО)"));

		const ipHtml = renderToStaticMarkup(
			React.createElement(ClinicRequisitesCard, {
				clinicProfileDraft: { inn: "770000000156" },
				updateClinicProfileDraft: () => {},
			}),
		);
		assert.ok(ipHtml.includes("Форма: ИП"));
		assert.equal(ipHtml.includes("Соло-врач"), false);
	});

	it("6. SelfServiceCheckoutIsland honors maxChairs 200 (chairs=50) without clamping to 30", () => {
		const networkPlan = getTariffPlan("network_enterprise");
		assert.equal(MAX_CHECKOUT_CHAIRS, networkPlan.maxChairs);
		assert.equal(MAX_CHECKOUT_CHAIRS, 200);

		const chairs50 = parseCheckoutDeepLinkParams("?chairs=50", "clinic_pro", 3);
		assert.deepEqual(chairs50, {
			applied: true,
			tariffCode: "network_enterprise",
			chairsCount: 50,
		});

		const chairs200 = parseCheckoutDeepLinkParams("?plan=clinic&chairs=200", "clinic_pro", 3);
		assert.deepEqual(chairs200, {
			applied: true,
			tariffCode: "network_enterprise",
			chairsCount: 200,
		});

		const chairs201 = parseCheckoutDeepLinkParams("?chairs=201", "clinic_pro", 3);
		assert.deepEqual(chairs201, {
			applied: false,
			tariffCode: "clinic_pro",
			chairsCount: 3,
		});

		const quote50 = calculateTariffQuote({
			tariffCode: "network_enterprise",
			chairsCount: 50,
			periodMonths: 12,
		});
		assert.equal(quote50.chairsCount, 50);
	});
});
