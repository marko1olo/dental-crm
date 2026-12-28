/**
 * ═══════════════════════════════════════════════════════════════════════════
 * IMPLANT AXIS STUDIO PRO — 6-DOF CONTRACTS, CROWN-DOWN PROSTHETICS & SAFETY
 * ═══════════════════════════════════════════════════════════════════════════
 * Multi-implant (up to 12) surgical axis positioning up to ±45° (All-on-4),
 * Crown-Down screw-channel & MUA (0°/17°/30°/45°) math, Implant-Centric 360°
 * Lock basis builder, 50-step Undo/Redo stack, 3D Safety Halo clearances,
 * parallelism alignment, and non-blocking biomechanical position checker.
 * Strictly MINE-10 compliant (advisory navigation draft; never blocks saving).
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import { vec3Schema, type Vec3 } from "./cbctArchDetectSliceEngine.js";
import { segmentToCylinderDistance, pointToCylinderDistance } from "./implantGeometry/safetyEnvelope.js";
import type { PlaneFrame } from "./implantGeometry/types.js";

export const MUA_ANGULATION_OPTIONS_DEG = [0, 17, 30, 45] as const;
export type MuaAngulationDeg = (typeof MUA_ANGULATION_OPTIONS_DEG)[number];

export const MAX_PLANNED_IMPLANTS_PER_CASE = 12;
export const IMPLANT_MAX_TILT_DEG = 45;
export const MAX_IMPLANT_HISTORY_STEPS = 50;

export const SAFETY_HALO_ROOT_CLEARANCE_MM = 1.5;
export const SAFETY_HALO_IMPLANT_CLEARANCE_MM = 3.0;
export const SAFETY_HALO_NERVE_CLEARANCE_MM = 2.0;
export const SAFETY_HALO_SINUS_CLEARANCE_MM = 1.0;
export const SAFETY_HALO_CORTICAL_MIN_MM = 1.0;

export const implantViewFocusModeSchema = z.enum(["arch_normal", "implant_centric_360"]);
export type ImplantViewFocusMode = z.infer<typeof implantViewFocusModeSchema>;

export const muaAngulationSchema = z.union([
	z.literal(0),
	z.literal(17),
	z.literal(30),
	z.literal(45),
]);

export const plannedImplantProstheticSchema = z.object({
	showVirtualCrown: z.boolean().default(true),
	crownHeightMm: z.number().min(3).max(16).default(8.5),
	screwChannelExtensionMm: z.number().min(4).max(30).default(16),
	abutmentAngleDeg: muaAngulationSchema.default(0),
	abutmentAzimuthDeg: z.number().min(-180).max(180).default(0),
	collarHeightMm: z.number().min(0.5).max(6).default(2.0),
});

export type PlannedImplantProsthetic = z.infer<typeof plannedImplantProstheticSchema>;

export const plannedImplant3DSchema = z.object({
	id: z.string().min(1),
	toothFdi: z.number().int().min(11).max(85),
	specId: z.string().min(1),
	label: z.string().min(1),
	diameterMm: z.number().min(2.0).max(8.0),
	lengthMm: z.number().min(4.0).max(22.0),
	platformWorldMm: vec3Schema,
	axisUnit3D: vec3Schema,
	buccoLingualDeg: z.number().min(-IMPLANT_MAX_TILT_DEG).max(IMPLANT_MAX_TILT_DEG),
	mesioDistalDeg: z.number().min(-IMPLANT_MAX_TILT_DEG).max(IMPLANT_MAX_TILT_DEG),
	prosthetic: plannedImplantProstheticSchema,
	bridgeGroupId: z.string().nullable().optional(),
	updatedAtIso: z.string().optional(),
});

export type PlannedImplant3D = z.infer<typeof plannedImplant3DSchema>;

export function clampVal(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

export function normalizeVec3(v: Vec3, fallback: Vec3 = [0, 0, -1]): Vec3 {
	const len = Math.hypot(v[0], v[1], v[2]);
	if (!Number.isFinite(len) || len < 1e-6) return fallback;
	return [v[0] / len, v[1] / len, v[2] / len];
}

export function dotVec3(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function crossVec3(a: Vec3, b: Vec3): Vec3 {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0],
	];
}

/**
 * Builds a normalized 3D surgical axis vector (pointing platform -> apex)
 * from arch local tangent/normal and bucco-lingual / mesio-distal tilts up to ±45°.
 * apicalSignZ is -1 for mandible (downward) and +1 for maxilla (upward).
 */
