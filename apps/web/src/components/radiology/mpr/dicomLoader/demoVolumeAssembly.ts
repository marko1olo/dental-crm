import type { CbctVoxelVolume } from "../../cbctMprMath";
import { computeSliceNormalDistance } from "../../dicomSliceHeaderParser";
import {
	decodeSliceVoxels,
	parseDicomSliceHeader,
} from "../../realDicomVolumeLoader";
import type { DemoCbctManifest } from "./dicomLoaderPrimitives";

export interface DemoCenterSliceAssembly {
	readonly previewVol: CbctVoxelVolume;
	readonly voxelData: Int16Array;
	readonly sliceNormalZ: Float64Array;
	readonly sliceValidFlags: Uint8Array;
	readonly width: number;
	readonly height: number;
	readonly sliceVoxelCount: number;
	readonly totalSlices: number;
	readonly bitsStored: number;
	readonly isSigned: boolean;
	readonly slope: number;
	readonly intercept: number;
	readonly spacingX: number;
	readonly spacingY: number;
	readonly spacingZ: number;
	readonly physicalWidthMm: number;
	readonly physicalHeightMm: number;
	readonly centerZMm: number;
	readonly initialMinHU: number;
	readonly initialMaxHU: number;
	readonly initialClippedVoxels: number;
	readonly initialClippedLow: number;
	readonly initialClippedHigh: number;
	readonly initialPreClipMinHU: number;
	readonly initialPreClipMaxHU: number;
}

export interface DemoVolumeAccumulatedStats {
	readonly minHU: number;
	readonly maxHU: number;
	readonly clippedVoxelCount: number;
	readonly clippedLowCount: number;
	readonly clippedHighCount: number;
	readonly preClipMinHU: number;
	readonly preClipMaxHU: number;
}

export interface SliceSortPermutation {
	readonly sortedIndices: readonly number[];
	readonly effectiveDepth: number;
	readonly needsReorder: boolean;
}

/**
 * Allocates the single shared `Int16Array` for a demo CBCT study and decodes
 * the central slice immediately for fast initial 2D axial rendering.
 */
