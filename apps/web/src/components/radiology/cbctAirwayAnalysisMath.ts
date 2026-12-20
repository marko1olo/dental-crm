/**
 * cbctAirwayAnalysisMath.ts — Honest slice-by-slice CBCT airway cross-section & volume analysis.
 *
 * Parity with Oraxis CT `airway.pyd`:
 * - Excludes exterior ambient air connected to the axial X/Y slice borders (flood-fill from perimeter)
 *   so head-surrounding background never inflates airway volume or hides constrictions.
 * - Reports real `minAreaMm2`, `minAreaSliceZ`, `minAreaLevelMm`, `meanAreaMm2`, `totalVolumeCm3`,
 *   per-slice `profileMm2[]`, and honest boundary warnings (`touchesBoundary`).
 * - Never fabricates clinical diagnoses (e.g., OSA / sleep apnea).
 */

import type { CbctVoxelVolume } from "./cbctMprMath";

export interface AirwaySliceProfileEntry {
	readonly zIndex: number;
	readonly zMm: number;
	readonly areaMm2: number;
	readonly touchesBoundary: boolean;
}

export interface AirwayAnalysisResult {
	readonly totalVolumeCm3: number;
	readonly minAreaMm2: number;
	readonly minAreaSliceZ: number | null;
	readonly minAreaLevelMm: number | null;
	readonly meanAreaMm2: number;
	readonly profileMm2: readonly AirwaySliceProfileEntry[];
	readonly touchesBoundary: boolean;
	readonly clinicalSummary: string;
}

export interface AnalyzeAirwayOptions {
	/** Upper HU threshold for airway lumen (default -500 HU for calibrated scans). */
	readonly airwayMaxHu?: number | undefined;
	/** Lower HU threshold for airway lumen (default -1024 HU). */
	readonly airwayMinHu?: number | undefined;
	/** Optional Z-slice bounds (inclusive) for targeted pharyngeal ROI analysis. */
	readonly zStart?: number | undefined;
	readonly zEnd?: number | undefined;
}

function emptyAirwayResult(summary: string): AirwayAnalysisResult {
	return {
		totalVolumeCm3: 0,
		minAreaMm2: 0,
		minAreaSliceZ: null,
		minAreaLevelMm: null,
		meanAreaMm2: 0,
		profileMm2: [],
		touchesBoundary: false,
		clinicalSummary: summary,
	};
}

/**
 * Computes internal airway cross-sectional areas slice-by-slice along Z.
 * Exterior air touching the axial slice border (x=0, x=W-1, y=0, y=H-1) is excluded via iterative BFS flood-fill.
 */
