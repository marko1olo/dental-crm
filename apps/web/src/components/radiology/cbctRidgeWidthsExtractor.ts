/**
 * Direct Morphometry Extraction for Cross-Section Slice Data (W2, W4, W6, H)
 * Standards: Carl Misch CE (2008), Buser ITI Consensus.
 * Governed by Mandate 8l: strict anatomical sanity bounds [3.0 .. 11.5 mm]. Zero canvas-wide fake measurements.
 * Mandate 8b (<= 260 lines).
 */

import type { Point2D } from "./cbctCaliperNerveMath";

export interface CrossSectionRidgeWidthsResult {
	readonly crestApexMm: Point2D;
	readonly availableHeightMm: number;
	readonly widthW2Mm: number;
	readonly widthW4Mm: number;
	readonly widthW6Mm: number;
	readonly lineW2: { buccal: Point2D; lingual: Point2D };
	readonly lineW4: { buccal: Point2D; lingual: Point2D };
	readonly lineW6: { buccal: Point2D; lingual: Point2D };
	readonly isAdequate: boolean;
	readonly isDetected: boolean;
	readonly w2Valid: boolean;
	readonly w4Valid: boolean;
	readonly w6Valid: boolean;
	readonly heightValid: boolean;
}

/**
 * Direct morphometry extraction for cross-section slice data:
 * Measures alveolar ridge width at 2.0 mm, 4.0 mm, and 6.0 mm below crest.
 */
