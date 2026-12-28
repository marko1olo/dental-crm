/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT DETERMINISTIC 3D IMPLANT SITE ENGINE (Calibrated Voxel Grid Only)
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure 3D geometry & HU-profile calculator for preliminary implant site sizing:
 *  - Zero hardcoded "D2" defaults, zero random values, zero scanId/vendor branching
 *  - Strict orthonormal local arch basis (`tangent`, `buccalNormal`, `upVector`)
 *    with zero-vector / collinearity guards
 *  - Honest `null` + `siteQuality: "unmeasurable"` whenever HU volume coverage
 *    or anatomical boundary (`iacOrSinusBoundaryMm`) is absent
 *  - Hard clinical safety reserves:
 *      * >= 2.0 mm apical reserve to mandibular canal (IAC) or maxillary sinus floor
 *      * >= 1.0 mm cortical plate reserve on EACH buccolingual wall (2.0 mm total)
 *      * >= 1.5 mm mesiodistal clearance to every adjacent tooth root
 *      * >= 3.0 mm inter-implant clearance between adjacent implant sites
 *
 * Strictly advisory (MINE-10). Zero DOM/Node-fs/sharp/network dependencies.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { trilinear, type Vec3 } from "./cprMath.js";
import { cross3, dot3, len3, sub3 } from "./implantGeometry/mathVectors.js";
import {
	SAFETY_HALO_CORTICAL_MIN_MM,
	SAFETY_HALO_IMPLANT_CLEARANCE_MM,
	SAFETY_HALO_NERVE_CLEARANCE_MM,
	SAFETY_HALO_ROOT_CLEARANCE_MM,
} from "./implantAxisContracts.js";
import type {
	CbctAugmentationConsideration,
	CbctSiteQuality,
} from "./cbctModularAnalysisContracts.js";

export const DETERMINISTIC_APICAL_RESERVE_MM = SAFETY_HALO_NERVE_CLEARANCE_MM; // 2.0 mm
export const DETERMINISTIC_CORTICAL_WALL_RESERVE_MM = SAFETY_HALO_CORTICAL_MIN_MM; // 1.0 mm per side
export const DETERMINISTIC_ROOT_CLEARANCE_MM = SAFETY_HALO_ROOT_CLEARANCE_MM; // 1.5 mm
export const DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM = SAFETY_HALO_IMPLANT_CLEARANCE_MM; // 3.0 mm

const DEFAULT_BONE_THRESHOLD_HU = 300;
const DEFAULT_CORTICAL_THRESHOLD_HU = 700;
const DEFAULT_MIN_ADEQUATE_HEIGHT_MM = 8.0;
const DEFAULT_MIN_BORDERLINE_HEIGHT_MM = 5.0;
const DEFAULT_MIN_ADEQUATE_WIDTH_MM = 6.0;
const DEFAULT_MIN_BORDERLINE_WIDTH_MM = 4.5;
const DEFAULT_DEFAULT_TILT_CAP_DEG = 45;

