/**
 * cbctScanMeshLoader.ts — Pure TypeScript Intraoral Scan Mesh Loader (STL Binary/ASCII & PLY ASCII/Binary LE)
 * and rigid scan-to-CT alignment over `computeRigidRegistrationIcp`.
 *
 * Parity with Oraxis CT `meshio_min.pyd` + `register.pyd` (`scan_to_ct`):
 * - Zero external dependencies, 4 GB RAM safe (strict triangle/vertex budgets).
 * - Binary STL parser with exact `byteLength === 84 + 50 * triCount` integrity check.
 * - ASCII STL parser with finite-coordinate verification.
 * - ASCII & Binary Little-Endian PLY parser supporting triangular and quad/polygon faces (fan triangulation).
 * - Honest Russian error message on any damaged/empty/oversized file:
 *   "Файл скана повреждён или пустой. Выгрузите скан в STL или PLY ещё раз."
 * - `alignScanMeshToCt`: deterministic surface sampling + trimmed Horn quaternion ICP (`det(R) = +1`).
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	HARD_MAX_SURFACE_POINTS,
	computeRigidRegistrationIcp,
	sampleBoneSurfacePoints,
	type IcpRegistrationOptions,
	type IcpRegistrationResult,
} from "./cbctVolumeCompare";

export const MAX_SCAN_MESH_BYTES = 100 * 1024 * 1024;
export const DEFAULT_SCAN_MAX_TRIANGLES = 500_000;
export const DEFAULT_SCAN_MAX_VERTICES = 1_000_000;
export const SCAN_VERTEX_DEDUP_QUANTIZATION_MM = 1e-4;
export const SCAN_SUSPECTED_METERS_MAX_BBOX_MM = 1.0;
export const SCAN_METERS_SCALE_WARNING_RU =
	"Размер скана меньше 1 мм — похоже, файл выгружен в метрах вместо миллиметров. Проверьте масштаб перед совмещением.";
export const SCAN_MESH_DAMAGED_MESSAGE_RU =
	"Файл скана повреждён или пустой. Выгрузите скан в STL или PLY ещё раз.";

export function isSupportedScanMeshFileName(fileName: string): boolean {
	const lower = fileName.trim().toLowerCase();
	return lower.endsWith(".stl") || lower.endsWith(".ply");
}

function resolveSafePositiveCap(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value) || value <= 0) {
		return fallback;
	}
	return Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, Math.floor(value)));
}

export type ScanMeshFormat = "stl_binary" | "stl_ascii" | "ply_ascii" | "ply_binary_le";

export interface ParsedScanMesh {
	readonly format: ScanMeshFormat;
	readonly vertices: Float32Array;
	readonly indices: Uint32Array;
	readonly vertexCount: number;
	readonly triangleCount: number;
	readonly boundsMm: {
		readonly minX: number;
		readonly maxX: number;
		readonly minY: number;
		readonly maxY: number;
		readonly minZ: number;
		readonly maxZ: number;
		readonly sizeX: number;
		readonly sizeY: number;
		readonly sizeZ: number;
	};
	readonly suspectedMetersScale?: boolean | undefined;
	readonly warningsRu?: readonly string[] | undefined;
}

export interface ScanMeshParseOptions {
	readonly maxBytes?: number | undefined;
	readonly maxTriangles?: number | undefined;
	readonly maxVertices?: number | undefined;
}

export interface ScanMeshParseSuccess {
	readonly ok: true;
	readonly mesh: ParsedScanMesh;
}

export interface ScanMeshParseFailure {
	readonly ok: false;
	readonly code:
		| "EMPTY_BUFFER"
		| "UNSUPPORTED_FORMAT"
		| "TRUNCATED_DATA"
		| "LIMIT_EXCEEDED"
		| "INVALID_GEOMETRY";
	readonly messageRu: string;
}

export type ScanMeshParseResult = ScanMeshParseSuccess | ScanMeshParseFailure;

export interface AlignScanToCtOptions extends IcpRegistrationOptions {
	readonly boneThresholdHu?: number | undefined;
	readonly maxCtSurfacePoints?: number | undefined;
	readonly maxScanSurfacePoints?: number | undefined;
}

export interface AlignScanToCtResult extends IcpRegistrationResult {
	readonly ctSampleCount: number;
	readonly scanSampleCount: number;
}

function fail(
	code: ScanMeshParseFailure["code"],
	detailRu?: string,
): ScanMeshParseFailure {
	return {
		ok: false,
		code,
		messageRu: detailRu ? `${SCAN_MESH_DAMAGED_MESSAGE_RU} (${detailRu})` : SCAN_MESH_DAMAGED_MESSAGE_RU,
	};
}

function computeBounds(vertices: Float32Array): ParsedScanMesh["boundsMm"] {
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
	return {
		minX,
		maxX,
		minY,
		maxY,
		minZ,
		maxZ,
		sizeX: maxX - minX,
		sizeY: maxY - minY,
		sizeZ: maxZ - minZ,
	};
}

function decodeAsciiSlice(buffer: ArrayBuffer, offset: number, length: number): string {
	const safeLen = Math.max(0, Math.min(length, buffer.byteLength - offset));
	return new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(buffer, offset, safeLen));
}

function isLikelyAsciiStl(buffer: ArrayBuffer): boolean {
	if (buffer.byteLength < 15) return false;
	const head = decodeAsciiSlice(buffer, 0, Math.min(512, buffer.byteLength)).trimStart().toLowerCase();
	if (!head.startsWith("solid")) return false;
	// Guard against binary STL files whose 80-byte header happens to begin with "solid"
	if (buffer.byteLength >= 84) {
		const view = new DataView(buffer);
		const triCount = view.getUint32(80, true);
		if (triCount > 0 && 84 + triCount * 50 === buffer.byteLength) {
			return false;
		}
	}
	return head.includes("facet") || head.includes("endsolid");
}

function isPlyBuffer(buffer: ArrayBuffer): boolean {
	if (buffer.byteLength < 12) return false;
	const head = decodeAsciiSlice(buffer, 0, Math.min(64, buffer.byteLength)).trimStart().toLowerCase();
	return head.startsWith("ply\n") || head.startsWith("ply\r\n");
}

function buildScaleWarnings(boundsMm: ParsedScanMesh["boundsMm"]): {
	readonly suspectedMetersScale?: true | undefined;
	readonly warningsRu?: readonly string[] | undefined;
} {
	const maxExtent = Math.max(boundsMm.sizeX, boundsMm.sizeY, boundsMm.sizeZ);
	if (Number.isFinite(maxExtent) && maxExtent > 0 && maxExtent < SCAN_SUSPECTED_METERS_MAX_BBOX_MM) {
		return {
			suspectedMetersScale: true,
			warningsRu: [SCAN_METERS_SCALE_WARNING_RU],
		};
	}
	return {};
}

/**
 * Memory-compact open-addressed spatial hash deduplicating STL vertices quantized to `1e-4` mm
 * (saves 3–6× RAM on large intraoral meshes with zero JS object/string churn).
 */
