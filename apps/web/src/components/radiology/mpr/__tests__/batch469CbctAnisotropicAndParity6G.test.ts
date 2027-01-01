import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	calculateAngleBetween3Points3D,
	getOrthogonalSliceGeometry,
	mapCanvasPointerToWorldMm,
	slicePxToWorldMm,
	worldMmToSlicePx,
	worldMmToSlicePxContinuous,
} from "../../cbctMprMath";
import { extractMprSlice } from "../../cbctOrthogonalSliceMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../../cbctObliqueMatrixMath";
import { computeGlSliceCoordinates } from "../webgl/CbctVolumeGlTextures";
import { drawCoronalMprOverlay } from "../cbctCoronalOverlayRenderer";
import { drawSagittalMprOverlay } from "../cbctSagittalOverlayRenderer";
import { renderAllSliceOverlays } from "../cbctSliceOverlaysRenderer";
import type { MprOverlayParams } from "../cbctOverlayTypes";

interface RecordedDrawOp {
	readonly op: string;
	readonly args: readonly unknown[];
	readonly alpha: number;
	readonly stroke: string;
	readonly fill: string;
	readonly lineWidth: number;
	readonly lineDash: readonly number[];
}

function createRecordingCanvasContext(width: number, height: number): {
	readonly ctx: CanvasRenderingContext2D;
	readonly ops: RecordedDrawOp[];
	readonly texts: Array<{ readonly text: string; readonly x: number; readonly y: number; readonly fill: string }>;
} {
	const ops: RecordedDrawOp[] = [];
	const texts: Array<{ readonly text: string; readonly x: number; readonly y: number; readonly fill: string }> = [];
	let fillStyle = "";
	let strokeStyle = "";
	let lineWidth = 1;
	let lineCap = "butt";
	let lineJoin = "miter";
	let font = "";
	let textAlign = "left";
	let textBaseline = "alphabetic";
	let globalAlpha = 1;
	let shadowColor = "";
	let shadowBlur = 0;
	let lineDash: number[] = [];

	const record =
		(op: string) =>
		(...args: readonly unknown[]) => {
			const normalizedArgs = args.map((arg) =>
				typeof arg === "number" ? Number(arg.toFixed(4)) : arg,
			);
			ops.push({
				op,
				args: normalizedArgs,
				alpha: Number(globalAlpha.toFixed(4)),
				stroke: strokeStyle,
				fill: fillStyle,
				lineWidth,
				lineDash: [...lineDash],
			});
			if (
				op === "fillText" &&
				typeof args[0] === "string" &&
				typeof args[1] === "number" &&
				typeof args[2] === "number"
			) {
				texts.push({ text: args[0], x: args[1], y: args[2], fill: fillStyle });
			}
		};

	const raw = {
		canvas: { width, height },
		save: record("save"),
		restore: record("restore"),
		translate: record("translate"),
		scale: record("scale"),
		rotate: record("rotate"),
		beginPath: record("beginPath"),
		closePath: record("closePath"),
		moveTo: record("moveTo"),
		lineTo: record("lineTo"),
		arc: record("arc"),
		ellipse: record("ellipse"),
		rect: record("rect"),
		roundRect: record("roundRect"),
		stroke: record("stroke"),
		fill: record("fill"),
		fillRect: record("fillRect"),
		strokeRect: record("strokeRect"),
		clearRect: record("clearRect"),
		setLineDash: (segments: readonly number[]) => {
			lineDash = [...segments];
			ops.push({
				op: "setLineDash",
				args: [...segments],
				alpha: Number(globalAlpha.toFixed(4)),
				stroke: strokeStyle,
				fill: fillStyle,
				lineWidth,
				lineDash: [...lineDash],
			});
		},
		fillText: record("fillText"),
		strokeText: record("strokeText"),
		measureText: (text: string) => ({ width: text.length * 7 }),
		get fillStyle() {
			return fillStyle;
		},
		set fillStyle(val: string) {
			fillStyle = val;
		},
		get strokeStyle() {
			return strokeStyle;
		},
		set strokeStyle(val: string) {
			strokeStyle = val;
		},
		get lineWidth() {
			return lineWidth;
		},
		set lineWidth(val: number) {
			lineWidth = val;
		},
		get lineCap() {
			return lineCap;
		},
		set lineCap(val: string) {
			lineCap = val;
		},
		get lineJoin() {
			return lineJoin;
		},
		set lineJoin(val: string) {
			lineJoin = val;
		},
		get font() {
			return font;
		},
		set font(val: string) {
			font = val;
		},
		get textAlign() {
			return textAlign;
		},
		set textAlign(val: string) {
			textAlign = val;
		},
		get textBaseline() {
			return textBaseline;
		},
		set textBaseline(val: string) {
			textBaseline = val;
		},
		get globalAlpha() {
			return globalAlpha;
		},
		set globalAlpha(val: number) {
			globalAlpha = val;
		},
		get shadowColor() {
			return shadowColor;
		},
		set shadowColor(val: string) {
			shadowColor = val;
		},
		get shadowBlur() {
			return shadowBlur;
		},
		set shadowBlur(val: number) {
			shadowBlur = val;
		},
	};

	const ctx: CanvasRenderingContext2D = Object.create(
		null,
		Object.getOwnPropertyDescriptors(raw),
	);
	return { ctx, ops, texts };
}

