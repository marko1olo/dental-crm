/**
 * DENTE CRM — CBCT Occlusal Z Plane & Tilted Plane Detection Engine
 * Clusters multi-peak Z profiles (robust to open mouth & bite splints),
 * uses physical ~1.8 mm XY sampling for Pitch/Roll RANSAC/IRLS, and respects `jawType`.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	computeOcclusalDensityProfile,
	type CbctHuCalibrationResult,
	type OcclusalDensitySliceProfile,
} from "../cbctAutoArchTypes";
import { findDensityPeaks, scoreBitePlaneCandidates, type ZPeak } from "./occlusalPeakUtils";
import {
	applyHuCalibration,
	estimateTiltedOcclusalPlane,
	evaluatePointZOnTiltedPlane,
	type CbctOcclusalPlaneTilt,
	type OcclusalSamplePoint,
} from "@dental/shared/radiology";
import { detectAnteriorSignY, getPosteriorKeepBoundsY } from "./archOrientationAndFit";

function pickCanonicalJawPeak(peaks: ZPeak[], jawType: "mandible" | "maxilla"): number {
	const sorted = [...peaks].sort((a, b) => a.zMm - b.zMm);
	const firstPeak = sorted[0];
	const lastPeak = sorted[sorted.length - 1];
	if (!firstPeak || !lastPeak) return 0.0;
	if (sorted.length === 1) return firstPeak.zMm;
	const zMin = firstPeak.zMm;
	const zMax = lastPeak.zMm;
	if (Math.abs(zMax - zMin) < 6.0) {
		const strongest = [...sorted].sort((a, b) => b.score - a.score)[0];
		return strongest?.zMm ?? zMin;
	}
	return jawType === "mandible" ? zMin : zMax;
}

/**
 * Estimates fraction of enclosed axial central cavity (between outer cheek/skin borders)
 * occupied by intraoral/sinus air (HU <= -500). Distinguishes teeth inside the oral air gap
 * from solid mandibular chin cortex / neck soft tissue embedded without air spaces.
 */
function computeIntraOralAirFraction(
	volume: CbctVoxelVolume,
	zIndex: number,
	cal: CbctHuCalibrationResult,
): number {
	const data = volume.data;
	if (!data) return 0;
	const { width: W, height: H, depth: D } = volume.dimensions;
	if (zIndex < 0 || zIndex >= D || W < 12 || H < 12) return 0;
	const zOff = zIndex * W * H;
	const stepX = Math.max(2, Math.floor(W / 64));
	const stepY = Math.max(2, Math.floor(H / 64));
	let airCount = 0;
	let totalCount = 0;
	for (let y = 0; y < H; y += stepY) {
		const row = zOff + y * W;
		let leftX = -1;
		let rightX = -1;
		for (let x = 0; x < W; x += stepX) {
			if (applyHuCalibration(data[row + x] ?? -1000, cal) > -100) {
				leftX = x;
				break;
			}
		}
		if (leftX < 0) continue;
		for (let x = W - 1; x >= leftX; x -= stepX) {
			if (applyHuCalibration(data[row + x] ?? -1000, cal) > -100) {
				rightX = x;
				break;
			}
		}
		const span = rightX - leftX;
		if (span < W * 0.22) continue;
		const xStart = Math.ceil(leftX + span * 0.14);
		const xEnd = Math.floor(leftX + span * 0.86);
		for (let x = xStart; x <= xEnd; x += stepX) {
			totalCount++;
			if (applyHuCalibration(data[row + x] ?? -1000, cal) <= -500) {
				airCount++;
			}
		}
	}
	return totalCount >= 20 ? airCount / totalCount : 0;
}

/**
 * Selects opposing-jaw enamel peak pair via non-chaining descending-score NMS (`4.2 mm`)
 * so close dual-arch crowns (`5.2..6.5 mm` apart) never chain into one cluster while
 * allowing thick chin cortex / zygoma peaks to be ranked down via occlusal valley depth
 * and intraoral air enclosure (zero scanner/vendor hardcoding).
 */
