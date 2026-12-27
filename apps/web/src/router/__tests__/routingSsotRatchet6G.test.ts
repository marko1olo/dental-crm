/**
 * apps/web/src/router/__tests__/routingSsotRatchet6G.test.ts
 *
 * Wave W69 / S2-01 — 6Г Behavioral Suite & Железный храповик единой маршрутизации:
 * (a) 100% согласованность `routeResolver.ts` <-> `routeUtils.ts` на канонических и алиас-маршрутах
 * (b) Поведенческие инварианты `hashRouteBus.ts` (1 ref-counted listener, 0 утечек, Back/Forward, query preservation)
 * (c) Монотонный храповик на сырые `window.addEventListener("hashchange", ...)` вне `apps/web/src/router/` (= 0)
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	__resetClinicHashRouteBusForTests,
	buildAppViewHashUrl,
	getClinicHashRouteSnapshot,
	getClinicHashRouteSubscriberCount,
	navigateClinicHash,
	subscribeClinicHashRoute,
	type ClinicHashRouteSnapshot,
} from "../hashRouteBus.js";
import {
	parseTopLevelSurface,
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
} from "../routeResolver.js";
import {
	resolveSettingsRouteFromHash,
	settingsTabFromHash,
	viewFromHash,
	type AppView,
} from "../../utils/routeUtils.js";
import {
	analyzeSourceForRoutingBypasses,
	scanRawHashchangeListeners,
} from "./routingRatchetScanner.js";

interface MockBrowserHarness {
	readonly location: {
		pathname: string;
		search: string;
		hash: string;
	};
	readonly history: readonly string[];
	readonly listenerCounts: {
		hashchangeAdded: number;
		hashchangeRemoved: number;
		popstateAdded: number;
		popstateRemoved: number;
		activeHashchange: number;
		activePopstate: number;
	};
	readonly triggerHashChange: (nextHash: string, nextSearch?: string) => void;
	readonly goBack: () => void;
	readonly goForward: () => void;
	readonly restore: () => void;
}

function installMockBrowser(initialUrl = "http://127.0.0.1:5173/#shift"): MockBrowserHarness {
	const parsed = new URL(initialUrl);
	const listeners: Record<string, Set<() => void>> = {
		hashchange: new Set(),
		popstate: new Set(),
	};
	const listenerCounts = {
		hashchangeAdded: 0,
		hashchangeRemoved: 0,
		popstateAdded: 0,
		popstateRemoved: 0,
		activeHashchange: 0,
		activePopstate: 0,
	};

	const historyStack: string[] = [`${parsed.pathname}${parsed.search}${parsed.hash}`];
	let historyIndex = 0;

	let currentPathname = parsed.pathname;
	let currentSearch = parsed.search;
	let currentHash = parsed.hash;

	const emit = (type: "hashchange" | "popstate") => {
		for (const fn of Array.from(listeners[type] ?? [])) {
			fn();
		}
	};

	const location = {
		get pathname() {
			return currentPathname;
		},
		set pathname(val: string) {
			currentPathname = val;
		},
		get search() {
			return currentSearch;
		},
		set search(val: string) {
			currentSearch = val;
		},
		get hash() {
			return currentHash;
		},
		set hash(val: string) {
			const normalized = val ? (val.startsWith("#") ? val : `#${val}`) : "";
			if (normalized === currentHash) return;
			currentHash = normalized;
			historyStack.splice(historyIndex + 1);
			historyStack.push(`${currentPathname}${currentSearch}${currentHash}`);
			historyIndex = historyStack.length - 1;
			emit("hashchange");
		},
	};

	const mockWindow = {
		location,
		history: {
			replaceState: (_state: unknown, _title: unknown, nextUrl: string | URL) => {
				const resolved = new URL(String(nextUrl), "http://127.0.0.1:5173");
				currentPathname = resolved.pathname;
				currentSearch = resolved.search;
				currentHash = resolved.hash;
				historyStack[historyIndex] = `${currentPathname}${currentSearch}${currentHash}`;
			},
		},
		addEventListener: (type: string, fn: () => void) => {
			if (!listeners[type]) listeners[type] = new Set();
			if (!listeners[type].has(fn)) {
				listeners[type].add(fn);
				if (type === "hashchange") {
					listenerCounts.hashchangeAdded += 1;
					listenerCounts.activeHashchange = listeners[type].size;
				} else if (type === "popstate") {
					listenerCounts.popstateAdded += 1;
					listenerCounts.activePopstate = listeners[type].size;
				}
			}
		},
		removeEventListener: (type: string, fn: () => void) => {
			const bucket = listeners[type];
			if (!bucket || !bucket.has(fn)) return;
			bucket.delete(fn);
			if (type === "hashchange") {
				listenerCounts.hashchangeRemoved += 1;
				listenerCounts.activeHashchange = bucket.size;
			} else if (type === "popstate") {
				listenerCounts.popstateRemoved += 1;
				listenerCounts.activePopstate = bucket.size;
			}
		},
	};

	const globalSlot = globalThis as { window?: unknown };
	const prevWindow = globalSlot.window;
	globalSlot.window = mockWindow;

	const applyHistoryEntry = (entry: string) => {
		const resolved = new URL(entry, "http://127.0.0.1:5173");
		currentPathname = resolved.pathname;
		currentSearch = resolved.search;
		currentHash = resolved.hash;
		emit("popstate");
	};

	return {
		location,
		get history() {
			return [...historyStack];
		},
		listenerCounts,
		triggerHashChange: (nextHash: string, nextSearch?: string) => {
			if (nextSearch !== undefined) {
				currentSearch = nextSearch;
			}
			location.hash = nextHash;
		},
		goBack: () => {
			if (historyIndex <= 0) return;
			historyIndex -= 1;
			const target = historyStack[historyIndex];
			if (target !== undefined) applyHistoryEntry(target);
		},
		goForward: () => {
			if (historyIndex >= historyStack.length - 1) return;
			historyIndex += 1;
			const target = historyStack[historyIndex];
			if (target !== undefined) applyHistoryEntry(target);
		},
		restore: () => {
			__resetClinicHashRouteBusForTests();
			if (prevWindow === undefined) {
				delete globalSlot.window;
			} else {
				globalSlot.window = prevWindow;
			}
		},
	};
}

const MAX_RAW_HASHCHANGE_FILES_OUTSIDE_ROUTER = 0;
const MAX_RAW_ONHASHCHANGE_FILES_OUTSIDE_ROUTER = 0;
const MAX_RAW_LOCATION_HASH_ASSIGN_FILES_OUTSIDE_ROUTER = 0;

const MIGRATED_HOT_HASH_WRITE_FILES = [
	"appModules/AppNavigationShell.tsx",
	"app/orchestratorModules/orchestratorShared.tsx",
	"components/analytics/chairScheduleDrilldown.ts",
	"components/appLayout/AppTopBar.tsx",
	"components/copilot/CopilotGlobalHost.tsx",
	"components/leads/LeadFormModal.tsx",
	"components/schedule/appointmentCardActions/visitSyncHelper.ts",
	"components/schedule/appointmentCardModules/AppointmentCardContainer.tsx",
	"components/schedule/appointmentCardModules/appointmentCheckoutHelper.ts",
	"components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetActions.tsx",
	"components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudClinicalActions.tsx",
	"components/visit/CitoEmergencyIntakeModal.tsx",
	"components/visit/completedServices/index.tsx",
	"components/visit/emkTab/VisitEmkCompletionSection.tsx",
	"components/visit/view/VisitTabContent.tsx",
	"components/visit/view/VisitViewMobileLayout.tsx",
	"components/visit/view/viewStateModules/useVisitBillingState.ts",
	"hooks/appLogic/useModalController.ts",
	"lib/chairsideSessionBarrier.ts",
	"pages/coordinator/pipeline/PipelineCardItem.tsx",
	"ShiftView.tsx",
	"shiftViewModules/ShiftDesktopCockpitGrid.tsx",
	"views/financeView/modalModules/FinanceModalsHost.tsx",
	"views/settingsView/useSettingsViewLogic.ts",
	"workspaceShellModules/topBarModules/WorkspacePerspectiveSwitcher.tsx",
	"workspaceShellModules/topBarModules/WorkspaceTopBarCommandHub.tsx",
] as const;

const MIGRATED_CORE_FILES = [
	"App.tsx",
	"MarketingView.tsx",
	"ScannerView.tsx",
	"app/ModalOrchestrator.tsx",
	"components/Omnibar.tsx",
	"components/auth/AuthHub.tsx",
	"components/communications/communicationsViewModules/useCommunicationsNavigation.ts",
	"components/copilot/host/useCopilotGlobalEvents.ts",
	"components/patients/patientsViewModules/usePatientsRouteAndEvents.ts",
	"components/sanpin/registers/useSanpinRegistersLogic.ts",
	"components/schedule/scheduleViewModules/controller/useScheduleModalStates.ts",
	"components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx",
	"components/visit/view/useVisitViewState.ts",
	"features/settings-onboarding/shell/SettingsWorkspaceShell.tsx",
	"hooks/appLogic/appLogicModules/useAppNavigationSync.ts",
	"hooks/domains/useNavigationRouter.ts",
	"pages/analyticsDashboard/AnalyticsDashboardView.tsx",
	"shiftViewModules/useShiftViewController.ts",
	"views/financeView/hooks/useFinanceModalsNavigation.ts",
	"views/financeView/hooks/useFinancePendingCheckoutAndPayment.ts",
	"views/financeView/useFinanceView.ts",
] as const;

afterEach(() => {
	__resetClinicHashRouteBusForTests();
});

describe("W69 / S2-01 (a): 100% согласованность routeResolver.ts <-> routeUtils.ts (0 split-brain)", () => {
	const parityCases: ReadonlyArray<{
		readonly hash: string;
		readonly expectedView: AppView;
		readonly expectedSubTab?: string | undefined;
		readonly expectedEntityId?: string | undefined;
	}> = [
		{ hash: "#scanner", expectedView: "scanner", expectedSubTab: "sterilization" },
		{ hash: "#sanpin", expectedView: "scanner" },
		{ hash: "#sterilization", expectedView: "scanner" },
		{ hash: "#autoclave", expectedView: "scanner" },
		{ hash: "#imaging", expectedView: "imaging" },
		{ hash: "#radiology", expectedView: "imaging" },
		{ hash: "#ct", expectedView: "imaging" },
		{ hash: "#cbct", expectedView: "imaging" },
		{ hash: "#warehouse", expectedView: "inventory" },
		{ hash: "#inventory", expectedView: "inventory" },
		{ hash: "#stock", expectedView: "inventory" },
		{ hash: "#mdlp", expectedView: "inventory", expectedSubTab: "mdlp" },
		{ hash: "#marketing", expectedView: "marketing", expectedSubTab: "marketing_view" },
		{ hash: "#marketing?subTab=romi", expectedView: "marketing", expectedSubTab: "marketing_view" },
		{ hash: "#analytics", expectedView: "analytics" },
		{ hash: "#analytics/marketing", expectedView: "analytics", expectedSubTab: "marketing" },
		{ hash: "#campaigns", expectedView: "analytics", expectedSubTab: "marketing" },
		{ hash: "#romi", expectedView: "analytics", expectedSubTab: "romi" },
		{ hash: "#cohorts", expectedView: "analytics", expectedSubTab: "cohorts" },
		{ hash: "#cmo", expectedView: "analytics" },
		{ hash: "#settings?subTab=clinic", expectedView: "settings", expectedSubTab: "clinic" },
		{ hash: "#settings?subTab=access", expectedView: "settings", expectedSubTab: "access" },
		{ hash: "#settings/access", expectedView: "settings", expectedSubTab: "access" },
		{ hash: "#/settings/hardware", expectedView: "settings", expectedSubTab: "hardware" },
		{ hash: "#pricelist", expectedView: "settings" },
		{ hash: "#patients?patientId=pat-42", expectedView: "patients", expectedEntityId: "pat-42" },
		{ hash: "#/patients/pat-AbC-99", expectedView: "patients", expectedEntityId: "pat-AbC-99" },
		{
			hash: "#visit?patientId=pat-7&subTab=emk",
			expectedView: "visit",
			expectedEntityId: "pat-7",
			expectedSubTab: "emk",
		},
		{ hash: "#visits", expectedView: "visit" },
		{ hash: "#emk", expectedView: "visit" },
		{ hash: "#ortho", expectedView: "visit" },
		{ hash: "#treatment-plans", expectedView: "pipeline" },
		{ hash: "#treatment_plans", expectedView: "pipeline" },
		{ hash: "#pipeline", expectedView: "pipeline" },
		{ hash: "#finance", expectedView: "finance" },
		{ hash: "#cashbox", expectedView: "finance" },
		{ hash: "#payroll", expectedView: "finance" },
		{ hash: "#reports", expectedView: "finance" },
		{ hash: "#lab", expectedView: "lab" },
		{ hash: "#lab-orders", expectedView: "lab" },
		{ hash: "#documents", expectedView: "documents" },
		{ hash: "#communications", expectedView: "communications" },
		{ hash: "#telephony", expectedView: "communications" },
		{ hash: "#recalls", expectedView: "communications" },
		{ hash: "#leads", expectedView: "leads" },
		{ hash: "#schedule", expectedView: "schedule" },
		{ hash: "#calendar", expectedView: "schedule" },
		{ hash: "#shift", expectedView: "shift" },
		{ hash: "#queue", expectedView: "shift" },
		{ hash: "", expectedView: "shift" },
	];

	it("viewFromHash и resolveClinicRoute -> resolvedClinicRouteToAppView дают 100% идентичный результат на всех 50 маршрутах", () => {
		for (const tc of parityCases) {
			const resolved = resolveClinicRoute("", tc.hash);
			const fromResolver = resolvedClinicRouteToAppView(resolved);
			const fromUtils = viewFromHash(tc.hash);

			assert.equal(
				fromResolver,
				tc.expectedView,
				`routeResolver неверно разрешил «${tc.hash}»: получено ${fromResolver}, ожидалось ${tc.expectedView}`,
			);
			assert.equal(
				fromUtils,
				fromResolver,
				`Split-brain между routeUtils.viewFromHash (${fromUtils}) и routeResolver (${fromResolver}) для «${tc.hash}»`,
			);
			if (tc.expectedSubTab !== undefined) {
				assert.equal(
					resolved.subTab,
					tc.expectedSubTab,
					`subTab для «${tc.hash}» не совпал`,
				);
			}
			if (tc.expectedEntityId !== undefined) {
				assert.equal(
					resolved.entityId,
					tc.expectedEntityId,
					`entityId/patientId для «${tc.hash}» потерялся`,
				);
			}
		}
	});

	it("resolveSettingsRouteFromHash и settingsTabFromHash понимают ?subTab= и #settings/it-admin без отката на clinic", () => {
		assert.equal(resolveSettingsRouteFromHash("#settings?subTab=clinic").section, "clinic");
		assert.equal(resolveSettingsRouteFromHash("#settings?subTab=access").section, "team");
		assert.equal(resolveSettingsRouteFromHash("#settings?subTab=access").subTab, "access");
		assert.equal(settingsTabFromHash("#settings?subTab=access"), "access");
		assert.equal(settingsTabFromHash("#settings?subTab=hardware"), "hardware");
		assert.equal(resolveSettingsRouteFromHash("#settings/it-admin").section, "it_admin");
		assert.equal(settingsTabFromHash("#settings/it-admin"), resolveSettingsRouteFromHash("#settings/it-admin").legacyTab);
		assert.equal(settingsTabFromHash("#settings/backup"), resolveSettingsRouteFromHash("#settings/backup").legacyTab);
		assert.equal(settingsTabFromHash("#settings/diagnostics"), resolveSettingsRouteFromHash("#settings/diagnostics").legacyTab);
		assert.equal(settingsTabFromHash("#settings/messengers"), "telegram");
		assert.equal(settingsTabFromHash("#settings/unknown-broken-tab"), "clinic");
		assert.equal(resolveSettingsRouteFromHash("#pricelist").section, "clinical");
		assert.equal(settingsTabFromHash("#pricelist"), "prices");
	});

	it("публичный портал пациента и aux_display не ломаются и изолированы от clinic_workspace", () => {
		const portalCabinet = parseTopLevelSurface({
			pathname: "/",
			search: "",
			hash: "#/portal/cabinet/org-demo-1",
		});
		assert.equal(portalCabinet.surface, "public_portal");

		const portalBooking = parseTopLevelSurface({
			pathname: "/booking/smile-pro",
			search: "",
			hash: "",
		});
		assert.equal(portalBooking.surface, "public_portal");

		const consentSign = parseTopLevelSurface({
			pathname: "/consent-sign/token-xyz",
			search: "",
			hash: "",
		});
		assert.equal(consentSign.surface, "public_portal");

		const kiosk = parseTopLevelSurface({
			pathname: "/kiosk",
			search: "",
			hash: "",
		});
		assert.equal(kiosk.surface, "aux_display");
	});

	it("битый или некорректно закодированный hash не роняет разбор в исключение", () => {
		for (const malformed of [
			"#%E0%A4%A",
			"#patients/%zz?patientId=%E0%A4%A",
			"#///?=&=&&",
			"#settings/%zz?focus=%E0%A4%A",
		]) {
			const resolved = resolveClinicRoute("", malformed);
			const appView = viewFromHash(malformed);
			assert.equal(appView, resolvedClinicRouteToAppView(resolved));
			assert.ok(appView.length > 0);
		}
	});
});

describe("W69 / S2-01 (b): hashRouteBus SSOT — 1 ref-counted listener, 0 утечек, query preservation и Back/Forward", () => {
	it("держит ровно 1 глобальный hashchange/popstate listener для N подписчиков и полностью снимает при unmount", () => {
		const browser = installMockBrowser("http://127.0.0.1:5173/#shift");
		try {
			const received: string[] = [];
			const unsubs: Array<() => void> = [];

			for (let i = 0; i < 5; i += 1) {
				unsubs.push(
					subscribeClinicHashRoute((snap) => {
						received.push(`${i}:${snap.appView}`);
					}),
				);
			}

			assert.equal(getClinicHashRouteSubscriberCount(), 5);
			assert.equal(browser.listenerCounts.hashchangeAdded, 1);
			assert.equal(browser.listenerCounts.popstateAdded, 1);
			assert.equal(browser.listenerCounts.activeHashchange, 1);
			assert.equal(browser.listenerCounts.activePopstate, 1);

			navigateClinicHash({ view: "patients", patientId: "pat-100" });
			assert.equal(received.length, 5);
			assert.equal(received[0], "0:patients");

			// Отписываем первых 4 — глобальный listener всё ещё один
			for (let i = 0; i < 4; i += 1) {
				unsubs[i]?.();
			}
			assert.equal(getClinicHashRouteSubscriberCount(), 1);
			assert.equal(browser.listenerCounts.activeHashchange, 1);
			assert.equal(browser.listenerCounts.activePopstate, 1);

			// Отписываем последнего (и повторно вызываем unsubscribe для проверки idempotency)
			unsubs[4]?.();
			unsubs[4]?.();
			assert.equal(getClinicHashRouteSubscriberCount(), 0);
			assert.equal(browser.listenerCounts.activeHashchange, 0);
			assert.equal(browser.listenerCounts.activePopstate, 0);
			assert.equal(browser.listenerCounts.hashchangeRemoved, 1);
			assert.equal(browser.listenerCounts.popstateRemoved, 1);
		} finally {
			browser.restore();
		}
	});

	it("изолирует исключение в одном подписчике и гарантирует доставку события остальным", () => {
		const browser = installMockBrowser("http://127.0.0.1:5173/#shift");
		try {
			const seenByHealthy: AppView[] = [];
			const unsubBad = subscribeClinicHashRoute(() => {
				throw new Error("Simulated broken subscriber");
			});
			const unsubGood = subscribeClinicHashRoute((snap) => {
				seenByHealthy.push(snap.appView);
			});

			navigateClinicHash({ view: "marketing" });
			assert.deepEqual(seenByHealthy, ["marketing"]);

			unsubBad();
			unsubGood();
		} finally {
			browser.restore();
		}
	});

	it("сохраняет patientId, subTab, tab, visitId, mode, demo через кодирование -> навигацию -> Back/Forward", () => {
		const browser = installMockBrowser("http://127.0.0.1:5173/#shift");
		try {
			const snapshots: ClinicHashRouteSnapshot[] = [];
			const unsub = subscribeClinicHashRoute((snap) => {
				snapshots.push(snap);
			});

			// Шаг 1: карточка пациента с параметрами
			const h1 = navigateClinicHash({
				view: "patients",
				patientId: "pat-777",
				visitId: "vis-55",
				mode: "chairside",
				demo: "1",
			});
			assert.equal(h1, "#patients?patientId=pat-777&visitId=vis-55&mode=chairside&demo=1");

			// Шаг 2: переход в приём с preserveParams — patientId/visitId/mode/demo сохраняются + добавляется subTab и tab
			const h2 = navigateClinicHash({
				view: "visit",
				subTab: "emk",
				tab: "formula",
				preserveParams: true,
			});
			assert.equal(
				h2,
				"#visit?patientId=pat-777&visitId=vis-55&mode=chairside&demo=1&subTab=emk&tab=formula",
			);

			const currentSnap = getClinicHashRouteSnapshot();
			assert.equal(currentSnap.appView, "visit");
			assert.equal(currentSnap.route.entityId, "pat-777");
			assert.equal(currentSnap.route.subTab, "emk");
			assert.equal(currentSnap.params.get("visitId"), "vis-55");
			assert.equal(currentSnap.params.get("tab"), "formula");
			assert.equal(currentSnap.params.get("mode"), "chairside");
			assert.equal(currentSnap.params.get("demo"), "1");

			// Шаг 3: переход в маркетинг
			navigateClinicHash({ view: "marketing", subTab: "romi" });
			assert.equal(snapshots[snapshots.length - 1]?.appView, "marketing");

			// Шаг 4: Back -> возвращаемся на #visit с сохранёнными параметрами
			browser.goBack();
			const afterBack1 = snapshots[snapshots.length - 1];
			assert.equal(afterBack1?.appView, "visit");
			assert.equal(afterBack1?.route.entityId, "pat-777");
			assert.equal(afterBack1?.route.subTab, "emk");
			assert.equal(afterBack1?.params.get("visitId"), "vis-55");

			// Шаг 5: Back -> возвращаемся на #patients
			browser.goBack();
			const afterBack2 = snapshots[snapshots.length - 1];
			assert.equal(afterBack2?.appView, "patients");
			assert.equal(afterBack2?.route.entityId, "pat-777");

			// Шаг 6: Forward -> снова #visit
			browser.goForward();
			const afterForward = snapshots[snapshots.length - 1];
			assert.equal(afterForward?.appView, "visit");
			assert.equal(afterForward?.route.subTab, "emk");

			// Шаг 7: replace: true обновляет hash без добавления лишней записи в историю и оповещает шину
			const historyLenBeforeReplace = browser.history.length;
			navigateClinicHash(
				{ view: "settings", subTab: "access", focus: "security.rbac" },
				{ replace: true },
			);
			assert.equal(browser.history.length, historyLenBeforeReplace);
			assert.equal(snapshots[snapshots.length - 1]?.appView, "settings");
			assert.equal(snapshots[snapshots.length - 1]?.route.subTab, "access");
			assert.equal(snapshots[snapshots.length - 1]?.params.get("focus"), "security.rbac");

			unsub();
		} finally {
			browser.restore();
		}
	});

	it("buildAppViewHashUrl корректно строит URL для настроек, стерилизации, маркетинга и сохраняет параметры", () => {
		assert.equal(
			buildAppViewHashUrl({ view: "settings", subTab: "clinic" }),
			"#settings/clinic",
		);
		assert.equal(
			buildAppViewHashUrl({ view: "scanner", tab: "docs" }),
			"#scanner?tab=docs",
		);
		assert.equal(
			buildAppViewHashUrl({ view: "marketing", subTab: "romi" }),
			"#marketing?subTab=romi",
		);
		assert.equal(
			buildAppViewHashUrl(
				{ view: "finance", preserveParams: true },
				"#patients?patientId=pat-9&demo=1&subTab=card",
			),
			"#finance?patientId=pat-9&demo=1",
		);
		// Явный subTab: "" сбрасывает прежний subTab, но сохраняет patientId (не слипается со старой вкладкой).
		assert.equal(
			buildAppViewHashUrl(
				{ view: "marketing", subTab: "", preserveParams: true },
				"#marketing?patientId=pat-77&subTab=romi",
			),
			"#marketing?patientId=pat-77",
		);
		assert.equal(
			buildAppViewHashUrl(
				{ view: "marketing", subTab: "analytics", preserveParams: true },
				"#marketing?patientId=pat-77&subTab=romi",
			),
			"#marketing?patientId=pat-77&subTab=analytics",
		);
	});
});

describe("W69 / S2-01 (c): Железный монотонный храповик обходов hashRouteBus", () => {
	it("analyzeSourceForRoutingBypasses ловит все 5 видов обхода и игнорирует ===, комментарии, строки, regex и JSX", () => {
		const positive = analyzeSourceForRoutingBypasses(
			[
				'window.location.hash = "#a";',
				'globalThis.location.hash = "#b";',
				'self.location.hash = "#c";',
				'location.hash = "#d";',
				'win.location.hash = "#e";',
				'location["hash"] = "#f";',
				'location.hash += "&x=1";',
				'onhashchange = handler;',
				'window.onhashchange = handler;',
				'globalThis.onhashchange = handler;',
				'self.onhashchange = handler;',
				'window.addEventListener("hashchange", fn);',
				"self.addEventListener('hashchange', fn);",
				"globalThis.addEventListener(`hashchange`, fn);",
				'window["addEventListener"]("hashchange", fn);',
			].join("\n"),
			"bypass.ts",
		);
		assert.equal(positive.locationHashAssignCount, 7);
		assert.equal(positive.onhashchangeAssignCount, 4);
		assert.equal(positive.hashchangeListenerCount, 4);

		const negative = analyzeSourceForRoutingBypasses(
			[
				'// window.location.hash = "#commented"',
				'/* self.onhashchange = fn; addEventListener("hashchange", fn); */',
				'const a = window.location.hash === "#same";',
				'const b = location.hash == "#same";',
				'const c = location.hash !== "#diff";',
				'const d = location.hash != "#diff";',
				'const e = "window.location.hash = \'str\'";',
				"const f = `globalThis.onhashchange = fn; addEventListener('hashchange', fn)`;",
				'const obj = { onhashchange: () => {} };',
				'type T = { onhashchange?: () => void };',
				'const re = /location\\.hash = \'x\'/;',
				'const jsx = <div>It\'s a test</div>;',
				'window.addEventListener("click", fn);',
				'window.addEventListener("popstate", fn);',
			].join("\n"),
			"clean.tsx",
		);
		assert.deepEqual(negative, {
			hashchangeListenerCount: 0,
			onhashchangeAssignCount: 0,
			locationHashAssignCount: 0,
		});

		// Регрессия: апостроф внутри regex-литерала (как в ClinicDiagnosticsPanel.tsx) не должен скрывать присваивание ниже.
		const afterRegex = analyzeSourceForRoutingBypasses(
			[
				"const re = /Диагностика\\s+'[^']+'\\s+зафиксирована/i;",
				'window.location.hash = "#settings/clinic";',
			].join("\n"),
			"regex-then-assign.tsx",
		);
		assert.equal(afterRegex.locationHashAssignCount, 1);
	});

	it(`число файлов с сырым addEventListener('hashchange') вне apps/web/src/router/ строго <= ${MAX_RAW_HASHCHANGE_FILES_OUTSIDE_ROUTER} (было 21 -> 13 -> 4 -> 0)`, () => {
		const scan = scanRawHashchangeListeners();

		assert.equal(
			scan.totalOutsideRouter <= MAX_RAW_HASHCHANGE_FILES_OUTSIDE_ROUTER,
			true,
			[
				`ПРЕВЫШЕН ХРАПОВИК МАРШРУТИЗАЦИИ: найдено ${scan.totalOutsideRouter} файлов с сырым addEventListener("hashchange") вне apps/web/src/router/ (потолок <= ${MAX_RAW_HASHCHANGE_FILES_OUTSIDE_ROUTER}).`,
				"НЕ плодите прямые window.addEventListener('hashchange', ...) — используйте единую шину subscribeClinicHashRoute из apps/web/src/router/hashRouteBus.ts!",
				`Текущие файлы:\n  - ${scan.filesOutsideRouter.join("\n  - ")}`,
			].join("\n"),
		);

		assert.equal(
			scan.totalRawOnhashchangeOutsideRouter <= MAX_RAW_ONHASHCHANGE_FILES_OUTSIDE_ROUTER,
			true,
			[
				`ПРЕВЫШЕН ХРАПОВИК onhashchange: найдено ${scan.totalRawOnhashchangeOutsideRouter} файлов (потолок <= ${MAX_RAW_ONHASHCHANGE_FILES_OUTSIDE_ROUTER}).`,
				`Текущие файлы:\n  - ${scan.filesWithRawOnhashchangeOutsideRouter.join("\n  - ")}`,
			].join("\n"),
		);

		assert.equal(
			scan.totalRawLocationHashAssignOutsideRouter <= MAX_RAW_LOCATION_HASH_ASSIGN_FILES_OUTSIDE_ROUTER,
			true,
			[
				`ПРЕВЫШЕН ХРАПОВИК прямых location.hash =: найдено ${scan.totalRawLocationHashAssignOutsideRouter} файлов (потолок <= ${MAX_RAW_LOCATION_HASH_ASSIGN_FILES_OUTSIDE_ROUTER}).`,
				"Используйте navigateClinicHash из apps/web/src/router/hashRouteBus.ts!",
			].join("\n"),
		);

		for (const coreFile of MIGRATED_CORE_FILES) {
			assert.equal(
				scan.filesOutsideRouter.includes(coreFile),
				false,
				`Файл костяка «${coreFile}» вернул сырой addEventListener("hashchange") — используйте subscribeClinicHashRoute из apps/web/src/router/hashRouteBus.ts!`,
			);
		}

		assert.deepEqual(
			scan.routerFilesWithHashchange,
			["router/hashRouteBus.ts"],
			"Внутри apps/web/src/router/ глобальный hashchange-слушатель обязан жить строго в одном файле router/hashRouteBus.ts",
		);
		assert.equal(
			scan.routerHashchangeCallCount,
			1,
			"В router/hashRouteBus.ts должен быть ровно 1 глобальный window.addEventListener('hashchange', ...)",
		);
		assert.equal(
			scan.filesWithRawLocationHashAssignOutsideRouter.includes("shiftViewModules/useShiftViewController.ts"),
			false,
			"shiftViewModules/useShiftViewController.ts должен навигировать через navigateClinicHash",
		);
		assert.equal(
			scan.filesWithRawLocationHashAssignOutsideRouter.includes("views/financeView/useFinanceView.ts"),
			false,
			"views/financeView/useFinanceView.ts должен навигировать через navigateClinicHash",
		);
		for (const migratedFile of MIGRATED_HOT_HASH_WRITE_FILES) {
			assert.equal(
				scan.filesWithRawLocationHashAssignOutsideRouter.includes(migratedFile),
				false,
				`Горячий экран «${migratedFile}» вернул прямое присваивание location.hash = — используйте navigateClinicHash!`,
			);
		}
		assert.equal(
			scan.routerFilesWithRawLocationHashAssign.includes("router/hashRouteBus.ts"),
			true,
			"Сканер обязан видеть единственный канонический write в router/hashRouteBus.ts (win.location.hash = nextHash)",
		);
	});

	it("D-14: navigateClinicHash с preserveParams сохраняет patientId и demo=true на переходах AppTopBar/HUD/MobileTabBar и не ломает viewFromHash('#schedule?patientId=...')", () => {
		const browser = installMockBrowser("http://127.0.0.1:5173/#patients?patientId=pat-42&demo=true");
		try {
			// 1. HUD клинический переход: анамнез (ранее битый #health-anamnesis)
			const anamnesisHash = navigateClinicHash({
				view: "visit",
				subTab: "anamnesis",
				patientId: "pat-42",
				preserveParams: true,
			});
			assert.equal(viewFromHash(anamnesisHash), "visit");
			assert.ok(anamnesisHash.includes("subTab=anamnesis"), `Ожидался subTab=anamnesis, получено: ${anamnesisHash}`);
			assert.ok(anamnesisHash.includes("patientId=pat-42"), `Потерялся patientId: ${anamnesisHash}`);
			assert.ok(anamnesisHash.includes("demo=true"), `Потерялся demo=true: ${anamnesisHash}`);

			// 2. Переход в расписание (AppTopBar / AppMobileTabBar) с сохранением контекста
			const scheduleHash = navigateClinicHash({
				view: "schedule",
				preserveParams: true,
			});
			assert.equal(viewFromHash(scheduleHash), "schedule");
			assert.ok(scheduleHash.includes("patientId=pat-42"), `Потерялся patientId при переходе в schedule: ${scheduleHash}`);
			assert.ok(scheduleHash.includes("demo=true"), `Потерялся demo=true при переходе в schedule: ${scheduleHash}`);
			assert.notEqual(
				scheduleHash,
				"#schedule",
				"Хэш с сохранёнными параметрами не равен голому '#schedule' — проверка AppTopBar обязана использовать viewFromHash",
			);
		} finally {
			browser.restore();
		}
	});
});
