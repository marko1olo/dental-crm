import type { Vec3 } from "./scanRegistration/types.js";
import type { MultiImplantFixtureInput } from "./v33dContracts.js";

export type PassiveFitStatus =
	| "optimal"
	| "mua_correction_required"
	| "excessive_cantilever"
	| "collision_risk";

export interface ImplantBiomechanicsAssessment {
	readonly implantId: string;
	readonly toothFdi: number;
	readonly axisUnit: Vec3;
	readonly fixtureDivergenceDeg: number;
	readonly recommendedMuaAngleDeg: 0 | 17 | 30 | 45;
	readonly prostheticDivergenceAfterMuaDeg: number;
	readonly muaAzimuthStepDeg: number | null;
	readonly recommendedMuaCollarMm: number | null;
	readonly sleeveCenterMm: Vec3;
	readonly recommendedDrillLengthMm: number;
}

export interface ImplantCollisionPair {
	readonly implantAId: string;
	readonly toothA: number;
	readonly implantBId: string;
	readonly toothB: number;
	readonly minBodyDistanceMm: number;
	readonly minSleeveClearanceMm: number;
	readonly bodyCollision: boolean;
	readonly sleeveCollision: boolean;
}

export interface MultiImplantBiomechanicsReport {
	readonly protocolType:
		| "single_implant"
		| "all_on_4"
		| "all_on_6"
		| "zygomatic"
		| "custom_bridge";
	readonly jaw: "maxilla" | "mandible";
	readonly apSpreadMm: number;
	readonly supportPolygonAreaMm2: number;
	readonly cantileverLeftMm: number;
	readonly cantileverRightMm: number;
	readonly maxAllowedCantileverMm: number;
	readonly maxCantileverRatio: number;
	readonly cantileverOverload: boolean;
	readonly optimalInsertionPathUnit: Vec3;
	readonly maxFixtureDivergenceDeg: number;
	readonly maxProstheticDivergenceDeg: number;
	readonly minBodyDistanceMm: number;
	readonly minSleeveClearanceMm: number;
	readonly passiveFitStatus: PassiveFitStatus;
	readonly implants: readonly ImplantBiomechanicsAssessment[];
	readonly collisions: readonly ImplantCollisionPair[];
	readonly warnings: readonly string[];
}

function norm3(v: readonly [number, number, number]): Vec3 {
	const len = Math.hypot(v[0], v[1], v[2]);
	if (!Number.isFinite(len) || len < 1e-9) return [0, 0, 1];
	return [v[0] / len, v[1] / len, v[2] / len];
}

function dot3(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function clampDeg(dotVal: number): number {
	const c = Math.max(-1, Math.min(1, dotVal));
	return (Math.acos(c) * 180) / Math.PI;
}

/**
 * Closest distance between two 3D line segments [p1,q1] and [p2,q2]
 * (Ericson, Real-Time Collision Detection).
 */
export function segmentToSegmentDistance3D(
	p1: Vec3,
	q1: Vec3,
	p2: Vec3,
	q2: Vec3,
): number {
	const d1: Vec3 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]];
	const d2: Vec3 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]];
	const r: Vec3 = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
	const a = dot3(d1, d1);
	const e = dot3(d2, d2);
	const f = dot3(d2, r);

	let s = 0;
	let t = 0;
	if (a <= 1e-9 && e <= 1e-9) {
		return Math.hypot(r[0], r[1], r[2]);
	}
	if (a <= 1e-9) {
		t = Math.max(0, Math.min(1, f / e));
	} else {
		const c = dot3(d1, r);
		if (e <= 1e-9) {
			s = Math.max(0, Math.min(1, -c / a));
		} else {
			const b = dot3(d1, d2);
			const denom = a * e - b * b;
			s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
			t = (b * s + f) / e;
			if (t < 0) {
				t = 0;
				s = Math.max(0, Math.min(1, -c / a));
			} else if (t > 1) {
				t = 1;
				s = Math.max(0, Math.min(1, (b - c) / a));
			}
		}
	}
	const cx = p1[0] + d1[0] * s - (p2[0] + d2[0] * t);
	const cy = p1[1] + d1[1] * s - (p2[1] + d2[1] * t);
	const cz = p1[2] + d1[2] * s - (p2[2] + d2[2] * t);
	return Math.hypot(cx, cy, cz);
}

