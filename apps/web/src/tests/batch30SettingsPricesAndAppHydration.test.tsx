import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import type { Dashboard, ServiceCatalogItem } from "@dental/shared";
import {
	syncPricelistItemsToCatalog,
	type CatalogMutationPayload,
} from "../components/settings/catalogSyncHelper.js";
import { useSettingsPricesLogic } from "../components/settings/pricesTab/useSettingsPricesLogic.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import {
	shouldHydrateDashboardOnBoot,
	shouldResetInitialHydrationAttempt,
	shouldRestartAbortedDashboardLoad,
	useDashboardLoaderLogic,
} from "../hooks/domains/useDashboardLoaderLogic.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import { setRuntimeDemoMode } from "../lib/demoMode.js";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../lib/orgScope.js";
import { globalCircuitBreaker } from "../lib/resilience/apiClientResilience.js";
import {
	clearInMemoryStorageCache,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import { clearOfflineClinicCaches } from "../services/offline/offlineStorage.js";
import {
	createTestAppContext,
	createTestDashboard,
} from "../components/schedule/__tests__/scheduleTestFixtures.js";

interface HookSlot {
	state?: unknown;
	memo?: { value: unknown; deps: readonly unknown[] | undefined };
	ref?: { current: unknown };
	effect?: {
		create: () => void | (() => void);
		deps: readonly unknown[] | undefined;
		cleanup?: void | (() => void);
		dirty: boolean;
	};
}

function depsChanged(
	prev: readonly unknown[] | undefined,
	next: readonly unknown[] | undefined,
): boolean {
	if (prev === undefined || next === undefined) return true;
	if (prev.length !== next.length) return true;
	for (let i = 0; i < prev.length; i += 1) {
		if (!Object.is(prev[i], next[i])) return true;
	}
	return false;
}

function createHookRunner<P, R>(
	renderFn: (props: P) => R,
	contextValue?: unknown,
) {
	const slots: HookSlot[] = [];
	let currentIndex = 0;
	let lastResult!: R;
	let lastProps!: P;
	let rerenderQueued = false;

	const internals = Reflect.get(
		React,
		"__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
	) as { H: unknown };

	const nextSlot = (): HookSlot => {
		const idx = currentIndex;
		currentIndex += 1;
		let slot = slots[idx];
		if (!slot) {
			slot = {};
			slots[idx] = slot;
		}
		return slot;
	};

	const dispatcher = {
		useState: (initial: unknown) => {
			const slot = nextSlot();
			if (!("state" in slot)) {
				slot.state =
					typeof initial === "function"
						? (initial as () => unknown)()
						: initial;
			}
			const setState = (next: unknown) => {
				const resolved =
					typeof next === "function"
						? (next as (prev: unknown) => unknown)(slot.state)
						: next;
				if (!Object.is(slot.state, resolved)) {
					slot.state = resolved;
					rerenderQueued = true;
				}
			};
			return [slot.state, setState];
		},
		useRef: (initial: unknown) => {
			const slot = nextSlot();
			if (!slot.ref) {
				slot.ref = { current: initial };
			}
			return slot.ref;
		},
		useMemo: (factory: () => unknown, deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.memo || depsChanged(slot.memo.deps, deps)) {
				slot.memo = { value: factory(), deps };
			}
			return slot.memo.value;
		},
		useCallback: (fn: unknown, deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.memo || depsChanged(slot.memo.deps, deps)) {
				slot.memo = { value: fn, deps };
			}
			return slot.memo.value;
		},
		useEffect: (
			create: () => void | (() => void),
			deps: readonly unknown[] | undefined,
		) => {
			const slot = nextSlot();
			if (!slot.effect) {
				slot.effect = { create, deps, dirty: true };
			} else if (depsChanged(slot.effect.deps, deps)) {
				slot.effect.create = create;
				slot.effect.deps = deps;
				slot.effect.dirty = true;
			}
		},
		useContext: (ctx: React.Context<unknown>) =>
			contextValue !== undefined && ctx === AppLogicProvider
				? contextValue
				: contextValue !== undefined
					? contextValue
					: Reflect.get(ctx, "_currentValue"),
		useSyncExternalStore: <T,>(
			_subscribe: (onStoreChange: () => void) => () => void,
			getSnapshot: () => T,
		): T => getSnapshot(),
		useDebugValue: () => {},
	};

	const renderOnce = (props: P): R => {
		lastProps = props;
		const prevH = internals.H;
		internals.H = dispatcher;
		try {
			currentIndex = 0;
			rerenderQueued = false;
			lastResult = renderFn(props);
		} finally {
			internals.H = prevH;
		}
		for (const slot of slots) {
			if (slot.effect && slot.effect.dirty) {
				slot.effect.dirty = false;
				if (typeof slot.effect.cleanup === "function") {
					slot.effect.cleanup();
				}
				slot.effect.cleanup = slot.effect.create();
			}
		}
		return lastResult;
	};

	const render = (props: P): R => {
		let result = renderOnce(props);
		let guard = 0;
		while (rerenderQueued && guard < 10) {
			guard += 1;
			result = renderOnce(lastProps);
		}
		return result;
	};

	const unmount = (): void => {
		for (const slot of slots) {
			if (slot.effect && typeof slot.effect.cleanup === "function") {
				slot.effect.cleanup();
				slot.effect.cleanup = undefined;
			}
		}
	};

	return { render, unmount, getResult: () => lastResult };
}