function pickDualArchClusterPair(
	peaks: readonly ZPeak[],
	profile: readonly OcclusalDensitySliceProfile[],
	volume: CbctVoxelVolume,
	cal: CbctHuCalibrationResult,
	zMinBound?: number,
	zMaxBound?: number,
): [ZPeak, ZPeak] | null {
	if (peaks.length < 2) return null;
	// Ignore cone-beam border flare clusters within 3.5 mm of extreme volume Z edges (e.g. CT6 z=-45/+35)
	const spanZ = zMinBound !== undefined && zMaxBound !== undefined ? Math.abs(zMaxBound - zMinBound) : 0;
	const edgeTrim = spanZ >= 40 ? 3.5 : 0;
	const interior =
		edgeTrim > 0 && zMinBound !== undefined && zMaxBound !== undefined
			? peaks.filter((p) => p.zMm >= Math.min(zMinBound, zMaxBound) + edgeTrim && p.zMm <= Math.max(zMinBound, zMaxBound) - edgeTrim)
			: peaks;
	const usePeaks = interior.length >= 2 ? interior : peaks;
	// Descending-score NMS (non-chaining!) keeps adjacent opposing crowns separated by >= 4.2 mm
	const byScore = [...usePeaks].sort((a, b) => b.score - a.score);
	const clusters: ZPeak[] = [];
	for (const p of byScore) {
		if (clusters.some((q) => Math.abs(q.zMm - p.zMm) < 4.2)) continue;
		clusters.push(p);
	}
	if (clusters.length < 2) return null;
	clusters.sort((a, b) => a.zMm - b.zMm);
	const rawMaxScore = clusters.reduce((m, c) => (c.score > m ? c.score : m), 0);
	const prelimStrong = clusters.filter((c) => c.score >= rawMaxScore * 0.20);
	if (prelimStrong.length < 2) return null;

	// Compute intraoral air fraction only on ambiguous multi-peak profiles (>= 3 modes)
	// and apply a conservative penalty (<= 1.0, NEVER boosting high-air sinuses/orbits above teeth!)
	// strictly when air-free solid cortex (`minAir < 0.02`, e.g. chin cortex) competes with real
	// oral/dental crowns (`maxAir >= 0.12`). Closed-bite dentition (~3-4% air, e.g. CT10) gets 1.0.
	const airByPeakIdx = new Map<number, number>();
	let useAirWeight = false;
	if (prelimStrong.length >= 3) {
		let minAir = 1.0;
		let maxAir = 0.0;
		for (const c of prelimStrong) {
			const f = computeIntraOralAirFraction(volume, c.zIndex, cal);
			airByPeakIdx.set(c.zIndex, f);
			if (f < minAir) minAir = f;
			if (f > maxAir) maxAir = f;
		}
		useAirWeight = minAir < 0.028 && maxAir >= 0.12;
	}

	// Smooth quadratic roll-off for air-free solid cortex (< 3.2% air); NEVER boosts sinuses/orbits (> 1.0)!
	const effScore = (c: ZPeak): number => {
		if (!useAirWeight) return c.score;
		const f = airByPeakIdx.get(c.zIndex) ?? 0;
		if (f >= 0.032) return c.score;
		const t = Math.max(0, f / 0.032);
		return c.score * (0.18 + 0.82 * t * t);
	};
	const maxEffScore = prelimStrong.reduce((m, c) => Math.max(m, effScore(c)), 0);
	const strong = prelimStrong.filter((c) => effScore(c) >= maxEffScore * 0.34);
	if (strong.length < 2) return null;

	// Pick the highest-energy physiological opposing-jaw pair in [5.0..20.0 mm] ANCHORED to a dominant
	// dental peak (>= 0.72 * maxEffScore) weighted by occlusal valley dip.
	let bestPair: [ZPeak, ZPeak] | null = null;
	let bestPairScore = -1;
	for (let i = 0; i < strong.length; i++) {
		const a = strong[i];
		if (!a) continue;
		const ea = effScore(a);
		for (let j = i + 1; j < strong.length; j++) {
			const b = strong[j];
			if (!b) continue;
			const eb = effScore(b);
			if (Math.max(ea, eb) < maxEffScore * 0.72) continue;
			const sep = Math.abs(b.zMm - a.zMm);
			if (sep < 5.0 || sep > 20.0) continue;
			const sepPenalty = sep <= 16.0 ? 1.0 : Math.max(0.7, 1.0 - (sep - 16.0) * 0.07);

			let valleyWeight = 1.0;
			if (prelimStrong.length >= 3) {
				const loIdx = Math.min(a.zIndex, b.zIndex);
				const hiIdx = Math.max(a.zIndex, b.zIndex);
				let minBetween = Math.min(a.score, b.score);
				for (let k = loIdx + 1; k < hiIdx; k++) {
					const val = profile[k]?.smoothedEnamel ?? minBetween;
					if (val < minBetween) minBetween = val;
				}
				const minEnd = Math.max(1e-6, Math.min(a.score, b.score));
				const valleyDepth = Math.max(0, Math.min(0.8, 1 - minBetween / minEnd));
				// A flat solid cortical slab (e.g. chin symphysis, <5% dip between two sub-maxima)
				// is NOT two opposing arches separated by an occlusal gap.
				valleyWeight = valleyDepth < 0.05 ? 0.45 : 0.82 + 0.55 * valleyDepth;
			}

			const pairScore = (ea + eb) * sepPenalty * valleyWeight;
			if (pairScore > bestPairScore) {
				bestPairScore = pairScore;
				bestPair = a.zMm <= b.zMm ? [a, b] : [b, a];
			}
		}
	}
	return bestPair;
}