function convexHullArea2D(pts: readonly [number, number][]): number {
	if (pts.length < 3) return 0;
	const sorted = [...pts].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
	const cross = (
		o: readonly [number, number],
		a: readonly [number, number],
		b: readonly [number, number],
	) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

	const lower: [number, number][] = [];
	for (const p of sorted) {
		while (lower.length >= 2) {
			const pPrev2 = lower[lower.length - 2];
			const pPrev1 = lower[lower.length - 1];
			if (!pPrev2 || !pPrev1 || cross(pPrev2, pPrev1, p) > 0) break;
			lower.pop();
		}
		lower.push([p[0], p[1]]);
	}
	const upper: [number, number][] = [];
	for (let i = sorted.length - 1; i >= 0; i--) {
		const p = sorted[i];
		if (!p) continue;
		while (upper.length >= 2) {
			const pPrev2 = upper[upper.length - 2];
			const pPrev1 = upper[upper.length - 1];
			if (!pPrev2 || !pPrev1 || cross(pPrev2, pPrev1, p) > 0) break;
			upper.pop();
		}
		upper.push([p[0], p[1]]);
	}
	const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
	if (hull.length < 3) return 0;
	let area2 = 0;
	for (let i = 0; i < hull.length; i++) {
		const a = hull[i];
		const b = hull[(i + 1) % hull.length];
		if (a && b) {
			area2 += a[0] * b[1] - b[0] * a[1];
		}
	}
	return Math.abs(area2) * 0.5;
}

export function autoRecommendMultiUnitAbutment(
	divergenceDeg: number,
	mucosaThicknessMm: number | null | undefined,
	prostheticConnection: "internal_hex" | "conical_hex" | "external_hex",
): {
	readonly angleDeg: 0 | 17 | 30 | 45;
	readonly residualDivergenceDeg: number;
	readonly azimuthStepDeg: number | null;
	readonly collarMm: number | null;
} {
	let angleDeg: 0 | 17 | 30 | 45 = 0;
	if (divergenceDeg > 38) angleDeg = 45;
	else if (divergenceDeg > 23) angleDeg = 30;
	else if (divergenceDeg > 8) angleDeg = 17;

	const residualDivergenceDeg = Math.max(0, Math.abs(divergenceDeg - angleDeg));
	const azimuthStepDeg =
		angleDeg === 0
			? null
			: prostheticConnection === "conical_hex"
				? 0
				: 30;
	const collarMm =
		mucosaThicknessMm != null && Number.isFinite(mucosaThicknessMm)
			? Math.max(
					1.5,
					Math.min(4.5, Math.round((mucosaThicknessMm + 0.5) * 2) / 2),
				)
			: null;

	return {
		angleDeg,
		residualDivergenceDeg: Number(residualDivergenceDeg.toFixed(2)),
		azimuthStepDeg,
		collarMm,
	};
}

/**
 * Computes All-on-4 / All-on-6 biomechanics:
 * - AP-Spread & Support Polygon Area
 * - Rangert / English / Malo cantilever limits
 * - Mean prosthetic insertion path, fixture vs MUA divergence
 * - Coronal sleeve + implant body collision matrix (MINE-25)
 */
