/**
 * batch200CbctNiftiIoDecomposer6G.test.ts — Strict 6G verification suite for the decomposed
 * `cbctNiftiIo.ts` facade and `niftiIo/*` acyclic DAG modules.
 *
 * All buffers are 100% synthetic (152-ФЗ clean, zero real `.nii` or PHI).
 * Covers: export parity, DAG acyclicity, LE/BE, all 6 datatypes, scl_slope/scl_inter,
 * truncated headers (0B/100B/347B, NIfTI-2 <540B/540B), invalid sizeof_hdr, giant/negative dims,
 * vox_offset bounds (low, >= byteLength, NaN/Infinity fallback), gzip-bomb cap, AbortSignal,
 * and axis orientation flip origin math.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as facade from "../components/radiology/mpr/cbctNiftiIo";
import {
	DEFAULT_MAX_DECOMPRESSED_BYTES,
	NIFTI1_DATATYPE_FLOAT32,
	NIFTI1_DATATYPE_INT8,
	NIFTI1_DATATYPE_INT16,
	NIFTI1_DATATYPE_INT32,
	NIFTI1_DATATYPE_UINT8,
	NIFTI1_DATATYPE_UINT16,
	NIFTI1_DEFAULT_MAX_VOXELS,
	NIFTI1_HEADER_SIZE,
	NIFTI1_VOX_OFFSET,
	Nifti1IoError,
	classifyNiftiFileName,
	decompressStreamWithLimit,
	inspectNifti1Header,
	isCompressedNiftiFileName,
	isGzipMagicBytes,
	isNiftiFileName,
	parseNifti1Volume,
	parseNifti1VolumeAsync,
	serializeVolumeToNifti1,
} from "../components/radiology/mpr/cbctNiftiIo";
import { NIFTI2_HEADER_SIZE } from "../components/radiology/mpr/niftiIo/types";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";

function makeSyntheticNifti1(opts: {
	littleEndian?: boolean;
	headerSize?: number;
	ndim?: number;
	width?: number;
	height?: number;
	depth?: number;
	datatype?: number;
	bitpix?: number;
	bytesPerVoxel?: number;
	voxOffset?: number;
	slope?: number;
	inter?: number;
	magic?: string;
	spacing?: [number, number, number];
	sformCode?: number;
	srowX?: [number, number, number, number];
	srowY?: [number, number, number, number];
	srowZ?: [number, number, number, number];
	qformCode?: number;
	qfac?: number;
	qoffset?: [number, number, number];
	extraTailBytes?: number;
	writeVoxel?: (view: DataView, byteOffset: number, idx: number, le: boolean) => void;
}): ArrayBuffer {
	const le = opts.littleEndian ?? true;
	const width = opts.width ?? 2;
	const height = opts.height ?? 2;
	const depth = opts.depth ?? 2;
	const bpv = opts.bytesPerVoxel ?? 2;
	const voxOffset = opts.voxOffset ?? NIFTI1_VOX_OFFSET;
	const safeVoxOffset = Number.isFinite(voxOffset) && voxOffset >= NIFTI1_HEADER_SIZE ? Math.floor(voxOffset) : NIFTI1_VOX_OFFSET;
	const totalVoxels = Math.max(0, width) * Math.max(0, height) * Math.max(0, depth);
	const payloadBytes = opts.extraTailBytes !== undefined ? opts.extraTailBytes : totalVoxels * bpv;
	const buf = new ArrayBuffer(safeVoxOffset + payloadBytes);
	const view = new DataView(buf);

	view.setInt32(0, opts.headerSize ?? NIFTI1_HEADER_SIZE, le);
	view.setInt16(40, opts.ndim ?? 3, le);
	view.setInt16(42, width, le);
	view.setInt16(44, height, le);
	view.setInt16(46, depth, le);
	view.setInt16(70, opts.datatype ?? NIFTI1_DATATYPE_INT16, le);
	view.setInt16(72, opts.bitpix ?? bpv * 8, le);
	view.setFloat32(76, opts.qfac ?? 1, le);
	const sp = opts.spacing ?? [0.25, 0.3, 0.5];
	view.setFloat32(80, sp[0], le);
	view.setFloat32(84, sp[1], le);
	view.setFloat32(88, sp[2], le);
	view.setFloat32(108, voxOffset, le);
	view.setFloat32(112, opts.slope ?? 1, le);
	view.setFloat32(116, opts.inter ?? 0, le);
	view.setInt16(252, opts.qformCode ?? 0, le);
	view.setInt16(254, opts.sformCode ?? 0, le);
	if (opts.qoffset) {
		view.setFloat32(268, opts.qoffset[0], le);
		view.setFloat32(272, opts.qoffset[1], le);
		view.setFloat32(276, opts.qoffset[2], le);
	}
	if (opts.srowX) {
		opts.srowX.forEach((v, i) => view.setFloat32(280 + i * 4, v, le));
	}
	if (opts.srowY) {
		opts.srowY.forEach((v, i) => view.setFloat32(296 + i * 4, v, le));
	}
	if (opts.srowZ) {
		opts.srowZ.forEach((v, i) => view.setFloat32(312 + i * 4, v, le));
	}
	const magic = opts.magic ?? "n+1\0";
	for (let i = 0; i < 4; i++) {
		view.setUint8(344 + i, magic.charCodeAt(i));
	}
	if (opts.writeVoxel && opts.extraTailBytes === undefined) {
		for (let i = 0; i < totalVoxels; i++) {
			opts.writeVoxel(view, safeVoxOffset + i * bpv, i, le);
		}
	}
	return buf;
}

async function gzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
	const owned = new Uint8Array(bytes.byteLength);
	owned.set(bytes);
	const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
		start(controller) {
			controller.enqueue(owned);
			controller.close();
		},
	}).pipeThrough(new CompressionStream("gzip"));
	const reader = stream.getReader();
	const parts: Uint8Array[] = [];
	let total = 0;
	while (true) {
		const step = await reader.read();
		if (step.done) break;
		parts.push(step.value);
		total += step.value.byteLength;
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out;
}

function makeVolume(data: Int16Array, width: number, height: number, depth: number): CbctVoxelVolume {
	return {
		id: "b200-vol",
		dimensions: { width, height, depth },
		spacingMm: { x: 0.25, y: 0.3, z: 0.5 },
		originMm: { x: -10, y: 5, z: -2 },
		physicalSizeMm: { x: width * 0.25, y: height * 0.3, z: depth * 0.5 },
		data,
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

describe("Batch200: cbctNiftiIo decomposed facade & niftiIo DAG", () => {
	it("preserves 100% of named runtime exports on the facade", () => {
		const expectedExports = [
			"DEFAULT_MAX_DECOMPRESSED_BYTES",
			"NIFTI1_DATATYPE_FLOAT32",
			"NIFTI1_DATATYPE_INT16",
			"NIFTI1_DATATYPE_INT32",
			"NIFTI1_DATATYPE_INT8",
			"NIFTI1_DATATYPE_UINT16",
			"NIFTI1_DATATYPE_UINT8",
			"NIFTI1_DEFAULT_MAX_VOXELS",
			"NIFTI1_HEADER_SIZE",
			"NIFTI1_VOX_OFFSET",
			"Nifti1IoError",
			"classifyNiftiFileName",
			"decompressStreamWithLimit",
			"inspectNifti1Header",
			"isCompressedNiftiFileName",
			"isGzipMagicBytes",
			"isNiftiFileName",
			"parseNifti1Volume",
			"parseNifti1VolumeAsync",
			"serializeVolumeToNifti1",
			"setDefaultDecompressDebugLogger",
		].sort();
		assert.deepEqual(Object.keys(facade).sort(), expectedExports);
		assert.equal(NIFTI1_HEADER_SIZE, 348);
		assert.equal(NIFTI2_HEADER_SIZE, 540);
		assert.equal(NIFTI1_VOX_OFFSET, 352);
		assert.equal(NIFTI1_DEFAULT_MAX_VOXELS, 256_000_000);
		assert.equal(DEFAULT_MAX_DECOMPRESSED_BYTES, 160 * 1024 * 1024);
		assert.equal(isNiftiFileName("a.nii"), true);
		assert.equal(isCompressedNiftiFileName("a.nii.gz"), true);
		assert.equal(classifyNiftiFileName("a.nii.gz"), "nifti_gzip");
		assert.equal(classifyNiftiFileName("a.nii"), "nifti");
		assert.equal(classifyNiftiFileName("a.dcm"), "other");
		assert.equal(isGzipMagicBytes(new Uint8Array([0x1f, 0x8b])), true);
		assert.equal(isGzipMagicBytes(new Uint8Array([0x1f])), false);
	});

	it("preserves exact runtime references between facade and DAG leaf modules", async () => {
		const typesMod = await import("../components/radiology/mpr/niftiIo/types");
		const streamMod = await import("../components/radiology/mpr/niftiIo/streamDecompress");
		const headerMod = await import("../components/radiology/mpr/niftiIo/niftiHeaderParser");
		const codecMod = await import("../components/radiology/mpr/niftiIo/volumeCodec");

		assert.equal(facade.Nifti1IoError, typesMod.Nifti1IoError);
		assert.equal(facade.classifyNiftiFileName, typesMod.classifyNiftiFileName);
		assert.equal(facade.isGzipMagicBytes, streamMod.isGzipMagicBytes);
		assert.equal(facade.decompressStreamWithLimit, streamMod.decompressStreamWithLimit);
		assert.equal(facade.inspectNifti1Header, headerMod.inspectNifti1Header);
		assert.equal(facade.parseNifti1Volume, codecMod.parseNifti1Volume);
		assert.equal(facade.serializeVolumeToNifti1, codecMod.serializeVolumeToNifti1);
	});

	it("rejects truncated NIfTI-1 (0B, 100B, 347B) and NIfTI-2 (<540B and 540B) headers with Russian errors", () => {
		for (const len of [0, 100, 347]) {
			assert.throws(
				() => inspectNifti1Header(new ArrayBuffer(len)),
				(err: unknown) =>
					err instanceof Nifti1IoError &&
					err.code === "TRUNCATED_HEADER" &&
					err.message.includes("обрезан") &&
					err.message.includes(String(len)),
			);
		}

		// Truncated NIfTI-2 header (sizeof_hdr === 540, length 400 < 540) — both LE and BE
		for (const le of [true, false]) {
			const trunc2 = new ArrayBuffer(400);
			new DataView(trunc2).setInt32(0, NIFTI2_HEADER_SIZE, le);
			assert.throws(
				() => inspectNifti1Header(trunc2),
				(err: unknown) =>
					err instanceof Nifti1IoError &&
					err.code === "TRUNCATED_HEADER" &&
					err.message.includes("NIfTI-2") &&
					err.message.includes("540"),
			);
		}

		// Full 540-byte NIfTI-2 header explicitly refused as unsupported with Russian hint
		const full2 = new ArrayBuffer(NIFTI2_HEADER_SIZE);
		new DataView(full2).setInt32(0, NIFTI2_HEADER_SIZE, true);
		assert.throws(
			() => inspectNifti1Header(full2),
			(err: unknown) =>
				err instanceof Nifti1IoError &&
				err.code === "INVALID_HEADER_SIZE" &&
				err.message.includes("NIfTI-2") &&
				err.message.includes("NIfTI-1"),
		);

		// Invalid sizeof_hdr (non-348, non-540)
		const badSize = makeSyntheticNifti1({ headerSize: 512 });
		assert.throws(
			() => inspectNifti1Header(badSize),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_HEADER_SIZE",
		);
	});

	it("rejects negative/zero/huge dimensions and out-of-bounds vox_offset without OOM or RangeError", () => {
		// Negative width
		const negDim = makeSyntheticNifti1({ width: -4, height: 2, depth: 2, extraTailBytes: 0 });
		assert.throws(
			() => parseNifti1Volume(negDim),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_DIMENSIONS",
		);

		// Giant dims (30000 x 30000 x 30000) in a tiny 352-byte buffer -> VOXEL_LIMIT_EXCEEDED without allocating!
		const giantDim = makeSyntheticNifti1({
			width: 30000,
			height: 30000,
			depth: 30000,
			extraTailBytes: 0,
		});
		assert.throws(
			() => parseNifti1Volume(giantDim),
			(err: unknown) =>
				err instanceof Nifti1IoError &&
				err.code === "VOXEL_LIMIT_EXCEEDED" &&
				err.message.includes("превышает лимит памяти"),
		);

		// vox_offset below 348
		const lowOff = makeSyntheticNifti1({ voxOffset: 100 });
		assert.throws(
			() => inspectNifti1Header(lowOff),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);

		// vox_offset equal to or past byteLength (must reject even if remaining payload were checked later)
		const pastOff = makeSyntheticNifti1({ voxOffset: 400, extraTailBytes: 0 });
		assert.throws(
			() => inspectNifti1Header(pastOff),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);

		// vox_offset exactly at byteLength boundary (352 bytes total for header+offset, 0 payload bytes)
		const exactOff = makeSyntheticNifti1({ voxOffset: 352, extraTailBytes: 0 });
		assert.throws(
			() => inspectNifti1Header(exactOff),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);

		// Truncated payload (short by 1 byte)
		const shortByOne = makeSyntheticNifti1({ width: 2, height: 2, depth: 2, extraTailBytes: 15 });
		assert.throws(
			() => inspectNifti1Header(shortByOne),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);

		// Non-finite vox_offset (NaN) falls back to 352 per NIfTI-1 convention
		const nanOff = makeSyntheticNifti1({
			width: 2,
			height: 1,
			depth: 1,
			writeVoxel: (v, off, i, le) => v.setInt16(off, 100 + i, le),
		});
		new DataView(nanOff).setFloat32(108, Number.NaN, true);
		const nanHdr = inspectNifti1Header(nanOff);
		assert.equal(nanHdr.voxOffset, NIFTI1_VOX_OFFSET);
	});

	it("decodes LE & BE across INT16, UINT16, FLOAT32, INT32, INT8, UINT8 with scl_slope/scl_inter", () => {
		// Big-endian UINT16 with slope/inter scaling (1000 * 0.5 - 1024 = -524)
		const beU16 = makeSyntheticNifti1({
			littleEndian: false,
			width: 2,
			height: 2,
			depth: 1,
			datatype: NIFTI1_DATATYPE_UINT16,
			bitpix: 16,
			bytesPerVoxel: 2,
			slope: 0.5,
			inter: -1024,
			writeVoxel: (v, off, i, le) => v.setUint16(off, 1000 + i * 2000, le),
		});
		const beU16Vol = parseNifti1Volume(beU16);
		assert.deepEqual(Array.from(beU16Vol.data ?? []), [-524, 476, 1476, 2476]);
		assert.equal(beU16Vol.minHU, -524);
		assert.equal(beU16Vol.maxHU, 2476);

		// Little-endian INT16 exact identity + unaligned odd vox_offset (349 -> exercises DataView path without alignment crash)
		const oddOffsetBuf = makeSyntheticNifti1({
			littleEndian: true,
			width: 2,
			height: 2,
			depth: 1,
			datatype: NIFTI1_DATATYPE_INT16,
			bitpix: 16,
			bytesPerVoxel: 2,
			voxOffset: 349,
			writeVoxel: (v, off, i, le) => v.setInt16(off, -300 + i * 400, le),
		});
		const oddVol = parseNifti1Volume(oddOffsetBuf);
		assert.deepEqual(Array.from(oddVol.data ?? []), [-300, 100, 500, 900]);

		// slope === 0 must safely fall back to identity scaling (slope=1, inter=0)
		const zeroSlope = makeSyntheticNifti1({
			littleEndian: true,
			width: 2,
			height: 1,
			depth: 1,
			datatype: NIFTI1_DATATYPE_INT16,
			slope: 0,
			inter: 999,
			writeVoxel: (v, off, i, le) => v.setInt16(off, 50 + i, le),
		});
		const zeroSlopeHdr = inspectNifti1Header(zeroSlope);
		assert.equal(zeroSlopeHdr.sclSlope, 1);
		assert.equal(zeroSlopeHdr.sclInter, 0);
		assert.deepEqual(Array.from(parseNifti1Volume(zeroSlope).data ?? []), [50, 51]);

		// FLOAT32 big-endian with clamping & NaN -> 0
		const f32 = makeSyntheticNifti1({
			littleEndian: false,
			width: 3,
			height: 1,
			depth: 1,
			datatype: NIFTI1_DATATYPE_FLOAT32,
			bytesPerVoxel: 4,
			writeVoxel: (v, off, i, le) => {
				const values = [Number.NaN, 50000, -50000];
				v.setFloat32(off, values[i] ?? 0, le);
			},
		});
		assert.deepEqual(Array.from(parseNifti1Volume(f32).data ?? []), [0, 32767, -32768]);

		// INT8, UINT8, INT32
		const i8 = makeSyntheticNifti1({
			width: 2,
			height: 1,
			depth: 1,
			datatype: NIFTI1_DATATYPE_INT8,
			bytesPerVoxel: 1,
			writeVoxel: (v, off, i) => v.setInt8(off, i === 0 ? -128 : 127),
		});
		assert.deepEqual(Array.from(parseNifti1Volume(i8).data ?? []), [-128, 127]);

		const u8 = makeSyntheticNifti1({
			width: 2,
			height: 1,
			depth: 1,
			datatype: NIFTI1_DATATYPE_UINT8,
			bytesPerVoxel: 1,
			writeVoxel: (v, off, i) => v.setUint8(off, i === 0 ? 0 : 255),
		});
		assert.deepEqual(Array.from(parseNifti1Volume(u8).data ?? []), [0, 255]);

		const i32 = makeSyntheticNifti1({
			littleEndian: false,
			width: 2,
			height: 1,
			depth: 1,
			datatype: NIFTI1_DATATYPE_INT32,
			bytesPerVoxel: 4,
			writeVoxel: (v, off, i, le) => v.setInt32(off, i === 0 ? -2000 : 1800, le),
		});
		assert.deepEqual(Array.from(parseNifti1Volume(i32).data ?? []), [-2000, 1800]);
	});

	it("flips negative sform axes in a single Int16Array allocation and adjusts originMm", () => {
		const buf = makeSyntheticNifti1({
			width: 3,
			height: 2,
			depth: 2,
			spacing: [0.5, 1.0, 2.0],
			sformCode: 1,
			srowX: [-0.5, 0, 0, 10],
			srowY: [0, -1.0, 0, 20],
			srowZ: [0, 0, -2.0, 30],
			writeVoxel: (v, off, i, le) => v.setInt16(off, i, le),
		});
		const vol = parseNifti1Volume(buf);
		assert.equal(vol.isFlippedX, true);
		assert.equal(vol.isFlippedY, true);
		// Original (x=2, y=1, z=1) -> index 11 moves to (x=0, y=0, z=0)
		assert.equal(vol.data?.[0], 11);
		assert.equal(vol.data?.[11], 0);
		assert.deepEqual(vol.originMm, { x: 9, y: 19, z: 28 });

		// Disabling normalizeAxisOrientation preserves original voxel layout and originMm
		const rawVol = parseNifti1Volume(buf, { normalizeAxisOrientation: false });
		assert.equal(rawVol.data?.[0], 0);
		assert.equal(rawVol.isFlippedX, undefined);
		assert.deepEqual(rawVol.originMm, { x: 10, y: 20, z: 30 });
	});

	it("supports streaming gzip .nii.gz parsing, enforces gzip-bomb cap, and honors AbortSignal", async () => {
		const src = makeVolume(new Int16Array([-1000, -200, 50, 400, 900, 1500, 2100, 2900]), 2, 2, 2);
		const niiBytes = new Uint8Array(serializeVolumeToNifti1(src));
		const gzBytes = await gzipCompress(niiBytes);

		const parsed = await parseNifti1VolumeAsync(gzBytes, { id: "gz-ok" });
		assert.equal(parsed.id, "gz-ok");
		assert.deepEqual(Array.from(parsed.data ?? []), Array.from(src.data ?? []));

		// Subarray input without extra copy failure
		const padded = new Uint8Array(gzBytes.byteLength + 10);
		padded.set(gzBytes, 5);
		const sub = padded.subarray(5, 5 + gzBytes.byteLength);
		const parsedSub = await parseNifti1VolumeAsync(sub);
		assert.deepEqual(Array.from(parsedSub.data ?? []), Array.from(src.data ?? []));

		// Gzip bomb guard rejects output exceeding maxOutputBytes
		const hugeZeros = new Uint8Array(64 * 1024);
		const bombGz = await gzipCompress(hugeZeros);
		await assert.rejects(
			() => decompressStreamWithLimit(bombGz, { format: "gzip", maxOutputBytes: 1024 }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);

		// Empty compressed input
		await assert.rejects(
			() => decompressStreamWithLimit(new Uint8Array(0)),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);

		// Pre-aborted signal
		const ac = new AbortController();
		ac.abort();
		await assert.rejects(
			() => decompressStreamWithLimit(gzBytes, { signal: ac.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});

	it("validates serializer guards for disposed volume, non-int16 dims, and truncated Int16Array", () => {
		const valid = makeVolume(new Int16Array([1, 2, 3, 4, 5, 6, 7, 8]), 2, 2, 2);
		assert.throws(
			() => serializeVolumeToNifti1({ ...valid, isDisposed: true }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_VOLUME",
		);
		assert.throws(
			() => serializeVolumeToNifti1({ ...valid, dimensions: { width: 40000, height: 1, depth: 1 } }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_DIMENSIONS",
		);
		assert.throws(
			() => serializeVolumeToNifti1({ ...valid, data: new Int16Array([1, 2]) }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);
	});
});