/** Finds optimal Z occlusal plane (in physical mm) for specified jaw via multi-tier evaluation. */
export function findOcclusalZPlane(
	volume: CbctVoxelVolume,
	jawType: "mandible" | "maxilla" = "mandible",
	calibration?: CbctHuCalibrationResult,
	precomputedProfile?: readonly OcclusalDensitySliceProfile[],
): number {
	if (!volume || !volume.data || volume.isDisposed || volume.dimensions.depth <= 0) return 0.0;

	const cal = calibration ?? calibrateVolumeFromCbct(volume);
	const profile = precomputedProfile ?? computeOcclusalDensityProfile(volume, 4, 4, cal);
	if (profile.length === 0) return 0.0;

	const enamelSpan = Math.max(300, cal.enamelThresholdHu - cal.corticalBoneThresholdHu);
	const enamelIntegralFloor = cal.isShiftedRawScale
		? Math.max(250, Math.round(enamelSpan * 0.55))
		: Math.max(600, Math.round(enamelSpan * 0.9));

	let minEnamelZ = Infinity;
	let maxEnamelZ = -Infinity;
	for (const p of profile) {
		if (p.smoothedEnamel >= enamelIntegralFloor) {
			if (p.zMm < minEnamelZ) minEnamelZ = p.zMm;
			if (p.zMm > maxEnamelZ) maxEnamelZ = p.zMm;
		}
	}
	const enamelSpanMm = maxEnamelZ >= minEnamelZ ? maxEnamelZ - minEnamelZ : 0;

	const physicalZSpan = (volume.dimensions.depth - 1) * Math.abs(volume.spacingMm.z || 0.25);
	const rawEnamelPeaks = findDensityPeaks(profile, (p) => p.smoothedEnamel, 0.20);
	const sortedByScore = [...rawEnamelPeaks].sort((a, b) => b.score - a.score);

	// 1. Multi-peak outer-cluster pair handles closed/open bite AND triple-peak bite splints
	const volZ0 = profile[0]?.zMm;
	const volZ1 = profile[profile.length - 1]?.zMm;
	const outerPair = pickDualArchClusterPair(rawEnamelPeaks, profile, volume, cal, volZ0, volZ1);
	if (outerPair) {
		const [lowerArch, upperArch] = outerPair;
		return jawType === "mandible" ? lowerArch.zMm : upperArch.zMm;
	}

	// 2. Small FOV single-jaw sectional scans
	if (physicalZSpan > 0 && physicalZSpan <= 65.0 && enamelSpanMm > 0 && enamelSpanMm <= 16.0) {
		const topPeak = sortedByScore[0];
		if (topPeak) {
			const span = Math.min(20, Math.floor(profile.length / 3));
			let bonePos = 0;
			let boneNeg = 0;
			for (let k = 1; k <= span; k++) {
				const posItem = profile[topPeak.zIndex + k];
				if (posItem) bonePos += posItem.smoothedBone;
				const negItem = profile[topPeak.zIndex - k];
				if (negItem) boneNeg += negItem.smoothedBone;
			}
			const maxBone = Math.max(bonePos, boneNeg);
			const minBone = Math.min(bonePos, boneNeg);
			if (maxBone < 100 || maxBone <= minBone * 1.35) {
				return topPeak.zMm;
			}
			const rootDir = bonePos >= boneNeg ? +1 : -1;
			const equatorZ = Number((topPeak.zMm + rootDir * 3.0).toFixed(2));
			const minZ = profile[0]?.zMm ?? equatorZ;
			const maxZ = profile[profile.length - 1]?.zMm ?? equatorZ;
			return Math.max(Math.min(minZ, maxZ), Math.min(Math.max(minZ, maxZ), equatorZ));
		}
	}

	// 3. Single enamel peak / closed-bite occlusion
	const singlePeak = sortedByScore[0];
	if (sortedByScore.length === 1 && singlePeak && enamelSpanMm < 8.0) {
		return singlePeak.zMm;
	}
	if (rawEnamelPeaks.length > 0) {
		let maxVal = 0;
		let biteZ = 0.0;
		for (const p of profile) {
			if (p.smoothedEnamel > maxVal) {
				maxVal = p.smoothedEnamel;
				biteZ = p.zMm;
			}
		}
		if (maxVal >= enamelIntegralFloor) {
			return scoreBitePlaneCandidates(volume, biteZ, jawType, cal);
		}
	}

	// 4. Secondary: Cortical bone peaks (edentulous ridge)
	const bonePeaks = findDensityPeaks(profile, (p) => p.smoothedBone, 0.25);
	if (bonePeaks.length > 0) return pickCanonicalJawPeak(bonePeaks, jawType);

	// 5. Tertiary: Cancellous / trabecular ridge peaks
	const cancellousPeaks = findDensityPeaks(profile, (p) => p.smoothedCancellous, 0.3);
	if (cancellousPeaks.length > 0) return pickCanonicalJawPeak(cancellousPeaks, jawType);

	const midIdx = Math.floor(profile.length / 2);
	return profile[midIdx]?.zMm ?? 0.0;
}

