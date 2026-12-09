import type { Vec3 } from "./scanRegistration/types.js";

export type StlScrubFormat = "stl_binary" | "stl_ascii" | "ply" | "other";

export interface ScrubStlBytesResult {
	readonly bytes: Uint8Array;
	readonly wasScrubbed: boolean;
	readonly format: StlScrubFormat;
	readonly originalFileName: string;
}

export interface ParsedSurfaceMesh {
	readonly format: "stl_binary" | "stl_ascii" | "ply_ascii" | "ply_binary_le";
	readonly triangleCount: number;
	readonly vertices: Float32Array;
	readonly normals: Float32Array;
	readonly boundsMin: Vec3;
	readonly boundsMax: Vec3;
}

export interface StlTriangleInput {
	readonly normal: Vec3;
	readonly v0: Vec3;
	readonly v1: Vec3;
	readonly v2: Vec3;
}

const ANONYMIZED_STL_TAG = "DENTE-GUIDE-V1-ANONYMIZED";

function decodeAscii(bytes: Uint8Array, start: number, end: number): string {
	const limit = Math.min(bytes.length, end);
	let result = "";
	for (let i = start; i < limit; i++) {
		const code = bytes[i];
		if (code === undefined) break;
		result += String.fromCharCode(code);
	}
	return result;
}

export function isBinaryStlBytes(bytes: Uint8Array): boolean {
	if (bytes.length < 84) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const triCount = view.getUint32(80, true);
	return 84 + triCount * 50 === bytes.length;
}

export function isLikelyAsciiStlBytes(bytes: Uint8Array): boolean {
	if (bytes.length < 16 || isBinaryStlBytes(bytes)) return false;
	const head = decodeAscii(bytes, 0, Math.min(bytes.length, 512))
		.trimStart()
		.toLowerCase();
	if (!head.startsWith("solid")) return false;
	const tail = decodeAscii(
		bytes,
		Math.max(0, bytes.length - 512),
		bytes.length,
	).toLowerCase();
	return head.includes("facet") || tail.includes("endsolid");
}

/**
 * 152-ФЗ: Обезличивает 80-байтовый заголовок бинарного STL, первую строку
 * `solid ...` ASCII STL или `comment` строки PLY до записи на диск/в ЗТЛ.
 */
export function scrubStlOrPlyHeaderBytes(
	source: Uint8Array | ArrayBuffer,
	fileName = "scan.stl",
): ScrubStlBytesResult {
	const input =
		source instanceof Uint8Array
			? new Uint8Array(source)
			: new Uint8Array(source.slice(0));
	const lower = fileName.toLowerCase();

	if (isLikelyAsciiStlBytes(input)) {
		const text = new TextDecoder("utf-8", { fatal: false }).decode(input);
		const lines = text.split(/\r?\n/);
		if (lines[0]?.trimStart().toLowerCase().startsWith("solid")) {
			lines[0] = `solid ${ANONYMIZED_STL_TAG}`;
		}
		for (let i = lines.length - 1; i >= 0; i--) {
			const line = lines[i];
			if (line && line.trimStart().toLowerCase().startsWith("endsolid")) {
				lines[i] = `endsolid ${ANONYMIZED_STL_TAG}`;
				break;
			}
		}
		const encoded = new TextEncoder().encode(lines.join("\n"));
		return {
			bytes: encoded,
			wasScrubbed: true,
			format: "stl_ascii",
			originalFileName: fileName,
		};
	}

	if (isBinaryStlBytes(input) || lower.endsWith(".stl")) {
		const out = new Uint8Array(input.length);
		out.set(input);
		const headerLen = Math.min(80, out.length);
		out.fill(0, 0, headerLen);
		for (let i = 0; i < ANONYMIZED_STL_TAG.length && i < headerLen; i++) {
			out[i] = ANONYMIZED_STL_TAG.charCodeAt(i);
		}
		return {
			bytes: out,
			wasScrubbed: headerLen === 80,
			format: "stl_binary",
			originalFileName: fileName,
		};
	}

	if (lower.endsWith(".ply")) {
		const text = new TextDecoder("utf-8", { fatal: false }).decode(input);
		const endHeaderIdx = text.indexOf("end_header");
		if (endHeaderIdx > 0) {
			const headerPart = text.slice(0, endHeaderIdx);
			const cleanedLines = headerPart
				.split(/\r?\n/)
				.filter((line) => !line.trimStart().toLowerCase().startsWith("comment "));
			const cleanedHeader = cleanedLines.join("\n");
			const cleanBytes = new TextEncoder().encode(cleanedHeader);
			const rawHeaderLen = new TextEncoder().encode(headerPart).length;
			const tail = input.slice(rawHeaderLen);
			const combined = new Uint8Array(cleanBytes.length + tail.length);
			combined.set(cleanBytes, 0);
			combined.set(tail, cleanBytes.length);
			return {
				bytes: combined,
				wasScrubbed: cleanedHeader !== headerPart,
				format: "ply",
				originalFileName: fileName,
			};
		}
	}

	return {
		bytes: input,
		wasScrubbed: false,
		format: "other",
		originalFileName: fileName,
	};
}

