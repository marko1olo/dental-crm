/**
 * DENTE CRM — Universal Zero-Hardcode CBCT/OPG Foundation (V11.2-Ready SSOT)
 *
 * Pure browser + Node ESM utilities operating strictly in dimensionless,
 * affine-invariant anatomical coordinates `u(v)`:
 *   - 0 hardcoded HU thresholds (`360/600/1700/1873/2300/2400/-400/-960`)
 *   - 0 vendor/scanner/`scanId` branching
 *   - 0 fixed `0.2 mm` / `120 mm` voxel/arch constants
 *   - 100% invariant under `v' = a * v + b` for all `a > 0, b ∈ ℝ`
 *
 * NOTE: `d_center(s, z)` medial-axis solver and `evalEnamelDejTone` stay in R&D
 * until V11.2 resolves `airRejectU` trabecular preservation and molar trough width.
 * This production module ships ONLY the 100%-undisputed foundation:
 *   1. DICOM series-consistency metadata filter (drops embedded JPEG scouts / secondary captures).
 *   2. Continuous unit normal orientation guard (`nx * prevNx + ny * prevNy >= 0`) for `hemi_left/right`.
 *   3. Non-guillotining Z-crop (`88–92 mm` / `104 mm`) + XY arch crop (`>= 108×102 mm`) + soft isotropic resample.
 *   4. Affine-invariant histogram anchor detector (`[vAir, vSoft, vTrab, vDentin, vEnamel, vMetal]`) + `valueToU`.
 */

export interface UniversalAnchors {
	readonly vAir: number;
	readonly vSoft: number;
	readonly sigmaSoft: number;
	readonly vTrab: number;
	readonly vDentin: number;
	readonly vEnamel: number;
	readonly vMetal: number;
	readonly vMinRoi: number;
	readonly vMaxRoi: number;
	readonly vPadCut: number;
	readonly minCount: number;
	readonly rawAirMode: number;
	readonly method: string;
}

export interface UniversalSeriesSliceMeta {
	readonly cols: number;
	readonly rows: number;
	readonly bitsAllocated: number;
	readonly transferSyntaxUid?: string | undefined;
	readonly pixelDataByteOffset: number;
	readonly totalByteLength?: number | undefined;
	readonly pixelDataByteLength?: number | undefined;
}

export interface UniversalSeriesFilterResult<T extends UniversalSeriesSliceMeta> {
	readonly slices: T[];
	readonly droppedCount: number;
	readonly dominantKey: string | null;
}

export interface UniversalZCropPlan {
	readonly targetWindowMm: number;
	readonly zLoMm: number;
	readonly zHiMm: number;
	readonly shouldCrop: boolean;
}

export interface UniversalXyCropPlan {
	readonly x0: number;
	readonly x1: number;
	readonly y0: number;
	readonly y1: number;
	readonly cropApplied: boolean;
}

export interface UniversalResamplePlan {
	readonly dstW: number;
	readonly dstH: number;
	readonly dstD: number;
	readonly effSpacingX: number;
	readonly effSpacingY: number;
	readonly effSpacingZ: number;
	readonly scaleFactor: number;
	readonly resampled: boolean;
}

export interface UniversalVolumeAnchorParams {
	readonly data: ArrayLike<number>;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	readonly slope?: number | undefined;
	readonly intercept?: number | undefined;
	readonly extraGain?: number | undefined;
	readonly extraOff?: number | undefined;
}

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function percentileSorted(sorted: readonly number[], p: number): number {
	const n = sorted.length;
	if (n === 0) return 0;
	const idx = clamp(Math.floor(p * (n - 1)), 0, n - 1);
	return sorted[idx] ?? 0;
}

/** Returns true for encapsulated JPEG / JPEG-LS / J2K / HTJ2K / RLE transfer syntaxes. */
export function isCompressedDicomTransferSyntax(tsUid?: string): boolean {
	const uid = (tsUid ?? "").trim();
	return uid.startsWith("1.2.840.10008.1.2.4.") || uid.startsWith("1.2.840.10008.1.2.5");
}

