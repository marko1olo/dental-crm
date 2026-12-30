/**
 * batch238Cycle980AndStudioModalStateDecomposer6G.test.tsx — Strict 6G verification suite for:
 * 1. Breaking cycle #980: `niftiIo/streamDecompress.ts` DI `onCancelError` & `setDefaultDecompressDebugLogger`
 *    (gzip + deflate + byte-cap + abort + rejected `reader.cancel()`), zero `clientLogger` coupling.
 * 2. Decomposed `studioModal/state/modalStatePureHelpers.ts` (fixed/variable trough presets,
 *    bilateral mandibular nerve canals R/L state & total spline length).
 * 3. `useCbctStudioModalState` facade: 100% return-key parity, `windowScope` + `viewportWindowOverrides`,
 *    `Alt` temporary scope toggle & cleanup on unmount, `volume.id` reset of scoped window overrides,
 *    and `panoTroughPreset` -> manual thickness atomic exit.
 *
 * Strictly zero `fs.readFileSync` source-grep / size assertions. 100% synthetic data (152-ФЗ clean).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import zlib from "node:zlib";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as streamDecompressMod from "../components/radiology/mpr/niftiIo/streamDecompress";
import {
	decompressStreamWithLimit,
	setDefaultDecompressDebugLogger,
} from "../components/radiology/mpr/niftiIo/streamDecompress";
import { Nifti1IoError, type StreamDecompressCancelErrorContext } from "../components/radiology/mpr/niftiIo/types";
import { clientLogger } from "../services/logging/clientLogger";
import * as stateFacade from "../components/radiology/studioModal/useCbctStudioModalState";
import * as pureHelpers from "../components/radiology/studioModal/state/modalStatePureHelpers";
import {
	computeDualNerveTotalLengthMm,
	createInitialDualNerveCanalsState,
	getActiveSideNervePoints,
	resolveFixedPanoTroughPreset,
	resolveVariableTroughThicknessMm,
	updateDualNerveCanalPoints,
	useCbctStudioModalState,
} from "../components/radiology/studioModal/useCbctStudioModalState";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS, buildDentalArchCurve } from "../components/radiology/dentalCurveEngine";

const EXPECTED_MODAL_STATE_KEYS = [
	"abutmentAngleDeg", "abutmentAzimuthDeg", "activeAngle", "activeArea", "activeArrow",
	"activeCaliper", "activeCrossSection", "activeCrossSectionIdx", "activeImplantId", "activeNerveSide",
	"activePlannedImplant", "activePreset", "activeProbe", "activeRuler", "activeTool",
	"activeViewport", "activeWindowLevel", "activeWindowWidth", "addPlannedImplantAtSite", "alignPlannedImplantsParallel",
	"angles", "applyGhostPositionCorrection", "archControlMode", "archCurve", "areaMeasurements",
	"arrowAnnotations", "axialBaseCanvasRef", "axialOverlayCanvasRef", "canRedoImplant", "canUndoImplant",
	"canalXOffsetMm", "canalYDepthMm", "changeWindowScope", "colorMap", "commitHistorySnapshot",
	"coronalBaseCanvasRef", "coronalOverlayCanvasRef", "crossSectionBaseCanvasRef", "crossSectionDragStart", "crossSectionOverlayCanvasRef",
	"crossSectionStepMm", "crossSections", "crosshairMm", "currentCanal", "currentImplantPose",
	"currentImplantSpec", "currentVoxel", "denoiseAmount", "displayBoneClass", "displayDrillingProtocol",
	"displayMeanHU", "displayNerveClearanceMm", "displayTorque", "doctorDefaults", "dragImplantPart",
	"draggingMeasurementHandle", "drawnArchPointsMm", "gamma", "hoveredImplantPart", "hoveredMeasurementHandle",
	"hoveredViewport", "huSamplingResult", "implant3DWorld", "implantAngulationDeg", "implantEntryDepthMm",
	"implantEntryXOffsetMm", "implantMesioDistalDeg", "implantViewFocusMode", "implants3DWorld", "inspectorSection",
	"interpolatedNerve3D", "invertColors", "isComparisonSplitOpen", "isDraggingArchCurve", "isDrawingArch",
	"isFullscreen", "isSettingsOpen", "isSidebarOpen", "isStudioMenuOpen", "isUnsharpActive",
	"jawType", "lesionResult", "liveImplantTelemetry", "loadedSliceCount", "maximizedViewport",
	"metalArtifactReduction", "mischClassification", "mobileActiveTab", "nerveAuditResult", "nervePoints",
	"nerveTotalLengthMm", "obliqueAngles", "panoBaseCanvasRef", "panoHeightMm", "panoLayerOffsetMm",
	"panoOverlayCanvasRef", "panoProjectionMode", "panoSharpnessAmount", "panoThicknessMm", "panoTiltMode",
	"panoTroughPreset", "panoramicData", "patientDisplayName", "pendingArrowDraft", "plannedImplants",
	"polylines", "positionCriticReport", "probeMarkers", "radialSpinDeg", "redoImplantAction",
	"removePlannedImplant", "replacePlannedImplants", "roiCircles", "rulers", "runImplantPositionCritic", "safetyHaloResult",
	"sagittalBaseCanvasRef", "sagittalOverlayCanvasRef", "sampledVoxelHU", "selectPanoTroughPreset", "selectPlannedImplant",
	"selectedBrand", "selectedDiameterMm", "selectedLengthMm", "selectedMeasurement", "selectedNerveNodeIdx",
	"setActiveAngle", "setActiveArea", "setActiveArrow", "setActiveCaliper", "setActiveCrossSectionIdx",
	"setActiveNerveSide", "setActivePreset", "setActiveProbe", "setActiveRuler", "setActiveTool",
	"setActiveViewport", "setAbutmentAngleDeg", "setAbutmentAzimuthDeg", "setAngles", "setArchControlMode",
	"setArchCurve", "setAreaMeasurements", "setArrowAnnotations", "setCanalXOffsetMm", "setCanalYDepthMm",
	"setColorMap", "setCrossSectionDragStart", "setCrossSectionStepMm", "setCrossSections", "setCrosshairMm",
	"setDenoiseAmount", "setDragImplantPart", "setDraggingMeasurementHandle", "setDrawnArchPointsMm", "setGamma",
	"setHoveredImplantPart", "setHoveredMeasurementHandle", "setHoveredViewport", "setImplantAngulationDeg", "setImplantEntryDepthMm",
	"setImplantEntryXOffsetMm", "setImplantMesioDistalDeg", "setImplantViewFocusMode", "setInspectorSection", "setInvertColors",
	"setIsComparisonSplitOpen", "setIsDraggingArchCurve", "setIsDrawingArch", "setIsFullscreen", "setIsSettingsOpen",
	"setIsSidebarOpen", "setIsStudioMenuOpen", "setIsUnsharpActive", "setJawType", "setLesionResult",
	"setLoadedSliceCount", "setMaximizedViewport", "setMetalArtifactReduction", "setMobileActiveTab", "setNervePoints",
	"setObliqueAngles", "setPanoHeightMm", "setPanoLayerOffsetMm", "setPanoProjectionMode", "setPanoSharpnessAmount",
	"setPanoThicknessMm", "setPanoTiltMode", "setPanoTroughPreset", "setPanoramicData", "setPatientDisplayName",
	"setPendingArrowDraft", "setPolylines", "setPositionCriticReport", "setProbeMarkers", "setRoiCircles", "setRulers",
	"setScopedWindowLevel", "setScopedWindowWidth", "setSelectedBrand", "setSelectedDiameterMm", "setSelectedLengthMm",
	"setSelectedMeasurement", "setSelectedNerveNodeIdx", "setSharpenAmount", "setShowDentalArch", "setShowEdgeRulers",
	"setSlabMode", "setSlabThicknessMm", "setStudioMode", "setTransforms", "setViewLayout",
	"setViewportWindowOverrides", "setVolume", "setWindowLevel", "setWindowScope", "setWindowWidth",
	"sharpenAmount", "showDentalArch", "showEdgeRulers", "showVirtualCrown", "setShowVirtualCrown",
	"slabMode", "slabThicknessMm", "studioMenuRef", "studioMode", "toggleImplantCentricLock",
	"transforms", "undoImplantAction", "updateRadialSpinDeg", "viewLayout", "viewportWindowOverrides",
	"volume", "windowLevel", "windowScope", "windowWidth",
	"setManualPanoThicknessMm",
].sort();

function makeSynthVolume(id: string): CbctVoxelVolume {
	return {
		id,
		dimensions: { width: 8, height: 8, depth: 4 },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: 4, y: 4, z: 2 },
		data: new Int16Array(8 * 8 * 4).fill(350),
		minHU: -1000,
		maxHU: 2000,
		isDisposed: false,
	};
}

function createFakeWindow(): {
	readonly win: {
		innerWidth: number;
		addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => void;
		removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => void;
		dispatch: (type: string, evt?: Record<string, unknown>) => void;
		listenerCount: (type: string) => number;
	};
} {
	const map = new Map<string, Set<EventListenerOrEventListenerObject>>();
	return {
		win: {
			innerWidth: 1280,
			addEventListener(type, fn) {
				let set = map.get(type);
				if (!set) {
					set = new Set();
					map.set(type, set);
				}
				set.add(fn);
			},
			removeEventListener(type, fn) {
				map.get(type)?.delete(fn);
			},
			dispatch(type, evt = {}) {
				for (const fn of map.get(type) ?? []) {
					if (typeof fn === "function") fn(evt as Event);
				}
			},
			listenerCount(type) {
				return map.get(type)?.size ?? 0;
			},
		},
	};
}

/**
 * Minimal deterministic React hook harness (mount + state setters + effect deps + unmount cleanups)
 * running pure Node without jsdom overhead (<=1 GB RAM safe).
 */
