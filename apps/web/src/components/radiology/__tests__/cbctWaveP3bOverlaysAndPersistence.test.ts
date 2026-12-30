import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPanoArchSampleField, computeOcclusalTiltZOffsetMm } from "@dental/shared/radiology";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	generateCrossSectionSlices,
	mapSliceToPanoramicX,
	project3DNerveToPanorama,
	reconstructPanoramicView,
} from "../dentalCurveEngine";
import {
	buildPanoArchGeometry,
	panoramicWorldMmToSlicePx,
} from "../cbctCoordinateMath";
import {
	ROMEXIS_COLORS,
	createEmptyCbctVolume,
	DEFAULT_VIEWPORT_TRANSFORM,
} from "../cbctMprMath";
import { renderNerveProjection } from "../mpr/curvedOverlay/panoramicNerveRenderer";
import { renderImplantProjection } from "../mpr/curvedOverlay/panoramicImplantRenderer";
import { renderFanTicks } from "../mpr/curvedOverlay/panoramicTicksRenderer";
import { drawPanoramicWorldPass } from "../mpr/curvedOverlay/panoramicWorldPass";
import { drawPanoramicScreenPass } from "../mpr/curvedOverlay/panoramicScreenPass";
import { getPanoPointerWorldMm } from "../mpr/curvedViewport/curveSplineMath";
import {
	hitTestPanoramicHandles,
	hitTestPanoramicObjects,
} from "../mpr/curvedViewport/panoramicMeasurementInteraction";
import {
	buildCbctViewerStateStorageKey,
	buildDicomIjkToWorldMatrix4x4,
	loadCbctViewerStateSidecar,
	saveCbctViewerStateSidecar,
	type CbctGeometryFingerprint,
	type CbctViewerStateStorageLike,
} from "../mpr/session/cbctSessionSidecar";
import {
	buildDefaultCbctViewerState,
	resolvePanoTroughPresetFromThickness,
} from "../studioModal/useCbctStudioViewerPersistence";
import { CANONICAL_CBCT_SETTINGS } from "../cbctLutMath";
import { performCbctPlanningAudit } from "../nerveSafety/nerveProtocolFormatter";
import { findImplantSpec } from "../implantSafetyEngine";
import { buildCbctReportData } from "../cbctExportEngine";
import { renderCbctReportHtml } from "../cbctReportHtmlTemplate";
import { analyzeMischBoneQuality } from "../boneDensityMischMath";

interface StrokeRecord {
	readonly strokeStyle: string;
	readonly lineWidth: number;
	readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

interface ArcRecord {
	readonly x: number;
	readonly y: number;
	readonly r: number;
}

function createRecordingCtx(width: number, height: number): {
	readonly ctx: CanvasRenderingContext2D;
	readonly strokes: StrokeRecord[];
	readonly arcs: ArcRecord[];
} {
	const strokes: StrokeRecord[] = [];
	const arcs: ArcRecord[] = [];
	let currentPoints: Array<{ x: number; y: number }> = [];
	const canvasStub: Partial<HTMLCanvasElement> = { width, height };
	const noop = () => {};
	const raw: Partial<CanvasRenderingContext2D> = {
		canvas: canvasStub as HTMLCanvasElement,
		strokeStyle: "",
		fillStyle: "",
		lineWidth: 1,
		font: "",
		textAlign: "left",
		textBaseline: "alphabetic",
		save: noop,
		restore: noop,
		translate: noop,
		scale: noop,
		setLineDash: noop,
		closePath: noop,
		fill: noop,
		rect: noop,
		roundRect: noop,
		fillRect: noop,
		strokeRect: noop,
		fillText: noop,
		measureText: (text: string) => ({ width: text.length * 6 }) as TextMetrics,
		beginPath: () => {
			currentPoints = [];
		},
		moveTo: (x: number, y: number) => {
			currentPoints.push({ x, y });
		},
		lineTo: (x: number, y: number) => {
			currentPoints.push({ x, y });
		},
		stroke: () => {
			strokes.push({
				strokeStyle: String(raw.strokeStyle),
				lineWidth: Number(raw.lineWidth),
				points: [...currentPoints],
			});
		},
		arc: (x: number, y: number, r: number) => {
			arcs.push({ x, y, r });
		},
	};
	return { ctx: raw as CanvasRenderingContext2D, strokes, arcs };
}

function makeMemoryStorage(): CbctViewerStateStorageLike {
	const map = new Map<string, string>();
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, val) => {
			map.set(key, val);
		},
		removeItem: (key) => {
			map.delete(key);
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
	return {
		seriesUid,
		shapeIjk: [320, 320, 240],
		matrixIjkToWorld4x4: matrix,
	};
}

function makeTiltedArch(pitchDeg: number, rollDeg: number) {
	const base = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, -5.0);
	return {
		...base,
		occlusalPlaneTilt: {
			centerZMm: -5.0,
			slopeXMmPerMm: Math.tan((rollDeg * Math.PI) / 180),
			slopeYMmPerMm: Math.tan((pitchDeg * Math.PI) / 180),
			pitchDeg,
			rollDeg,
			isCorrected: true,
		},
	};
}

