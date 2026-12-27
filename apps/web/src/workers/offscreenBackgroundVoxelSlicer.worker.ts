/// <reference lib="webworker" />
/**
 * offscreenBackgroundVoxelSlicer.worker.ts
 * Background cross-section slicer (4/6/9/12/16 slices @ 1|1.5|2mm step) within <=64 MB RAM budget.
 * Generates ImplantSlicerCollageV2 without touching active UI viewports.
 */

import {
	computeCrossSection,
	type VolumeSamplingData,
} from "@dental/shared";
import type {
	BackgroundSlicerSliceCount,
	BackgroundSlicerSliceItem,
	BackgroundSlicerStepMm,
} from "@dental/shared/radiology";
import {
	encodeRgbaToBase64Png,
	renderPanelsCollageRgba,
	type CollagePanelInput,
} from "../components/radiology/scout/cbctCollagePngEncoder";

declare const self: DedicatedWorkerGlobalScope;
const workerScope: DedicatedWorkerGlobalScope | null =
	typeof self !== "undefined" ? self : null;

export interface BackgroundSlicerWorkerRequest {
	readonly jobId: string;
	readonly toothFdi: number;
	readonly jaw: "maxilla" | "mandible";
	readonly sliceCount: BackgroundSlicerSliceCount;
	readonly stepMm: BackgroundSlicerStepMm;
	readonly targetArcDistMm: number;
	readonly controlPoints: ReadonlyArray<{ readonly x: number; readonly y: number }>;
	readonly dimensions: readonly [number, number, number];
	readonly originMm: readonly [number, number, number];
	readonly spacingMm: readonly [number, number, number];
	readonly roiZStartIdx: number;
	readonly roiData: Int16Array;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly isLowSpec: boolean;
}

export interface BackgroundSlicerWorkerResponse {
	readonly jobId: string;
	readonly success: boolean;
	readonly collageImageBase64?: string;
	readonly slices?: readonly BackgroundSlicerSliceItem[];
	readonly error?: string;
}

const MAX_ROI_BYTES = 64 * 1024 * 1024;

function huSliceToRgbaAndMetrics(
	pixels: Int16Array | Float32Array,
	width: number,
	height: number,
	hSpacingMm: number,
	vSpacingMm: number,
	windowWidth: number,
	windowLevel: number,
): {
	rgba: Uint8ClampedArray;
	meanBoneHu: number | null;
	w2Mm: number | null;
	w4Mm: number | null;
	w6Mm: number | null;
	availableHeightMm: number | null;
} {
	const rgba = new Uint8ClampedArray(width * height * 4);
	const low = windowLevel - windowWidth / 2;
	const invW = 255 / Math.max(1, windowWidth);
	let boneSum = 0;
	let boneCount = 0;

	for (let i = 0; i < width * height; i++) {
		const hu = pixels[i] ?? -1024;
		if (hu >= 260 && hu <= 2600) {
			boneSum += hu;
			boneCount++;
		}
		const v = Math.max(0, Math.min(255, Math.round((hu - low) * invW)));
		const o = i * 4;
		rgba[o] = v;
		rgba[o + 1] = v;
		rgba[o + 2] = v;
		rgba[o + 3] = 255;
	}

	// Quick ridge width scan at 2, 4, 6 mm below crest
	let crestRow = -1;
	for (let r = 2; r < height - 4; r++) {
		let rowBone = 0;
		for (let c = Math.floor(width * 0.2); c < Math.floor(width * 0.8); c++) {
			const hu = pixels[r * width + c] ?? -1024;
			if (hu >= 300) rowBone++;
		}
		if (rowBone * hSpacingMm >= 2.0) {
			crestRow = r;
			break;
		}
	}

	const measureWidthAtDepth = (depthMm: number): number | null => {
		if (crestRow < 0) return null;
		const r = Math.min(height - 1, Math.round(crestRow + depthMm / Math.max(0.05, vSpacingMm)));
		let minC = width;
		let maxC = -1;
		for (let c = 0; c < width; c++) {
			const hu = pixels[r * width + c] ?? -1024;
			if (hu >= 280) {
				if (c < minC) minC = c;
				if (c > maxC) maxC = c;
			}
		}
		if (maxC <= minC) return null;
		return Number(((maxC - minC + 1) * hSpacingMm).toFixed(1));
	};

	let bottomRow = crestRow;
	if (crestRow >= 0) {
		for (let r = crestRow; r < height; r++) {
			let rowBone = 0;
			for (let c = Math.floor(width * 0.25); c < Math.floor(width * 0.75); c++) {
				if ((pixels[r * width + c] ?? -1024) >= 260) rowBone++;
			}
			if (rowBone >= 2) bottomRow = r;
		}
	}

	return {
		rgba,
		meanBoneHu: boneCount > 0 ? Math.round(boneSum / boneCount) : null,
		w2Mm: measureWidthAtDepth(2),
		w4Mm: measureWidthAtDepth(4),
		w6Mm: measureWidthAtDepth(6),
		availableHeightMm:
			crestRow >= 0 && bottomRow > crestRow
				? Number(((bottomRow - crestRow) * vSpacingMm).toFixed(1))
				: null,
	};
}