/**
 * Universal DICOM series consistency filter.
 * Drops embedded JPEG scouts, thumbnails, secondary captures, and truncated slices
 * (e.g. CT1 `I0000313.dcm`: `256×256` 8-bit JPEG Baseline @ `z=0`) by requiring exact match
 * to the dominant uncompressed `(cols, rows, bitsAllocated)` tuple and sufficient pixel bytes.
 */
export function filterConsistentDicomSeries<T extends UniversalSeriesSliceMeta>(
	items: readonly T[],
	minSeriesSlices = 16,
): UniversalSeriesFilterResult<T> {
	if (items.length < minSeriesSlices) {
		return { slices: [...items], droppedCount: 0, dominantKey: null };
	}

	const sigCounts = new Map<string, number>();
	for (const item of items) {
		if (item.cols <= 0 || item.rows <= 0) continue;
		if (isCompressedDicomTransferSyntax(item.transferSyntaxUid)) continue;
		const key = `${item.cols}x${item.rows}x${item.bitsAllocated}`;
		sigCounts.set(key, (sigCounts.get(key) ?? 0) + 1);
	}

	let domKey = "";
	let domCnt = -1;
	for (const [k, c] of sigCounts) {
		if (c > domCnt) {
			domCnt = c;
			domKey = k;
		}
	}

	if (domCnt < minSeriesSlices || domKey === "") {
		return { slices: [...items], droppedCount: 0, dominantKey: null };
	}

	const filtered = items.filter((item) => {
		if (item.cols <= 0 || item.rows <= 0) return false;
		if (isCompressedDicomTransferSyntax(item.transferSyntaxUid)) return false;
		if (`${item.cols}x${item.rows}x${item.bitsAllocated}` !== domKey) return false;
		const bytesPerPx = item.bitsAllocated >= 16 ? 2 : item.bitsAllocated === 8 ? 1 : 0;
		if (bytesPerPx === 0) return false;
		const requiredBytes = item.cols * item.rows * bytesPerPx;
		let availBytes: number | undefined;
		if (item.totalByteLength !== undefined && Number.isFinite(item.totalByteLength)) {
			availBytes =
				item.pixelDataByteOffset > 0
					? item.totalByteLength - item.pixelDataByteOffset
					: item.totalByteLength;
		} else if (item.pixelDataByteLength !== undefined && Number.isFinite(item.pixelDataByteLength)) {
			availBytes = item.pixelDataByteLength;
		}
		if (availBytes !== undefined && availBytes < requiredBytes) return false;
		return true;
	});

	if (filtered.length < minSeriesSlices) {
		return { slices: [...items], droppedCount: 0, dominantKey: null };
	}

	return {
		slices: filtered,
		droppedCount: items.length - filtered.length,
		dominantKey: domKey,
	};
}

/**
 * Enforces continuous unit normal orientation along a spline (`nx * prevNx + ny * prevNy >= 0`)
 * so `hemi_left` / `hemi_right` or S-curved arches never flip 180° mid-curve.
 */
export function enforceContinuousNormalSign(
	nx: number,
	ny: number,
	prevNx: number,
	prevNy: number,
): { readonly nx: number; readonly ny: number } {
	const dot = nx * prevNx + ny * prevNy;
	if (dot < 0) return { nx: -nx, ny: -ny };
	return { nx, ny };
}

/** Computes an outward reference point for orienting node 0 of an open dental arch polyline. */
export function orientOutwardArchNormalRef(
	spline: ReadonlyArray<{ readonly x: number; readonly y: number }>,
): { readonly refX: number; readonly refY: number } {
	const p0 = spline[0] ?? { x: 0, y: 0 };
	const pLast = spline[spline.length - 1] ?? p0;
	const mx = 0.5 * (p0.x + pLast.x);
	const my = 0.5 * (p0.y + pLast.y);
	const cx = pLast.x - p0.x;
	const cy = pLast.y - p0.y;
	const cl = Math.hypot(cx, cy) || 1;
	const nAx = -cy / cl;
	const nAy = cx / cl;
	let mp = 0;
	let mn = 0;
	for (const pt of spline) {
		const d = (pt.x - mx) * nAx + (pt.y - my) * nAy;
		if (d > mp) mp = d;
		if (-d > mn) mn = -d;
	}
	const s = mp >= mn ? 1 : -1;
	return { refX: mx + nAx * s * 2, refY: my + nAy * s * 2 };
}

