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
export const DEFAULT_TAUBIN_LAMBDA = 0.5;
export const DEFAULT_TAUBIN_MU = -0.53;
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
	/** Optional volume-preserving Taubin smoothing iterations (default 0 = disabled for full backwards compatibility). */
	readonly smoothIterations?: number | undefined;
	/** Taubin pass-1 shrink factor `a` (default 0.5). */
	readonly smoothLambda?: number | undefined;
	/** Taubin pass-2 inflation factor `b` (default -0.53). */
	readonly smoothMu?: number | undefined;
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

// Flat 12-edge endpoint corner indices (bit 0 = x, bit 1 = y, bit 2 = z)
const EDGE_A = new Uint8Array([0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3]);
const EDGE_B = new Uint8Array([1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7]);

function getMaskBit(mask: Uint8Array, idx: number): number {
	return ((mask[idx >>> 3] ?? 0) >>> (idx & 7)) & 1;
}

function setMaskBit(mask: Uint8Array, idx: number): void {
	const byteIdx = idx >>> 3;
	mask[byteIdx] = (mask[byteIdx] ?? 0) | (1 << (idx & 7));
}

function clearMaskBit(mask: Uint8Array, idx: number): void {
	const byteIdx = idx >>> 3;
	mask[byteIdx] = (mask[byteIdx] ?? 0) & ~(1 << (idx & 7));
}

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
 * Operates directly on a compact bitset mask (`Uint8Array`, 1 bit/voxel) and skips
 * `Int32Array` label allocation entirely when no filtering is needed.
 */
