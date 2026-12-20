/**
 * cbctBoneMeshStl.ts — Pure TypeScript 3D Bone / Mandible Surface Mesh Extractor (Naive Surface Nets)
 * and Binary STL Encoder for dental labs and 3D printers.
 *
 * Parity with Oraxis CT `mesh.pyd` + `mandible.pyd`:
 * - Zero external dependencies, zero 256-entry lookup bloat, 4 GB RAM safe (typed arrays only).
 * - Bone isolation & dust removal via 3D 6-connected components (`keepLargestK` + `minComponentVoxels`).
 * - Smooth dual-vertex Surface Nets with linear HU threshold interpolation along cube edges
 *   and 1-voxel zero-padding for guaranteed closed watertight meshes.
 * - Strictly outward-facing triangle winding derived from solid→air edge sign (+X/+Y/+Z CCW).
 * - Adaptive downsampling (`stride = 1 | 2 | 3`) honoring `maxTriangles` (default 200 000).
 * - Standards-compliant Binary STL encoder with 80-byte PII-free header (Mandate 152-FZ),
 *   exact `84 + 50 * triCount` byte length check, and finite-float32 validation.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";

export const DEFAULT_MESH_THRESHOLD_HU = 400;
export const DEFAULT_MESH_MIN_COMPONENT_VOXELS = 8;
export const DEFAULT_MESH_KEEP_LARGEST_K = 1;
export const DEFAULT_MESH_MAX_TRIANGLES = 200_000;
export const DEFAULT_STL_HEADER_ASCII = "DENTE CRM 3D Bone Mesh (Binary STL)";
export const STL_HEADER_BYTES = 80;
export const STL_TRIANGLE_BYTES = 50;

export interface BoneMeshZRange {
	readonly minZ?: number | undefined;
	readonly maxZ?: number | undefined;
}

export interface BoneMeshExtractOptions {
	/** HU threshold classifying dense bone/teeth (default 400 HU). */
	readonly thresholdHu?: number | undefined;
	/** Optional axial slice bounds [minZ, maxZ] in original voxel indices (inclusive). */
	readonly zRange?: BoneMeshZRange | undefined;
	/** Optional downsampling stride (1, 2, or 3). Auto-selected when omitted. */
	readonly stride?: 1 | 2 | 3 | undefined;
	/** Automatically increase stride up to 3 when triangle count exceeds `maxTriangles` (default true). */
	readonly autoStride?: boolean | undefined;
	/** Hard triangle budget protecting browser/lab RAM (default 200 000). */
	readonly maxTriangles?: number | undefined;
	/** Minimum voxels for a connected bone component to survive dust removal (default 8). */
	readonly minComponentVoxels?: number | undefined;
	/** Keep only the K largest connected components (default 1 = main jaw/bone, 0/null = keep all >= min). */
	readonly keepLargestK?: number | null | undefined;
}

export interface BoneMeshBoundsMm {
	readonly minX: number;
	readonly maxX: number;
	readonly minY: number;
	readonly maxY: number;
	readonly minZ: number;
	readonly maxZ: number;
	readonly sizeX: number;
	readonly sizeY: number;
	readonly sizeZ: number;
}

export interface BoneSurfaceMesh {
	/** Flat XYZ vertex positions in physical mm: length = vertexCount * 3. */
	readonly vertices: Float32Array;
	/** Triangle vertex indices: length = triangleCount * 3. */
	readonly indices: Uint32Array;
	/** Unit outward face normals per triangle: length = triangleCount * 3. */
	readonly faceNormals: Float32Array;
	readonly vertexCount: number;
	readonly triangleCount: number;
	readonly strideUsed: 1 | 2 | 3;
	readonly thresholdHu: number;
	readonly keptVoxelCount: number;
	readonly removedVoxelCount: number;
	readonly totalComponents: number;
	readonly keptComponents: number;
	readonly boundsMm: BoneMeshBoundsMm;
	/** Signed mesh volume in mm³ (positive for properly outward-oriented closed meshes). */
	readonly volumeMm3: number;
}

