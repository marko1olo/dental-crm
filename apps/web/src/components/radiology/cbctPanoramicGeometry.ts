/**
 * DENTE CRM — CBCT Panoramic Arch Geometry & Occlusal Detection
 * Standards: DICOM Part 3, Mandate 8b (<= 200 lines).
 */

import { enforceContinuousNormalSign } from "@dental/shared/radiology";
import { type CbctVoxelVolume } from "./cbctMprMath";
import { type Point2D } from "./cbctCaliperNerveMath";
import { type DentalArchCurve, calculateArchLengthMm } from "./cbctArchSplineMath";
import { findOcclusalZPlane } from "./cbctAutoArchEngine";
import { clientLogger } from "../../services/logging/clientLogger";

export { enforceContinuousNormalSign };

/**
 * Normalizes a 2D normal vector and enforces sign continuity against the previous column normal
 * (`nx * prevNx + ny * prevNy >= 0`) so hemi-arch and S-curved splines never flip 180°.
 */
export function resolveContinuousColumnNormal(
	rawNx: number,
	rawNy: number,
	prevNx: number | null,
	prevNy: number | null,
): { readonly nx: number; readonly ny: number } {
	const len = Math.hypot(rawNx, rawNy) || 1.0;
	const nx = rawNx / len;
	const ny = rawNy / len;
	if (prevNx === null || prevNy === null) {
		return { nx, ny };
	}
	return enforceContinuousNormalSign(nx, ny, prevNx, prevNy);
}

/** Upper bound (mm) for standard dual-arch panoramic vertical coverage capturing both jaws and sinus floors. */
export const PANORAMIC_STANDARD_DUAL_ARCH_MAX_HEIGHT_MM = 96.0;

/**
 * Default retromolar panoramic extension (mm) applied per distal wing inside OPG reconstruction.
 * Keeps tooth/arch detection strictly tight on dentition (zero ramus/spine false tooth hits),
 * while ensuring panoramic views never clip 7th/8th molars or retromolar zones.
 */
export const DEFAULT_OPG_EXTEND_RETROMOLAR_MM = 14.0;

export interface ExtendedOpgArchResult {
	readonly curve: DentalArchCurve;
	readonly extendAppliedMm: number;
	readonly startExtendMm: number;
	readonly endExtendMm: number;
}

/**
 * Extends a full-arch panoramic curve tangentially by `extendMm` on each wing for OPG rendering only,
 * clamped strictly inside the volume XY bounds (`margin = min(6 mm, 8% of FOV)`).
 * Leaves `archCurve.anchors` untouched so every FDI marker stays on its true anatomical tooth.
 */
