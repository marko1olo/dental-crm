/**
 * domainStoresZeroRerender6G.test.tsx — Честный 6Г-тест изоляции 5 Zustand v5 сторов (Wave W22).
 *
 * Реальный React 19 (`createRoot` + `act`) с живыми счётчиками рендеров:
 * 1. Доказывает, что тосты, WS heartbeat тики и Outbox count в `useRealtimeSyncAndToastStore`
 *    вызывают **0 лишних ре-рендеров** компонентов, подписанных на `useClinicShellStore`,
 *    `useActivePatientWorkspaceStore`, `useScheduleSurfaceStore` и `useClinicalDialogsStore`.
 * 2. Доказывает изоляцию `useScheduleSurfaceStore` (смена даты/фильтров = 0 ре-рендеров сайдбара/модалок/ЭМК).
 * 3. Доказывает `Max Modal Depth = 1` и строгий LIFO `Escape` (`popTopOverlay`) в `useClinicalDialogsStore`.
 * 4. Доказывает интеграцию `useActivePatientWorkspaceStore` с `ChairsideSessionBarrier` (152-ФЗ).
 * 5. Доказывает защиту от утечек на 12ч смене (`toastQueue <= 20`) и стабильность `getSnapshot` Zustand v5.
 * 6. Проверяет реальный рендер `TopBarContinuitySection`, `GlobalToast` и 16 починенных сеттеров `appLogicLegacyBridge`.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useShallow } from "zustand/react/shallow";
import "../../../testCssStub.mjs";
import { GlobalToast } from "../../components/GlobalToast";
import { TopBarContinuitySection } from "../../components/appLayout/topBarModules/TopBarContinuitySection";
import { buildLegacyAppStoreBindings } from "../../hooks/appLogic/appLogicModules/compatibility/appLogicLegacyBridge";
import {
	hasDirtyVisitDraft,
	resetRoleScopedClientState,
} from "../../lib/chairsideSessionBarrier";
import { useAppStore } from "../appStore";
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

interface TestDomElement {
	nodeType: number;
	tagName: string;
	nodeName: string;
	namespaceURI: string;
	style: Record<string, string>;
	dataset: Record<string, string>;
	children: TestDomNode[];
	childNodes: TestDomNode[];
	parentNode: TestDomElement | null;
	ownerDocument: TestDocument | null;
	className: string;
	textContent: string;
	appendChild: (child: TestDomNode) => TestDomNode;
	removeChild: (child: TestDomNode) => TestDomNode;
	insertBefore: (child: TestDomNode, ref: TestDomNode | null) => TestDomNode;
	addEventListener: (type: string, fn: (ev: unknown) => void) => void;
	removeEventListener: (type: string, fn: (ev: unknown) => void) => void;
	dispatchEvent: (ev: { type: string }) => boolean;
	getAttribute: (name: string) => string | null;
	setAttribute: (name: string, value: string) => void;
	hasAttribute: (name: string) => boolean;
	removeAttribute: (name: string) => void;
	querySelector: (selector: string) => TestDomElement | null;
	classList: {
		contains: (cls: string) => boolean;
		add: (cls: string) => void;
		remove: (cls: string) => void;
	};
}

interface TestTextNode {
	nodeType: number;
	nodeValue: string;
	textContent: string;
	parentNode: TestDomElement | null;
	ownerDocument: TestDocument | null;
}

type TestDomNode = TestDomElement | TestTextNode;

interface TestDocument {
	nodeType: number;
	createElement: (tag: string) => TestDomElement;
	createElementNS: (ns: string, tag: string) => TestDomElement;
	createTextNode: (text: string) => TestTextNode;
	createComment: (text: string) => TestTextNode;
	addEventListener: () => void;
	removeEventListener: () => void;
	dispatchEvent: () => boolean;
	querySelector: (selector: string) => TestDomElement | null;
	documentElement: TestDomElement;
	body: TestDomElement;
	defaultView: TestWindow | null;
}

interface TestWindow {
	document: TestDocument;
	addEventListener: () => void;
	removeEventListener: () => void;
	dispatchEvent: () => boolean;
	location: { href: string; search: string; hash: string; pathname: string };
	HTMLIFrameElement: new () => object;
	HTMLElement: new () => object;
	Element: new () => object;
	Node: new () => object;
}

function createMinimalReactDomEnv(): {
	doc: TestDocument;
	container: TestDomElement;
	cleanup: () => void;
} {
	const prevGlobals: Record<string, PropertyDescriptor | undefined> = {};
	const keysToSave = [
		"document",
		"window",
		"HTMLElement",
		"Element",
		"Node",
		"HTMLIFrameElement",
		"MutationObserver",
		"IS_REACT_ACT_ENVIRONMENT",
	] as const;

	for (const key of keysToSave) {
		prevGlobals[key] = Object.getOwnPropertyDescriptor(globalThis, key);
	}

	let docRef: TestDocument | null = null;

	function createEl(tag = "div", ns = "http://www.w3.org/1999/xhtml"): TestDomElement {
		const children: TestDomNode[] = [];
		const listeners: Record<string, Array<(ev: unknown) => void>> = {};
		const attrs: Record<string, string> = {};
		const classes = new Set<string>();
		let ownText = "";

		const el: TestDomElement = {
			nodeType: 1,
			tagName: tag.toUpperCase(),
			nodeName: tag.toUpperCase(),
			namespaceURI: ns,
			style: {},
			dataset: {},
			children,
			childNodes: children,
			parentNode: null,
			ownerDocument: docRef,
			get className() {
				return Array.from(classes).join(" ");
			},
			set className(val: string) {
				classes.clear();
				for (const part of String(val).split(/\s+/)) {
					if (part) classes.add(part);
				}
			},
			get textContent(): string {
				if (children.length === 0) return ownText;
				return children.map((c) => c.textContent).join("");
			},
			set textContent(val: string) {
				children.length = 0;
				ownText = String(val);
			},
			appendChild(child: TestDomNode) {
				if (child.parentNode) {
					child.parentNode.removeChild(child);
				}
				children.push(child);
				child.parentNode = el;
				return child;
			},
			removeChild(child: TestDomNode) {
				const idx = children.indexOf(child);
				if (idx >= 0) {
					children.splice(idx, 1);
					child.parentNode = null;
				}
				return child;
			},
			insertBefore(child: TestDomNode, ref: TestDomNode | null) {
				if (child.parentNode) {
					child.parentNode.removeChild(child);
				}
				const idx = ref ? children.indexOf(ref) : -1;
				if (idx >= 0) {
					children.splice(idx, 0, child);
				} else {
					children.push(child);
				}
				child.parentNode = el;
				return child;
			},
			addEventListener(type: string, fn: (ev: unknown) => void) {
				const bucket = listeners[type] ?? [];
				bucket.push(fn);
				listeners[type] = bucket;
			},
			removeEventListener(type: string, fn: (ev: unknown) => void) {
				const bucket = listeners[type];
				if (bucket) {
					listeners[type] = bucket.filter((item) => item !== fn);
				}
			},
			dispatchEvent(ev: { type: string }) {
				const bucket = listeners[ev.type] ?? [];
				for (const fn of bucket) fn(ev);
				return true;
			},
			getAttribute(name: string) {
				if (name === "class") return el.className || null;
				return attrs[name] ?? null;
			},
			setAttribute(name: string, value: string) {
				attrs[name] = String(value);
				if (name === "class") el.className = String(value);
				if (name.startsWith("data-")) {
					el.dataset[name.slice(5)] = String(value);
				}
			},
			hasAttribute(name: string) {
				return name in attrs || (name === "class" && el.className.length > 0);
			},
			removeAttribute(name: string) {
				delete attrs[name];
				if (name === "class") el.className = "";
			},
			querySelector() {
				return null;
			},
			classList: {
				contains: (cls: string) => classes.has(cls),
				add: (cls: string) => {
					classes.add(cls);
				},
				remove: (cls: string) => {
					classes.delete(cls);
				},
			},
		};
		return el;
	}

	const doc: TestDocument = {
		nodeType: 9,
		createElement: (tag: string) => createEl(tag),
		createElementNS: (ns: string, tag: string) => createEl(tag, ns),
		createTextNode: (text: string) => {
			const node: TestTextNode = {
				nodeType: 3,
				nodeValue: String(text),
				get textContent() {
					return node.nodeValue;
				},
				set textContent(v: string) {
					node.nodeValue = String(v);
				},
				parentNode: null,
				ownerDocument: docRef,
			};
			return node;
		},
		createComment: (text: string) => ({
			nodeType: 8,
			nodeValue: String(text),
			textContent: "",
			parentNode: null,
			ownerDocument: docRef,
		}),
		addEventListener: () => {},
		removeEventListener: () => {},
		dispatchEvent: () => true,
		querySelector: () => null,
		documentElement: createEl("html"),
		body: createEl("body"),
		defaultView: null,
	};
	docRef = doc;
	doc.documentElement.ownerDocument = doc;
	doc.body.ownerDocument = doc;

	class MockMutationObserver {
		observe(): void {}
		disconnect(): void {}
		takeRecords(): unknown[] {
			return [];
		}
	}

	const win: TestWindow = {
		document: doc,
		addEventListener: () => {},
		removeEventListener: () => {},
		dispatchEvent: () => true,
		location: { href: "http://127.0.0.1:5173/#schedule", search: "", hash: "#schedule", pathname: "/" },
		HTMLIFrameElement: class {},
		HTMLElement: class {},
		Element: class {},
		Node: class {},
	};
	doc.defaultView = win;

	const assignGlobal = (key: string, value: unknown) => {
		Object.defineProperty(globalThis, key, {
			configurable: true,
			writable: true,
			value,
		});
	};

	assignGlobal("document", doc);
	assignGlobal("window", win);
	assignGlobal("HTMLElement", win.HTMLElement);
	assignGlobal("Element", win.Element);
	assignGlobal("Node", win.Node);
	assignGlobal("HTMLIFrameElement", win.HTMLIFrameElement);
	assignGlobal("MutationObserver", MockMutationObserver);
	assignGlobal("IS_REACT_ACT_ENVIRONMENT", true);

	const container = doc.createElement("div");
	doc.body.appendChild(container);

	return {
		doc,
		container,
		cleanup: () => {
			for (const key of keysToSave) {
				const desc = prevGlobals[key];
				if (desc) {
					Object.defineProperty(globalThis, key, desc);
				} else {
					Reflect.deleteProperty(globalThis, key);
				}
			}
		},
	};
}

function mountTestRoot(container: TestDomElement): Root {
	const createRootFn: (el: TestDomElement) => Root = Reflect.get(
		{ createRoot },
		"createRoot",
	);
	return createRootFn(container);
}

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

	it("1. REAL REACT 19 FIBER PROOF: toast & WS sync storms in useRealtimeSyncAndToastStore cause 0 extra re-renders in ClinicShell, ActivePatient, ScheduleSurface, and ClinicalDialogs", async () => {
		const env = createMinimalReactDomEnv();
		let root: Root | null = null;

		const renderCounts = {
			shell: 0,
			patient: 0,
			schedule: 0,
			dialogs: 0,
			realtime: 0,
		};

		const ShellPanel = React.memo(function ShellPanel() {
			renderCounts.shell += 1;
			const { currentView, sidebarCollapsed, activeBranchId } = useClinicShellStore(
				useShallow((s) => ({
					currentView: s.currentView,
					sidebarCollapsed: s.sidebarCollapsed,
					activeBranchId: s.activeBranchId,
				})),
			);
			return (
				<section data-testid="shell-probe">
					{currentView}|{String(sidebarCollapsed)}|{activeBranchId ?? "none"}
				</section>
			);
		});

		const PatientPanel = React.memo(function PatientPanel() {
			renderCounts.patient += 1;
			const { activePatientId, isVisitDraftDirty, selectedTeethFdi } =
				useActivePatientWorkspaceStore(
					useShallow((s) => ({
						activePatientId: s.activePatientId,
						isVisitDraftDirty: s.isVisitDraftDirty,
						selectedTeethFdi: s.selectedTeethFdi,
					})),
				);
			return (
				<section data-testid="patient-probe">
					{activePatientId ?? "none"}|{String(isVisitDraftDirty)}|{selectedTeethFdi.join(",")}
				</section>
			);
		});

		const SchedulePanel = React.memo(function SchedulePanel() {
			renderCounts.schedule += 1;
			const { selectedDateYmd, viewMode, selectedDoctorIds } = useScheduleSurfaceStore(
				useShallow((s) => ({
					selectedDateYmd: s.selectedDateYmd,
					viewMode: s.viewMode,
					selectedDoctorIds: s.selectedDoctorIds,
				})),
			);
			return (
				<section data-testid="schedule-probe">
					{selectedDateYmd}|{viewMode}|{selectedDoctorIds.join(",")}
				</section>
			);
		});

		const DialogsPanel = React.memo(function DialogsPanel() {
			renderCounts.dialogs += 1;
			const { activeDialogId, isOmnibarOpen } = useClinicalDialogsStore(
				useShallow((s) => ({
					activeDialogId: s.activeDialog?.id ?? null,
					isOmnibarOpen: s.isOmnibarOpen,
				})),
			);
			return (
				<section data-testid="dialogs-probe">
					{activeDialogId ?? "none"}|{String(isOmnibarOpen)}
				</section>
			);
		});

		const RealtimePanel = React.memo(function RealtimePanel() {
			renderCounts.realtime += 1;
			const { activeToast, pendingOutboxCount, wsTickSequence, isOnline } =
				useRealtimeSyncAndToastStore(
					useShallow((s) => ({
						activeToast: s.activeToast,
						pendingOutboxCount: s.pendingOutboxCount,
						wsTickSequence: s.wsTickSequence,
						isOnline: s.isOnline,
					})),
				);
			return (
				<section data-testid="realtime-probe">
					{activeToast?.text ?? "no-toast"}|{pendingOutboxCount}|{wsTickSequence}|{String(isOnline)}
				</section>
			);
		});

		try {
			await act(async () => {
				root = mountTestRoot(env.container);
				root.render(
					<div>
						<ShellPanel />
						<PatientPanel />
						<SchedulePanel />
						<DialogsPanel />
						<RealtimePanel />
					</div>,
				);
			});

			assert.deepEqual(renderCounts, {
				shell: 1,
				patient: 1,
				schedule: 1,
				dialogs: 1,
				realtime: 1,
			});

			// Trigger 25 high-frequency toast + WS heartbeat + outbox mutations
			await act(async () => {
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
			});

			// CRITICAL PROOF: 0 re-renders outside RealtimePanel!
			assert.equal(renderCounts.shell, 1, "ShellPanel must have 0 extra re-renders on toast/WS ticks");
			assert.equal(renderCounts.patient, 1, "PatientPanel must have 0 extra re-renders on toast/WS ticks");
			assert.equal(renderCounts.schedule, 1, "SchedulePanel must have 0 extra re-renders on toast/WS ticks");
			assert.equal(renderCounts.dialogs, 1, "DialogsPanel must have 0 extra re-renders on toast/WS ticks");
			assert.ok(renderCounts.realtime >= 2, "RealtimePanel must reactively re-render");
			assert.ok(env.container.textContent.includes("Синхронизация #10|4|10|true"));

			// Schedule filter storm -> ONLY SchedulePanel re-renders!
			const realtimeBeforeSchedule = renderCounts.realtime;
			await act(async () => {
				const sched = useScheduleSurfaceStore.getState();
				sched.setSelectedDateYmd("2026-12-20");
				sched.setViewMode("week");
				sched.toggleDoctorFilter("doc-ivanov");
				sched.toggleCabinetFilter("cab-2");
			});

			assert.equal(renderCounts.shell, 1, "Schedule mutations must cause 0 ShellPanel re-renders");
			assert.equal(renderCounts.patient, 1, "Schedule mutations must cause 0 PatientPanel re-renders");
			assert.equal(renderCounts.dialogs, 1, "Schedule mutations must cause 0 DialogsPanel re-renders");
			assert.equal(renderCounts.realtime, realtimeBeforeSchedule, "Schedule mutations must cause 0 RealtimePanel re-renders");
			assert.equal(renderCounts.schedule, 2, "SchedulePanel must batch and re-render cleanly");
			assert.ok(env.container.textContent.includes("2026-12-20|week|doc-ivanov"));

			// Negative control: Patient mutation -> ONLY PatientPanel re-renders!
			await act(async () => {
				const pat = useActivePatientWorkspaceStore.getState();
				pat.setActivePatientId("pat-42");
				pat.setVisitDraftDirty(true);
				pat.toggleToothFdi("36");
			});

			assert.equal(renderCounts.patient, 2, "PatientPanel must re-render on patient workspace change");
			assert.equal(renderCounts.shell, 1, "Patient mutation must cause 0 ShellPanel re-renders");
			assert.equal(renderCounts.schedule, 2, "Patient mutation must cause 0 SchedulePanel re-renders");
			assert.equal(renderCounts.dialogs, 1, "Patient mutation must cause 0 DialogsPanel re-renders");
			assert.ok(env.container.textContent.includes("pat-42|true|36"));

			// Shell mutation -> ONLY ShellPanel re-renders!
			await act(async () => {
				const shell = useClinicShellStore.getState();
				shell.toggleSidebarCollapsed();
				shell.setActiveBranchId("branch-msk-1");
			});
			assert.equal(renderCounts.shell, 2, "ShellPanel must re-render on sidebar/branch change");
			assert.equal(renderCounts.patient, 2, "Shell mutation must cause 0 PatientPanel re-renders");
			assert.equal(renderCounts.schedule, 2, "Shell mutation must cause 0 SchedulePanel re-renders");
			assert.ok(env.container.textContent.includes("schedule|true|branch-msk-1"));
		} finally {
			if (root) {
				await act(async () => {
					root?.unmount();
				});
			}
			env.cleanup();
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

	it("5. Renders real GlobalToast and TopBarContinuitySection directly from useRealtimeSyncAndToastStore with 0 Shell re-renders", async () => {
		const env = createMinimalReactDomEnv();
		let root: Root | null = null;
		let shellRenderCount = 0;

		const IsolatedShell = React.memo(function IsolatedShell() {
			shellRenderCount += 1;
			const currentView = useClinicShellStore((s) => s.currentView);
			return <div data-testid="isolated-shell">{currentView}</div>;
		});

		try {
			await act(async () => {
				root = mountTestRoot(env.container);
				root.render(
					<div>
						<IsolatedShell />
						<TopBarContinuitySection />
						<GlobalToast />
					</div>,
				);
			});

			assert.equal(shellRenderCount, 1);

			await act(async () => {
				useRealtimeSyncAndToastStore.getState().setPendingOutboxCount(3);
				useRealtimeSyncAndToastStore.getState().pushToast({
					type: "success",
					text: "Карта пациента сохранена",
				});
			});

			assert.equal(shellRenderCount, 1, "GlobalToast + TopBarContinuitySection updates must cause 0 Shell re-renders");
			assert.ok(env.container.textContent.includes("В очереди: 3"));
			assert.ok(env.container.textContent.includes("Карта пациента сохранена"));
		} finally {
			if (root) {
				await act(async () => {
					root?.unmount();
				});
			}
			env.cleanup();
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
});