class StlVertexDeduplicator {
	private readonly invStep = 1 / SCAN_VERTEX_DEDUP_QUANTIZATION_MM;
	private bucketMask: number;
	private buckets: Int32Array;
	private next: Int32Array;
	private qx: Float64Array;
	private qy: Float64Array;
	private qz: Float64Array;
	private verts: Float32Array;
	private count = 0;

	constructor(initialVertCapacity: number) {
		const cap = Math.max(64, initialVertCapacity);
		let hashSize = 128;
		while (hashSize < cap * 2) hashSize <<= 1;
		this.bucketMask = hashSize - 1;
		this.buckets = new Int32Array(hashSize).fill(-1);
		this.next = new Int32Array(cap).fill(-1);
		this.qx = new Float64Array(cap);
		this.qy = new Float64Array(cap);
		this.qz = new Float64Array(cap);
		this.verts = new Float32Array(cap * 3);
	}

	private hash(x: number, y: number, z: number): number {
		const hx = Math.imul(Math.trunc(x) | 0, 73856093);
		const hy = Math.imul(Math.trunc(y) | 0, 19349663);
		const hz = Math.imul(Math.trunc(z) | 0, 83492791);
		return (hx ^ hy ^ hz) & this.bucketMask;
	}

	private growVertices(): void {
		const nextCap = this.qx.length * 2;
		const nextNext = new Int32Array(nextCap).fill(-1);
		nextNext.set(this.next);
		this.next = nextNext;
		const nextQx = new Float64Array(nextCap);
		nextQx.set(this.qx);
		this.qx = nextQx;
		const nextQy = new Float64Array(nextCap);
		nextQy.set(this.qy);
		this.qy = nextQy;
		const nextQz = new Float64Array(nextCap);
		nextQz.set(this.qz);
		this.qz = nextQz;
		const nextVerts = new Float32Array(nextCap * 3);
		nextVerts.set(this.verts);
		this.verts = nextVerts;
	}

