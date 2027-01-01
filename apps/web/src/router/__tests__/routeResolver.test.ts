import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	clearStudioFromBrowserUrl,
	parseTopLevelSurface,
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
	primaryViewToAppView,
	appViewToPrimaryView,
	buildClinicHashUrl,
} from "../routeResolver";

/** Installs a minimal window mock around `run`, returns the last replaceState URL. */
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
	const globalAny = globalThis as { window?: unknown };
	const prevWindow = globalAny.window;
	globalAny.window = mockWindow;
	try {
		run();
	} finally {
		if (prevWindow === undefined) delete globalAny.window;
		else globalAny.window = prevWindow;
	}
	return replaceCalls[replaceCalls.length - 1] ?? "";
}

describe("routeResolver SSOT", () => {
	it("parses public portals into public_portal contour", () => {
		const booking = parseTopLevelSurface({ pathname: "/booking/smile-clinic", search: "", hash: "" });
		assert.equal(booking.surface, "public_portal");
		if (booking.surface === "public_portal") {
			assert.equal(booking.kind, "booking");
			assert.equal(booking.slug, "smile-clinic");
		}

		const sign = parseTopLevelSurface({ pathname: "/consent-sign/abc-token-123", search: "", hash: "" });
		assert.equal(sign.surface, "public_portal");
		if (sign.surface === "public_portal") {
			assert.equal(sign.kind, "consent_sign");
			assert.equal(sign.token, "abc-token-123");
		}
	});

	it("parses aux displays separately from clinic workspace", () => {
		const cbct = parseTopLevelSurface({ pathname: "/", search: "?cbct=1", hash: "" });
		assert.equal(cbct.surface, "aux_display");
		if (cbct.surface === "aux_display") assert.equal(cbct.kind, "cbct_direct");

		const kiosk = parseTopLevelSurface({ pathname: "/kiosk", search: "", hash: "" });
		assert.equal(kiosk.surface, "aux_display");
		if (kiosk.surface === "aux_display") assert.equal(kiosk.kind, "kiosk");
	});

	it("keeps primary workspace views inside persistent clinic_workspace without standalone hijacking", () => {
		const settingsAccess = resolveClinicRoute("", "#settings/access");
		assert.equal(settingsAccess.view, "settings");
		assert.equal(settingsAccess.subTab, "access");
		assert.equal(settingsAccess.studio, null);

		const docs = resolveClinicRoute("", "#documents");
		assert.equal(docs.view, "documents");
		assert.equal(docs.studio, null);

		const warehouse = resolveClinicRoute("", "#warehouse");
		assert.equal(warehouse.view, "warehouse");
		assert.equal(warehouse.studio, null);

		const lab = resolveClinicRoute("", "#lab");
		assert.equal(lab.view, "lab");
		assert.equal(lab.studio, null);

		const plans = resolveClinicRoute("", "#treatment-plans");
		assert.equal(plans.view, "treatment_plans");
		assert.equal(plans.studio, null);

		const analyticsCohorts = resolveClinicRoute("", "#marketing-cohorts");
		assert.equal(analyticsCohorts.view, "analytics");
		assert.equal(analyticsCohorts.subTab, "cohorts");
		assert.equal(analyticsCohorts.studio, null);
	});

	it("ROT-028: #scanner goes to sterilization under warehouse, #marketing is its own view", () => {
		const sterilization = resolveClinicRoute("", "#scanner");
		assert.equal(sterilization.view, "warehouse");
		assert.equal(sterilization.subTab, "sterilization");
		assert.equal(sterilization.studio, null);

		// Существующее поведение studio-слоя: #sanpin — это studio (overlay), не экран.
		assert.equal(resolveClinicRoute("", "#sanpin").studio?.kind, "sanpin");

		const imaging = resolveClinicRoute("", "#imaging");
		assert.equal(imaging.view, "imaging");

		const marketing = resolveClinicRoute("", "#marketing");
		assert.equal(marketing.view, "analytics");
		assert.equal(marketing.subTab, "marketing_view");

		const analyticsMarketing = resolveClinicRoute("", "#analytics/marketing");
		assert.equal(analyticsMarketing.view, "analytics");
		assert.equal(analyticsMarketing.subTab, "marketing");

		assert.equal(appViewToPrimaryView("scanner"), "warehouse");
		assert.equal(appViewToPrimaryView("marketing"), "analytics");
		assert.equal(resolvedClinicRouteToAppView(sterilization), "scanner");
		assert.equal(resolvedClinicRouteToAppView(resolveClinicRoute("", "#sanpin")), "scanner");
		assert.equal(resolvedClinicRouteToAppView(imaging), "imaging");
		assert.equal(resolvedClinicRouteToAppView(marketing), "marketing");
		assert.equal(resolvedClinicRouteToAppView(analyticsMarketing), "analytics");
	});

	it("W69: leading slash in #/patients/:id and #/settings/:tab does not fall back to shift, and hash query overrides stale search", () => {
		const patientPath = resolveClinicRoute("", "#/patients/pat-AbC-42");
		assert.equal(patientPath.view, "patients");
		assert.equal(patientPath.entityId, "pat-AbC-42");
		assert.equal(resolvedClinicRouteToAppView(patientPath), "patients");

		const settingsPath = resolveClinicRoute("", "#/settings/access");
		assert.equal(settingsPath.view, "settings");
		assert.equal(settingsPath.subTab, "access");

		const overridden = resolveClinicRoute("?patientId=stale-1&mode=clinic", "#visit?patientId=fresh-2&subTab=emk");
		assert.equal(overridden.view, "visit");
		assert.equal(overridden.entityId, "fresh-2");
		assert.equal(overridden.subTab, "emk");
	});

	it("prevents query filter false-positives (Wave8 parity)", () => {
		const patientsWithPhotoFilter = resolveClinicRoute("?patientId=pat-lab-123&filter=photo", "#patients");
		assert.equal(patientsWithPhotoFilter.view, "patients");
		assert.equal(patientsWithPhotoFilter.entityId, "pat-lab-123");
		assert.equal(patientsWithPhotoFilter.studio, null);

		const visitWithSettingsTab = resolveClinicRoute("?tab=settings&patient=1", "#visit");
		assert.equal(visitWithSettingsTab.view, "visit");
		assert.equal(visitWithSettingsTab.studio, null);
	});

	it("maps deep-linked studios at depth = 1 with explicit underlying view and params", () => {
		const cashbox = resolveClinicRoute("?stand=cashbox&amountRub=4500&patientId=pat-99", "");
		assert.equal(cashbox.view, "finance");
		assert.equal(cashbox.studio?.kind, "cashbox");
		if (cashbox.studio?.kind === "cashbox") {
			assert.equal(cashbox.studio.patientId, "pat-99");
			assert.equal(cashbox.studio.amountKopecks, 450000);
		}

		const odontogram = resolveClinicRoute("", "#odontogram?patientId=123&tooth=16");
		assert.equal(odontogram.view, "visit");
		assert.equal(odontogram.studio?.kind, "odontogram_fullscreen");
		if (odontogram.studio?.kind === "odontogram_fullscreen") {
			assert.equal(odontogram.studio.patientId, "123");
			assert.equal(odontogram.studio.toothFdi, 16);
		}

		const odontogramBuilt = buildClinicHashUrl({
			view: "visit",
			studio: "odontogram_fullscreen",
			entityId: "123",
			toothFdi: 16,
		});
		assert.equal(odontogramBuilt, "#odontogram-fullscreen?view=visit&patientId=123&tooth=16");

		const endo = resolveClinicRoute("?tooth=36", "#endo?patientId=pat-7");
		assert.equal(endo.view, "visit");
		assert.equal(endo.studio?.kind, "endo");
		if (endo.studio?.kind === "endo") {
			assert.equal(endo.studio.patientId, "pat-7");
			assert.equal(endo.studio.toothFdi, 36);
		}
	});

	it("maps bidirectionally between PrimaryWorkspaceView and AppView", () => {
		assert.equal(primaryViewToAppView("treatment_plans"), "pipeline");
		assert.equal(primaryViewToAppView("warehouse"), "inventory");
		assert.equal(primaryViewToAppView("pricelist"), "settings");
		assert.equal(appViewToPrimaryView("pipeline"), "treatment_plans");
		assert.equal(appViewToPrimaryView("inventory"), "warehouse");

		const url = buildClinicHashUrl({ view: "visit", studio: "perio", entityId: "p-1" });
		assert.equal(url, "#perio?view=visit&patientId=p-1");
	});
});