function createMinimalHookHarness<TProps, TResult>(
	hookFn: (props: TProps) => TResult,
	initialProps: TProps,
) {
	type Slot = { kind: "state"; value: unknown } | { kind: "ref"; current: unknown } | { kind: "memo"; deps: readonly unknown[]; value: unknown } | { kind: "cb"; deps: readonly unknown[]; value: unknown } | { kind: "effect"; deps: readonly unknown[] | undefined; cleanup?: (() => void) | undefined; pending: (() => void | (() => void)) | undefined };
	const slots: Slot[] = [];
	let cursor = 0;
	let currentProps = initialProps;
	let lastResult: TResult | undefined;

	const depsChanged = (prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean => {
		if (!prev || !next || prev.length !== next.length) return true;
		for (let i = 0; i < prev.length; i++) {
			if (!Object.is(prev[i], next[i])) return true;
		}
		return false;
	};

	const internalsObj: object | null =
		typeof React === "object" && React !== null
			? Reflect.get(React, "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE")
			: null;
	if (!internalsObj) {
		throw new Error("React client internals dispatcher unavailable in test harness");
	}
	const internals = internalsObj as { H: unknown };
	const dispatcher = {
		useState<S>(initial: S | (() => S)): [S, React.Dispatch<React.SetStateAction<S>>] {
			const idx = cursor++;
			let slot = slots[idx];
			if (!slot) {
				const value = typeof initial === "function" ? (initial as () => S)() : initial;
				slot = { kind: "state", value };
				slots[idx] = slot;
			}
			const setter: React.Dispatch<React.SetStateAction<S>> = (action) => {
				const target = slots[idx];
				if (!target || target.kind !== "state") return;
				target.value = typeof action === "function"
					? (action as (prev: S) => S)(target.value as S)
					: action;
			};
			return [slot.value as S, setter];
		},
		useRef<V>(initial: V): React.MutableRefObject<V> {
			const idx = cursor++;
			let slot = slots[idx];
			if (!slot) {
				slot = { kind: "ref", current: initial };
				slots[idx] = slot;
			}
			return slot as React.MutableRefObject<V>;
		},
		useMemo<V>(factory: () => V, deps: readonly unknown[]): V {
			const idx = cursor++;
			const slot = slots[idx];
			if (!slot || slot.kind !== "memo" || depsChanged(slot.deps, deps)) {
				const value = factory();
				slots[idx] = { kind: "memo", deps, value };
				return value;
			}
			return slot.value as V;
		},
		useCallback<F extends (...args: never[]) => unknown>(fn: F, deps: readonly unknown[]): F {
			const idx = cursor++;
			const slot = slots[idx];
			if (!slot || slot.kind !== "cb" || depsChanged(slot.deps, deps)) {
				slots[idx] = { kind: "cb", deps, value: fn };
				return fn;
			}
			return slot.value as F;
		},
		useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
			const idx = cursor++;
			const slot = slots[idx];
			if (!slot || slot.kind !== "effect" || depsChanged(slot.deps, deps)) {
				slots[idx] = {
					kind: "effect",
					deps,
					cleanup: slot?.kind === "effect" ? slot.cleanup : undefined,
					pending: fn,
				};
			}
		},
	};

	const render = (nextProps: TProps = currentProps): TResult => {
		currentProps = nextProps;
		let passes = 0;
		while (passes < 4) {
			passes += 1;
			cursor = 0;
			const prev = internals.H;
			internals.H = dispatcher;
			try {
				lastResult = hookFn(currentProps);
			} finally {
				internals.H = prev;
			}
			let ranEffect = false;
			for (const slot of slots) {
				if (slot.kind === "effect" && slot.pending) {
					ranEffect = true;
					if (slot.cleanup) {
						slot.cleanup();
						slot.cleanup = undefined;
					}
					const run = slot.pending;
					slot.pending = undefined;
					const maybeCleanup = run();
					if (typeof maybeCleanup === "function") {
						slot.cleanup = maybeCleanup;
					}
				}
			}
			if (!ranEffect) break;
		}
		return lastResult as TResult;
	};

	const unmount = () => {
		for (const slot of slots) {
			if (slot.kind === "effect" && slot.cleanup) {
				slot.cleanup();
				slot.cleanup = undefined;
			}
		}
	};

	return { render, unmount, get current() { return lastResult as TResult; } };
}