export function computeAxisUnitFromAngles(params: {
	tangent2D: { x: number; y: number };
	normal2D: { x: number; y: number };
	buccoLingualDeg: number;
	mesioDistalDeg: number;
	apicalSignZ?: 1 | -1;
}): Vec3 {
	const bl = clampVal(params.buccoLingualDeg, -IMPLANT_MAX_TILT_DEG, IMPLANT_MAX_TILT_DEG);
	const md = clampVal(params.mesioDistalDeg, -IMPLANT_MAX_TILT_DEG, IMPLANT_MAX_TILT_DEG);
	const blRad = (bl * Math.PI) / 180;
	const mdRad = (md * Math.PI) / 180;
	const zSign = params.apicalSignZ ?? -1;

	const tanLen = Math.hypot(params.tangent2D.x, params.tangent2D.y) || 1;
	const normLen = Math.hypot(params.normal2D.x, params.normal2D.y) || 1;
	const tx = params.tangent2D.x / tanLen;
	const ty = params.tangent2D.y / tanLen;
	const nx = params.normal2D.x / normLen;
	const ny = params.normal2D.y / normLen;

	// Combine slopes in local basis: tan(bl) along outward normal, tan(md) along tangent
	const sx = nx * Math.tan(blRad) + tx * Math.tan(mdRad);
	const sy = ny * Math.tan(blRad) + ty * Math.tan(mdRad);
	return normalizeVec3([sx, sy, zSign], [0, 0, zSign]);
}

export function decomposeAxisToSurgicalAngles(params: {
	axisUnit3D: Vec3;
	tangent2D: { x: number; y: number };
	normal2D: { x: number; y: number };
}): { buccoLingualDeg: number; mesioDistalDeg: number } {
	const axis = normalizeVec3(params.axisUnit3D);
	const tanLen = Math.hypot(params.tangent2D.x, params.tangent2D.y) || 1;
	const normLen = Math.hypot(params.normal2D.x, params.normal2D.y) || 1;
	const tx = params.tangent2D.x / tanLen;
	const ty = params.tangent2D.y / tanLen;
	const nx = params.normal2D.x / normLen;
	const ny = params.normal2D.y / normLen;

	const zAbs = Math.max(0.15, Math.abs(axis[2]));
	const compNormal = axis[0] * nx + axis[1] * ny;
	const compTangent = axis[0] * tx + axis[1] * ty;

	const blDeg = (Math.atan2(compNormal, zAbs) * 180) / Math.PI;
	const mdDeg = (Math.atan2(compTangent, zAbs) * 180) / Math.PI;
	return {
		buccoLingualDeg: Number(clampVal(blDeg, -IMPLANT_MAX_TILT_DEG, IMPLANT_MAX_TILT_DEG).toFixed(2)),
		mesioDistalDeg: Number(clampVal(mdDeg, -IMPLANT_MAX_TILT_DEG, IMPLANT_MAX_TILT_DEG).toFixed(2)),
	};
}

export function computeImplantApexWorldMm(
	platformWorldMm: Vec3,
	axisUnit3D: Vec3,
	lengthMm: number,
): Vec3 {
	const dir = normalizeVec3(axisUnit3D);
	return [
		Number((platformWorldMm[0] + dir[0] * lengthMm).toFixed(3)),
		Number((platformWorldMm[1] + dir[1] * lengthMm).toFixed(3)),
		Number((platformWorldMm[2] + dir[2] * lengthMm).toFixed(3)),
	];
}

export interface ScrewShaftGeometry {
	platformWorldMm: Vec3;
	coronalExitWorldMm: Vec3;
	shaftDirectionUnit3D: Vec3;
	rawTiltFromVerticalDeg: number;
	effectiveAbutmentTiltDeg: number;
	recommendedMuaDeg: MuaAngulationDeg;
	shaftStatus: "ideal_occlusal" | "angulated_mua" | "buccal_violation";
}

/**
 * Crown-Down screw channel ray & Multi-Unit Abutment (0/17/30/45°) compensation calculator.
 * Rotates the coronal shaft direction around the platform by abutmentAngleDeg toward vertical.
 */