function computeTriNormal(v: Float32Array, o: number): Vec3 {
	const ax = (v[o + 3] ?? 0) - (v[o] ?? 0);
	const ay = (v[o + 4] ?? 0) - (v[o + 1] ?? 0);
	const az = (v[o + 5] ?? 0) - (v[o + 2] ?? 0);
	const bx = (v[o + 6] ?? 0) - (v[o] ?? 0);
	const by = (v[o + 7] ?? 0) - (v[o + 1] ?? 0);
	const bz = (v[o + 8] ?? 0) - (v[o + 2] ?? 0);
	const nx = ay * bz - az * by;
	const ny = az * bx - ax * bz;
	const nz = ax * by - ay * bx;
	const len = Math.hypot(nx, ny, nz);
	return len > 1e-8 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
}

function updateBounds(
	minB: [number, number, number],
	maxB: [number, number, number],
	x: number,
	y: number,
	z: number,
): void {
	if (x < minB[0]) minB[0] = x;
	if (y < minB[1]) minB[1] = y;
	if (z < minB[2]) minB[2] = z;
	if (x > maxB[0]) maxB[0] = x;
	if (y > maxB[1]) maxB[1] = y;
	if (z > maxB[2]) maxB[2] = z;
}

export function parseBinaryStlTriangles(bytes: Uint8Array): ParsedSurfaceMesh {
	if (bytes.length < 84) {
		throw new Error("Некорректный бинарный STL: размер меньше 84 байт.");
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const triCount = view.getUint32(80, true);
	if (84 + triCount * 50 > bytes.length) {
		throw new Error("Бинарный STL обрезан: не хватает данных треугольников.");
	}
	const vertices = new Float32Array(triCount * 9);
	const normals = new Float32Array(triCount * 9);
	const minB: [number, number, number] = [Infinity, Infinity, Infinity];
	const maxB: [number, number, number] = [-Infinity, -Infinity, -Infinity];

	for (let t = 0; t < triCount; t++) {
		const off = 84 + t * 50;
		const vo = t * 9;
		let nx = view.getFloat32(off, true);
		let ny = view.getFloat32(off + 4, true);
		let nz = view.getFloat32(off + 8, true);

		for (let k = 0; k < 3; k++) {
			const po = off + 12 + k * 12;
			const x = view.getFloat32(po, true);
			const y = view.getFloat32(po + 4, true);
			const z = view.getFloat32(po + 8, true);
			vertices[vo + k * 3] = x;
			vertices[vo + k * 3 + 1] = y;
			vertices[vo + k * 3 + 2] = z;
			updateBounds(minB, maxB, x, y, z);
		}
		const nLen = Math.hypot(nx, ny, nz);
		if (!Number.isFinite(nLen) || nLen < 1e-6) {
			const c = computeTriNormal(vertices, vo);
			nx = c[0];
			ny = c[1];
			nz = c[2];
		} else {
			nx /= nLen;
			ny /= nLen;
			nz /= nLen;
		}
		for (let k = 0; k < 3; k++) {
			normals[vo + k * 3] = nx;
			normals[vo + k * 3 + 1] = ny;
			normals[vo + k * 3 + 2] = nz;
		}
	}

	return {
		format: "stl_binary",
		triangleCount: triCount,
		vertices,
		normals,
		boundsMin: minB[0] === Infinity ? [0, 0, 0] : minB,
		boundsMax: maxB[0] === -Infinity ? [0, 0, 0] : maxB,
	};
}

export function parseAsciiStlTriangles(bytes: Uint8Array): ParsedSurfaceMesh {
	const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
	const vertexRegex =
		/vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
	const coords: number[] = [];
	let match: RegExpExecArray | null;
	while ((match = vertexRegex.exec(text)) !== null) {
		coords.push(
			Number.parseFloat(match[1] ?? "0"),
			Number.parseFloat(match[2] ?? "0"),
			Number.parseFloat(match[3] ?? "0"),
		);
	}
	const triCount = Math.floor(coords.length / 9);
	const vertices = new Float32Array(triCount * 9);
	const normals = new Float32Array(triCount * 9);
	const minB: [number, number, number] = [Infinity, Infinity, Infinity];
	const maxB: [number, number, number] = [-Infinity, -Infinity, -Infinity];

	for (let t = 0; t < triCount; t++) {
		const vo = t * 9;
		for (let k = 0; k < 9; k++) {
			const val = coords[vo + k] ?? 0;
			vertices[vo + k] = val;
		}
		for (let k = 0; k < 3; k++) {
			updateBounds(
				minB,
				maxB,
				vertices[vo + k * 3] ?? 0,
				vertices[vo + k * 3 + 1] ?? 0,
				vertices[vo + k * 3 + 2] ?? 0,
			);
		}
		const n = computeTriNormal(vertices, vo);
		for (let k = 0; k < 3; k++) {
			normals[vo + k * 3] = n[0];
			normals[vo + k * 3 + 1] = n[1];
			normals[vo + k * 3 + 2] = n[2];
		}
	}

	return {
		format: "stl_ascii",
		triangleCount: triCount,
		vertices,
		normals,
		boundsMin: minB[0] === Infinity ? [0, 0, 0] : minB,
		boundsMax: maxB[0] === -Infinity ? [0, 0, 0] : maxB,
	};
}

function plyScalarByteSize(typeName: string): number {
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
			return 4;
	}
}