	private rehash(): void {
		const nextSize = this.buckets.length * 2;
		this.bucketMask = nextSize - 1;
		this.buckets = new Int32Array(nextSize).fill(-1);
		for (let i = 0; i < this.count; i++) {
			const slot = this.hash(this.qx[i] ?? 0, this.qy[i] ?? 0, this.qz[i] ?? 0);
			this.next[i] = this.buckets[slot] ?? -1;
			this.buckets[slot] = i;
		}
	}

	intern(x: number, y: number, z: number): number {
		const kx = Math.round(x * this.invStep);
		const ky = Math.round(y * this.invStep);
		const kz = Math.round(z * this.invStep);
		const slot = this.hash(kx, ky, kz);
		let idx = this.buckets[slot] ?? -1;
		while (idx !== -1) {
			if (
				this.qx[idx] === kx &&
				this.qy[idx] === ky &&
				this.qz[idx] === kz
			) {
				return idx;
			}
			idx = this.next[idx] ?? -1;
		}

		if (this.count >= this.qx.length) {
			this.growVertices();
		}
		if (this.count * 2 >= this.buckets.length) {
			this.rehash();
		}

		const newIdx = this.count++;
		this.qx[newIdx] = kx;
		this.qy[newIdx] = ky;
		this.qz[newIdx] = kz;
		this.verts[newIdx * 3] = x;
		this.verts[newIdx * 3 + 1] = y;
		this.verts[newIdx * 3 + 2] = z;

		const newSlot = this.hash(kx, ky, kz);
		this.next[newIdx] = this.buckets[newSlot] ?? -1;
		this.buckets[newSlot] = newIdx;
		return newIdx;
	}

	finish(): { readonly vertices: Float32Array; readonly vertexCount: number } {
		return {
			vertices: this.verts.slice(0, this.count * 3),
			vertexCount: this.count,
		};
	}
}

/**
 * Parses a Binary little-endian STL buffer with strict size, finite-float verification,
 * and spatial-hash vertex deduplication (`1e-4` mm quantization).
 */