export interface BoneMeshExtractSuccess {
	readonly ok: true;
	readonly mesh: BoneSurfaceMesh;
	readonly durationMs: number;
}

export interface BoneMeshExtractFailure {
	readonly ok: false;
	readonly code:
		| "INVALID_VOLUME"
		| "INVALID_Z_RANGE"
		| "NO_SURFACE_VOXELS"
		| "TRIANGLE_BUDGET_EXCEEDED";
	readonly messageRu: string;
}

export type BoneMeshExtractResult = BoneMeshExtractSuccess | BoneMeshExtractFailure;

export interface BinaryStlEncodeSuccess {
	readonly ok: true;
	readonly buffer: ArrayBuffer;
	readonly byteLength: number;
	readonly triangleCount: number;
	readonly headerAscii: string;
}

export interface BinaryStlEncodeFailure {
	readonly ok: false;
	readonly code: "EMPTY_MESH" | "NON_FINITE_COORDINATE" | "INVALID_MESH_BUFFER" | "SIZE_MISMATCH";
	readonly messageRu: string;
}

export type BinaryStlEncodeResult = BinaryStlEncodeSuccess | BinaryStlEncodeFailure;

// 8 corners of unit cube: bit 0 = x, bit 1 = y, bit 2 = z
const CUBE_CORNERS: readonly (readonly [0 | 1, 0 | 1, 0 | 1])[] = [
	[0, 0, 0],
	[1, 0, 0],
	[0, 1, 0],
	[1, 1, 0],
	[0, 0, 1],
	[1, 0, 1],
	[0, 1, 1],
	[1, 1, 1],
];

// 12 edges of unit cube as corner-index pairs
const CUBE_EDGES: readonly (readonly [number, number])[] = [
	[0, 1], [2, 3], [4, 5], [6, 7], // X edges
	[0, 2], [1, 3], [4, 6], [5, 7], // Y edges
	[0, 4], [1, 5], [2, 6], [3, 7], // Z edges
];

function nowMs(): number {
	return typeof performance !== "undefined" && typeof performance.now === "function"
		? performance.now()
		: Date.now();
}

function isValidVolume(volume: CbctVoxelVolume | null | undefined): volume is CbctVoxelVolume & { data: Int16Array } {
	if (!volume || volume.isDisposed || !(volume.data instanceof Int16Array)) {
		return false;
	}
	const { width, height, depth } = volume.dimensions;
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		!Number.isInteger(depth) ||
		width <= 0 ||
		height <= 0 ||
		depth <= 0
	) {
		return false;
	}
	const expected = width * height * depth;
	if (!Number.isSafeInteger(expected) || volume.data.length < expected) {
		return false;
	}
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	return Number.isFinite(sx) && sx > 0 && Number.isFinite(sy) && sy > 0 && Number.isFinite(sz) && sz > 0;
}

interface ComponentFilterSummary {
	readonly keptVoxels: number;
	readonly removedVoxels: number;
	readonly totalComponents: number;
	readonly keptComponents: number;
}

/**
 * In-place 3D 6-connected component filter removing small floating dust specks.
 * Uses compact typed arrays (`Int32Array` label & BFS queue) — safe on 4 GB RAM.
 */