export function buildExtendedOpgArchCurve(
	volume: CbctVoxelVolume,
	archCurve: DentalArchCurve,
	extendMm = DEFAULT_OPG_EXTEND_RETROMOLAR_MM,
): ExtendedOpgArchResult {
	const passthrough = { curve: archCurve, extendAppliedMm: 0, startExtendMm: 0, endExtendMm: 0 };
	if (!Number.isFinite(extendMm) || extendMm <= 0) return passthrough;
	if (!archCurve || archCurve.anchors.length < 6 || archCurve.splinePointsMm.length < 4) return passthrough;
	const spX = volume?.spacingMm?.x && volume.spacingMm.x > 0 ? volume.spacingMm.x : 0.25;
	const spY = volume?.spacingMm?.y && volume.spacingMm.y > 0 ? volume.spacingMm.y : 0.25;
	const volW = volume?.physicalSizeMm?.x > 0 ? volume.physicalSizeMm.x : volume.dimensions.width * spX;
	const volH = volume?.physicalSizeMm?.y > 0 ? volume.physicalSizeMm.y : volume.dimensions.height * spY;
	const minFovXY = Math.min(volW, volH);
	const isSegmentStrategy =
		archCurve.recommendedStrategy === "local_pca_chord" ||
		archCurve.recommendedStrategy === "hemi_spline";
	// Full-arch curves on full-XY volumes (including single-jaw Z=50 mm scans like 100x90x50!) receive
	// full retromolar OPG extension (~14 mm). Segmental crops >= 41.5 mm whose curve fits strictly inside
	// the FOV receive a gentle G1 extension capped at 8 mm so terminal teeth are never clipped on OPG!
	let targetExtendMm = extendMm;
	if (isSegmentStrategy) {
		if (minFovXY < 30.0 || archCurve.totalArcLengthMm < 16 || archCurve.totalArcLengthMm > minFovXY * 1.45) {
			return passthrough;
		}
		targetExtendMm = Math.min(8.0, extendMm);
	} else {
		if (minFovXY < 65 || archCurve.totalArcLengthMm < 55) return passthrough;
	}

	const origX = Number.isFinite(volume.originMm?.x) ? volume.originMm.x : 0;
	const origY = Number.isFinite(volume.originMm?.y) ? volume.originMm.y : 0;
	// ALWAYS clamp strictly inside physical volume bounds (>= 0.8 mm margin) so OPG extension
	// NEVER steps outside the CBCT volume into -1000 HU vacuum (which causes a vertical brightness seam!).
	const marginMm = isSegmentStrategy ? 0.8 : 1.5;
	const minX = origX + marginMm;
	const maxX = origX + volW - marginMm;
	const minY = origY + marginMm;
	const maxY = origY + volH - marginMm;
	if (minX >= maxX || minY >= maxY) return passthrough;

	const pts = archCurve.splinePointsMm;
	const n = pts.length;
	const pStart = pts[0];
	const pEnd = pts[n - 1];
	if (!pStart || !pEnd) return passthrough;

	// Build G1/G2-smooth wing transition with EXACT incoming tangent continuity (0.00° kink!)
	// plus local junction relaxation so panoramic rays never exhibit a vertical brightness seam.
	const computeEndCurvature = (fromStart: boolean): { tx: number; ty: number; kappa: number } => {
		const idx0 = fromStart ? 0 : n - 1;
		const a0 = pts[idx0] ?? pStart;
		const stepDir = fromStart ? 1 : -1;
		// Smooth incoming tangent over ~2.5 mm chord to suppress last-voxel discretization jitter
		let iNear = idx0 + stepDir;
		for (let i = idx0 + stepDir; i >= 0 && i < n; i += stepDir) {
			const q = pts[i];
			if (q && Math.hypot(q.x - a0.x, q.y - a0.y) >= 2.5) {
				iNear = i;
				break;
			}
		}
		const aNear = pts[iNear] ?? a0;
		const d0x = a0.x - aNear.x;
		const d0y = a0.y - aNear.y;
		const l0 = Math.hypot(d0x, d0y);
		if (l0 < 1e-4) return { tx: 0, ty: 0, kappa: 0 };
		const t0x = d0x / l0;
		const t0y = d0y / l0;
		// Measure macro wing curvature over ~12 mm to avoid curling inward from a single terminal molar
		let i1 = iNear;
		for (let i = iNear; i >= 0 && i < n; i += stepDir) {
			const q = pts[i];
			if (q && Math.hypot(q.x - a0.x, q.y - a0.y) >= 12.0) {
				i1 = i;
				break;
			}
		}
		const a1 = pts[i1] ?? aNear;
		const d1x = a0.x - a1.x;
		const d1y = a0.y - a1.y;
		const l1 = Math.hypot(d1x, d1y);
		let kappa = 0;
		if (l1 >= 4.0) {
			const t1x = d1x / l1;
			const t1y = d1y / l1;
			const dTheta = Math.atan2(t1x * t0y - t1y * t0x, t1x * t0x + t1y * t0y);
			kappa = Math.max(-0.015, Math.min(0.015, (2 * dTheta) / l1));
		}
		return { tx: t0x, ty: t0y, kappa };
	};

	// Derive rotation-invariant posterior & lateral-outward unit axes so G1/G2 retromolar wings
	// NEVER curl medially inward toward the airway or cervical spine (C1/C2).
	const midEndX = 0.5 * (pStart.x + pEnd.x);
	const midEndY = 0.5 * (pStart.y + pEnd.y);
	const pMidApex = pts[Math.floor(n * 0.5)] ?? pStart;
	const antDx = pMidApex.x - midEndX;
	const antDy = pMidApex.y - midEndY;
	const antLen = Math.hypot(antDx, antDy);
	const hasArchAxes = antLen >= 8.0;
	const postDirX = hasArchAxes ? -antDx / antLen : 0;
	const postDirY = hasArchAxes ? -antDy / antLen : 1;

	const marchSmoothWing = (origin: Point2D, fromStart: boolean): { ext: Point2D[]; distMm: number } => {
		const kin = computeEndCurvature(fromStart);
		if (kin.tx === 0 && kin.ty === 0) return { ext: [], distMm: 0 };
		// Compute outward-lateral direction (away from midline / spine toward TMJ/ramus)
		const outRawX = origin.x - midEndX;
		const outRawY = origin.y - midEndY;
		const outDotPost = outRawX * postDirX + outRawY * postDirY;
		const outLatX = outRawX - outDotPost * postDirX;
		const outLatY = outRawY - outDotPost * postDirY;
		const outLatLen = Math.hypot(outLatX, outLatY);
		const useLatGuard = hasArchAxes && !isSegmentStrategy && outLatLen >= 8.0;
		const latUnitX = useLatGuard ? outLatX / outLatLen : 0;
		const latUnitY = useLatGuard ? outLatY / outLatLen : 0;
		// Prevent inward (medial) curvature: only allow straight-posterior or gentle outward flare.
		let safeKappa = Math.max(-0.018, Math.min(0.018, kin.kappa));
		if (useLatGuard) {
			const dOutSign = safeKappa * (-Math.sin(Math.atan2(kin.ty, kin.tx)) * latUnitX + Math.cos(Math.atan2(kin.ty, kin.tx)) * latUnitY);
			if (dOutSign < 0) safeKappa = 0;
		}
		// Match interior spline spacing (~0.5 mm) for seamless normal interpolation across junction!
		const ds = 0.5;
		const nSteps = Math.max(1, Math.ceil(targetExtendMm / ds));
		const decayLenMm = Math.max(6.0, targetExtendMm * 0.55);
		const ext: Point2D[] = [];
		let cx = origin.x;
		let cy = origin.y;
		let angle = Math.atan2(kin.ty, kin.tx);
		const postAngle = Math.atan2(postDirY + 0.24 * latUnitY, postDirX + 0.24 * latUnitX);
		let distMm = 0;
		for (let i = 1; i <= nSteps; i++) {
			const s = Math.min(targetExtendMm, i * ds);
			const stepLen = i === nSteps ? targetExtendMm - (i - 1) * ds : ds;
			if (stepLen <= 0.08) break;
			// Raised-cosine curvature taper κ(s) → 0 gives exact C1 curvature continuity (G2 junction!)
			const u = Math.min(1, s / decayLenMm);
			const taper = 0.5 * (1 + Math.cos(Math.PI * u));
			angle += safeKappa * taper * stepLen;
			// Smoothly align retromolar wing along posterior-outward ramus corridor (never dive medially
			// toward the throat/C1-C2 spine or drop strictly vertically).
			if (useLatGuard) {
				const dirX = Math.cos(angle);
				const dirY = Math.sin(angle);
				const dotLat = dirX * latUnitX + dirY * latUnitY;
				const dotPost = dirX * postDirX + dirY * postDirY;
				if (dotLat < 0.08 || dotLat > 0.58 || dotPost < 0.65) {
					const steerDiff = Math.atan2(Math.sin(postAngle - angle), Math.cos(postAngle - angle));
					const steerMax = Math.min(0.16, 0.06 + Math.abs(Math.min(0, dotLat - 0.08)) * 0.35) * stepLen;
					angle += Math.max(-steerMax, Math.min(steerMax, steerDiff));
				}
			}
			const nx = cx + Math.cos(angle) * stepLen;
			const ny = cy + Math.sin(angle) * stepLen;
			const clampedX = Math.max(minX, Math.min(maxX, nx));
			const clampedY = Math.max(minY, Math.min(maxY, ny));
			const delta = Math.hypot(clampedX - cx, clampedY - cy);
			if (delta < 0.25) break;
			ext.push({ x: Number(clampedX.toFixed(3)), y: Number(clampedY.toFixed(3)) });
			distMm += delta;
			cx = clampedX;
			cy = clampedY;
			if (Math.hypot(clampedX - nx, clampedY - ny) > 0.2) break;
		}
		return { ext, distMm };
	};

	const startRes = marchSmoothWing(pStart, true);
	const endRes = marchSmoothWing(pEnd, false);
	if (startRes.ext.length === 0 && endRes.ext.length === 0) return passthrough;

	const startExt = startRes.ext.reverse();
	const endExt = endRes.ext;
	const rawMerged = [...startExt, ...pts, ...endExt];
	// Local C2 normal relaxation strictly inside ±8 mm around both seam indices (zero interior tooth drift!)
	const seamA = startExt.length;
	const seamB = startExt.length + pts.length - 1;
	let mergedSpline: Point2D[] = rawMerged.map((p) => ({ x: p.x, y: p.y }));
	const cumS: number[] = [0];
	for (let i = 1; i < mergedSpline.length; i++) {
		const a = mergedSpline[i - 1];
		const b = mergedSpline[i];
		cumS.push((cumS[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0));
	}
	const sA = cumS[seamA] ?? 0;
	const sB = cumS[seamB] ?? 0;
	for (let pass = 0; pass < 3; pass++) {
		mergedSpline = mergedSpline.map((p, i) => {
			if (i === 0 || i === mergedSpline.length - 1) return p;
			const si = cumS[i] ?? 0;
			const distToSeam = Math.min(startExt.length > 0 ? Math.abs(si - sA) : 99, endExt.length > 0 ? Math.abs(si - sB) : 99);
			if (distToSeam > 8.0) return p;
			const prev = mergedSpline[i - 1];
			const next = mergedSpline[i + 1];
			if (!prev || !next) return p;
			const w = 0.5 * (1 + Math.cos((Math.PI * distToSeam) / 8.0)) * 0.28;
			return {
				x: Number((p.x * (1 - 2 * w) + (prev.x + next.x) * w).toFixed(3)),
				y: Number((p.y * (1 - 2 * w) + (prev.y + next.y) * w).toFixed(3)),
			};
		});
	}
	const totalArcLengthMm = calculateArchLengthMm(mergedSpline);
	return {
		curve: {
			...archCurve,
			splinePointsMm: mergedSpline,
			totalArcLengthMm,
		},
		extendAppliedMm: Number(Math.max(startRes.distMm, endRes.distMm).toFixed(1)),
		startExtendMm: Number(startRes.distMm.toFixed(1)),
		endExtendMm: Number(endRes.distMm.toFixed(1)),
	};
}

export interface PanoramicVerticalCoverage {
	readonly minZMm: number;
	readonly maxZMm: number;
	readonly physicalHeightMm: number;
	readonly heightMm: number;
	readonly centerZMm: number;
}

/**
 * Resolves isotropic panoramic output pixel dimensions matching CPU and WebGL2 engines.
 * Keeps floor at 100 px (not 500 px) so narrow FOV arcs (e.g. 40–60 mm) are never stretched horizontally.
 */
export function resolvePanoramicOutputDimensions(params: {
	readonly arcLengthMm: number;
	readonly heightMm: number;
	readonly pixelSpacingMm: number;
	readonly widthPx?: number | undefined;
	readonly heightPx?: number | undefined;
}): { readonly widthPx: number; readonly heightPx: number } {
	const safeSpacing =
		Number.isFinite(params.pixelSpacingMm) && params.pixelSpacingMm > 0
			? params.pixelSpacingMm
			: 0.25;
	const safeArc =
		Number.isFinite(params.arcLengthMm) && params.arcLengthMm > 0
			? params.arcLengthMm
			: 100.0;
	const safeHeight =
		Number.isFinite(params.heightMm) && params.heightMm > 0
			? params.heightMm
			: 55.0;
	return {
		widthPx: params.widthPx ?? Math.max(100, Math.round(safeArc / safeSpacing)),
		heightPx: params.heightPx ?? Math.max(100, Math.round(safeHeight / safeSpacing)),
	};
}

/**
 * Resolves physical Z bounds, vertical coverage height, and clamped center Z
 * for a dual-arch panoramic reconstruction so upper maxillary root apices and
 * sinus floors are not clipped when the arch curve sits on the mandible plane.
 */
export function resolvePanoramicVerticalCoverage(
	volume: CbctVoxelVolume,
	options?: {
		readonly preferredCenterZMm?: number | undefined;
		readonly maxHeightMm?: number | undefined;
		readonly minHeightMm?: number | undefined;
		readonly heightMm?: number | undefined;
		readonly clampCenterToVolume?: boolean | undefined;
	},
): PanoramicVerticalCoverage {
	const originZ = Number.isFinite(volume?.originMm?.z) ? volume.originMm.z : 0;
	const depth = Number.isFinite(volume?.dimensions?.depth) ? volume.dimensions.depth : 0;
	const spZ = Number.isFinite(volume?.spacingMm?.z) && volume.spacingMm.z > 0 ? volume.spacingMm.z : 0;
	const rawPhysZ =
		typeof volume?.physicalSizeMm?.z === "number" &&
		Number.isFinite(volume.physicalSizeMm.z) &&
		volume.physicalSizeMm.z > 0
			? volume.physicalSizeMm.z
			: depth > 0 && spZ > 0
				? depth * spZ
				: 0;

	if (!Number.isFinite(rawPhysZ) || !(rawPhysZ > 0)) {
		const fallbackH =
			typeof options?.heightMm === "number" && Number.isFinite(options.heightMm) && options.heightMm > 0
				? options.heightMm
				: 74.0;
		const fallbackC =
			typeof options?.preferredCenterZMm === "number" && Number.isFinite(options.preferredCenterZMm)
				? options.preferredCenterZMm
				: originZ;
		return {
			minZMm: originZ - fallbackH * 0.5,
			maxZMm: originZ + fallbackH * 0.5,
			physicalHeightMm: 0,
			heightMm: fallbackH,
			centerZMm: fallbackC,
		};
	}

	const minZMm = originZ;
	const maxZMm = originZ + rawPhysZ;
	const volCenterZ = originZ + rawPhysZ * 0.5;
	const maxH =
		typeof options?.maxHeightMm === "number" && Number.isFinite(options.maxHeightMm) && options.maxHeightMm > 0
			? options.maxHeightMm
			: PANORAMIC_STANDARD_DUAL_ARCH_MAX_HEIGHT_MM;
	const minH =
		typeof options?.minHeightMm === "number" && Number.isFinite(options.minHeightMm) && options.minHeightMm > 0
			? options.minHeightMm
			: 0;
	const effectiveMinH = Math.min(minH, maxH, rawPhysZ);

	let heightMm: number;
	if (typeof options?.heightMm === "number" && Number.isFinite(options.heightMm) && options.heightMm > 0) {
		heightMm = options.heightMm;
	} else {
		heightMm = Math.min(maxH, rawPhysZ);
		if (effectiveMinH > 0) {
			heightMm = Math.max(effectiveMinH, heightMm);
		}
	}

	const requestedCenter =
		typeof options?.preferredCenterZMm === "number" && Number.isFinite(options.preferredCenterZMm)
			? options.preferredCenterZMm
			: volCenterZ;
	const clampCenterToVolume = options?.clampCenterToVolume ?? true;
	let centerZMm: number;
	if (clampCenterToVolume) {
		const halfH = heightMm * 0.5;
		const minCenter = minZMm + halfH;
		const maxCenter = maxZMm - halfH;
		centerZMm =
			minCenter <= maxCenter
				? Math.max(minCenter, Math.min(maxCenter, requestedCenter))
				: volCenterZ;
	} else {
		centerZMm = requestedCenter;
	}

	return {
		minZMm,
		maxZMm,
		physicalHeightMm: rawPhysZ,
		heightMm,
		centerZMm,
	};
}

/**
 * Resolves the optimal Z height (mm) for the panoramic reconstruction.
 */
export function resolveOcclusalCenterZ(
	volume: CbctVoxelVolume,
	archCurve: DentalArchCurve,
	userCenterZMm?: number,
): number {
	if (typeof userCenterZMm === "number" && Number.isFinite(userCenterZMm)) {
		return userCenterZMm;
	}
	if (typeof archCurve.planeZMm === "number" && Number.isFinite(archCurve.planeZMm)) {
		return archCurve.planeZMm;
	}
	if (typeof archCurve.centerZMm === "number" && Number.isFinite(archCurve.centerZMm)) {
		return archCurve.centerZMm;
	}
	if (archCurve.anchors && archCurve.anchors.length > 0) {
		const zList = archCurve.anchors
			.map((a) => {
				if (typeof a.zMm === "number") return a.zMm;
				const zVal =
					"z" in a.positionMm && typeof a.positionMm.z === "number"
						? a.positionMm.z
						: undefined;
				return zVal;
			})
			.filter((z): z is number => typeof z === "number" && Number.isFinite(z));
		if (zList.length > 0) {
			return Number((zList.reduce((sum, val) => sum + val, 0) / zList.length).toFixed(2));
		}
	}
	try {
		return findOcclusalZPlane(volume, archCurve.jawType);
	} catch (err: unknown) {
		clientLogger.warn("[cbctPanoramicGeometry] Occlusal plane Z detection failed", err, {
			module: "cbctPanoramicGeometry",
		});
		return 0.0;
	}
}

/**
 * Downsamples 3D voxel volume data by integer factor (e.g. 2x, 4x)
 * to fit strictly within gl.MAX_3D_TEXTURE_SIZE on low-end integrated GPUs.
 */
export function downsampleVolumeData(
	data: Int16Array,
	dim: { width: number; height: number; depth: number },
	factor: number,
): { data: Int16Array; width: number; height: number; depth: number; factor: number } {
	if (factor <= 1) {
		return { data, width: dim.width, height: dim.height, depth: dim.depth, factor: 1 };
	}
	const w2 = Math.max(1, Math.floor(dim.width / factor));
	const h2 = Math.max(1, Math.floor(dim.height / factor));
	const d2 = Math.max(1, Math.floor(dim.depth / factor));
	const out = new Int16Array(w2 * h2 * d2);
	const srcSlice = dim.width * dim.height;
	const dstSlice = w2 * h2;

	for (let z = 0; z < d2; z++) {
		const srcZ = z * factor * srcSlice;
		const dstZ = z * dstSlice;
		for (let y = 0; y < h2; y++) {
			const srcY = srcZ + y * factor * dim.width;
			const dstY = dstZ + y * w2;
			for (let x = 0; x < w2; x++) {
				out[dstY + x] = data[srcY + x * factor] ?? -1000;
			}
		}
	}
	return { data: out, width: w2, height: h2, depth: d2, factor };
}

/**
 * Calculates symmetrical tooth marker positions on the panoramic image.
 */
export function calculateToothMarkersOnPano(
	archCurve: DentalArchCurve,
	vectorField: ReadonlyArray<{ point: Point2D; normal: Point2D; tangent: Point2D; distanceAlongArchMm: number }>,
	totalLengthMm: number,
	outW: number,
): Array<{ toothFdi: string; xPx: number; labelRu: string; isUpper: boolean; isLower: boolean }> {
	const nNodes = vectorField.length;
	return archCurve.anchors.map((anchor) => {
		let minDistance = Infinity;
		let bestArcDistMm = 0;

		for (let i = 0; i < nNodes - 1; i++) {
			const n0 = vectorField[i];
			const n1 = vectorField[i + 1];
			if (!n0 || !n1) continue;
			const segDx = n1.point.x - n0.point.x;
			const segDy = n1.point.y - n0.point.y;
			const segL2 = segDx * segDx + segDy * segDy;
			let t = 0;
			if (segL2 > 1e-6) {
				const pDx = anchor.positionMm.x - n0.point.x;
				const pDy = anchor.positionMm.y - n0.point.y;
				t = Math.max(0, Math.min(1, (pDx * segDx + pDy * segDy) / segL2));
			}
			const projX = n0.point.x + t * segDx;
			const projY = n0.point.y + t * segDy;
			const dist = Math.hypot(anchor.positionMm.x - projX, anchor.positionMm.y - projY);
			if (dist < minDistance) {
				minDistance = dist;
				const segLen = n1.distanceAlongArchMm - n0.distanceAlongArchMm;
				bestArcDistMm = n0.distanceAlongArchMm + t * segLen;
			}
		}

		const ratio = totalLengthMm > 0 ? Math.max(0, Math.min(1, bestArcDistMm / totalLengthMm)) : 0;
		const minMarginPx = 20;
		const availableWidth = Math.max(0, outW - 2 * minMarginPx);
		const mappedCol = Math.round(minMarginPx + ratio * availableWidth);
		const clampedCol = Math.max(minMarginPx, Math.min(outW - minMarginPx, mappedCol));

		const fdiNum = parseInt(anchor.toothFdi, 10);
		const quadrant = Math.floor(fdiNum / 10);
		const isUpper = quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6;
		const isLower = quadrant === 3 || quadrant === 4 || quadrant === 7 || quadrant === 8;

		return {
			toothFdi: anchor.toothFdi,
			xPx: clampedCol,
			labelRu: anchor.labelRu,
			isUpper,
			isLower,
		};
	});
}