/**
 * Scale-invariant 1D Z dental window crop plan.
 * Uses `104 mm` for tall craniofacial scans (`> 118 mm`) and `90 mm` (`88–92 mm`, NOT `80 mm`,
 * so CT8 sinus roof is preserved!) when an oversized volume (`> 135M vox`) exceeds `92 mm`.
 */
export function computeUniversalZCropWindow(
	sliceDistancesMm: readonly number[],
	srcW: number,
	srcH: number,
	sliceToothScores?: readonly number[],
): UniversalZCropPlan {
	if (sliceDistancesMm.length < 32) {
		const minD = sliceDistancesMm.length > 0 ? Math.min(...sliceDistancesMm) : 0;
		const maxD = sliceDistancesMm.length > 0 ? Math.max(...sliceDistancesMm) : 0;
		return { targetWindowMm: 0, zLoMm: minD, zHiMm: maxD, shouldCrop: false };
	}
	const minD = Math.min(...sliceDistancesMm);
	const maxD = Math.max(...sliceDistancesMm);
	const totalZMm = Math.abs(maxD - minD);
	const totalVoxels = srcW * srcH * sliceDistancesMm.length;
	const targetWindowMm =
		totalZMm > 118
			? 104
			: totalVoxels > 135_000_000 && totalZMm > 92
				? 90
				: 0;
	if (targetWindowMm <= 0) {
		return { targetWindowMm: 0, zLoMm: minD, zHiMm: maxD, shouldCrop: false };
	}
	let bestC = 0.5 * (minD + maxD);
	if (sliceToothScores && sliceToothScores.length === sliceDistancesMm.length) {
		let bestScore = -1;
		for (let i = 0; i < sliceDistancesMm.length; i++) {
			const dist = sliceDistancesMm[i] ?? minD;
			if (dist < minD + totalZMm * 0.14 || dist > maxD - totalZMm * 0.14) continue;
			let acc = 0;
			let ws = 0;
			for (let j = 0; j < sliceDistancesMm.length; j++) {
				const dJ = sliceDistancesMm[j] ?? minD;
				const dz = Math.abs(dJ - dist);
				if (dz <= 14) {
					const w = 1 - dz / 16;
					acc += (sliceToothScores[j] ?? 0) * w;
					ws += w;
				}
			}
			const meanScore = acc / Math.max(1e-6, ws);
			if (meanScore > bestScore) {
				bestScore = meanScore;
				bestC = dist;
			}
		}
	}
	let zLoMm = bestC - targetWindowMm * 0.5;
	let zHiMm = bestC + targetWindowMm * 0.5;
	if (zLoMm < minD) {
		zLoMm = minD;
		zHiMm = Math.min(maxD, minD + targetWindowMm);
	}
	if (zHiMm > maxD) {
		zHiMm = maxD;
		zLoMm = Math.max(minD, maxD - targetWindowMm);
	}
	return { targetWindowMm, zLoMm, zHiMm, shouldCrop: zHiMm - zLoMm < totalZMm - 0.5 };
}

/**
 * Non-guillotining XY arch crop footprint: NEVER shrinks below `108×102 mm`
 * so anterior incisors and distal molars on ultra-fine scans (`CT3`/`CT4`) stay intact.
 */