export function buildDemoPreviewVolumeFromCenterSlice(params: {
	readonly centerBuf: ArrayBuffer;
	readonly midIdx: number;
	readonly totalSlices: number;
	readonly currentLoadId: number;
	readonly manifest: DemoCbctManifest;
}): DemoCenterSliceAssembly {
	const { centerBuf, midIdx, totalSlices, currentLoadId, manifest } = params;
	const centerHeader = parseDicomSliceHeader(centerBuf);
	const width = centerHeader.cols;
	const height = centerHeader.rows;
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		throw new Error("Не удалось прочитать размеры среза исследования.");
	}
	if (!Number.isFinite(totalSlices) || totalSlices <= 0) {
		throw new Error("В исследовании нет пригодных срезов.");
	}

	const sliceVoxelCount = width * height;
	const totalVoxels = sliceVoxelCount * totalSlices;
	const voxelData = new Int16Array(totalVoxels).fill(-1000);
	const sliceNormalZ = new Float64Array(totalSlices).fill(Number.NaN);
	const sliceValidFlags = new Uint8Array(totalSlices);

	const isSigned = centerHeader.pixelRepresentation === 1;
	const bitsStored =
		centerHeader.bitsStored > 0 && centerHeader.bitsStored <= 16
			? centerHeader.bitsStored
			: 16;
	const slope =
		Number.isFinite(centerHeader.rescaleSlope) && centerHeader.rescaleSlope > 0
			? centerHeader.rescaleSlope
			: 1.0;
	const intercept = Number.isFinite(centerHeader.rescaleIntercept)
		? centerHeader.rescaleIntercept
		: 0.0;
	const isLinearInteger = slope === 1.0 && Math.floor(intercept) === intercept;
	const intIntercept = intercept | 0;

	const offset = centerHeader.pixelDataByteOffset;
	let rawSlice: Int16Array | Uint16Array;
	if (offset % 2 === 0 && centerBuf.byteLength >= offset + sliceVoxelCount * 2) {
		rawSlice = isSigned
			? new Int16Array(centerBuf, offset, sliceVoxelCount)
			: new Uint16Array(centerBuf, offset, sliceVoxelCount);
	} else {
		const sliceBuf = centerBuf.slice(offset, offset + sliceVoxelCount * 2);
		const validEven = sliceBuf.byteLength - (sliceBuf.byteLength % 2);
		const safeBuf =
			validEven === sliceBuf.byteLength ? sliceBuf : sliceBuf.slice(0, validEven);
		rawSlice = isSigned ? new Int16Array(safeBuf) : new Uint16Array(safeBuf);
	}

	const baseIdx = midIdx * sliceVoxelCount;
	const centerStats = decodeSliceVoxels({
		rawSlice,
		voxelData,
		baseIdx,
		sliceVoxelCount,
		width,
		height,
		bitsStored,
		isSigned,
		isLinearInteger,
		intIntercept,
		slope,
		intercept,
		hasEmbeddedOverlay: Boolean(centerHeader.hasEmbeddedOverlay),
		flipX: false,
		flipY: false,
	});
	sliceNormalZ[midIdx] = computeSliceNormalDistance(
		centerHeader.imagePositionPatient,
		centerHeader.imageOrientationPatient,
		centerHeader.sliceLocationZ,
	);
	sliceValidFlags[midIdx] = 1;

	const spacingZ =
		manifest.voxelSpacing?.[2] ??
		(centerHeader.sliceThickness > 0.01 ? centerHeader.sliceThickness : 0.25);
	const spacingX = manifest.voxelSpacing?.[0] ?? centerHeader.pixelSpacing.x;
	const spacingY = manifest.voxelSpacing?.[1] ?? centerHeader.pixelSpacing.y;
	const physicalWidthMm = width * spacingX;
	const physicalHeightMm = height * spacingY;
	const physicalDepthMm = totalSlices * spacingZ;
	const centerZMm = (midIdx - totalSlices * 0.5) * spacingZ;

	const previewVol: CbctVoxelVolume = {
		id: `cbct-demo-${currentLoadId}-preview`,
		dimensions: { width, height, depth: totalSlices },
		spacingMm: { x: spacingX, y: spacingY, z: spacingZ },
		originMm: {
			x: -physicalWidthMm * 0.5,
			y: -physicalHeightMm * 0.5,
			z: -physicalDepthMm * 0.5,
		},
		physicalSizeMm: { x: physicalWidthMm, y: physicalHeightMm, z: physicalDepthMm },
		data: voxelData,
		minHU: centerStats.minHU,
		maxHU: centerStats.maxHU,
		clippedVoxelCount: centerStats.clippedVoxelCount,
		...(centerStats.clippedVoxelCount > 0
			? {
					clippedLowCount: centerStats.clippedLowCount,
					clippedHighCount: centerStats.clippedHighCount,
					preClipMinHU: centerStats.preClipMinHU,
					preClipMaxHU: centerStats.preClipMaxHU,
				}
			: {}),
		rescaleSlope: centerHeader.rescaleSlope,
		rescaleIntercept: centerHeader.rescaleIntercept,
		bitsStored,
		bitsAllocated:
			centerHeader.bitsAllocated > 0 && centerHeader.bitsAllocated <= 32
				? centerHeader.bitsAllocated
				: undefined,
		defaultWindowWidth: 4400,
		defaultWindowLevel: 1300,
		isProgressivePreview: true,
		progressiveRevision: 0,
		loadedSliceCount: 1,
		isDisposed: false,
	};

	return {
		previewVol,
		voxelData,
		sliceNormalZ,
		sliceValidFlags,
		width,
		height,
		sliceVoxelCount,
		totalSlices,
		bitsStored,
		isSigned,
		slope,
		intercept,
		spacingX,
		spacingY,
		spacingZ,
		physicalWidthMm,
		physicalHeightMm,
		centerZMm,
		initialMinHU: centerStats.minHU,
		initialMaxHU: centerStats.maxHU,
		initialClippedVoxels: centerStats.clippedVoxelCount,
		initialClippedLow: centerStats.clippedLowCount,
		initialClippedHigh: centerStats.clippedHighCount,
		initialPreClipMinHU:
			centerStats.clippedVoxelCount > 0 ? centerStats.preClipMinHU : Infinity,
		initialPreClipMaxHU:
			centerStats.clippedVoxelCount > 0 ? centerStats.preClipMaxHU : -Infinity,
	};
}

/**
 * Builds a progressive preview update object reusing the exact same `Int16Array`
 * and `volume.id` (zero voxel buffer duplication).
 */
export function buildProgressiveDemoPatch(params: {
	readonly prev: CbctVoxelVolume;
	readonly voxelData: Int16Array;
	readonly stats: DemoVolumeAccumulatedStats;
	readonly loadedSliceCount: number;
	readonly progressiveRevision: number;
}): CbctVoxelVolume {
	const { prev, voxelData, stats, loadedSliceCount, progressiveRevision } = params;
	return {
		...prev,
		data: voxelData,
		minHU: stats.minHU,
		maxHU: stats.maxHU,
		clippedVoxelCount: stats.clippedVoxelCount,
		...(stats.clippedVoxelCount > 0
			? {
					clippedLowCount: stats.clippedLowCount,
					clippedHighCount: stats.clippedHighCount,
					preClipMinHU: Number.isFinite(stats.preClipMinHU)
						? stats.preClipMinHU
						: stats.minHU,
					preClipMaxHU: Number.isFinite(stats.preClipMaxHU)
						? stats.preClipMaxHU
						: stats.maxHU,
				}
			: {}),
		loadedSliceCount,
		progressiveRevision,
		isProgressivePreview: true,
	};
}

/**
 * Sorts valid slices Caudal->Cranial (inferior->superior) matching `realDicomSliceOrganizer`
 * so coronal, sagittal, and 3D skull views never invert Z.
 */