function filterConnectedComponents(
	mask: Uint8Array,
	nx: number,
	ny: number,
	nz: number,
	minComponentVoxels: number,
	keepLargestK: number | null,
): ComponentFilterSummary {
	const total = nx * ny * nz;
	const strideZ = nx * ny;
	const labels = new Int32Array(total);
	const queue = new Int32Array(Math.max(64, Math.min(total, 65_536)));
	const sizes: number[] = [0]; // 1-based component id -> voxel count
	let nextLabel = 1;

	// Growable queue helper for very large jaw components
	let activeQueue = queue;
	const ensureQueueCapacity = (needed: number): void => {
		if (needed <= activeQueue.length) return;
		const nextSize = Math.min(total, Math.max(needed, activeQueue.length * 2));
		const grown = new Int32Array(nextSize);
		grown.set(activeQueue);
		activeQueue = grown;
	};

	for (let idx = 0; idx < total; idx++) {
		if (mask[idx] !== 1 || labels[idx] !== 0) continue;

		const label = nextLabel++;
		let head = 0;
		let tail = 0;
		labels[idx] = label;
		activeQueue[tail++] = idx;

		while (head < tail) {
			const cur = activeQueue[head++] ?? 0;
			const z = Math.floor(cur / strideZ);
			const rem = cur - z * strideZ;
			const y = Math.floor(rem / nx);
			const x = rem - y * nx;

			if (x > 0) {
				const nb = cur - 1;
				if (mask[nb] === 1 && labels[nb] === 0) {
					labels[nb] = label;
					ensureQueueCapacity(tail + 1);
					activeQueue[tail++] = nb;
				}
			}
			if (x + 1 < nx) {
				const nb = cur + 1;
				if (mask[nb] === 1 && labels[nb] === 0) {
					labels[nb] = label;
					ensureQueueCapacity(tail + 1);
					activeQueue[tail++] = nb;
				}
			}
			if (y > 0) {
				const nb = cur - nx;
				if (mask[nb] === 1 && labels[nb] === 0) {
					labels[nb] = label;
					ensureQueueCapacity(tail + 1);
					activeQueue[tail++] = nb;
				}
			}
			if (y + 1 < ny) {
				const nb = cur + nx;
				if (mask[nb] === 1 && labels[nb] === 0) {
					labels[nb] = label;
					ensureQueueCapacity(tail + 1);
					activeQueue[tail++] = nb;
				}
			}
			if (z > 0) {
				const nb = cur - strideZ;
				if (mask[nb] === 1 && labels[nb] === 0) {
					labels[nb] = label;
					ensureQueueCapacity(tail + 1);
					activeQueue[tail++] = nb;
				}
			}
			if (z + 1 < nz) {
				const nb = cur + strideZ;
				if (mask[nb] === 1 && labels[nb] === 0) {
					labels[nb] = label;
					ensureQueueCapacity(tail + 1);
					activeQueue[tail++] = nb;
				}
			}
		}

		sizes.push(tail);
	}

	const totalComponents = nextLabel - 1;
	if (totalComponents === 0) {
		return { keptVoxels: 0, removedVoxels: 0, totalComponents: 0, keptComponents: 0 };
	}

	const candidates: Array<{ id: number; size: number }> = [];
	for (let id = 1; id <= totalComponents; id++) {
		const size = sizes[id] ?? 0;
		if (size >= minComponentVoxels) {
			candidates.push({ id, size });
		}
	}
	candidates.sort((a, b) => b.size - a.size);

	const selected =
		keepLargestK !== null && keepLargestK > 0
			? candidates.slice(0, keepLargestK)
			: candidates;

	const keepFlags = new Uint8Array(totalComponents + 1);
	for (const comp of selected) {
		keepFlags[comp.id] = 1;
	}

	let keptVoxels = 0;
	let removedVoxels = 0;
	for (let idx = 0; idx < total; idx++) {
		if (mask[idx] !== 1) continue;
		const lbl = labels[idx] ?? 0;
		if (keepFlags[lbl] === 1) {
			keptVoxels++;
		} else {
			mask[idx] = 0;
			removedVoxels++;
		}
	}

	return {
		keptVoxels,
		removedVoxels,
		totalComponents,
		keptComponents: selected.length,
	};
}