describe("CBCT Wave P3b: Overlays extended-arch sync, enableVariableTrough persistence & 043/u purge", () => {
	it("1. Syncs nerve projection curve & control dots to opgStartExtendMm >= 14 mm and ±10° occlusal tilt (< 0.5 mm error)", () => {
		const vol = createEmptyCbctVolume(160, 160, 90, 1.0, -1000);
		for (const [pitchDeg, rollDeg] of [
			[10, -10],
			[-10, 10],
		] as const) {
			const tiltedArch = makeTiltedArch(pitchDeg, rollDeg);
			const pano = reconstructPanoramicView(vol, tiltedArch, {
				widthPx: 600,
				heightPx: 300,
				heightMm: 74.0,
				centerZMm: -5.0,
			});
			assert.ok((pano.opgStartExtendMm ?? 0) >= 14.0 - 0.1, `Expected start extend ~14 mm, got ${pano.opgStartExtendMm}`);
			assert.ok((pano.opgSplinePointsMm?.length ?? 0) > tiltedArch.splinePointsMm.length);

			const archGeo = buildPanoArchGeometry(tiltedArch, pano, tiltedArch.totalArcLengthMm);
			assert.ok(archGeo);
			const pxPerMmX = pano.widthPx / archGeo.totalArcLengthMm;
			const pxPerMmY = pano.heightPx / (pano.heightMm ?? 74.0);

			const a48 = tiltedArch.anchors.find((a) => a.toothFdi === "48");
			const a43 = tiltedArch.anchors.find((a) => a.toothFdi === "43");
			const a38 = tiltedArch.anchors.find((a) => a.toothFdi === "38");
			assert.ok(a48 && a43 && a38);
			const nervePts = [
				{ x: a48.positionMm.x, y: a48.positionMm.y, z: -12.0 },
				{ x: a43.positionMm.x, y: a43.positionMm.y, z: -14.0 },
				{ x: a38.positionMm.x, y: a38.positionMm.y, z: -11.0 },
			];

			const { ctx, strokes, arcs } = createRecordingCtx(pano.widthPx, pano.heightPx);
			renderNerveProjection(ctx, nervePts, nervePts, tiltedArch, pano);
			const mainCurve = strokes.find((s) => s.strokeStyle === "#ef4444" && s.lineWidth === 2.0);
			assert.ok(mainCurve && mainCurve.points.length === 3, "Expected red nerve curve stroke with 3 points");
			assert.equal(arcs.length, 3, "Expected 3 nerve control point dots");

			const flatArch = { ...tiltedArch, occlusalPlaneTilt: undefined };
			const legacyProj = project3DNerveToPanorama(nervePts, flatArch, pano.widthPx, pano.heightPx, {
				heightMm: pano.heightMm ?? 74.0,
				centerZMm: pano.centerZMm ?? -5.0,
			});

			let maxLegacyXDriftMm = 0;
			let maxLegacyZDriftMm = 0;
			for (let i = 0; i < nervePts.length; i++) {
				const pt = nervePts[i]!;
				const expected = panoramicWorldMmToSlicePx(pt, pano, archGeo.totalArcLengthMm, { archGeometry: archGeo });
				const curvePt = mainCurve.points[i]!;
				const dotPt = arcs[i]!;
				const curveErrMm = Math.hypot((curvePt.x - expected.x) / pxPerMmX, (curvePt.y - expected.y) / pxPerMmY);
				const dotErrMm = Math.hypot((dotPt.x - expected.x) / pxPerMmX, (dotPt.y - expected.y) / pxPerMmY);
				assert.ok(curveErrMm < 0.5, `Nerve curve tilt(${pitchDeg},${rollDeg}) pt${i} err=${curveErrMm.toFixed(3)} mm`);
				assert.ok(dotErrMm < 0.5, `Nerve control dot tilt(${pitchDeg},${rollDeg}) pt${i} err=${dotErrMm.toFixed(3)} mm`);

				const legPt = legacyProj.projectedPoints[i]!;
				maxLegacyXDriftMm = Math.max(maxLegacyXDriftMm, Math.abs(legPt.x - expected.x) / pxPerMmX);
				maxLegacyZDriftMm = Math.max(maxLegacyZDriftMm, Math.abs(legPt.y - expected.y) / pxPerMmY);
			}
			assert.ok(maxLegacyXDriftMm >= 2.0, `Expected legacy unextended X drift >= 2 mm, got ${maxLegacyXDriftMm.toFixed(2)}`);
			assert.ok(maxLegacyZDriftMm >= 2.0, `Expected legacy flat Z drift >= 2 mm, got ${maxLegacyZDriftMm.toFixed(2)}`);
		}
	});

	it("2. Syncs project3DNerveToPanorama with opgStartExtendMm-only fallback (no opgSplinePointsMm)", () => {
		const arch = makeTiltedArch(10, -10);
		const a48 = arch.anchors.find((a) => a.toothFdi === "48");
		assert.ok(a48);
		const extMm = 14.0;
		const extArcLen = arch.totalArcLengthMm + 2 * extMm;
		const res = project3DNerveToPanorama(
			[{ x: a48.positionMm.x, y: a48.positionMm.y, z: -5.0 }],
			arch,
			600,
			300,
			{
				heightMm: 74.0,
				centerZMm: -5.0,
				opgStartExtendMm: extMm,
				opgArcLengthMm: extArcLen,
			},
		);
		const pt = res.projectedPoints[0];
		assert.ok(pt);
		const expectedX = (extMm / extArcLen) * 599;
		const pxPerMmX = 599 / extArcLen;
		assert.ok(Math.abs(pt.x - expectedX) / pxPerMmX < 0.5, `Expected start-extend X=${expectedX.toFixed(1)}, got ${pt.x}`);

		// Verify renderNerveProjection also preserves opgStartExtendMm when opgSplinePointsMm is absent
		const { ctx: fbNerveCtx, strokes: fbNerveStrokes, arcs: fbNerveArcs } = createRecordingCtx(600, 300);
		renderNerveProjection(
			fbNerveCtx,
			[
				{ x: a48.positionMm.x, y: a48.positionMm.y, z: -5.0 },
				{ x: a48.positionMm.x, y: a48.positionMm.y, z: -8.0 },
			],
			[{ x: a48.positionMm.x, y: a48.positionMm.y, z: -5.0 }],
			arch,
			{
				widthPx: 600,
				heightPx: 300,
				focalThicknessMm: 12.0,
				heightMm: 74.0,
				centerZMm: -5.0,
				pixelData: new Uint8ClampedArray(0),
				toothMarkersOnPano: [],
				opgStartExtendMm: extMm,
				opgArcLengthMm: extArcLen,
			},
		);
		const fbCurve = fbNerveStrokes.find((s) => s.strokeStyle === "#ef4444" && s.lineWidth === 2.0);
		assert.ok(fbCurve && fbCurve.points[0] && fbNerveArcs[0]);
		assert.ok(Math.abs(fbCurve.points[0].x - expectedX) / pxPerMmX < 0.5, `renderNerveProjection curve offset-only drift: ${fbCurve.points[0].x} vs ${expectedX}`);
		assert.ok(Math.abs(fbNerveArcs[0].x - expectedX) / pxPerMmX < 0.5, `renderNerveProjection dot offset-only drift: ${fbNerveArcs[0].x} vs ${expectedX}`);
	});

	it("3. Syncs renderImplantProjection & renderFanTicks with extended retromolar wings and ±10° tilt", () => {
		const vol = createEmptyCbctVolume(160, 160, 90, 1.0, -1000);
		const tiltedArch = makeTiltedArch(10, -10);
		const crossSections = generateCrossSectionSlices(vol, tiltedArch, 2.0, -5.0, {
			widthMm: 24,
			heightMm: 30,
			pixelSpacingMm: 0.25,
		});
		const pano = reconstructPanoramicView(vol, tiltedArch, {
			widthPx: 600,
			heightPx: 300,
			heightMm: 74.0,
			centerZMm: -5.0,
		});
		assert.ok((pano.opgStartExtendMm ?? 0) >= 14.0 - 0.1);
		const archGeo = buildPanoArchGeometry(tiltedArch, pano, tiltedArch.totalArcLengthMm);
		assert.ok(archGeo);
		const pxPerMmX = pano.widthPx / archGeo.totalArcLengthMm;
		const pxPerMmY = pano.heightPx / (pano.heightMm ?? 74.0);

		const slice48 = crossSections[0]!;
		const entry3D = { x: slice48.centerPointMm.x, y: slice48.centerPointMm.y, z: -2.0 };
		const apex3D = { x: slice48.centerPointMm.x, y: slice48.centerPointMm.y, z: -12.0 };

		const { ctx: impCtx, strokes: impStrokes } = createRecordingCtx(pano.widthPx, pano.heightPx);
		const res = renderImplantProjection(
			impCtx,
			slice48,
			{ entry3D, apex3D, platformDiameterMm: 4.0, apexDiameterMm: 3.2 },
			pano,
			tiltedArch,
			{ isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 4.0, clinicalMessageRu: "OK" },
		);

		const expectedEntry = panoramicWorldMmToSlicePx(entry3D, pano, archGeo.totalArcLengthMm, { archGeometry: archGeo });
		const expectedApex = panoramicWorldMmToSlicePx(apex3D, pano, archGeo.totalArcLengthMm, { archGeometry: archGeo });
		const centerline = impStrokes.find((s) => s.strokeStyle === "#ffffff" && s.lineWidth === 1.1);
		assert.ok(centerline && centerline.points.length === 2);

		const entryErrMm = Math.hypot((res.panoX - expectedEntry.x) / pxPerMmX, (res.yEntryPx - expectedEntry.y) / pxPerMmY);
		const apexErrMm = Math.hypot((centerline.points[1]!.x - expectedApex.x) / pxPerMmX, (centerline.points[1]!.y - expectedApex.y) / pxPerMmY);
		assert.ok(entryErrMm < 0.5, `Implant entry err=${entryErrMm.toFixed(3)} mm`);
		assert.ok(apexErrMm < 0.5, `Implant apex err=${apexErrMm.toFixed(3)} mm`);

		// Verify legacy unextended path drifted significantly
		const legacyX = mapSliceToPanoramicX(slice48, pano.widthPx, tiltedArch.totalArcLengthMm);
		const legacyZPx = (((pano.centerZMm ?? -5.0) + (pano.heightMm ?? 74.0) / 2.0 - entry3D.z) / (pano.heightMm ?? 74.0)) * pano.heightPx;
		assert.ok(Math.abs(legacyX - expectedEntry.x) / pxPerMmX >= 10.0, "Legacy implant X must drift >= 10 mm");
		assert.ok(Math.abs(legacyZPx - expectedEntry.y) / pxPerMmY >= 2.0, "Legacy implant Z must drift >= 2 mm");

		// Fan ticks sync
		const { ctx: tickCtx, strokes: tickStrokes } = createRecordingCtx(pano.widthPx, pano.heightPx);
		renderFanTicks(tickCtx, crossSections, slice48, pano, tiltedArch, null, pano.heightPx);
		const activeLine = tickStrokes.find((s) => s.strokeStyle === ROMEXIS_COLORS.crossSection && s.lineWidth === 2.0);
		assert.ok(activeLine && activeLine.points.length === 2);
		const expectedSliceX = panoramicWorldMmToSlicePx(slice48.centerPointMm, pano, archGeo.totalArcLengthMm, { archGeometry: archGeo }).x;
		assert.ok(Math.abs(activeLine.points[0]!.x - expectedSliceX) / pxPerMmX < 0.5, "Active tick line must align with extended slice 48");
		assert.ok(Math.abs(legacyX - activeLine.points[0]!.x) / pxPerMmX >= 10.0, "Legacy unextended tick must drift >= 10 mm");

		// Offset-only fallback for renderFanTicks when opgSplinePointsMm is absent
		const { ctx: fbCtx, strokes: fbStrokes } = createRecordingCtx(pano.widthPx, pano.heightPx);
		renderFanTicks(
			fbCtx,
			crossSections,
			slice48,
			{ ...pano, opgSplinePointsMm: undefined, opgStartExtendMm: 14.0, opgArcLengthMm: tiltedArch.totalArcLengthMm + 28.0 },
			tiltedArch,
			null,
			pano.heightPx,
		);
		const fbActive = fbStrokes.find((s) => s.strokeStyle === ROMEXIS_COLORS.crossSection && s.lineWidth === 2.0);
		assert.ok(fbActive && fbActive.points[0]);
		const fbExpectedX = (14.0 / (tiltedArch.totalArcLengthMm + 28.0)) * (pano.widthPx - 1);
		assert.ok(Math.abs(fbActive.points[0].x - fbExpectedX) < 1.5);
	});

	it("4. Renders tilted axial reference curve & slab ribbon in drawPanoramicWorldPass (flat arch stays straight)", () => {
		const vol = createEmptyCbctVolume(160, 160, 90, 1.0, -1000);
		const tiltedArch = makeTiltedArch(10, -10);
		const pano = reconstructPanoramicView(vol, tiltedArch, {
			widthPx: 600,
			heightPx: 300,
			heightMm: 74.0,
			centerZMm: -5.0,
		});
		const archGeo = buildPanoArchGeometry(tiltedArch, pano, tiltedArch.totalArcLengthMm);
		assert.ok(archGeo);
		const field = buildPanoArchSampleField(archGeo.splinePointsMm);
		const pxPerMmY = pano.heightPx / (pano.heightMm ?? 74.0);

		const { ctx, strokes } = createRecordingCtx(pano.widthPx, pano.heightPx);
		drawPanoramicWorldPass(ctx, {
			activePano: pano,
			volume: vol,
			crosshairMm: { x: 0, y: 0, z: -5.0 },
			transform: DEFAULT_VIEWPORT_TRANSFORM,
			slabMode: "mip",
			slabThicknessMm: 4.0,
			interpolatedNerve3D: [],
			archCurve: tiltedArch,
			nervePoints: [],
			studioMode: "panoramic",
			activeCrossSection: null,
			implant3DWorld: null,
			nerveAuditResult: { isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 5, clinicalMessageRu: "OK" },
			crossSections: [],
			hoveredToothMarkerFdi: null,
			invertColors: false,
		});

		const axialCurve = strokes.find((s) => s.strokeStyle === ROMEXIS_COLORS.axial && s.lineWidth === 1.2);
		assert.ok(axialCurve && axialCurve.points.length >= 10, "Tilted axial reference must render as curved polyline");
		const ys = axialCurve.points.map((p) => p.y);
		const spanMm = (Math.max(...ys) - Math.min(...ys)) / pxPerMmY;
		assert.ok(spanMm >= 4.0, `Expected tilted axial curve vertical span >= 4 mm, got ${spanMm.toFixed(2)} mm`);

		// Verify endpoints match computeOcclusalTiltZOffsetMm formula < 0.5 mm
		const firstSpline = archGeo.splinePointsMm[0]!;
		const expectedZOff0 = computeOcclusalTiltZOffsetMm(firstSpline.x, firstSpline.y, tiltedArch.occlusalPlaneTilt, field.arcCentroid);
		const expectedY0 = (((pano.centerZMm ?? -5.0) + (pano.heightMm ?? 74.0) / 2.0 - (-5.0 - expectedZOff0)) / (pano.heightMm ?? 74.0)) * pano.heightPx;
		assert.ok(Math.abs(axialCurve.points[0]!.y - expectedY0) / pxPerMmY < 0.5);

		// Slab borders should also be stroked when slabThicknessMm > 1.0
		const slabBorders = strokes.filter((s) => s.strokeStyle === ROMEXIS_COLORS.axialRgba(0.6));
		assert.equal(slabBorders.length, 2, "Expected upper and lower curved slab corridor borders");

		// Flat arch keeps exact straight horizontal line
		const flatArch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, -5.0);
		const flatPano = reconstructPanoramicView(vol, flatArch, {
			widthPx: 600,
			heightPx: 300,
			heightMm: 74.0,
			centerZMm: -5.0,
		});
		const { ctx: flatCtx, strokes: flatStrokes } = createRecordingCtx(flatPano.widthPx, flatPano.heightPx);
		drawPanoramicWorldPass(flatCtx, {
			activePano: flatPano,
			volume: vol,
			crosshairMm: { x: 0, y: 0, z: -5.0 },
			transform: DEFAULT_VIEWPORT_TRANSFORM,
			slabMode: "single",
			slabThicknessMm: 1.0,
			interpolatedNerve3D: [],
			archCurve: flatArch,
			nervePoints: [],
			studioMode: "panoramic",
			activeCrossSection: null,
			implant3DWorld: null,
			nerveAuditResult: { isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 5, clinicalMessageRu: "OK" },
			crossSections: [],
			hoveredToothMarkerFdi: null,
			invertColors: false,
		});
		const flatLine = flatStrokes.find((s) => s.strokeStyle === ROMEXIS_COLORS.axial && s.lineWidth === 1.2);
		assert.ok(flatLine && flatLine.points.length === 2);
		assert.equal(flatLine.points[0]!.y, flatLine.points[1]!.y);
	});

	it("5. Persists enableVariableTrough honestly (8.5 mm fixed, legacy 12.0 mm & 12.0 mm variable) and keeps legacy records backward-compatible", () => {
		const storage = makeMemoryStorage();
		const geom = makeGeometry("1.2.840.10008.wave-p3b");
		const defaults = buildDefaultCbctViewerState(CANONICAL_CBCT_SETTINGS);
		assert.equal(defaults.enableVariableTrough, false);
		assert.equal(defaults.panoThicknessMm, 6.5);

		// Case A: Manual thickness 8.5 mm with enableVariableTrough: false MUST NOT become "variable" on reload
		saveCbctViewerStateSidecar({
			organizationId: "org-p3b",
			geometry: geom,
			state: {
				...defaults,
				panoThicknessMm: 8.5,
				enableVariableTrough: false,
			},
			storage,
		});
		const loadedFixed = loadCbctViewerStateSidecar({
			organizationId: "org-p3b",
			currentGeometry: geom,
			storage,
		});
		assert.equal(loadedFixed.status, "loaded");
		assert.equal(loadedFixed.state?.panoThicknessMm, 8.5);
		assert.equal(loadedFixed.state?.enableVariableTrough, false);
		assert.equal(
			resolvePanoTroughPresetFromThickness(
				loadedFixed.state?.panoThicknessMm ?? 6.5,
				loadedFixed.state?.enableVariableTrough,
			),
			"6.5mm",
		);

		// Case A2: Explicit legacy 12.0 mm sidecar with enableVariableTrough: false MUST reload honestly as 12.0 / "12mm"
		saveCbctViewerStateSidecar({
			organizationId: "org-p3b",
			geometry: geom,
			state: {
				...defaults,
				panoThicknessMm: 12.0,
				enableVariableTrough: false,
			},
			storage,
		});
		const loadedLegacy12 = loadCbctViewerStateSidecar({
			organizationId: "org-p3b",
			currentGeometry: geom,
			storage,
		});
		assert.equal(loadedLegacy12.status, "loaded");
		assert.equal(loadedLegacy12.state?.panoThicknessMm, 12.0);
		assert.equal(loadedLegacy12.state?.enableVariableTrough, false);
		assert.equal(
			resolvePanoTroughPresetFromThickness(
				loadedLegacy12.state?.panoThicknessMm ?? 6.5,
				loadedLegacy12.state?.enableVariableTrough,
			),
			"12mm",
		);

		// Case B: Explicit variable mode at 12.0 mm stays "variable" on reload
		saveCbctViewerStateSidecar({
			organizationId: "org-p3b",
			geometry: geom,
			state: {
				...defaults,
				panoThicknessMm: 12.0,
				enableVariableTrough: true,
			},
			storage,
		});
		const loadedVar = loadCbctViewerStateSidecar({
			organizationId: "org-p3b",
			currentGeometry: geom,
			storage,
		});
		assert.equal(loadedVar.status, "loaded");
		assert.equal(loadedVar.state?.enableVariableTrough, true);
		assert.equal(resolvePanoTroughPresetFromThickness(12.0, loadedVar.state?.enableVariableTrough), "variable");

		// Case C: Legacy sidecar without enableVariableTrough loads cleanly with soft fallback
		const legacyKey = buildCbctViewerStateStorageKey("org-p3b", "1.2.840.10008.legacy-no-flag");
		const legacyGeom = makeGeometry("1.2.840.10008.legacy-no-flag");
		storage.setItem(
			legacyKey,
			JSON.stringify({
				format: "dente-cbct-viewer-state",
				schemaVersion: 1,
				organizationId: "org-p3b",
				savedAtIso: "2026-12-01T10:00:00.000Z",
				lastUsedMs: 1_700_000_000_000,
				geometry: legacyGeom,
				state: {
					panoProjectionMode: "film_opg",
					panoThicknessMm: 15.0,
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
		const loadedLegacy = loadCbctViewerStateSidecar({
			organizationId: "org-p3b",
			currentGeometry: legacyGeom,
			storage,
		});
		assert.equal(loadedLegacy.status, "loaded");
		assert.equal(loadedLegacy.state?.enableVariableTrough, undefined);
		assert.equal(
			resolvePanoTroughPresetFromThickness(loadedLegacy.state?.panoThicknessMm ?? 6.5, loadedLegacy.state?.enableVariableTrough),
			"variable",
		);
		assert.equal(resolvePanoTroughPresetFromThickness(6.5, undefined), "6.5mm");
		assert.equal(resolvePanoTroughPresetFromThickness(12.0, undefined), "12mm");
		assert.equal(resolvePanoTroughPresetFromThickness(1.0, undefined), "1mm");
		assert.equal(resolvePanoTroughPresetFromThickness(25.0, undefined), "25mm");

		// Case D: Non-boolean enableVariableTrough rejected as corrupt
		storage.setItem(
			legacyKey,
			JSON.stringify({
				format: "dente-cbct-viewer-state",
				schemaVersion: 1,
				organizationId: "org-p3b",
				savedAtIso: "2026-12-01T10:00:00.000Z",
				lastUsedMs: 1_700_000_000_000,
				geometry: legacyGeom,
				state: {
					panoProjectionMode: "film_opg",
					panoThicknessMm: 8.5,
					enableVariableTrough: "false",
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
		const loadedCorrupt = loadCbctViewerStateSidecar({
			organizationId: "org-p3b",
			currentGeometry: legacyGeom,
			storage,
		});
		assert.equal(loadedCorrupt.status, "corrupt");
	});

	it("6. Emits clinical Russian heading without 043/u code in nerveProtocolFormatter & A4 HTML report", () => {
		const spec = findImplantSpec("osstem", 4.0, 10.0);
		const pose = {
			entryPoint: { x: 0, y: 2.0 },
			angulationDeg: 0,
			implantSpec: spec,
			targetToothFdi: 46,
		};
		const huSampling = {
			coronalCrestalHU: 1100,
			trabecularCoreHU: 700,
			apicalBaseHU: 850,
			overallMeanHU: 880,
		};
		const audit = performCbctPlanningAudit({
			toothFdi: 46,
			implantPose: pose,
			huSampling,
			patientName: "Тестов Т.Т.",
		});
		assert.ok(audit.form043DiaryText.includes("МЕДИЦИНСКАЯ КАРТА ПРИЁМА"));
		assert.equal(/043\s*\/\s*[уУuU]/.test(audit.form043DiaryText), false);

		const report = buildCbctReportData({
			patientName: "Тестов Т.Т.",
			targetToothFdi: 46,
			implantPose: pose,
			mischResult: analyzeMischBoneQuality(huSampling, spec.diameterMm),
			huSampling,
			diary043Text: audit.form043DiaryText,
		});
		const html = renderCbctReportHtml(report);
		assert.ok(html.includes("МЕДИЦИНСКАЯ КАРТА ПРИЁМА"));
		assert.equal(/043\s*\/\s*[уУuU]/.test(html), false);
	});

	it("7. Syncs screen pass, pointer inverse, and handle/object hit-testing on offset-only fallback (no opgSplinePointsMm)", () => {
		const tiltedArch = makeTiltedArch(10, -10);
		const extMm = 14.0;
		const extArcLen = tiltedArch.totalArcLengthMm + 2 * extMm;
		const panoOffsetOnly = {
			widthPx: 600,
			heightPx: 300,
			focalThicknessMm: 12.0,
			heightMm: 74.0,
			centerZMm: -5.0,
			pixelData: new Uint8ClampedArray(0),
			toothMarkersOnPano: [],
			opgStartExtendMm: extMm,
			opgArcLengthMm: extArcLen,
		};
		const a48 = tiltedArch.anchors.find((a) => a.toothFdi === "48");
		const a38 = tiltedArch.anchors.find((a) => a.toothFdi === "38");
		assert.ok(a48 && a38);
		const archGeo = buildPanoArchGeometry(tiltedArch, panoOffsetOnly, tiltedArch.totalArcLengthMm);
		assert.ok(archGeo);
		const field = buildPanoArchSampleField(tiltedArch.splinePointsMm);
		const zOff48 = computeOcclusalTiltZOffsetMm(
			a48.positionMm.x,
			a48.positionMm.y,
			tiltedArch.occlusalPlaneTilt,
			field.arcCentroid,
		);
		const startPt = { x: a48.positionMm.x, y: a48.positionMm.y, z: -5.0 + zOff48 };
		const endPt = { x: a38.positionMm.x, y: a38.positionMm.y, z: -8.0 };
		const expectedStartX = (extMm / extArcLen) * panoOffsetOnly.widthPx;
		const expectedStartY = panoOffsetOnly.heightPx / 2.0;
		const pxPerMmX = panoOffsetOnly.widthPx / extArcLen;

		// 1. Inverse pointer mapping reverses offset-only extension against base spline length
		const recovered = getPanoPointerWorldMm(
			{ x: expectedStartX, y: expectedStartY },
			DEFAULT_VIEWPORT_TRANSFORM,
			panoOffsetOnly,
			tiltedArch.totalArcLengthMm,
			tiltedArch,
		);
		const ptrErrMm = Math.hypot(
			recovered.x - startPt.x,
			recovered.y - startPt.y,
			recovered.z - startPt.z,
		);
		assert.ok(ptrErrMm < 0.5, `Offset-only getPanoPointerWorldMm err=${ptrErrMm.toFixed(3)} mm`);

		// 2. Forward screen pass draws ruler start at exact offset-extended X/Y
		const ruler = {
			id: "r-offset-only",
			plane: "panoramic" as const,
			startMm: startPt,
			endMm: endPt,
			distanceMm: Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y, endPt.z - startPt.z),
		};
		const { ctx: screenCtx, strokes: screenStrokes } = createRecordingCtx(
			panoOffsetOnly.widthPx,
			panoOffsetOnly.heightPx,
		);
		drawPanoramicScreenPass(
			screenCtx,
			{
				activePano: panoOffsetOnly,
				volume: null,
				crosshairMm: { x: 0, y: 0, z: -5.0 },
				transform: DEFAULT_VIEWPORT_TRANSFORM,
				slabMode: "single",
				slabThicknessMm: 1.0,
				interpolatedNerve3D: [],
				archCurve: tiltedArch,
				nervePoints: [],
				studioMode: "panoramic",
				activeCrossSection: null,
				implant3DWorld: null,
				nerveAuditResult: { isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 5, clinicalMessageRu: "OK" },
				crossSections: [],
				hoveredToothMarkerFdi: null,
				invertColors: false,
				rulers: [ruler],
			},
			{ panoImplantX: null, panoImplantYEntry: null, panoImplantStatusColor: "#10b981" },
		);
		assert.ok(
			screenStrokes.some((s) => s.points.some((pt) => Math.hypot(pt.x - expectedStartX, pt.y - expectedStartY) < 1.5)),
			`drawPanoramicScreenPass must align start to offset-only X=${expectedStartX.toFixed(1)}, Y=${expectedStartY.toFixed(1)}`,
		);

		// 3. Handle & object hit-testing agree on offset-only ruler endpoint and miss naive x=0
		const hitHandle = hitTestPanoramicHandles(
			{ x: expectedStartX, y: expectedStartY },
			[ruler],
			[],
			panoOffsetOnly,
			DEFAULT_VIEWPORT_TRANSFORM,
			tiltedArch.totalArcLengthMm,
			tiltedArch,
		);
		assert.ok(hitHandle && hitHandle.id === "r-offset-only" && hitHandle.handleIndex === 0);
		assert.equal(
			hitTestPanoramicHandles(
				{ x: 0, y: expectedStartY },
				[ruler],
				[],
				panoOffsetOnly,
				DEFAULT_VIEWPORT_TRANSFORM,
				tiltedArch.totalArcLengthMm,
				tiltedArch,
			),
			null,
			"Unextended x=0 must NOT hit offset-extended tooth 48 handle",
		);
		const hitObject = hitTestPanoramicObjects(
			{ x: expectedStartX, y: expectedStartY },
			[ruler],
			[],
			panoOffsetOnly,
			DEFAULT_VIEWPORT_TRANSFORM,
			tiltedArch.totalArcLengthMm,
			tiltedArch,
		);
		assert.ok(hitObject && hitObject.id === "r-offset-only");
		assert.ok(expectedStartX / pxPerMmX >= extMm - 0.1);
	});
});