export function executeBackgroundSlicerJob(
	req: BackgroundSlicerWorkerRequest,
): BackgroundSlicerWorkerResponse {
	if (req.roiData.byteLength > MAX_ROI_BYTES) {
		return {
			jobId: req.jobId,
			success: false,
			error: "ROI volume exceeds 64 MB worker budget",
		};
	}
	const [nx, ny, nz] = req.dimensions;
	const [sx, sy, sz] = req.spacingMm;
	const [ox, oy, oz] = req.originMm;
	const sliceStride = nx * ny;
	const roiDepth = Math.floor(req.roiData.length / Math.max(1, sliceStride));

	const vol: VolumeSamplingData = {
		dims: [nx, ny, nz],
		origin: [ox, oy, oz],
		invSx: 1 / Math.max(0.05, sx),
		invSy: 1 / Math.max(0.05, sy),
		invSz: 1 / Math.max(0.05, sz),
		zMin: Math.min(oz, oz + (nz - 1) * sz),
		zMax: Math.max(oz, oz + (nz - 1) * sz),
		vSpacing: Math.abs(sz),
		getVoxel: (i, j, k) => {
			const localK = k - req.roiZStartIdx;
			if (i < 0 || i >= nx || j < 0 || j >= ny || localK < 0 || localK >= roiDepth) {
				return -1024;
			}
			return req.roiData[localK * sliceStride + j * nx + i] ?? -1024;
		},
	};

	const halfCount = (req.sliceCount - 1) / 2;
	const resolution = req.isLowSpec ? 96 : 128;
	const slices: BackgroundSlicerSliceItem[] = [];
	const panels: CollagePanelInput[] = [];

	for (let s = 0; s < req.sliceCount; s++) {
		const offsetMm = Number(((s - halfCount) * req.stepMm).toFixed(2));
		const distMm = Math.max(0, req.targetArcDistMm + offsetMm);
		const cs = computeCrossSection(vol, {
			controlPoints: req.controlPoints.map((p): [number, number] => [p.x, p.y]),
			position: distMm,
			tiltDeg: 0,
			widthMm: 22,
			resolution,
		});
		if (!cs) continue;

		const stats = huSliceToRgbaAndMetrics(
			cs.pixelData,
			cs.width,
			cs.height,
			cs.horizontalSpacing,
			cs.verticalSpacing,
			req.windowWidth,
			req.windowLevel,
		);

		slices.push({
			sliceIndex: s,
			distanceAlongArchMm: Number(distMm.toFixed(1)),
			offsetFromCenterMm: offsetMm,
			nearestToothFdi: String(req.toothFdi),
			widthPx: cs.width,
			heightPx: cs.height,
			widthMm: Number((cs.width * cs.horizontalSpacing).toFixed(1)),
			heightMm: Number((cs.height * cs.verticalSpacing).toFixed(1)),
			buccalSideLabel: "B",
			lingualSideLabel: "L",
			ridgeWidthW2Mm: stats.w2Mm,
			ridgeWidthW4Mm: stats.w4Mm,
			ridgeWidthW6Mm: stats.w6Mm,
			availableHeightMm: stats.availableHeightMm,
			meanBoneHu: stats.meanBoneHu,
		});

		panels.push({
			title: `#${req.toothFdi} ${offsetMm >= 0 ? `+${offsetMm}` : offsetMm}MM`,
			rgba: stats.rgba,
			srcWidth: cs.width,
			srcHeight: cs.height,
			drawGrid: true,
			gridCols: 10,
			gridRows: 10,
			leftLabel: "B",
			rightLabel: "L",
			mmPerPx: cs.horizontalSpacing,
		});
	}

	const cols = req.sliceCount <= 4 ? 2 : req.sliceCount <= 6 ? 3 : req.sliceCount <= 12 ? 4 : 4;
	const rows = Math.max(1, Math.ceil(panels.length / cols));
	const cellPx = req.isLowSpec ? 180 : 240;
	const collageW = cols * cellPx;
	const collageH = rows * cellPx;
	const collageRgba = renderPanelsCollageRgba({
		panels,
		columns: cols,
		rows,
		targetWidthPx: collageW,
		targetHeightPx: collageH,
	});

	return {
		jobId: req.jobId,
		success: true,
		collageImageBase64: encodeRgbaToBase64Png(collageRgba, collageW, collageH),
		slices,
	};
}

if (workerScope) {
	workerScope.onmessage = (event: MessageEvent<BackgroundSlicerWorkerRequest>) => {
		try {
			const res = executeBackgroundSlicerJob(event.data);
			workerScope.postMessage(res);
		} catch (err: unknown) {
			workerScope.postMessage({
				jobId: event.data?.jobId ?? "unknown",
				success: false,
				error: err instanceof Error ? err.message : String(err),
			} satisfies BackgroundSlicerWorkerResponse);
		}
	};
}