function buildSurfaceNetsMeshForStride(
	volume: CbctVoxelVolume & { data: Int16Array },
	thresholdHu: number,
	zStart: number,
	zEnd: number,
	stride: 1 | 2 | 3,
	minComponentVoxels: number,
	keepLargestK: number | null,
	maxTriangles: number,
):
	| { readonly status: "ok"; readonly mesh: BoneSurfaceMesh }
	| { readonly status: "empty" }
	| { readonly status: "budget_exceeded" } {
	const { width: origW, height: origH } = volume.dimensions;
	const origSliceStride = origW * origH;
	const subW = Math.ceil(origW / stride);
	const subH = Math.ceil(origH / stride);
	const subZLen = zEnd - zStart + 1;
	const subD = Math.ceil(subZLen / stride);

	// 1-voxel zero padding on every face guarantees watertight closed meshes
	const nx = subW + 2;
	const ny = subH + 2;
	const nz = subD + 2;
	const padSliceStride = nx * ny;
	const totalPadded = padSliceStride * nz;

	const mask = new Uint8Array(totalPadded);
	const huField = new Int16Array(totalPadded);
	huField.fill(-1024);

	let rawSolidCount = 0;
	const src = volume.data;
	for (let sz = 0; sz < subD; sz++) {
		const oz = zStart + sz * stride;
		const srcZOff = oz * origSliceStride;
		const dstZOff = (sz + 1) * padSliceStride;
		for (let sy = 0; sy < subH; sy++) {
			const oy = sy * stride;
			const srcYOff = srcZOff + oy * origW;
			const dstYOff = dstZOff + (sy + 1) * nx;
			for (let sx = 0; sx < subW; sx++) {
				const ox = sx * stride;
				const hu = src[srcYOff + ox] ?? -1024;
				const dstIdx = dstYOff + (sx + 1);
				huField[dstIdx] = hu;
				if (hu >= thresholdHu) {
					mask[dstIdx] = 1;
					rawSolidCount++;
				}
			}
		}
	}

	if (rawSolidCount === 0) {
		return { status: "empty" };
	}

	const scaledMinComponent =
		stride === 1
			? minComponentVoxels
			: Math.max(1, Math.round(minComponentVoxels / (stride * stride * stride)));

	const filterInfo = filterConnectedComponents(
		mask,
		nx,
		ny,
		nz,
		scaledMinComponent,
		keepLargestK,
	);
	if (filterInfo.keptVoxels === 0) {
		return { status: "empty" };
	}

	const oxMm = Number.isFinite(volume.originMm.x) ? volume.originMm.x : 0;
	const oyMm = Number.isFinite(volume.originMm.y) ? volume.originMm.y : 0;
	const ozMm = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	const stepX = volume.spacingMm.x * stride;
	const stepY = volume.spacingMm.y * stride;
	const stepZ = volume.spacingMm.z * stride;
	const baseZMm = ozMm + zStart * volume.spacingMm.z;

	// Step 1: Dual vertex per surface cell
	const cellVertexIdx = new Int32Array(totalPadded);
	cellVertexIdx.fill(-1);
	const vertexCoords: number[] = [];

	const cornerMask = new Uint8Array(8);
	const cornerHu = new Int16Array(8);

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;

	for (let z = 0; z < nz - 1; z++) {
		const zOff = z * padSliceStride;
		for (let y = 0; y < ny - 1; y++) {
			const yOff = zOff + y * nx;
			for (let x = 0; x < nx - 1; x++) {
				let solidCount = 0;
				for (let c = 0; c < 8; c++) {
					const offset = CUBE_CORNERS[c] ?? [0, 0, 0];
					const cIdx = (z + offset[2]) * padSliceStride + (y + offset[1]) * nx + (x + offset[0]);
					const m = mask[cIdx] ?? 0;
					cornerMask[c] = m;
					cornerHu[c] = huField[cIdx] ?? -1024;
					solidCount += m;
				}
				if (solidCount === 0 || solidCount === 8) continue;

				let sumX = 0;
				let sumY = 0;
				let sumZ = 0;
				let crossings = 0;

				for (let e = 0; e < 12; e++) {
					const edge = CUBE_EDGES[e] ?? [0, 1];
					const a = edge[0];
					const b = edge[1];
					if ((cornerMask[a] ?? 0) === (cornerMask[b] ?? 0)) continue;

					const hA = cornerHu[a] ?? -1024;
					const hB = cornerHu[b] ?? -1024;
					const denom = hB - hA;
					const tRaw = Math.abs(denom) > 1e-6 ? (thresholdHu - hA) / denom : 0.5;
					const t = Math.max(0.05, Math.min(0.95, tRaw));

					const cA = CUBE_CORNERS[a] ?? [0, 0, 0];
					const cB = CUBE_CORNERS[b] ?? [0, 0, 0];
					sumX += cA[0] + (cB[0] - cA[0]) * t;
					sumY += cA[1] + (cB[1] - cA[1]) * t;
					sumZ += cA[2] + (cB[2] - cA[2]) * t;
					crossings++;
				}

				if (crossings === 0) continue;

				const localX = x + sumX / crossings;
				const localY = y + sumY / crossings;
				const localZ = z + sumZ / crossings;

				const wx = oxMm + (localX - 1) * stepX;
				const wy = oyMm + (localY - 1) * stepY;
				const wz = baseZMm + (localZ - 1) * stepZ;

				const vIdx = vertexCoords.length / 3;
				cellVertexIdx[yOff + x] = vIdx;
				vertexCoords.push(wx, wy, wz);

				if (wx < minX) minX = wx;
				if (wx > maxX) maxX = wx;
				if (wy < minY) minY = wy;
				if (wy > maxY) maxY = wy;
				if (wz < minZ) minZ = wz;
				if (wz > maxZ) maxZ = wz;
			}
		}
	}

	const vertexCount = vertexCoords.length / 3;
	if (vertexCount < 3) {
		return { status: "empty" };
	}

	// Step 2: Emit outward-oriented quads across every sign-changing interior edge
	const triIndices: number[] = [];
	const faceNormalsList: number[] = [];
	let signedVolume6 = 0;

	const emitTriangle = (i0: number, i1: number, i2: number): boolean => {
		if (i0 < 0 || i1 < 0 || i2 < 0) return true;
		const v0x = vertexCoords[i0 * 3] ?? 0;
		const v0y = vertexCoords[i0 * 3 + 1] ?? 0;
		const v0z = vertexCoords[i0 * 3 + 2] ?? 0;
		const v1x = vertexCoords[i1 * 3] ?? 0;
		const v1y = vertexCoords[i1 * 3 + 1] ?? 0;
		const v1z = vertexCoords[i1 * 3 + 2] ?? 0;
		const v2x = vertexCoords[i2 * 3] ?? 0;
		const v2y = vertexCoords[i2 * 3 + 1] ?? 0;
		const v2z = vertexCoords[i2 * 3 + 2] ?? 0;

		const e1x = v1x - v0x;
		const e1y = v1y - v0y;
		const e1z = v1z - v0z;
		const e2x = v2x - v0x;
		const e2y = v2y - v0y;
		const e2z = v2z - v0z;

		const nxVal = e1y * e2z - e1z * e2y;
		const nyVal = e1z * e2x - e1x * e2z;
		const nzVal = e1x * e2y - e1y * e2x;
		const len = Math.hypot(nxVal, nyVal, nzVal);
		if (len < 1e-9) return true; // skip degenerate sliver

		if (triIndices.length / 3 + 1 > maxTriangles) {
			return false;
		}

		triIndices.push(i0, i1, i2);
		faceNormalsList.push(nxVal / len, nyVal / len, nzVal / len);

		// Signed tetrahedron volume contribution relative to origin: v0 · (v1 × v2)
		const cx = v1y * v2z - v1z * v2y;
		const cy = v1z * v2x - v1x * v2z;
		const cz = v1x * v2y - v1y * v2x;
		signedVolume6 += v0x * cx + v0y * cy + v0z * cz;
		return true;
	};

	const emitQuad = (i0: number, i1: number, i2: number, i3: number, flip: boolean): boolean => {
		if (!flip) {
			return emitTriangle(i0, i1, i2) && emitTriangle(i0, i2, i3);
		}
		return emitTriangle(i0, i2, i1) && emitTriangle(i0, i3, i2);
	};

	// X-aligned edges
	for (let z = 1; z < nz - 1; z++) {
		const zOff = z * padSliceStride;
		for (let y = 1; y < ny - 1; y++) {
			const yOff = zOff + y * nx;
			for (let x = 0; x < nx - 1; x++) {
				const m0 = mask[yOff + x] ?? 0;
				const m1 = mask[yOff + x + 1] ?? 0;
				if (m0 === m1) continue;
				const c0 = cellVertexIdx[(z - 1) * padSliceStride + (y - 1) * nx + x] ?? -1;
				const c1 = cellVertexIdx[(z - 1) * padSliceStride + y * nx + x] ?? -1;
				const c2 = cellVertexIdx[zOff + y * nx + x] ?? -1;
				const c3 = cellVertexIdx[zOff + (y - 1) * nx + x] ?? -1;
				if (!emitQuad(c0, c1, c2, c3, m0 === 0)) {
					return { status: "budget_exceeded" };
				}
			}
		}
	}

	// Y-aligned edges
	for (let z = 1; z < nz - 1; z++) {
		const zOff = z * padSliceStride;
		for (let y = 0; y < ny - 1; y++) {
			const yOff = zOff + y * nx;
			for (let x = 1; x < nx - 1; x++) {
				const m0 = mask[yOff + x] ?? 0;
				const m1 = mask[yOff + nx + x] ?? 0;
				if (m0 === m1) continue;
				const c0 = cellVertexIdx[(z - 1) * padSliceStride + y * nx + (x - 1)] ?? -1;
				const c1 = cellVertexIdx[zOff + y * nx + (x - 1)] ?? -1;
				const c2 = cellVertexIdx[zOff + y * nx + x] ?? -1;
				const c3 = cellVertexIdx[(z - 1) * padSliceStride + y * nx + x] ?? -1;
				if (!emitQuad(c0, c1, c2, c3, m0 === 0)) {
					return { status: "budget_exceeded" };
				}
			}
		}
	}

	// Z-aligned edges
	for (let z = 0; z < nz - 1; z++) {
		const zOff = z * padSliceStride;
		for (let y = 1; y < ny - 1; y++) {
			const yOff = zOff + y * nx;
			for (let x = 1; x < nx - 1; x++) {
				const m0 = mask[yOff + x] ?? 0;
				const m1 = mask[yOff + padSliceStride + x] ?? 0;
				if (m0 === m1) continue;
				const c0 = cellVertexIdx[zOff + (y - 1) * nx + (x - 1)] ?? -1;
				const c1 = cellVertexIdx[zOff + (y - 1) * nx + x] ?? -1;
				const c2 = cellVertexIdx[zOff + y * nx + x] ?? -1;
				const c3 = cellVertexIdx[zOff + y * nx + (x - 1)] ?? -1;
				if (!emitQuad(c0, c1, c2, c3, m0 === 0)) {
					return { status: "budget_exceeded" };
				}
			}
		}
	}

	const triangleCount = triIndices.length / 3;
	if (triangleCount === 0) {
		return { status: "empty" };
	}

	return {
		status: "ok",
		mesh: {
			vertices: new Float32Array(vertexCoords),
			indices: new Uint32Array(triIndices),
			faceNormals: new Float32Array(faceNormalsList),
			vertexCount,
			triangleCount,
			strideUsed: stride,
			thresholdHu,
			keptVoxelCount: filterInfo.keptVoxels,
			removedVoxelCount: filterInfo.removedVoxels,
			totalComponents: filterInfo.totalComponents,
			keptComponents: filterInfo.keptComponents,
			boundsMm: {
				minX,
				maxX,
				minY,
				maxY,
				minZ,
				maxZ,
				sizeX: maxX - minX,
				sizeY: maxY - minY,
				sizeZ: maxZ - minZ,
			},
			volumeMm3: signedVolume6 / 6,
		},
	};
}

