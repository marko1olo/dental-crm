import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import {
	buildDicomIjkToWorldMatrix4x4,
	buildCbctViewerStateStorageKey,
	loadCbctViewerStateSidecar,
	sanitizePersistedCbctViewerState,
	saveCbctViewerStateSidecar,
	type CbctGeometryFingerprint,
	type CbctViewerStateStorageLike,
	type PersistedCbctViewerState,
} from "../components/radiology/mpr/session/cbctSessionSidecar";
import { buildDefaultCbctViewerState } from "../components/radiology/studioModal/useCbctStudioViewerPersistence";
import { CANONICAL_CBCT_SETTINGS, resolvePanoramicSoftVacHU } from "../components/radiology/cbctLutMath";
import {
	DEFAULT_VIEWPORT_TRANSFORM,
	createEmptyCbctVolume,
	type CbctAngleMeasurement,
	type CbctMeasurementRuler,
	type CbctProbeMarker,
	type CbctVoxelVolume,
} from "../components/radiology/cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
} from "../components/radiology/dentalCurveEngine";
import { reconstructPanoramicView } from "../components/radiology/cbctPanoramicCpuEngine";
import {
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
} from "../components/radiology/mpr/webgl/cbctPanoramicMprShaders";
import { CbctLeftToolDock } from "../components/radiology/CbctLeftToolDock";
import {
	CbctMeasurementFlyout,
	getAvailableMeasurementItems,
	handleMeasurementFlyoutHotkey,
} from "../components/radiology/mpr/toolRail/CbctMeasurementFlyout";
import {
	CBCT_MAX_AREA_POINTS,
	CBCT_MAX_ARROW_LABEL_LEN,
	computeAreaBadgeLayout,
	computeArrowBadgeLayout,
	computePolygonAreaMm2,
	computePolygonCentroidMm,
	computePolygonPerimeterMm,
	createArrowAnnotation,
	drawCbctAreaMeasurement,
	drawCbctArrowAnnotation,
	finalizeAreaPolygon,
	hitTestAreaOrArrow,
	sanitizeArrowLabelText,
	type CbctActiveAreaDraft,
	type CbctAreaMeasurement,
	type CbctArrowAnnotation,
	type CbctPendingArrowDraft,
} from "../components/radiology/mpr/measurements/cbctAreaArrowTools";
import { CbctArrowLabelPrompt } from "../components/radiology/mpr/measurements/CbctArrowLabelPrompt";
import {
	buildCbctMeasurementRegistry,
	cbctMeasurementsToViewerAnnotations,
	viewerAnnotationsToCbctMeasurements,
} from "../components/radiology/mpr/measurements/cbctMeasurementRegistryAdapter";
import {
	handleMeasurementCreationMouseDown,
	handleMeasurementMouseDownHits,
	type MeasurementInteractionContext,
} from "../components/radiology/mpr/interactionHandlers/measurementInteractionHandlers";

function createMemoryStorage(): CbctViewerStateStorageLike & { dump(): Map<string, string> } {
	const map = new Map<string, string>();
	return {
		getItem(key: string): string | null {
			return map.get(key) ?? null;
		},
		setItem(key: string, value: string): void {
			map.set(key, value);
		},
		removeItem(key: string): void {
			map.delete(key);
		},
		dump(): Map<string, string> {
			return map;
		},
	};
}

function makeGeometry(seriesUid: string): CbctGeometryFingerprint {
	const matrix = buildDicomIjkToWorldMatrix4x4({
		originLpsMm: [-40, -50, -30],
		rowCosines: [1, 0, 0],
		colCosines: [0, 1, 0],
		spacingMm: [0.25, 0.25, 0.3],
	});
	assert.ok(matrix !== null);
	return { seriesUid, shapeIjk: [320, 320, 240], matrixIjkToWorld4x4: matrix };
}