function filterConnectedComponents(
	mask: Uint8Array,
	nx: number,
	ny: number,
	nz: number,
	minComponentVoxels: number,
	keepLargestK: number | null,
	rawSolidCount: number,
): ComponentFilterSummary {
	const needsKeepLargest = keepLargestK !== null && keepLargestK > 0;
	if (!needsKeepLargest && minComponentVoxels <= 1) {
		return {
			keptVoxels: rawSolidCount,
			removedVoxels: 0,
			totalComponents: rawSolidCount > 0 ? 1 : 0,
			keptComponents: rawSolidCount > 0 ? 1 : 0,
		};
	}

	const total = nx * ny * nz;
	const strideZ = nx * ny;
	let labels: Int32Array | null = new Int32Array(total);
	let activeQueue: Int32Array | null = new Int32Array(Math.max(64, Math.min(total, 65_536)));
	const sizes: number[] = [0]; // 1-based component id -> voxel count
	let nextLabel = 1;

	const ensureQueueCapacity = (current: Int32Array, needed: number): Int32Array => {
		if (needed <= current.length) return current;
		const nextSize = Math.min(total, Math.max(needed, current.length * 2));
		const grown = new Int32Array(nextSize);
		grown.set(current);
		return grown;
	};

	const labelGrid = labels;
	let queue = activeQueue;
	for (let idx = 0; idx < total; idx++) {
		if ((mask[idx >>> 3] ?? 0) === 0) {
			idx |= 7;
			continue;
		}
		if (getMaskBit(mask, idx) === 0 || (labelGrid[idx] ?? 0) !== 0) continue;

		const label = nextLabel++;
		let head = 0;
		let tail = 0;
		labelGrid[idx] = label;
		queue[tail++] = idx;

		while (head < tail) {
			const cur = queue[head++] ?? 0;
			const z = (cur / strideZ) | 0;
			const rem = cur - z * strideZ;
			const y = (rem / nx) | 0;
			const x = rem - y * nx;

			if (x > 0) {
				const nb = cur - 1;
				if (getMaskBit(mask, nb) === 1 && (labelGrid[nb] ?? 0) === 0) {
					labelGrid[nb] = label;
					queue = ensureQueueCapacity(queue, tail + 1);
					queue[tail++] = nb;
				}
			}
			if (x + 1 < nx) {
				const nb = cur + 1;
				if (getMaskBit(mask, nb) === 1 && (labelGrid[nb] ?? 0) === 0) {
					labelGrid[nb] = label;
					queue = ensureQueueCapacity(queue, tail + 1);
					queue[tail++] = nb;
				}
			}
			if (y > 0) {
				const nb = cur - nx;
				if (getMaskBit(mask, nb) === 1 && (labelGrid[nb] ?? 0) === 0) {
					labelGrid[nb] = label;
					queue = ensureQueueCapacity(queue, tail + 1);
					queue[tail++] = nb;
				}
			}
			if (y + 1 < ny) {
				const nb = cur + nx;
				if (getMaskBit(mask, nb) === 1 && (labelGrid[nb] ?? 0) === 0) {
					labelGrid[nb] = label;
					queue = ensureQueueCapacity(queue, tail + 1);
					queue[tail++] = nb;
				}
			}
			if (z > 0) {
				const nb = cur - strideZ;
				if (getMaskBit(mask, nb) === 1 && (labelGrid[nb] ?? 0) === 0) {
					labelGrid[nb] = label;
					queue = ensureQueueCapacity(queue, tail + 1);
					queue[tail++] = nb;
				}
			}
			if (z + 1 < nz) {
				const nb = cur + strideZ;
				if (getMaskBit(mask, nb) === 1 && (labelGrid[nb] ?? 0) === 0) {
					labelGrid[nb] = label;
					queue = ensureQueueCapacity(queue, tail + 1);
					queue[tail++] = nb;
				}
			}
		}

		sizes.push(tail);
	}
	// Release BFS queue immediately before sorting/allocating filter tables.
	activeQueue = null;
	queue = new Int32Array(0);

	const totalComponents = nextLabel - 1;
	if (totalComponents === 0) {
		labels = null;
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

	const selected = needsKeepLargest
		? candidates.slice(0, keepLargestK)
		: candidates;

	const keepFlags = new Uint8Array(totalComponents + 1);
	for (const comp of selected) {
		keepFlags[comp.id] = 1;
	}

	let keptVoxels = 0;
	let removedVoxels = 0;
	for (let idx = 0; idx < total; idx++) {
		if ((mask[idx >>> 3] ?? 0) === 0) {
			idx |= 7;
			continue;
		}
		if (getMaskBit(mask, idx) === 0) continue;
		const lbl = labelGrid[idx] ?? 0;
		if (keepFlags[lbl] === 1) {
			keptVoxels++;
		} else {
			clearMaskBit(mask, idx);
			removedVoxels++;
		}
	}
	labels = null;
	void labels;
	void activeQueue;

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

	// Compact bitset mask (1 bit/voxel -> -87.5% vs Uint8Array) and zero huField copy (-2 B/voxel)
	const mask = new Uint8Array((totalPadded + 7) >>> 3);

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
				const hu = src[srcYOff + sx * stride] ?? -1024;
				if (hu >= thresholdHu) {
					setMaskBit(mask, dstYOff + sx + 1);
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
		rawSolidCount,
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

	// Step 1: Dual vertex per surface cell (growable typed Float32Array — zero boxed JS numbers)
	const cellVertexIdx = new Int32Array(totalPadded);
	cellVertexIdx.fill(-1);
	const initVertFloats = Math.max(1024, Math.min(262_144, filterInfo.keptVoxels)) * 3;
	let vertBuf = new Float32Array(initVertFloats);
	let vertFloatCount = 0;

	const cornerHu = new Int16Array(8);

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;

	const readPaddedHu = (px: number, py: number, pz: number): number => {
		if (px === 0 || py === 0 || pz === 0 || px > subW || py > subH || pz > subD) {
			return -1024;
		}
		const oz = zStart + (pz - 1) * stride;
		const oy = (py - 1) * stride;
		const ox = (px - 1) * stride;
		return src[oz * origSliceStride + oy * origW + ox] ?? -1024;
	};

	for (let z = 0; z < nz - 1; z++) {
		const zOff = z * padSliceStride;
		const zNextOff = zOff + padSliceStride;
		for (let y = 0; y < ny - 1; y++) {
			const yOff0 = zOff + y * nx;
			const yOff1 = yOff0 + nx;
			const yOff2 = zNextOff + y * nx;
			const yOff3 = yOff2 + nx;
			for (let x = 0; x < nx - 1; x++) {
				const m0 = getMaskBit(mask, yOff0 + x);
				const m1 = getMaskBit(mask, yOff0 + x + 1);
				const m2 = getMaskBit(mask, yOff1 + x);
				const m3 = getMaskBit(mask, yOff1 + x + 1);
				const m4 = getMaskBit(mask, yOff2 + x);
				const m5 = getMaskBit(mask, yOff2 + x + 1);
				const m6 = getMaskBit(mask, yOff3 + x);
				const m7 = getMaskBit(mask, yOff3 + x + 1);
				const solidCount = m0 + m1 + m2 + m3 + m4 + m5 + m6 + m7;
				if (solidCount === 0 || solidCount === 8) continue;

				const cornerBits =
					m0 | (m1 << 1) | (m2 << 2) | (m3 << 3) |
					(m4 << 4) | (m5 << 5) | (m6 << 6) | (m7 << 7);

				// Read HU directly from strided source volume only for surface cells (<5% of volume)
				cornerHu[0] = readPaddedHu(x, y, z);
				cornerHu[1] = readPaddedHu(x + 1, y, z);
				cornerHu[2] = readPaddedHu(x, y + 1, z);
				cornerHu[3] = readPaddedHu(x + 1, y + 1, z);
				cornerHu[4] = readPaddedHu(x, y, z + 1);
				cornerHu[5] = readPaddedHu(x + 1, y, z + 1);
				cornerHu[6] = readPaddedHu(x, y + 1, z + 1);
				cornerHu[7] = readPaddedHu(x + 1, y + 1, z + 1);

				let sumX = 0;
				let sumY = 0;
				let sumZ = 0;
				let crossings = 0;

				for (let e = 0; e < 12; e++) {
					const a = EDGE_A[e] ?? 0;
					const b = EDGE_B[e] ?? 1;
					if (((cornerBits >>> a) & 1) === ((cornerBits >>> b) & 1)) continue;

					const hA = cornerHu[a] ?? -1024;
					const hB = cornerHu[b] ?? -1024;
					const denom = hB - hA;
					const tRaw = Math.abs(denom) > 1e-6 ? (thresholdHu - hA) / denom : 0.5;
					const t = Math.max(0.05, Math.min(0.95, tRaw));

					const ax = a & 1;
					const ay = (a >>> 1) & 1;
					const az = (a >>> 2) & 1;
					const bx = b & 1;
					const by = (b >>> 1) & 1;
					const bz = (b >>> 2) & 1;
					sumX += ax + (bx - ax) * t;
					sumY += ay + (by - ay) * t;
					sumZ += az + (bz - az) * t;
					crossings++;
				}

				if (crossings === 0) continue;

				const localX = x + sumX / crossings;
				const localY = y + sumY / crossings;
				const localZ = z + sumZ / crossings;

				const wx = oxMm + (localX - 1) * stepX;
				const wy = oyMm + (localY - 1) * stepY;
				const wz = baseZMm + (localZ - 1) * stepZ;

				if (vertFloatCount + 3 > vertBuf.length) {
					const grown = new Float32Array(vertBuf.length * 2);
					grown.set(vertBuf);
					vertBuf = grown;
				}
				const vIdx = vertFloatCount / 3;
				cellVertexIdx[yOff0 + x] = vIdx;
				vertBuf[vertFloatCount] = wx;
				vertBuf[vertFloatCount + 1] = wy;
				vertBuf[vertFloatCount + 2] = wz;
				vertFloatCount += 3;

				if (wx < minX) minX = wx;
				if (wx > maxX) maxX = wx;
				if (wy < minY) minY = wy;
				if (wy > maxY) maxY = wy;
				if (wz < minZ) minZ = wz;
				if (wz > maxZ) maxZ = wz;
			}
		}
	}

	const vertexCount = vertFloatCount / 3;
	if (vertexCount < 3) {
		return { status: "empty" };
	}

	// Step 2: Emit outward-oriented quads using growable typed buffers
	const initTriCap = Math.min(maxTriangles, Math.max(512, vertexCount * 2));
	let idxBuf = new Uint32Array(initTriCap * 3);
	let normBuf = new Float32Array(initTriCap * 3);
	let triElemCount = 0;
	let signedVolume6 = 0;

	const emitTriangle = (i0: number, i1: number, i2: number): boolean => {
		if (i0 < 0 || i1 < 0 || i2 < 0) return true;
		const b0 = i0 * 3;
		const b1 = i1 * 3;
		const b2 = i2 * 3;
		const v0x = vertBuf[b0] ?? 0;
		const v0y = vertBuf[b0 + 1] ?? 0;
		const v0z = vertBuf[b0 + 2] ?? 0;
		const v1x = vertBuf[b1] ?? 0;
		const v1y = vertBuf[b1 + 1] ?? 0;
		const v1z = vertBuf[b1 + 2] ?? 0;
		const v2x = vertBuf[b2] ?? 0;
		const v2y = vertBuf[b2 + 1] ?? 0;
		const v2z = vertBuf[b2 + 2] ?? 0;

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

		if (triElemCount / 3 + 1 > maxTriangles) {
			return false;
		}

		if (triElemCount + 3 > idxBuf.length) {
			const nextLen = Math.min(maxTriangles * 3, Math.max(triElemCount + 3, idxBuf.length * 2));
			const grownIdx = new Uint32Array(nextLen);
			grownIdx.set(idxBuf);
			idxBuf = grownIdx;
			const grownNorm = new Float32Array(nextLen);
			grownNorm.set(normBuf);
			normBuf = grownNorm;
		}

		idxBuf[triElemCount] = i0;
		idxBuf[triElemCount + 1] = i1;
		idxBuf[triElemCount + 2] = i2;
		const invLen = 1 / len;
		normBuf[triElemCount] = nxVal * invLen;
		normBuf[triElemCount + 1] = nyVal * invLen;
		normBuf[triElemCount + 2] = nzVal * invLen;
		triElemCount += 3;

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
		const zPrevOff = zOff - padSliceStride;
		for (let y = 1; y < ny - 1; y++) {
			const yOff = zOff + y * nx;
			const py0 = (y - 1) * nx;
			const py1 = y * nx;
			for (let x = 0; x < nx - 1; x++) {
				const m0 = getMaskBit(mask, yOff + x);
				const m1 = getMaskBit(mask, yOff + x + 1);
				if (m0 === m1) continue;
				const c0 = cellVertexIdx[zPrevOff + py0 + x] ?? -1;
				const c1 = cellVertexIdx[zPrevOff + py1 + x] ?? -1;
				const c2 = cellVertexIdx[zOff + py1 + x] ?? -1;
				const c3 = cellVertexIdx[zOff + py0 + x] ?? -1;
				if (!emitQuad(c0, c1, c2, c3, m0 === 0)) {
					return { status: "budget_exceeded" };
				}
			}
		}
	}

	// Y-aligned edges
	for (let z = 1; z < nz - 1; z++) {
		const zOff = z * padSliceStride;
		const zPrevOff = zOff - padSliceStride;
		for (let y = 0; y < ny - 1; y++) {
			const yRow = y * nx;
			const yOff = zOff + yRow;
			for (let x = 1; x < nx - 1; x++) {
				const m0 = getMaskBit(mask, yOff + x);
				const m1 = getMaskBit(mask, yOff + nx + x);
				if (m0 === m1) continue;
				const c0 = cellVertexIdx[zPrevOff + yRow + x - 1] ?? -1;
				const c1 = cellVertexIdx[yOff + x - 1] ?? -1;
				const c2 = cellVertexIdx[yOff + x] ?? -1;
				const c3 = cellVertexIdx[zPrevOff + yRow + x] ?? -1;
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
			const yPrevOff = yOff - nx;
			for (let x = 1; x < nx - 1; x++) {
				const m0 = getMaskBit(mask, yOff + x);
				const m1 = getMaskBit(mask, yOff + padSliceStride + x);
				if (m0 === m1) continue;
				const c0 = cellVertexIdx[yPrevOff + x - 1] ?? -1;
				const c1 = cellVertexIdx[yPrevOff + x] ?? -1;
				const c2 = cellVertexIdx[yOff + x] ?? -1;
				const c3 = cellVertexIdx[yOff + x - 1] ?? -1;
				if (!emitQuad(c0, c1, c2, c3, m0 === 0)) {
					return { status: "budget_exceeded" };
				}
			}
		}
	}

	const triangleCount = triElemCount / 3;
	if (triangleCount === 0) {
		return { status: "empty" };
	}

	return {
		status: "ok",
		mesh: {
			vertices: vertFloatCount === vertBuf.length ? vertBuf : vertBuf.subarray(0, vertFloatCount),
			indices: triElemCount === idxBuf.length ? idxBuf : idxBuf.subarray(0, triElemCount),
			faceNormals: triElemCount === normBuf.length ? normBuf : normBuf.subarray(0, triElemCount),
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

export interface TaubinSmoothingOptions {
	readonly iterations?: number | undefined;
	readonly lambda?: number | undefined;
	readonly mu?: number | undefined;
}

export interface SmoothedMeshGeometry {
	readonly vertices: Float32Array;
	readonly faceNormals: Float32Array;
	readonly boundsMm: BoneMeshBoundsMm;
	readonly volumeMm3: number;
}

function buildVertexAdjacencyCsr(
	vertexCount: number,
	indices: Uint32Array,
	triangleCount: number,
): { readonly offsets: Uint32Array; readonly neighbors: Uint32Array } {
	const triEdges = triangleCount * 6;
	const rawCounts = new Uint32Array(vertexCount);
	for (let t = 0; t < triangleCount; t++) {
		const i0 = indices[t * 3] ?? 0;
		const i1 = indices[t * 3 + 1] ?? 0;
		const i2 = indices[t * 3 + 2] ?? 0;
		if (i0 < vertexCount && i1 < vertexCount && i2 < vertexCount) {
			rawCounts[i0] = (rawCounts[i0] ?? 0) + 2;
			rawCounts[i1] = (rawCounts[i1] ?? 0) + 2;
			rawCounts[i2] = (rawCounts[i2] ?? 0) + 2;
		}
	}

	const rawOffsets = new Uint32Array(vertexCount + 1);
	for (let v = 0; v < vertexCount; v++) {
		rawOffsets[v + 1] = (rawOffsets[v] ?? 0) + (rawCounts[v] ?? 0);
	}
	const rawNbrs = new Uint32Array(Math.max(triEdges, rawOffsets[vertexCount] ?? 0));
	const writePos = rawOffsets.slice(0, vertexCount);

	const pushDirected = (from: number, to: number) => {
		const pos = writePos[from] ?? 0;
		rawNbrs[pos] = to;
		writePos[from] = pos + 1;
	};
	for (let t = 0; t < triangleCount; t++) {
		const i0 = indices[t * 3] ?? 0;
		const i1 = indices[t * 3 + 1] ?? 0;
		const i2 = indices[t * 3 + 2] ?? 0;
		if (i0 < vertexCount && i1 < vertexCount && i2 < vertexCount) {
			pushDirected(i0, i1);
			pushDirected(i0, i2);
			pushDirected(i1, i0);
			pushDirected(i1, i2);
			pushDirected(i2, i0);
			pushDirected(i2, i1);
		}
	}

	// Deduplicate adjacency per vertex in-place into compact CSR buffers
	const offsets = new Uint32Array(vertexCount + 1);
	const neighbors = new Uint32Array(rawNbrs.length);
	let uniqueTotal = 0;
	for (let v = 0; v < vertexCount; v++) {
		const start = rawOffsets[v] ?? 0;
		const end = rawOffsets[v + 1] ?? start;
		offsets[v] = uniqueTotal;
		if (end > start) {
			const slice = rawNbrs.subarray(start, end);
			slice.sort();
			let prev = -1;
			for (let j = 0; j < slice.length; j++) {
				const nb = slice[j] ?? 0;
				if (nb !== v && nb !== prev) {
					neighbors[uniqueTotal++] = nb;
					prev = nb;
				}
			}
		}
	}
	offsets[vertexCount] = uniqueTotal;
	return { offsets, neighbors: neighbors.subarray(0, uniqueTotal) };
}

function recomputeNormalsBoundsAndVolume(
	vertices: Float32Array,
	indices: Uint32Array,
	triangleCount: number,
): { readonly faceNormals: Float32Array; readonly boundsMm: BoneMeshBoundsMm; readonly volumeMm3: number } {
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < vertices.length; i += 3) {
		const x = vertices[i] ?? 0;
		const y = vertices[i + 1] ?? 0;
		const z = vertices[i + 2] ?? 0;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
		if (z < minZ) minZ = z;
		if (z > maxZ) maxZ = z;
	}

	const faceNormals = new Float32Array(triangleCount * 3);
	let signedVolume6 = 0;
	for (let t = 0; t < triangleCount; t++) {
		const i0 = (indices[t * 3] ?? 0) * 3;
		const i1 = (indices[t * 3 + 1] ?? 0) * 3;
		const i2 = (indices[t * 3 + 2] ?? 0) * 3;
		const v0x = vertices[i0] ?? 0;
		const v0y = vertices[i0 + 1] ?? 0;
		const v0z = vertices[i0 + 2] ?? 0;
		const v1x = vertices[i1] ?? 0;
		const v1y = vertices[i1 + 1] ?? 0;
		const v1z = vertices[i1 + 2] ?? 0;
		const v2x = vertices[i2] ?? 0;
		const v2y = vertices[i2 + 1] ?? 0;
		const v2z = vertices[i2 + 2] ?? 0;

		const e1x = v1x - v0x;
		const e1y = v1y - v0y;
		const e1z = v1z - v0z;
		const e2x = v2x - v0x;
		const e2y = v2y - v0y;
		const e2z = v2z - v0z;
		const nx = e1y * e2z - e1z * e2y;
		const ny = e1z * e2x - e1x * e2z;
		const nz = e1x * e2y - e1y * e2x;
		const len = Math.hypot(nx, ny, nz);
		if (len > 1e-9) {
			const inv = 1 / len;
			faceNormals[t * 3] = nx * inv;
			faceNormals[t * 3 + 1] = ny * inv;
			faceNormals[t * 3 + 2] = nz * inv;
		}
		const cx = v1y * v2z - v1z * v2y;
		const cy = v1z * v2x - v1x * v2z;
		const cz = v1x * v2y - v1y * v2x;
		signedVolume6 += v0x * cx + v0y * cy + v0z * cz;
	}

	return {
		faceNormals,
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
	};
}

/**
 * Volume-preserving Taubin two-pass Laplacian smoothing (`a = 0.5, b = -0.53`)
 * over flat CSR adjacency typed arrays (4 GB RAM safe, zero GC churn).
 */
export function applyTaubinSmoothing(
	vertices: Float32Array,
	indices: Uint32Array,
	triangleCount: number,
	options?: TaubinSmoothingOptions,
): SmoothedMeshGeometry {
	const vertexCount = Math.floor(vertices.length / 3);
	const iterations =
		options?.iterations !== undefined && Number.isFinite(options.iterations) && options.iterations > 0
			? Math.min(30, Math.floor(options.iterations))
			: 0;
	const lambda =
		options?.lambda !== undefined && Number.isFinite(options.lambda)
			? options.lambda
			: DEFAULT_TAUBIN_LAMBDA;
	const mu =
		options?.mu !== undefined && Number.isFinite(options.mu)
			? options.mu
			: DEFAULT_TAUBIN_MU;

	if (iterations === 0 || vertexCount < 3 || triangleCount <= 0) {
		const copy = new Float32Array(vertices);
		const geo = recomputeNormalsBoundsAndVolume(copy, indices, triangleCount);
		return { vertices: copy, ...geo };
	}

	const { offsets, neighbors } = buildVertexAdjacencyCsr(vertexCount, indices, triangleCount);
	let src = new Float32Array(vertices);
	let dst = new Float32Array(vertices.length);

	const smoothPass = (factor: number) => {
		for (let v = 0; v < vertexCount; v++) {
			const base = v * 3;
			const start = offsets[v] ?? 0;
			const end = offsets[v + 1] ?? start;
			const deg = end - start;
			const vx = src[base] ?? 0;
			const vy = src[base + 1] ?? 0;
			const vz = src[base + 2] ?? 0;
			if (deg === 0) {
				dst[base] = vx;
				dst[base + 1] = vy;
				dst[base + 2] = vz;
				continue;
			}
			let sx = 0;
			let sy = 0;
			let sz = 0;
			for (let j = start; j < end; j++) {
				const nbBase = (neighbors[j] ?? 0) * 3;
				sx += src[nbBase] ?? 0;
				sy += src[nbBase + 1] ?? 0;
				sz += src[nbBase + 2] ?? 0;
			}
			const invDeg = 1 / deg;
			dst[base] = vx + factor * (sx * invDeg - vx);
			dst[base + 1] = vy + factor * (sy * invDeg - vy);
			dst[base + 2] = vz + factor * (sz * invDeg - vz);
		}
		const tmp = src;
		src = dst;
		dst = tmp;
	};

	for (let iter = 0; iter < iterations; iter++) {
		smoothPass(lambda);
		smoothPass(mu);
	}

	const geo = recomputeNormalsBoundsAndVolume(src, indices, triangleCount);
	return { vertices: src, ...geo };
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
			const smoothIters =
				options?.smoothIterations !== undefined && Number.isFinite(options.smoothIterations)
					? Math.max(0, Math.floor(options.smoothIterations))
					: 0;
			const finalMesh: BoneSurfaceMesh =
				smoothIters > 0
					? (() => {
							const smoothed = applyTaubinSmoothing(
								attempt.mesh.vertices,
								attempt.mesh.indices,
								attempt.mesh.triangleCount,
								{
									iterations: smoothIters,
									lambda: options?.smoothLambda,
									mu: options?.smoothMu,
								},
							);
							return {
								...attempt.mesh,
								vertices: smoothed.vertices,
								faceNormals: smoothed.faceNormals,
								boundsMm: smoothed.boundsMm,
								volumeMm3: smoothed.volumeMm3,
							};
						})()
					: attempt.mesh;
			return {
				ok: true,
				mesh: finalMesh,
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