/**
 * Extracts a smooth, watertight, outward-oriented 3D bone mesh from an `Int16Array` CBCT volume
 * with connected-component dust filtering and automatic stride selection under `maxTriangles`.
 */
export function extractBoneSurfaceMesh(
	volume: CbctVoxelVolume | null | undefined,
	options?: BoneMeshExtractOptions,
): BoneMeshExtractResult {
	const t0 = nowMs();
	if (!isValidVolume(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Объём КТ не загружен или был выгружен из памяти.",
		};
	}

	const { depth } = volume.dimensions;
	const zStart = options?.zRange?.minZ !== undefined ? Math.max(0, Math.floor(options.zRange.minZ)) : 0;
	const zEnd = options?.zRange?.maxZ !== undefined ? Math.min(depth - 1, Math.floor(options.zRange.maxZ)) : depth - 1;
	if (zStart > zEnd || zStart >= depth || zEnd < 0) {
		return {
			ok: false,
			code: "INVALID_Z_RANGE",
			messageRu: "Выбранный диапазон срезов пуст или выходит за границы исследования.",
		};
	}

	const thresholdHu =
		options?.thresholdHu !== undefined && Number.isFinite(options.thresholdHu)
			? options.thresholdHu
			: DEFAULT_MESH_THRESHOLD_HU;
	const maxTriangles =
		options?.maxTriangles !== undefined && Number.isFinite(options.maxTriangles) && options.maxTriangles > 0
			? Math.floor(options.maxTriangles)
			: DEFAULT_MESH_MAX_TRIANGLES;
	const minComponentVoxels =
		options?.minComponentVoxels !== undefined && Number.isFinite(options.minComponentVoxels) && options.minComponentVoxels >= 1
			? Math.floor(options.minComponentVoxels)
			: DEFAULT_MESH_MIN_COMPONENT_VOXELS;
	const keepLargestK =
		options?.keepLargestK === undefined
			? DEFAULT_MESH_KEEP_LARGEST_K
			: options.keepLargestK;

	const autoStride = options?.autoStride !== false;
	const initialStride: 1 | 2 | 3 = options?.stride ?? (
		volume.dimensions.width * volume.dimensions.height * (zEnd - zStart + 1) > 12_000_000
			? 2
			: 1
	);

	const candidates: readonly (1 | 2 | 3)[] = autoStride
		? ([1, 2, 3] as const).filter((s) => s >= initialStride)
		: [initialStride];

	for (const stride of candidates) {
		const attempt = buildSurfaceNetsMeshForStride(
			volume,
			thresholdHu,
			zStart,
			zEnd,
			stride,
			minComponentVoxels,
			keepLargestK,
			maxTriangles,
		);
		if (attempt.status === "ok") {
			return {
				ok: true,
				mesh: attempt.mesh,
				durationMs: Math.max(0, nowMs() - t0),
			};
		}
		if (attempt.status === "empty") {
			return {
				ok: false,
				code: "NO_SURFACE_VOXELS",
				messageRu: "В выбранной области нет костной ткани выше заданного порога плотности.",
			};
		}
	}

	return {
		ok: false,
		code: "TRIANGLE_BUDGET_EXCEEDED",
		messageRu: "Поверхность слишком велика для выбранного лимита треугольников — сузьте диапазон срезов.",
	};
}