function makeRecordingCanvasCtx(): {
	readonly ctx: CanvasRenderingContext2D;
	readonly texts: string[];
	readonly actions: string[];
} {
	const texts: string[] = [];
	const actions: string[] = [];
	const mock = {
		save: () => actions.push("save"),
		restore: () => actions.push("restore"),
		beginPath: () => actions.push("beginPath"),
		moveTo: () => actions.push("moveTo"),
		lineTo: () => actions.push("lineTo"),
		closePath: () => actions.push("closePath"),
		stroke: () => actions.push("stroke"),
		fill: () => actions.push("fill"),
		arc: () => actions.push("arc"),
		rect: () => actions.push("rect"),
		roundRect: () => actions.push("roundRect"),
		setLineDash: () => actions.push("setLineDash"),
		measureText: (t: string) => ({ width: t.length * 7 }),
		fillText: (t: string) => {
			texts.push(t);
			actions.push(`fillText:${t}`);
		},
		font: "",
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		shadowColor: "",
		shadowBlur: 0,
		textAlign: "left",
		textBaseline: "middle",
	};
	return {
		ctx: new Proxy({} as CanvasRenderingContext2D, {
			get(_target, prop) {
				if (prop in mock) {
					return Reflect.get(mock, prop);
				}
				return () => {};
			},
			set(_target, prop, value) {
				Reflect.set(mock, prop, value);
				return true;
			},
		}),
		texts,
		actions,
	};
}

function makeDummyCanvas(w = 120, h = 120): HTMLCanvasElement {
	const base = {
		width: w,
		height: h,
		getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
	};
	return new Proxy({} as HTMLCanvasElement, {
		get(_target, prop) {
			if (prop in base) return Reflect.get(base, prop);
			return undefined;
		},
	});
}

function makeUniformVolume(hu = -1000): CbctVoxelVolume {
	const vol = createEmptyCbctVolume(64, 64, 32, 1.0, hu);
	vol.originMm = { x: -32, y: -32, z: -16 };
	return vol;
}

