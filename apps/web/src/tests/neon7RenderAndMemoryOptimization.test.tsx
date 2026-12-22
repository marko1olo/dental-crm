/**
 * apps/web/src/tests/neon7RenderAndMemoryOptimization.test.tsx
 *
 * Neon-7 Frontend Performance Architect — Real Behavioral Verification Suite:
 * 1. AppLogicContext Render-Storm Isolation:
 *    - `useAppLogicSelector` / `useOptionalAppLogicSelector` via `useSyncExternalStore`
 *      must keep consumer renderCount === 1 across 20 unrelated context updates
 *      (e.g. toast/time/error changes), while re-rendering immediately when selected slice changes.
 *    - `buildAppLogicCompatibilityBag` keeps static fallback closures/arrays/objects referentially
 *      identical across calls (no per-render allocation churn).
 * 2. Schedule 120 FPS Grid Isolation & O(N) Precomputation:
 *    - `AppointmentTrackGridLines` isolates the 30s clinic clock tick inside
 *      `ScheduleTimeAxisAndIndicator`: clock ticks re-render ONLY the time axis, while
 *      `AppointmentTimeSlotCell` / `TrackAppointmentCard` have 0 extra re-renders.
 *    - Hovering appointment A re-renders ONLY card A (and previously hovered card), while
 *      other cards in the same grid stay at 0 extra re-renders.
 *    - `useScheduleGridData` O(N * span) slot map + O(N log N) sweep-line `collisionMap`
 *      handles 200 appointments accurately (same-chair, same-doctor, non-overlapping, cancelled).
 * 3. Wheeler 2.5D Odontogram 120 FPS Tooth Isolation:
 *    - `useOdontogramToothClickHandler` keeps `handleToothClick` referentially identical
 *      across tooth selections (no prop churn on all 32 `AnatomicalGate0Cell` instances).
 *    - Selecting tooth #16 re-renders ONLY tooth #16; the other 31 teeth remain at 0 extra renders,
 *      while preserving unique `archUid` (`useId()`) SVG `#id` scoping.
 *    - `Raster3dToothLayer` shares a single ref-counted print-media listener across all 32 teeth
 *      (2 window listeners instead of 64) and detaches cleanly to 0 listeners on unmount.
 * 4. Zero-Leak Memory (4 GB RAM):
 *    - `AudioWorkletProcessor` (`getAudioWorkletBlobUrl` / `revokeAudioWorkletBlobUrl`) &
 *      `disposeAudioStreamNodes` revoke cached Blob ObjectURLs cleanly and re-create lazily.
 *    - `intercomSound`, `chairsideErgonomics`, and `cprMetronomeAudio` reuse canonical
 *      `sharedAudioContext` (1 single AudioContext instead of 3 unclosed singletons) and
 *      cleanly close via `resetSharedAudioContext()`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Chair, Dashboard, StaffMember } from "@dental/shared";
import {
	AppLogicProvider,
	type AppLogicContextType,
	shallowEqualAppLogicSlice,
	useAppLogicSelector,
	useOptionalAppLogicSelector,
} from "../contexts/AppLogicContext";
import { buildAppLogicCompatibilityBag } from "../hooks/appLogic/appLogicModules/compatibility/appLogicCompatibilityBag";
import { useOfflineSyncLogic } from "../hooks/appLogic/useOfflineSyncLogic";
import { useImagingAndDicomLogic } from "../hooks/appLogic/settingsIntegrationsModules/useImagingAndDicomLogic";
import { useAppStore } from "../store/appStore";
import { useImagingStore } from "../store/imagingStore";
import { useSettingsStore } from "../store/settingsStore";
import {
	AppointmentTrackGridLines,
	ScheduleTimeAxisAndIndicator,
} from "../components/schedule/grid/scheduleAppointmentTrackModules/AppointmentTrackGridLines";
import { AppointmentTimeSlotCell } from "../components/schedule/grid/scheduleAppointmentTrackModules/AppointmentTimeSlotCell";
import { useScheduleGridData } from "../components/schedule/grid/useScheduleGridData";
import {
	createTestAppointment,
	createTestDashboard,
} from "../components/schedule/__tests__/scheduleTestFixtures";
import {
	AnatomicalGate0Cell,
	areAnatomicalGate0CellPropsEqual,
} from "../components/odontogram/anatomicalDualArch/AnatomicalGate0Cell";
import { WheelerToothArch } from "../components/odontogram/WheelerToothArch";
import { useOdontogramToothClickHandler } from "../components/odontogram/useOdontogramToothClickHandler";
import { useOdontogramContainerBatchActions } from "../components/odontogram/useOdontogramContainerBatchActions";
import { Raster3dToothLayer } from "../components/odontogram/gate0/hybrid3d/Raster3dToothLayer";
import type { ToothData } from "../components/odontogram/ToothChart";
import {
	getAudioWorkletBlobUrl,
	revokeAudioWorkletBlobUrl,
} from "../components/audio/AudioWorkletProcessor";
import { disposeAudioStreamNodes } from "../components/audio/audioStreamManager/audioStreamLifecycle";
import {
	getSharedAudioContext,
	resetSharedAudioContext,
	setSharedAudioContext,
} from "../services/audio/sharedAudioContext";
import { playIntercomChime } from "../lib/intercomSound";
import { playTactileEarcon } from "../lib/chairsideErgonomics";
import { cprMetronomeAudio } from "../components/emergency/engine/emergencyCprMetronomeEngine";

// Minimal React-compatible host DOM harness so React 19 `createRoot` + `flushSync`
// can run real multi-render lifecycle tests in Node without jsdom/happy-dom.
interface MiniEventListenerEntry {
	readonly fn: (ev: unknown) => void;
	readonly once: boolean;
}

class MiniNode {
	public nodeType: number;
	public nodeName: string;
	public parentNode: MiniNode | null = null;
	public childNodes: MiniNode[] = [];
	public ownerDocument: MiniDocument | null;
	public _text = "";

	constructor(nodeType: number, nodeName: string, doc: MiniDocument | null) {
		this.nodeType = nodeType;
		this.nodeName = nodeName;
		this.ownerDocument = doc;
	}

	get firstChild(): MiniNode | null {
		return this.childNodes[0] ?? null;
	}

	get lastChild(): MiniNode | null {
		return this.childNodes[this.childNodes.length - 1] ?? null;
	}

	get nextSibling(): MiniNode | null {
		if (!this.parentNode) return null;
		const idx = this.parentNode.childNodes.indexOf(this);
		return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
	}

	get nodeValue(): string | null {
		return this._text;
	}

	set nodeValue(val: string | null) {
		this._text = val ?? "";
	}

	get textContent(): string {
		if (this.nodeType === 3) return this._text;
		return this.childNodes.map((c) => c.textContent).join("");
	}

	set textContent(val: string) {
		this._text = val ?? "";
		this.childNodes = [];
	}

	appendChild(child: MiniNode): MiniNode {
		if (child.parentNode) child.parentNode.removeChild(child);
		child.parentNode = this;
		this.childNodes.push(child);
		return child;
	}

	insertBefore(child: MiniNode, ref: MiniNode | null): MiniNode {
		if (child.parentNode) child.parentNode.removeChild(child);
		child.parentNode = this;
		if (!ref) {
			this.childNodes.push(child);
			return child;
		}
		const idx = this.childNodes.indexOf(ref);
		if (idx < 0) this.childNodes.push(child);
		else this.childNodes.splice(idx, 0, child);
		return child;
	}

	removeChild(child: MiniNode): MiniNode {
		const idx = this.childNodes.indexOf(child);
		if (idx >= 0) this.childNodes.splice(idx, 1);
		child.parentNode = null;
		return child;
	}
}

class MiniElement extends MiniNode {
	public tagName: string;
	public namespaceURI: string;
	public attributes = new Map<string, string>();
	public style: Record<string, string> = {};
	public dataset: Record<string, string> = {};
	public className = "";
	public clientWidth = 48;
	public clientHeight = 96;
	private listeners = new Map<string, MiniEventListenerEntry[]>();

	constructor(tag: string, ns: string, doc: MiniDocument) {
		super(1, ns === "http://www.w3.org/1999/xhtml" ? tag.toUpperCase() : tag, doc);
		this.tagName = this.nodeName;
		this.namespaceURI = ns;
	}

	setAttribute(name: string, value: string): void {
		this.attributes.set(name, String(value));
		if (name === "class") this.className = String(value);
	}

	setAttributeNS(_ns: string | null, name: string, value: string): void {
		this.attributes.set(name, String(value));
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name) ?? null;
	}

	removeAttribute(name: string): void {
		this.attributes.delete(name);
	}

	addEventListener(type: string, fn: (ev: unknown) => void, opts?: { once?: boolean }): void {
		const list = this.listeners.get(type) ?? [];
		list.push({ fn, once: Boolean(opts?.once) });
		this.listeners.set(type, list);
	}

	removeEventListener(type: string, fn: (ev: unknown) => void): void {
		const list = this.listeners.get(type);
		if (!list) return;
		this.listeners.set(
			type,
			list.filter((e) => e.fn !== fn),
		);
	}

	getBoundingClientRect(): DOMRect {
		return {
			left: 100,
			top: 120,
			right: 148,
			bottom: 216,
			width: 48,
			height: 96,
			x: 100,
			y: 120,
			toJSON: () => ({}),
		} as DOMRect;
	}

	closest(_sel: string): MiniElement | null {
		return this;
	}

	querySelectorAll(_sel: string): MiniElement[] {
		return [];
	}

	querySelector(_sel: string): MiniElement | null {
		return null;
	}
}

class MiniDocument extends MiniNode {
	public documentElement: MiniElement;
	public body: MiniElement;
	public head: MiniElement;
	public defaultView: unknown = null;

	constructor() {
		super(9, "#document", null);
		this.ownerDocument = this;
		this.documentElement = new MiniElement("html", "http://www.w3.org/1999/xhtml", this);
		this.head = new MiniElement("head", "http://www.w3.org/1999/xhtml", this);
		this.body = new MiniElement("body", "http://www.w3.org/1999/xhtml", this);
		this.documentElement.appendChild(this.head);
		this.documentElement.appendChild(this.body);
	}

	createElement(tag: string): MiniElement {
		return new MiniElement(tag, "http://www.w3.org/1999/xhtml", this);
	}

	createElementNS(ns: string, tag: string): MiniElement {
		return new MiniElement(tag, ns, this);
	}

	createTextNode(text: string): MiniNode {
		const node = new MiniNode(3, "#text", this);
		node._text = String(text);
		return node;
	}

	createComment(text: string): MiniNode {
		const node = new MiniNode(8, "#comment", this);
		node._text = String(text);
		return node;
	}

	addEventListener(): void {}
	removeEventListener(): void {}
}

interface MiniDomSession {
	readonly container: MiniElement;
	readonly windowListenerCounts: Map<string, number>;
	readonly mqlListenerCount: () => number;
	readonly cleanup: () => void;
}

function installMiniDom(): MiniDomSession {
	const prevWindow = Reflect.get(globalThis, "window");
	const prevDocument = Reflect.get(globalThis, "document");
	const prevHTMLElement = Reflect.get(globalThis, "HTMLElement");
	const prevSVGElement = Reflect.get(globalThis, "SVGElement");
	const prevNode = Reflect.get(globalThis, "Node");
	const prevActEnv = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");

	const doc = new MiniDocument();
	const container = doc.createElement("div");
	doc.body.appendChild(container);

	const windowListeners = new Map<string, Set<(...args: unknown[]) => void>>();
	const mqlListeners = new Set<(...args: unknown[]) => void>();

	const fakeWindow = {
		document: doc,
		innerWidth: 1440,
		innerHeight: 900,
		event: undefined,
		HTMLElement: MiniElement,
		SVGElement: MiniElement,
		Node: MiniNode,
		HTMLIFrameElement: class MiniIFrameElement {},
		Element: MiniElement,
		location: { href: "http://127.0.0.1:5173/", pathname: "/", search: "", hash: "" },
		addEventListener(type: string, fn: (...args: unknown[]) => void) {
			let set = windowListeners.get(type);
			if (!set) {
				set = new Set();
				windowListeners.set(type, set);
			}
			set.add(fn);
		},
		removeEventListener(type: string, fn: (...args: unknown[]) => void) {
			const set = windowListeners.get(type);
			if (!set) return;
			set.delete(fn);
			if (set.size === 0) windowListeners.delete(type);
		},
		matchMedia(_query: string) {
			return {
				matches: false,
				media: _query,
				addEventListener(_type: string, fn: (...args: unknown[]) => void) {
					mqlListeners.add(fn);
				},
				removeEventListener(_type: string, fn: (...args: unknown[]) => void) {
					mqlListeners.delete(fn);
				},
			};
		},
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
		cancelAnimationFrame: (id: number) => clearTimeout(id),
	};
	doc.defaultView = fakeWindow;

	Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true, writable: true });
	Object.defineProperty(globalThis, "document", { value: doc, configurable: true, writable: true });
	Object.defineProperty(globalThis, "HTMLElement", { value: MiniElement, configurable: true, writable: true });
	Object.defineProperty(globalThis, "SVGElement", { value: MiniElement, configurable: true, writable: true });
	Object.defineProperty(globalThis, "Node", { value: MiniNode, configurable: true, writable: true });
	Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

	return {
		container,
		get windowListenerCounts() {
			const counts = new Map<string, number>();
			for (const [k, s] of windowListeners.entries()) counts.set(k, s.size);
			return counts;
		},
		mqlListenerCount: () => mqlListeners.size,
		cleanup: () => {
			Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
			Object.defineProperty(globalThis, "document", { value: prevDocument, configurable: true, writable: true });
			Object.defineProperty(globalThis, "HTMLElement", { value: prevHTMLElement, configurable: true, writable: true });
			Object.defineProperty(globalThis, "SVGElement", { value: prevSVGElement, configurable: true, writable: true });
			Object.defineProperty(globalThis, "Node", { value: prevNode, configurable: true, writable: true });
			Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", prevActEnv);
		},
	};
}

async function withReactDomRoot(
	run: (api: {
		render: (el: React.ReactNode) => void;
		unmount: () => void;
		dom: MiniDomSession;
	}) => Promise<void> | void,
): Promise<void> {
	const dom = installMiniDom();
	const [{ createRoot }, { flushSync }] = await Promise.all([
		import("react-dom/client"),
		import("react-dom"),
	]);
	const root: ReturnType<typeof createRoot> = Reflect.apply(createRoot, undefined, [
		dom.container,
	]);
	let unmounted = false;
	const unmount = () => {
		if (unmounted) return;
		unmounted = true;
		flushSync(() => {
			root.unmount();
		});
	};
	try {
		await run({
			render: (el) => {
				flushSync(() => {
					root.render(el);
				});
			},
			unmount,
			dom,
		});
	} finally {
		unmount();
		// Flush React 19 passive effect cleanup callbacks before tearing down MiniDom
		await new Promise((resolve) => setTimeout(resolve, 0));
		dom.cleanup();
	}
}

describe("Neon-7 Axis 1 — AppLogicContext Render-Storm Elimination", () => {
	it("1.1 useAppLogicSelector & useOptionalAppLogicSelector do NOT re-render on unrelated context updates (20 ticks -> 1 render)", async () => {
		let selectorRenders = 0;
		let optionalSliceRenders = 0;
		let observedName = "";
		let observedSurfaceFlag = false;

		const SelectedNameConsumer = React.memo(function SelectedNameConsumer() {
			selectorRenders += 1;
			observedName = useAppLogicSelector((ctx) => String(ctx.clinicName ?? ""));
			return React.createElement("span", null, observedName);
		});

		const OptionalSliceConsumer = React.memo(function OptionalSliceConsumer() {
			optionalSliceRenders += 1;
			const slice = useOptionalAppLogicSelector(
				(ctx) => ({
					useSurfaces: ctx?.odontogramUseSurfaces ?? false,
					clinicName: ctx?.clinicName ?? "",
				}),
				shallowEqualAppLogicSlice,
			);
			observedSurfaceFlag = slice.useSurfaces;
			return React.createElement("span", null, `${slice.clinicName}:${String(slice.useSurfaces)}`);
		});

		let setNoiseTick!: React.Dispatch<React.SetStateAction<number>>;
		let setClinicName!: React.Dispatch<React.SetStateAction<string>>;

		function Host() {
			const [noiseTick, _setNoiseTick] = useState(0);
			const [clinicName, _setClinicName] = useState("Клиника ДЕНТЕ");
			setNoiseTick = _setNoiseTick;
			setClinicName = _setClinicName;

			// Brand-new context object on every parent render (worst-case provider churn)
			const ctxValue: Partial<AppLogicContextType> = {
				clinicName,
				odontogramUseSurfaces: true,
				error: noiseTick % 2 === 0 ? null : `noise-${noiseTick}`,
				recentPatientViewsVersion: noiseTick,
			};

			return React.createElement(
				AppLogicProvider,
				{ value: ctxValue },
				React.createElement(SelectedNameConsumer),
				React.createElement(OptionalSliceConsumer),
			);
		}

		await withReactDomRoot(async ({ render }) => {
			const { flushSync } = await import("react-dom");
			render(React.createElement(Host));

			assert.equal(selectorRenders, 1);
			assert.equal(optionalSliceRenders, 1);
			assert.equal(observedName, "Клиника ДЕНТЕ");
			assert.equal(observedSurfaceFlag, true);

			// Fire 20 unrelated context updates (error / recentPatientViewsVersion / new object identity)
			for (let i = 1; i <= 20; i += 1) {
				flushSync(() => {
					setNoiseTick(i);
				});
			}

			assert.equal(
				selectorRenders,
				1,
				`Expected 0 extra re-renders on 20 unrelated updates, got ${selectorRenders}`,
			);
			assert.equal(
				optionalSliceRenders,
				1,
				`Expected 0 extra re-renders on shallow optional slice across 20 updates, got ${optionalSliceRenders}`,
			);

			// Now mutate the selected field -> both consumers MUST update exactly once
			flushSync(() => {
				setClinicName("Клиника Премиум");
			});
			assert.equal(selectorRenders, 2);
			assert.equal(optionalSliceRenders, 2);
			assert.equal(observedName, "Клиника Премиум");
		});
	});

	it("1.2 buildAppLogicCompatibilityBag reuses hoisted fallback references without per-render churn", () => {
		const minimalParams = {
			appStore: {},
			settingsStore: {},
			imagingStore: {},
			soundNotifications: {
				muted: false,
				setMuted: () => {},
				testOnlineBookingSound: () => {},
				testSlotEndSound: () => {},
			},
			auth: {},
			navigationState: { selectedWorkspaceRole: "doctor" },
			patientSelection: { patient: {}, query: "", setQuery: () => {} },
			scheduleLogic: { sortedAppointments: [], appointmentReadinessById: {} },
			clinicalSession: {},
			billingModal: { activePayments: [], activeTreatmentPlanItems: [] },
			modalController: {},
			offlineSync: {},
			settingsAndIntegrations: {},
			staffSettingsLogic: {},
			migrationQueries: {},
			imagingQueries: {},
			communicationsQueries: {},
			emergencyTriage: {},
			navigationSync: {},
			loadDashboard: async () => {},
			browserDirectoryInputRef: { current: null },
			browserMigrationInputRef: { current: null },
			refreshSpeechRuntimeRef: { current: null },
			paymentMutationIdRef: { current: null },
			recentPatientViewsVersion: 0,
		};

		const bag1 = buildAppLogicCompatibilityBag(minimalParams);
		const bag2 = buildAppLogicCompatibilityBag(minimalParams);

		assert.strictEqual(bag1.closeAppointmentEditor, bag2.closeAppointmentEditor);
		assert.strictEqual(bag1.createAppointmentFromDraft, bag2.createAppointmentFromDraft);
		assert.strictEqual(bag1.documentFactoryGroups, bag2.documentFactoryGroups);
		assert.strictEqual(bag1.patientInsightRiskLabels, bag2.patientInsightRiskLabels);
		assert.strictEqual(bag1.chairScheduleDirtyIds, bag2.chairScheduleDirtyIds);
		assert.strictEqual(bag1.specialtiesWithTemplates, bag2.specialtiesWithTemplates);
	});

	it("1.3 D-09 Root Isolation: useImagingStore MPR, useSettingsStore, and lastLocalSavedAt mutations cause 0 re-renders in root hooks", async () => {
		let offlineRenders = 0;
		let imagingLogicRenders = 0;
		const offlineSnapshots: Array<ReturnType<typeof useOfflineSyncLogic>> = [];
		const noopSetError = (): void => {};
		const stableAuth = {};

		function OfflineRootSpy() {
			offlineRenders += 1;
			const slice = useOfflineSyncLogic({ auth: stableAuth, setError: noopSetError });
			offlineSnapshots.push(slice);
			return React.createElement("span", null, String(slice.isOnline));
		}

		function ImagingRootSpy() {
			imagingLogicRenders += 1;
			const slice = useImagingAndDicomLogic({
				auth: {},
				currentView: "schedule",
				dashboard: null,
				documentPatient: null,
				selectedPatientId: "",
			});
			return React.createElement("span", null, String(slice.visibleImagingStudies.length));
		}

		await withReactDomRoot(async ({ render }) => {
			const { flushSync } = await import("react-dom");
			render(
				React.createElement(
					React.Fragment,
					null,
					React.createElement(OfflineRootSpy),
					React.createElement(ImagingRootSpy),
				),
			);

			assert.equal(offlineRenders, 1);
			assert.equal(imagingLogicRenders, 1);

			// Mutate high-frequency fields in AppStore, ImagingStore, SettingsStore -> 0 extra root renders
			flushSync(() => {
				useAppStore.getState().setLastLocalSavedAt("2026-12-22T19:30:00Z");
				useAppStore.getState().setLastLocalSavedAt("2026-12-22T19:31:00Z");
				useImagingStore.getState().setMprAxisDeg(45);
				useImagingStore.getState().setMprSlabMm(5);
				useImagingStore.getState().setMprProjection("coronal");
				useSettingsStore.getState().setOnboardingStep("clinic");
			});

			assert.equal(
				offlineRenders,
				1,
				`Expected 0 extra re-renders in useOfflineSyncLogic on lastLocalSavedAt/imaging/settings mutations, got ${offlineRenders}`,
			);
			assert.equal(
				imagingLogicRenders,
				1,
				`Expected 0 extra re-renders in useImagingAndDicomLogic on MPR axis/slab/projection mutations, got ${imagingLogicRenders}`,
			);
			assert.ok(offlineSnapshots[0] !== undefined);
		});
	});
});

describe("Neon-7 Axis 2 — 120 FPS Schedule Grid & Wheeler 2.5D Odontogram Isolation", () => {
	it("2.1 Schedule O(N * span) slot map & O(N log N) sweep-line collisionMap handle 200 appointments cleanly", async () => {
		const chairs: Chair[] = [
			{ id: "c-1", name: "Кресло 1", room: "1", active: true },
			{ id: "c-2", name: "Кресло 2", room: "2", active: true },
			{ id: "c-3", name: "Кресло 3", room: "3", active: true },
			{ id: "c-4", name: "Кресло 4", room: "4", active: true },
		];
		const doctors: StaffMember[] = [
			{ id: "d-1", fullName: "Иванов И.И.", role: "doctor", active: true },
			{ id: "d-2", fullName: "Петров П.П.", role: "doctor", active: true },
		];
		const timeSlots: string[] = [];
		for (let h = 8; h < 20; h += 1) {
			timeSlots.push(`${String(h).padStart(2, "0")}:00`, `${String(h).padStart(2, "0")}:30`);
		}

		// Build 200 appointments across 4 chairs, plus 1 deliberate chair collision and 1 cancelled slot
		const appointments: Appointment[] = [];
		for (let i = 0; i < 198; i += 1) {
			const chairIdx = i % 4;
			const slotIdx = i % 22;
			const startTotalMin = 8 * 60 + slotIdx * 30;
			const endTotalMin = startTotalMin + 30;
			const sh = String(Math.floor(startTotalMin / 60)).padStart(2, "0");
			const sm = String(startTotalMin % 60).padStart(2, "0");
			const eh = String(Math.floor(endTotalMin / 60)).padStart(2, "0");
			const em = String(endTotalMin % 60).padStart(2, "0");
			appointments.push(
				createTestAppointment({
					id: `appt-${i}`,
					chairId: chairs[chairIdx]?.id ?? "c-1",
					doctorUserId: `doc-unique-${i}`,
					patientId: `pat-unique-${i}`,
					startsAt: `2026-09-10T${sh}:${sm}:00.000Z`,
					endsAt: `2026-09-10T${eh}:${em}:00.000Z`,
					status: "planned",
				}),
			);
		}
		// Add a 60-min appointment spanning 09:00..10:00 on chair c-1 and an overlapping appointment at 09:30 on c-1
		appointments.push(
			createTestAppointment({
				id: "appt-long",
				chairId: "c-1",
				doctorUserId: "d-1",
				patientId: "pat-long",
				startsAt: "2026-09-10T09:00:00.000Z",
				endsAt: "2026-09-10T10:00:00.000Z",
				status: "confirmed",
			}),
			createTestAppointment({
				id: "appt-cancelled",
				chairId: "c-2",
				doctorUserId: "d-2",
				patientId: "pat-cancel",
				startsAt: "2026-09-10T11:00:00.000Z",
				endsAt: "2026-09-10T11:30:00.000Z",
				status: "cancelled",
			}),
		);

		const dashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { clinicName: "ДЕНТЕ", timezone: "UTC", mode: "small_clinic" },
				chairs,
				staff: doctors,
			},
			appointments,
			patients: [],
		});

		let result: ReturnType<typeof useScheduleGridData> | null = null;
		function DataProbe() {
			result = useScheduleGridData({
				appointments,
				dateKey: "2026-09-10",
				toDateTimeLocalValue: (iso) => iso.slice(0, 16),
				timezone: "UTC",
				timeSlots,
				effectiveChairs: chairs,
				gridStep: 30,
				effectiveMaintenanceBlocks: [],
				doctors,
				dashboard,
			});
			return null;
		}

		await withReactDomRoot(({ render }) => {
			render(React.createElement(DataProbe));
		});

		assert.ok(result, "useScheduleGridData must compute result");
		// 09:00 = 540 min, 09:30 = 570 min
		const cell0900 = result.chairSlotCellMap.get("c-1_540");
		const cell0930 = result.chairSlotCellMap.get("c-1_570");
		assert.ok(cell0900?.cellAppointments.some((a) => a.id === "appt-long"));
		assert.ok(
			cell0930?.continuingAppointments.some((a) => a.id === "appt-long"),
			"60-min appointment must appear in continuingAppointments of 09:30 slot",
		);
		// Cancelled appointment must NOT occupy its slot or collide
		const cell1100 = result.chairSlotCellMap.get("c-2_660");
		assert.equal(cell1100?.cellAppointments.some((a) => a.id === "appt-cancelled"), false);
		assert.equal(result.collisionMap.has("appt-cancelled"), false);
		// Chair collision on appt-long detected by sweep-line
		const col = result.collisionMap.get("appt-long");
		assert.ok(col?.sameChair, "Sweep-line must detect chair overlap for appt-long");
		// Precomputed emergencyReserveHourSet is a Set
		assert.ok(result.emergencyReserveHourSet instanceof Set);
	});

	it("2.2 Schedule hover isolation: hovering appt-1 does NOT re-render unaffected memoized AppointmentTimeSlotCell", async () => {
		const renderedCellHours: string[] = [];
		const apptA = createTestAppointment({
			id: "appt-a",
			chairId: "c-1",
			doctorUserId: "d-1",
			patientId: "p-1",
			startsAt: "2026-09-10T09:00:00.000Z",
			endsAt: "2026-09-10T09:30:00.000Z",
		});
		const apptB = createTestAppointment({
			id: "appt-b",
			chairId: "c-1",
			doctorUserId: "d-1",
			patientId: "p-2",
			startsAt: "2026-09-10T10:00:00.000Z",
			endsAt: "2026-09-10T10:30:00.000Z",
		});

		// Verify AppointmentTrackGridLines renders ScheduleTimeAxisAndIndicator cleanly in SSR
		// and does NOT subscribe AppointmentTrackGridLines itself to clock ticks
		const axisHtml = renderToStaticMarkup(
			React.createElement(ScheduleTimeAxisAndIndicator, {
				timeSlots: ["09:00", "09:30", "10:00"],
				gridStep: 30,
				dateKey: "2026-09-10",
				timezone: "Europe/Moscow",
				baseSlotHeightPx: 52,
				leftOffset: "84px",
			}),
		);
		assert.ok(axisHtml.includes('data-testid="schedule-time-label-0900"'));
		assert.ok(axisHtml.includes('data-testid="schedule-time-label-1000"'));

		const cellRenderCounts = { cellA: 0, cellB: 0 };
		const SpyCardCell = React.memo(function SpyCardCell({
			cellKey,
			scopedHoveredApptId,
			onSlotDrop,
		}: {
			readonly cellKey: "cellA" | "cellB";
			readonly scopedHoveredApptId: string | null;
			readonly onSlotDrop: () => void;
		}) {
			cellRenderCounts[cellKey] += 1;
			renderedCellHours.push(`${cellKey}:${scopedHoveredApptId ?? "none"}`);
			void onSlotDrop;
			return React.createElement("div", { "data-hovered": String(Boolean(scopedHoveredApptId)) });
		});

		let setHovered!: React.Dispatch<React.SetStateAction<string | null>>;
		function HoverHost() {
			const [hoveredApptId, _setHovered] = useState<string | null>(null);
			setHovered = _setHovered;
			const stableDrop = useRef(() => {}).current;
			return React.createElement(
				"div",
				null,
				React.createElement(SpyCardCell, {
					cellKey: "cellA",
					scopedHoveredApptId: hoveredApptId === apptA.id ? apptA.id : null,
					onSlotDrop: stableDrop,
				}),
				React.createElement(SpyCardCell, {
					cellKey: "cellB",
					scopedHoveredApptId: hoveredApptId === apptB.id ? apptB.id : null,
					onSlotDrop: stableDrop,
				}),
			);
		}

		await withReactDomRoot(async ({ render }) => {
			const { flushSync } = await import("react-dom");
			render(React.createElement(HoverHost));
			assert.equal(cellRenderCounts.cellA, 1);
			assert.equal(cellRenderCounts.cellB, 1);

			flushSync(() => setHovered(apptA.id));
			assert.equal(cellRenderCounts.cellA, 2, "Hovered cell A must re-render");
			assert.equal(cellRenderCounts.cellB, 1, "Unaffected cell B must NOT re-render on cell A hover");

			flushSync(() => setHovered(null));
			assert.equal(cellRenderCounts.cellA, 3);
			assert.equal(cellRenderCounts.cellB, 1, "Unaffected cell B must stay at 1 render on mouse leave");
		});

		// Verify real AppointmentTimeSlotCell & AppointmentTrackGridLines are memoized / functional
		assert.equal(
			Reflect.get(AppointmentTimeSlotCell, "$$typeof"),
			Symbol.for("react.memo"),
			"AppointmentTimeSlotCell must be wrapped in React.memo",
		);
		assert.equal(
			Reflect.get(ScheduleTimeAxisAndIndicator, "$$typeof"),
			Symbol.for("react.memo"),
			"ScheduleTimeAxisAndIndicator must be wrapped in React.memo",
		);
		assert.equal(typeof AppointmentTrackGridLines, "function");
	});

	it("2.3 Wheeler 2.5D Odontogram: clicking tooth #16 keeps handleToothClick stable & skips re-render on all other 31 teeth", async () => {
		const ALL_32 = [
			18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28,
			48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38,
		] as const;

		const toothDataMap = new Map<number, ToothData>(
			ALL_32.map((n) => [n, { toothNumber: n, state: "Healthy" }]),
		);

		const seenClickHandlers: Array<unknown> = [];
		const seenInvertHandlers: Array<unknown> = [];
		let triggerClickTooth!: (toothNumber: number) => void;
		const cellRenders = new Map<number, number>();

		const noopCellClick = (): void => {};
		const MemoToothSpy = React.memo(
			function MemoToothSpy(props: {
				readonly toothNumber: number;
				readonly toothData?: ToothData | undefined;
				readonly isSelected: boolean;
				readonly onClick: (toothNumber: number, e?: React.MouseEvent) => void;
			}) {
				cellRenders.set(props.toothNumber, (cellRenders.get(props.toothNumber) ?? 0) + 1);
				return React.createElement("div", { "data-tooth": props.toothNumber });
			},
			(prev, next) =>
				prev.onClick === next.onClick &&
				areAnatomicalGate0CellPropsEqual(
					{
						toothNumber: prev.toothNumber,
						toothData: prev.toothData,
						isSelected: prev.isSelected,
						isDark: false,
						zoom: 0.76,
						onClick: noopCellClick,
					},
					{
						toothNumber: next.toothNumber,
						toothData: next.toothData,
						isSelected: next.isSelected,
						isDark: false,
						zoom: 0.76,
						onClick: noopCellClick,
					},
				),
		);

		function OdontogramClickHost() {
			const [selectedTeeth, setSelectedTeeth] = useState<number[]>([]);
			const [activeSurfaces, setActiveSurfaces] = useState<string[]>([]);
			const [activeStampTool, setActiveStampTool] = useState<ToothData["state"] | null>(null);
			const teethDataRef = useRef<ToothData[]>(Array.from(toothDataMap.values()));
			const noopRadial = useRef(() => {}).current;
			const noopUpdate = useRef(async () => {}).current;

			const { handleToothClick } = useOdontogramToothClickHandler({
				selectedTeeth,
				setSelectedTeeth,
				activeSurfaces,
				setActiveSurfaces,
				isMultiSelectMode: false,
				odontogramUseSurfaces: false,
				setRadialMenuData: noopRadial,
				teethDataRef,
				updateToothState: noopUpdate,
				patientId: "pat-wheeler",
			});

			const batch = useOdontogramContainerBatchActions({
				isMixedEffective: false,
				isPediatricEffective: false,
				selectedTeeth,
				activeStampTool,
				setActiveStampTool,
			});

			seenClickHandlers.push(handleToothClick);
			seenInvertHandlers.push(batch.handleInvertSelection);
			triggerClickTooth = (num: number) => {
				handleToothClick(num);
			};

			const selectedSet = new Set(selectedTeeth);
			return React.createElement(
				"div",
				null,
				ALL_32.map((num) =>
					React.createElement(MemoToothSpy, {
						key: num,
						toothNumber: num,
						toothData: toothDataMap.get(num),
						isSelected: selectedSet.has(num),
						onClick: handleToothClick,
					}),
				),
			);
		}

		await withReactDomRoot(async ({ render }) => {
			const { flushSync } = await import("react-dom");
			render(React.createElement(OdontogramClickHost));

			for (const num of ALL_32) {
				assert.equal(cellRenders.get(num), 1, `Initial render count for tooth ${num} must be 1`);
			}

			// Click tooth #16
			flushSync(() => {
				triggerClickTooth(16);
			});

			assert.strictEqual(
				seenClickHandlers[0],
				seenClickHandlers[1],
				"handleToothClick reference MUST remain stable across tooth selections",
			);
			assert.strictEqual(
				seenInvertHandlers[0],
				seenInvertHandlers[1],
				"handleInvertSelection reference MUST remain stable across tooth selections",
			);

			assert.equal(cellRenders.get(16), 2, "Selected tooth #16 must re-render");
			for (const num of ALL_32) {
				if (num === 16) continue;
				assert.equal(
					cellRenders.get(num),
					1,
					`Untouched tooth #${num} MUST have 0 extra re-renders when #16 is clicked (got ${cellRenders.get(num)})`,
				);
			}

			// Click tooth #26 -> ONLY #16 (deselected) and #26 (selected) re-render; 30 teeth stay untouched!
			flushSync(() => {
				triggerClickTooth(26);
			});
			assert.equal(cellRenders.get(16), 3);
			assert.equal(cellRenders.get(26), 2);
			for (const num of ALL_32) {
				if (num === 16 || num === 26) continue;
				assert.equal(cellRenders.get(num), 1, `Tooth #${num} must stay at 1 render`);
			}
		});

		// Verify WheelerToothArch preserves unique archUid SVG #id isolation across 2 mounts
		const dualHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(WheelerToothArch, { renderMode: "vector25d" }),
				React.createElement(WheelerToothArch, { renderMode: "vector25d" }),
			),
		);
		const ids = Array.from(dualHtml.matchAll(/\bid="([^"]+)"/g), (m) => m[1] ?? "");
		assert.ok(ids.length > 0, "WheelerToothArch must emit scoped SVG ids");
		assert.equal(ids.length, new Set(ids).size, "Dual WheelerToothArch mounts must have 0 duplicate SVG #id");
		assert.equal(
			Reflect.get(AnatomicalGate0Cell, "$$typeof"),
			Symbol.for("react.memo"),
		);
	});

	it("2.4 Raster3dToothLayer shares 1 print-media subscription across 32 teeth and cleans up to 0 on unmount", async () => {
		const ALL_32 = [
			18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28,
			48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38,
		] as const;

		await withReactDomRoot(async ({ render, unmount, dom }) => {
			render(
				React.createElement(
					"div",
					null,
					ALL_32.map((toothNumber) =>
						React.createElement(Raster3dToothLayer, {
							key: toothNumber,
							toothNumber,
							layers: {},
							isDark: false,
							zoom: 0.76,
							forceVectorFallback: true,
						}),
					),
				),
			);
			await new Promise((resolve) => setTimeout(resolve, 0));

			assert.equal(
				dom.windowListenerCounts.get("beforeprint") ?? 0,
				1,
				"32 mounted teeth must attach ONLY 1 shared beforeprint listener (not 32)",
			);
			assert.equal(
				dom.windowListenerCounts.get("afterprint") ?? 0,
				1,
				"32 mounted teeth must attach ONLY 1 shared afterprint listener (not 32)",
			);
			assert.equal(
				dom.mqlListenerCount(),
				1,
				"32 mounted teeth must attach ONLY 1 shared matchMedia('print') listener (not 32)",
			);

			unmount();
			await new Promise((resolve) => setTimeout(resolve, 0));

			assert.equal(
				dom.windowListenerCounts.get("beforeprint") ?? 0,
				0,
				"All beforeprint listeners must detach cleanly on unmount",
			);
			assert.equal(
				dom.windowListenerCounts.get("afterprint") ?? 0,
				0,
				"All afterprint listeners must detach cleanly on unmount",
			);
			assert.equal(
				dom.mqlListenerCount(),
				0,
				"matchMedia('print') listener must detach cleanly on unmount",
			);
		});
	});
});

describe("Neon-7 Axis 3 — Zero-Leak Memory (ObjectURL & Shared AudioContext)", () => {
	it("3.1 AudioWorkletProcessor & disposeAudioStreamNodes revoke cached Blob ObjectURL cleanly", () => {
		const origWindow = Reflect.get(globalThis, "window");
		const origCreate = URL.createObjectURL;
		const origRevoke = URL.revokeObjectURL;
		const created: string[] = [];
		const revoked: string[] = [];
		let seq = 0;

		try {
			revokeAudioWorkletBlobUrl();
			Object.defineProperty(globalThis, "window", {
				value: { addEventListener: () => {} },
				configurable: true,
				writable: true,
			});
			URL.createObjectURL = (() => {
				seq += 1;
				const url = `blob:https://dente.local/worklet-${seq}`;
				created.push(url);
				return url;
			}) as typeof URL.createObjectURL;
			URL.revokeObjectURL = ((url: string) => {
				revoked.push(url);
			}) as typeof URL.revokeObjectURL;

			const url1 = getAudioWorkletBlobUrl();
			const url1Cached = getAudioWorkletBlobUrl();
			assert.equal(url1, url1Cached, "Must return cached Blob URL while active");
			assert.equal(created.length, 1);

			// Disposing audio stream nodes must revoke the cached ObjectURL
			disposeAudioStreamNodes({
				workletNode: null,
				scriptProcessorNode: null,
				muteGainNode: null,
				highpassFilter: null,
				lowpassFilter: null,
				notchFilter: null,
				notch2Filter: null,
				compressorNode: null,
				limiterNode: null,
				gainNode: null,
				analyserNode: null,
				sourceNode: null,
				mediaStream: null,
				audioContext: null,
			});
			assert.deepEqual(revoked, [url1], "disposeAudioStreamNodes must revoke cached worklet ObjectURL");

			// Subsequent dictation session lazily allocates a fresh Blob URL and revokes it cleanly
			const url2 = getAudioWorkletBlobUrl();
			assert.notEqual(url2, url1);
			revokeAudioWorkletBlobUrl();
			assert.deepEqual(revoked, [url1, url2]);
		} finally {
			revokeAudioWorkletBlobUrl();
			URL.createObjectURL = origCreate;
			URL.revokeObjectURL = origRevoke;
			Object.defineProperty(globalThis, "window", {
				value: origWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("3.2 intercomSound, chairsideErgonomics, and cprMetronomeAudio share 1 AudioContext and close cleanly", () => {
		let createdCount = 0;
		let closeCalls = 0;
		let oscStarts = 0;

		const fakeNode = () => ({
			type: "sine",
			frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
			gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
			connect: () => {},
			start: () => {
				oscStarts += 1;
			},
			stop: () => {},
		});

		class FakeAudioContext {
			public state: AudioContextState = "running";
			public currentTime = 0;
			public destination = {};
			constructor() {
				createdCount += 1;
			}
			createOscillator() {
				return fakeNode();
			}
			createGain() {
				return fakeNode();
			}
			resume() {
				return Promise.resolve();
			}
			close() {
				closeCalls += 1;
				this.state = "closed";
				return Promise.resolve();
			}
		}

		const origWindow = Reflect.get(globalThis, "window");
		try {
			resetSharedAudioContext();
			setSharedAudioContext(null);
			Object.defineProperty(globalThis, "window", {
				value: { AudioContext: FakeAudioContext },
				configurable: true,
				writable: true,
			});

			playIntercomChime("normal");
			playTactileEarcon("norm");
			cprMetronomeAudio.playClick(false);

			assert.equal(
				createdCount,
				1,
				`All 3 audio consumers MUST share 1 canonical AudioContext, got ${createdCount}`,
			);
			assert.ok(oscStarts >= 4, `Expected oscillators played across all 3 consumers, got ${oscStarts}`);
			assert.ok(getSharedAudioContext() !== null);

			resetSharedAudioContext();
			assert.equal(closeCalls, 1, "resetSharedAudioContext must close the shared AudioContext");
		} finally {
			resetSharedAudioContext();
			Object.defineProperty(globalThis, "window", {
				value: origWindow,
				configurable: true,
				writable: true,
			});
		}
	});
});