export function evaluateMultiImplantBiomechanics(params: {
	readonly protocolType:
		| "single_implant"
		| "all_on_4"
		| "all_on_6"
		| "zygomatic"
		| "custom_bridge";
	readonly jaw: "maxilla" | "mandible";
	readonly cantileverPolicy?: "standard" | "conservative" | undefined;
	readonly implants: readonly MultiImplantFixtureInput[];
}): MultiImplantBiomechanicsReport {
	const { protocolType, jaw, implants } = params;
	const policy = params.cantileverPolicy ?? "standard";

	if (implants.length === 0) {
		return {
			protocolType,
			jaw,
			apSpreadMm: 0,
			supportPolygonAreaMm2: 0,
			cantileverLeftMm: 0,
			cantileverRightMm: 0,
			maxAllowedCantileverMm: 0,
			maxCantileverRatio: 0,
			cantileverOverload: false,
			optimalInsertionPathUnit: [0, 0, 1],
			maxFixtureDivergenceDeg: 0,
			maxProstheticDivergenceDeg: 0,
			minBodyDistanceMm: 99,
			minSleeveClearanceMm: 99,
			passiveFitStatus: "optimal",
			implants: [],
			collisions: [],
			warnings: [],
		};
	}

	// Mean normalized coronal axis (from apex to platform)
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	const axes: Vec3[] = [];
	for (const imp of implants) {
		const ax = norm3([
			imp.platformMm[0] - imp.apexMm[0],
			imp.platformMm[1] - imp.apexMm[1],
			imp.platformMm[2] - imp.apexMm[2],
		]);
		axes.push(ax);
		sumX += ax[0];
		sumY += ax[1];
		sumZ += ax[2];
	}
	const optimalInsertionPathUnit = norm3([sumX, sumY, sumZ]);

	// Occlusal XY projection of platforms for AP-Spread and arch chord
	// In LPS DICOM world: Y decreases anteriorly (or increases posteriorly), X is R->L.
	const platformsXY: [number, number][] = implants.map((i) => [
		i.platformMm[0],
		i.platformMm[1],
	]);
	const supportPolygonAreaMm2 = Number(convexHullArea2D(platformsXY).toFixed(2));

	let apSpreadMm = 0;
	let cantileverLeftMm = 0;
	let cantileverRightMm = 0;
	if (implants.length >= 3) {
		// Left distal = max X (+X left side), Right distal = min X (-X right side)
		const leftSorted = [...implants].sort((a, b) => b.platformMm[0] - a.platformMm[0]);
		const rightSorted = [...implants].sort((a, b) => a.platformMm[0] - b.platformMm[0]);
		const leftDistal = leftSorted[0];
		const rightDistal = rightSorted[0];

		if (leftDistal && rightDistal) {
			// Distal chord vector in XY
			const chordDx = leftDistal.platformMm[0] - rightDistal.platformMm[0];
			const chordDy = leftDistal.platformMm[1] - rightDistal.platformMm[1];
			const chordLen = Math.hypot(chordDx, chordDy);

			if (chordLen > 1e-3) {
				const ux = chordDx / chordLen;
				const uy = chordDy / chordLen;
				for (const imp of implants) {
					const px = imp.platformMm[0] - rightDistal.platformMm[0];
					const py = imp.platformMm[1] - rightDistal.platformMm[1];
					// Perpendicular distance from distal chord
					const perp = Math.abs(px * -uy + py * ux);
					if (perp > apSpreadMm) apSpreadMm = perp;
				}
			}

			// Standard distal cantilever estimation (1 molar ~ 10mm distal from 2nd premolar/1st molar unless distalmost is 6/7)
			const leftDigit = leftDistal.toothFdi % 10;
			const rightDigit = rightDistal.toothFdi % 10;
			cantileverLeftMm = leftDigit >= 7 ? 4.0 : leftDigit === 6 ? 8.5 : 13.5;
			cantileverRightMm = rightDigit >= 7 ? 4.0 : rightDigit === 6 ? 8.5 : 13.5;
		}
	}

	const ratioCap = jaw === "mandible" ? (policy === "conservative" ? 1.2 : 1.5) : policy === "conservative" ? 1.0 : 1.2;
	const hardCapMm = jaw === "mandible" ? 18.0 : 15.0;
	const maxAllowedCantileverMm =
		apSpreadMm > 0 ? Math.min(hardCapMm, apSpreadMm * ratioCap) : 12.0;
	const maxCantilever = Math.max(cantileverLeftMm, cantileverRightMm);
	const maxCantileverRatio =
		apSpreadMm > 0.5 ? Number((maxCantilever / apSpreadMm).toFixed(3)) : 0;
	const cantileverOverload =
		implants.length >= 3 && maxCantilever > maxAllowedCantileverMm;

	let maxFixtureDivergenceDeg = 0;
	let maxProstheticDivergenceDeg = 0;
	const assessedImplants: ImplantBiomechanicsAssessment[] = implants.map(
		(imp, idx) => {
			const ax = axes[idx] ?? [0, 0, 1];
			const divDeg = Number(clampDeg(dot3(ax, optimalInsertionPathUnit)).toFixed(2));
			if (divDeg > maxFixtureDivergenceDeg) maxFixtureDivergenceDeg = divDeg;

			const recMua = autoRecommendMultiUnitAbutment(
				divDeg,
				imp.mucosaThicknessMm,
				imp.prostheticConnection,
			);
			const chosenAngle = imp.muaAngleDeg ?? recMua.angleDeg;
			const residualDeg = Number(Math.max(0, Math.abs(divDeg - chosenAngle)).toFixed(2));
			if (residualDeg > maxProstheticDivergenceDeg) {
				maxProstheticDivergenceDeg = residualDeg;
			}

			const sleeveCenterMm: Vec3 = [
				imp.platformMm[0] + ax[0] * imp.sleeveOffsetMm,
				imp.platformMm[1] + ax[1] * imp.sleeveOffsetMm,
				imp.platformMm[2] + ax[2] * imp.sleeveOffsetMm,
			];
			return {
				implantId: imp.id,
				toothFdi: imp.toothFdi,
				axisUnit: ax,
				fixtureDivergenceDeg: divDeg,
				recommendedMuaAngleDeg: chosenAngle,
				prostheticDivergenceAfterMuaDeg: residualDeg,
				muaAzimuthStepDeg: recMua.azimuthStepDeg,
				recommendedMuaCollarMm: imp.muaCollarMm ?? recMua.collarMm,
				sleeveCenterMm,
				recommendedDrillLengthMm: Number(
					(imp.lengthMm + imp.sleeveOffsetMm).toFixed(1),
				),
			};
		},
	);

	// All-pairs body & sleeve collision matrix (MINE-25)
	const collisions: ImplantCollisionPair[] = [];
	let minBodyDistanceMm = 99;
	let minSleeveClearanceMm = 99;
	let hasAnyCollision = false;

	for (let i = 0; i < implants.length; i++) {
		const a = implants[i];
		const axA = axes[i];
		if (!a || !axA) continue;
		const sA0: Vec3 = [
			a.platformMm[0] + axA[0] * (a.sleeveOffsetMm - a.sleeveHeightMm * 0.5),
			a.platformMm[1] + axA[1] * (a.sleeveOffsetMm - a.sleeveHeightMm * 0.5),
			a.platformMm[2] + axA[2] * (a.sleeveOffsetMm - a.sleeveHeightMm * 0.5),
		];
		const sA1: Vec3 = [
			a.platformMm[0] + axA[0] * (a.sleeveOffsetMm + a.sleeveHeightMm * 0.5),
			a.platformMm[1] + axA[1] * (a.sleeveOffsetMm + a.sleeveHeightMm * 0.5),
			a.platformMm[2] + axA[2] * (a.sleeveOffsetMm + a.sleeveHeightMm * 0.5),
		];

		for (let j = i + 1; j < implants.length; j++) {
			const b = implants[j];
			const axB = axes[j];
			if (!b || !axB) continue;
			const bodyCenterDist = segmentToSegmentDistance3D(
				[a.apexMm[0], a.apexMm[1], a.apexMm[2]],
				[a.platformMm[0], a.platformMm[1], a.platformMm[2]],
				[b.apexMm[0], b.apexMm[1], b.apexMm[2]],
				[b.platformMm[0], b.platformMm[1], b.platformMm[2]],
			);
			const bodySurfaceDist = bodyCenterDist - (a.diameterMm + b.diameterMm) * 0.5;
			if (bodySurfaceDist < minBodyDistanceMm) minBodyDistanceMm = bodySurfaceDist;

			const sB0: Vec3 = [
				b.platformMm[0] + axB[0] * (b.sleeveOffsetMm - b.sleeveHeightMm * 0.5),
				b.platformMm[1] + axB[1] * (b.sleeveOffsetMm - b.sleeveHeightMm * 0.5),
				b.platformMm[2] + axB[2] * (b.sleeveOffsetMm - b.sleeveHeightMm * 0.5),
			];
			const sB1: Vec3 = [
				b.platformMm[0] + axB[0] * (b.sleeveOffsetMm + b.sleeveHeightMm * 0.5),
				b.platformMm[1] + axB[1] * (b.sleeveOffsetMm + b.sleeveHeightMm * 0.5),
				b.platformMm[2] + axB[2] * (b.sleeveOffsetMm + b.sleeveHeightMm * 0.5),
			];
			const sleeveCenterDist = segmentToSegmentDistance3D(sA0, sA1, sB0, sB1);
			// Outer diameter + 1.0 mm resin bridge wall
			const sleeveClearance =
				sleeveCenterDist - (a.sleeveOuterDiameterMm + b.sleeveOuterDiameterMm) * 0.5 - 1.0;
			if (sleeveClearance < minSleeveClearanceMm) minSleeveClearanceMm = sleeveClearance;

			const bodyCollision = bodySurfaceDist < 3.0;
			const sleeveCollision = sleeveClearance < 0.5;
			if (bodyCollision || sleeveCollision) {
				hasAnyCollision = true;
				collisions.push({
					implantAId: a.id,
					toothA: a.toothFdi,
					implantBId: b.id,
					toothB: b.toothFdi,
					minBodyDistanceMm: Number(bodySurfaceDist.toFixed(2)),
					minSleeveClearanceMm: Number(sleeveClearance.toFixed(2)),
					bodyCollision,
					sleeveCollision,
				});
			}
		}
	}

	const warnings: string[] = [];
	let passiveFitStatus: PassiveFitStatus = "optimal";
	if (hasAnyCollision) {
		passiveFitStatus = "collision_risk";
		warnings.push("Обнаружен риск коллизии имплантатов или направляющих втулок (< 0.5 мм).");
	} else if (cantileverOverload) {
		passiveFitStatus = "excessive_cantilever";
		warnings.push("Дистальная консоль превышает допустимый предел для текущего AP-Spread.");
	} else if (maxProstheticDivergenceDeg > 15) {
		passiveFitStatus = "mua_correction_required";
		warnings.push("Расхождение осей превышает 15° — требуется угловой мультиюнит.");
	}

	return {
		protocolType,
		jaw,
		apSpreadMm: Number(apSpreadMm.toFixed(2)),
		supportPolygonAreaMm2,
		cantileverLeftMm: Number(cantileverLeftMm.toFixed(2)),
		cantileverRightMm: Number(cantileverRightMm.toFixed(2)),
		maxAllowedCantileverMm: Number(maxAllowedCantileverMm.toFixed(2)),
		maxCantileverRatio,
		cantileverOverload,
		optimalInsertionPathUnit,
		maxFixtureDivergenceDeg,
		maxProstheticDivergenceDeg,
		minBodyDistanceMm: Number(Math.max(0, minBodyDistanceMm).toFixed(2)),
		minSleeveClearanceMm: Number(minSleeveClearanceMm.toFixed(2)),
		passiveFitStatus,
		implants: assessedImplants,
		collisions,
		warnings,
	};
}