describe("Batch166: 08AA-W1 sidecar pano settings + 08AA-W5b area/arrow tools + softVacHU parity (6G)", () => {
	it("1. Round-trips new W1 panoramic settings and stays backward-compatible with legacy sidecars", () => {
		const storage = createMemoryStorage();
		const geom = makeGeometry("1.2.840.10008.b166.w1");

		const fullState: PersistedCbctViewerState = {
			panoProjectionMode: "film_opg",
			panoThicknessMm: 6.5,
			enableVariableTrough: false,
			panoTiltMode: "vertical",
			panoSharpnessAmount: 2.35,
			panoHeightMm: 112,
			panoLayerOffsetMm: -3.5,
			slabThicknessMm: 1.0,
			windowWidth: 3200,
			windowLevel: 800,
			invertColors: false,
			gamma: 1.1,
			isUnsharpActive: false,
			activeTab: "panoramic",
		};
		assert.equal(saveCbctViewerStateSidecar({ organizationId: "org-w1", geometry: geom, state: fullState, storage }).ok, true);
		const loaded = loadCbctViewerStateSidecar({ organizationId: "org-w1", currentGeometry: geom, storage });
		assert.equal(loaded.status, "loaded");
		assert.equal(loaded.state?.panoTiltMode, "vertical");
		assert.equal(loaded.state?.panoSharpnessAmount, 2.35);
		assert.equal(loaded.state?.panoHeightMm, 112);
		assert.equal(loaded.state?.panoLayerOffsetMm, -3.5);

		// Legacy sidecar JSON without the 4 new fields loads cleanly with undefined keys (never fabricating values)
		const legacyKey = buildCbctViewerStateStorageKey("org-w1", "1.2.840.10008.b166.legacy");
		const legacyGeom = makeGeometry("1.2.840.10008.b166.legacy");
		storage.setItem(
			legacyKey,
			JSON.stringify({
				format: "dente-cbct-viewer-state",
				schemaVersion: 1,
				organizationId: "org-w1",
				savedAtIso: "2026-12-20T09:00:00.000Z",
				lastUsedMs: 1_700_000_000_000,
				geometry: legacyGeom,
				state: {
					panoProjectionMode: "film_opg",
					panoThicknessMm: 6.5,
					slabThicknessMm: 1.0,
					windowWidth: 2600,
					windowLevel: 720,
					invertColors: false,
					gamma: 1.05,
					isUnsharpActive: false,
					activeTab: "panoramic",
				},
			}),
		);
		const legacyLoaded = loadCbctViewerStateSidecar({ organizationId: "org-w1", currentGeometry: legacyGeom, storage });
		assert.equal(legacyLoaded.status, "loaded");
		assert.equal(legacyLoaded.state !== null && "panoTiltMode" in legacyLoaded.state, false);
		assert.equal(legacyLoaded.state !== null && "panoSharpnessAmount" in legacyLoaded.state, false);
		assert.equal(legacyLoaded.state !== null && "panoHeightMm" in legacyLoaded.state, false);
		assert.equal(legacyLoaded.state !== null && "panoLayerOffsetMm" in legacyLoaded.state, false);

		const defaults = buildDefaultCbctViewerState(CANONICAL_CBCT_SETTINGS);
		assert.equal(defaults.panoTiltMode, "teeth");
		assert.equal(defaults.panoSharpnessAmount, OPG_R4_SHARPEN_AMOUNT);
		assert.equal(defaults.panoLayerOffsetMm, 0);
		assert.equal("panoHeightMm" in defaults, false);
	});

	it("2. Sanitizes out-of-range/NaN W1 settings and rejects corrupt enum/type payloads", () => {
		const sanitized = sanitizePersistedCbctViewerState({
			panoProjectionMode: "film_opg",
			panoThicknessMm: 6.5,
			panoTiltMode: "vertical",
			panoSharpnessAmount: 99,
			panoHeightMm: 12,
			panoLayerOffsetMm: -42,
			slabThicknessMm: 1,
			windowWidth: 2600,
			windowLevel: 720,
			invertColors: false,
			gamma: 1.05,
			isUnsharpActive: false,
			activeTab: "panoramic",
		});
		assert.equal(sanitized.panoSharpnessAmount, 3);
		assert.equal(sanitized.panoHeightMm, 40);
		assert.equal(sanitized.panoLayerOffsetMm, -10);

		const sanitizedHigh = sanitizePersistedCbctViewerState({
			...sanitized,
			panoSharpnessAmount: -2,
			panoHeightMm: 999,
			panoLayerOffsetMm: 55,
		});
		assert.equal(sanitizedHigh.panoSharpnessAmount, 0);
		assert.equal(sanitizedHigh.panoHeightMm, 160);
		assert.equal(sanitizedHigh.panoLayerOffsetMm, 10);

		const sanitizedNan = sanitizePersistedCbctViewerState({
			...sanitized,
			panoSharpnessAmount: Number.NaN,
			panoHeightMm: Number.NaN,
			panoLayerOffsetMm: Number.POSITIVE_INFINITY,
		});
		assert.equal(sanitizedNan.panoSharpnessAmount, OPG_R4_SHARPEN_AMOUNT);
		assert.equal("panoHeightMm" in sanitizedNan, false);
		assert.equal(sanitizedNan.panoLayerOffsetMm, 0);

		// Invalid panoTiltMode string inside persisted JSON is rejected and cleaned up safely
		const storage = createMemoryStorage();
		const badGeom = makeGeometry("1.2.840.10008.b166.badtilt");
		const badKey = buildCbctViewerStateStorageKey("org-w1", badGeom.seriesUid);
		storage.setItem(
			badKey,
			JSON.stringify({
				format: "dente-cbct-viewer-state",
				schemaVersion: 1,
				organizationId: "org-w1",
				savedAtIso: "2026-12-20T09:00:00.000Z",
				lastUsedMs: 1_700_000_000_000,
				geometry: badGeom,
				state: {
					panoProjectionMode: "film_opg",
					panoThicknessMm: 6.5,
					panoTiltMode: "diagonal",
					slabThicknessMm: 1,
					windowWidth: 2600,
					windowLevel: 720,
					invertColors: false,
					gamma: 1.05,
					isUnsharpActive: false,
					activeTab: "panoramic",
				},
			}),
		);
		const badLoaded = loadCbctViewerStateSidecar({ organizationId: "org-w1", currentGeometry: badGeom, storage });
		assert.equal(badLoaded.status, "corrupt");
		assert.equal(storage.getItem(badKey), null);
	});

	it("3. Computes exact Shoelace area/perimeter across axial/coronal/sagittal, enforces guards & sanitizes arrow text", () => {
		const axialRect = [
			{ x: 0, y: 0, z: 5 },
			{ x: 10, y: 0, z: 5 },
			{ x: 10, y: 6, z: 5 },
			{ x: 0, y: 6, z: 5 },
		];
		assert.equal(computePolygonAreaMm2(axialRect, "axial"), 60);
		assert.equal(computePolygonPerimeterMm(axialRect, "axial"), 32);
		assert.deepEqual(computePolygonCentroidMm(axialRect), { x: 5, y: 3, z: 5 });

		// Coronal uses (x, z), sagittal uses (y, z)
		const coronalRect = [
			{ x: 0, y: 2, z: 0 },
			{ x: 4, y: 2, z: 0 },
			{ x: 4, y: 2, z: 5 },
			{ x: 0, y: 2, z: 5 },
		];
		assert.equal(computePolygonAreaMm2(coronalRect, "coronal"), 20);
		assert.equal(computePolygonAreaMm2(coronalRect, "axial"), 0);

		const sagittalTri = [
			{ x: 1, y: 0, z: 0 },
			{ x: 1, y: 8, z: 0 },
			{ x: 1, y: 0, z: 6 },
		];
		assert.equal(computePolygonAreaMm2(sagittalTri, "sagittal"), 24);
		assert.equal(computePolygonPerimeterMm(sagittalTri, "sagittal"), 24);

		// Degenerate / NaN / <3 vertex guards
		assert.equal(finalizeAreaPolygon("a-short", "axial", axialRect.slice(0, 2)), null);
		assert.equal(
			finalizeAreaPolygon("a-col", "axial", [
				{ x: 0, y: 0, z: 0 },
				{ x: 5, y: 0, z: 0 },
				{ x: 10, y: 0, z: 0 },
			]),
			null,
		);
		assert.equal(
			finalizeAreaPolygon("a-nan", "axial", [
				{ x: Number.NaN, y: 0, z: 0 },
				{ x: 5, y: 0, z: 0 },
				{ x: 5, y: 5, z: 0 },
			]),
			null,
		);

		const capped = Array.from({ length: 80 }, (_, idx) => {
			const ang = (idx / 80) * Math.PI * 2;
			return { x: Math.cos(ang) * 5, y: Math.sin(ang) * 5, z: 0 };
		});
		const finalizedCap = finalizeAreaPolygon("a-cap", "axial", capped);
		assert.ok(finalizedCap !== null);
		assert.equal(finalizedCap.pointsMm.length, CBCT_MAX_AREA_POINTS);
		assert.ok(finalizedCap.areaMm2 > 70 && finalizedCap.areaMm2 < 82);

		// Arrow validation & XSS/control-char stripping
		assert.equal(sanitizeArrowLabelText("  Киста\u0000\n\t у\u007f  апекса  "), "Киста у апекса");
		assert.equal(sanitizeArrowLabelText("a".repeat(300)).length, CBCT_MAX_ARROW_LABEL_LEN);
		assert.equal(createArrowAnnotation("ar-short", "axial", { x: 0, y: 0, z: 0 }, { x: 0.2, y: 0, z: 0 }, "Очаг"), null);
		assert.equal(createArrowAnnotation("ar-empty", "axial", { x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }, "   \n  "), null);
		assert.equal(createArrowAnnotation("ar-nan", "axial", { x: Number.NaN, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }, "Очаг"), null);
		const validArrow = createArrowAnnotation("ar-1", "axial", { x: 2, y: 3, z: 0 }, { x: 10, y: 12, z: 0 }, "<script>x</script>");
		assert.ok(validArrow !== null);
		assert.equal(validArrow.text, "<script>x</script>");
	});

	it("4. Wires R (area) and T (arrow_label) in CbctLeftToolDock, flyout, mouse creation, hit-test & Canvas2D render", () => {
		const selectedTools: string[] = [];
		const dockHtml = renderToStaticMarkup(
			React.createElement(CbctLeftToolDock, {
				activeTool: "area",
				onSelectTool: (t) => selectedTools.push(t),
			}),
		);
		assert.ok(dockHtml.includes("Меню измерений (D, A, R, P, T, G, V)"));

		const invoked: string[] = [];
		const handlers = {
			distance: () => invoked.push("distance"),
			angle: () => invoked.push("angle"),
			area: () => invoked.push("area"),
			density_point: () => invoked.push("density_point"),
			arrow_label: () => invoked.push("arrow_label"),
		};
		assert.deepEqual(
			getAvailableMeasurementItems(handlers).map((i) => i.hotkey),
			["D", "A", "R", "P", "T"],
		);
		const openFlyoutHtml = renderToStaticMarkup(
			React.createElement(CbctMeasurementFlyout, {
				handlers,
				activeMeasurementId: "arrow_label",
				initialOpen: true,
			}),
		);
		assert.ok(openFlyoutHtml.includes('data-testid="cbct-measure-item-area"'));
		assert.ok(openFlyoutHtml.includes('data-testid="cbct-measure-item-arrow-label"'));
		assert.equal(handleMeasurementFlyoutHotkey({ key: "r" }, handlers), "area");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "t" }, handlers), "arrow_label");
		assert.deepEqual(invoked, ["area", "arrow_label"]);

		// Exercise real mouseDown creation -> close polygon & arrow prompt draft -> hit-test delete
		const vol = makeUniformVolume(500);
		let areas: CbctAreaMeasurement[] = [];
		let activeArea: CbctActiveAreaDraft | null = null;
		let arrows: CbctArrowAnnotation[] = [];
		let activeArrow: CbctPendingArrowDraft | null = null;
		let pendingDraft: CbctPendingArrowDraft | null = null;
		let selected: CbctMeasurementRuler | CbctAngleMeasurement | CbctProbeMarker | CbctAreaMeasurement | CbctArrowAnnotation | null = null;

		const makeCtx = (px: { x: number; y: number }, selectedId: string | null = null): MeasurementInteractionContext => ({
			volume: vol,
			plane: "axial",
			canvas: makeDummyCanvas(64, 64),
			pointerPx: px,
			currentTransform: DEFAULT_VIEWPORT_TRANSFORM,
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: { axialAngleDeg: 0, coronalTiltDeg: 0, sagittalTiltDeg: 0 },
			rulers: [],
			setRulers: () => {},
			angles: [],
			setAngles: () => {},
			probeMarkers: [],
			setProbeMarkers: () => {},
			activeRuler: null,
			setActiveRuler: () => {},
			activeAngle: null,
			setActiveAngle: () => {},
			activeProbe: null,
			setActiveProbe: () => {},
			areaMeasurements: areas,
			setAreaMeasurements: (act) => {
				areas = typeof act === "function" ? act(areas) : act;
			},
			activeArea,
			setActiveArea: (act) => {
				activeArea = typeof act === "function" ? act(activeArea) : act;
			},
			arrowAnnotations: arrows,
			setArrowAnnotations: (act) => {
				arrows = typeof act === "function" ? act(arrows) : act;
			},
			activeArrow,
			setActiveArrow: (act) => {
				activeArrow = typeof act === "function" ? act(activeArrow) : act;
			},
			setPendingArrowDraft: (act) => {
				pendingDraft = typeof act === "function" ? act(pendingDraft) : act;
			},
			selectedMeasurementId: selectedId,
			setSelectedMeasurement: (act) => {
				selected = typeof act === "function" ? act(selected) : act;
			},
			setDraggingMeasurementHandle: () => {},
		});

		handleMeasurementCreationMouseDown("area", makeCtx({ x: 10, y: 10 }));
		handleMeasurementCreationMouseDown("area", makeCtx({ x: 26, y: 10 }));
		handleMeasurementCreationMouseDown("area", makeCtx({ x: 26, y: 22 }));
		assert.equal(activeArea?.pointsMm.length, 3);
		// Click back near first vertex to close polygon
		handleMeasurementCreationMouseDown("area", makeCtx({ x: 11, y: 11 }));
		assert.equal(activeArea, null);
		assert.equal(areas.length, 1);
		assert.ok((areas[0]?.areaMm2 ?? 0) > 80);

		// Two clicks create pending arrow draft in clear space (separate from the polygon)
		handleMeasurementCreationMouseDown("arrow_label", makeCtx({ x: 42, y: 40 }));
		assert.ok(activeArrow !== null);
		handleMeasurementCreationMouseDown("arrow_label", makeCtx({ x: 58, y: 54 }));
		assert.equal(activeArrow, null);
		assert.ok(pendingDraft !== null);
		const createdArrow = createArrowAnnotation("ar-live", "axial", pendingDraft.tipMm, pendingDraft.tailMm, "Апекс 36");
		assert.ok(createdArrow !== null);
		arrows = [createdArrow];

		// Hit-test selection on polygon and arrow independently, then delete triggers
		const areaHit = hitTestAreaOrArrow({ x: 20, y: 14 }, "axial", vol, DEFAULT_VIEWPORT_TRANSFORM, areas, arrows, null);
		assert.equal(areaHit?.type, "area_polygon");
		assert.equal(areaHit?.isDeleteButtonHit, false);
		assert.equal(handleMeasurementMouseDownHits(makeCtx({ x: 20, y: 14 }, null)), true);
		assert.equal(selected?.id, areas[0]?.id);

		const arrowHit = hitTestAreaOrArrow({ x: 50, y: 47 }, "axial", vol, DEFAULT_VIEWPORT_TRANSFORM, areas, arrows, null);
		assert.equal(arrowHit?.type, "arrow_note");
		assert.equal(arrowHit?.isDeleteButtonHit, false);
		assert.equal(handleMeasurementMouseDownHits(makeCtx({ x: 50, y: 47 }, null)), true);
		assert.equal(selected?.id, "ar-live");

		const areaLayout = computeAreaBadgeLayout(
			[
				{ x: 10, y: 10 },
				{ x: 26, y: 10 },
				{ x: 26, y: 22 },
			],
			areas[0]?.areaMm2 ?? 0,
			true,
		);
		assert.equal(handleMeasurementMouseDownHits(makeCtx({ x: areaLayout.delBtnX, y: areaLayout.cy }, areas[0]?.id ?? null)), true);
		assert.equal(areas.length, 0);

		const arrowLayout = computeArrowBadgeLayout({ x: 58, y: 54 }, "Апекс 36", true, { width: 64, height: 64 });
		assert.equal(handleMeasurementMouseDownHits(makeCtx({ x: arrowLayout.delBtnX, y: arrowLayout.delBtnY }, "ar-live")), true);
		assert.equal(arrows.length, 0);

		// Canvas2D render emits exact comma-formatted mm² and sanitized plain text (and skips hidden)
		const rec = makeRecordingCanvasCtx();
		drawCbctAreaMeasurement(rec.ctx, [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }], 42.5, true, false, false, true);
		drawCbctArrowAnnotation(rec.ctx, { x: 10, y: 10 }, { x: 60, y: 40 }, "Канал рядом", true, false, true);
		assert.ok(rec.texts.includes("42,5 мм²"));
		assert.ok(rec.texts.includes("Канал рядом"));

		const hiddenRec = makeRecordingCanvasCtx();
		drawCbctAreaMeasurement(hiddenRec.ctx, [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }], 42.5, false, false, false, false);
		drawCbctArrowAnnotation(hiddenRec.ctx, { x: 10, y: 10 }, { x: 60, y: 40 }, "Скрыто", false, false, false);
		assert.equal(hiddenRec.actions.length, 0);

		// Darkroom inline prompt renders without disabled button and without primary duplicate
		const promptHtml = renderToStaticMarkup(
			React.createElement(CbctArrowLabelPrompt, { isOpen: true, onSave: () => {}, onCancel: () => {} }),
		);
		assert.ok(promptHtml.includes('data-testid="cbct-arrow-label-input"'));
		assert.ok(promptHtml.includes('data-testid="cbct-arrow-label-save-btn"'));
		assert.ok(promptHtml.includes('data-testid="cbct-arrow-label-cancel-btn"'));
		assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(promptHtml), false);
		assert.equal(promptHtml.includes("bg-[var(--primary)]"), false);
		assert.equal(renderToStaticMarkup(React.createElement(CbctArrowLabelPrompt, { isOpen: false, onSave: () => {}, onCancel: () => {} })), "");
		assert.equal(selectedTools.length, 0);
	});

	it("5. Round-trips area_polygon and arrow_note through ImagingViewerAnnotation without breaking 1-point roiCircles", () => {
		const annotations = cbctMeasurementsToViewerAnnotations({
			roiCircles: [{ id: "roi-legacy", plane: "axial", centerMm: { x: 1, y: 2, z: 3 }, radiusMm: 2.5, isVisible: true }],
			areaMeasurements: [
				{
					id: "area-rt",
					plane: "coronal",
					pointsMm: [
						{ x: 0, y: 2, z: 0 },
						{ x: 6, y: 2, z: 0 },
						{ x: 6, y: 2, z: 4 },
					],
					areaMm2: 12.0,
					perimeterMm: 17.2,
					fdiTooth: "26",
					isVisible: false,
				},
			],
			arrowAnnotations: [
				{
					id: "arrow-rt",
					plane: "sagittal",
					tipMm: { x: 3, y: 4, z: 5 },
					tailMm: { x: 3, y: 12, z: 11 },
					text: "Дефект кости",
					fdiTooth: "46",
					isVisible: true,
				},
			],
			nowIso: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(annotations.length, 3);
		const restored = viewerAnnotationsToCbctMeasurements(annotations);
		assert.equal(restored.roiCircles.length, 1);
		assert.equal(restored.roiCircles[0]?.id, "roi-legacy");
		assert.equal(restored.areaMeasurements.length, 1);
		assert.equal(restored.areaMeasurements[0]?.areaMm2, 12);
		assert.equal(restored.areaMeasurements[0]?.plane, "coronal");
		assert.equal(restored.areaMeasurements[0]?.fdiTooth, "26");
		assert.equal(restored.areaMeasurements[0]?.isVisible, false);
		assert.equal(restored.arrowAnnotations.length, 1);
		assert.equal(restored.arrowAnnotations[0]?.text, "Дефект кости");
		assert.equal(restored.arrowAnnotations[0]?.plane, "sagittal");
		assert.equal(restored.arrowAnnotations[0]?.fdiTooth, "46");

		const entries = buildCbctMeasurementRegistry({
			areaMeasurements: restored.areaMeasurements,
			arrowAnnotations: restored.arrowAnnotations,
		});
		assert.equal(entries[0]?.kind, "area_polygon");
		assert.equal(entries[0]?.primaryValueLabel, "12,0 мм²");
		assert.equal(entries[1]?.kind, "arrow_note");
		assert.equal(entries[1]?.label, "Дефект кости");
		assert.equal(entries[1]?.primaryValueLabel, "10,0 мм");
	});

	it("6. Preserves softVacHU === -1000 vacuum floor in CPU non-R4 slab and eliminates GLSL smoothstep edge inversion", () => {
		assert.equal(resolvePanoramicSoftVacHU(-1000), -1000);
		assert.equal(resolvePanoramicSoftVacHU(-1050), -1000);
		assert.equal(resolvePanoramicSoftVacHU(-500), -950);

		const vol = makeUniformVolume(-1000);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 6.5, 0);
		const res = reconstructPanoramicView(vol, arch, {
			widthPx: 48,
			heightPx: 24,
			heightMm: 28,
			centerZMm: 0,
			projectionMode: "ray_sum",
			airCutoffHU: -1000,
			autoExposure: false,
			windowWidth: 2600,
			windowLevel: 720,
			opgExtendRetromolarMm: 0,
		});
		let maxLuma = 0;
		for (let i = 0; i < res.pixelData.length; i += 4) {
			const v = res.pixelData[i] ?? 0;
			if (v > maxLuma) maxLuma = v;
		}
		assert.equal(maxLuma, 0, "Uniform -1000 HU vacuum in non-R4 ray_sum must render pure #000 (zero -1450 HU gray fog)");

		for (const [name, src] of [
			["r16i", CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER],
			["r16f", CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F],
		] as const) {
			assert.ok(
				src.includes("max(softVacHU + 110.0, u_airCutoffHU + 80.0)"),
				`${name}: hybridBlend smoothstep must guard edge1 > edge0 at airCutoffHU=-1000`,
			);
			assert.ok(
				src.includes("max(softVacHU + 10.0, u_airCutoffHU + 50.0)"),
				`${name}: airW smoothstep must guard edge1 > edge0 at airCutoffHU=-1050`,
			);
		}
	});
});
