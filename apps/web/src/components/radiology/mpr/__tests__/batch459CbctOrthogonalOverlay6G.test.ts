import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { drawCoronalMprOverlay } from "../cbctCoronalOverlayRenderer";
import {
	CORONAL_MPR_AXIS_SPEC,
	SAGITTAL_MPR_AXIS_SPEC,
	drawOrthogonalMprOverlay,
} from "../cbctOrthogonalOverlayRenderer";
import type { MprOverlayParams } from "../cbctOverlayTypes";
import { drawSagittalMprOverlay } from "../cbctSagittalOverlayRenderer";

interface RecordedDrawOp {
	readonly op: string;
	readonly args: readonly unknown[];
	readonly alpha: number;
	readonly stroke: string;
	readonly fill: string;
	readonly lineWidth: number;
	readonly font: string;
}

function createRecordingCanvasContext(width: number, height: number): {
	readonly ctx: CanvasRenderingContext2D;
	readonly ops: RecordedDrawOp[];
	readonly texts: string[];
} {
	const ops: RecordedDrawOp[] = [];
	const texts: string[] = [];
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
				font,
			});
			if (op === "fillText" && typeof args[0] === "string") {
				texts.push(args[0]);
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
			ops.push({
				op: "setLineDash",
				args: [...segments],
				alpha: Number(globalAlpha.toFixed(4)),
				stroke: strokeStyle,
				fill: fillStyle,
				lineWidth,
				font,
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

function createAsymmetricVolume(
	overrides: Partial<CbctVoxelVolume> = {},
): CbctVoxelVolume {
	return {
		id: "vol-b459-asym",
		dimensions: { width: 120, height: 160, depth: 100 },
		spacingMm: { x: 0.25, y: 0.3, z: 0.25 },
		originMm: { x: -15, y: -24, z: -12.5 },
		physicalSizeMm: { x: 30, y: 48, z: 25 },
		data: new Int16Array(8),
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
		...overrides,
	};
}

function createBaseParams(
	overrides: Partial<MprOverlayParams> = {},
): MprOverlayParams {
	return {
		volume: createAsymmetricVolume(),
		crosshairMm: { x: 3.0, y: -6.0, z: 2.0 },
		transform: { zoom: 1.5, panX: 12, panY: -8 },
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
		obliqueAngles: { axialAngleDeg: 10, coronalTiltDeg: 7, sagittalTiltDeg: -11 },
		activeRotationHandle: null,
		hoveredHandle: null,
		showEdgeRulers: false,
		isHovered: false,
		...overrides,
	};
}

describe("Batch459 — CBCT Orthogonal MPR Overlay SSOT (coronal & sagittal)", () => {
	it("1. thin wrappers delegate 1:1 to drawOrthogonalMprOverlay with distinct axis specs", () => {
		const params = createBaseParams({
			slabMode: "mip",
			slabThicknessMm: 5.0,
			showEdgeRulers: true,
			isHovered: true,
		});

		const coronalWrap = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(coronalWrap.ctx, params);
		const coronalSsot = createRecordingCanvasContext(180, 150);
		drawOrthogonalMprOverlay(coronalSsot.ctx, params, CORONAL_MPR_AXIS_SPEC);
		assert.deepEqual(coronalWrap.ops, coronalSsot.ops);

		const sagittalWrap = createRecordingCanvasContext(180, 150);
		drawSagittalMprOverlay(sagittalWrap.ctx, params);
		const sagittalSsot = createRecordingCanvasContext(180, 150);
		drawOrthogonalMprOverlay(sagittalSsot.ctx, params, SAGITTAL_MPR_AXIS_SPEC);
		assert.deepEqual(sagittalWrap.ops, sagittalSsot.ops);

		assert.notDeepEqual(coronalWrap.ops, sagittalWrap.ops);
	});

	it("2. implant gate, spacing radius scaling, badge text, and danger/warning/safe colors follow plane axes", () => {
		const implantOnlyOnSagittal = {
			entry3D: { x: 3.0, y: 18.0, z: 5.0 },
			apex3D: { x: 3.0, y: 18.0, z: -5.0 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 10.0,
			diameterMm: 4.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: 46,
			normal2D: { x: 0, y: 1 },
		};
		const params = createBaseParams({
			studioMode: "implant",
			implant3DWorld: implantOnlyOnSagittal,
			nerveAuditResult: {
				isDangerous: true,
				isWarning: false,
				netClearanceToCanalWallMm: 0.7,
				clinicalMessageRu: "Опасная близость",
			},
		});

		const coronal = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(coronal.ctx, params);
		assert.equal(coronal.texts.includes("#46"), false);

		const sagittal = createRecordingCanvasContext(180, 150);
		drawSagittalMprOverlay(sagittal.ctx, params);
		assert.equal(sagittal.texts.includes("#46"), true);
		assert.equal(
			sagittal.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444"),
			true,
		);
		// Verify sagittal halo uses spacingMm.y (0.3 mm/px), yielding entry x = (18 - (-24))/0.3 = 140
		const haloMove = sagittal.ops.find(
			(o) => o.op === "moveTo" && o.stroke === "#ef4444" && o.lineWidth === 1.5,
		);
		assert.ok(haloMove, "Expected sagittal safety halo moveTo");
		const haloX = haloMove.args[0];
		assert.equal(typeof haloX, "number");
		if (typeof haloX === "number") {
			// rHaloPlatPx = (4.0/2)/0.3 + 2.0/0.3 = 13.3333 px; dy > 0 => nx = -1 => 140 - 13.3333 = 126.6667
			assert.ok(Math.abs(haloX - (140 - 13.3333)) < 0.05, `Expected sagittal halo X ~126.67, got ${haloX}`);
		}

		// Warning color (#f59e0b) & safe color (#10b981) on coronal when Y matches
		const implantOnCoronal = {
			...implantOnlyOnSagittal,
			entry3D: { x: 10.0, y: -6.0, z: 5.0 },
			apex3D: { x: 10.0, y: -6.0, z: -5.0 },
			targetToothFdi: 36,
		};
		const warningCoronal = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(warningCoronal.ctx, {
			...params,
			implant3DWorld: implantOnCoronal,
			nerveAuditResult: {
				isDangerous: false,
				isWarning: true,
				netClearanceToCanalWallMm: 1.4,
				clinicalMessageRu: "Внимание",
			},
		});
		assert.equal(warningCoronal.texts.includes("#36"), true);
		assert.equal(
			warningCoronal.ops.some((o) => o.op === "stroke" && o.stroke === "#f59e0b"),
			true,
		);
		// Coronal halo uses spacingMm.x (0.25 mm/px), entry x = (10 - (-15))/0.25 = 100, rHaloPlatPx = 16 px
		const cHaloMove = warningCoronal.ops.find(
			(o) => o.op === "moveTo" && o.stroke === "#f59e0b" && o.lineWidth === 1.5,
		);
		assert.ok(cHaloMove);
		const cHaloX = cHaloMove.args[0];
		assert.equal(typeof cHaloX, "number");
		if (typeof cHaloX === "number") {
			// Coronal halo: entry x = 100, rHaloPlatPx = 16 px, dy > 0 => nx = -1 => 84
			assert.ok(Math.abs(cHaloX - 84) < 0.05, `Expected coronal halo X ~84, got ${cHaloX}`);
		}

		const safeCoronal = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(safeCoronal.ctx, {
			...params,
			implant3DWorld: implantOnCoronal,
			nerveAuditResult: {
				isDangerous: false,
				isWarning: false,
				netClearanceToCanalWallMm: 4.2,
				clinicalMessageRu: "Безопасно",
			},
		});
		assert.equal(
			safeCoronal.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981"),
			true,
		);
	});

	it("3. nerve gating uses deltaY on coronal and deltaX on sagittal for single seed and segments", () => {
		// z = -15.0 gives |z - crosshairMm.y| = 9.0 > 6.0 and |z - crosshairMm.x| = 18.0 > 6.0 so wrong-axis z gating hides both.
		const singleSeedOnCoronalOnly = { x: 25.0, y: -6.0, z: -15.0 };
		const params = createBaseParams({
			nervePoints: [singleSeedOnCoronalOnly],
			interpolatedNerve3D: [],
		});

		const coronal = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(coronal.ctx, params);
		assert.equal(coronal.texts.includes("Seed 1: Foramen mentale"), true);

		const sagittal = createRecordingCanvasContext(180, 150);
		drawSagittalMprOverlay(sagittal.ctx, params);
		assert.equal(sagittal.texts.includes("Seed 1: Foramen mentale"), false);

		// Segment gating: coronal-only segment (y=-6, x=25) strokes amber halo on coronal only
		const segParams = createBaseParams({
			nervePoints: [
				{ x: 24.0, y: -6.0, z: -15.0 },
				{ x: 26.0, y: -6.0, z: -15.0 },
			],
			interpolatedNerve3D: [
				{ x: 24.0, y: -6.0, z: -15.0 },
				{ x: 26.0, y: -6.0, z: -15.0 },
			],
		});
		const coronalSeg = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(coronalSeg.ctx, segParams);
		assert.equal(
			coronalSeg.ops.some((o) => o.op === "stroke" && o.stroke.startsWith("rgba(245, 158, 11,")),
			true,
		);
		const sagittalSeg = createRecordingCanvasContext(180, 150);
		drawSagittalMprOverlay(sagittalSeg.ctx, segParams);
		assert.equal(
			sagittalSeg.ops.some((o) => o.op === "stroke" && o.stroke.startsWith("rgba(245, 158, 11,")),
			false,
		);
	});

	it("4. rulers, angles, probes, area/arrow overlays strictly filter per plane and slab corridor toggles cleanly", () => {
		const params = createBaseParams({
			slabMode: "mip",
			slabThicknessMm: 6.0,
			activeTool: "probe",
			rulers: [
				{ id: "r-c", plane: "coronal", startMm: { x: -2, y: -6, z: 0 }, endMm: { x: 6, y: -6, z: 4 }, distanceMm: 8.9, isVisible: true },
				{ id: "r-s", plane: "sagittal", startMm: { x: 3, y: -10, z: 0 }, endMm: { x: 3, y: -2, z: 5 }, distanceMm: 9.4, isVisible: true },
			],
			probeMarkers: [
				{ id: "p-c", plane: "coronal", worldMm: { x: 1, y: -6, z: 2 }, hu: 850, tissueName: "Кость", isVisible: true },
				{ id: "p-s", plane: "sagittal", worldMm: { x: 3, y: -4, z: 2 }, hu: 1250, tissueName: "Кортикал", isVisible: true },
			],
			activeProbe: { id: "p-act", plane: "sagittal", worldMm: { x: 3, y: -5, z: 1 }, hu: 640, tissueName: "Губчатая", isVisible: true },
			arrowAnnotations: [
				{ id: "arr-c", plane: "coronal", tipMm: { x: 0, y: -6, z: 0 }, tailMm: { x: 6, y: -6, z: 5 }, text: "Канал коронал", isVisible: true },
				{ id: "arr-s", plane: "sagittal", tipMm: { x: 3, y: -6, z: 0 }, tailMm: { x: 3, y: -1, z: 5 }, text: "Апекс сагиттал", isVisible: true },
			],
		});

		const coronal = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(coronal.ctx, params);
		assert.equal(coronal.texts.some((t) => t.includes("8.9") || t.includes("8,9")), true);
		assert.equal(coronal.texts.some((t) => t.includes("9.4") || t.includes("9,4")), false);
		assert.equal(coronal.texts.some((t) => t.includes("Канал коронал")), true);
		assert.equal(coronal.texts.some((t) => t.includes("Апекс сагиттал")), false);
		assert.equal(coronal.texts.some((t) => t.includes("Губчатая")), false);

		const sagittal = createRecordingCanvasContext(180, 150);
		drawSagittalMprOverlay(sagittal.ctx, params);
		assert.equal(sagittal.texts.some((t) => t.includes("9.4") || t.includes("9,4")), true);
		assert.equal(sagittal.texts.some((t) => t.includes("8.9") || t.includes("8,9")), false);
		assert.equal(sagittal.texts.some((t) => t.includes("Апекс сагиттал")), true);
		assert.equal(sagittal.texts.some((t) => t.includes("Канал коронал")), false);
		assert.equal(sagittal.texts.some((t) => t.includes("640")), true);

		// Slab corridor disappears in single mode
		const single = createRecordingCanvasContext(180, 150);
		drawCoronalMprOverlay(single.ctx, { ...params, slabMode: "single", slabThicknessMm: 1.0 });
		assert.ok(single.ops.length < coronal.ops.length);
	});
});