describe("Batch238: Cycle #980 break (streamDecompress DI) & useCbctStudioModalState /decomposer", () => {
	afterEach(() => {
		setDefaultDecompressDebugLogger(undefined);
	});

	it("1. Decompresses gzip & deflate, enforces byte cap & abort, and routes rejected reader.cancel() strictly to DI callback", async () => {
		const payload = new Uint8Array(Array.from({ length: 1024 }, (_, i) => (i * 13) & 0xff));
		const gzBytes = new Uint8Array(zlib.gzipSync(payload));
		const deflateBytes = new Uint8Array(zlib.deflateSync(payload));

		const gzOut = await decompressStreamWithLimit(gzBytes, { format: "gzip", maxOutputBytes: 4096 });
		assert.deepEqual(Array.from(gzOut), Array.from(payload));

		const deflateOut = await decompressStreamWithLimit(deflateBytes, { format: "deflate", maxOutputBytes: 4096 });
		assert.deepEqual(Array.from(deflateOut), Array.from(payload));

		// Byte-cap guard
		await assert.rejects(
			() => decompressStreamWithLimit(gzBytes, { format: "gzip", maxOutputBytes: 128 }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);

		// Abort with rejected reader.cancel(): verify per-call onCancelError receives error + context and clientLogger stays untouched
		const origDS = globalThis.DecompressionStream;
		const cancelBoom = new Error("synthetic cancel failure");
		const origLogsLen = clientLogger.getLogs().length;
		const perCallEvents: Array<{ err: unknown; ctx: StreamDecompressCancelErrorContext }> = [];
		const defaultEvents: Array<{ err: unknown; ctx: StreamDecompressCancelErrorContext }> = [];

		class RejectingCancelStream {
			readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
			readonly writable: WritableStream<Uint8Array<ArrayBuffer>>;
			constructor(_format: CompressionFormat) {
				let readController: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>> | undefined;
				this.readable = new ReadableStream<Uint8Array<ArrayBuffer>>({
					start(controller) {
						readController = controller;
					},
					cancel(reason) {
						readController?.error(reason);
						return Promise.reject(cancelBoom);
					},
				});
				this.writable = new WritableStream<Uint8Array<ArrayBuffer>>({});
			}
		}

		Reflect.set(globalThis, "DecompressionStream", RejectingCancelStream);
		try {
			// A) Per-call onCancelError takes precedence over default logger
			setDefaultDecompressDebugLogger((err, ctx) => defaultEvents.push({ err, ctx }));
			const ac1 = new AbortController();
			const p1 = decompressStreamWithLimit(gzBytes, {
				format: "gzip",
				signal: ac1.signal,
				onCancelError: (err, ctx) => perCallEvents.push({ err, ctx }),
			});
			await new Promise((r) => setTimeout(r, 15));
			ac1.abort();
			await assert.rejects(() => p1, (err: unknown) => err instanceof Error && err.name === "AbortError");
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(perCallEvents.length, 1);
			assert.equal(perCallEvents[0]?.err, cancelBoom);
			assert.deepEqual(perCallEvents[0]?.ctx, { module: "cbctNiftiIo", format: "gzip" });
			assert.equal(defaultEvents.length, 0);
			assert.equal(clientLogger.getLogs().length, origLogsLen);

			// B) Default DI handler catches rejection when per-call handler is omitted
			const ac2 = new AbortController();
			const p2 = decompressStreamWithLimit(deflateBytes, {
				format: "deflate",
				signal: ac2.signal,
			});
			await new Promise((r) => setTimeout(r, 15));
			ac2.abort();
			await assert.rejects(() => p2, (err: unknown) => err instanceof Error && err.name === "AbortError");
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(defaultEvents.length, 1);
			assert.equal(defaultEvents[0]?.err, cancelBoom);
			assert.deepEqual(defaultEvents[0]?.ctx, { module: "cbctNiftiIo", format: "deflate" });

			// C) No handler configured -> zero unhandled rejection and zero throw
			setDefaultDecompressDebugLogger(undefined);
			const ac3 = new AbortController();
			const p3 = decompressStreamWithLimit(gzBytes, {
				format: "gzip",
				signal: ac3.signal,
			});
			await new Promise((r) => setTimeout(r, 15));
			ac3.abort();
			await assert.rejects(() => p3, (err: unknown) => err instanceof Error && err.name === "AbortError");
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(clientLogger.getLogs().length, origLogsLen);
		} finally {
			globalThis.DecompressionStream = origDS;
		}
		assert.equal(typeof streamDecompressMod.setDefaultDecompressDebugLogger, "function");
	});

	it("2. Re-exports exact pure helper references and computes trough presets & dual R/L nerve lengths", () => {
		assert.equal(stateFacade.resolveFixedPanoTroughPreset, pureHelpers.resolveFixedPanoTroughPreset);
		assert.equal(stateFacade.resolveVariableTroughThicknessMm, pureHelpers.resolveVariableTroughThicknessMm);
		assert.equal(stateFacade.createInitialDualNerveCanalsState, pureHelpers.createInitialDualNerveCanalsState);
		assert.equal(stateFacade.getActiveSideNervePoints, pureHelpers.getActiveSideNervePoints);
		assert.equal(stateFacade.updateDualNerveCanalPoints, pureHelpers.updateDualNerveCanalPoints);
		assert.equal(stateFacade.computeDualNerveTotalLengthMm, pureHelpers.computeDualNerveTotalLengthMm);

		// Fixed preset boundaries (avoid IEEE-754 1.15 - 1.0 = 0.15000000000000013 trap)
		assert.equal(resolveFixedPanoTroughPreset(0.86), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(1.14), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(1.16), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(6.5), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(11.75), "12mm");
		assert.equal(resolveFixedPanoTroughPreset(12.25), "12mm");
		assert.equal(resolveFixedPanoTroughPreset(12.26), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(24.5), "25mm");
		assert.equal(resolveFixedPanoTroughPreset(25.5), "25mm");
		assert.equal(resolveFixedPanoTroughPreset(25.51), "6.5mm");

		// Variable trough collision avoidance
		for (const colliding of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, 1.0, 6.5, 12.0, 25.0]) {
			assert.equal(resolveVariableTroughThicknessMm(colliding), 14.0);
		}
		assert.equal(resolveVariableTroughThicknessMm(15.7), 15.7);

		// Dual R/L nerve state isolation + spline length
		let s = createInitialDualNerveCanalsState([{ x: 10, y: 0, z: 0 }, { x: 10, y: 10, z: 0 }]);
		assert.equal(s.activeNerveSide, "right");
		assert.equal(getActiveSideNervePoints(s).length, 2);
		assert.ok(Math.abs(computeDualNerveTotalLengthMm(getActiveSideNervePoints(s)) - 10) < 0.05);
		assert.equal(computeDualNerveTotalLengthMm([{ x: 1, y: 2, z: 3 }]), 0);

		s = updateDualNerveCanalPoints(s, (prev) => [...prev, { x: 10, y: 20, z: 0 }]);
		assert.equal(s.rightNervePoints.length, 3);
		assert.equal(s.leftNervePoints.length, 0);

		s = { ...s, activeNerveSide: "left" };
		s = updateDualNerveCanalPoints(s, [{ x: -10, y: 0, z: 0 }, { x: -10, y: 5, z: 0 }]);
		assert.equal(s.leftNervePoints.length, 2);
		assert.equal(s.rightNervePoints.length, 3);
		assert.ok(Math.abs(computeDualNerveTotalLengthMm(getActiveSideNervePoints(s)) - 5) < 0.05);
	});

	it("3. Preserves 100% return-key parity of useCbctStudioModalState via SSR and exercises stateful behaviors + Alt cleanup", () => {
		let ssrState: ReturnType<typeof useCbctStudioModalState> | null = null;
		function SsrProbe() {
			ssrState = useCbctStudioModalState({
				initialStudioMode: "panoramic",
				initialVolume: makeSynthVolume("ssr-vol-1"),
			});
			return React.createElement("div", { "data-mode": ssrState.studioMode });
		}
		const html = renderToStaticMarkup(React.createElement(SsrProbe));
		assert.ok(html.includes('data-mode="panoramic"'));
		assert.ok(ssrState !== null);
		assert.deepEqual(Object.keys(ssrState).sort(), EXPECTED_MODAL_STATE_KEYS);
		assert.equal(ssrState.showDentalArch, true);
		assert.equal(ssrState.mobileActiveTab, "panoramic");

		// Interactive hook lifecycle test with fake window for Alt listener + unmount cleanup
		const prevWin = Reflect.get(globalThis, "window");
		const { win } = createFakeWindow();
		Reflect.set(globalThis, "window", win);
		try {
			const h = createMinimalHookHarness(useCbctStudioModalState, {
				initialStudioMode: "diagnostic",
				initialVolume: makeSynthVolume("vol-A"),
			});
			const s0 = h.render();
			assert.deepEqual(Object.keys(s0).sort(), EXPECTED_MODAL_STATE_KEYS);
			assert.equal(win.listenerCount("keydown"), 1);
			assert.equal(win.listenerCount("keyup"), 1);
			assert.equal(win.listenerCount("blur"), 1);
			assert.equal(s0.windowScope, "all");
			assert.equal(s0.viewportWindowOverrides, null);
			assert.equal(s0.loadedSliceCount, 4);

			// 3a. Switch to active window scope & set per-viewport override on axial
			s0.changeWindowScope("active");
			const s1 = h.render();
			assert.equal(s1.windowScope, "active");
			s1.setScopedWindowWidth(3333);
			s1.setScopedWindowLevel(777);
			const s2 = h.render();
			assert.equal(s2.viewportWindowOverrides?.axial?.ww, 3333);
			assert.equal(s2.viewportWindowOverrides?.axial?.wl, 777);
			assert.equal(s2.activeWindowWidth, 3333);
			assert.equal(s2.activeWindowLevel, 777);
			// Base window stays unchanged
			assert.equal(s2.windowWidth, s0.windowWidth);
			assert.equal(s2.windowLevel, s0.windowLevel);

			// 3b. Switch active viewport to coronal -> sees base window, not axial override
			s2.setActiveViewport("coronal");
			const s3 = h.render();
			assert.equal(s3.activeWindowWidth, s0.windowWidth);
			assert.equal(s3.activeWindowLevel, s0.windowLevel);

			// 3c. Hold Alt while scope="all" -> temporary per-viewport override on coronal
			s3.changeWindowScope("all");
			const s4 = h.render();
			assert.equal(s4.viewportWindowOverrides, null);
			win.dispatch("keydown", { key: "Alt", altKey: true });
			s4.setScopedWindowWidth(2222);
			const s5 = h.render();
			assert.equal(s5.viewportWindowOverrides?.coronal?.ww, 2222);
			assert.equal(s5.windowWidth, s0.windowWidth);

			// Release Alt -> global window edit clears overrides
			win.dispatch("keyup", { key: "Alt", altKey: false });
			s5.setScopedWindowWidth(4100);
			const s6 = h.render();
			assert.equal(s6.viewportWindowOverrides, null);
			assert.equal(s6.windowWidth, 4100);

			// 3d. Switching volume.id resets windowScope -> "all" and clears viewportWindowOverrides
			s6.changeWindowScope("active");
			const s7 = h.render();
			s7.setScopedWindowWidth(1900);
			const s8 = h.render();
			assert.equal(s8.windowScope, "active");
			assert.equal(s8.viewportWindowOverrides?.coronal?.ww, 1900);
			s8.setVolume(makeSynthVolume("vol-B"));
			const s9 = h.render();
			assert.equal(s9.windowScope, "all");
			assert.equal(s9.viewportWindowOverrides, null);

			// 3e. panoTroughPreset -> "variable" uses optimalTroughThicknessMm (or 14.0 fallback), manual edit exits atomically
			s9.setArchCurve({
				...buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
				optimalTroughThicknessMm: 17.5,
			});
			const s10 = h.render();
			s10.selectPanoTroughPreset("variable");
			const s11 = h.render();
			assert.equal(s11.panoTroughPreset, "variable");
			assert.equal(s11.panoThicknessMm, 17.5);
			s11.setManualPanoThicknessMm(12.0);
			const s12 = h.render();
			assert.equal(s12.panoTroughPreset, "12mm");
			assert.equal(s12.panoThicknessMm, 12.0);

			// 3f. Unmount removes all 3 global listeners cleanly
			h.unmount();
			assert.equal(win.listenerCount("keydown"), 0);
			assert.equal(win.listenerCount("keyup"), 0);
			assert.equal(win.listenerCount("blur"), 0);
		} finally {
			if (prevWin === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Reflect.set(globalThis, "window", prevWin);
			}
		}
	});
});
