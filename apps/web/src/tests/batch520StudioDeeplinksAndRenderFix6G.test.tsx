/**
 * batch520StudioDeeplinksAndRenderFix6G.test.tsx
 *
 * Behavioral 6G regression suite for Batch520:
 * 1. P0 Studio deeplinks survive cold hydration (same-org F5 & fresh boot with no stored org),
 *    while real cross-org switches and manual closes still close/clean URLs.
 * 2. Initial BranchSelector auto-assign (`prevBranchId === null`) preserves `openedFromLocation`
 *    studio deeplinks, while real branch switches (`A -> B`) close and clean URLs.
 * 3. F5 remount reopens studios; Browser Back closes without calling `history.replaceState`.
 * 4. `STUDIO_QUERY_FLAGS` has zero duplicates.
 * 5. P1 `useEffectiveClinicTimezone` ignores TanStack Query render-phase observer notifications
 *    (`added` / `observerAdded` / `observerOptionsUpdated` / `observerResultsUpdated`) and
 *    no-op `useAppStore` changes, eliminating React 19 setState-during-render warnings.
 * 6. P2 `hasUserActivationForVibrate` / `triggerSafeWebVibrate` / `triggerHaptic` respect
 *    `navigator.userActivation.hasBeenActive` and log failures via `logger.warn`.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import {
	isolateBranchScopedClientState,
	switchActiveBranchWithIsolation,
} from "../lib/branchSwitchBarrier.js";
import {
	subscribeEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../lib/effectiveClinicTimezone.js";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import {
	clearInMemoryStorageCache,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import {
	hasUserActivationForVibrate,
	triggerHaptic,
	triggerSafeWebVibrate,
} from "../native/mobile/hapticsAndAudio.js";
import {
	resolveClinicRoute,
	STUDIO_QUERY_FLAGS,
} from "../router/routeResolver.js";
import { useAppStore } from "../store/appStore.js";
import {
	disposeDomainStoresBridgeForTests,
	ensureDomainStoresBridgeInitialized,
} from "../store/domainStoresBridge.js";
import {
	resolveModalSurfaceFromLocation,
	useModalOrchestratorStore,
} from "../store/modalOrchestratorStore.js";
import { useClinicShellStore } from "../store/useClinicShellStore.js";
import { logger } from "../utils/logger.js";

const PATIENT_ID = "01a2d2ba-8e10-7d2f-b9df-49f41d03297d";
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const BRANCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRANCH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

interface MockWindowEnv {
	readonly replaceCalls: string[];
	readonly setHash: (nextHash: string, nextSearch?: string) => void;
	readonly restore: () => void;
}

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

function installMockWindow(initialUrl: string): MockWindowEnv {
	const parsed = new URL(initialUrl);
	const replaceCalls: string[] = [];
	const loc = {
		pathname: parsed.pathname,
		search: parsed.search,
		hash: parsed.hash,
		get href() {
			return `${parsed.origin}${loc.pathname}${loc.search}${loc.hash}`;
		},
	};
	const storage = createMemoryStorage();
	const mockWindow = {
		location: loc,
		localStorage: storage,
		sessionStorage: createMemoryStorage(),
		history: {
			replaceState: (_state: unknown, _title: unknown, next: string | URL) => {
				const nextStr = String(next);
				replaceCalls.push(nextStr);
				const updated = new URL(nextStr, parsed.origin);
				loc.pathname = updated.pathname;
				loc.search = updated.search;
				loc.hash = updated.hash;
			},
		},
		dispatchEvent: () => true,
		addEventListener: () => {},
		removeEventListener: () => {},
	};

	const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: mockWindow,
	});
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		writable: true,
		value: storage,
	});
	clearInMemoryStorageCache();

	return {
		replaceCalls,
		setHash: (nextHash: string, nextSearch?: string) => {
			loc.hash = nextHash;
			if (nextSearch !== undefined) {
				loc.search = nextSearch;
			}
		},
		restore: () => {
			clearInMemoryStorageCache();
			if (prevWindowDesc) {
				Object.defineProperty(globalThis, "window", prevWindowDesc);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
			if (prevStorageDesc) {
				Object.defineProperty(globalThis, "localStorage", prevStorageDesc);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		},
	};
}

function makeDashboardStub(organizationId: string): Dashboard {
	const base = useAppStore.getState().dashboard;
	return {
		...(base ?? {}),
		clinicSettings: {
			...(base?.clinicSettings ?? {}),
			profile: {
				...(base?.clinicSettings?.profile ?? {}),
				organizationId,
				clinicName: "Клиника Тест 520",
				timezone: "Europe/Moscow",
			},
		},
	} as Dashboard;
}

describe("Batch520: studio deeplinks, QueryCache render safety, and navigator.vibrate guard", () => {
	let prevDashboard: Dashboard | null = null;
	let prevClinicId: string | null = null;
	let prevOmnibar = false;

	beforeEach(() => {
		disposeDomainStoresBridgeForTests();
		prevDashboard = useAppStore.getState().dashboard;
		prevClinicId = useAppStore.getState().activeClinicId;
		prevOmnibar = useAppStore.getState().isOmnibarOpen;
		useAppStore.setState({
			dashboard: null,
			activeClinicId: null,
			isOmnibarOpen: false,
		});
		useClinicShellStore.setState({ activeBranchId: null });
		useModalOrchestratorStore.setState({
			active: null,
			backStack: [],
			boundPatientId: null,
			openedFromLocation: false,
			openedAtLocation: null,
		});
	});

	afterEach(() => {
		disposeDomainStoresBridgeForTests();
		useModalOrchestratorStore.setState({
			active: null,
			backStack: [],
			boundPatientId: null,
			openedFromLocation: false,
			openedAtLocation: null,
		});
		useAppStore.setState({
			dashboard: prevDashboard,
			activeClinicId: prevClinicId,
			isOmnibarOpen: prevOmnibar,
		});
		useClinicShellStore.setState({ activeBranchId: null });
	});

	it("1. Cold mount of #cashbox and #patient-card survives same-org dashboard hydration (F5 reload)", () => {
		const env = installMockWindow(
			`http://127.0.0.1:5173/#cashbox?patientId=${PATIENT_ID}&amountRub=12500`,
		);
		try {
			safeLocalStorageSetItem("dente_organization_id", ORG_A, true);
			useModalOrchestratorStore.getState().syncFromLocation();
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "cashbox");
			assert.equal(useModalOrchestratorStore.getState().openedFromLocation, true);

			ensureDomainStoresBridgeInitialized();
			useAppStore.getState().setDashboard(makeDashboardStub(ORG_A));

			assert.equal(useModalOrchestratorStore.getState().active?.kind, "cashbox");
			assert.equal(
				globalThis.window.location.hash,
				`#cashbox?patientId=${PATIENT_ID}&amountRub=12500`,
			);
			assert.equal(env.replaceCalls.length, 0);

			// M1 killer: even when a non-URL studio is active on same-org F5 reload, stored orgId prevents false wipe
			disposeDomainStoresBridgeForTests();
			useAppStore.setState({ dashboard: null });
			safeLocalStorageSetItem("dente_organization_id", ORG_A, true);
			useModalOrchestratorStore.getState().open({ kind: "cashbox", patientId: PATIENT_ID });
			assert.equal(useModalOrchestratorStore.getState().openedFromLocation, false);
			ensureDomainStoresBridgeInitialized();
			useAppStore.getState().setDashboard(makeDashboardStub(ORG_A));
			assert.equal(
				useModalOrchestratorStore.getState().active?.kind,
				"cashbox",
				"same-org F5 hydration must not wipe studio when stored orgId matches dashboard orgId",
			);

			// Patient card deeplink also survives hydration
			env.setHash(`#patient-card?patientId=${PATIENT_ID}`);
			useModalOrchestratorStore.getState().syncFromLocation();
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "patient_card");
			useAppStore.getState().setDashboard(makeDashboardStub(ORG_A));
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "patient_card");
			assert.equal(globalThis.window.location.hash, `#patient-card?patientId=${PATIENT_ID}`);
			assert.equal(env.replaceCalls.length, 0);
		} finally {
			env.restore();
		}
	});

	it("2. Cold boot with no stored orgId preserves openedFromLocation studio, while closing programmatic studio", () => {
		const env = installMockWindow(
			`http://127.0.0.1:5173/#cashbox?patientId=${PATIENT_ID}&amountRub=12500`,
		);
		try {
			safeLocalStorageRemoveItem("dente_organization_id");
			useModalOrchestratorStore.getState().syncFromLocation();
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "cashbox");
			assert.equal(useModalOrchestratorStore.getState().openedFromLocation, true);

			ensureDomainStoresBridgeInitialized();
			useAppStore.getState().setDashboard(makeDashboardStub(ORG_A));

			assert.equal(
				useModalOrchestratorStore.getState().active?.kind,
				"cashbox",
				"first-boot hydration must preserve URL-opened studio",
			);
			assert.equal(
				globalThis.window.location.hash,
				`#cashbox?patientId=${PATIENT_ID}&amountRub=12500`,
			);

			// Programmatic (non-URL) studio MUST still close on null -> org isolation
			disposeDomainStoresBridgeForTests();
			useAppStore.setState({ dashboard: null });
			safeLocalStorageRemoveItem("dente_organization_id");
			useModalOrchestratorStore.getState().open({ kind: "cashbox", patientId: PATIENT_ID });
			assert.equal(useModalOrchestratorStore.getState().openedFromLocation, false);

			ensureDomainStoresBridgeInitialized();
			useAppStore.getState().setDashboard(makeDashboardStub(ORG_A));
			assert.equal(useModalOrchestratorStore.getState().active, null);
		} finally {
			env.restore();
		}
	});

	it("3. Stale stored orgId or cross-org switch ALWAYS closes studio even if preserveLocationStudio is true", () => {
		const env = installMockWindow(
			`http://127.0.0.1:5173/#cashbox?patientId=${PATIENT_ID}&amountRub=12500`,
		);
		try {
			safeLocalStorageSetItem("dente_organization_id", ORG_A, true);
			useModalOrchestratorStore.getState().syncFromLocation();
			ensureDomainStoresBridgeInitialized();

			// Cross-org direct barrier call with preserveLocationStudio: true must STILL close (defense-in-depth)
			isolateBranchScopedClientState({
				prevBranchId: BRANCH_A,
				nextBranchId: BRANCH_A,
				prevOrganizationId: ORG_A,
				nextOrganizationId: ORG_B,
				preserveLocationStudio: true,
			});
			assert.equal(useModalOrchestratorStore.getState().active, null);
			// Audit48-05 / B573: amountRub is a studio transient param and must be cleared on close.
			assert.equal(
				globalThis.window.location.hash,
				`#finance?patientId=${PATIENT_ID}`,
			);

			// Stale org-a in localStorage vs org-b dashboard on boot must close studio & rewrite URL
			disposeDomainStoresBridgeForTests();
			useAppStore.setState({ dashboard: null });
			env.setHash(`#patient-card?patientId=${PATIENT_ID}&subTab=finance`);
			safeLocalStorageSetItem("dente_organization_id", ORG_A, true);
			useModalOrchestratorStore.getState().syncFromLocation();
			ensureDomainStoresBridgeInitialized();
			useAppStore.getState().setDashboard(makeDashboardStub(ORG_B));
			assert.equal(useModalOrchestratorStore.getState().active, null);
			assert.equal(
				globalThis.window.location.hash,
				`#patients?patientId=${PATIENT_ID}&subTab=finance`,
			);
		} finally {
			env.restore();
		}
	});

	it("4. Initial BranchSelector auto-assign preserves studio deeplink; real branch switch A->B closes it", () => {
		const env = installMockWindow(
			`http://127.0.0.1:5173/#patient-card?patientId=${PATIENT_ID}&subTab=visits`,
		);
		try {
			safeLocalStorageSetItem("dente_organization_id", ORG_A, true);
			useAppStore.setState({ activeClinicId: null, dashboard: makeDashboardStub(ORG_A) });
			useClinicShellStore.setState({ activeBranchId: null });
			useModalOrchestratorStore.getState().syncFromLocation();

			const autoRes = switchActiveBranchWithIsolation({
				nextBranchId: BRANCH_A,
				branchName: "Филиал А",
				prevOrganizationId: ORG_A,
				nextOrganizationId: ORG_A,
				preserveLocationStudio: true,
			});
			assert.equal(autoRes.switched, true);
			assert.equal(useAppStore.getState().activeClinicId, BRANCH_A);
			assert.equal(useModalOrchestratorStore.getState().active?.kind, "patient_card");
			assert.equal(
				globalThis.window.location.hash,
				`#patient-card?patientId=${PATIENT_ID}&subTab=visits`,
			);

			const switchRes = switchActiveBranchWithIsolation({
				nextBranchId: BRANCH_B,
				branchName: "Филиал Б",
				prevOrganizationId: ORG_A,
				nextOrganizationId: ORG_A,
				preserveLocationStudio: false,
			});
			assert.equal(switchRes.switched, true);
			assert.equal(useAppStore.getState().activeClinicId, BRANCH_B);
			assert.equal(useModalOrchestratorStore.getState().active, null);
			assert.equal(
				globalThis.window.location.hash,
				`#patients?patientId=${PATIENT_ID}&subTab=visits`,
			);
		} finally {
			env.restore();
		}
	});

	it("5. All orchestrated studios resolve, reopen on F5, close cleanly on Back without history loop, and clear on manual close", () => {
		const studioUrls = [
			`#patient-card?patientId=${PATIENT_ID}&subTab=finance`,
			`#cashbox?patientId=${PATIENT_ID}&amountRub=12500`,
			`#cbct?patientId=${PATIENT_ID}`,
			`#ortho?patientId=${PATIENT_ID}`,
			`#hygiene?patientId=${PATIENT_ID}`,
			`#implant?patientId=${PATIENT_ID}`,
			`#implant-passport?patientId=${PATIENT_ID}`,
			`#warranty-passport?patientId=${PATIENT_ID}`,
			`#copilot?patientId=${PATIENT_ID}`,
			`#consents?patientId=${PATIENT_ID}`,
			`#ukep?patientId=${PATIENT_ID}`,
			`#egisz-certificates?section=extracts`,
			`#lab-create`,
		] as const;

		const env = installMockWindow(`http://127.0.0.1:5173/${studioUrls[0]}`);
		try {
			for (const hash of studioUrls) {
				env.setHash(hash);
				const surface = resolveModalSurfaceFromLocation("", hash);
				assert.ok(surface !== null, `studio route must resolve: ${hash}`);

				// Cold / F5 sync
				useModalOrchestratorStore.getState().syncFromLocation();
				assert.equal(useModalOrchestratorStore.getState().active?.kind, surface.kind);
				assert.equal(useModalOrchestratorStore.getState().openedFromLocation, true);

				// Browser Back -> closes without replaceState loop
				const callsBeforeBack = env.replaceCalls.length;
				env.setHash("#patients");
				useModalOrchestratorStore.getState().syncFromLocation();
				assert.equal(useModalOrchestratorStore.getState().active, null);
				assert.equal(
					env.replaceCalls.length,
					callsBeforeBack,
					`Back navigation must not rewrite URL for ${hash}`,
				);
			}

			// Explicit manual close preserves patientId and subTab (Mandate 8br)
			env.setHash(`#patient-card?patientId=${PATIENT_ID}&subTab=finance`);
			useModalOrchestratorStore.getState().syncFromLocation();
			useModalOrchestratorStore.getState().closeAll();
			assert.equal(useModalOrchestratorStore.getState().active, null);
			assert.equal(
				globalThis.window.location.hash,
				`#patients?patientId=${PATIENT_ID}&subTab=finance`,
			);

			// Primary views resolve cleanly with studio = null
			assert.equal(resolveClinicRoute("", "#treatment-plan").view, "treatment_plans");
			assert.equal(resolveClinicRoute("", "#lab").view, "lab");
			assert.equal(resolveClinicRoute("", "#docs").view, "documents");
			assert.equal(resolveClinicRoute("", "#settings").view, "settings");

			// No duplicates in STUDIO_QUERY_FLAGS
			assert.equal(new Set(STUDIO_QUERY_FLAGS).size, STUDIO_QUERY_FLAGS.length);
		} finally {
			env.restore();
		}
	});

	it("6. subscribeEffectiveClinicTimezone ignores render-phase QueryCache observer notifications and unrelated store writes", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false, staleTime: Infinity } },
		});
		const branchesKey = clinicQueryKeys.network.branches(ORG_A);
		useAppStore.setState({
			activeClinicId: BRANCH_A,
			dashboard: makeDashboardStub(ORG_A),
		});

		const Probe = () => React.createElement("span", null, useEffectiveClinicTimezone());
		const initialHtml = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe)),
		);
		assert.ok(initialHtml.includes("Europe/Moscow"));

		let notifications = 0;
		const unsub = subscribeEffectiveClinicTimezone(qc, undefined, () => {
			notifications += 1;
		});
		try {
			const query = qc.getQueryCache().build(qc, {
				queryKey: branchesKey,
				queryFn: async () => [],
			});
			// Set branch data directly via query state without firing "updated" so we can assert
			// observer/added notifications alone never trigger onStoreChange.
			qc.getQueryCache().notify({ type: "added", query });
			qc.getQueryCache().notify({ type: "observerResultsUpdated", query });
			assert.equal(
				notifications,
				0,
				"render-phase observer/added QueryCache events MUST NOT trigger onStoreChange",
			);

			// Even if query cache already holds a different timezone, render-phase observer events MUST stay silent
			query.state.data = [{ id: BRANCH_A, timezone: "Asia/Vladivostok" }];
			qc.getQueryCache().notify({ type: "added", query });
			qc.getQueryCache().notify({ type: "observerResultsUpdated", query });
			assert.equal(
				notifications,
				0,
				"render-phase events must be ignored even when branch data differs from snapshot",
			);
			query.state.data = undefined;

			// Unrelated store write must not notify when resolved timezone stays unchanged
			useAppStore.setState({ isOmnibarOpen: true });
			assert.equal(notifications, 0);

			// Real branch timezone data update notifies exactly once
			qc.setQueryData(branchesKey, [
				{ id: BRANCH_A, timezone: "Asia/Vladivostok" },
				{ id: BRANCH_B, timezone: "Europe/Samara" },
			]);
			assert.equal(notifications, 1);

			// Same timezone data update is deduplicated
			qc.setQueryData(branchesKey, [
				{ id: BRANCH_A, timezone: "Asia/Vladivostok" },
				{ id: BRANCH_B, timezone: "Europe/Samara" },
			]);
			assert.equal(notifications, 1);

			// Switching active branch to a different timezone notifies once
			useAppStore.setState({ activeClinicId: BRANCH_B });
			assert.equal(notifications, 2);

			// Removing branches query falls back to dashboard timezone and notifies once
			qc.removeQueries({ queryKey: branchesKey });
			assert.equal(notifications, 3);
		} finally {
			unsub();
			qc.clear();
		}
	});

	it("7. hasUserActivationForVibrate & triggerSafeWebVibrate block calls before user gesture and log throws", () => {
		const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const calls: Array<number | number[]> = [];
		const warnings: string[] = [];
		const unsubWarn = logger.subscribeLogs?.((entry) => {
			if (entry.level === "WARN") warnings.push(String(entry.message));
		});
		const origWarn = console.warn;
		console.warn = (...args: unknown[]) => {
			warnings.push(args.map(String).join(" "));
		};

		try {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: {},
			});
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				writable: true,
				value: {
					userActivation: { hasBeenActive: false },
					vibrate: (pattern: number | number[]) => {
						calls.push(pattern);
						return true;
					},
				},
			});
			assert.equal(hasUserActivationForVibrate(), false);
			assert.equal(triggerSafeWebVibrate([15, 30, 15]), false);
			triggerHaptic("selection");
			assert.equal(calls.length, 0, "vibrate must not fire before user activation");

			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				writable: true,
				value: {
					userActivation: { hasBeenActive: true },
					vibrate: (pattern: number | number[]) => {
						calls.push(pattern);
						return true;
					},
				},
			});
			assert.equal(hasUserActivationForVibrate(), true);
			assert.equal(triggerSafeWebVibrate(15), true);
			assert.deepEqual(calls, [15]);

			// Throwing vibrate must not swallow silently
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				writable: true,
				value: {
					userActivation: { hasBeenActive: true },
					vibrate: () => {
						throw new Error("vibrate denied");
					},
				},
			});
			assert.equal(triggerSafeWebVibrate(20), false);
			assert.ok(
				warnings.some((w) => w.includes("navigator.vibrate failed")),
				"failed vibrate must log a warning",
			);
		} finally {
			console.warn = origWarn;
			unsubWarn?.();
			if (prevNavigatorDesc) {
				Object.defineProperty(globalThis, "navigator", prevNavigatorDesc);
			} else {
				Reflect.deleteProperty(globalThis, "navigator");
			}
			if (prevWindowDesc) {
				Object.defineProperty(globalThis, "window", prevWindowDesc);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});
});