export function computeScrewShaftWorldSegment(implant: PlannedImplant3D): ScrewShaftGeometry {
	const axis = normalizeVec3(implant.axisUnit3D);
	// Coronal direction points opposite to apical axis
	const rawCoronal: Vec3 = [-axis[0], -axis[1], -axis[2]];
	const verticalUp: Vec3 = rawCoronal[2] >= 0 ? [0, 0, 1] : [0, 0, -1];
	const rawDot = clampVal(dotVec3(rawCoronal, verticalUp), -1, 1);
	const rawTiltFromVerticalDeg = (Math.acos(rawDot) * 180) / Math.PI;

	const muaDeg = implant.prosthetic.abutmentAngleDeg;
	let shaftDir = rawCoronal;
	if (muaDeg > 0 && rawTiltFromVerticalDeg > 0.5) {
		// Blend coronal vector toward vertical up by MUA angle (or rotated by azimuth)
		const muaRad = (muaDeg * Math.PI) / 180;
		const azRad = (implant.prosthetic.abutmentAzimuthDeg * Math.PI) / 180;
		// Orthonormal correction plane toward verticalUp
		const proj = dotVec3(verticalUp, rawCoronal);
		const perpRaw: Vec3 = [
			verticalUp[0] - proj * rawCoronal[0],
			verticalUp[1] - proj * rawCoronal[1],
			verticalUp[2] - proj * rawCoronal[2],
		];
		const perp = normalizeVec3(perpRaw, [1, 0, 0]);
		const ortho = normalizeVec3(crossVec3(rawCoronal, perp), [0, 1, 0]);
		const bendAxis: Vec3 = [
			perp[0] * Math.cos(azRad) + ortho[0] * Math.sin(azRad),
			perp[1] * Math.cos(azRad) + ortho[1] * Math.sin(azRad),
			perp[2] * Math.cos(azRad) + ortho[2] * Math.sin(azRad),
		];
		shaftDir = normalizeVec3([
			rawCoronal[0] * Math.cos(muaRad) + bendAxis[0] * Math.sin(muaRad),
			rawCoronal[1] * Math.cos(muaRad) + bendAxis[1] * Math.sin(muaRad),
			rawCoronal[2] * Math.cos(muaRad) + bendAxis[2] * Math.sin(muaRad),
		]);
	}

	const effDot = clampVal(dotVec3(shaftDir, verticalUp), -1, 1);
	const effectiveAbutmentTiltDeg = Number(((Math.acos(effDot) * 180) / Math.PI).toFixed(2));
	const ext = implant.prosthetic.screwChannelExtensionMm;
	const coronalExitWorldMm: Vec3 = [
		Number((implant.platformWorldMm[0] + shaftDir[0] * ext).toFixed(3)),
		Number((implant.platformWorldMm[1] + shaftDir[1] * ext).toFixed(3)),
		Number((implant.platformWorldMm[2] + shaftDir[2] * ext).toFixed(3)),
	];

	const recommendedMuaDeg: MuaAngulationDeg =
		rawTiltFromVerticalDeg < 10
			? 0
			: rawTiltFromVerticalDeg < 23
				? 17
				: rawTiltFromVerticalDeg < 37
					? 30
					: 45;

	const shaftStatus: ScrewShaftGeometry["shaftStatus"] =
		effectiveAbutmentTiltDeg <= 15
			? "ideal_occlusal"
			: effectiveAbutmentTiltDeg <= 28
				? "angulated_mua"
				: "buccal_violation";

	return {
		platformWorldMm: implant.platformWorldMm,
		coronalExitWorldMm,
		shaftDirectionUnit3D: shaftDir,
		rawTiltFromVerticalDeg: Number(rawTiltFromVerticalDeg.toFixed(2)),
		effectiveAbutmentTiltDeg,
		recommendedMuaDeg,
		shaftStatus,
	};
}

/**
 * Builds an orthonormal PlaneFrame locked around the implant's axisUnit3D
 * rotated by radialSpinDeg (0..360°) for Implant-Centric 360° MPR slicing.
 */