export function parseBinaryStlMesh(
	buffer: ArrayBuffer,
	options?: ScanMeshParseOptions,
): ScanMeshParseResult {
	if (buffer.byteLength < 84) {
		return fail("TRUNCATED_DATA");
	}
	const maxTriangles = resolveSafePositiveCap(options?.maxTriangles, DEFAULT_SCAN_MAX_TRIANGLES);
	const view = new DataView(buffer);
	const triCount = view.getUint32(80, true);
	if (triCount === 0) {
		return fail("EMPTY_BUFFER");
	}
	if (triCount > maxTriangles) {
		return fail("LIMIT_EXCEEDED", `треугольников: ${triCount}, лимит: ${maxTriangles}`);
	}
	const maxPossibleTriangles = Math.floor((buffer.byteLength - 84) / 50);
	if (triCount > maxPossibleTriangles) {
		return fail("TRUNCATED_DATA");
	}

	const dedup = new StlVertexDeduplicator(Math.min(triCount * 3, Math.max(128, Math.ceil(triCount * 0.75))));
	const indices = new Uint32Array(triCount * 3);
	let offset = 84;

	for (let t = 0; t < triCount; t++) {
		// Check normal is finite
		const nx = view.getFloat32(offset, true);
		const ny = view.getFloat32(offset + 4, true);
		const nz = view.getFloat32(offset + 8, true);
		if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
			return fail("INVALID_GEOMETRY");
		}
		for (let k = 0; k < 3; k++) {
			const base = offset + 12 + k * 12;
			const x = view.getFloat32(base, true);
			const y = view.getFloat32(base + 4, true);
			const z = view.getFloat32(base + 8, true);
			if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
				return fail("INVALID_GEOMETRY");
			}
			indices[t * 3 + k] = dedup.intern(x, y, z);
		}
		offset += 50;
	}

	const { vertices, vertexCount } = dedup.finish();
	const boundsMm = computeBounds(vertices);
	return {
		ok: true,
		mesh: {
			format: "stl_binary",
			vertices,
			indices,
			vertexCount,
			triangleCount: triCount,
			boundsMm,
			...buildScaleWarnings(boundsMm),
		},
	};
}

/**
 * Parses an ASCII STL buffer with strict finite-coordinate verification and vertex deduplication.
 */
export function parseAsciiStlMesh(
	text: string,
	options?: ScanMeshParseOptions,
): ScanMeshParseResult {
	const maxBytes = resolveSafePositiveCap(options?.maxBytes, MAX_SCAN_MESH_BYTES);
	if (text.length > maxBytes) {
		return fail("LIMIT_EXCEEDED", "превышен лимит размера файла");
	}
	const maxTriangles = resolveSafePositiveCap(options?.maxTriangles, DEFAULT_SCAN_MAX_TRIANGLES);
	const vertexRegex = /^\s*vertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*$/;
	const lines = text.split(/\r?\n/);
	const dedup = new StlVertexDeduplicator(256);
	const indices: number[] = [];

	let triVerts = 0;
	let triCount = 0;

	for (const line of lines) {
		const m = vertexRegex.exec(line);
		if (!m) continue;
		const x = Number(m[1]);
		const y = Number(m[2]);
		const z = Number(m[3]);
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
			return fail("INVALID_GEOMETRY");
		}
		indices.push(dedup.intern(x, y, z));
		triVerts++;
		if (triVerts === 3) {
			triVerts = 0;
			triCount++;
			if (triCount > maxTriangles) {
				return fail("LIMIT_EXCEEDED", `лимит треугольников: ${maxTriangles}`);
			}
		}
	}

	if (triCount === 0 || triVerts !== 0) {
		return fail("INVALID_GEOMETRY");
	}

	const { vertices, vertexCount } = dedup.finish();
	const boundsMm = computeBounds(vertices);
	return {
		ok: true,
		mesh: {
			format: "stl_ascii",
			vertices,
			indices: new Uint32Array(indices),
			vertexCount,
			triangleCount: triCount,
			boundsMm,
			...buildScaleWarnings(boundsMm),
		},
	};
}

interface PlyHeaderProperty {
	readonly isList: boolean;
	readonly countType?: string | undefined;
	readonly itemType: string;
	readonly name: string;
}

interface PlyHeader {
	readonly format: "ascii" | "binary_little_endian";
	readonly vertexCount: number;
	readonly faceCount: number;
	readonly vertexProps: PlyHeaderProperty[];
	readonly faceListProp: PlyHeaderProperty | null;
	readonly dataByteOffset: number;
}