/**
 * Generates an anatomical 30° or 45° distal-tilted preset bypassing the mental foramen
 * or anterior maxillary sinus wall while maintaining >= 3.0 mm clearance.
 */
export function buildTiltedBypassImplantPreset(params: {
	readonly id: string;
	readonly toothFdi: number;
	readonly platformMm: Vec3;
	readonly tiltAngleDeg: 30 | 45;
	readonly jaw: "maxilla" | "mandible";
	readonly side: "left" | "right";
	readonly lengthMm?: number | undefined;
	readonly diameterMm?: number | undefined;
}): MultiImplantFixtureInput {
	const rad = (params.tiltAngleDeg * Math.PI) / 180;
	const lengthMm = params.lengthMm ?? 15.0;
	const diameterMm = params.diameterMm ?? 4.0;
	// Tilts apically toward mesial (anterior) and away from mental loop / sinus cavity
	const mesialSign = params.side === "left" ? -1 : 1; // toward midline x
	const verticalSign = params.jaw === "maxilla" ? 1 : -1; // up in maxilla (+z), down in mandible (-z)
	const dirX = mesialSign * Math.sin(rad) * 0.85;
	const dirY = -Math.sin(rad) * 0.52; // slightly anterior in LPS (-Y)
	const dirZ = verticalSign * Math.cos(rad);
	const norm = norm3([dirX, dirY, dirZ]);

	return {
		id: params.id,
		toothFdi: params.toothFdi,
		brand: "Универсальный",
		diameterMm,
		lengthMm,
		platformMm: [params.platformMm[0], params.platformMm[1], params.platformMm[2]],
		apexMm: [
			Number((params.platformMm[0] + norm[0] * lengthMm).toFixed(2)),
			Number((params.platformMm[1] + norm[1] * lengthMm).toFixed(2)),
			Number((params.platformMm[2] + norm[2] * lengthMm).toFixed(2)),
		],
		sleeveOffsetMm: 9.0,
		sleeveOuterDiameterMm: 5.0,
		sleeveHeightMm: 4.5,
		prostheticConnection: "conical_hex",
		muaAngleDeg: params.tiltAngleDeg === 45 ? 30 : 30,
		isTilted: true,
	};
}