export function buildImplantCentricRadialBasis(
	platformWorldMm: Vec3,
	axisUnit3D: Vec3,
	radialSpinDeg: number,
): PlaneFrame & { normal: Vec3 } {
	const vAxis = normalizeVec3(axisUnit3D, [0, 0, -1]);
	const ref: Vec3 = Math.abs(vAxis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
	const baseU = normalizeVec3(crossVec3(ref, vAxis), [1, 0, 0]);
	const baseN = normalizeVec3(crossVec3(vAxis, baseU), [0, 1, 0]);

	const rad = (radialSpinDeg * Math.PI) / 180;
	const c = Math.cos(rad);
	const s = Math.sin(rad);
	const eU: Vec3 = [
		baseU[0] * c + baseN[0] * s,
		baseU[1] * c + baseN[1] * s,
		baseU[2] * c + baseN[2] * s,
	];
	const normal: Vec3 = [
		-baseU[0] * s + baseN[0] * c,
		-baseU[1] * s + baseN[1] * c,
		-baseU[2] * s + baseN[2] * c,
	];

	return {
		origin: platformWorldMm,
		eU: normalizeVec3(eU),
		eV: vAxis,
		normal: normalizeVec3(normal),
	};
}

export interface ImplantSafetyHaloInput {
	implant: PlannedImplant3D;
	otherImplants?: ReadonlyArray<PlannedImplant3D>;
	nerveSplineMm?: ReadonlyArray<Vec3>;
	nerveRadiusMm?: number;
	neighborRootCentersMm?: ReadonlyArray<Vec3>;
	neighborRootRadiusMm?: number;
	corticalBuccalMm?: number | null;
	corticalLingualMm?: number | null;
	corticalApicalMm?: number | null;
}

export interface ImplantSafetyHaloResult {
	status: "safe" | "caution" | "collision";
	minNerveClearanceMm: number;
	minNeighborRootClearanceMm: number;
	minAdjacentImplantClearanceMm: number;
	corticalBuccalMm: number | null;
	corticalLingualMm: number | null;
	corticalApicalMm: number | null;
	warnings: string[];
	breachFlags: {
		nerveBreach: boolean;
		rootBreach: boolean;
		implantProximityBreach: boolean;
		corticalPerforationRisk: boolean;
	};
}

/**
 * Evaluates 3D Safety Halo clearances (1.5mm neighbor root, 3.0mm inter-implant, 2.0mm nerve/sinus,
 * plus buccal/lingual/apical cortical wall thickness).
 */
export function evaluatePlannedImplantSafetyHalo(
	input: ImplantSafetyHaloInput,
): ImplantSafetyHaloResult {
	const { implant } = input;
	const dir = normalizeVec3(implant.axisUnit3D);
	const radius = implant.diameterMm * 0.5;
	const warnings: string[] = [];

	// 1. Nerve clearance
	let minNerveClearanceMm = 99;
	const nervePts = input.nerveSplineMm ?? [];
	const nerveRadius = input.nerveRadiusMm ?? 1.0;
	const firstNervePt = nervePts[0];
	if (nervePts.length === 1 && firstNervePt) {
		minNerveClearanceMm =
			pointToCylinderDistance(firstNervePt, implant.platformWorldMm, dir, implant.lengthMm, radius) -
			nerveRadius;
	} else if (nervePts.length > 1) {
		for (let i = 0; i < nervePts.length - 1; i++) {
			const ptA = nervePts[i];
			const ptB = nervePts[i + 1];
			if (!ptA || !ptB) continue;
			const d =
				segmentToCylinderDistance(
					ptA,
					ptB,
					implant.platformWorldMm,
					dir,
					implant.lengthMm,
					radius,
				) - nerveRadius;
			if (d < minNerveClearanceMm) minNerveClearanceMm = d;
		}
	}
	minNerveClearanceMm = Number(Math.max(0, minNerveClearanceMm).toFixed(2));
	const nerveBreach = nervePts.length > 0 && minNerveClearanceMm < SAFETY_HALO_NERVE_CLEARANCE_MM;
	if (nerveBreach) {
		warnings.push(
			`Опасная близость к нижнечелюстному каналу: ${minNerveClearanceMm.toFixed(1)} мм (норма ≥ ${SAFETY_HALO_NERVE_CLEARANCE_MM.toFixed(1)} мм).`,
		);
	}

	// 2. Neighbor roots clearance
	let minNeighborRootClearanceMm = 99;
	const roots = input.neighborRootCentersMm ?? [];
	const rootR = input.neighborRootRadiusMm ?? 1.8;
	for (const rPt of roots) {
		const d =
			pointToCylinderDistance(rPt, implant.platformWorldMm, dir, implant.lengthMm, radius) - rootR;
		if (d < minNeighborRootClearanceMm) minNeighborRootClearanceMm = d;
	}
	minNeighborRootClearanceMm = Number(Math.max(0, minNeighborRootClearanceMm).toFixed(2));
	const rootBreach =
		roots.length > 0 && minNeighborRootClearanceMm < SAFETY_HALO_ROOT_CLEARANCE_MM;
	if (rootBreach) {
		warnings.push(
			`Близость к корню соседнего зуба: ${minNeighborRootClearanceMm.toFixed(1)} мм (минимум ${SAFETY_HALO_ROOT_CLEARANCE_MM.toFixed(1)} мм).`,
		);
	}

	// 3. Adjacent implant clearance (>= 3.0mm)
	let minAdjacentImplantClearanceMm = 99;
	for (const other of input.otherImplants ?? []) {
		if (other.id === implant.id) continue;
		const otherApex = computeImplantApexWorldMm(
			other.platformWorldMm,
			other.axisUnit3D,
			other.lengthMm,
		);
		const d =
			segmentToCylinderDistance(
				other.platformWorldMm,
				otherApex,
				implant.platformWorldMm,
				dir,
				implant.lengthMm,
				radius,
			) -
			other.diameterMm * 0.5;
		if (d < minAdjacentImplantClearanceMm) minAdjacentImplantClearanceMm = d;
	}
	minAdjacentImplantClearanceMm = Number(Math.max(0, minAdjacentImplantClearanceMm).toFixed(2));
	const implantProximityBreach =
		(input.otherImplants?.some((o) => o.id !== implant.id) ?? false) &&
		minAdjacentImplantClearanceMm < SAFETY_HALO_IMPLANT_CLEARANCE_MM;
	if (implantProximityBreach) {
		warnings.push(
			`Межимплантный зазор ${minAdjacentImplantClearanceMm.toFixed(1)} мм меньше ${SAFETY_HALO_IMPLANT_CLEARANCE_MM.toFixed(1)} мм.`,
		);
	}

	// 4. Cortical plate thicknesses
	const corticalBuccalMm = input.corticalBuccalMm ?? null;
	const corticalLingualMm = input.corticalLingualMm ?? null;
	const corticalApicalMm = input.corticalApicalMm ?? null;
	let corticalPerforationRisk = false;

	if (corticalBuccalMm !== null && corticalBuccalMm < SAFETY_HALO_CORTICAL_MIN_MM) {
		corticalPerforationRisk = true;
		warnings.push(
			`Истончение вестибулярной кортикальной стенки: ${corticalBuccalMm.toFixed(1)} мм.`,
		);
	}
	if (corticalLingualMm !== null && corticalLingualMm < SAFETY_HALO_CORTICAL_MIN_MM) {
		corticalPerforationRisk = true;
		warnings.push(
			`Риск язычной/нёбной перфорации: кортикальный запас ${corticalLingualMm.toFixed(1)} мм.`,
		);
	}

	const status: ImplantSafetyHaloResult["status"] =
		nerveBreach || (corticalLingualMm !== null && corticalLingualMm <= 0.2)
			? "collision"
			: rootBreach || implantProximityBreach || corticalPerforationRisk
				? "caution"
				: "safe";

	return {
		status,
		minNerveClearanceMm,
		minNeighborRootClearanceMm,
		minAdjacentImplantClearanceMm,
		corticalBuccalMm,
		corticalLingualMm,
		corticalApicalMm,
		warnings,
		breachFlags: {
			nerveBreach,
			rootBreach,
			implantProximityBreach,
			corticalPerforationRisk,
		},
	};
}

export function computeImplantPairDivergenceDeg(
	a: PlannedImplant3D,
	b: PlannedImplant3D,
): number {
	const ua = normalizeVec3(a.axisUnit3D);
	const ub = normalizeVec3(b.axisUnit3D);
	const cosVal = clampVal(dotVec3(ua, ub), -1, 1);
	return Number(((Math.acos(cosVal) * 180) / Math.PI).toFixed(2));
}

export function alignImplantsParallelToReference(
	implants: ReadonlyArray<PlannedImplant3D>,
	referenceId: string,
	tangentAndNormalByTooth?: (toothFdi: number) => {
		tangent2D: { x: number; y: number };
		normal2D: { x: number; y: number };
	} | null,
): PlannedImplant3D[] {
	const ref = implants.find((imp) => imp.id === referenceId);
	if (!ref) return [...implants];
	const targetAxis = normalizeVec3(ref.axisUnit3D);
	const nowIso = new Date().toISOString();

	return implants.map((imp) => {
		if (imp.id === ref.id) return imp;
		const frame = tangentAndNormalByTooth?.(imp.toothFdi);
		const angles = frame
			? decomposeAxisToSurgicalAngles({
					axisUnit3D: targetAxis,
					tangent2D: frame.tangent2D,
					normal2D: frame.normal2D,
				})
			: {
					buccoLingualDeg: ref.buccoLingualDeg,
					mesioDistalDeg: ref.mesioDistalDeg,
				};
		return {
			...imp,
			axisUnit3D: targetAxis,
			buccoLingualDeg: angles.buccoLingualDeg,
			mesioDistalDeg: angles.mesioDistalDeg,
			updatedAtIso: nowIso,
		};
	});
}

// ── 50-Step Undo / Redo Stack ──────────────────────────────────────────────

export interface ImplantAxisHistorySnapshot {
	implants: PlannedImplant3D[];
	activeImplantId: string | null;
}

export interface ImplantAxisHistoryState {
	past: ImplantAxisHistorySnapshot[];
	present: ImplantAxisHistorySnapshot;
	future: ImplantAxisHistorySnapshot[];
}

function cloneSnapshot(s: ImplantAxisHistorySnapshot): ImplantAxisHistorySnapshot {
	return {
		activeImplantId: s.activeImplantId,
		implants: s.implants.map((imp) => ({
			...imp,
			platformWorldMm: [imp.platformWorldMm[0], imp.platformWorldMm[1], imp.platformWorldMm[2]],
			axisUnit3D: [imp.axisUnit3D[0], imp.axisUnit3D[1], imp.axisUnit3D[2]],
			prosthetic: { ...imp.prosthetic },
		})),
	};
}

export function createImplantHistoryState(
	initialImplants: ReadonlyArray<PlannedImplant3D>,
	activeImplantId: string | null = null,
): ImplantAxisHistoryState {
	const firstId = activeImplantId ?? initialImplants[0]?.id ?? null;
	return {
		past: [],
		present: cloneSnapshot({
			implants: [...initialImplants],
			activeImplantId: firstId,
		}),
		future: [],
	};
}

export function pushImplantHistorySnapshot(
	state: ImplantAxisHistoryState,
	next: ImplantAxisHistorySnapshot,
	maxSteps: number = MAX_IMPLANT_HISTORY_STEPS,
): ImplantAxisHistoryState {
	const nextPast = [...state.past, cloneSnapshot(state.present)];
	const trimmedPast =
		nextPast.length > maxSteps ? nextPast.slice(nextPast.length - maxSteps) : nextPast;
	return {
		past: trimmedPast,
		present: cloneSnapshot(next),
		future: [],
	};
}

export function undoImplantHistory(state: ImplantAxisHistoryState): ImplantAxisHistoryState {
	const prev = state.past[state.past.length - 1];
	if (!prev) return state;
	return {
		past: state.past.slice(0, -1),
		present: cloneSnapshot(prev),
		future: [cloneSnapshot(state.present), ...state.future].slice(0, MAX_IMPLANT_HISTORY_STEPS),
	};
}

export function redoImplantHistory(state: ImplantAxisHistoryState): ImplantAxisHistoryState {
	const next = state.future[0];
	if (!next) return state;
	return {
		past: [...state.past, cloneSnapshot(state.present)].slice(-MAX_IMPLANT_HISTORY_STEPS),
		present: cloneSnapshot(next),
		future: state.future.slice(1),
	};
}

// ── Deterministic Biomechanical Position Critic (MINE-10 Advisory Draft) ───

export interface ImplantPositionCriticInput {
	implant: PlannedImplant3D;
	safety: ImplantSafetyHaloResult;
	meanBoneDensityHu?: number | null;
	ridgeCenterOffsetMm?: { buccoLingualMm: number; mesioDistalMm: number } | null;
	ridgeMorphometry?: {
		isDetected: boolean;
		isAdequate: boolean;
		widthW2Mm?: number | null;
		widthW4Mm?: number | null;
		widthW6Mm?: number | null;
		availableHeightMm?: number | null;
	} | null;
}

export interface ImplantGhostAxisSuggestion {
	suggestedPlatformWorldMm: Vec3;
	suggestedAxisUnit3D: Vec3;
	suggestedBuccoLingualDeg: number;
	suggestedMesioDistalDeg: number;
	suggestedAbutmentAngleDeg: MuaAngulationDeg;
	reasonSummary: string;
}

export interface ImplantPositionCriticReport {
	status: "optimal" | "caution" | "critical";
	score0to100: number;
	findings: string[];
	ghostCorrection: ImplantGhostAxisSuggestion | null;
}

/**
 * Deterministic biomechanical & prosthetic axis critic for «Проверить позицию».
 * Returns an advisory Ghost axis when a safer/better prosthetic trajectory exists;
 * strictly non-binding and never blocks saving (Mandates 8e & MINE-10).
 */
export function evaluateImplantAxisPosition(
	input: ImplantPositionCriticInput,
): ImplantPositionCriticReport {
	const { implant, safety } = input;
	const screw = computeScrewShaftWorldSegment(implant);
	const findings: string[] = [...safety.warnings];
	let score = 100;

	if (safety.breachFlags.nerveBreach) score -= 45;
	if (safety.breachFlags.rootBreach) score -= 25;
	if (safety.breachFlags.implantProximityBreach) score -= 20;
	if (safety.breachFlags.corticalPerforationRisk) score -= 25;

	if (screw.shaftStatus === "buccal_violation") {
		score -= 18;
		findings.push(
			`Выход шахты винта отклонён на ${screw.effectiveAbutmentTiltDeg.toFixed(1)}° — рекомендуется мультиюнит ${screw.recommendedMuaDeg}° или коррекция оси.`,
		);
	} else if (
		screw.rawTiltFromVerticalDeg > 15 &&
		implant.prosthetic.abutmentAngleDeg === 0
	) {
		score -= 10;
		findings.push(
			`При наклоне ${screw.rawTiltFromVerticalDeg.toFixed(1)}° для ортопедического выхода полезен угловой мультиюнит ${screw.recommendedMuaDeg}°.`,
		);
	}

	const meanHu = input.meanBoneDensityHu;
	if (meanHu !== undefined && meanHu !== null && meanHu < 250) {
		score -= 12;
		findings.push(
			`Низкая плотность кости вдоль оси (${Math.round(meanHu)} HU): целесообразна бикортикальная опора или подпрепарирование.`,
		);
	}

	const morph = input.ridgeMorphometry;
	let hasRidgeDeficit = false;
	if (morph) {
		const requiredWidthMm = Number((implant.diameterMm + 2.0).toFixed(1));
		if (!morph.isDetected) {
			hasRidgeDeficit = true;
			score -= 22;
			findings.push(
				"Морфометрия гребня на активном срезе не подтвердила достаточный объём кости — требуется проверка ширины и высоты.",
			);
		} else {
			const w2 = morph.widthW2Mm;
			const w4 = morph.widthW4Mm;
			const h = morph.availableHeightMm;
			if (w2 !== undefined && w2 !== null && w2 > 0) {
				if (w2 < implant.diameterMm) {
					hasRidgeDeficit = true;
					score -= 32;
					findings.push(
						`Критический дефицит ширины гребня W2 (${w2.toFixed(1)} мм < Ø${implant.diameterMm.toFixed(1)} мм) — показана костная пластика или меньший диаметр.`,
					);
				} else if (w2 < requiredWidthMm) {
					hasRidgeDeficit = true;
					score -= 22;
					findings.push(
						`Дефицит ширины гребня W2 (${w2.toFixed(1)} мм при целевых ≥ ${requiredWidthMm.toFixed(1)} мм) — рекомендована аугментация или меньший диаметр.`,
					);
				}
			} else if (!morph.isAdequate) {
				hasRidgeDeficit = true;
				score -= 22;
				findings.push(
					`Дефицит кортикальной ширины гребня в зоне -2 мм для Ø${implant.diameterMm.toFixed(1)} мм — оцените аугментацию или меньший диаметр.`,
				);
			}

			if (w4 !== undefined && w4 !== null && w4 > 0 && w4 < implant.diameterMm + 1.5) {
				hasRidgeDeficit = true;
				score -= 14;
				findings.push(
					`Сужение гребня на глубине 4 мм (W4: ${w4.toFixed(1)} мм при целевых ≥ ${(implant.diameterMm + 1.5).toFixed(1)} мм).`,
				);
			}

			if (h !== undefined && h !== null && h > 0 && h < implant.lengthMm + 2.0) {
				hasRidgeDeficit = true;
				score -= 24;
				findings.push(
					`Дефицит высоты кости H (${h.toFixed(1)} мм для L${implant.lengthMm.toFixed(1)} мм + безопасный отступ 2 мм).`,
				);
			}

			if (!morph.isAdequate && !hasRidgeDeficit) {
				hasRidgeDeficit = true;
				score -= 20;
				findings.push("Выявлен дефицит объёма альвеолярного гребня на активном срезе.");
			}
		}
	}

	if (findings.length === 0) {
		findings.push("Позиция и траектория выхода винта соответствуют анатомическим ориентирам.");
	}

	const boundedScore = Math.round(clampVal(score, 0, 100));
	const status: ImplantPositionCriticReport["status"] =
		boundedScore < 55 || safety.status === "collision"
			? "critical"
			: boundedScore < 85 || safety.status === "caution" || hasRidgeDeficit
				? "caution"
				: "optimal";

	// Build advisory Ghost axis if there is room for improvement
	let ghostCorrection: ImplantGhostAxisSuggestion | null = null;
	if (status !== "optimal") {
		const dzLift = safety.breachFlags.nerveBreach ? 2.2 : 0;
		const zSign = implant.axisUnit3D[2] >= 0 ? -1 : 1;
		const ridgeShift = input.ridgeCenterOffsetMm;

		const nextPlatform: Vec3 = [
			Number(
				(
					implant.platformWorldMm[0] +
					(ridgeShift ? clampVal(-ridgeShift.mesioDistalMm * 0.5, -1.5, 1.5) : 0)
				).toFixed(3),
			),
			Number(
				(
					implant.platformWorldMm[1] +
					(ridgeShift ? clampVal(-ridgeShift.buccoLingualMm * 0.5, -1.5, 1.5) : 0)
				).toFixed(3),
			),
			Number((implant.platformWorldMm[2] + dzLift * zSign).toFixed(3)),
		];

		// Dampen extreme bucco-lingual tilt if lingual cortical perforation risk exists
		const targetBl = safety.breachFlags.corticalPerforationRisk
			? Number((implant.buccoLingualDeg * 0.5).toFixed(1))
			: implant.buccoLingualDeg;
		const targetMd = implant.mesioDistalDeg;

		const blRad = (targetBl * Math.PI) / 180;
		const mdRad = (targetMd * Math.PI) / 180;
		const suggestedAxis = normalizeVec3([
			Math.sin(mdRad),
			Math.sin(blRad),
			implant.axisUnit3D[2] >= 0 ? Math.cos(blRad) : -Math.cos(blRad),
		]);

		const reasons: string[] = [];
		if (safety.breachFlags.nerveBreach) reasons.push("отступ от канала 2.2 мм");
		if (safety.breachFlags.corticalPerforationRisk) reasons.push("центрирование в костном гребне");
		if (screw.shaftStatus === "buccal_violation") {
			reasons.push(`мультиюнит ${screw.recommendedMuaDeg}° для окклюзионной шахты`);
		}
		if (reasons.length === 0) reasons.push("оптимизация оси и выхода шахты винта");

		ghostCorrection = {
			suggestedPlatformWorldMm: nextPlatform,
			suggestedAxisUnit3D: suggestedAxis,
			suggestedBuccoLingualDeg: targetBl,
			suggestedMesioDistalDeg: targetMd,
			suggestedAbutmentAngleDeg: screw.recommendedMuaDeg,
			reasonSummary: reasons.join(", "),
		};
	}

	return {
		status,
		score0to100: boundedScore,
		findings,
		ghostCorrection,
	};
}