/**
 * Sanitizes STL header strictly to printable ASCII (<= 80 bytes, zero patient PII per 152-FZ).
 */
function buildSanitizedStlHeader(rawHeader?: string): { bytes: Uint8Array; text: string } {
	const cleaned = (rawHeader ?? DEFAULT_STL_HEADER_ASCII)
		.replace(/[^\x20-\x7e]/g, " ")
		.trim()
		.slice(0, STL_HEADER_BYTES);
	const text = cleaned.length > 0 ? cleaned : DEFAULT_STL_HEADER_ASCII;
	const bytes = new Uint8Array(STL_HEADER_BYTES);
	bytes.fill(0x20); // ASCII space padding
	for (let i = 0; i < text.length && i < STL_HEADER_BYTES; i++) {
		bytes[i] = text.charCodeAt(i);
	}
	return { bytes, text };
}

/**
 * Encodes a `BoneSurfaceMesh` into a strictly validated little-endian Binary STL `ArrayBuffer`.
 * Guarantees `byteLength === 84 + 50 * triangleCount`, zero `NaN`/`Infinity`, and PII-free 80-byte header.
 */
export function encodeMeshToBinaryStl(
	mesh: BoneSurfaceMesh,
	headerTitle?: string,
): BinaryStlEncodeResult {
	const triCount = mesh.triangleCount;
	if (!Number.isInteger(triCount) || triCount <= 0) {
		return {
			ok: false,
			code: "EMPTY_MESH",
			messageRu: "В 3D-модели нет треугольников для экспорта в STL.",
		};
	}

	if (
		mesh.indices.length < triCount * 3 ||
		mesh.faceNormals.length < triCount * 3 ||
		mesh.vertices.length < 9
	) {
		return {
			ok: false,
			code: "INVALID_MESH_BUFFER",
			messageRu: "Буферы 3D-модели повреждены или имеют недостаточную длину.",
		};
	}

	const expectedBytes = STL_HEADER_BYTES + 4 + triCount * STL_TRIANGLE_BYTES;
	const buffer = new ArrayBuffer(expectedBytes);
	const outBytes = new Uint8Array(buffer);
	const header = buildSanitizedStlHeader(headerTitle);
	outBytes.set(header.bytes, 0);

	const view = new DataView(buffer);
	view.setUint32(STL_HEADER_BYTES, triCount, true);

	const verts = mesh.vertices;
	const idxs = mesh.indices;
	const norms = mesh.faceNormals;
	let offset = STL_HEADER_BYTES + 4;

	for (let t = 0; t < triCount; t++) {
		const nx = norms[t * 3] ?? 0;
		const ny = norms[t * 3 + 1] ?? 0;
		const nz = norms[t * 3 + 2] ?? 0;

		const i0 = idxs[t * 3] ?? 0;
		const i1 = idxs[t * 3 + 1] ?? 0;
		const i2 = idxs[t * 3 + 2] ?? 0;

		const v0x = verts[i0 * 3] ?? Number.NaN;
		const v0y = verts[i0 * 3 + 1] ?? Number.NaN;
		const v0z = verts[i0 * 3 + 2] ?? Number.NaN;
		const v1x = verts[i1 * 3] ?? Number.NaN;
		const v1y = verts[i1 * 3 + 1] ?? Number.NaN;
		const v1z = verts[i1 * 3 + 2] ?? Number.NaN;
		const v2x = verts[i2 * 3] ?? Number.NaN;
		const v2y = verts[i2 * 3 + 1] ?? Number.NaN;
		const v2z = verts[i2 * 3 + 2] ?? Number.NaN;

		if (
			!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) ||
			!Number.isFinite(v0x) || !Number.isFinite(v0y) || !Number.isFinite(v0z) ||
			!Number.isFinite(v1x) || !Number.isFinite(v1y) || !Number.isFinite(v1z) ||
			!Number.isFinite(v2x) || !Number.isFinite(v2y) || !Number.isFinite(v2z)
		) {
			return {
				ok: false,
				code: "NON_FINITE_COORDINATE",
				messageRu: "Обнаружены некорректные координаты в 3D-модели при экспорте в STL.",
			};
		}

		view.setFloat32(offset, nx, true);
		view.setFloat32(offset + 4, ny, true);
		view.setFloat32(offset + 8, nz, true);

		view.setFloat32(offset + 12, v0x, true);
		view.setFloat32(offset + 16, v0y, true);
		view.setFloat32(offset + 20, v0z, true);

		view.setFloat32(offset + 24, v1x, true);
		view.setFloat32(offset + 28, v1y, true);
		view.setFloat32(offset + 32, v1z, true);

		view.setFloat32(offset + 36, v2x, true);
		view.setFloat32(offset + 40, v2y, true);
		view.setFloat32(offset + 44, v2z, true);

		view.setUint16(offset + 48, 0, true);
		offset += STL_TRIANGLE_BYTES;
	}

	if (buffer.byteLength !== expectedBytes || offset !== expectedBytes) {
		return {
			ok: false,
			code: "SIZE_MISMATCH",
			messageRu: "Несовпадение контрольного размера файла Binary STL.",
		};
	}

	return {
		ok: true,
		buffer,
		byteLength: buffer.byteLength,
		triangleCount: triCount,
		headerAscii: header.text,
	};
}