export function computeDemoSliceSortPermutation(
	sliceNormalZ: Float64Array,
	sliceValidFlags: Uint8Array,
	totalSlices: number,
): SliceSortPermutation {
	const validIndices: number[] = [];
	for (let i = 0; i < totalSlices; i++) {
		if (sliceValidFlags[i] === 1) validIndices.push(i);
	}
	const sortedIndices =
		validIndices.length > 0
			? [...validIndices]
			: Array.from({ length: totalSlices }, (_, i) => i);
	sortedIndices.sort((a, b) => {
		const da = sliceNormalZ[a];
		const db = sliceNormalZ[b];
		const validA = typeof da === "number" && Number.isFinite(da);
		const validB = typeof db === "number" && Number.isFinite(db);
		if (validA && validB && Math.abs(da - db) > 0.0001) return da - db;
		return a - b;
	});
	const effectiveDepth = sortedIndices.length;
	const needsReorder =
		effectiveDepth !== totalSlices ||
		sortedIndices.some((srcIdx, dstIdx) => srcIdx !== dstIdx);
	return { sortedIndices, effectiveDepth, needsReorder };
}

/**
 * Reorders slices in-place using a single-slice scratch `Int16Array` (~600 KB)
 * via cycle-swap bijection so full volume buffers are never duplicated in RAM.
 */
export function reorderVolumeSlicesInPlace(params: {
	readonly voxelData: Int16Array;
	readonly sliceVoxelCount: number;
	readonly totalSlices: number;
	readonly sortedIndices: readonly number[];
}): void {
	const { voxelData, sliceVoxelCount, totalSlices, sortedIndices } = params;
	if (sortedIndices.length === 0 || totalSlices <= 1) return;

	const validSet = new Set(sortedIndices);
	const fullPerm = [...sortedIndices];
	for (let i = 0; i < totalSlices; i++) {
		if (!validSet.has(i)) fullPerm.push(i);
	}
	const scratchSlice = new Int16Array(sliceVoxelCount);
	const visited = new Uint8Array(totalSlices);
	for (let i = 0; i < totalSlices; i++) {
		if (visited[i] === 1 || fullPerm[i] === i) {
			visited[i] = 1;
			continue;
		}
		let cur = i;
		scratchSlice.set(
			voxelData.subarray(cur * sliceVoxelCount, (cur + 1) * sliceVoxelCount),
		);
		while (true) {
			visited[cur] = 1;
			const nextSrc = fullPerm[cur] ?? cur;
			if (nextSrc === i) {
				voxelData.set(scratchSlice, cur * sliceVoxelCount);
				break;
			}
			voxelData.set(
				voxelData.subarray(nextSrc * sliceVoxelCount, (nextSrc + 1) * sliceVoxelCount),
				cur * sliceVoxelCount,
			);
			cur = nextSrc;
		}
	}
}

/**
 * Finalizes the stabilized demo volume using a zero-copy `subarray` when scout
 * slices were dropped from the end of the compacted buffer.
 */
export function buildFinalDemoVolume(params: {
	readonly assembly: DemoCenterSliceAssembly;
	readonly currentLoadId: number;
	readonly effectiveDepth: number;
	readonly stats: DemoVolumeAccumulatedStats;
}): CbctVoxelVolume {
	const { assembly, currentLoadId, effectiveDepth, stats } = params;
	const {
		previewVol,
		voxelData,
		sliceVoxelCount,
		totalSlices,
		width,
		height,
		spacingZ,
		physicalWidthMm,
		physicalHeightMm,
	} = assembly;
	const finalDepthMm = effectiveDepth * spacingZ;
	const finalData =
		effectiveDepth < totalSlices
			? voxelData.subarray(0, effectiveDepth * sliceVoxelCount)
			: voxelData;

	return {
		...previewVol,
		id: `cbct-demo-${currentLoadId}`,
		dimensions: { width, height, depth: effectiveDepth },
		originMm: {
			x: -physicalWidthMm * 0.5,
			y: -physicalHeightMm * 0.5,
			z: -finalDepthMm * 0.5,
		},
		physicalSizeMm: { x: physicalWidthMm, y: physicalHeightMm, z: finalDepthMm },
		data: finalData,
		minHU: stats.minHU,
		maxHU: stats.maxHU,
		clippedVoxelCount: stats.clippedVoxelCount,
		...(stats.clippedVoxelCount > 0
			? {
					clippedLowCount: stats.clippedLowCount,
					clippedHighCount: stats.clippedHighCount,
					preClipMinHU: Number.isFinite(stats.preClipMinHU)
						? stats.preClipMinHU
						: stats.minHU,
					preClipMaxHU: Number.isFinite(stats.preClipMaxHU)
						? stats.preClipMaxHU
						: stats.maxHU,
				}
			: {}),
		loadedSliceCount: effectiveDepth,
		progressiveRevision: undefined,
		isProgressivePreview: false,
	};
}