export function analyzeAirwayVolume(
	volume: CbctVoxelVolume,
	options?: AnalyzeAirwayOptions,
): AirwayAnalysisResult {
	if (!volume || !volume.data || volume.isDisposed) {
		return emptyAirwayResult("Нет данных для анализа дыхательных путей");
	}

	const width = Math.max(0, Math.floor(volume.dimensions?.width ?? 0));
	const height = Math.max(0, Math.floor(volume.dimensions?.height ?? 0));
	const depth = Math.max(0, Math.floor(volume.dimensions?.depth ?? 0));
	if (width < 3 || height < 3 || depth < 1) {
		return emptyAirwayResult("Поле КТ слишком мало для расчёта сечений дыхательных путей");
	}

	const sp = volume.spacingMm;
	const spacingX = typeof sp?.x === "number" && Number.isFinite(sp.x) && sp.x > 0 ? sp.x : 0.3;
	const spacingY = typeof sp?.y === "number" && Number.isFinite(sp.y) && sp.y > 0 ? sp.y : 0.3;
	const spacingZ = typeof sp?.z === "number" && Number.isFinite(sp.z) && sp.z > 0 ? sp.z : 0.3;
	const originZ = typeof volume.originMm?.z === "number" && Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;

	const minHu = options?.airwayMinHu ?? -1024;
	const maxHu = options?.airwayMaxHu ?? -500;
	const sliceSize = width * height;
	const data = volume.data;

	const zStart = Math.max(0, Math.min(depth - 1, Math.floor(options?.zStart ?? 0)));
	const zEnd = Math.max(zStart, Math.min(depth - 1, Math.floor(options?.zEnd ?? depth - 1)));
	const stride = sliceSize > 160_000 ? 2 : 1;
	const subW = Math.ceil(width / stride);
	const subH = Math.ceil(height / stride);
	const subSliceSize = subW * subH;
	const pixelAreaMm2 = spacingX * stride * spacingY * stride;

	// Reusable typed buffers (zero-GC across slices)
	const isAir = new Uint8Array(subSliceSize);
	const isExterior = new Uint8Array(subSliceSize);
	const queue = new Int32Array(subSliceSize);

	const profile: AirwaySliceProfileEntry[] = [];
	let totalVolumeMm3 = 0;
	let minAreaMm2 = Number.POSITIVE_INFINITY;
	let minAreaSliceZ: number | null = null;
	let minAreaLevelMm: number | null = null;
	let areaSumMm2 = 0;
	let nonEmptySlices = 0;
	let anyBorderLeak = false;

	for (let z = zStart; z <= zEnd; z++) {
		const zOff = z * sliceSize;
		let airCount = 0;
		for (let sy = 0; sy < subH; sy++) {
			const y = Math.min(height - 1, sy * stride);
			const rowOff = zOff + y * width;
			const subRow = sy * subW;
			for (let sx = 0; sx < subW; sx++) {
				const x = Math.min(width - 1, sx * stride);
				const hu = data[rowOff + x] ?? 0;
				const air = hu >= minHu && hu <= maxHu ? 1 : 0;
				isAir[subRow + sx] = air;
				airCount += air;
			}
		}

		const zMm = Number((originZ + z * spacingZ).toFixed(2));
		if (airCount === 0) {
			profile.push({ zIndex: z, zMm, areaMm2: 0, touchesBoundary: false });
			continue;
		}

		// Flood-fill exterior air from slice perimeter (4-connected)
		isExterior.fill(0);
		let qHead = 0;
		let qTail = 0;
		const pushIfAir = (sx: number, sy: number) => {
			const idx = sy * subW + sx;
			if (isAir[idx] === 1 && isExterior[idx] === 0) {
				isExterior[idx] = 1;
				queue[qTail++] = idx;
			}
		};

		for (let sx = 0; sx < subW; sx++) {
			pushIfAir(sx, 0);
			pushIfAir(sx, subH - 1);
		}
		for (let sy = 1; sy < subH - 1; sy++) {
			pushIfAir(0, sy);
			pushIfAir(subW - 1, sy);
		}

		const borderSeedCount = qTail;
		while (qHead < qTail) {
			const idx = queue[qHead++] ?? 0;
			const sx = idx % subW;
			const sy = (idx - sx) / subW;
			if (sx > 0) pushIfAir(sx - 1, sy);
			if (sx + 1 < subW) pushIfAir(sx + 1, sy);
			if (sy > 0) pushIfAir(sx, sy - 1);
			if (sy + 1 < subH) pushIfAir(sx, sy + 1);
		}

		let internalAirPixels = 0;
		for (let i = 0; i < subSliceSize; i++) {
			if (isAir[i] === 1 && isExterior[i] === 0) {
				internalAirPixels++;
			}
		}

		const areaMm2 = Number((internalAirPixels * pixelAreaMm2).toFixed(1));
		// If every air pixel touches the border (no enclosed lumen on this slice), flag boundary exposure
		const touchesBoundary = internalAirPixels === 0 && borderSeedCount > 0;
		if (touchesBoundary) {
			anyBorderLeak = true;
		}

		profile.push({ zIndex: z, zMm, areaMm2, touchesBoundary });
		if (areaMm2 > 0) {
			totalVolumeMm3 += internalAirPixels * pixelAreaMm2 * spacingZ;
			areaSumMm2 += areaMm2;
			nonEmptySlices++;
			if (areaMm2 < minAreaMm2) {
				minAreaMm2 = areaMm2;
				minAreaSliceZ = z;
				minAreaLevelMm = zMm;
			}
		}
	}

	const totalVolumeCm3 = Number((totalVolumeMm3 / 1000).toFixed(2));
	const resolvedMinArea = nonEmptySlices > 0 && Number.isFinite(minAreaMm2) ? minAreaMm2 : 0;
	const meanAreaMm2 = nonEmptySlices > 0 ? Number((areaSumMm2 / nonEmptySlices).toFixed(1)) : 0;

	let clinicalSummary: string;
	if (nonEmptySlices === 0) {
		clinicalSummary = anyBorderLeak
			? "Воздух выходит за боковые/передние границы области — замкнутый просвет не найден"
			: "В области нет воздуха для расчёта дыхательных путей";
	} else {
		clinicalSummary =
			`Объём просвета: ${totalVolumeCm3.toFixed(2).replace(".", ",")} см³ · ` +
			`Мин. сечение: ${resolvedMinArea.toFixed(1).replace(".", ",")} мм² ` +
			`(z = ${minAreaLevelMm !== null ? minAreaLevelMm.toFixed(1).replace(".", ",") : "0,0"} мм)` +
			(anyBorderLeak ? " · Часть срезов выходит за край поля" : "");
	}

	return {
		totalVolumeCm3,
		minAreaMm2: resolvedMinArea,
		minAreaSliceZ,
		minAreaLevelMm,
		meanAreaMm2,
		profileMm2: profile,
		touchesBoundary: anyBorderLeak,
		clinicalSummary,
	};
}
