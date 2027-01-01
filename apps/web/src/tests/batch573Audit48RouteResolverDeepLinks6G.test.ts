/**
 * apps/web/src/tests/batch573Audit48RouteResolverDeepLinks6G.test.ts
 *
 * Batch573 (Audit48-RO ROT-AUDIT48-05) — 6Г Behavioral & Negative Test Suite:
 * 1. `appointmentId` roundtrip (buildClinicHashUrl, buildAppViewHashUrl, preserveParams, legacy alias, NIL/invalid rejection, clearStudioFromBrowserUrl).
 * 2. Canonical `#settings/<subTab>` & `#marketing` URLs (zero `#settings?subTab=` or `#analytics?subTab=marketing_view` emitted).
 * 3. `clearStudioFromBrowserUrl`: restores `#marketing` when studio opened over `#marketing`, honors safe `returnView`,
 *    clears `STUDIO_TRANSIENT_PARAMS` from search & hash while keeping `visitId` on `#visit` (and when no studio closed)
 *    and `chairId` on `#schedule?freeSlots=1`.
 * 4. `#/auth/login` + `returnTo`: `resolvePrimaryViewFromToken` handles `case "auth":`, `sanitizeLocalReturnHash` blocks
 *    open-redirect / encoded bypasses / pairing secrets, `saveAuthReturnTo`/`consumeAuthReturnTo` enforce one-shot & org isolation.
 * 5. `DEFAULT_CLINIC_TIMEZONE` fallbacks in inventory/schedule/onboarding helpers.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	__resetClinicHashRouteBusForTests,
	buildAppViewHashUrl,
	getClinicHashRouteSnapshot,
	navigateClinicHash,
} from "../router/hashRouteBus.js";
import {
	AUTH_RETURN_TO_STORAGE_KEY,
	buildClinicHashUrl,
	clearStudioFromBrowserUrl,
	consumeAuthReturnTo,
	extractAppointmentIdFromLocation,
	resolveAuthReturnToHash,
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
	sanitizeLocalReturnHash,
	saveAuthReturnTo,
	STUDIO_TRANSIENT_PARAMS,
} from "../router/routeResolver.js";
import {
	resolveSettingsRouteFromHash,
	settingsTabFromHash,
} from "../utils/routeUtils.js";
import { DEFAULT_INVENTORY_CLINIC_TIMEZONE } from "../components/inventory/clinicDateHelpers.js";
import { checkQuietHoursPolicy } from "../components/schedule/generateAppointmentWhatsAppMessage.js";
import { inferRussianTimezoneFromClinicRequisites } from "../features/settings-onboarding/onboarding/onboardingV2Api.js";
import { parseClinicLaunchPrompt } from "../features/settings-onboarding/onboarding/wizardAiPreviewParser.js";
import { BusinessOperationsViewRouter } from "../components/appLayout/viewRouterModules/BusinessOperationsViewRouter.js";
import {
	AUTH_INVITE_TOKEN_SESSION_KEY,
	clearInviteTokenFromSession,
	resolveAcceptInviteBootToken,
} from "../components/auth/AuthHub.js";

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

function withMockBrowser<T>(
	initialUrl: string,
	run: (env: {
		readonly location: { pathname: string; search: string; hash: string };
		readonly sessionStorage: Storage;
		readonly lastReplaced: () => string;
	}) => T,
): T {
	const parsed = new URL(initialUrl);
	const replaceCalls: string[] = [];
	const sessionStorage = createMemoryStorage();
	const location = {
		pathname: parsed.pathname,
		search: parsed.search,
		hash: parsed.hash,
	};
	const mockWindow = {
		location,
		sessionStorage,
		history: {
			replaceState: (_state: unknown, _title: unknown, next: string | URL) => {
				const nextStr = String(next);
				replaceCalls.push(nextStr);
				const updated = new URL(nextStr, parsed.origin);
				location.pathname = updated.pathname;
				location.search = updated.search;
				location.hash = updated.hash;
			},
		},
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: mockWindow,
	});
	try {
		return run({
			location,
			sessionStorage,
			lastReplaced: () => replaceCalls[replaceCalls.length - 1] ?? "",
		});
	} finally {
		__resetClinicHashRouteBusForTests();
		if (prevWindowDesc) {
			Object.defineProperty(globalThis, "window", prevWindowDesc);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	}
}

afterEach(() => {
	__resetClinicHashRouteBusForTests();
});

describe("Batch573 (Audit48-05): routeResolver, hashRouteBus, auth returnTo, and TZ fallbacks", () => {
	it("1. appointmentId survives buildClinicHashUrl, buildAppViewHashUrl, preserveParams, legacy alias, and clearStudioFromBrowserUrl", () => {
		const patientId = "01950000-0000-7000-8000-000000000011";
		const appointmentId = "01950000-0000-7000-8000-000000000099";

		const clinicUrl = buildClinicHashUrl({
			view: "schedule",
			entityId: patientId,
			appointmentId,
		});
		assert.equal(
			clinicUrl,
			`#schedule?patientId=${patientId}&appointmentId=${appointmentId}`,
		);
		assert.equal(extractAppointmentIdFromLocation("", clinicUrl), appointmentId);

		// Legacy appointment_id normalizes cleanly
		assert.equal(
			extractAppointmentIdFromLocation("", "#visit?appointment_id=apt-legacy-42"),
			"apt-legacy-42",
		);
		// Hash overrides stale search
		assert.equal(
			extractAppointmentIdFromLocation("?appointmentId=stale-1", "#visit?appointmentId=fresh-2"),
			"fresh-2",
		);
		// Nil UUID & unsafe chars rejected
		assert.equal(
			extractAppointmentIdFromLocation("", "#visit?appointmentId=00000000-0000-0000-0000-000000000000"),
			null,
		);
		assert.equal(
			extractAppointmentIdFromLocation("", "#visit?appointmentId=bad%20value%3Cscript%3E"),
			null,
		);

		// preserveParams across tab switches keeps appointmentId
		withMockBrowser(
			`http://127.0.0.1:5173/#schedule?patientId=${patientId}&appointmentId=${appointmentId}&date=2027-01-10`,
			() => {
				const nextHash = navigateClinicHash({
					view: "visit",
					subTab: "emk",
					preserveParams: true,
				});
				assert.ok(nextHash.includes(`appointmentId=${appointmentId}`), `Lost appointmentId in ${nextHash}`);
				assert.equal(getClinicHashRouteSnapshot().params.get("appointmentId"), appointmentId);
			},
		);

		// buildAppViewHashUrl emits explicit appointmentId
		assert.equal(
			buildAppViewHashUrl({ view: "visit", appointmentId: "apt-555" }),
			"#visit?appointmentId=apt-555",
		);

		// Closing a studio preserves appointmentId (both from hash and from legacy appointment_id)
		const afterClose = withMockBrowser(
			`https://crm.local/#cashbox?view=schedule&patientId=${patientId}&appointmentId=${appointmentId}&amountRub=9500&invoiceId=inv-1`,
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(afterClose, `/#schedule?patientId=${patientId}&appointmentId=${appointmentId}`);
	});

	it("2. #settings and #marketing share 1 canonical URL format across buildClinicHashUrl and buildAppViewHashUrl", () => {
		// Settings canonical format: #settings/<subTab>
		const settingsFromResolver = buildClinicHashUrl({ view: "settings", subTab: "access" });
		const settingsFromBus = buildAppViewHashUrl({ view: "settings", subTab: "access" });
		assert.equal(settingsFromResolver, "#settings/access");
		assert.equal(settingsFromBus, "#settings/access");
		assert.equal(resolveSettingsRouteFromHash(settingsFromResolver).subTab, "access");
		assert.equal(settingsTabFromHash(settingsFromResolver), "access");

		// Legacy #settings?subTab=<subTab> remains readable
		assert.equal(resolveClinicRoute("", "#settings?subTab=hardware").subTab, "hardware");
		assert.equal(resolveSettingsRouteFromHash("#settings?subTab=hardware").section, "hardware");
		assert.equal(settingsTabFromHash("#settings?subTab=hardware"), "hardware");

		// Marketing canonical format: #marketing (never #analytics?subTab=marketing_view)
		assert.equal(buildClinicHashUrl({ view: "analytics", subTab: "marketing_view" }), "#marketing");
		assert.equal(buildAppViewHashUrl({ view: "marketing", subTab: "marketing_view" }), "#marketing");
		assert.equal(
			buildClinicHashUrl({ view: "analytics", subTab: "marketing:romi" }),
			"#marketing?subTab=romi",
		);
		assert.equal(
			buildAppViewHashUrl({ view: "marketing", subTab: "marketing:romi" }),
			"#marketing?subTab=romi",
		);
		assert.equal(
			buildClinicHashUrl({ view: "analytics", subTab: "reports" }),
			"#analytics?subTab=reports",
		);
	});

	it("3. clearStudioFromBrowserUrl returns to #marketing and returnView instead of studio preferredView", () => {
		// Regression for Audit48-05 #3: resolvedAppView === "marketing" && !current.studio was always false
		const fromMarketingStudio = withMockBrowser(
			"https://crm.local/#cashbox?view=marketing&amountRub=3500&invoiceId=inv-7",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(fromMarketingStudio, "/#marketing");

		const fromMarketingRomiStudio = withMockBrowser(
			"https://crm.local/#cashbox?view=analytics&subTab=marketing:romi&patientId=pat-9&amountRub=1200",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(fromMarketingRomiStudio, "/#marketing?subTab=romi&patientId=pat-9");

		// returnView restores original screen when explicit ?view= is omitted
		const fromReturnViewPatients = withMockBrowser(
			"https://crm.local/#cashbox?returnView=patients&patientId=pat-12&amountRub=4500",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(fromReturnViewPatients, "/#patients?patientId=pat-12");

		const fromReturnViewMarketing = withMockBrowser(
			"https://crm.local/#patient-card?returnView=marketing&initialTab=finance",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(fromReturnViewMarketing, "/#marketing");

		// Explicit ?view= takes precedence over ?returnView=
		const explicitBeatsReturn = withMockBrowser(
			"https://crm.local/#cashbox?view=documents&returnView=patients&invoiceId=inv-3",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(explicitBeatsReturn, "/#documents");

		// Invalid / auth returnView safely falls back to studio preferredView
		const badReturnView = withMockBrowser(
			"https://crm.local/#cashbox?returnView=auth",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(badReturnView, "/#finance");
	});

	it("4. STUDIO_TRANSIENT_PARAMS are cleared on studio close without stripping visitId on #visit or chairId on #schedule?freeSlots=1", () => {
		const expectedTransient = [
			"initialTab",
			"patientTab",
			"emrTab",
			"copilotTab",
			"invoiceId",
			"visitId",
			"docId",
			"shiftId",
			"tooth",
			"toothFdi",
			"dentition",
			"amountRub",
			"amount_rub",
			"doctorFullName",
			"serviceTitle",
			"startsAt",
			"chairId",
			"doctorId",
		] as const;
		for (const key of expectedTransient) {
			assert.ok(STUDIO_TRANSIENT_PARAMS.includes(key), `Missing transient param '${key}'`);
		}

		// All transient params leaked in search + hash are wiped when closing cashbox onto #finance
		const dirtyHash =
			"#cashbox?view=finance&patientId=pat-1&subTab=ledger&initialTab=pay&patientTab=card&emrTab=diag&copilotTab=actions" +
			"&invoiceId=inv-1&visitId=vis-1&docId=doc-1&shiftId=sh-1&tooth=36&toothFdi=36&dentition=mixed" +
			"&amountRub=5000&amount_rub=5000&doctorFullName=Test&serviceTitle=Hygiene&startsAt=2027-01-01T10:00" +
			"&chairId=ch-1&doctorId=dr-1&custom=keep";
		const cleaned = withMockBrowser(
			`https://crm.local/?invoiceId=inv-s&amountRub=100&utm=ok${dirtyHash}`,
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(cleaned, "/?utm=ok#finance?patientId=pat-1&subTab=ledger&custom=keep");

		// visitId MUST survive on #visit when closing an EMR studio
		const visitKept = withMockBrowser(
			"https://crm.local/#emr-record?view=visit&patientId=pat-1&visitId=vis-77&emrTab=diagnosis&tooth=16",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(visitKept, "/#visit?patientId=pat-1&visitId=vis-77");

		// chairId MUST survive on #schedule?freeSlots=1 when closing an overlay
		const freeSlotsKept = withMockBrowser(
			"https://crm.local/#schedule?freeSlots=1&chairId=chair-2&tasks=1&doctorId=doc-9",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(freeSlotsKept, "/#schedule?freeSlots=1&chairId=chair-2");

		// visitId on a non-visit base screen with NO studio active stays untouched
		const nonStudioVisitId = withMockBrowser(
			"https://crm.local/#patients?patientId=pat-1&visitId=vis-88",
			(env) => {
				clearStudioFromBrowserUrl();
				return env.lastReplaced();
			},
		);
		assert.equal(nonStudioVisitId, "/#patients?patientId=pat-1&visitId=vis-88");
	});

	it("5. #/auth/login preserves deep-link via returnTo, blocks open-redirect, strips secrets, and enforces org isolation", () => {
		// Bare #/auth/login keeps subTab="login"
		const bareAuth = resolveClinicRoute("", "#/auth/login");
		assert.equal(bareAuth.view, "shift");
		assert.equal(bareAuth.subTab, "login");

		// #/auth/login with safe returnTo resolves target view + entityId + subTab
		const withReturn = resolveClinicRoute(
			"",
			`#/auth/login?returnTo=${encodeURIComponent("#visit?patientId=pat-42&subTab=emk&appointmentId=apt-7")}`,
		);
		assert.equal(withReturn.view, "visit");
		assert.equal(withReturn.subTab, "emk");
		assert.equal(withReturn.entityId, "pat-42");

		const withMarketingReturn = resolveClinicRoute(
			"",
			`#/auth/login?returnTo=${encodeURIComponent("#marketing")}`,
		);
		assert.equal(resolvedClinicRouteToAppView(withMarketingReturn), "marketing");
		assert.equal(withMarketingReturn.subTab, "marketing_view");
		assert.equal(sanitizeLocalReturnHash("#marketing"), "#marketing");
		assert.equal(
			resolveAuthReturnToHash("", "#/auth/login?returnTo=%23marketing"),
			"#marketing",
		);

		// Open-redirect & dangerous payloads (including double URL-encoding) strictly rejected
		const maliciousPayloads = [
			"https://evil.com/#patients",
			"http://evil.com",
			"//evil.com",
			"#//evil.com",
			"#%2F%2Fevil.com",
			"#%252F%252Fevil.com",
			"#/%5cevil.com",
			"#/%255cevil.com",
			"javascript:alert(1)",
			"#javascript:alert(1)",
			"#javascript%3Aalert(1)",
			"#javascript%253Aalert(1)",
			"data:text/html,<script>alert(1)</script>",
			"#\\evil.com",
			"#patients\r\nSet-Cookie:x=1",
			"#/auth/login",
			"#/auth/reset-password?token=abc",
			"#/portal/cabinet/org-1",
			"#/kiosk",
			"#unknown-made-up-screen",
			`#patients?patientId=${"a".repeat(1100)}`,
		];
		for (const payload of maliciousPayloads) {
			assert.equal(
				sanitizeLocalReturnHash(payload),
				null,
				`Malicious/unsafe returnTo MUST be rejected: ${payload.slice(0, 60)}`,
			);
		}
		assert.equal(
			resolveAuthReturnToHash("", "#/auth/login?returnTo=https%3A%2F%2Fevil.com"),
			null,
		);

		// Sensitive pairing params stripped from returnTo
		assert.equal(
			sanitizeLocalReturnHash("#visit?patientId=pat-9&pair=secret&pair_pin=123456&pin=9999&token=tok&clinic_server=http://x"),
			"#visit?patientId=pat-9",
		);

		// saveAuthReturnTo / consumeAuthReturnTo lifecycle & cross-org isolation
		withMockBrowser("https://crm.local/#visit?patientId=pat-10&appointmentId=apt-20", (env) => {
			const saved = saveAuthReturnTo(env.location.hash, "org-A");
			assert.equal(saved, "#visit?patientId=pat-10&appointmentId=apt-20");
			assert.ok(env.sessionStorage.getItem(AUTH_RETURN_TO_STORAGE_KEY));

			// Redirecting again while already on #/auth/login does NOT wipe saved returnTo
			assert.equal(saveAuthReturnTo("#/auth/login", "org-A"), null);
			assert.ok(env.sessionStorage.getItem(AUTH_RETURN_TO_STORAGE_KEY));

			// Same-org consumes once and clears storage
			assert.equal(consumeAuthReturnTo("org-A"), "#visit?patientId=pat-10&appointmentId=apt-20");
			assert.equal(consumeAuthReturnTo("org-A"), null);

			// Cross-org login fails closed and clears storage
			saveAuthReturnTo("#patients?patientId=pat-secret", "org-A");
			assert.equal(consumeAuthReturnTo("org-B"), null);
			assert.equal(env.sessionStorage.getItem(AUTH_RETURN_TO_STORAGE_KEY), null);

			// Unknown org on login fails closed when returnTo was bound to org-A
			saveAuthReturnTo("#patients?patientId=pat-secret", "org-A");
			assert.equal(consumeAuthReturnTo(null), null);
		});
	});

	it("6. DEFAULT_CLINIC_TIMEZONE fallbacks and BusinessOperationsViewRouter stay clean", () => {
		assert.equal(DEFAULT_INVENTORY_CLINIC_TIMEZONE, DEFAULT_CLINIC_TIMEZONE);

		// 17:30 UTC -> 20:30 MSK (daytime) vs 03:30 Asia/Vladivostok (quiet hours)
		const instant = new Date("2026-08-26T17:30:00.000Z");
		assert.equal(checkQuietHoursPolicy(instant).isQuietHours, false);
		assert.equal(checkQuietHoursPolicy(instant).currentHour, 20);
		assert.equal(checkQuietHoursPolicy(instant, "Asia/Vladivostok").isQuietHours, true);
		assert.equal(checkQuietHoursPolicy(instant, "Asia/Vladivostok").currentHour, 3);

		// Russian regional mappings preserved while fallback uses DEFAULT_CLINIC_TIMEZONE / explicit fallback
		assert.equal(inferRussianTimezoneFromClinicRequisites("1655000001", ""), "Europe/Moscow");
		assert.equal(inferRussianTimezoneFromClinicRequisites("6311000001", ""), "Europe/Samara");
		assert.equal(inferRussianTimezoneFromClinicRequisites(null, "", "Asia/Almaty"), "Asia/Almaty");
		assert.equal(inferRussianTimezoneFromClinicRequisites(null, ""), DEFAULT_CLINIC_TIMEZONE);
		assert.equal(parseClinicLaunchPrompt("Стоматология Тест").timezone, DEFAULT_CLINIC_TIMEZONE);

		// BusinessOperationsViewRouter renders Suspense fallback for scanner and null for non-business views (no legacy as string cast needed)
		const scannerFallbackHtml = renderToStaticMarkup(
			React.createElement(BusinessOperationsViewRouter, {
				currentView: "scanner",
				dashboard: null,
				activeStaffUser: null,
				activePatient: null,
				clinicProfileDraft: null,
				appLogicValue: {},
			}),
		);
		assert.ok(scannerFallbackHtml.includes("Стерилизация"));
		const unrelatedHtml = renderToStaticMarkup(
			React.createElement(BusinessOperationsViewRouter, {
				currentView: "schedule",
				dashboard: null,
				activeStaffUser: null,
				activePatient: null,
				clinicProfileDraft: null,
				appLogicValue: {},
			}),
		);
		assert.equal(unrelatedHtml, "");
	});

	it("7. B573/B560 seam: #/auth/accept-invite?token=... keeps subroute intact, never leaks as returnTo, and resolves cleanly", () => {
		const inviteHash = "#/auth/accept-invite?token=raw-invite-tok-123";
		const resolved = resolveClinicRoute("", inviteHash);
		assert.equal(resolved.view, "shift");
		assert.equal(resolved.subTab, "accept-invite");

		// Even with an extra returnTo param, accept-invite stays on accept-invite (never hijacked)
		const resolvedWithExtra = resolveClinicRoute(
			"",
			`${inviteHash}&returnTo=${encodeURIComponent("#marketing")}`,
		);
		assert.equal(resolvedWithExtra.view, "shift");
		assert.equal(resolvedWithExtra.subTab, "accept-invite");

		// accept-invite URL (and secret token!) must never be accepted as a returnTo target
		assert.equal(sanitizeLocalReturnHash(inviteHash), null);
		assert.equal(sanitizeLocalReturnHash("#auth/accept-invite?token=abc"), null);

		// #/auth/reset-password stays on reset-password subTab and is rejected as returnTo
		const resetResolved = resolveClinicRoute("", "#/auth/reset-password?token=rec-1");
		assert.equal(resetResolved.view, "shift");
		assert.equal(resetResolved.subTab, "reset-password");
		assert.equal(sanitizeLocalReturnHash("#/auth/reset-password?token=rec-1"), null);

		// F5 recovery via sessionStorage after token stripped from URL, plus cleanup on cancel/success/404/409/410
		withMockBrowser("https://crm.local/#/auth/accept-invite?token=raw-invite-tok-123", (env) => {
			assert.equal(resolveAcceptInviteBootToken(env.location.hash), "raw-invite-tok-123");
			assert.equal(env.sessionStorage.getItem(AUTH_INVITE_TOKEN_SESSION_KEY), "raw-invite-tok-123");

			// Simulate useAcceptInvite stripping ?token= from URL and user pressing F5
			env.location.hash = "#/auth/accept-invite";
			assert.equal(resolveAcceptInviteBootToken(env.location.hash), "raw-invite-tok-123");

			// Leaving accept-invite route does NOT return token
			assert.equal(resolveAcceptInviteBootToken("#/auth/login"), null);

			// Explicit cleanup (onSuccess/onCancel/404/409/410) removes token from sessionStorage
			clearInviteTokenFromSession();
			assert.equal(env.sessionStorage.getItem(AUTH_INVITE_TOKEN_SESSION_KEY), null);
			assert.equal(resolveAcceptInviteBootToken("#/auth/accept-invite"), null);
		});
	});
});