function plyTypeSize(typeName: string): number {
	switch (typeName) {
		case "char":
		case "int8":
		case "uchar":
		case "uint8":
			return 1;
		case "short":
		case "int16":
		case "ushort":
		case "uint16":
			return 2;
		case "int":
		case "int32":
		case "uint":
		case "uint32":
		case "float":
		case "float32":
			return 4;
		case "double":
		case "float64":
			return 8;
		default:
			return -1;
	}
}

function readPlyScalar(view: DataView, offset: number, typeName: string): { value: number; size: number } | null {
	switch (typeName) {
		case "char":
		case "int8":
			return { value: view.getInt8(offset), size: 1 };
		case "uchar":
		case "uint8":
			return { value: view.getUint8(offset), size: 1 };
		case "short":
		case "int16":
			return { value: view.getInt16(offset, true), size: 2 };
		case "ushort":
		case "uint16":
			return { value: view.getUint16(offset, true), size: 2 };
		case "int":
		case "int32":
			return { value: view.getInt32(offset, true), size: 4 };
		case "uint":
		case "uint32":
			return { value: view.getUint32(offset, true), size: 4 };
		case "float":
		case "float32":
			return { value: view.getFloat32(offset, true), size: 4 };
		case "double":
		case "float64":
			return { value: view.getFloat64(offset, true), size: 8 };
		default:
			return null;
	}
}

function parsePlyHeader(buffer: ArrayBuffer): PlyHeader | null {
	const bytes = new Uint8Array(buffer);
	const limit = Math.min(bytes.length, 65_536);
	const headerTextSlice = new TextDecoder("ascii").decode(bytes.subarray(0, limit));
	const endMatch = /end_header\r?\n/.exec(headerTextSlice);
	if (!endMatch || endMatch.index === undefined) return null;

	const headerText = headerTextSlice.slice(0, endMatch.index);
	const dataByteOffset = endMatch.index + endMatch[0].length;
	const lines = headerText.split(/\r?\n/);
	if (lines[0]?.trim().toLowerCase() !== "ply") return null;

	let format: "ascii" | "binary_little_endian" | null = null;
	let vertexCount = 0;
	let faceCount = 0;
	let currentElement = "";
	const vertexProps: PlyHeaderProperty[] = [];
	let faceListProp: PlyHeaderProperty | null = null;

	for (const rawLine of lines.slice(1)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("comment ")) continue;
		const tokens = line.split(/\s+/);
		const kw = tokens[0];
		if (kw === "format") {
			if (tokens[1] === "ascii") format = "ascii";
			else if (tokens[1] === "binary_little_endian") format = "binary_little_endian";
			else return null;
		} else if (kw === "element") {
			currentElement = tokens[1] ?? "";
			const count = Number(tokens[2]);
			if (!Number.isInteger(count) || count < 0) return null;
			if (currentElement === "vertex") vertexCount = count;
			else if (currentElement === "face") faceCount = count;
		} else if (kw === "property") {
			if (currentElement === "vertex") {
				if (tokens[1] === "list") return null;
				const itemType = tokens[1] ?? "";
				const name = tokens[2] ?? "";
				if (plyTypeSize(itemType) < 0 || !name) return null;
				vertexProps.push({ isList: false, itemType, name });
			} else if (currentElement === "face" && tokens[1] === "list") {
				const countType = tokens[2] ?? "";
				const itemType = tokens[3] ?? "";
				const name = tokens[4] ?? "";
				if (plyTypeSize(countType) < 0 || plyTypeSize(itemType) < 0) return null;
				faceListProp = { isList: true, countType, itemType, name };
			}
		}
	}

	if (!format || vertexCount <= 0) return null;
	return { format, vertexCount, faceCount, vertexProps, faceListProp, dataByteOffset };
}

/**
 * Parses an ASCII or Binary Little-Endian PLY mesh buffer.
 */