function makeVolume(
	dims: { width: number; height: number; depth: number },
	sp: { x: number; y: number; z: number },
	fillData?: Int16Array,
): CbctVoxelVolume {
	const physX = dims.width * sp.x;
	const physY = dims.height * sp.y;
	const physZ = dims.depth * sp.z;
	return {
		id: `vol-${sp.x}-${sp.y}-${sp.z}`,
		dimensions: dims,
		spacingMm: sp,
		originMm: { x: -physX / 2, y: -physY / 2, z: -physZ / 2 },
		physicalSizeMm: { x: physX, y: physY, z: physZ },
		data: fillData ?? new Int16Array(dims.width * dims.height * dims.depth).fill(-1000),
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

function makeBaseParams(
	volume: CbctVoxelVolume,
	overrides: Partial<MprOverlayParams> = {},
): MprOverlayParams {
	return {
		volume,
		crosshairMm: { x: 0, y: 0, z: 0 },
		transform: { zoom: 1.0, panX: 0, panY: 0 },
		invertColors: false,
		slabMode: "single",
		slabThicknessMm: 1.0,
		rulers: [],
		activeRuler: null,
		angles: [],
		activeAngle: null,
		probeMarkers: [],
		activeProbe: null,
		selectedMeasurement: null,
		hoveredMeasurementHandle: null,
		draggingMeasurementHandle: null,
		activeTool: "crosshair",
		studioMode: "diagnostic",
		implant3DWorld: null,
		nerveAuditResult: {
			isDangerous: false,
			isWarning: false,
			netClearanceToCanalWallMm: 5.0,
			clinicalMessageRu: "Безопасно",
		},
		interpolatedNerve3D: [],
		nervePoints: [],
		nerveTotalLengthMm: 0,
		selectedNerveNodeIdx: null,
		obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
		activeRotationHandle: null,
		hoveredHandle: null,
		showEdgeRulers: false,
		isHovered: false,
		...overrides,
	};
}

/** Projects a 3D world point back into WebGL slice pixel coordinates from GlSliceCoordinates. */
function projectWorldToGlSlicePx(
	pointMm: { x: number; y: number; z: number },
	volume: CbctVoxelVolume,
	glCoords: ReturnType<typeof computeGlSliceCoordinates>,
): { x: number; y: number } {
	const maxX = Math.max(1, volume.dimensions.width - 1);
	const maxY = Math.max(1, volume.dimensions.height - 1);
	const maxZ = Math.max(1, volume.dimensions.depth - 1);
	const sp = volume.spacingMm;
	const orig = volume.originMm;
	const uvw: [number, number, number] = [
		(pointMm.x - orig.x) / (sp.x * maxX),
		(pointMm.y - orig.y) / (sp.y * maxY),
		(pointMm.z - orig.z) / (sp.z * maxZ),
	];
	const d: [number, number, number] = [
		uvw[0] - glCoords.sliceOrigin[0],
		uvw[1] - glCoords.sliceOrigin[1],
		uvw[2] - glCoords.sliceOrigin[2],
	];
	const u = glCoords.axisU;
	const v = glCoords.axisV;
	const uLen2 = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
	const vLen2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
	const s = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / uLen2;
	const t = (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / vLen2;
	return { x: s * glCoords.widthPx, y: t * glCoords.heightPx };
}

function assertClose(actual: number, expected: number, eps: number, label: string): void {
	assert.ok(
		Math.abs(actual - expected) <= eps,
		`${label}: expected ${expected} ± ${eps}, got ${actual}`,
	);
}

describe("Batch469 — CBCT Anisotropic Z Accuracy & Axial-Orthogonal Parity", () => {
	it("1. isotropic 0.3/0.3/0.3 preserves exact raw depth dimensions and 0 px regression", () => {
		const vol = makeVolume({ width: 80, height: 90, depth: 70 }, { x: 0.3, y: 0.3, z: 0.3 });
		const corGeom = getOrthogonalSliceGeometry(vol, "coronal");
		const sagGeom = getOrthogonalSliceGeometry(vol, "sagittal");

		assert.deepEqual(corGeom, {
			widthPx: 80,
			heightPx: 70,
			pixelSpacingX: 0.3,
			pixelSpacingY: 0.3,
			isIsotropicZ: true,
		});
		assert.deepEqual(sagGeom, {
			widthPx: 90,
			heightPx: 70,
			pixelSpacingX: 0.3,
			pixelSpacingY: 0.3,
			isIsotropicZ: true,
		});

		const pt = { x: 3.0, y: -6.0, z: 4.5 };
		const expectedVz = Math.round((4.5 - vol.originMm.z) / 0.3);
		const expectedY = 69 - expectedVz;
		assert.equal(worldMmToSlicePx(pt, "coronal", vol).y, expectedY);
		assert.equal(worldMmToSlicePx(pt, "sagittal", vol).y, expectedY);

		const glCor = computeGlSliceCoordinates(vol, "coronal", pt, DEFAULT_OBLIQUE_ROTATION);
		assert.equal(glCor.heightPx, 70);
		assert.equal(glCor.pixelSpacingY, 0.3);
		const glProj = projectWorldToGlSlicePx(pt, vol, glCor);
		assertClose(glProj.y, expectedY, 1e-4, "isotropic GL coronal Y");
	});

	it("2. anisotropic 0.25/0.25/0.50 (50 mm -> 200 px) aligns CPU slice, WebGL UV, implant, IAN nerve, crosshair, slab, and Y ruler", () => {
		const dims = { width: 120, height: 120, depth: 100 };
		const sp = { x: 0.25, y: 0.25, z: 0.5 };
		const data = new Int16Array(dims.width * dims.height * dims.depth).fill(-1000);
		// Bright cortical bone marker at (vx=60, vy=60, vz=70) -> z = -25 + 70 * 0.5 = +10.0 mm
		data[70 * dims.width * dims.height + 60 * dims.width + 60] = 2000;
		const vol = makeVolume(dims, sp, data);

		const corGeom = getOrthogonalSliceGeometry(vol, "coronal");
		assert.deepEqual(corGeom, {
			widthPx: 120,
			heightPx: 200,
			pixelSpacingX: 0.25,
			pixelSpacingY: 0.25,
			isIsotropicZ: false,
		});

		const crosshairMm = { x: 0, y: 0, z: 10.0 };
		const expectedPx = worldMmToSlicePx(crosshairMm, "coronal", vol);
		// maxSliceY = 199, vox.z = 70, spZ = 0.5, pixelSpacingY = 0.25 -> 199 - 140 = 59 (raw depth would wrongly be 29!)
		assert.equal(expectedPx.y, 59);
		const roundtrip = slicePxToWorldMm(expectedPx, "coronal", crosshairMm, vol);
		assertClose(roundtrip.z, crosshairMm.z, 0.26, "coronal anisotropic roundtrip Z");

		// CPU extractMprSlice places bright 2000 HU voxel (WW=4000, WL=1000 -> (2000+1000)/4000*255 = 191) at row 59 (not row 29)
		const corSlice = extractMprSlice(vol, "coronal", 60, { windowWidth: 4000, windowLevel: 1000 });
		assert.equal(corSlice.metadata.heightPx, 200);
		assert.equal(corSlice.metadata.pixelSpacingY, 0.25);
		assert.equal(corSlice.data[(59 * 120 + 60) * 4], 191, "Bright voxel (2000 HU) must sit at stretched row 59");
		assert.equal(corSlice.data[(29 * 120 + 60) * 4], 0, "Raw row 29 must stay air (-1000 HU)");

		// WebGL UV coordinates match exact same stretched geometry & pixel coordinates
		const glCor = computeGlSliceCoordinates(vol, "coronal", crosshairMm, DEFAULT_OBLIQUE_ROTATION);
		assert.equal(glCor.widthPx, corGeom.widthPx);
		assert.equal(glCor.heightPx, corGeom.heightPx);
		assertClose(glCor.pixelSpacingX, corGeom.pixelSpacingX, 1e-6, "GL coronal spX");
		assertClose(glCor.pixelSpacingY, corGeom.pixelSpacingY, 1e-6, "GL coronal spY");

		const implant = {
			entry3D: { x: 2.5, y: 0, z: 10.0 },
			apex3D: { x: 2.5, y: 0, z: 0.0 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 10.0,
			diameterMm: 4.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: 36,
			normal2D: { x: 0, y: 1 },
		};
		const expectedEntry = worldMmToSlicePx(implant.entry3D, "coronal", vol);
		const expectedApex = worldMmToSlicePx(implant.apex3D, "coronal", vol);
		const glEntry = projectWorldToGlSlicePx(implant.entry3D, vol, glCor);
		const glApex = projectWorldToGlSlicePx(implant.apex3D, vol, glCor);
		assertClose(glEntry.y, worldMmToSlicePxContinuous(implant.entry3D, "coronal", vol).y, 1e-4, "GL entry Y");
		assertClose(glApex.y, worldMmToSlicePxContinuous(implant.apex3D, "coronal", vol).y, 1e-4, "GL apex Y");

		const nervePts = [
			{ x: -2.0, y: 0, z: 10.0 },
			{ x: 6.0, y: 0, z: 10.0 },
		];
		const rec = createRecordingCanvasContext(corGeom.widthPx, corGeom.heightPx);
		drawCoronalMprOverlay(
			rec.ctx,
			makeBaseParams(vol, {
				crosshairMm,
				studioMode: "implant",
				slabMode: "mip",
				slabThicknessMm: 10.0,
				implant3DWorld: implant,
				nervePoints: nervePts,
				interpolatedNerve3D: nervePts,
				showEdgeRulers: true,
			}),
		);

		// Implant centerline matches exact stretched entry/apex Y
		const centerlineMove = rec.ops.find(
			(o) => o.op === "moveTo" && o.stroke === "rgba(255, 255, 255, 0.85)" && o.lineWidth === 1.0,
		);
		const centerlineLine = rec.ops.find(
			(o) => o.op === "lineTo" && o.stroke === "rgba(255, 255, 255, 0.85)" && o.lineWidth === 1.0,
		);
		assert.ok(centerlineMove && centerlineLine, "Expected implant centerline moveTo/lineTo");
		assertClose(Number(centerlineMove.args[1]), expectedEntry.y, 0.5, "Implant entry Y");
		assertClose(Number(centerlineLine.args[1]), expectedApex.y, 0.5, "Implant apex Y");

		// IAN nerve segment sits on the exact same Y=59 as implant entry and crosshair
		const nerveMove = rec.ops.find(
			(o) => o.op === "moveTo" && o.stroke.startsWith("rgba(245, 158, 11,") && o.lineWidth === 2.5,
		);
		assert.ok(nerveMove, "Expected IAN nerve segment moveTo");
		assertClose(Number(nerveMove.args[1]), expectedPx.y, 0.5, "IAN nerve Y");

		// Slab corridor rect centered at Y=59 with thickness 10 mm / 0.25 mm/px = 40 px (39..79)
		const slabRect = rec.ops.find(
			(o) => o.op === "fillRect" && o.fill === "rgba(6, 182, 212, 0.08)",
		);
		assert.ok(slabRect, "Expected slab corridor fillRect");
		assertClose(Number(slabRect.args[1]), expectedPx.y - 20, 0.5, "Slab top Y");
		assertClose(Number(slabRect.args[3]), 40, 0.5, "Slab height px");

		// Crosshair horizontal axial line (Axis 1: centerPx.x - diag, centerPx.y) sits at Y=59
		const axialCrossMove = rec.ops.find(
			(o) =>
				o.op === "moveTo" &&
				o.stroke === "#06b6d4" &&
				o.lineWidth === 1.2 &&
				Number(o.args[0]) < 0,
		);
		assert.ok(axialCrossMove, "Expected horizontal axial crosshair line");
		assertClose(Number(axialCrossMove.args[1]), expectedPx.y, 0.5, "Crosshair horizontal Y");

		// Y-axis ruler tick for "10" mm sits at y = 10 / 0.25 = 40 px (label drawn at y + 2 = 42 px)
		const yLabel10 = rec.texts.find((t) => t.text === "10" && t.x === 2);
		assert.ok(yLabel10, "Expected vertical 10 mm ruler label");
		assertClose(yLabel10.y, 42, 0.5, "Y ruler 10 mm tick");

		// Badge #36 sits directly above entry screen Y (59 - 18 = 41, text centered at 47)
		const badge36 = rec.texts.find((t) => t.text === "#36");
		assert.ok(badge36, "Expected #36 badge");
		assertClose(badge36.y, expectedEntry.y - 12, 0.5, "Badge #36 Y");
	});

	it("3. anisotropic 0.20/0.30/0.40 aligns coronal (160 px) and sagittal (107 px) with < 0.5 px shift across GL & overlays", () => {
		const vol = makeVolume({ width: 100, height: 120, depth: 80 }, { x: 0.2, y: 0.3, z: 0.4 });
		const corGeom = getOrthogonalSliceGeometry(vol, "coronal");
		const sagGeom = getOrthogonalSliceGeometry(vol, "sagittal");

		assert.equal(corGeom.heightPx, 160);
		assertClose(corGeom.pixelSpacingY, 0.2, 1e-6, "coronal pixelSpacingY");
		assert.equal(sagGeom.heightPx, 107);
		assertClose(sagGeom.pixelSpacingY, 32 / 107, 1e-6, "sagittal pixelSpacingY");

		const crosshairMm = { x: 2.0, y: -3.0, z: 8.0 };
		for (const [plane, geom, drawFn] of [
			["coronal", corGeom, drawCoronalMprOverlay],
			["sagittal", sagGeom, drawSagittalMprOverlay],
		] as const) {
			const glCoords = computeGlSliceCoordinates(vol, plane, crosshairMm, DEFAULT_OBLIQUE_ROTATION);
			assert.equal(glCoords.widthPx, geom.widthPx, `${plane} GL width`);
			assert.equal(glCoords.heightPx, geom.heightPx, `${plane} GL height`);
			assertClose(glCoords.pixelSpacingY, geom.pixelSpacingY, 1e-6, `${plane} GL spY`);

			const expectedCross = worldMmToSlicePx(crosshairMm, plane, vol);
			const roundtrip = slicePxToWorldMm(expectedCross, plane, crosshairMm, vol);
			assertClose(roundtrip.z, crosshairMm.z, 0.25, `${plane} roundtrip Z`);

			// Compare GL projection of a second far point (z = -12 mm) against worldMmToSlicePxContinuous
			const farPt = { x: crosshairMm.x, y: crosshairMm.y, z: -12.0 };
			const glFar = projectWorldToGlSlicePx(farPt, vol, glCoords);
			const contFar = worldMmToSlicePxContinuous(farPt, plane, vol);
			assertClose(glFar.y, contFar.y, 0.05, `${plane} far Z GL vs continuous`);

			const implant = {
				entry3D: { x: 2.0, y: -3.0, z: 8.0 },
				apex3D: { x: 2.0, y: -3.0, z: -2.0 },
				axisUnit3D: { x: 0, y: 0, z: -1 },
				lengthMm: 10.0,
				diameterMm: 4.0,
				platformDiameterMm: 4.0,
				apexDiameterMm: 2.8,
				angulationDeg: 0,
				targetToothFdi: 46,
				normal2D: { x: 0, y: 1 },
			};
			const rec = createRecordingCanvasContext(geom.widthPx, geom.heightPx);
			drawFn(
				rec.ctx,
				makeBaseParams(vol, {
					crosshairMm,
					studioMode: "implant",
					implant3DWorld: implant,
					nervePoints: [farPt, { x: crosshairMm.x + 2, y: crosshairMm.y + 2, z: -12.0 }],
					interpolatedNerve3D: [farPt, { x: crosshairMm.x + 2, y: crosshairMm.y + 2, z: -12.0 }],
					showEdgeRulers: true,
				}),
			);

			const entryMove = rec.ops.find(
				(o) => o.op === "moveTo" && o.stroke === "rgba(255, 255, 255, 0.85)" && o.lineWidth === 1.0,
			);
			const nerveMove = rec.ops.find(
				(o) => o.op === "moveTo" && o.stroke.startsWith("rgba(245, 158, 11,") && o.lineWidth === 2.5,
			);
			const crossMove = rec.ops.find(
				(o) =>
					o.op === "moveTo" &&
					o.stroke === "#06b6d4" &&
					o.lineWidth === 1.2 &&
					Number(o.args[0]) < 0,
			);
			assert.ok(entryMove && nerveMove && crossMove, `${plane} expected implant/nerve/crosshair ops`);
			assertClose(Number(entryMove.args[1]), expectedCross.y, 0.5, `${plane} implant entry Y`);
			assertClose(Number(crossMove.args[1]), expectedCross.y, 0.5, `${plane} crosshair Y`);
			assertClose(Number(nerveMove.args[1]), Math.round(contFar.y), 0.5, `${plane} nerve far Y`);
		}
	});

	it("4. renders multiple implants3DWorld with independent per-implant IAN nerve safety colors and badges", () => {
		const vol = makeVolume({ width: 160, height: 160, depth: 100 }, { x: 0.25, y: 0.25, z: 0.25 });
		const crosshairMm = { x: 0, y: 0, z: 0 };
		// IAN canal runs along Y at x = 0, z = -10.0 mm
		const ianSpline = [
			{ x: 0, y: -15, z: -10.0 },
			{ x: 0, y: 0, z: -10.0 },
			{ x: 0, y: 15, z: -10.0 },
		];
		const safeImplant = {
			entry3D: { x: -10.0, y: 0, z: 6.0 },
			apex3D: { x: -10.0, y: 0, z: -2.0 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 8.0,
			diameterMm: 4.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: 36,
			normal2D: { x: 0, y: 1 },
		};
		const dangerImplant = {
			entry3D: { x: 0.0, y: 0, z: 0.0 },
			apex3D: { x: 0.0, y: 0, z: -8.5 }, // 1.5 mm to canal center - 1.4 mm canal radius = 0.1 mm clearance -> DANGER
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 8.5,
			diameterMm: 4.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: 37,
			normal2D: { x: 0, y: 1 },
		};
		const offSliceImplant = {
			...safeImplant,
			entry3D: { x: 10.0, y: 18.0, z: 6.0 },
			apex3D: { x: 10.0, y: 18.0, z: -2.0 },
			targetToothFdi: 46,
		};

		const cor = createRecordingCanvasContext(160, 100);
		// Intentionally pass nerveAuditResult.isDangerous = true to verify safeImplant does NOT copy danger color.
		drawCoronalMprOverlay(
			cor.ctx,
			makeBaseParams(vol, {
				crosshairMm,
				studioMode: "implant",
				implant3DWorld: dangerImplant,
				implants3DWorld: [safeImplant, dangerImplant, offSliceImplant],
				nerveAuditResult: {
					isDangerous: true,
					isWarning: false,
					netClearanceToCanalWallMm: 0.1,
					clinicalMessageRu: "Опасность",
				},
				nervePoints: ianSpline,
				interpolatedNerve3D: ianSpline,
			}),
		);

		assert.equal(cor.texts.some((t) => t.text === "#36"), true, "Safe implant #36 must render");
		assert.equal(cor.texts.some((t) => t.text === "#37"), true, "Danger implant #37 must render");
		assert.equal(cor.texts.some((t) => t.text === "#46"), false, "Off-slice implant #46 must stay gated out");

		const greenBody = cor.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0);
		const redBody = cor.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444" && o.lineWidth === 2.0);
		assert.equal(greenBody, true, "Safe implant #36 must stroke green (#10b981)");
		assert.equal(redBody, true, "Danger implant #37 must stroke red (#ef4444)");

		// When nerveAuditResult disagrees (says safe), 3D spline audit MUST still independently paint #37 red (#ef4444) and #36 green (#10b981)
		const overriddenCor = createRecordingCanvasContext(160, 100);
		drawCoronalMprOverlay(
			overriddenCor.ctx,
			makeBaseParams(vol, {
				crosshairMm,
				studioMode: "implant",
				implant3DWorld: dangerImplant,
				implants3DWorld: [safeImplant, dangerImplant],
				nerveAuditResult: {
					isDangerous: false,
					isWarning: false,
					netClearanceToCanalWallMm: 9.0,
					clinicalMessageRu: "Устаревший безопасный статус",
				},
				nervePoints: ianSpline,
				interpolatedNerve3D: ianSpline,
			}),
		);
		assert.equal(
			overriddenCor.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444" && o.lineWidth === 2.0),
			true,
			"Danger implant #37 must derive red (#ef4444) from 3D IAN spline even when nerveAuditResult says safe",
		);
		assert.equal(
			overriddenCor.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0),
			true,
			"Safe implant #36 must stay green (#10b981)",
		);

		// Without interpolatedNerve3D, secondary implant must NOT copy danger color from primary implant3DWorld
		const noSplineCor = createRecordingCanvasContext(160, 100);
		drawCoronalMprOverlay(
			noSplineCor.ctx,
			makeBaseParams(vol, {
				crosshairMm,
				studioMode: "implant",
				implant3DWorld: dangerImplant,
				implants3DWorld: [dangerImplant, safeImplant],
				nerveAuditResult: {
					isDangerous: true,
					isWarning: false,
					netClearanceToCanalWallMm: 0.1,
					clinicalMessageRu: "Опасность",
				},
				nervePoints: [],
				interpolatedNerve3D: [],
			}),
		);
		assert.equal(noSplineCor.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444" && o.lineWidth === 2.0), true);
		assert.equal(noSplineCor.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0), true);

		// renderAllSliceOverlays dispatcher forwards implants3DWorld AND sizes anisotropic canvas via SSOT
		const anisoVol = makeVolume({ width: 120, height: 120, depth: 100 }, { x: 0.25, y: 0.25, z: 0.5 });
		const makeRef = (w: number, h: number) => {
			const rec = createRecordingCanvasContext(w, h);
			const canvas: HTMLCanvasElement = Object.create(null, {
				width: { value: w, writable: true, enumerable: true },
				height: { value: h, writable: true, enumerable: true },
				getContext: { value: () => rec.ctx, enumerable: true },
			});
			return { ref: { current: canvas }, rec, canvas };
		};
		const corCanvas = makeRef(10, 10);
		const sagCanvas = makeRef(10, 10);
		renderAllSliceOverlays({
			volume: anisoVol,
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			invertColors: false,
			slabMode: "single",
			slabThicknessMm: 1,
			transforms: {
				axial: { zoom: 1, panX: 0, panY: 0 },
				coronal: { zoom: 1, panX: 0, panY: 0 },
				sagittal: { zoom: 1, panX: 0, panY: 0 },
				panoramic: { zoom: 1, panX: 0, panY: 0 },
				cross_section: { zoom: 1, panX: 0, panY: 0 },
			},
			rulers: [],
			activeRuler: null,
			angles: [],
			activeAngle: null,
			probeMarkers: [],
			activeProbe: null,
			selectedMeasurement: null,
			hoveredMeasurementHandle: null,
			draggingMeasurementHandle: null,
			activeTool: "crosshair",
			studioMode: "implant",
			implant3DWorld: dangerImplant,
			implants3DWorld: [safeImplant, dangerImplant],
			currentImplantPose: {
				entryPoint: { x: 0, y: 0 },
				angulationDeg: 0,
				implantSpec: {
					id: "s1",
					brand: "osstem",
					brandName: "Универсальный",
					lineName: "Стандарт",
					diameterMm: 4,
					lengthMm: 8.5,
					platformDiameterMm: 4,
					apexDiameterMm: 2.8,
					priceKopecks: null,
					articleNumber: "T-1",
				},
			},
			currentImplantSpec: {
				id: "s1",
				brand: "osstem",
				brandName: "Универсальный",
				lineName: "Стандарт",
				diameterMm: 4,
				lengthMm: 8.5,
				platformDiameterMm: 4,
				apexDiameterMm: 2.8,
				priceKopecks: null,
				articleNumber: "T-1",
			},
			nerveAuditResult: {
				isDangerous: true,
				isWarning: false,
				netClearanceToCanalWallMm: 0.1,
				clinicalMessageRu: "Опасность",
			},
			interpolatedNerve3D: ianSpline,
			nervePoints: ianSpline,
			nerveTotalLengthMm: 30,
			selectedNerveNodeIdx: null,
			activeRotationHandle: null,
			hoveredHandle: null,
			showDentalArch: false,
			archCurve: {
				jawType: "mandible",
				anchors: [],
				splinePointsMm: [],
				totalArcLengthMm: 0,
			},
			activeCrossSection: null,
			crossSections: [],
			activeCrossSectionIdx: 0,
			currentCanal: null,
			selectedArchAnchorIdx: null,
			hoveredArchAnchorIdx: null,
			isDraggingArchAnchor: null,
			panoramicData: null,
			hoveredImplantPart: null,
			dragImplantPart: null,
			axialOverlayCanvasRef: { current: null },
			coronalOverlayCanvasRef: corCanvas.ref,
			sagittalOverlayCanvasRef: sagCanvas.ref,
			panoOverlayCanvasRef: { current: null },
			crossSectionOverlayCanvasRef: { current: null },
		});
		assert.equal(corCanvas.canvas.height, 200, "renderAllSliceOverlays must size coronal canvas to 200 px");
		assert.equal(sagCanvas.canvas.height, 200, "renderAllSliceOverlays must size sagittal canvas to 200 px");
		assert.equal(corCanvas.rec.texts.some((t) => t.text === "#36"), true, "dispatcher must forward implants3DWorld");
		assert.equal(corCanvas.rec.texts.some((t) => t.text === "#37"), true);
	});

	it("5. renders live activeAngle preview on coronal and sagittal independently without cross-plane leak", () => {
		const vol = makeVolume({ width: 120, height: 120, depth: 100 }, { x: 0.25, y: 0.25, z: 0.5 });
		const corAngle = {
			id: "ang-cor",
			plane: "coronal" as const,
			startMm: { x: -5, y: 0, z: 0 },
			vertexMm: { x: 0, y: 0, z: 0 },
			endMm: { x: 0, y: 0, z: 5 },
			currentMm: { x: 0, y: 0, z: 5 },
			angleDeg: 0,
		};
		const expectedCorDeg = calculateAngleBetween3Points3D(
			corAngle.startMm,
			corAngle.vertexMm,
			corAngle.currentMm,
		);
		assert.equal(expectedCorDeg, 90);

		const cor = createRecordingCanvasContext(120, 200);
		drawCoronalMprOverlay(cor.ctx, makeBaseParams(vol, { activeAngle: corAngle }));
		assert.equal(
			cor.texts.some((t) => t.text.includes("90")),
			true,
			`Expected live 90° preview on coronal, got: ${cor.texts.map((t) => t.text).join(", ")}`,
		);

		const sagWithoutMatch = createRecordingCanvasContext(120, 200);
		drawSagittalMprOverlay(sagWithoutMatch.ctx, makeBaseParams(vol, { activeAngle: corAngle }));
		assert.equal(
			sagWithoutMatch.texts.some((t) => t.text.includes("90")),
			false,
			"Coronal activeAngle must NOT leak onto sagittal",
		);

		const sagAngle = {
			id: "ang-sag",
			plane: "sagittal" as const,
			startMm: { x: 0, y: -5, z: 0 },
			vertexMm: { x: 0, y: 0, z: 0 },
			endMm: { x: 0, y: 5, z: 5 },
			currentMm: { x: 0, y: 5, z: 5 },
			angleDeg: 0,
		};
		const expectedSagDeg = calculateAngleBetween3Points3D(
			sagAngle.startMm,
			sagAngle.vertexMm,
			sagAngle.currentMm,
		);
		assert.equal(expectedSagDeg, 135);

		const sag = createRecordingCanvasContext(120, 200);
		drawSagittalMprOverlay(sag.ctx, makeBaseParams(vol, { activeAngle: sagAngle }));
		assert.equal(
			sag.texts.some((t) => t.text.includes("135")),
			true,
			`Expected live 135° preview on sagittal, got: ${sag.texts.map((t) => t.text).join(", ")}`,
		);
	});

	it("6. mapCanvasPointerToWorldMm matches DICOM LPS sign conventions (R->L axial/coronal, A->P sagittal)", () => {
		const vol = makeVolume({ width: 100, height: 120, depth: 80 }, { x: 0.2, y: 0.3, z: 0.4 });
		const zero = { x: 0, y: 0, z: 0 };

		const axLeft = mapCanvasPointerToWorldMm(0, 0, "axial", zero, vol);
		const axRight = mapCanvasPointerToWorldMm(1, 1, "axial", zero, vol);
		assert.ok(axLeft.x < 0 && axRight.x > 0, "Axial NormX moves R (-X) -> L (+X)");
		assert.ok(axLeft.y < 0 && axRight.y > 0, "Axial NormY moves A (-Y) -> P (+Y)");

		const corLeftTop = mapCanvasPointerToWorldMm(0, 0, "coronal", zero, vol);
		const corRightBot = mapCanvasPointerToWorldMm(1, 1, "coronal", zero, vol);
		assert.ok(corLeftTop.x < 0 && corRightBot.x > 0, "Coronal NormX moves R (-X) -> L (+X)");
		assert.ok(corLeftTop.z > 0 && corRightBot.z < 0, "Coronal NormY moves S (+Z) -> I (-Z)");

		const sagAntTop = mapCanvasPointerToWorldMm(0, 0, "sagittal", zero, vol);
		const sagPostBot = mapCanvasPointerToWorldMm(1, 1, "sagittal", zero, vol);
		assert.ok(sagAntTop.y < 0 && sagPostBot.y > 0, "Sagittal NormX moves A (-Y) -> P (+Y)");
		assert.ok(sagAntTop.z > 0 && sagPostBot.z < 0, "Sagittal NormY moves S (+Z) -> I (-Z)");
	});
});