function captureToasts(): {
	readonly toasts: Array<{ text: string; type: string }>;
	readonly dispose: () => void;
} {
	const toasts: Array<{ text: string; type: string }> = [];
	const dispose = onClinicEvent("toast:show", (detail) => {
		if (
			detail &&
			typeof detail === "object" &&
			"text" in detail &&
			typeof detail.text === "string"
		) {
			const type =
				"type" in detail && typeof detail.type === "string"
					? detail.type
					: "info";
			toasts.push({ text: detail.text, type });
		}
	});
	return { toasts, dispose };
}

function makeFakeWindowEventTarget(): {
	readonly target: EventTarget;
	readonly restore: () => void;
} {
	const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const target = new EventTarget();
	const fakeWindow = {
		addEventListener: target.addEventListener.bind(target),
		removeEventListener: target.removeEventListener.bind(target),
		dispatchEvent: target.dispatchEvent.bind(target),
		localStorage: globalThis.localStorage,
		location: {
			protocol: "http:",
			host: "127.0.0.1:5173",
			hostname: "127.0.0.1",
			port: "5173",
			pathname: "/",
			search: "",
			hash: "",
		},
	};
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: fakeWindow,
	});
	return {
		target,
		restore: () => {
			if (prevWindow) {
				Object.defineProperty(globalThis, "window", prevWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		},
	};
}

describe("Batch30: Settings Pricelist 503 Honesty & App Hydration Org-Switch Lock", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
		globalCircuitBreaker.reset();
		safeLocalStorageRemoveItem("dente_organization_id");
		safeLocalStorageRemoveItem("dente_clinic_token");
		safeLocalStorageRemoveItem("dente_staff_token");
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
		globalCircuitBreaker.reset();
		safeLocalStorageRemoveItem("dente_organization_id");
		safeLocalStorageRemoveItem("dente_clinic_token");
		safeLocalStorageRemoveItem("dente_staff_token");
	});

	it("P1-A1: 503 on POST /api/pricelist/seed-standard-catalog stops immediately (0 client POST loop, 0 success toast)", async () => {
		const toastCapture = captureToasts();
		const prevFetch = globalThis.fetch;
		const calls: string[] = [];
		let createCalls = 0;

		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			calls.push(url);
			return new Response(
				JSON.stringify({ error: "ServiceCatalogStorageDisabled" }),
				{ status: 503, headers: { "Content-Type": "application/json" } },
			);
		};

		const appCtx = createTestAppContext({
			dashboard: createTestDashboard({ serviceCatalog: [] }),
		});
		const runner = createHookRunner(
			() =>
				useSettingsPricesLogic({
					createServiceCatalogItem: async () => {
						createCalls += 1;
						return { id: `created-${createCalls}`, title: "Услуга" };
					},
				}),
			appCtx,
		);

		try {
			const prices = runner.render(undefined);
			await prices.handleSeedStandardCatalog(false);

			assert.deepEqual(calls, ["/api/pricelist/seed-standard-catalog"]);
			assert.equal(createCalls, 0, "Must NEVER run 31-request client POST loop on HTTP 503");
			assert.equal(
				toastCapture.toasts.some((t) => t.type === "success"),
				false,
				"Must NEVER show green success toast when server returned 503",
			);
			assert.equal(toastCapture.toasts.length, 1);
			assert.equal(toastCapture.toasts[0]?.type, "error");
			assert.match(toastCapture.toasts[0]?.text ?? "", /прейскурант не изменён/i);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			toastCapture.dispose();
		}
	});

	it("P1-A2: 404 on seed-standard-catalog falls back to seed-baseline-804n, and 500 on fallback surfaces honest error", async () => {
		const toastCapture = captureToasts();
		const prevFetch = globalThis.fetch;
		const calls: string[] = [];
		let createCalls = 0;

		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			calls.push(url);
			if (url === "/api/pricelist/seed-standard-catalog") {
				return new Response(JSON.stringify({ error: "NotFound" }), {
					status: 404,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({ error: "PricelistSeedBaselineError", message: "Сбой базы данных прейскуранта" }),
				{ status: 500, headers: { "Content-Type": "application/json" } },
			);
		};

		const appCtx = createTestAppContext({
			dashboard: createTestDashboard({ serviceCatalog: [] }),
		});
		const runner = createHookRunner(
			() =>
				useSettingsPricesLogic({
					createServiceCatalogItem: async () => {
						createCalls += 1;
						return { id: "should-not-run", title: "Услуга" };
					},
				}),
			appCtx,
		);

		try {
			const prices = runner.render(undefined);
			await prices.handleSeedStandardCatalog(false);

			assert.deepEqual(calls, [
				"/api/pricelist/seed-standard-catalog",
				"/api/pricelist/seed-baseline-804n",
			]);
			assert.equal(createCalls, 0);
			assert.equal(toastCapture.toasts.length, 1);
			assert.equal(toastCapture.toasts[0]?.type, "error");
			assert.equal(toastCapture.toasts.some((t) => t.type === "success"), false);
			assert.match(toastCapture.toasts[0]?.text ?? "", /Сбой базы данных прейскуранта/);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			toastCapture.dispose();
		}
	});

	it("P1-A3: 200 OK without numeric createdCount does NOT fabricate '30' and honestly reports refresh", async () => {
		const toastCapture = captureToasts();
		const prevFetch = globalThis.fetch;
		let refreshCalls = 0;

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ success: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const appCtx = createTestAppContext({
			dashboard: createTestDashboard({ serviceCatalog: [] }),
			refreshDashboard: async () => {
				refreshCalls += 1;
			},
		});
		const runner = createHookRunner(() => useSettingsPricesLogic(), appCtx);

		try {
			const prices = runner.render(undefined);
			await prices.handleSeedStandardCatalog(false);

			assert.equal(refreshCalls, 1);
			assert.equal(toastCapture.toasts.length, 1);
			assert.equal(toastCapture.toasts[0]?.type, "success");
			assert.equal(
				toastCapture.toasts[0]?.text.includes("30"),
				false,
				"Must NOT fabricate hardcoded count 30 when createdCount is missing",
			);
			assert.match(toastCapture.toasts[0]?.text ?? "", /обновлён/i);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			toastCapture.dispose();
		}
	});

	it("P1-A4: 403 and network error on seed-standard-catalog return honest errors with 0 client loop", async () => {
		const toastCapture = captureToasts();
		const prevFetch = globalThis.fetch;
		let createCalls = 0;
		const appCtx = createTestAppContext({
			dashboard: createTestDashboard({ serviceCatalog: [] }),
		});
		const runner = createHookRunner(
			() =>
				useSettingsPricesLogic({
					createServiceCatalogItem: async () => {
						createCalls += 1;
						return { id: "never" };
					},
				}),
			appCtx,
		);

		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "Forbidden" }), {
					status: 403,
					headers: { "Content-Type": "application/json" },
				});
			await runner.render(undefined).handleSeedStandardCatalog(false);

			globalThis.fetch = async () => {
				throw new TypeError("Network unreachable");
			};
			await runner.render(undefined).handleSeedStandardCatalog(false);

			assert.equal(createCalls, 0);
			assert.equal(toastCapture.toasts.length, 2);
			assert.equal(toastCapture.toasts[0]?.type, "error");
			assert.match(toastCapture.toasts[0]?.text ?? "", /Недостаточно прав/i);
			assert.equal(toastCapture.toasts[1]?.type, "error");
			assert.match(toastCapture.toasts[1]?.text ?? "", /не удалось связаться с сервером/i);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			toastCapture.dispose();
		}
	});

	it("P1-A5: syncPricelistItemsToCatalog never fabricates synced-* IDs and reports partial failures accurately", async () => {
		const createdPayloads: CatalogMutationPayload[] = [];
		const updatedIds: string[] = [];

		const result = await syncPricelistItemsToCatalog({
			items: [
				{ code: "A01.07.001", title: "Осмотр", basePriceRub: 1500 },
				{ code: "A16.07.002", title: "Пломба", basePriceRub: 4500 },
				{ code: "A16.07.002", title: "Пломба", basePriceRub: 4700 },
				{ code: "A16.07.051", title: "Гигиена", basePriceRub: 5000 },
			],
			existingServices: [] as ServiceCatalogItem[],
			createServiceCatalogItem: async (payload) => {
				createdPayloads.push(payload);
				if (payload.code === "A01.07.001") {
					return { id: "real-srv-1", title: payload.title };
				}
				if (payload.code === "A16.07.002") {
					return null; // Simulate silent null failure from compatibility adapter
				}
				throw new Error("503 backend unavailable");
			},
			updateServiceCatalogItem: async (id) => {
				updatedIds.push(id);
				return { id, title: "updated" };
			},
		});

		assert.equal(result.saved, 1);
		assert.equal(result.failed, 3);
		assert.equal(result.failedItems.length, 3);
		assert.equal(
			updatedIds.some((id) => id.startsWith("synced-")),
			false,
			"Failed create must NEVER cache synthetic synced-* ID",
		);
		assert.equal(
			updatedIds.length,
			0,
			"Duplicate row after failed create must retry create instead of updating fake synced-* ID",
		);
		assert.equal(createdPayloads.length, 4);

		// Also verify handleSaveCatalog throws on partial failure instead of pretending 100% success
		const appCtx = createTestAppContext({
			dashboard: createTestDashboard({ serviceCatalog: [] }),
		});
		const runner = createHookRunner(
			() =>
				useSettingsPricesLogic({
					createServiceCatalogItem: async (payload) => {
						if (payload.code === "A01.07.001") {
							return { id: "real-srv-ok", title: payload.title };
						}
						return null;
					},
				}),
			appCtx,
		);
		try {
			await assert.rejects(
				() =>
					runner.render(undefined).handleSaveCatalog([
						{ code: "A01.07.001", title: "Осмотр", basePriceRub: 1500 },
						{ code: "A16.07.051", title: "Гигиена", basePriceRub: 5000 },
					]),
				/Сохранено услуг: 1, не удалось: 1/,
			);
		} finally {
			runner.unmount();
		}
	});

	it("P1-B1: pure boot hydration predicates reset ONLY on real orgId change, NEVER on 503/429 under same orgId", () => {
		const orgA = "11111111-1111-7111-8111-111111111111";
		const orgB = "22222222-2222-7222-8222-222222222222";

		// Unscoped -> orgA with auth token resets lock once
		assert.equal(
			shouldResetInitialHydrationAttempt({
				attemptedOrgId: UNSCOPED_OFFLINE_ORG_SCOPE,
				currentOrgId: orgA,
				dashboardOrgId: "",
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
			}),
			true,
		);
		// Same orgA (e.g. after 503/429) NEVER resets lock
		assert.equal(
			shouldResetInitialHydrationAttempt({
				attemptedOrgId: orgA,
				currentOrgId: orgA,
				dashboardOrgId: "",
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
			}),
			false,
		);
		// Already retried for orgA NEVER loops
		assert.equal(
			shouldResetInitialHydrationAttempt({
				attemptedOrgId: UNSCOPED_OFFLINE_ORG_SCOPE,
				currentOrgId: orgA,
				dashboardOrgId: "",
				hasAuthToken: true,
				alreadyRetriedForOrg: true,
			}),
			false,
		);
		// No auth token NEVER resets
		assert.equal(
			shouldResetInitialHydrationAttempt({
				attemptedOrgId: UNSCOPED_OFFLINE_ORG_SCOPE,
				currentOrgId: orgA,
				dashboardOrgId: "",
				hasAuthToken: false,
				alreadyRetriedForOrg: false,
			}),
			false,
		);
		// Dashboard already belongs to orgB -> no reset needed
		assert.equal(
			shouldResetInitialHydrationAttempt({
				attemptedOrgId: orgA,
				currentOrgId: orgB,
				dashboardOrgId: orgB,
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
			}),
			false,
		);
		// Restart guard blocks unmounted / not-in-flight / same-org / cap reached
		assert.equal(
			shouldRestartAbortedDashboardLoad({
				prevOrgId: UNSCOPED_OFFLINE_ORG_SCOPE,
				nextOrgId: orgA,
				wasInFlight: true,
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
				isUnmounted: false,
				autoRestartCount: 0,
			}),
			true,
		);
		assert.equal(
			shouldRestartAbortedDashboardLoad({
				prevOrgId: UNSCOPED_OFFLINE_ORG_SCOPE,
				nextOrgId: orgA,
				wasInFlight: false,
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
				isUnmounted: false,
				autoRestartCount: 0,
			}),
			false,
		);
		assert.equal(
			shouldRestartAbortedDashboardLoad({
				prevOrgId: orgA,
				nextOrgId: orgA,
				wasInFlight: true,
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
				isUnmounted: false,
				autoRestartCount: 0,
			}),
			false,
		);
		assert.equal(
			shouldRestartAbortedDashboardLoad({
				prevOrgId: orgA,
				nextOrgId: orgB,
				wasInFlight: true,
				hasAuthToken: true,
				alreadyRetriedForOrg: false,
				isUnmounted: false,
				autoRestartCount: 3,
			}),
			false,
		);
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: true,
				staffAuthed: true,
				hasDashboard: false,
				hasAttempted: false,
				hasAuthToken: true,
			}),
			true,
		);
	});

	it("P1-B2: useDashboardLoaderLogic restarts aborted boot load when orgId changes mid-flight, and NEVER retry-storms on 503 under same orgId", async () => {
		const fakeWin = makeFakeWindowEventTarget();
		const prevFetch = globalThis.fetch;
		const orgA = "33333333-3333-7333-8333-333333333333";
		safeLocalStorageSetItem("dente_clinic_token", "real-clinic-token", true);
		safeLocalStorageSetItem("dente_staff_token", "real-staff-token", true);

		const seenSignals: AbortSignal[] = [];
		const loadedDashboards: Array<Dashboard | null> = [];
		let fetchCallCount = 0;
		let firstFetchStarted!: () => void;
		const firstStartedPromise = new Promise<void>((resolve) => {
			firstFetchStarted = resolve;
		});

		globalThis.fetch = async (_input, init) => {
			fetchCallCount += 1;
			const callNum = fetchCallCount;
			if (init?.signal) seenSignals.push(init.signal);
			if (callNum === 1) {
				firstFetchStarted();
				return await new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						const err = new Error("Aborted");
						err.name = "AbortError";
						reject(err);
					});
				});
			}
			const dash = createTestDashboard({
				clinicName: "Клиника Новая",
				clinicSettings: {
					...createTestDashboard().clinicSettings,
					profile: {
						...createTestDashboard().clinicSettings.profile,
						organizationId: orgA,
					},
				},
			});
			return new Response(JSON.stringify(dash), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const runner = createHookRunner(() =>
			useDashboardLoaderLogic({
				authRef: { current: { denteClinicalReadHeaders: () => ({}) } },
				setDashboard: (d) => loadedDashboards.push(d),
				setAccessUnlockRequired: () => {},
				setAccessUnlockMessage: () => {},
				showToast: () => {},
				setError: () => {},
				loadPersistenceHealthRef: { current: undefined },
				refreshSpeechRuntimeRef: { current: undefined },
			}),
		);

		try {
			const { hydrateInitialDashboard } = runner.render(undefined);
			const firstPromise = hydrateInitialDashboard({ isBootHydration: true });
			await firstStartedPromise;

			// orgId arrives mid-flight and fires dente:auth-updated
			safeLocalStorageSetItem("dente_organization_id", orgA, true);
			fakeWin.target.dispatchEvent(new Event("dente:auth-updated"));

			await firstPromise;
			await new Promise((r) => setTimeout(r, 25));

			assert.equal(seenSignals[0]?.aborted, true, "First unscoped request must be aborted on orgId change");
			assert.equal(fetchCallCount, 2, "Aborted boot load MUST auto-restart exactly once for new orgId");
			assert.equal(loadedDashboards.length, 1, "New orgId dashboard must hydrate cleanly (no eternal loadingShift!)");
			assert.equal(loadedDashboards[0]?.clinicSettings.profile.organizationId, orgA);

			// Now simulate 503 with same orgId + repeated auth-updated event -> MUST NOT storm!
			fetchCallCount = 0;
			globalThis.fetch = async () => {
				fetchCallCount += 1;
				return new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			};
			// Manual retry (without isBootHydration) still runs once
			await runner.render(undefined).hydrateInitialDashboard();
			// Automatic boot hydration and same-org auth-updated MUST NOT fire again
			await runner.render(undefined).hydrateInitialDashboard({ isBootHydration: true });
			fakeWin.target.dispatchEvent(new Event("dente:auth-updated"));
			await new Promise((r) => setTimeout(r, 25));
			assert.equal(
				fetchCallCount,
				1,
				"503 followed by boot hydration & dente:auth-updated with same orgId must NOT trigger retry storm",
			);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			fakeWin.restore();
		}
	});

	it("P1-B3: org-switch auto-restart allows manual retry on 503 while blocking duplicate automatic isBootHydration", async () => {
		const fakeWin = makeFakeWindowEventTarget();
		const prevFetch = globalThis.fetch;
		const orgA = "44444444-4444-7444-8444-444444444444";
		safeLocalStorageSetItem("dente_clinic_token", "real-clinic-token", true);
		safeLocalStorageSetItem("dente_staff_token", "real-staff-token", true);

		let calls = 0;
		let firstStarted!: () => void;
		const firstStartedPromise = new Promise<void>((resolve) => {
			firstStarted = resolve;
		});

		globalThis.fetch = async (_input, init) => {
			calls += 1;
			if (calls === 1) {
				firstStarted();
				return await new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						const err = new Error("Aborted");
						err.name = "AbortError";
						reject(err);
					});
				});
			}
			return new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		};

		let lastError = "";
		let fallbackDashboardCount = 0;
		const runner = createHookRunner(() =>
			useDashboardLoaderLogic({
				authRef: { current: { denteClinicalReadHeaders: () => ({}) } },
				setDashboard: () => {
					fallbackDashboardCount += 1;
				},
				setAccessUnlockRequired: () => {},
				setAccessUnlockMessage: () => {},
				showToast: () => {},
				setError: (e) => {
					lastError = e;
				},
				loadPersistenceHealthRef: { current: undefined },
				refreshSpeechRuntimeRef: { current: undefined },
			}),
		);

		try {
			const { hydrateInitialDashboard } = runner.render(undefined);
			const p1 = hydrateInitialDashboard({ isBootHydration: true });
			await firstStartedPromise;
			safeLocalStorageSetItem("dente_organization_id", orgA, true);
			fakeWin.target.dispatchEvent(new Event("dente:auth-updated"));
			await p1;
			for (let i = 0; i < 40 && !lastError && fallbackDashboardCount === 0; i += 1) {
				await new Promise((r) => setTimeout(r, 10));
			}

			assert.equal(calls, 2, "Should fire initial unscoped load + 1 auto-restart for orgA");
			assert.equal(
				fallbackDashboardCount,
				1,
				"With known real orgA in localStorage and no cache, 503 enters real offline fallback without demo leak",
			);
			assert.equal(lastError, "");

			// Duplicate automatic boot hydration for same orgA must be deduped (0 extra 503 calls!)
			await runner.render(undefined).hydrateInitialDashboard({ isBootHydration: true });
			assert.equal(calls, 2);

			// Explicit manual retry must run
			await runner.render(undefined).hydrateInitialDashboard();
			assert.equal(calls, 3);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			fakeWin.restore();
		}
	});
});