export interface Point3Mm {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export interface VoxelGridVolume3D {
	readonly data: ArrayLike<number>;
	readonly dimensions: readonly [number, number, number];
	readonly spacingMm: readonly [number, number, number];
	readonly originMm?: readonly [number, number, number] | undefined;
}

export interface ImplantSiteLocalBasis {
	readonly tangent: Point3Mm;
	readonly buccalNormal: Point3Mm;
	readonly upVector: Point3Mm;
}

export interface AdjacentImplantRefMm {
	readonly centerMm: Point3Mm;
	readonly diameterMm?: number | undefined;
}

export interface DeterministicImplantSiteInput {
	readonly jaw: "maxilla" | "mandible";
	readonly siteCenterMm: Point3Mm;
	readonly basis: ImplantSiteLocalBasis;
	readonly getHuAtMm?: ((x: number, y: number, z: number) => number | null) | undefined;
	readonly volume?: VoxelGridVolume3D | undefined;
	/** Critical boundary point(s) (IAC canal roof or maxillary sinus floor). */
	readonly iacOrSinusBoundaryMm?: Point3Mm | readonly Point3Mm[] | null | undefined;
	readonly adjacentRootPointsMm?: readonly Point3Mm[] | undefined;
	readonly adjacentRootRadiusMm?: number | undefined;
	readonly adjacentImplantsMm?: readonly AdjacentImplantRefMm[] | undefined;
	/** Optional occlusal/antagonist direction target point used to estimate crown-driven tilt. */
	readonly antagonistTargetMm?: Point3Mm | null | undefined;
	readonly plannedImplantDiameterMm?: number | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly corticalThresholdHu?: number | undefined;
	readonly maxProbeHeightMm?: number | undefined;
	readonly maxProbeHalfWidthMm?: number | undefined;
	readonly probeStepMm?: number | undefined;
}

export interface ProposedImplantAxis {
	readonly entryPointMm: Point3Mm;
	readonly apexPointMm: Point3Mm;
	readonly tiltDegFromOcclusalNormal: number;
}

export interface DeterministicImplantSiteResult {
	readonly availableHeightMm: number | null;
	readonly availableBuccolingualWidthMm: number | null;
	readonly rawHeightToBoundaryMm: number | null;
	readonly rawBuccolingualWidthMm: number | null;
	readonly mesiodistalClearanceMm: number | null;
	readonly minRootClearanceMm: number | null;
	readonly minInterImplantClearanceMm: number | null;
	readonly measuredMeanHu: number | null;
	readonly corticalThicknessMm: number | null;
	readonly proposedAxis: ProposedImplantAxis | null;
	readonly siteQuality: CbctSiteQuality;
	readonly augmentationConsideration: CbctAugmentationConsideration;
	readonly unmeasurableReasons: readonly string[];
	readonly warningsRu: readonly string[];
	readonly advisoryOnly: true;
	readonly requiresDoctorConfirmation: true;
}

function toVec3(p: Point3Mm): Vec3 {
	return [p.x, p.y, p.z];
}

function toPoint3(v: Vec3): Point3Mm {
	return {
		x: Number(v[0].toFixed(3)),
		y: Number(v[1].toFixed(3)),
		z: Number(v[2].toFixed(3)),
	};
}

function tryNormalizeVec3(v: Vec3): Vec3 | null {
	const m = len3(v);
	if (!Number.isFinite(m) || m < 1e-6) return null;
	return [v[0] / m, v[1] / m, v[2] / m];
}

function roundMm(value: number): number {
	const r = Number(value.toFixed(2));
	return Object.is(r, -0) ? 0 : r;
}

/** Builds a strict right-handed orthonormal basis or returns null if degenerate/collinear. */
function orthonormalizeBasis(basis: ImplantSiteLocalBasis): {
	readonly tangent: Vec3;
	readonly buccal: Vec3;
	readonly up: Vec3;
} | null {
	const up = tryNormalizeVec3(toVec3(basis.upVector));
	const rawTan = tryNormalizeVec3(toVec3(basis.tangent));
	const rawBuc = tryNormalizeVec3(toVec3(basis.buccalNormal));
	if (!up || !rawTan || !rawBuc) return null;

	// Gram-Schmidt orthogonalization of tangent against up.
	const tProj = dot3(rawTan, up);
	const tanOrtho = tryNormalizeVec3([
		rawTan[0] - tProj * up[0],
		rawTan[1] - tProj * up[1],
		rawTan[2] - tProj * up[2],
	]);
	if (!tanOrtho) return null;

	// Reconstruct buccal orthogonal to both up and tangent, keeping caller's buccal sign.
	const bucCross = tryNormalizeVec3(cross3(up, tanOrtho));
	if (!bucCross) return null;
	const bucCheck = dot3(rawBuc, bucCross);
	if (Math.abs(bucCheck) < 0.15) return null;
	const buccal: Vec3 = bucCheck >= 0 ? bucCross : [-bucCross[0], -bucCross[1], -bucCross[2]];

	return { tangent: tanOrtho, buccal, up };
}

/** Creates an HU sampler function over a calibrated 3D voxel grid volume. */
function createVolumeHuSampler(
	volume: VoxelGridVolume3D,
): ((x: number, y: number, z: number) => number | null) | null {
	const [dx, dy, dz] = volume.dimensions;
	const [sx, sy, sz] = volume.spacingMm;
	if (
		dx < 2 ||
		dy < 2 ||
		dz < 2 ||
		!Number.isFinite(sx) ||
		!Number.isFinite(sy) ||
		!Number.isFinite(sz) ||
		sx <= 0 ||
		sy <= 0 ||
		sz <= 0
	) {
		return null;
	}
	const expectedLen = dx * dy * dz;
	if (volume.data.length < expectedLen) return null;
	const ox = volume.originMm?.[0] ?? 0;
	const oy = volume.originMm?.[1] ?? 0;
	const oz = volume.originMm?.[2] ?? 0;
	const sliceStride = dx * dy;
	const getVoxel = (i: number, j: number, k: number): number =>
		volume.data[k * sliceStride + j * dx + i] ?? -1024;
	const dims: [number, number, number] = [dx, dy, dz];

	return (x: number, y: number, z: number): number | null => {
		const ci = (x - ox) / sx;
		const cj = (y - oy) / sy;
		const ck = (z - oz) / sz;
		if (ci < 0 || cj < 0 || ck < 0 || ci > dx - 1 || cj > dy - 1 || ck > dz - 1) {
			return null;
		}
		const val = trilinear(getVoxel, dims, ci, cj, ck, Number.NaN);
		return Number.isFinite(val) ? val : null;
	};
}

function measureContiguousBuccolingualWidth(params: {
	readonly center: Vec3;
	readonly buccal: Vec3;
	readonly sampler: (x: number, y: number, z: number) => number | null;
	readonly boneThresholdHu: number;
	readonly corticalThresholdHu: number;
	readonly halfProbeMm: number;
	readonly stepMm: number;
}): {
	readonly rawWidthMm: number | null;
	readonly corticalThicknessMm: number | null;
	readonly sampledHuValues: number[];
	readonly hitBoundaryOutOfBounds: boolean;
} {
	const { center, buccal, sampler, boneThresholdHu, corticalThresholdHu, halfProbeMm, stepMm } =
		params;

	const centerHu = sampler(center[0], center[1], center[2]);
	if (centerHu === null || !Number.isFinite(centerHu)) {
		return {
			rawWidthMm: null,
			corticalThicknessMm: null,
			sampledHuValues: [],
			hitBoundaryOutOfBounds: true,
		};
	}

	const sampledHuValues: number[] = [];
	if (centerHu >= boneThresholdHu) sampledHuValues.push(centerHu);

	const walkDir = (sign: 1 | -1): { extentMm: number; hitOob: boolean; huRun: number[] } => {
		let extentMm = 0;
		let hitOob = false;
		const huRun: number[] = [];
		for (let d = stepMm; d <= halfProbeMm + 1e-6; d += stepMm) {
			const x = center[0] + buccal[0] * d * sign;
			const y = center[1] + buccal[1] * d * sign;
			const z = center[2] + buccal[2] * d * sign;
			const hu = sampler(x, y, z);
			if (hu === null || !Number.isFinite(hu)) {
				hitOob = true;
				break;
			}
			if (hu < boneThresholdHu) {
				break;
			}
			extentMm = d;
			huRun.push(hu);
			sampledHuValues.push(hu);
		}
		return { extentMm, hitOob, huRun };
	};

	const pos = walkDir(1);
	const neg = walkDir(-1);
	const hitBoundaryOutOfBounds = pos.hitOob || neg.hitOob;

	if (centerHu < boneThresholdHu && pos.extentMm === 0 && neg.extentMm === 0) {
		return {
			rawWidthMm: null,
			corticalThicknessMm: null,
			sampledHuValues,
			hitBoundaryOutOfBounds,
		};
	}

	// Measure outer cortical plate thickness from the edge of the bone inward.
	const measureCorticalFromEdge = (huRun: readonly number[]): number => {
		let run = 0;
		for (let i = huRun.length - 1; i >= 0; i -= 1) {
			const v = huRun[i];
			if (v !== undefined && v >= corticalThresholdHu) {
				run += 1;
			} else {
				break;
			}
		}
		return run * stepMm;
	};

	const posCortical = measureCorticalFromEdge(pos.huRun);
	const negCortical = measureCorticalFromEdge(neg.huRun);
	const corticalThicknessMm =
		posCortical > 0 || negCortical > 0
			? roundMm(Math.max(posCortical, negCortical))
			: null;

	return {
		rawWidthMm: hitBoundaryOutOfBounds ? null : roundMm(pos.extentMm + neg.extentMm),
		corticalThicknessMm,
		sampledHuValues,
		hitBoundaryOutOfBounds,
	};
}

function resolveBoundaryList(
	raw: Point3Mm | readonly Point3Mm[] | null | undefined,
): readonly Point3Mm[] {
	if (!raw) return [];
	if (Array.isArray(raw)) return raw;
	return [raw as Point3Mm];
}

function computeRawHeightToBoundary(params: {
	readonly center: Vec3;
	readonly apicalDir: Vec3;
	readonly boundaries: readonly Point3Mm[];
	readonly sampler: ((x: number, y: number, z: number) => number | null) | null;
	readonly boneThresholdHu: number;
	readonly maxProbeHeightMm: number;
	readonly stepMm: number;
}): {
	readonly rawHeightMm: number | null;
	readonly sampledBoneHu: number[];
	readonly reason?: string;
} {
	const { center, apicalDir, boundaries, sampler, boneThresholdHu, maxProbeHeightMm, stepMm } =
		params;

	const sampledBoneHu: number[] = [];
	if (boundaries.length === 0) {
		return {
			rawHeightMm: null,
			sampledBoneHu,
			reason: "missing_iac_or_sinus_boundary",
		};
	}

	let minProjMm = Number.POSITIVE_INFINITY;
	for (const pt of boundaries) {
		const diff = sub3(toVec3(pt), center);
		const alongApical = dot3(diff, apicalDir);
		if (Number.isFinite(alongApical) && alongApical >= 0 && alongApical < minProjMm) {
			minProjMm = alongApical;
		}
	}
	if (!Number.isFinite(minProjMm)) {
		return {
			rawHeightMm: null,
			sampledBoneHu,
			reason: "boundary_not_in_apical_direction",
		};
	}

	if (sampler) {
		let lastBoneDepth = -1;
		const limit = Math.min(maxProbeHeightMm, minProjMm);
		for (let d = 0; d < limit - 1e-6; d += stepMm) {
			const hu = sampler(
				center[0] + apicalDir[0] * d,
				center[1] + apicalDir[1] * d,
				center[2] + apicalDir[2] * d,
			);
			if (hu === null || !Number.isFinite(hu)) {
				return {
					rawHeightMm: null,
					sampledBoneHu,
					reason: "hu_volume_out_of_bounds_vertical",
				};
			}
			if (hu >= boneThresholdHu) {
				sampledBoneHu.push(hu);
				lastBoneDepth = d;
			}
		}
		// Always probe the exact boundary distance `limit` so non-step-aligned boundaries (e.g. 9.9 mm) are exact.
		const endHu = sampler(
			center[0] + apicalDir[0] * limit,
			center[1] + apicalDir[1] * limit,
			center[2] + apicalDir[2] * limit,
		);
		if (endHu === null || !Number.isFinite(endHu)) {
			return {
				rawHeightMm: null,
				sampledBoneHu,
				reason: "hu_volume_out_of_bounds_vertical",
			};
		}
		if (endHu >= boneThresholdHu) {
			sampledBoneHu.push(endHu);
			lastBoneDepth = limit;
		}
		if (lastBoneDepth < 0) {
			return {
				rawHeightMm: null,
				sampledBoneHu,
				reason: "no_bone_hu_detected_at_site",
			};
		}
		return { rawHeightMm: roundMm(Math.min(minProjMm, lastBoneDepth)), sampledBoneHu };
	}

	return { rawHeightMm: roundMm(minProjMm), sampledBoneHu };
}

function chooseAugmentation(params: {
	readonly jaw: "maxilla" | "mandible";
	readonly availableHeightMm: number | null;
	readonly availableWidthMm: number | null;
}): CbctAugmentationConsideration {
	const { jaw, availableHeightMm, availableWidthMm } = params;
	if (availableHeightMm !== null && availableHeightMm < DEFAULT_MIN_BORDERLINE_HEIGHT_MM) {
		if (jaw === "maxilla") {
			return availableHeightMm < 3.0 ? "open_sinus" : "closed_sinus";
		}
		return "gbr";
	}
	if (availableWidthMm !== null) {
		if (availableWidthMm < 2.5) return "ridge_split";
		if (availableWidthMm < DEFAULT_MIN_BORDERLINE_WIDTH_MM) return "gbr";
	}
	if (availableHeightMm !== null && availableHeightMm < DEFAULT_MIN_ADEQUATE_HEIGHT_MM && jaw === "maxilla") {
		return "closed_sinus";
	}
	return "none";
}

/**
 * Deterministic 3D implant site calculator over a calibrated HU grid/sampler.
 * Always advisory-only (`requiresDoctorConfirmation: true`).
 */
export function evaluateDeterministicImplantSite(
	input: DeterministicImplantSiteInput,
): DeterministicImplantSiteResult {
	const unmeasurableReasons: string[] = [];
	const warningsRu: string[] = [];
	const ortho = orthonormalizeBasis(input.basis);

	if (!ortho) {
		return {
			availableHeightMm: null,
			availableBuccolingualWidthMm: null,
			rawHeightToBoundaryMm: null,
			rawBuccolingualWidthMm: null,
			mesiodistalClearanceMm: null,
			minRootClearanceMm: null,
			minInterImplantClearanceMm: null,
			measuredMeanHu: null,
			corticalThicknessMm: null,
			proposedAxis: null,
			siteQuality: "unmeasurable",
			augmentationConsideration: "none",
			unmeasurableReasons: ["degenerate_local_basis"],
			warningsRu: ["Локальная система координат дуги вырождена — 3D-расчёт невозможен."],
			advisoryOnly: true,
			requiresDoctorConfirmation: true,
		};
	}

	const center = toVec3(input.siteCenterMm);
	const apicalDir: Vec3 =
		input.jaw === "maxilla" ? ortho.up : [-ortho.up[0], -ortho.up[1], -ortho.up[2]];
	const boneThresholdHu = input.boneThresholdHu ?? DEFAULT_BONE_THRESHOLD_HU;
	const corticalThresholdHu = input.corticalThresholdHu ?? DEFAULT_CORTICAL_THRESHOLD_HU;
	const probeStepMm = Math.max(0.1, Math.min(1.0, input.probeStepMm ?? 0.25));
	const maxProbeHeightMm = Math.max(4.0, Math.min(35.0, input.maxProbeHeightMm ?? 24.0));
	const maxProbeHalfWidthMm = Math.max(2.0, Math.min(18.0, input.maxProbeHalfWidthMm ?? 12.0));
	const plannedRadiusMm = (input.plannedImplantDiameterMm ?? 4.0) / 2;
	const rootRadiusMm = input.adjacentRootRadiusMm ?? 1.5;

	const sampler = input.getHuAtMm ?? (input.volume ? createVolumeHuSampler(input.volume) : null);
	if (!sampler) {
		unmeasurableReasons.push("missing_hu_sampler_or_volume");
	}

	// 1. Vertical bone height to IAC / maxillary sinus floor (minus >= 2.0 mm safety reserve).
	const boundaries = resolveBoundaryList(input.iacOrSinusBoundaryMm);
	const heightProbe = computeRawHeightToBoundary({
		center,
		apicalDir,
		boundaries,
		sampler,
		boneThresholdHu,
		maxProbeHeightMm,
		stepMm: probeStepMm,
	});
	if (heightProbe.reason) {
		unmeasurableReasons.push(heightProbe.reason);
	}
	const rawHeightToBoundaryMm = heightProbe.rawHeightMm;
	const availableHeightMm =
		rawHeightToBoundaryMm !== null
			? roundMm(Math.max(0, rawHeightToBoundaryMm - DETERMINISTIC_APICAL_RESERVE_MM))
			: null;

	// 2. Buccolingual bone width (minus >= 1.0 mm cortical reserve on EACH side = 2.0 mm total).
	const widthProbe = sampler
		? measureContiguousBuccolingualWidth({
				center,
				buccal: ortho.buccal,
				sampler,
				boneThresholdHu,
				corticalThresholdHu,
				halfProbeMm: maxProbeHalfWidthMm,
				stepMm: probeStepMm,
			})
		: {
				rawWidthMm: null,
				corticalThicknessMm: null,
				sampledHuValues: [],
				hitBoundaryOutOfBounds: false,
			};
	if (sampler && widthProbe.hitBoundaryOutOfBounds) {
		unmeasurableReasons.push("hu_volume_out_of_bounds_buccolingual");
	} else if (sampler && widthProbe.rawWidthMm === null) {
		unmeasurableReasons.push("no_bone_width_detected");
	}
	const rawBuccolingualWidthMm = widthProbe.rawWidthMm;
	const availableBuccolingualWidthMm =
		rawBuccolingualWidthMm !== null
			? roundMm(
					Math.max(
						0,
						rawBuccolingualWidthMm - 2 * DETERMINISTIC_CORTICAL_WALL_RESERVE_MM,
					),
				)
			: null;

	// 3. Honest measured HU & cortical thickness (never fabricate "D2" or fallback numbers).
	const allHu = [...heightProbe.sampledBoneHu, ...widthProbe.sampledHuValues];
	const measuredMeanHu =
		allHu.length > 0
			? Math.round(allHu.reduce((acc, v) => acc + v, 0) / allHu.length)
			: null;
	const corticalThicknessMm = widthProbe.corticalThicknessMm;

	// 4. Mesiodistal clearance to adjacent roots (>= 1.5 mm) and adjacent implants (>= 3.0 mm).
	let minRootClearanceMm: number | null = null;
	for (const rootPt of input.adjacentRootPointsMm ?? []) {
		const distMm = len3(sub3(toVec3(rootPt), center));
		const surfaceClearance = distMm - plannedRadiusMm - rootRadiusMm;
		if (minRootClearanceMm === null || surfaceClearance < minRootClearanceMm) {
			minRootClearanceMm = surfaceClearance;
		}
	}
	if (minRootClearanceMm !== null) {
		minRootClearanceMm = roundMm(minRootClearanceMm);
		if (minRootClearanceMm < DETERMINISTIC_ROOT_CLEARANCE_MM) {
			warningsRu.push(
				`Близость к соседнему корню: ${minRootClearanceMm.toFixed(1)} мм (норма ≥ ${DETERMINISTIC_ROOT_CLEARANCE_MM.toFixed(1)} мм).`,
			);
		}
	}

	let minInterImplantClearanceMm: number | null = null;
	for (const adj of input.adjacentImplantsMm ?? []) {
		const distMm = len3(sub3(toVec3(adj.centerMm), center));
		const adjRadiusMm = (adj.diameterMm ?? input.plannedImplantDiameterMm ?? 4.0) / 2;
		const surfaceClearance = distMm - plannedRadiusMm - adjRadiusMm;
		if (minInterImplantClearanceMm === null || surfaceClearance < minInterImplantClearanceMm) {
			minInterImplantClearanceMm = surfaceClearance;
		}
	}
	if (minInterImplantClearanceMm !== null) {
		minInterImplantClearanceMm = roundMm(minInterImplantClearanceMm);
		if (minInterImplantClearanceMm < DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM) {
			warningsRu.push(
				`Межимплантатный зазор: ${minInterImplantClearanceMm.toFixed(1)} мм (норма ≥ ${DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM.toFixed(1)} мм).`,
			);
		}
	}

	const mesiodistalClearanceMm =
		minRootClearanceMm !== null && minInterImplantClearanceMm !== null
			? roundMm(Math.min(minRootClearanceMm, minInterImplantClearanceMm))
			: minRootClearanceMm ?? minInterImplantClearanceMm;

	// 5. Draft 3D axis and tilt relative to occlusal normal.
	let proposedAxis: ProposedImplantAxis | null = null;
	if (availableHeightMm !== null && availableHeightMm > 0) {
		let axisDir: Vec3 = apicalDir;
		let tiltDegFromOcclusalNormal = 0;

		if (input.antagonistTargetMm) {
			const toAnt = sub3(toVec3(input.antagonistTargetMm), center);
			const coronalTarget = tryNormalizeVec3(toAnt);
			if (coronalTarget) {
				const candidateApical: Vec3 = [
					-coronalTarget[0],
					-coronalTarget[1],
					-coronalTarget[2],
				];
				const cosAngle = Math.max(-1, Math.min(1, dot3(candidateApical, apicalDir)));
				const rawTiltDeg = (Math.acos(cosAngle) * 180) / Math.PI;
				if (rawTiltDeg <= DEFAULT_DEFAULT_TILT_CAP_DEG) {
					axisDir = candidateApical;
					tiltDegFromOcclusalNormal = roundMm(rawTiltDeg);
				} else {
					tiltDegFromOcclusalNormal = roundMm(rawTiltDeg);
					warningsRu.push(
						`Ортопедический наклон ${rawTiltDeg.toFixed(1)}° превышает допустимые ${DEFAULT_DEFAULT_TILT_CAP_DEG}° — требуется коррекция оси.`,
					);
				}
			}
		}

		const apex: Vec3 = [
			center[0] + axisDir[0] * availableHeightMm,
			center[1] + axisDir[1] * availableHeightMm,
			center[2] + axisDir[2] * availableHeightMm,
		];
		proposedAxis = {
			entryPointMm: toPoint3(center),
			apexPointMm: toPoint3(apex),
			tiltDegFromOcclusalNormal,
		};
	}

	// 6. Site quality and augmentation classification (strictly honest on missing data).
	const augmentationConsideration = chooseAugmentation({
		jaw: input.jaw,
		availableHeightMm,
		availableWidthMm: availableBuccolingualWidthMm,
	});

	let siteQuality: CbctSiteQuality;
	if (availableHeightMm === null && availableBuccolingualWidthMm === null) {
		siteQuality = "unmeasurable";
	} else if (availableHeightMm === null || availableBuccolingualWidthMm === null) {
		siteQuality = "unmeasurable";
	} else {
		const rootDeficit =
			minRootClearanceMm !== null && minRootClearanceMm < DETERMINISTIC_ROOT_CLEARANCE_MM;
		const implantDeficit =
			minInterImplantClearanceMm !== null &&
			minInterImplantClearanceMm < DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM;

		if (
			availableHeightMm < DEFAULT_MIN_BORDERLINE_HEIGHT_MM ||
			availableBuccolingualWidthMm < DEFAULT_MIN_BORDERLINE_WIDTH_MM ||
			minRootClearanceMm !== null && minRootClearanceMm < 0 ||
			minInterImplantClearanceMm !== null && minInterImplantClearanceMm < 0
		) {
			siteQuality = "deficient";
		} else if (
			availableHeightMm < DEFAULT_MIN_ADEQUATE_HEIGHT_MM ||
			availableBuccolingualWidthMm < DEFAULT_MIN_ADEQUATE_WIDTH_MM ||
			rootDeficit ||
			implantDeficit
		) {
			siteQuality = "borderline";
		} else {
			siteQuality = "sufficient";
		}
	}

	if (availableHeightMm === null) {
		warningsRu.push("Недостаточно данных 3D-границы для расчёта доступной высоты кости.");
	} else if (availableHeightMm < DEFAULT_MIN_BORDERLINE_HEIGHT_MM) {
		warningsRu.push(
			`Дефицит высоты кости после учёта резерва ${DETERMINISTIC_APICAL_RESERVE_MM.toFixed(1)} мм: ${availableHeightMm.toFixed(1)} мм.`,
		);
	}

	if (availableBuccolingualWidthMm === null) {
		warningsRu.push("Недостаточно данных вокселей HU для расчёта ширины альвеолярного гребня.");
	} else if (availableBuccolingualWidthMm < DEFAULT_MIN_BORDERLINE_WIDTH_MM) {
		warningsRu.push(
			`Дефицит ширины гребня после учёта кортикального резерва ${DETERMINISTIC_CORTICAL_WALL_RESERVE_MM.toFixed(1)} мм с каждой стороны: ${availableBuccolingualWidthMm.toFixed(1)} мм.`,
		);
	}

	return {
		availableHeightMm,
		availableBuccolingualWidthMm,
		rawHeightToBoundaryMm,
		rawBuccolingualWidthMm,
		mesiodistalClearanceMm,
		minRootClearanceMm,
		minInterImplantClearanceMm,
		measuredMeanHu,
		corticalThicknessMm,
		proposedAxis,
		siteQuality,
		augmentationConsideration,
		unmeasurableReasons,
		warningsRu,
		advisoryOnly: true,
		requiresDoctorConfirmation: true,
	};
}