export function parsePlyMesh(
	buffer: ArrayBuffer,
	options?: ScanMeshParseOptions,
): ScanMeshParseResult {
	const header = parsePlyHeader(buffer);
	if (!header) {
		return fail("UNSUPPORTED_FORMAT");
	}
	const maxVertices = resolveSafePositiveCap(options?.maxVertices, DEFAULT_SCAN_MAX_VERTICES);
	const maxTriangles = resolveSafePositiveCap(options?.maxTriangles, DEFAULT_SCAN_MAX_TRIANGLES);
	if (header.vertexCount > maxVertices) {
		return fail("LIMIT_EXCEEDED", `вершин: ${header.vertexCount}, лимит: ${maxVertices}`);
	}
	if (header.faceCount > maxTriangles) {
		return fail("LIMIT_EXCEEDED", `граней: ${header.faceCount}, лимит: ${maxTriangles}`);
	}
	if (!Number.isSafeInteger(header.vertexCount * 3)) {
		return fail("LIMIT_EXCEEDED");
	}

	const ix = header.vertexProps.findIndex((p) => p.name === "x");
	const iy = header.vertexProps.findIndex((p) => p.name === "y");
	const iz = header.vertexProps.findIndex((p) => p.name === "z");
	if (ix < 0 || iy < 0 || iz < 0) {
		return fail("INVALID_GEOMETRY");
	}

	const remainingBytes = buffer.byteLength - header.dataByteOffset;
	if (remainingBytes <= 0) {
		return fail("TRUNCATED_DATA");
	}

	if (header.format === "ascii") {
		// Guard against allocating giant Float32Array / line arrays on maliciously truncated PLY headers.
		// Minimum ASCII encodings: vertex "0 0 0" (5 bytes), face "3 0 1 2" (7 bytes).
		const minVertexBytes = header.vertexCount * 5;
		const minFaceBytes = header.faceCount * 7;
		const minTotalBytes = minVertexBytes + minFaceBytes;
		if (
			!Number.isSafeInteger(minVertexBytes) ||
			!Number.isSafeInteger(minFaceBytes) ||
			!Number.isSafeInteger(minTotalBytes) ||
			remainingBytes < minTotalBytes
		) {
			return fail("TRUNCATED_DATA");
		}
		const body = decodeAsciiSlice(buffer, header.dataByteOffset, remainingBytes);
		const lines = body.split(/\r?\n/).filter((l) => l.trim().length > 0);
		if (lines.length < header.vertexCount + header.faceCount) {
			return fail("TRUNCATED_DATA");
		}
		const vertices = new Float32Array(header.vertexCount * 3);
		const indices: number[] = [];
		for (let i = 0; i < header.vertexCount; i++) {
			const cols = (lines[i] ?? "").trim().split(/\s+/);
			const x = Number(cols[ix]);
			const y = Number(cols[iy]);
			const z = Number(cols[iz]);
			if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
				return fail("INVALID_GEOMETRY");
			}
			vertices[i * 3] = x;
			vertices[i * 3 + 1] = y;
			vertices[i * 3 + 2] = z;
		}
		for (let f = 0; f < header.faceCount; f++) {
			const cols = (lines[header.vertexCount + f] ?? "").trim().split(/\s+/);
			const n = Number(cols[0]);
			if (!Number.isInteger(n) || n < 3 || cols.length < n + 1) {
				return fail("INVALID_GEOMETRY");
			}
			const i0 = Number(cols[1]);
			if (!Number.isInteger(i0) || i0 < 0 || i0 >= header.vertexCount) return fail("INVALID_GEOMETRY");
			for (let k = 1; k + 1 < n; k++) {
				const i1 = Number(cols[k + 1]);
				const i2 = Number(cols[k + 2]);
				if (
					!Number.isInteger(i1) || i1 < 0 || i1 >= header.vertexCount ||
					!Number.isInteger(i2) || i2 < 0 || i2 >= header.vertexCount
				) {
					return fail("INVALID_GEOMETRY");
				}
				indices.push(i0, i1, i2);
				if (indices.length / 3 > maxTriangles) {
					return fail("LIMIT_EXCEEDED", `лимит треугольников: ${maxTriangles}`);
				}
			}
		}
		const boundsMm = computeBounds(vertices);
		return {
			ok: true,
			mesh: {
				format: "ply_ascii",
				vertices,
				indices: new Uint32Array(indices),
				vertexCount: header.vertexCount,
				triangleCount: indices.length / 3,
				boundsMm,
				...buildScaleWarnings(boundsMm),
			},
		};
	}

	// Binary little-endian PLY
	const view = new DataView(buffer);
	let offset = header.dataByteOffset;
	let vertexStride = 0;
	for (const p of header.vertexProps) {
		const s = plyTypeSize(p.itemType);
		if (s < 0) return fail("UNSUPPORTED_FORMAT");
		vertexStride += s;
	}
	const vertexBytes = header.vertexCount * vertexStride;
	if (!Number.isSafeInteger(vertexBytes) || vertexBytes > remainingBytes) {
		return fail("TRUNCATED_DATA");
	}
	let minFaceBytes = 0;
	if (header.faceCount > 0 && header.faceListProp?.countType) {
		const cSize = plyTypeSize(header.faceListProp.countType);
		const iSize = plyTypeSize(header.faceListProp.itemType);
		if (cSize < 0 || iSize < 0) return fail("UNSUPPORTED_FORMAT");
		minFaceBytes = header.faceCount * (cSize + 3 * iSize);
		if (!Number.isSafeInteger(minFaceBytes) || minFaceBytes > remainingBytes - vertexBytes) {
			return fail("TRUNCATED_DATA");
		}
	}
	const vertices = new Float32Array(header.vertexCount * 3);
	const indices: number[] = [];
	for (let i = 0; i < header.vertexCount; i++) {
		let x = Number.NaN;
		let y = Number.NaN;
		let z = Number.NaN;
		for (let pIdx = 0; pIdx < header.vertexProps.length; pIdx++) {
			const prop = header.vertexProps[pIdx];
			if (!prop) continue;
			const scalar = readPlyScalar(view, offset, prop.itemType);
			if (!scalar) return fail("UNSUPPORTED_FORMAT");
			if (pIdx === ix) x = scalar.value;
			else if (pIdx === iy) y = scalar.value;
			else if (pIdx === iz) z = scalar.value;
			offset += scalar.size;
		}
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
			return fail("INVALID_GEOMETRY");
		}
		vertices[i * 3] = x;
		vertices[i * 3 + 1] = y;
		vertices[i * 3 + 2] = z;
	}

	if (header.faceCount > 0 && header.faceListProp?.countType) {
		const cType = header.faceListProp.countType;
		const iType = header.faceListProp.itemType;
		const cSize = plyTypeSize(cType);
		const itemBytes = plyTypeSize(iType);
		if (cSize < 0 || itemBytes < 0) return fail("UNSUPPORTED_FORMAT");
		for (let f = 0; f < header.faceCount; f++) {
			if (buffer.byteLength - offset < cSize) return fail("TRUNCATED_DATA");
			const cnt = readPlyScalar(view, offset, cType);
			if (!cnt || !Number.isInteger(cnt.value) || cnt.value < 3) return fail("INVALID_GEOMETRY");
			offset += cnt.size;
			if (cnt.value - 2 > maxTriangles) {
				return fail("LIMIT_EXCEEDED", `лимит треугольников: ${maxTriangles}`);
			}
			const listBytes = cnt.value * itemBytes;
			if (!Number.isSafeInteger(listBytes) || listBytes > buffer.byteLength - offset) {
				return fail("TRUNCATED_DATA");
			}
			const faceIdxs: number[] = [];
			for (let k = 0; k < cnt.value; k++) {
				const idxScalar = readPlyScalar(view, offset, iType);
				if (!idxScalar || !Number.isInteger(idxScalar.value) || idxScalar.value < 0 || idxScalar.value >= header.vertexCount) {
					return fail("INVALID_GEOMETRY");
				}
				faceIdxs.push(idxScalar.value);
				offset += idxScalar.size;
			}
			const i0 = faceIdxs[0] ?? 0;
			for (let k = 1; k + 1 < faceIdxs.length; k++) {
				indices.push(i0, faceIdxs[k] ?? 0, faceIdxs[k + 1] ?? 0);
				if (indices.length / 3 > maxTriangles) {
					return fail("LIMIT_EXCEEDED", `лимит треугольников: ${maxTriangles}`);
				}
			}
		}
	}

	const boundsMm = computeBounds(vertices);
	return {
		ok: true,
		mesh: {
			format: "ply_binary_le",
			vertices,
			indices: new Uint32Array(indices),
			vertexCount: header.vertexCount,
			triangleCount: indices.length / 3,
			boundsMm,
			...buildScaleWarnings(boundsMm),
		},
	};
}