describe("clearStudioFromBrowserUrl (E3a: targeted URL cleanup)", () => {
	it("drops the studio token but keeps subTab, patientId and custom params in the hash query", () => {
		const next = withBrowserUrl(
			"https://crm.local/#treatment-studio?view=treatment_plans&subTab=grid&patientId=p-42&custom=keep",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(next, "/#treatment-plans?subTab=grid&patientId=p-42&custom=keep");
	});

	it("removes only EXTRA_URL_PARAMS_TO_CLEAR from location.search and keeps the rest", () => {
		const next = withBrowserUrl(
			"https://crm.local/?consent=1&utm_source=mail#shift-studio?view=shift",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(next, "/?utm_source=mail#shift");
	});

	it("removes targeted extras inside the hash query while keeping non-targeted hash params", () => {
		const next = withBrowserUrl(
			"https://crm.local/#shift-studio?view=shift&emergency=1&subTab=today&patientId=p-7",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(next, "/#shift?subTab=today&patientId=p-7");
	});

	it("keeps the legacy no-query shape when the URL is already clean", () => {
		const next = withBrowserUrl("https://crm.local/#perio?view=finance", () =>
			clearStudioFromBrowserUrl(),
		);
		assert.equal(next, "/#finance");
	});

	it("keeps the default shift view when no route is present", () => {
		const next = withBrowserUrl("https://crm.local/", () => clearStudioFromBrowserUrl("patients"));
		assert.equal(next, "/#shift");
	});

	it("Batch464: initialTab round-trip, exact tab matching, /lounge-display path, marketing subTab, and new STUDIO_QUERY_FLAGS", () => {
		// initialTab round-trip
		const cardUrl = buildClinicHashUrl({
			view: "patients",
			studio: "patient_card",
			entityId: "pat-7",
			initialTab: "finance",
		});
		const cardResolved = resolveClinicRoute("", cardUrl);
		assert.equal(cardResolved.studio?.kind, "patient_card");
		if (cardResolved.studio?.kind === "patient_card") {
			assert.equal(cardResolved.studio.initialTab, "finance");
		}

		const emrResolved = resolveClinicRoute("", "#emr-record?patientId=pat-7&initialTab=diagnosis");
		assert.equal(emrResolved.studio?.kind, "emr_record");
		if (emrResolved.studio?.kind === "emr_record") {
			assert.equal(emrResolved.studio.initialTab, "diagnosis");
		}

		const copilotResolved = resolveClinicRoute("", "#copilot?initialTab=actions");
		assert.equal(copilotResolved.studio?.kind, "copilot");
		if (copilotResolved.studio?.kind === "copilot") {
			assert.equal(copilotResolved.studio.initialTab, "actions");
		}

		// Exact matching instead of hashRaw.includes("passport"|"kraft"|"cleaning")
		const surgeryFalseMatch = resolveClinicRoute("", "#surgery?patientId=pat-passport-1");
		assert.equal(surgeryFalseMatch.studio?.kind, "surgery");
		if (surgeryFalseMatch.studio?.kind === "surgery") {
			assert.equal(surgeryFalseMatch.studio.initialTab, "protocol");
		}
		const surgeryExact = resolveClinicRoute("", "#surgery?initialTab=passport");
		assert.equal(surgeryExact.studio?.kind, "surgery");
		if (surgeryExact.studio?.kind === "surgery") {
			assert.equal(surgeryExact.studio.initialTab, "passport");
		}

		const sanpinFalseMatch = resolveClinicRoute("", "#sanpin?note=kraft-cleaning");
		assert.equal(sanpinFalseMatch.studio?.kind, "sanpin");
		if (sanpinFalseMatch.studio?.kind === "sanpin") {
			assert.equal(sanpinFalseMatch.studio.initialTab, "autoclave");
		}
		const sanpinKraft = resolveClinicRoute("", "#sanpin/kraft");
		assert.equal(sanpinKraft.studio?.kind, "sanpin");
		if (sanpinKraft.studio?.kind === "sanpin") {
			assert.equal(sanpinKraft.studio.initialTab, "kraft");
		}

		// pathname === "/lounge-display"
		assert.deepEqual(parseTopLevelSurface({ pathname: "/lounge-display", search: "", hash: "" }), {
			surface: "aux_display",
			kind: "reception_board",
		});

		// marketing path subTab preserved when closing studio flag
		const marketingPathClose = withBrowserUrl(
			"https://crm.local/#marketing/romi?tasks=1&patientId=pat-5",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(marketingPathClose, "/#marketing?patientId=pat-5&subTab=romi");

		const marketingPlainClose = withBrowserUrl(
			"https://crm.local/#marketing?tasks=1",
			() => clearStudioFromBrowserUrl(),
		);
		assert.equal(marketingPlainClose, "/#marketing");

		// New STUDIO_QUERY_FLAGS prevent zombie modals on F5
		for (const flag of ["stand", "standalone", "dental_lab", "executive_studio", "cito", "bravery", "passport"] as const) {
			const cleaned = withBrowserUrl(
				`https://crm.local/?${flag}=cashbox&patientId=pat-1#patients`,
				() => clearStudioFromBrowserUrl(),
			);
			const parsed = new URL(cleaned, "https://crm.local");
			assert.equal(parsed.searchParams.has(flag), false, `search flag '${flag}' must be cleared`);
		}
	});
});