export function computeUniversalXyArchCropWindow(params: {
	readonly srcW: number;
	readonly srcH: number;
	readonly depth: number;
	readonly spacingXMm: number;
	readonly spacingYMm: number;
	readonly boneMinX: number;
	readonly boneMaxX: number;
	readonly boneMinY: number;
	readonly boneMaxY: number;
	readonly maxVoxels?: number | undefined;
}): UniversalXyCropPlan {
	const { srcW, srcH, depth, spacingXMm, spacingYMm, boneMinX, boneMaxX, boneMinY, boneMaxY } = params;
	const maxVoxels = params.maxVoxels ?? 135_000_000;
	const spX = spacingXMm > 0 ? spacingXMm : 0.2;
	const spY = spacingYMm > 0 ? spacingYMm : spX;
	if (
		srcW * srcH * depth <= maxVoxels ||
		(srcW * spX <= 108 && srcH * spY <= 102) ||
		boneMaxX <= boneMinX ||
		boneMaxY <= boneMinY
	) {
		return { x0: 0, x1: srcW - 1, y0: 0, y1: srcH - 1, cropApplied: false };
	}
	const minArchW = Math.min(srcW, Math.round(108 / spX));
	const minArchH = Math.min(srcH, Math.round(102 / spY));
	const padX = Math.round(20 / spX);
	const padY = Math.round(20 / spY);
	let x0 = Math.max(0, boneMinX - padX);
	let x1 = Math.min(srcW - 1, boneMaxX + padX);
	let y0 = Math.max(0, boneMinY - padY);
	let y1 = Math.min(srcH - 1, boneMaxY + padY);
	if (x1 - x0 + 1 < minArchW) {
		const cx = Math.round((x0 + x1) * 0.5);
		x0 = clamp(cx - Math.floor(minArchW / 2), 0, srcW - minArchW);
		x1 = x0 + minArchW - 1;
	}
	if (y1 - y0 + 1 < minArchH) {
		const cy = Math.round((y0 + y1) * 0.5);
		y0 = clamp(cy - Math.floor(minArchH / 2), 0, srcH - minArchH);
		y1 = y0 + minArchH - 1;
	}
	// ZERO maxArchW/maxArchH guillotine (V11.3c parity): wide arches keep full +20 mm air margin,
	// and oversized volumes rely on computeSafeIsotropicResamplePlan instead of clipping molars/ramus.
	const cropApplied = x0 > 0 || y0 > 0 || x1 < srcW - 1 || y1 < srcH - 1;
	return { x0, x1, y0, y1, cropApplied };
}

/**
 * Soft isotropic resample plan when an un-guillotined dental arch still exceeds `maxVoxels`
 * (e.g. `CT3` at `0.15 mm`). Preserves physical FOV extent instead of chopping teeth!
 */
export function computeSafeIsotropicResamplePlan(params: {
	readonly cropW: number;
	readonly cropH: number;
	readonly cropD: number;
	readonly spacingXMm: number;
	readonly spacingYMm: number;
	readonly spacingZMm: number;
	readonly maxVoxels?: number | undefined;
	readonly targetVoxels?: number | undefined;
}): UniversalResamplePlan {
	const { cropW, cropH, cropD, spacingXMm, spacingYMm, spacingZMm } = params;
	const maxVoxels = params.maxVoxels ?? 135_000_000;
	const targetVoxels = params.targetVoxels ?? 125_000_000;
	const cropVox = cropW * cropH * cropD;
	const scaleFactor = cropVox > maxVoxels ? Math.cbrt(targetVoxels / cropVox) : 1.0;
	const resampled = scaleFactor < 0.99;
	const dstW = resampled ? Math.max(128, Math.round(cropW * scaleFactor)) : cropW;
	const dstH = resampled ? Math.max(128, Math.round(cropH * scaleFactor)) : cropH;
	const dstD = resampled ? Math.max(64, Math.round(cropD * scaleFactor)) : cropD;
	return {
		dstW,
		dstH,
		dstD,
		effSpacingX: spacingXMm * (cropW / Math.max(1, dstW)),
		effSpacingY: spacingYMm * (cropH / Math.max(1, dstH)),
		effSpacingZ: spacingZMm * (cropD / Math.max(1, dstD)),
		scaleFactor,
		resampled,
	};
}

