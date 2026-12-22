/**
 * domainStoresZeroRerender6G.test.tsx — Честный 6Г-тест изоляции 5 Zustand v5 сторов (Wave W22).
 *
 * Доказывает:
 * 1. Тосты, WS heartbeat тики и Outbox count в `useRealtimeSyncAndToastStore`
 *    вызывают **0 уведомлений** подписчиков `useClinicShellStore`,
 *    `useActivePatientWorkspaceStore`, `useScheduleSurfaceStore` и `useClinicalDialogsStore`.
 * 2. Изоляцию `useScheduleSurfaceStore` (смена даты/фильтров = 0 уведомлений сайдбара/модалок/ЭМК).
 * 3. `Max Modal Depth = 1` и строгий LIFO `Escape` (`popTopOverlay`) в `useClinicalDialogsStore`.
 * 4. Интеграцию `useActivePatientWorkspaceStore` с `ChairsideSessionBarrier` (152-ФЗ).
 * 5. Защиту от утечек на 12ч смене (`toastQueue <= 20`) и стабильность пустых снимков Zustand v5.
 * 6. Реальный SSR-рендер `TopBarContinuitySection` и `GlobalToast` напрямую из `useRealtimeSyncAndToastStore`
 *    + 16 сеттеров `appLogicLegacyBridge`.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../../testCssStub.mjs";
import { GlobalToastView } from "../../components/GlobalToast";
import { TopBarContinuitySection } from "../../components/appLayout/topBarModules/TopBarContinuitySection";
import { buildLegacyAppStoreBindings } from "../../hooks/appLogic/appLogicModules/compatibility/appLogicLegacyBridge";
import {
	hasDirtyVisitDraft,
	resetRoleScopedClientState,
} from "../../lib/chairsideSessionBarrier";
import { useAppStore } from "../appStore";
import { usePatientStore } from "../patientStore";
import { useThemeStore } from "../themeStore";
import {
	disposeDomainStoresBridgeForTests,
	ensureDomainStoresBridgeInitialized,
} from "../domainStoresBridge";
import {
	EMPTY_TEETH_FDI,
	useActivePatientWorkspaceStore,
} from "../useActivePatientWorkspaceStore";
import { useClinicShellStore } from "../useClinicShellStore";
import {
	EMPTY_DIALOG_BACK_STACK,
	useClinicalDialogsStore,
} from "../useClinicalDialogsStore";
import {
	EMPTY_TOAST_QUEUE,
	useRealtimeSyncAndToastStore,
} from "../useRealtimeSyncAndToastStore";
import {
	EMPTY_SCHEDULE_FILTER_IDS,
	useScheduleSurfaceStore,
} from "../useScheduleSurfaceStore";

describe("Wave W22 — 5 Isolated Zustand v5 Domain Stores & Zero Re-Render Proofs (6G)", () => {
	beforeEach(() => {
		disposeDomainStoresBridgeForTests();
		useClinicShellStore.setState({
			currentView: "schedule",
			settingsTab: "clinic",
			selectedWorkspaceRole: "doctor",
			activeBranchId: null,
			sidebarCollapsed: false,
			lowSpecMode: false,
			defaultClinicNoticeHidden: false,
			isTabletHandoffOpen: false,
		});
		useActivePatientWorkspaceStore.getState().clearForSessionBarrier();
		useClinicalDialogsStore.getState().closeAllDialogs();
		useRealtimeSyncAndToastStore.setState({
			isOnline: true,
			wsConnectionState: "connected",
			wsTickSequence: 0,
			lastWsHeartbeatAtMs: null,
			pendingOutboxCount: 0,
			pendingVisitSaveCount: 0,
			pendingSpeechChunkCount: 0,
			isSyncingOutbox: false,
			isPendingVisitSyncing: false,
			browserContinuityCritical: false,
			lastSyncAtIso: null,
			lastSyncError: null,
			globalError: null,
			uiPreferencesSyncError: null,
			activeToast: null,
			toastQueue: EMPTY_TOAST_QUEUE,
		});
		useScheduleSurfaceStore.getState().resetFilters();
	});

	afterEach(() => {
		disposeDomainStoresBridgeForTests();
		useRealtimeSyncAndToastStore.getState().clearToasts();
	});

	it("1. ZUSTAND STORE ISOLATION PROOF: toast & WS sync storms in useRealtimeSyncAndToastStore cause 0 subscriber emissions in ClinicShell, ActivePatient, ScheduleSurface, and ClinicalDialogs", () => {
		const counts = {
			shell: 0,
			patient: 0,
			schedule: 0,
			dialogs: 0,
			realtime: 0,
		};

		const unsubs = [
			useClinicShellStore.subscribe(() => {
				counts.shell += 1;
			}),
			useActivePatientWorkspaceStore.subscribe(() => {
				counts.patient += 1;
			}),
			useScheduleSurfaceStore.subscribe(() => {
				counts.schedule += 1;
			}),
			useClinicalDialogsStore.subscribe(() => {
				counts.dialogs += 1;
			}),
			useRealtimeSyncAndToastStore.subscribe(() => {
				counts.realtime += 1;
			}),
		];

		try {
			// Trigger 25 high-frequency toast + WS heartbeat + outbox mutations
			const syncStore = useRealtimeSyncAndToastStore.getState();
			for (let i = 1; i <= 10; i += 1) {
				syncStore.pushToast({ type: "info", text: `Синхронизация #${i}` });
				syncStore.recordWsHeartbeat(1_700_000_000_000 + i * 1000);
			}
			syncStore.setPendingOutboxCount(4);
			syncStore.setIsOnline(false);
			syncStore.setIsOnline(true);
			syncStore.setIsSyncingOutbox(true);
			syncStore.setIsSyncingOutbox(false);

			assert.equal(counts.shell, 0, "ClinicShell must have 0 subscriber updates on toast/WS ticks");
			assert.equal(counts.patient, 0, "ActivePatient must have 0 subscriber updates on toast/WS ticks");
			assert.equal(counts.schedule, 0, "ScheduleSurface must have 0 subscriber updates on toast/WS ticks");
			assert.equal(counts.dialogs, 0, "ClinicalDialogs must have 0 subscriber updates on toast/WS ticks");
			assert.ok(counts.realtime >= 20, "RealtimeSync store must notify its subscribers");
			assert.equal(useRealtimeSyncAndToastStore.getState().activeToast?.text, "Синхронизация #10");
			assert.equal(useRealtimeSyncAndToastStore.getState().pendingOutboxCount, 4);
			assert.equal(useRealtimeSyncAndToastStore.getState().wsTickSequence, 10);

			// Schedule filter storm -> ONLY ScheduleSurface emits!
			const realtimeBeforeSchedule = counts.realtime;
			const sched = useScheduleSurfaceStore.getState();
			sched.setSelectedDateYmd("2026-12-20");
			sched.setViewMode("week");
			sched.toggleDoctorFilter("doc-ivanov");
			sched.toggleCabinetFilter("cab-2");

			assert.equal(counts.shell, 0, "Schedule mutations must cause 0 ClinicShell updates");
			assert.equal(counts.patient, 0, "Schedule mutations must cause 0 ActivePatient updates");
			assert.equal(counts.dialogs, 0, "Schedule mutations must cause 0 ClinicalDialogs updates");
			assert.equal(counts.realtime, realtimeBeforeSchedule, "Schedule mutations must cause 0 RealtimeSync updates");
			assert.equal(counts.schedule, 4);
			assert.equal(useScheduleSurfaceStore.getState().selectedDateYmd, "2026-12-20");
			assert.equal(useScheduleSurfaceStore.getState().viewMode, "week");
			assert.deepEqual(useScheduleSurfaceStore.getState().selectedDoctorIds, ["doc-ivanov"]);

			// Patient mutation -> ONLY ActivePatient emits!
			const pat = useActivePatientWorkspaceStore.getState();
			pat.setActivePatientId("pat-42");
			pat.setVisitDraftDirty(true);
			pat.toggleToothFdi("36");

			assert.equal(counts.patient, 3, "ActivePatient must emit on patient workspace change");
			assert.equal(counts.shell, 0, "Patient mutation must cause 0 ClinicShell updates");
			assert.equal(counts.schedule, 4, "Patient mutation must cause 0 ScheduleSurface updates");
			assert.equal(counts.dialogs, 0, "Patient mutation must cause 0 ClinicalDialogs updates");
			assert.equal(useActivePatientWorkspaceStore.getState().activePatientId, "pat-42");
			assert.equal(useActivePatientWorkspaceStore.getState().isVisitDraftDirty, true);
			assert.deepEqual(useActivePatientWorkspaceStore.getState().selectedTeethFdi, ["36"]);

			// Shell mutation -> ONLY ClinicShell emits!
			const shell = useClinicShellStore.getState();
			shell.toggleSidebarCollapsed();
			shell.setActiveBranchId("branch-msk-1");
			assert.equal(counts.shell, 2, "ClinicShell must emit on sidebar/branch change");
			assert.equal(counts.patient, 3, "Shell mutation must cause 0 ActivePatient updates");
			assert.equal(counts.schedule, 4, "Shell mutation must cause 0 ScheduleSurface updates");
			assert.equal(useClinicShellStore.getState().sidebarCollapsed, true);
			assert.equal(useClinicShellStore.getState().activeBranchId, "branch-msk-1");
		} finally {
			for (const unsub of unsubs) unsub();
		}
	});

	it("2. Enforces Max Modal Depth = 1 and deterministic LIFO Esc stack in useClinicalDialogsStore", () => {
		const dialogs = useClinicalDialogsStore.getState();

		dialogs.openDialog("patient_card", { boundPatientId: "pat-1" });
		dialogs.openDialog("consents", { pushBack: true, boundPatientId: "pat-1" });
		dialogs.setOmnibarOpen(true);

		assert.equal(useClinicalDialogsStore.getState().activeDialog?.id, "consents");
		assert.equal(useClinicalDialogsStore.getState().dialogBackStack.length, 1);
		assert.equal(useClinicalDialogsStore.getState().isOmnibarOpen, true);

		// Esc #1 -> closes ONLY Omnibar (LIFO top layer)
		assert.equal(useClinicalDialogsStore.getState().popTopOverlay(), true);
		assert.equal(useClinicalDialogsStore.getState().isOmnibarOpen, false);
		assert.equal(useClinicalDialogsStore.getState().activeDialog?.id, "consents");

		// Esc #2 -> pops consents back to patient_card & bumps draftResetNonce
		const nonceBefore = useClinicalDialogsStore.getState().draftResetNonce;
		assert.equal(useClinicalDialogsStore.getState().popTopOverlay(), true);
		assert.equal(useClinicalDialogsStore.getState().activeDialog?.id, "patient_card");
		assert.equal(useClinicalDialogsStore.getState().dialogBackStack.length, 0);
		assert.equal(useClinicalDialogsStore.getState().draftResetNonce, nonceBefore + 1);

		// Esc #3 -> closes patient_card completely
		assert.equal(useClinicalDialogsStore.getState().popTopOverlay(), true);
		assert.equal(useClinicalDialogsStore.getState().activeDialog, null);
		assert.equal(useClinicalDialogsStore.getState().draftResetNonce, nonceBefore + 2);

		// Esc #4 -> nothing left to close
		assert.equal(useClinicalDialogsStore.getState().popTopOverlay(), false);

		// Non-Esc-closable dialog must refuse Esc dismissal
		dialogs.openDialog("mandatory_pin_lock", { canCloseOnEsc: false });
		assert.equal(useClinicalDialogsStore.getState().popTopOverlay(), false);
		assert.equal(useClinicalDialogsStore.getState().activeDialog?.id, "mandatory_pin_lock");
	});

	it("3. ChairsideSessionBarrier detects dirty draft from useActivePatientWorkspaceStore and atomically wipes all 5 stores", async () => {
		useClinicShellStore.getState().setCurrentView("analytics");
		useClinicShellStore.getState().setSelectedWorkspaceRole("owner");
		useActivePatientWorkspaceStore.getState().setActivePatientId("pat-vip-77");
		useActivePatientWorkspaceStore.getState().setActiveVisitId("visit-77");
		useActivePatientWorkspaceStore.getState().setVisitDraftDirty(true);
		useActivePatientWorkspaceStore.getState().toggleToothFdi("46");
		useClinicalDialogsStore.getState().openDialog("finance_pnl");
		useScheduleSurfaceStore.getState().toggleDoctorFilter("doc-owner");

		assert.equal(hasDirtyVisitDraft(), true, "ChairsideSessionBarrier must detect dirty visit draft from new store");

		const res = await resetRoleScopedClientState({
			nextRole: "assistant",
			currentHash: "#analytics",
			navigate: () => {},
		});

		assert.equal(res.redirected, true);
		assert.equal(res.resolvedView, "schedule");
		assert.equal(useActivePatientWorkspaceStore.getState().activePatientId, null);
		assert.equal(useActivePatientWorkspaceStore.getState().activeVisitId, null);
		assert.equal(useActivePatientWorkspaceStore.getState().isVisitDraftDirty, false);
		assert.equal(useActivePatientWorkspaceStore.getState().selectedTeethFdi, EMPTY_TEETH_FDI);
		assert.equal(useClinicalDialogsStore.getState().activeDialog, null);
		assert.equal(useScheduleSurfaceStore.getState().selectedDoctorIds, EMPTY_SCHEDULE_FILTER_IDS);
		assert.equal(useClinicShellStore.getState().currentView, "schedule");
		assert.equal(useClinicShellStore.getState().selectedWorkspaceRole, "assistant");
	});

	it("4. Enforces bounded toast queue (<= 20) for 12-hour shifts and referentially stable empty snapshots (Zustand v5)", () => {
		const sync = useRealtimeSyncAndToastStore.getState();
		for (let i = 0; i < 60; i += 1) {
			sync.pushToast({ type: "success", text: `Сохранено #${i}` });
		}
		assert.equal(useRealtimeSyncAndToastStore.getState().toastQueue.length, 20);
		assert.equal(useRealtimeSyncAndToastStore.getState().activeToast?.text, "Сохранено #59");

		sync.clearToasts();
		assert.equal(
			Object.is(useRealtimeSyncAndToastStore.getState().toastQueue, EMPTY_TOAST_QUEUE),
			true,
		);
		assert.equal(
			Object.is(useActivePatientWorkspaceStore.getState().selectedTeethFdi, EMPTY_TEETH_FDI),
			true,
		);
		assert.equal(
			Object.is(useClinicalDialogsStore.getState().dialogBackStack, EMPTY_DIALOG_BACK_STACK),
			true,
		);
		assert.equal(
			Object.is(useScheduleSurfaceStore.getState().selectedDoctorIds, EMPTY_SCHEDULE_FILTER_IDS),
			true,
		);
	});

	it("5. Renders real GlobalToast and TopBarContinuitySection directly from useRealtimeSyncAndToastStore with 0 Shell updates", () => {
		let shellUpdates = 0;
		const unsubShell = useClinicShellStore.subscribe(() => {
			shellUpdates += 1;
		});

		try {
			useRealtimeSyncAndToastStore.getState().setPendingOutboxCount(3);
			useRealtimeSyncAndToastStore.getState().pushToast({
				type: "success",
				text: "Карта пациента сохранена",
			});

			assert.equal(shellUpdates, 0, "GlobalToast + TopBarContinuitySection updates must cause 0 Shell updates");

			const syncSnapshot = useRealtimeSyncAndToastStore.getState();
			const html = renderToStaticMarkup(
				<div>
					<TopBarContinuitySection
						isOnline={syncSnapshot.isOnline}
						pendingMutationCount={syncSnapshot.pendingOutboxCount}
					/>
					<GlobalToastView toast={syncSnapshot.activeToast} />
				</div>,
			);
			assert.ok(html.includes("В очереди: 3"));
			assert.ok(html.includes("Карта пациента сохранена"));
		} finally {
			unsubShell();
		}
	});

	it("6. Bidirectional bridge syncs legacy AppStore <-> 5 stores while isolating toast/WS ticks from AppStore", () => {
		ensureDomainStoresBridgeInitialized();
		let appStoreUpdates = 0;
		const unsubApp = useAppStore.subscribe(() => {
			appStoreUpdates += 1;
		});

		try {
			// Toast & WS ticks MUST NOT touch useAppStore!
			useRealtimeSyncAndToastStore.getState().pushToast({ type: "info", text: "Isolated toast" });
			useRealtimeSyncAndToastStore.getState().recordWsHeartbeat(1_700_000_000_000);
			useRealtimeSyncAndToastStore.getState().setPendingOutboxCount(5);
			assert.equal(appStoreUpdates, 0, "Toast/WS/outbox ticks must NOT propagate into monolithic useAppStore");

			// Navigation change in ClinicShellStore DOES sync to legacy useAppStore
			useClinicShellStore.getState().setCurrentView("patients");
			assert.equal(useAppStore.getState().currentView, "patients");

			// Legacy AppStore view update DOES sync to ClinicShellStore
			useAppStore.getState().setCurrentView("finance");
			assert.equal(useClinicShellStore.getState().currentView, "finance");
		} finally {
			unsubApp();
		}
	});

	it("7. Boy-Scout regression proof: buildLegacyAppStoreBindings exposes working setters (not values) for all 16 rule/recognition/pricelist setters", () => {
		const bindings = buildLegacyAppStoreBindings(useAppStore.getState());
		const setterNames = [
			"setNewRuleAction",
			"setNewRuleBlockedServiceId",
			"setNewRuleCategory",
			"setNewRuleCompletedServiceId",
			"setNewRuleOwnerRole",
			"setNewRuleRequiredServiceId",
			"setNewRuleSeverity",
			"setNewRuleSpecialty",
			"setNewRuleTitle",
			"setNewRuleTriggerServiceId",
			"setNewRuleWarningText",
			"setNewRulePatientText",
			"setRecognitionJob",
			"setRecognitionText",
			"setReleaseProtectionNote",
			"setUsePricelistAi",
		] as const;

		for (const name of setterNames) {
			assert.equal(typeof bindings[name], "function", `${name} must be a callable setter function`);
		}

		const setTitle = bindings.setNewRuleTitle;
		assert.equal(typeof setTitle, "function");
		if (typeof setTitle === "function") {
			setTitle("Контроль снимка перед удалением");
		}
		assert.equal(useAppStore.getState().newRuleTitle, "Контроль снимка перед удалением");

		const setRecText = bindings.setRecognitionText;
		assert.equal(typeof setRecText, "function");
		if (typeof setRecText === "function") {
			setRecText("Зуб 36 глубокий кариес");
		}
		assert.equal(useAppStore.getState().recognitionText, "Зуб 36 глубокий кариес");
	});

	it("8. D-08 SSOT proof: setThemeMode('dark') causes 0 ClinicShell/AppStore emissions, and setSelectedPatientId('pat-1') fires 1 PatientStore notification with 0 cyclic re-writes", () => {
		usePatientStore.getState().setSelectedPatientId(null);
		useActivePatientWorkspaceStore.getState().clearForSessionBarrier();
		useThemeStore.getState().setThemeMode("light");
		ensureDomainStoresBridgeInitialized();

		let shellCalls = 0;
		let appCalls = 0;
		let patientStoreCalls = 0;
		let workspaceCalls = 0;

		const unsubs = [
			useClinicShellStore.subscribe(() => {
				shellCalls += 1;
			}),
			useAppStore.subscribe(() => {
				appCalls += 1;
			}),
			usePatientStore.subscribe(() => {
				patientStoreCalls += 1;
			}),
			useActivePatientWorkspaceStore.subscribe(() => {
				workspaceCalls += 1;
			}),
		];

		try {
			// Theme SSOT = useThemeStore: switching theme must NOT emit to ClinicShell or AppStore
			useThemeStore.getState().setThemeMode("dark");
			assert.equal(useThemeStore.getState().themeMode, "dark");
			assert.equal(shellCalls, 0, "setThemeMode('dark') must cause 0 useClinicShellStore subscriber calls");
			assert.equal(appCalls, 0, "setThemeMode('dark') must cause 0 useAppStore subscriber calls");

			// Patient SSOT = usePatientStore: 1 notification in PatientStore, 1 one-way sync to ActivePatientWorkspace, 0 cyclic write-backs
			usePatientStore.getState().setSelectedPatientId("pat-1");
			assert.equal(usePatientStore.getState().selectedPatientId, "pat-1");
			assert.equal(useActivePatientWorkspaceStore.getState().activePatientId, "pat-1");
			assert.equal(patientStoreCalls, 1, "setSelectedPatientId('pat-1') must emit exactly 1 notification to usePatientStore");
			assert.equal(workspaceCalls, 1, "setSelectedPatientId('pat-1') must trigger exactly 1 one-way sync to useActivePatientWorkspaceStore");

			// Mutating ActivePatientWorkspaceStore directly must NOT write back to usePatientStore (no cyclic loop)
			useActivePatientWorkspaceStore.getState().setActivePatientId("pat-2");
			assert.equal(patientStoreCalls, 1, "ActivePatientWorkspaceStore must NOT cyclically write back into usePatientStore");
			assert.equal(usePatientStore.getState().selectedPatientId, "pat-1");
		} finally {
			for (const unsub of unsubs) unsub();
			useThemeStore.getState().setThemeMode("auto");
			usePatientStore.getState().setSelectedPatientId(null);
		}
	});
});