/**
 * Estimates tilted occlusal plane (Pitch ±20° / Roll ±15°) around `centerZMm`
 * using physical ~1.8 mm XY sampling, jaw-aware Z bounds, and stratified RANSAC/IRLS.
 */
export function estimateVolumeOcclusalPlaneTilt(
	volume: CbctVoxelVolume,
	centerZMm: number,
	jawType: "mandible" | "maxilla",
	calibration?: CbctHuCalibrationResult,
	precomputedAnteriorSignY?: -1 | 1,
): CbctOcclusalPlaneTilt {
	if (!volume?.data || volume.isDisposed || volume.dimensions.depth <= 0) {
		return estimateTiltedOcclusalPlane([], centerZMm);
	}
	const cal = calibration ?? calibrateVolumeFromCbct(volume);
	const boneMin = Math.max(300, cal.cancellousBoneThresholdHu);
	const enamelMin = Math.max(1350, cal.enamelThresholdHu - 100);
	const metalCap = Math.min(3500, Math.max(2800, cal.metalArtifactThresholdHu));
	const { width, height, depth } = volume.dimensions;
	const sx = volume.spacingMm.x || 0.25;
	const sy = volume.spacingMm.y || 0.25;
	const sz = volume.spacingMm.z || 0.25;
	const ox = volume.originMm.x;
	const oy = volume.originMm.y;
	const oz = volume.originMm.z;
	const fovZSpanMm = Math.abs((depth - 1) * sz);

	const fovWidthMm = Math.abs(width * sx);
	const fovApMm = Math.abs(height * sy);
	const isNarrowFov = fovWidthMm < 72 || fovApMm < 72;
	const sliceVox = width * height;
	const data = volume.data;
	// Full dental search span on dual-arch scans so steep ±15° pitch/roll never clips the high anterior side
	const searchRadiusZMm = isNarrowFov
		? Math.min(18.0, Math.max(8.0, fovZSpanMm * 0.36))
		: Math.min(36.0, Math.max(14.0, fovZSpanMm * 0.48));
	const zMinIdx = Math.max(0, Math.floor((centerZMm - searchRadiusZMm - oz) / sz));
	const zMaxIdx = Math.min(depth - 1, Math.ceil((centerZMm + searchRadiusZMm - oz) / sz));
	const zStart = Math.min(zMinIdx, zMaxIdx);
	const zEnd = Math.max(zMinIdx, zMaxIdx);

	let anteriorSignY: -1 | 1;
	if (precomputedAnteriorSignY !== undefined) {
		anteriorSignY = precomputedAnteriorSignY;
	} else {
		const probeStepX = Math.max(1, Math.ceil(width / 96));
		const probeStepY = Math.max(1, Math.ceil(height / 96));
		const pW = Math.floor((width - 1) / probeStepX) + 1;
		const pH = Math.floor((height - 1) / probeStepY) + 1;
		const pData = new Float32Array(pW * pH);
		const pZ0 = Math.max(0, Math.min(depth - 1, Math.floor((centerZMm - 3.0 - oz) / sz)));
		const pZ1 = Math.max(0, Math.min(depth - 1, Math.ceil((centerZMm + 3.0 - oz) / sz)));
		const pZMin = Math.min(pZ0, pZ1);
		const pZMax = Math.max(pZ0, pZ1);
		for (let py = 0; py < pH; py++) {
			const yOff = py * probeStepY * width;
			const pRow = py * pW;
			for (let px = 0; px < pW; px++) {
				const xIdx = px * probeStepX;
				let mx = -1000;
				for (let z = pZMin; z <= pZMax; z++) {
					const raw = applyHuCalibration(data[z * sliceVox + yOff + xIdx] ?? -1000, cal);
					const capped = raw > metalCap ? metalCap : raw;
					if (capped > mx) mx = capped;
				}
				pData[pRow + px] = mx;
			}
		}
		anteriorSignY = detectAnteriorSignY(
			{
				data: pData,
				width: pW,
				height: pH,
				originMm: { x: ox, y: oy },
				spacingMm: { x: sx * probeStepX, y: sy * probeStepY },
			},
			cal,
		);
	}

	const keepY = getPosteriorKeepBoundsY(oy, oy + Math.max(0, height - 1) * sy, anteriorSignY, 0.85);
	const physStep = Math.max(1, Math.round(1.8 / Math.max(0.1, Math.min(sx, sy))));
	const capStep = Math.max(1, Math.floor(Math.min(width, height) / 48));
	const stepXY = Math.max(physStep, capStep);
	// Pass 1: Extract separated Z-mode peaks per XY column so steep dual-arch tilt never jumps between jaws!
	// Keep ALL modes within ±24 mm for rigid-body Hough plane consensus (robust up to ±22° pitch / ±16° roll).
	const dualEnvelopeEnamel: OcclusalSamplePoint[] = [];
	const allEnamelSamples: OcclusalSamplePoint[] = [];
	const rawEnamelModesCloud: OcclusalSamplePoint[] = [];
	const boneEnvelopeSamples: OcclusalSamplePoint[] = [];
	const sepPx = Math.max(2, Math.round(6.0 / Math.max(0.1, Math.abs(sz))));
	const zCount = zEnd - zStart + 1;
	const colHu = new Float32Array(Math.max(1, zCount));
	const colCoords: Array<{ x: number; y: number; xMm: number; yMm: number }> = [];

	const findBoneBandCentroids = (thresh: number): Array<{ zMm: number; weight: number }> => {
		const maxGapPx = Math.max(2, Math.round(4.0 / Math.max(0.1, Math.abs(sz))));
		const bands: Array<{ zMm: number; weight: number }> = [];
		let inBand = false;
		let gap = 0;
		let wSum = 0;
		let zWSum = 0;
		const flush = () => {
			if (wSum > 0) bands.push({ zMm: zWSum / wSum, weight: wSum });
			inBand = false;
			gap = 0;
			wSum = 0;
			zWSum = 0;
		};
		for (let zi = 0; zi < zCount; zi++) {
			const v = colHu[zi] ?? -1000;
			if (v >= thresh) {
				const w = Math.min(v - thresh + 50, 15000);
				wSum += w;
				zWSum += w * (oz + (zStart + zi) * sz);
				inBand = true;
				gap = 0;
			} else if (inBand) {
				gap++;
				if (gap > maxGapPx) flush();
			}
		}
		if (inBand) flush();
		return bands;
	};

	const findSeparatedModes = (thresh: number): Array<{ zi: number; zMm: number; hu: number }> => {
		const rawModes: Array<{ zi: number; zMm: number; hu: number }> = [];
		for (let zi = 0; zi < zCount; zi++) {
			const v = colHu[zi] ?? -1000;
			if (v < thresh) continue;
			const l = zi > 0 ? (colHu[zi - 1] ?? -1000) : -1000;
			const r = zi < zCount - 1 ? (colHu[zi + 1] ?? -1000) : -1000;
			if (v >= l && v >= r && (v > l || v > r)) {
				const prev = rawModes[rawModes.length - 1];
				if (prev && zi - prev.zi < sepPx) {
					if (v > prev.hu) rawModes[rawModes.length - 1] = { zi, zMm: oz + (zStart + zi) * sz, hu: v };
				} else {
					rawModes.push({ zi, zMm: oz + (zStart + zi) * sz, hu: v });
				}
			}
		}
		return rawModes;
	};

	for (let y = 0; y < height; y += stepXY) {
		const yMm = oy + y * sy;
		if (yMm < keepY.minKeepY || yMm > keepY.maxKeepY) continue;
		for (let x = 0; x < width; x += stepXY) {
			const xMm = ox + x * sx;
			const colOff = y * width + x;
			let maxColHu = -1000;
			for (let zi = 0; zi < zCount; zi++) {
				const raw = applyHuCalibration(data[(zStart + zi) * sliceVox + colOff] ?? -1000, cal);
				const v = raw >= boneMin && raw <= metalCap + 800 ? Math.min(raw, metalCap) : -1000;
				colHu[zi] = v;
				if (v > maxColHu) maxColHu = v;
			}
			if (maxColHu < boneMin) continue;
			colCoords.push({ x, y, xMm, yMm });

			const enamelModes = findSeparatedModes(enamelMin);
			const nearCenter = (modes: ReadonlyArray<{ zi: number; zMm: number; hu: number }>) => {
				const bounded = modes.filter((m) => Math.abs(m.zMm - centerZMm) <= 24.0);
				if (bounded.length === 0) return undefined;
				if (bounded.length === 1) return bounded[0];
				return bounded.reduce((best, cur) =>
					Math.abs(cur.zMm - centerZMm) < Math.abs(best.zMm - centerZMm) ? cur : best,
				);
			};
			if (enamelModes.length > 0) {
				const boundedModes = enamelModes.filter((m) => Math.abs(m.zMm - centerZMm) <= 28.0);
				const topModes = [...boundedModes].sort((a, b) => b.hu - a.hu).slice(0, 2);
				for (const m of topModes) {
					rawEnamelModesCloud.push({
						xMm,
						yMm,
						zMm: m.zMm,
						weight: Math.min(m.hu - boneMin, 12000),
					});
				}
			}
			if (enamelModes.length >= 2) {
				// Pick jaw-ordered mode when both arches are present in the same XY column (5.5..22 mm apart)
				// so steep pitch/roll never hops onto the opposing jaw!
				const inBand = enamelModes.filter((m) => Math.abs(m.zMm - centerZMm) <= 18.0);
				let chosen = nearCenter(enamelModes);
				if (inBand.length >= 2) {
					const top2 = [...inBand].sort((a, b) => b.hu - a.hu).slice(0, 2);
					const m0 = top2[0];
					const m1 = top2[1];
					if (m0 && m1) {
						const sep = Math.abs(m0.zMm - m1.zMm);
						if (sep >= 5.5 && sep <= 22.0) {
							chosen = jawType === "mandible"
								? (m0.zMm <= m1.zMm ? m0 : m1)
								: (m0.zMm >= m1.zMm ? m0 : m1);
						}
					}
				}
				if (chosen) {
					dualEnvelopeEnamel.push({
						xMm,
						yMm,
						zMm: chosen.zMm,
						weight: Math.min(chosen.hu - boneMin, 12000),
					});
				}
			}
			if (enamelModes.length >= 1) {
				const bestE = nearCenter(enamelModes) ?? enamelModes.reduce((m, c) => (c.hu > m.hu ? c : m));
				allEnamelSamples.push({
					xMm,
					yMm,
					zMm: bestE.zMm,
					weight: Math.min(bestE.hu - boneMin, 12000),
				});
			}

			const boneBands = findBoneBandCentroids(boneMin);
			if (boneBands.length >= 1) {
				const chosenBone =
					boneBands.length >= 2
						? boneBands.reduce((best, cur) =>
								Math.abs(cur.zMm - centerZMm) < Math.abs(best.zMm - centerZMm) ? cur : best,
							)
						: boneBands[0];
				if (chosenBone && chosenBone.weight > 50) {
					boneEnvelopeSamples.push({
						xMm,
						yMm,
						zMm: chosenBone.zMm,
						weight: Math.min(chosenBone.weight, 15000),
					});
				}
			}
		}
	}

	const maxPitchDegLimit = isNarrowFov ? 12 : 22;
	const maxRollDegLimit = isNarrowFov ? 10 : 16;

	// Rigid-body Hough slope consensus on multi-mode enamel cloud:
	// unlike flat `nearCenter`, parallel tilted arches collapse into razor-sharp Z residual peaks
	// even when pitch reaches ±15..20° and anterior teeth swing 18+ mm away from flat centerZMm!
	let pass1Set =
		dualEnvelopeEnamel.length >= 24
			? dualEnvelopeEnamel
			: allEnamelSamples.length >= 24
				? allEnamelSamples
				: boneEnvelopeSamples;
	let planePass1 = estimateTiltedOcclusalPlane(pass1Set, centerZMm, maxPitchDegLimit, maxRollDegLimit);
	if (!isNarrowFov && rawEnamelModesCloud.length >= 40) {
		const binMm = 2.5;
		const zMinCloud = centerZMm - 32.0;
		const numBins = Math.ceil(64.0 / binMm);
		const hist = new Float64Array(numBins);
		const sampleCloud =
			rawEnamelModesCloud.length > 260
				? rawEnamelModesCloud.filter((_, idx) => idx % Math.ceil(rawEnamelModesCloud.length / 260) === 0)
				: rawEnamelModesCloud;
		let bestHoughScore = -1;
		let bestAx = 0;
		let bestAy = 0;
		let bestZ0 = centerZMm;
		for (let pDeg = -20; pDeg <= 20; pDeg += 2.5) {
			const ay = Math.tan((pDeg * Math.PI) / 180);
			for (let rDeg = -15; rDeg <= 15; rDeg += 2.5) {
				const ax = Math.tan((rDeg * Math.PI) / 180);
				hist.fill(0);
				for (const pt of sampleCloud) {
					const rz = pt.zMm - ax * pt.xMm - ay * pt.yMm;
					const bi = Math.floor((rz - zMinCloud) / binMm);
					if (bi >= 0 && bi < numBins) hist[bi] = (hist[bi] ?? 0) + pt.weight;
				}
				// Score strongest 2-bin window (±2.5 mm) so clean occlusal plane wins cleanly
				let peakScore = 0;
				let peakBin = Math.floor(numBins * 0.5);
				for (let b = 0; b < numBins - 1; b++) {
					const s = (hist[b] ?? 0) + (hist[b + 1] ?? 0);
					if (s > peakScore) {
						peakScore = s;
						peakBin = b;
					}
				}
				// Mild zero-tilt tie-break prevents skull/sinus bone from pitching flat clean scans to ±20°
				const regScore = peakScore * (1 - 0.0035 * (Math.abs(pDeg) + Math.abs(rDeg)));
				if (regScore > bestHoughScore) {
					bestHoughScore = regScore;
					bestAx = ax;
					bestAy = ay;
					bestZ0 = zMinCloud + (peakBin + 1) * binMm;
				}
			}
		}
		const houghInliers = rawEnamelModesCloud.filter(
			(pt) => Math.abs(pt.zMm - (bestZ0 + bestAx * pt.xMm + bestAy * pt.yMm)) <= 4.5,
		);
		// Accept Hough consensus strictly when it decisively beats flat pass1 (> 18% more inlier weight)
		let flatWeight = 0;
		for (const pt of rawEnamelModesCloud) {
			if (Math.abs(pt.zMm - evaluatePointZOnTiltedPlane(planePass1, pt.xMm, pt.yMm)) <= 4.5) {
				flatWeight += pt.weight;
			}
		}
		const houghWeight = houghInliers.reduce((s, p) => s + p.weight, 0);
		if (
			houghInliers.length >= 24 &&
			Math.abs(bestZ0 - centerZMm) <= 9.0 &&
			houghWeight > flatWeight * 1.18
		) {
			pass1Set = houghInliers;
			planePass1 = estimateTiltedOcclusalPlane(houghInliers, bestZ0, maxPitchDegLimit, maxRollDegLimit);
		}
	}

	// Pass 2: Oblique band refinement (±4.5 mm around Pass 1 plane) anchored on the matched jaw surface
	let finalFitSet = pass1Set;
	if (planePass1.inliersCount >= 12 && colCoords.length >= 24) {
		const obliqueEnamel: OcclusalSamplePoint[] = [];
		const obliqueBone: OcclusalSamplePoint[] = [];
		const useBoneHalfBand = dualEnvelopeEnamel.length < 24 && allEnamelSamples.length < 24;
		const obliqueHalfBandMm = useBoneHalfBand ? 7.0 : 4.5;
		for (const c of colCoords) {
			const zHat = evaluatePointZOnTiltedPlane(planePass1, c.xMm, c.yMm);
			const bA = Math.max(0, Math.floor((zHat - obliqueHalfBandMm - oz) / sz));
			const bB = Math.min(depth - 1, Math.ceil((zHat + obliqueHalfBandMm - oz) / sz));
			const lo = Math.min(bA, bB);
			const hi = Math.max(bA, bB);
			const colOff = c.y * width + c.x;
			let wSumE = 0, zSumE = 0;
			let wSumB = 0, zSumB = 0;
			for (let z = lo; z <= hi; z++) {
				const raw = applyHuCalibration(data[z * sliceVox + colOff] ?? -1000, cal);
				if (raw < boneMin || raw > metalCap + 800) continue;
				const capped = Math.min(raw, metalCap);
				const zMm = oz + z * sz;
				const w = Math.min(capped - boneMin, 12000);
				wSumB += w;
				zSumB += w * zMm;
				if (capped >= enamelMin) {
					wSumE += w;
					zSumE += w * zMm;
				}
			}
			if (wSumE > 120) {
				obliqueEnamel.push({ xMm: c.xMm, yMm: c.yMm, zMm: zSumE / wSumE, weight: Math.min(wSumE, 15000) });
			}
			if (wSumB > 120) {
				obliqueBone.push({ xMm: c.xMm, yMm: c.yMm, zMm: zSumB / wSumB, weight: Math.min(wSumB, 15000) });
			}
		}
		if (obliqueEnamel.length >= 24) finalFitSet = obliqueEnamel;
		else if (obliqueBone.length >= 24 && dualEnvelopeEnamel.length < 24 && allEnamelSamples.length < 24) {
			finalFitSet = obliqueBone;
		}
	}

	const plane = estimateTiltedOcclusalPlane(
		finalFitSet,
		planePass1.inliersCount >= 12 ? planePass1.centerZMm : centerZMm,
		maxPitchDegLimit,
		maxRollDegLimit,
	);
	let meanX = 0;
	let meanY = 0;
	let wTot = 0;
	for (const s of finalFitSet) {
		meanX += s.xMm * s.weight;
		meanY += s.yMm * s.weight;
		wTot += s.weight;
	}
	const cx = wTot > 0 ? meanX / wTot : 0;
	const cy = wTot > 0 ? meanY / wTot : 0;
	const zAtCentroid = evaluatePointZOnTiltedPlane(plane, cx, cy);
	const inlierRatio = finalFitSet.length > 0 ? plane.inliersCount / finalFitSet.length : 0;
	const hitClamp =
		Math.abs(plane.pitchDeg) >= maxPitchDegLimit - 0.5 ||
		Math.abs(plane.rollDeg) >= maxRollDegLimit - 0.5;
	if (
		plane.inliersCount < 12 ||
		inlierRatio < 0.4 ||
		hitClamp ||
		Math.abs(zAtCentroid - centerZMm) > (isNarrowFov ? 6.0 : 8.5)
	) {
		// If oblique Pass 2 hit the boundary clamp or drifted onto the opposing jaw, prefer Pass 1 if bounded!
		const p1HitClamp =
			Math.abs(planePass1.pitchDeg) >= maxPitchDegLimit - 0.5 ||
			Math.abs(planePass1.rollDeg) >= maxRollDegLimit - 0.5;
		const p1CentroidZ = evaluatePointZOnTiltedPlane(planePass1, cx, cy);
		if (
			!p1HitClamp &&
			planePass1.inliersCount >= 12 &&
			Math.abs(p1CentroidZ - centerZMm) <= (isNarrowFov ? 6.0 : 8.5)
		) {
			return planePass1;
		}
		return estimateTiltedOcclusalPlane([], centerZMm);
	}
	return plane;
}