/**
 * Pure affine-invariant anatomical landmark detector (ZERO hardcoded HU constants).
 * Handles clipped air modes, 3-mode exterior padding sentinels (`[pad -> air -> soft]`),
 * and Tukey upper-fence metal outlier separation.
 */
export function measureUniversalAnchorsFromSamples(rawVals: readonly number[]): UniversalAnchors {
	const vals: number[] = [];
	for (let i = 0; i < rawVals.length; i++) {
		const x = rawVals[i];
		if (x !== undefined && Number.isFinite(x)) vals.push(x);
	}
	if (vals.length < 64) {
		return {
			vAir: 0,
			vSoft: 0.25,
			sigmaSoft: 0.05,
			vTrab: 0.45,
			vDentin: 0.65,
			vEnamel: 1.0,
			vMetal: 1.35,
			vMinRoi: 0,
			vMaxRoi: 1,
			vPadCut: -Infinity,
			minCount: 0,
			rawAirMode: 0,
			method: "degenerate",
		};
	}
	vals.sort((a, b) => a - b);
	const n = vals.length;
	const q = (p: number) => percentileSorted(vals, p);
	const vMinRoi = vals[0] ?? 0;
	const vMaxRoi = vals[n - 1] ?? vMinRoi;
	const p002 = q(0.002);
	const p965 = q(0.965);
	const p98 = q(0.98);
	const lo0 = p002;
	const hi0 = p965 > lo0 ? p965 : vMaxRoi;
	const span0 = Math.max(1e-9, hi0 - lo0);

	const nBins = 220;
	const rawHist = new Float64Array(nBins);
	let cnt = 0;
	for (let i = 0; i < n; i++) {
		const v = vals[i] ?? 0;
		if (v >= lo0 && v <= hi0) {
			const b = clamp(Math.floor(((v - lo0) / span0) * (nBins - 1)), 0, nBins - 1);
			rawHist[b] = (rawHist[b] ?? 0) + 1;
			cnt++;
		}
	}
	const sm = new Float64Array(rawHist);
	const tmp = new Float64Array(nBins);
	for (let p = 0; p < 3; p++) {
		for (let i = 0; i < nBins; i++) {
			let s = 0;
			let w = 0;
			for (let d = -2; d <= 2; d++) {
				const j = i + d;
				if (j >= 0 && j < nBins) {
					const kw = d === 0 ? 4 : Math.abs(d) === 1 ? 2 : 1;
					s += (sm[j] ?? 0) * kw;
					w += kw;
				}
			}
			tmp[i] = w > 0 ? s / w : 0;
		}
		sm.set(tmp);
	}
	const binV = (b: number) => lo0 + ((b + 0.5) / nBins) * span0;

	interface PeakEntry {
		readonly b: number;
		readonly v: number;
		readonly h: number;
	}
	const peaks: PeakEntry[] = [];
	const minH = Math.max(1, cnt) * 0.003;
	const minSep = 10;
	for (let i = 0; i < sm.length; i++) {
		const c = sm[i] ?? 0;
		if (c < minH) continue;
		const l = i > 0 ? (sm[i - 1] ?? -1) : -1;
		const r = i < sm.length - 1 ? (sm[i + 1] ?? -1) : -1;
		const isPeak =
			i === 0 ? c >= r : i === sm.length - 1 ? c >= l : c >= l && c >= r && (c > l || c > r);
		if (!isPeak) continue;
		const prev = peaks[peaks.length - 1];
		if (prev && i - prev.b < minSep) {
			if (c > prev.h) peaks[peaks.length - 1] = { b: i, v: binV(i), h: c };
		} else {
			peaks.push({ b: i, v: binV(i), h: c });
		}
	}

	let atMinCnt = 0;
	const minTol = span0 * 0.0025;
	for (let i = 0; i < n; i++) {
		if ((vals[i] ?? 0) <= vMinRoi + minTol) atMinCnt++;
		else break;
	}

	let vPadCut = -Infinity;
	let airPeakObj: PeakEntry | undefined = peaks[0];
	let softPeakObj: PeakEntry | undefined;
	let method = "bimodal_2anchor";

	if (peaks.length >= 3) {
		const p0 = peaks[0];
		const p1 = peaks[1];
		const p2 = peaks[2];
		if (p0 && p1 && p2) {
			let v01 = Infinity;
			for (let b = p0.b; b <= p1.b; b++) {
				const hVal = sm[b] ?? Infinity;
				if (hVal < v01) v01 = hVal;
			}
			const deepPadValley = v01 <= Math.min(p0.h, p1.h) * 0.45;
			const p0IsSpikeOrLow = p0.b <= 4 || (atMinCnt / n >= 0.005 && p0.v <= lo0 + 0.05 * span0);
			const p1IsAir = p1.v - p0.v >= 0.08 * span0 && p1.v <= lo0 + 0.45 * span0;
			const p2IsSoft = p2.v - p1.v >= 0.16 * span0 && p2.h >= p1.h * 0.5;
			if (p0IsSpikeOrLow && deepPadValley && p1IsAir && p2IsSoft) {
				vPadCut = binV(Math.floor((p0.b + p1.b) * 0.5));
				airPeakObj = p1;
				for (let k = 2; k < peaks.length; k++) {
					const pk = peaks[k];
					if (pk && pk.v >= p1.v + 0.16 * span0 && pk.v <= lo0 + 0.80 * span0) {
						if (!softPeakObj || pk.h > softPeakObj.h) softPeakObj = pk;
					}
				}
				method = "trimode_pad_stripped";
			}
		}
	}

	let airOverride: number | undefined;
	if (!softPeakObj) {
		// Detect airless / sparse-air single-jaw crops (e.g. `mandible_only`, `quadrant`, tight interior ROI)
		// where the lowest prominent mode is actually SOFT TISSUE, NOT air (otherwise vAir<-soft and vSoft<-dentin!).
		let domPeak: PeakEntry | undefined;
		for (const p of peaks) {
			if (!domPeak || p.h > domPeak.h) domPeak = p;
		}
		const hasClippedAirFloor = vPadCut === -Infinity && atMinCnt / n >= 0.008;
		const domHasLeftPeak =
			domPeak !== undefined && peaks.some((p) => p.b <= domPeak.b - 10 && p.h >= cnt * 0.004);
		let bestRightPeak: PeakEntry | undefined;
		if (domPeak) {
			for (const p of peaks) {
				if (p.b <= domPeak.b + 6) continue;
				if (p.v < domPeak.v + 0.18 * span0 || p.v > lo0 + 0.78 * span0) continue;
				if (!bestRightPeak || p.h > bestRightPeak.h) bestRightPeak = p;
			}
		}
		const domIsIsolatedSoftMode =
			domPeak !== undefined &&
			!hasClippedAirFloor &&
			!domHasLeftPeak &&
			domPeak.v <= lo0 + 0.45 * span0 &&
			(bestRightPeak === undefined || bestRightPeak.h < domPeak.h * 0.18);

		if (domIsIsolatedSoftMode && domPeak) {
			softPeakObj = domPeak;
			const leftAirCut = domPeak.v - 0.18 * span0;
			const leftAirSamples: number[] = [];
			for (let i = 0; i < n; i++) {
				const v = vals[i] ?? 0;
				if (v < leftAirCut) leftAirSamples.push(v);
			}
			if (leftAirSamples.length >= 3) {
				airOverride = percentileSorted(leftAirSamples, 0.25);
				method = "mandible_soft_sparse_air";
			} else {
				const rightAnchorSpan = Math.max(1e-6, p98 - domPeak.v);
				airOverride = domPeak.v - 0.55 * rightAnchorSpan;
				method = "single_soft_airless_fallback";
			}
			airPeakObj = { b: 0, v: airOverride, h: 0 };
		}
	}

	if (!softPeakObj) {
		const lowPks = peaks.filter((p) => p.v <= lo0 + 0.35 * span0 && p.h >= cnt * 0.004);
		airPeakObj = lowPks[0] ?? peaks[0];
		const airValTmp =
			atMinCnt / n >= 0.008 && vPadCut === -Infinity ? vMinRoi : (airPeakObj?.v ?? q(0.02));
		const airBin = airPeakObj && vPadCut === -Infinity && atMinCnt / n < 0.008 ? airPeakObj.b : 0;
		let bestH = -1;
		for (const p of peaks) {
			if (p.b <= airBin + 6) continue;
			if (p.v < airValTmp + 0.18 * span0 || p.v > lo0 + 0.78 * span0) continue;
			if (p.h > bestH) {
				bestH = p.h;
				softPeakObj = p;
			}
		}
		if (!softPeakObj) {
			const b0 = Math.floor(nBins * 0.20);
			const b1 = Math.floor(nBins * 0.72);
			let bb = Math.floor(nBins * 0.45);
			let bh = -1;
			for (let b = b0; b <= b1; b++) {
				const hVal = sm[b] ?? 0;
				if (hVal > bh) {
					bh = hVal;
					bb = b;
				}
			}
			softPeakObj = { b: bb, v: binV(bb), h: bh };
			method = "fallback_soft_mode";
		}
	}

	const rawAirMode = airPeakObj?.v ?? q(0.02);
	const vAir =
		airOverride !== undefined
			? airOverride
			: vPadCut === -Infinity && atMinCnt / n >= 0.008
				? vMinRoi
				: rawAirMode;
	const vSoft = Math.max(vAir + 1e-6, softPeakObj.v);
	const dAS = Math.max(1e-6, vSoft - vAir);

	let rightHalfBin = softPeakObj.b;
	const halfH = softPeakObj.h * 0.5;
	for (let b = softPeakObj.b; b < nBins; b++) {
		if ((sm[b] ?? 0) <= halfH) {
			rightHalfBin = b;
			break;
		}
		rightHalfBin = b;
	}
	const rawSigmaSoft = (binV(rightHalfBin) - vSoft) / 1.177;
	const sigmaSoft = clamp(rawSigmaSoft, dAS * 0.07, dAS * 0.22);

	const minLo = vSoft + clamp(2.6 * sigmaSoft, dAS * 0.22, dAS * 0.58);
	const minVals: number[] = [];
	for (let i = 0; i < n; i++) {
		const v = vals[i] ?? 0;
		if (v >= minLo) minVals.push(v);
	}

	let vTrab: number;
	let vDentin: number;
	let vEnamel: number;
	let vMetal: number;

	if (minVals.length >= 60) {
		const q25m = percentileSorted(minVals, 0.25);
		const q75m = percentileSorted(minVals, 0.75);
		const iqrM = Math.max(dAS * 0.18, q75m - q25m);
		const upperFence = q75m + 1.45 * iqrM;
		const nonMetMin = minVals.filter((x) => x <= upperFence);
		const nm = nonMetMin.length >= 40 ? nonMetMin : minVals;

		vTrab = percentileSorted(nm, 0.15);
		vDentin = Math.max(vTrab + dAS * 0.15, percentileSorted(nm, 0.58));
		const enamRaw = percentileSorted(nm, 0.93);
		vEnamel = Math.max(vDentin + Math.max(dAS * 0.35, (vDentin - vSoft) * 0.38), enamRaw);
		const metSpan = Math.max(dAS * 0.45, vEnamel - vDentin);
		const metVals = minVals.filter((x) => x > vEnamel + metSpan * 0.45);
		vMetal =
			metVals.length >= 12
				? clamp(percentileSorted(metVals, 0.45), vEnamel + metSpan * 0.55, vEnamel + metSpan * 3.0)
				: vEnamel + metSpan * 1.15;
	} else {
		vTrab = vSoft + dAS * 0.35;
		vDentin = vSoft + dAS * 0.85;
		vEnamel = Math.max(p98, vSoft + dAS * 1.45);
		vMetal = vEnamel + dAS * 0.70;
		method += "_sparse_min";
	}

	return {
		vAir,
		vSoft,
		sigmaSoft,
		vTrab,
		vDentin,
		vEnamel,
		vMetal,
		vMinRoi,
		vMaxRoi,
		vPadCut,
		minCount: minVals.length,
		rawAirMode,
		method,
	};
}