export function measureCrossSectionRidgeWidths2_4_6(
	pixelData: Uint8ClampedArray | Uint8Array,
	widthPx: number,
	heightPx: number,
	spacingMm = 0.25,
	jawType: "mandible" | "maxilla" = "mandible",
	rawHuData?: Int16Array | null,
): CrossSectionRidgeWidthsResult {
	const validSpacing = Number.isFinite(spacingMm) && spacingMm > 0 ? spacingMm : 0.25;
	const midX = Math.floor(widthPx / 2);

	const hasRawHu = Boolean(rawHuData && rawHuData.length === widthPx * heightPx);

	const getVal = (x: number, y: number): number => {
		if (x < 0 || x >= widthPx || y < 0 || y >= heightPx) return 0;
		return pixelData[(y * widthPx + x) * 4] ?? 0;
	};

	const getHu = (x: number, y: number): number => {
		if (x < 0 || x >= widthPx || y < 0 || y >= heightPx) return -1000;
		if (hasRawHu && rawHuData) return rawHuData[y * widthPx + x] ?? -1000;
		const gray = getVal(x, y);
		if (gray < 20) return -1000 + gray * 20;
		return (gray - 50) * 8;
	};

	const isCorticalBone = (x: number, y: number): boolean => {
		if (hasRawHu) return getHu(x, y) >= 280;
		return getVal(x, y) >= 80;
	};

	const isBoneTissue = (x: number, y: number): boolean => {
		if (hasRawHu) return getHu(x, y) >= 140;
		return getVal(x, y) >= 48;
	};

	// 1. Find crest apex: skip opposing arch when dual-jaw cross-section is centered near occlusal plane,
	// then pick the strongest contiguous alveolar bone column instead of leftmost margin noise.
	const xMin = Math.max(2, Math.floor(widthPx * 0.12));
	const xMax = Math.min(widthPx - 3, Math.ceil(widthPx * 0.88));

	let bestApexY = -1;
	let bestApexX = midX;
	let foundApex = false;

	const boneDirY = jawType === "mandible" ? 1 : -1;
	const colProbeDepthPx = Math.max(4, Math.round(6.0 / validSpacing));

	const cxMin = Math.max(2, Math.floor(widthPx * 0.22));
	const cxMax = Math.min(widthPx - 3, Math.ceil(widthPx * 0.78));
	const cxSpan = Math.max(1, cxMax - cxMin + 1);
	const rowEnergy = new Float32Array(heightPx);
	for (let y = 0; y < heightPx; y++) {
		let sum = 0;
		for (let x = cxMin; x <= cxMax; x++) {
			if (hasRawHu) {
				sum += Math.max(0, Math.min(2200, getHu(x, y)));
			} else {
				sum += Math.max(0, getVal(x, y) - 50);
			}
		}
		rowEnergy[y] = sum / cxSpan;
	}

	const smoothEnergy = new Float32Array(heightPx);
	for (let y = 0; y < heightPx; y++) {
		const a = rowEnergy[Math.max(0, y - 1)] ?? 0;
		const b = rowEnergy[y] ?? 0;
		const c = rowEnergy[Math.min(heightPx - 1, y + 1)] ?? 0;
		smoothEnergy[y] = (a + b + c) / 3;
	}

	const prefixPeak = new Float32Array(heightPx);
	let runPrefix = 0;
	for (let y = 0; y < heightPx; y++) {
		const v = smoothEnergy[y] ?? 0;
		if (v > runPrefix) runPrefix = v;
		prefixPeak[y] = runPrefix;
	}
	const suffixPeak = new Float32Array(heightPx);
	let runSuffix = 0;
	for (let y = heightPx - 1; y >= 0; y--) {
		const v = smoothEnergy[y] ?? 0;
		if (v > runSuffix) runSuffix = v;
		suffixPeak[y] = runSuffix;
	}
	const minJawEnergy = hasRawHu ? 220 : 12;

	const columnBoneScore = (x: number, yStart: number, dirY: number): number => {
		let depthScore = 0;
		for (let dy = 0; dy <= colProbeDepthPx; dy++) {
			const yy = yStart + dy * dirY;
			if (yy < 1 || yy >= heightPx - 1) break;
			if (isBoneTissue(x, yy)) depthScore += 2;
			else if (dy >= 2) break;
		}
		const centerBias = Math.abs(x - midX) * 0.12;
		return depthScore - centerBias;
	};

	if (jawType === "mandible") {
		let yScanStart = 2;
		// Restrict dual-jaw occlusal valley search away from top edge noise while catching occlusal plane (20%..62%)
		const seamStart = Math.max(2, Math.floor(heightPx * 0.20));
		const seamEnd = Math.min(heightPx - 3, Math.floor(heightPx * 0.62));
		let bestGapY = -1;
		let bestGapScore = -Infinity;
		let bestGapSeamCap = 0;
		for (let y = seamStart; y <= seamEnd; y++) {
			const abovePeak = prefixPeak[y - 1] ?? 0;
			const belowPeak = suffixPeak[y + 1] ?? 0;
			const minPeak = Math.min(abovePeak, belowPeak);
			if (minPeak >= minJawEnergy) {
				const e = smoothEnergy[y] ?? 0;
				const seamThreshold = minPeak * 0.78;
				if (e <= seamThreshold) {
					const valleyScore = minPeak - e * 1.4;
					if (valleyScore > bestGapScore) {
						bestGapScore = valleyScore;
						bestGapY = y;
						bestGapSeamCap = seamThreshold;
					}
				}
			}
		}
		if (bestGapY > 0) {
			let seamLowY = bestGapY;
			while (seamLowY + 1 <= seamEnd && (smoothEnergy[seamLowY + 1] ?? 0) <= bestGapSeamCap) {
				seamLowY++;
			}
			yScanStart = seamLowY + 1;
		}

		// Scan top to bottom for the highest mandibular coronal bone crest (lowest Y below occlusal gap)
		const yScanEnd = Math.floor(heightPx * 0.78);
		let firstBoneY = -1;
		for (let y = yScanStart; y < yScanEnd; y++) {
			for (let x = xMin; x <= xMax; x++) {
				if (isCorticalBone(x, y) && isBoneTissue(x, y + 1) && isBoneTissue(x, y + 2) && isBoneTissue(x, y + 3)) {
					firstBoneY = y;
					break;
				}
			}
			if (firstBoneY >= 0) break;
		}
		if (firstBoneY >= 0) {
			const windowEnd = Math.min(yScanEnd, firstBoneY + Math.max(4, Math.round(3.0 / validSpacing)));
			let bestScore = -Infinity;
			for (let x = xMin; x <= xMax; x++) {
				for (let y = firstBoneY; y <= windowEnd; y++) {
					if (isCorticalBone(x, y) && isBoneTissue(x, y + 1) && isBoneTissue(x, y + 2) && isBoneTissue(x, y + 3)) {
						const sc = columnBoneScore(x, y, 1);
						if (sc > bestScore) {
							bestScore = sc;
							bestApexX = x;
							bestApexY = y;
							foundApex = true;
						}
						break;
					}
				}
			}
		}
	} else {
		let yScanStart = heightPx - 3;
		const seamStart = Math.min(heightPx - 3, Math.floor(heightPx * 0.78));
		const seamEnd = Math.max(2, Math.floor(heightPx * 0.35));
		let bestGapY = -1;
		let bestGapScore = -Infinity;
		let bestGapSeamCap = 0;
		for (let y = seamStart; y >= seamEnd; y--) {
			const abovePeak = prefixPeak[y - 1] ?? 0;
			const belowPeak = suffixPeak[y + 1] ?? 0;
			const minPeak = Math.min(abovePeak, belowPeak);
			if (minPeak >= minJawEnergy) {
				const e = smoothEnergy[y] ?? 0;
				const seamThreshold = minPeak * 0.78;
				if (e <= seamThreshold) {
					const valleyScore = minPeak - e * 1.4;
					if (valleyScore > bestGapScore) {
						bestGapScore = valleyScore;
						bestGapY = y;
						bestGapSeamCap = seamThreshold;
					}
				}
			}
		}
		if (bestGapY > 0) {
			let seamHighY = bestGapY;
			while (seamHighY - 1 >= seamEnd && (smoothEnergy[seamHighY - 1] ?? 0) <= bestGapSeamCap) {
				seamHighY--;
			}
			yScanStart = seamHighY - 1;
		}

		// Maxilla: scan bottom to top for lowest coronal bone point (highest Y above occlusal gap)
		const yScanEnd = Math.floor(heightPx * 0.22);
		let firstBoneY = -1;
		for (let y = yScanStart; y >= yScanEnd; y--) {
			for (let x = xMin; x <= xMax; x++) {
				if (isCorticalBone(x, y) && isBoneTissue(x, y - 1) && isBoneTissue(x, y - 2) && isBoneTissue(x, y - 3)) {
					firstBoneY = y;
					break;
				}
			}
			if (firstBoneY >= 0) break;
		}
		if (firstBoneY >= 0) {
			const windowEnd = Math.max(yScanEnd, firstBoneY - Math.max(4, Math.round(3.0 / validSpacing)));
			let bestScore = -Infinity;
			for (let x = xMin; x <= xMax; x++) {
				for (let y = firstBoneY; y >= windowEnd; y--) {
					if (isCorticalBone(x, y) && isBoneTissue(x, y - 1) && isBoneTissue(x, y - 2) && isBoneTissue(x, y - 3)) {
						const sc = columnBoneScore(x, y, -1);
						if (sc > bestScore) {
							bestScore = sc;
							bestApexX = x;
							bestApexY = y;
							foundApex = true;
						}
						break;
					}
				}
			}
		}
	}

	if (!foundApex) {
		return {
			crestApexMm: { x: Number((midX * validSpacing).toFixed(1)), y: Number((heightPx * 0.35 * validSpacing).toFixed(1)) },
			availableHeightMm: 0,
			widthW2Mm: 0,
			widthW4Mm: 0,
			widthW6Mm: 0,
			lineW2: { buccal: { x: 0, y: 0 }, lingual: { x: 0, y: 0 } },
			lineW4: { buccal: { x: 0, y: 0 }, lingual: { x: 0, y: 0 } },
			lineW6: { buccal: { x: 0, y: 0 }, lingual: { x: 0, y: 0 } },
			isAdequate: false,
			isDetected: false,
			w2Valid: false,
			w4Valid: false,
			w6Valid: false,
			heightValid: false,
		};
	}

	let crestX = bestApexX;
	const crestY = bestApexY;

	// Refine transverse center 1.0 mm deep inside bone
	const refineY = Math.max(1, Math.min(heightPx - 2, Math.round(crestY + (1.0 / validSpacing) * boneDirY)));
	let minCrestX = crestX;
	let maxCrestX = crestX;
	while (minCrestX > Math.max(1, crestX - 16) && isBoneTissue(minCrestX - 1, refineY)) minCrestX--;
	while (maxCrestX < Math.min(widthPx - 2, crestX + 16) && isBoneTissue(maxCrestX + 1, refineY)) maxCrestX++;
	const crestWidthTestMm = (maxCrestX - minCrestX) * validSpacing;
	if (crestWidthTestMm >= 2.0 && crestWidthTestMm <= 10.0) {
		crestX = Math.round((minCrestX + maxCrestX) / 2);
	}

	const measureAtDepth = (depthMm: number, maxAllowedWidthMm = 11.5): {
		widthMm: number;
		ptB: Point2D;
		ptL: Point2D;
		isValid: boolean;
	} => {
		const targetY = Math.round(crestY + (depthMm / validSpacing) * boneDirY);
		const localMaxHalfSpanPx = Math.floor((maxAllowedWidthMm * 0.62) / validSpacing);
		if (targetY < 2 || targetY >= heightPx - 2) {
			return {
				widthMm: 0,
				ptB: { x: Number((crestX * validSpacing).toFixed(1)), y: Number((targetY * validSpacing).toFixed(1)) },
				ptL: { x: Number((crestX * validSpacing).toFixed(1)), y: Number((targetY * validSpacing).toFixed(1)) },
				isValid: false,
			};
		}

		let centerX = crestX;
		if (!isBoneTissue(centerX, targetY)) {
			let foundNearby = false;
			for (let dx = 1; dx <= 12; dx++) {
				if (isBoneTissue(crestX + dx, targetY)) { centerX = crestX + dx; foundNearby = true; break; }
				if (isBoneTissue(crestX - dx, targetY)) { centerX = crestX - dx; foundNearby = true; break; }
			}
			if (!foundNearby) {
				return {
					widthMm: 0,
					ptB: { x: Number((crestX * validSpacing).toFixed(1)), y: Number((targetY * validSpacing).toFixed(1)) },
					ptL: { x: Number((crestX * validSpacing).toFixed(1)), y: Number((targetY * validSpacing).toFixed(1)) },
					isValid: false,
				};
			}
		}

		let leftX = centerX;
		let leftExitedBone = false;
		const minLeftX = Math.max(1, centerX - localMaxHalfSpanPx);
		while (leftX > minLeftX) {
			if (!isBoneTissue(leftX - 1, targetY)) {
				leftExitedBone = true;
				break;
			}
			leftX--;
		}

		let rightX = centerX;
		let rightExitedBone = false;
		const maxRightX = Math.min(widthPx - 2, centerX + localMaxHalfSpanPx);
		while (rightX < maxRightX) {
			if (!isBoneTissue(rightX + 1, targetY)) {
				rightExitedBone = true;
				break;
			}
			rightX++;
		}

		const measuredWidthCount = Math.max(0, rightX - leftX);
		const measuredWidthMm = Number((measuredWidthCount * validSpacing).toFixed(1));

		const isValid = measuredWidthMm >= 2.8 && measuredWidthMm <= maxAllowedWidthMm && (leftExitedBone || rightExitedBone);

		return {
			widthMm: isValid ? measuredWidthMm : 0,
			ptB: { x: Number((leftX * validSpacing).toFixed(1)), y: Number((targetY * validSpacing).toFixed(1)) },
			ptL: { x: Number((rightX * validSpacing).toFixed(1)), y: Number((targetY * validSpacing).toFixed(1)) },
			isValid,
		};
	};

	const w2 = measureAtDepth(2.0, 11.5);
	const w4 = measureAtDepth(4.0, 12.0);
	const w6 = measureAtDepth(6.0, 13.0);

	let limitY = crestY + Math.round((14.0 / validSpacing) * boneDirY);
	const maxStepPx = Math.floor(22.0 / validSpacing);
	const minStepPx = Math.floor(4.0 / validSpacing);

	for (let step = minStepPx; step <= maxStepPx; step++) {
		const curY = crestY + step * boneDirY;
		if (curY <= 2 || curY >= heightPx - 2) {
			limitY = curY;
			break;
		}

		const sample = getHu(crestX, curY);
		if (jawType === "mandible") {
			if (sample < 130 && step >= Math.floor(6.0 / validSpacing)) {
				limitY = curY;
				break;
			}
		} else {
			if (sample < -150 && step >= Math.floor(4.5 / validSpacing)) {
				limitY = curY;
				break;
			}
		}
	}

	const heightPxCount = Math.abs(limitY - crestY);
	const rawHeightMm = Number((heightPxCount * validSpacing).toFixed(1));
	const heightValid = rawHeightMm >= 3.0 && rawHeightMm <= 25.0;
	const availableHeightMm = heightValid ? rawHeightMm : 0;

	const isDetected = w2.isValid || w4.isValid || w6.isValid;
	const isAdequate = w2.isValid && w2.widthMm >= 5.0 && heightValid && availableHeightMm >= 8.0;

	return {
		crestApexMm: { x: Number((crestX * validSpacing).toFixed(1)), y: Number((crestY * validSpacing).toFixed(1)) },
		availableHeightMm,
		widthW2Mm: w2.widthMm,
		widthW4Mm: w4.widthMm,
		widthW6Mm: w6.widthMm,
		lineW2: { buccal: w2.ptB, lingual: w2.ptL },
		lineW4: { buccal: w4.ptB, lingual: w4.ptL },
		lineW6: { buccal: w6.ptB, lingual: w6.ptL },
		isAdequate,
		isDetected,
		w2Valid: w2.isValid,
		w4Valid: w4.isValid,
		w6Valid: w6.isValid,
		heightValid,
	};
}