function readPlyScalar(
	view: DataView,
	offset: number,
	typeName: string,
	littleEndian: boolean,
): number {
	switch (typeName) {
		case "char":
		case "int8":
			return view.getInt8(offset);
		case "uchar":
		case "uint8":
			return view.getUint8(offset);
		case "short":
		case "int16":
			return view.getInt16(offset, littleEndian);
		case "ushort":
		case "uint16":
			return view.getUint16(offset, littleEndian);
		case "int":
		case "int32":
			return view.getInt32(offset, littleEndian);
		case "uint":
		case "uint32":
			return view.getUint32(offset, littleEndian);
		case "double":
		case "float64":
			return view.getFloat64(offset, littleEndian);
		default:
			return view.getFloat32(offset, littleEndian);
	}
}

export function parsePlySurfaceMesh(bytes: Uint8Array): ParsedSurfaceMesh {
	const probe = decodeAscii(bytes, 0, Math.min(bytes.length, 4096));
	const endIdx = probe.indexOf("end_header");
	if (endIdx < 0) {
		throw new Error("Некорректный PLY: отсутствует end_header.");
	}
	const afterEnd = probe.indexOf("\n", endIdx);
	const headerByteLen = afterEnd >= 0 ? afterEnd + 1 : endIdx + "end_header".length;
	const headerText = probe.slice(0, headerByteLen);
	const lines = headerText.split(/\r?\n/);

	let format: "ascii" | "binary_little_endian" | "binary_big_endian" = "ascii";
	let vertexCount = 0;
	let faceCount = 0;
	let currentElement = "";
	const vertexProps: Array<{ name: string; type: string }> = [];
	const faceProps: Array<
		| { kind: "list"; name: string; countType: string; itemType: string }
		| { kind: "scalar"; name: string; type: string }
	> = [];

	for (const rawLine of lines) {
		const parts = rawLine.trim().split(/\s+/);
		if (parts[0] === "format") {
			if (parts[1] === "binary_little_endian") format = "binary_little_endian";
			else if (parts[1] === "binary_big_endian") format = "binary_big_endian";
		} else if (parts[0] === "element") {
			currentElement = parts[1] ?? "";
			const countVal = Number.parseInt(parts[2] ?? "0", 10);
			if (currentElement === "vertex") vertexCount = countVal;
			else if (currentElement === "face") faceCount = countVal;
		} else if (parts[0] === "property") {
			if (currentElement === "vertex" && parts[1] && parts[2]) {
				vertexProps.push({ type: parts[1], name: parts[2] });
			} else if (currentElement === "face") {
				if (parts[1] === "list" && parts[2] && parts[3] && parts[4]) {
					faceProps.push({
						kind: "list",
						countType: parts[2],
						itemType: parts[3],
						name: parts[4],
					});
				} else if (parts[1] && parts[2]) {
					faceProps.push({ kind: "scalar", type: parts[1], name: parts[2] });
				}
			}
		}
	}

	const xIdx = vertexProps.findIndex((p) => p.name === "x");
	const yIdx = vertexProps.findIndex((p) => p.name === "y");
	const zIdx = vertexProps.findIndex((p) => p.name === "z");
	const vPositions = new Float32Array(vertexCount * 3);
	const minB: [number, number, number] = [Infinity, Infinity, Infinity];
	const maxB: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	const triangles: number[] = [];

	if (format === "ascii") {
		const body = new TextDecoder("utf-8", { fatal: false }).decode(
			bytes.subarray(headerByteLen),
		);
		const bodyLines = body.split(/\r?\n/).filter((l) => l.trim().length > 0);
		for (let i = 0; i < vertexCount && i < bodyLines.length; i++) {
			const toks = bodyLines[i]?.trim().split(/\s+/) ?? [];
			const x = Number.parseFloat(toks[xIdx >= 0 ? xIdx : 0] ?? "0");
			const y = Number.parseFloat(toks[yIdx >= 0 ? yIdx : 1] ?? "0");
			const z = Number.parseFloat(toks[zIdx >= 0 ? zIdx : 2] ?? "0");
			vPositions[i * 3] = x;
			vPositions[i * 3 + 1] = y;
			vPositions[i * 3 + 2] = z;
			updateBounds(minB, maxB, x, y, z);
		}
		for (let f = 0; f < faceCount && vertexCount + f < bodyLines.length; f++) {
			const toks = bodyLines[vertexCount + f]?.trim().split(/\s+/) ?? [];
			const n = Number.parseInt(toks[0] ?? "0", 10);
			if (n >= 3) {
				const i0 = Number.parseInt(toks[1] ?? "0", 10);
				for (let k = 1; k + 1 < n; k++) {
					const i1 = Number.parseInt(toks[1 + k] ?? "0", 10);
					const i2 = Number.parseInt(toks[2 + k] ?? "0", 10);
					triangles.push(i0, i1, i2);
				}
			}
		}
	} else {
		const le = format === "binary_little_endian";
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		let cursor = headerByteLen;
		for (let i = 0; i < vertexCount; i++) {
			let x = 0;
			let y = 0;
			let z = 0;
			for (let p = 0; p < vertexProps.length; p++) {
				const prop = vertexProps[p];
				if (!prop) continue;
				const sz = plyScalarByteSize(prop.type);
				if (cursor + sz > bytes.length) break;
				const val = readPlyScalar(view, cursor, prop.type, le);
				if (p === xIdx) x = val;
				else if (p === yIdx) y = val;
				else if (p === zIdx) z = val;
				cursor += sz;
			}
			vPositions[i * 3] = x;
			vPositions[i * 3 + 1] = y;
			vPositions[i * 3 + 2] = z;
			updateBounds(minB, maxB, x, y, z);
		}
		for (let f = 0; f < faceCount && cursor < bytes.length; f++) {
			for (const fp of faceProps) {
				if (fp.kind === "scalar") {
					cursor += plyScalarByteSize(fp.type);
					continue;
				}
				const cntSz = plyScalarByteSize(fp.countType);
				const itemSz = plyScalarByteSize(fp.itemType);
				if (cursor + cntSz > bytes.length) {
					cursor = bytes.length;
					break;
				}
				const n = readPlyScalar(view, cursor, fp.countType, le);
				cursor += cntSz;
				if (cursor + n * itemSz > bytes.length) {
					cursor = bytes.length;
					break;
				}
				if (
					(fp.name.includes("vertex") || fp.name === "indices") &&
					n >= 3
				) {
					const i0 = readPlyScalar(view, cursor, fp.itemType, le);
					for (let k = 1; k + 1 < n; k++) {
						const i1 = readPlyScalar(view, cursor + k * itemSz, fp.itemType, le);
						const i2 = readPlyScalar(view, cursor + (k + 1) * itemSz, fp.itemType, le);
						triangles.push(i0, i1, i2);
					}
				}
				cursor += n * itemSz;
			}
		}
	}

	const triCount = Math.floor(triangles.length / 3);
	const vertices = new Float32Array(triCount * 9);
	const normals = new Float32Array(triCount * 9);
	for (let t = 0; t < triCount; t++) {
		const vo = t * 9;
		const i0 = triangles[t * 3] ?? 0;
		const i1 = triangles[t * 3 + 1] ?? 0;
		const i2 = triangles[t * 3 + 2] ?? 0;
		for (let c = 0; c < 3; c++) {
			vertices[vo + c] = vPositions[i0 * 3 + c] ?? 0;
			vertices[vo + 3 + c] = vPositions[i1 * 3 + c] ?? 0;
			vertices[vo + 6 + c] = vPositions[i2 * 3 + c] ?? 0;
		}
		const n = computeTriNormal(vertices, vo);
		for (let k = 0; k < 3; k++) {
			normals[vo + k * 3] = n[0];
			normals[vo + k * 3 + 1] = n[1];
			normals[vo + k * 3 + 2] = n[2];
		}
	}

	return {
		format: format === "ascii" ? "ply_ascii" : "ply_binary_le",
		triangleCount: triCount,
		vertices,
		normals,
		boundsMin: minB[0] === Infinity ? [0, 0, 0] : minB,
		boundsMax: maxB[0] === -Infinity ? [0, 0, 0] : maxB,
	};
}