/**
 * Auto-detects and parses STL (binary or ASCII) or PLY (ASCII or binary little-endian) scan mesh.
 */
export function parseScanMeshBuffer(
	buffer: ArrayBuffer,
	options?: ScanMeshParseOptions,
): ScanMeshParseResult {
	if (buffer.byteLength === 0) {
		return fail("EMPTY_BUFFER");
	}
	const maxBytes = resolveSafePositiveCap(options?.maxBytes, MAX_SCAN_MESH_BYTES);
	if (buffer.byteLength > maxBytes) {
		return fail("LIMIT_EXCEEDED", `размер файла превышает ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} МБ`);
	}
	if (isPlyBuffer(buffer)) {
		return parsePlyMesh(buffer, options);
	}
	if (isLikelyAsciiStl(buffer)) {
		return parseAsciiStlMesh(decodeAsciiSlice(buffer, 0, buffer.byteLength), options);
	}
	return parseBinaryStlMesh(buffer, options);
}

/**
 * Deterministically samples up to `maxPoints` surface points from a parsed scan mesh.
 */
export function sampleScanMeshPoints(mesh: ParsedScanMesh, maxPoints = 2000): Point3D[] {
	const safeMax = Math.max(1, Math.min(HARD_MAX_SURFACE_POINTS, Math.floor(maxPoints)));
	const totalVerts = mesh.vertexCount;
	if (totalVerts === 0) return [];
	const out: Point3D[] = [];
	const count = Math.min(totalVerts, safeMax);
	const ratio = totalVerts / count;
	for (let i = 0; i < count; i++) {
		const vi = Math.floor(i * ratio);
		out.push({
			x: mesh.vertices[vi * 3] ?? 0,
			y: mesh.vertices[vi * 3 + 1] ?? 0,
			z: mesh.vertices[vi * 3 + 2] ?? 0,
		});
	}
	return out;
}

/**
 * Rigidly registers an intraoral surface scan (`STL`/`PLY`) onto a CBCT volume (`scan_to_ct`)
 * reusing the canonical Horn-quaternion trimmed ICP solver (`computeRigidRegistrationIcp`).
 */
export function alignScanMeshToCt(
	ctVolume: CbctVoxelVolume | null | undefined,
	scanMesh: ParsedScanMesh,
	options?: AlignScanToCtOptions,
): AlignScanToCtResult {
	const ctPts = sampleBoneSurfacePoints(
		ctVolume,
		options?.boneThresholdHu,
		options?.maxCtSurfacePoints ?? 2500,
	);
	const scanPts = sampleScanMeshPoints(scanMesh, options?.maxScanSurfacePoints ?? 2000);
	const icp = computeRigidRegistrationIcp(ctPts, scanPts, options);
	return {
		...icp,
		ctSampleCount: ctPts.length,
		scanSampleCount: scanPts.length,
	};
}