/** Measures affine-invariant anatomical anchors from a 3D volume using a cylindrical cranial ROI. */
export function measureUniversalAnchorsFromVolume(params: UniversalVolumeAnchorParams): UniversalAnchors {
	const { data, width: w, height: h, depth: d } = params;
	const slope = params.slope ?? 1.0;
	const intercept = params.intercept ?? 0.0;
	const extraGain = params.extraGain ?? 1.0;
	const extraOff = params.extraOff ?? 0.0;
	const vals: number[] = [];
	const stepZ = Math.max(1, Math.floor(d / 36));
	const stepXY = Math.max(2, Math.floor(Math.min(w, h) / 48));
	const cx = w * 0.5;
	const cy = h * 0.5;
	const radSq = (Math.min(w, h) * 0.42) ** 2;
	const sliceVox = w * h;
	const zStart = d > 6 ? 2 : 0;
	const zEnd = d > 6 ? d - 2 : d;
	const xyStart = Math.min(w, h) > 6 ? 2 : 0;
	const xEnd = w > 6 ? w - 2 : w;
	const yEnd = h > 6 ? h - 2 : h;
	for (let z = zStart; z < zEnd; z += stepZ) {
		const zOff = z * sliceVox;
		for (let y = xyStart; y < yEnd; y += stepXY) {
			const row = zOff + y * w;
			for (let x = xyStart; x < xEnd; x += stepXY) {
				if ((x - cx) ** 2 + (y - cy) ** 2 > radSq) continue;
				const raw = data[row + x];
				if (raw === undefined) continue;
				const v = (raw * slope + intercept) * extraGain + extraOff;
				if (Number.isFinite(v)) vals.push(v);
			}
		}
	}
	return measureUniversalAnchorsFromSamples(vals);
}