export function parseSurfaceMeshBytes(
	bytes: Uint8Array,
	fileName = "scan.stl",
): ParsedSurfaceMesh {
	const head = decodeAscii(bytes, 0, Math.min(bytes.length, 32)).toLowerCase();
	if (head.startsWith("ply") || fileName.toLowerCase().endsWith(".ply")) {
		return parsePlySurfaceMesh(bytes);
	}
	if (isBinaryStlBytes(bytes)) {
		return parseBinaryStlTriangles(bytes);
	}
	if (isLikelyAsciiStlBytes(bytes)) {
		return parseAsciiStlTriangles(bytes);
	}
	return parseBinaryStlTriangles(bytes);
}

/**
 * Generates an anonymized binary STL buffer (`DENTE-GUIDE-v1`) from triangles.
 */
export function buildBinaryStlFromTriangles(
	triangles: readonly StlTriangleInput[],
	headerTag = ANONYMIZED_STL_TAG,
): Uint8Array {
	const triCount = triangles.length;
	const out = new Uint8Array(84 + triCount * 50);
	for (let i = 0; i < headerTag.length && i < 80; i++) {
		out[i] = headerTag.charCodeAt(i);
	}
	const view = new DataView(out.buffer);
	view.setUint32(80, triCount, true);

	for (let i = 0; i < triCount; i++) {
		const tri = triangles[i];
		if (!tri) continue;
		const off = 84 + i * 50;
		view.setFloat32(off, tri.normal[0], true);
		view.setFloat32(off + 4, tri.normal[1], true);
		view.setFloat32(off + 8, tri.normal[2], true);
		view.setFloat32(off + 12, tri.v0[0], true);
		view.setFloat32(off + 16, tri.v0[1], true);
		view.setFloat32(off + 20, tri.v0[2], true);
		view.setFloat32(off + 24, tri.v1[0], true);
		view.setFloat32(off + 28, tri.v1[1], true);
		view.setFloat32(off + 32, tri.v1[2], true);
		view.setFloat32(off + 36, tri.v2[0], true);
		view.setFloat32(off + 40, tri.v2[1], true);
		view.setFloat32(off + 44, tri.v2[2], true);
		view.setUint16(off + 48, 0, true);
	}
	return out;
}