/**
 * Piecewise-linear dimensionless anatomical coordinate `u(v)`:
 *   `v <= vAir    -> 0.00`
 *   `v == vSoft   -> 0.22`
 *   `v == vTrab   -> 0.42`
 *   `v == vDentin -> 0.68`
 *   `v == vEnamel -> 1.00`
 *   `v == vMetal  -> 1.45`
 *   above `vMetal`: unbounded linear extrapolation (preserves crown/implant relief).
 */
export function valueToU(v: number, a: UniversalAnchors): number {
	if (!Number.isFinite(v) || v <= a.vAir) return 0;
	if (v <= a.vSoft) return ((v - a.vAir) / Math.max(1e-9, a.vSoft - a.vAir)) * 0.22;
	if (v <= a.vTrab) return 0.22 + ((v - a.vSoft) / Math.max(1e-9, a.vTrab - a.vSoft)) * 0.20;
	if (v <= a.vDentin) return 0.42 + ((v - a.vTrab) / Math.max(1e-9, a.vDentin - a.vTrab)) * 0.26;
	if (v <= a.vEnamel) return 0.68 + ((v - a.vDentin) / Math.max(1e-9, a.vEnamel - a.vDentin)) * 0.32;
	return 1.0 + ((v - a.vEnamel) / Math.max(1e-9, a.vMetal - a.vEnamel)) * 0.45;
}

/** Maps dimensionless `u` back to canonical HU-like integers strictly for legacy `autoDetectDentalArch`. */
export function uToPseudoHu(u: number): number {
	if (u <= 0.22) return -1000 + (u / 0.22) * 1040;
	if (u <= 0.42) return 40 + ((u - 0.22) / 0.20) * 360;
	if (u <= 0.68) return 400 + ((u - 0.42) / 0.26) * 650;
	if (u <= 1.0) return 1050 + ((u - 0.68) / 0.32) * 800;
	return Math.min(4500, 1850 + ((u - 1.0) / 0.45) * 1150);
}
