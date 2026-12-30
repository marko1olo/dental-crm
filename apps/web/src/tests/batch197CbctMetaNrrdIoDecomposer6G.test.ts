import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as facade from "../components/radiology/mpr/cbctMetaNrrdIo";
import {
	classifyVolumeMetaNrrdFileName,
	parseMetaImageVolume,
	parseMetaImageVolumeAsync,
	parseNrrdVolume,
	parseNrrdVolumeAsync,
	VolumeMetaNrrdError,
	type ScalarDataType,
	type VolumeIoParseOptions,
	type VolumeMetaNrrdErrorCode,
	type VolumeMetaNrrdKind,
} from "../components/radiology/mpr/cbctMetaNrrdIo";
import { parseMetaImageHeaderAndPayload } from "../components/radiology/mpr/metaNrrdIo/metaImageFormat";
import { parseNrrdHeaderAndPayload } from "../components/radiology/mpr/metaNrrdIo/nrrdFormat";
import {
	decodeAsciiScalarsToInt16,
	toUint8View,
	validate3DDimensions,
} from "../components/radiology/mpr/metaNrrdIo/scalarDecoders";

function concatBytes(header: string, body: Uint8Array): Uint8Array {
	const headBytes = new TextEncoder().encode(header);
	const out = new Uint8Array(headBytes.byteLength + body.byteLength);
	out.set(headBytes, 0);
	out.set(body, headBytes.byteLength);
	return out;
}

async function compressBytes(raw: Uint8Array, format: "gzip" | "deflate"): Promise<Uint8Array> {
	const owned = new Uint8Array(raw.byteLength);
	owned.set(raw);
	const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
		start(controller) {
			controller.enqueue(owned);
			controller.close();
		},
	}).pipeThrough(new CompressionStream(format));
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
	let off = 0;
	for (const part of parts) {
		out.set(part, off);
		off += part.byteLength;
	}
	return out;
}

function expectMetaNrrdError(fn: () => unknown, expectedCode: VolumeMetaNrrdErrorCode): void {
	assert.throws(
		fn,
		(err: unknown) => err instanceof VolumeMetaNrrdError && err.code === expectedCode && /[а-яё]/i.test(err.message),
	);
}

describe("Batch197 cbctMetaNrrdIo /decomposer parity, zero-copy & bounds-guards (synthetic 152-FZ)", () => {
	it("preserves exact facade export surface and exercises every public API contract", () => {
		assert.deepEqual(Object.keys(facade).sort(), [
			"VolumeMetaNrrdError",
			"classifyVolumeMetaNrrdFileName",
			"parseMetaImageVolume",
			"parseMetaImageVolumeAsync",
			"parseNrrdVolume",
			"parseNrrdVolumeAsync",
		]);

		const kinds: readonly VolumeMetaNrrdKind[] = [
			classifyVolumeMetaNrrdFileName("study.nrrd"),
			classifyVolumeMetaNrrdFileName("study.mhd"),
			classifyVolumeMetaNrrdFileName("study.mha"),
			classifyVolumeMetaNrrdFileName("study.bin"),
		];
		assert.deepEqual(kinds, ["nrrd", "mhd", "mha", "other"]);

		const dtypeCheck: ScalarDataType = "int16";
		const optsCheck: VolumeIoParseOptions = { id: "parity-check", maxVoxels: 64 };
		const typedVol = parseNrrdVolume(
			concatBytes(
				`NRRD0004\ntype: ${dtypeCheck}\ndimension: 3\nsizes: 2 1 1\nencoding: raw\n\n`,
				new Uint8Array([42, 0, 84, 0]),
			),
			optsCheck,
		);
		assert.equal(typedVol.id, "parity-check");
		assert.deepEqual(Array.from(typedVol.data ?? []), [42, 84]);
	});

	it("keeps zero-copy backing buffer views for input and embedded NRRD/MHA payloads", () => {
		const backing = new Uint8Array(16 + 256);
		const nrrdText = [
			"NRRD0004",
			"type: short",
			"dimension: 3",
			"sizes: 2 2 1",
			"endian: little",
			"encoding: raw",
			"",
			"",
		].join("\n");
		const encodedNrrd = concatBytes(nrrdText, new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0]));
		backing.set(encodedNrrd, 16);
		const slicedInput = backing.subarray(16, 16 + encodedNrrd.byteLength);

		const viewed = toUint8View(slicedInput);
		assert.equal(viewed.buffer, backing.buffer);
		assert.equal(viewed.byteOffset, 16);
		assert.equal(viewed.byteLength, encodedNrrd.byteLength);

		const nrrdHeader = parseNrrdHeaderAndPayload(viewed);
		assert.equal(nrrdHeader.payloadBytes.buffer, backing.buffer);
		assert.equal(nrrdHeader.payloadBytes.byteOffset, 16 + nrrdText.length);
		assert.equal(nrrdHeader.payloadBytes.byteLength, 8);

		const snapshot = backing.slice();
		const parsedNrrd = parseNrrdVolume(slicedInput, { id: "zc-nrrd" });
		assert.deepEqual(Array.from(parsedNrrd.data ?? []), [1, 2, 3, 4]);
		assert.deepEqual(Array.from(backing), Array.from(snapshot));

		const mhaText = [
			"ObjectType = Image",
			"NDims = 3",
			"DimSize = 2 1 2",
			"ElementType = MET_SHORT",
			"ElementDataFile = LOCAL",
			"",
		].join("\n");
		const mhaBytes = concatBytes(mhaText, new Uint8Array([10, 0, 20, 0, 30, 0, 40, 0]));
		const mhaHeader = parseMetaImageHeaderAndPayload(mhaBytes, undefined, false);
		assert.equal(mhaHeader.payloadBytes.buffer, mhaBytes.buffer);
		assert.equal(mhaHeader.payloadBytes.byteOffset, mhaText.length);
		assert.equal(mhaHeader.payloadBytes.byteLength, 8);
	});

	it("decodes raw LE/BE int16, uint16, and float32 NRRD with oblique space directions and origin precision", () => {
		const u16Buf = new ArrayBuffer(16);
		const u16View = new DataView(u16Buf);
		[0, 100, 500, 1000, 1500, 2000, 3000, 40000].forEach((v, i) => u16View.setUint16(i * 2, v, true));
		const nrrdU16Header = [
			"NRRD0005",
			"type: uint16",
			"dimension: 3",
			"sizes: 2 2 2",
			"space directions: (0.3,0.4,0) (0,0.6,0.8) (0,0,0.5)",
			"space origin: (-12.5, 4.25, 0.75)",
			"endian: little",
			"encoding: raw",
			"",
			"",
		].join("\n");
		const volU16 = parseNrrdVolume(concatBytes(nrrdU16Header, new Uint8Array(u16Buf)), {
			id: "nrrd-u16-oblique",
			rescaleSlope: 1,
			rescaleIntercept: -1000,
		});
		assert.ok(Math.abs(volU16.spacingMm.x - 0.5) < 1e-12);
		assert.ok(Math.abs(volU16.spacingMm.y - 1.0) < 1e-12);
		assert.ok(Math.abs(volU16.spacingMm.z - 0.5) < 1e-12);
		assert.deepEqual(volU16.originMm, { x: -12.5, y: 4.25, z: 0.75 });
		assert.deepEqual(Array.from(volU16.data ?? []), [-1000, -900, -500, 0, 500, 1000, 2000, 32767]);
		assert.equal(volU16.minHU, -1000);
		assert.equal(volU16.maxHU, 32767);

		const i16BeBuf = new ArrayBuffer(8);
		const i16BeView = new DataView(i16BeBuf);
		[-1024, 0, 512, 2048].forEach((v, i) => i16BeView.setInt16(i * 2, v, false));
		const nrrdBeHeader = [
			"NRRD0004",
			"type: short",
			"dimension: 3",
			"sizes: 2 2 1",
			"spacings: 0.2 0.25 0.5",
			"endian: big",
			"encoding: raw",
			"",
			"",
		].join("\n");
		const volBe = parseNrrdVolume(concatBytes(nrrdBeHeader, new Uint8Array(i16BeBuf)));
		assert.deepEqual(Array.from(volBe.data ?? []), [-1024, 0, 512, 2048]);
		assert.deepEqual(volBe.spacingMm, { x: 0.2, y: 0.25, z: 0.5 });

		const f32BeBuf = new ArrayBuffer(16);
		const f32BeView = new DataView(f32BeBuf);
		[-500.4, 0.2, 12.6, 50000].forEach((v, i) => f32BeView.setFloat32(i * 4, v, false));
		const nrrdF32Header = [
			"NRRD0004",
			"type: float",
			"dimension: 3",
			"sizes: 2 2 1",
			"endian: big",
			"encoding: raw",
			"",
			"",
		].join("\n");
		const volF32 = parseNrrdVolume(concatBytes(nrrdF32Header, new Uint8Array(f32BeBuf)));
		assert.deepEqual(Array.from(volF32.data ?? []), [-500, 0, 13, 32767]);
	});

	it("handles CRLF NRRD separators, detached data files, and MetaImage ElementSize/Origin/ASCII", () => {
		const raw = new Int16Array([100, -100, 200, 300]);
		const crlfHeader =
			"NRRD0004\r\ntype: int16\r\ndimension: 3\r\nsizes: 2 2 1\r\nencoding: raw\r\n\r\n";
		const crlfVol = parseNrrdVolume(concatBytes(crlfHeader, new Uint8Array(raw.buffer)));
		assert.deepEqual(Array.from(crlfVol.data ?? []), [100, -100, 200, 300]);

		const detachedHeader = new TextEncoder().encode(
			"NRRD0004\ntype: int16\ndimension: 3\nsizes: 2 2 1\nencoding: raw\ndata file: external.raw\n",
		);
		expectMetaNrrdError(() => parseNrrdVolume(detachedHeader), "MISSING_DATA_BUFFER");
		const attachedVol = parseNrrdVolume(detachedHeader, { externalData: new Uint8Array(raw.buffer) });
		assert.deepEqual(Array.from(attachedVol.data ?? []), [100, -100, 200, 300]);

		const mhdHeader = [
			"ObjectType = Image",
			"NDims = 3",
			"BinaryData = True",
			"ElementByteOrderMSB = True",
			"ElementSize = 0.15 0.25 0.35",
			"Origin = -3 6 -9",
			"DimSize = 2 1 2",
			"ElementType = MET_USHORT",
			"ElementDataFile = external.raw",
		].join("\n");
		const beU16 = new ArrayBuffer(8);
		const dv = new DataView(beU16);
		[50, 150, 250, 350].forEach((v, i) => dv.setUint16(i * 2, v, false));
		const mhdVol = parseMetaImageVolume(mhdHeader, { externalData: beU16, id: "mhd-fallback" });
		assert.deepEqual(mhdVol.spacingMm, { x: 0.15, y: 0.25, z: 0.35 });
		assert.deepEqual(mhdVol.originMm, { x: -3, y: 6, z: -9 });
		assert.deepEqual(Array.from(mhdVol.data ?? []), [50, 150, 250, 350]);

		const asciiMha = new TextEncoder().encode(
			[
				"ObjectType = Image",
				"NDims = 3",
				"BinaryData = False",
				"DimSize = 2 2 1",
				"ElementType = MET_SHORT",
				"ElementDataFile = LOCAL",
				"-200, 0; 250 1200",
			].join("\n"),
		);
		const asciiMhaVol = parseMetaImageVolume(asciiMha);
		assert.deepEqual(Array.from(asciiMhaVol.data ?? []), [-200, 0, 250, 1200]);
	});

	it("blocks malformed headers (0B, missing \\n\\n, negative/giant dims, pre-alloc ASCII bomb) without OOM", () => {
		// 0-byte and short inputs
		expectMetaNrrdError(() => parseNrrdVolume(new Uint8Array(0)), "TRUNCATED_HEADER");
		expectMetaNrrdError(() => parseNrrdVolume(new TextEncoder().encode("NRRD00")), "TRUNCATED_HEADER");
		expectMetaNrrdError(() => parseMetaImageVolume(new Uint8Array(0)), "TRUNCATED_HEADER");
		expectMetaNrrdError(() => parseMetaImageVolume("   \n\t  "), "TRUNCATED_HEADER");

		// Valid NRRD header without blank-line separator
		expectMetaNrrdError(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 3\nsizes: 2 2 2\nencoding: raw\n",
					),
				),
			"TRUNCATED_DATA",
		);

		// MetaImage LOCAL without trailing newline
		expectMetaNrrdError(
			() =>
				parseMetaImageVolume(
					new TextEncoder().encode(
						"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementType = MET_SHORT\nElementDataFile = LOCAL",
					),
				),
			"TRUNCATED_DATA",
		);

		// Negative, zero, fractional, and giant overflow dimensions
		for (const badDims of [
			[-2, 2, 2],
			[-1, 2, 2],
			[0, 2, 2],
			[2.5, 2, 2],
		] as const) {
			assert.throws(
				() => validate3DDimensions(badDims, "NRRD", 1_000_000),
				(err: unknown) =>
					err instanceof VolumeMetaNrrdError &&
					err.code === "INVALID_DIMENSIONS" &&
					err.message.includes("Некорректные размеры"),
			);
		}
		for (const overflowDims of [
			[100_000_000, 100_000_000, 2],
			[2_000_000, 2_000_000, 3_000_000],
		] as const) {
			assert.throws(
				() => validate3DDimensions(overflowDims, "NRRD", 1_000_000),
				(err: unknown) =>
					err instanceof VolumeMetaNrrdError &&
					err.code === "INVALID_DIMENSIONS" &&
					err.message.includes("Переполнение"),
			);
		}
		expectMetaNrrdError(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 3\nsizes: 10000 10000 1000\nencoding: raw\n\n00",
					),
				),
			"VOXEL_LIMIT_EXCEEDED",
		);
		expectMetaNrrdError(
			() =>
				parseMetaImageVolume(
					"ObjectType = Image\nNDims = 3\nDimSize = 10000 10000 1000\nElementType = MET_SHORT\nElementDataFile = x.raw",
					{ externalData: new Uint8Array(16) },
				),
			"VOXEL_LIMIT_EXCEEDED",
		);

		// Tiny ASCII payload declaring 500x500x500 (125M voxels < 256M cap) must fail BEFORE allocating 250 MB Int16Array
		const startMem = process.memoryUsage();
		const startTotalBytes = startMem.heapUsed + startMem.arrayBuffers;
		const tinyAsciiNrrd = new TextEncoder().encode(
			"NRRD0004\ntype: short\ndimension: 3\nsizes: 500 500 500\nencoding: ascii\n\n1 2 3 4 5",
		);
		expectMetaNrrdError(() => parseNrrdVolume(tinyAsciiNrrd), "TRUNCATED_DATA");
		assert.throws(
			() =>
				decodeAsciiScalarsToInt16({
					payloadBytes: new Uint8Array([0x31, 0x20, 0x32]),
					totalVoxels: 3,
					rescaleSlope: 1,
					rescaleIntercept: 0,
					formatLabel: "NRRD",
				}),
			(err: unknown) =>
				err instanceof VolumeMetaNrrdError &&
				err.code === "TRUNCATED_DATA" &&
				err.message.includes("требуется не менее 5"),
		);
		const endMem = process.memoryUsage();
		const totalDeltaMb = (endMem.heapUsed + endMem.arrayBuffers - startTotalBytes) / (1024 * 1024);
		assert.ok(totalDeltaMb < 64, `Expected tiny memory delta (<64 MB), got ${totalDeltaMb.toFixed(1)} MB`);
	});

	it("supports async gzip NRRD, uncompressed & zlib MetaImage, and rejects compressed bombs", async () => {
		const values = new Int16Array([-900, -100, 0, 200, 500, 900, 1400, 2200]);
		const rawBytes = new Uint8Array(values.buffer);

		// Uncompressed MetaImage through async entry (single-pass header parse)
		const mhaPlainHeader = [
			"ObjectType = Image",
			"NDims = 3",
			"DimSize = 2 2 2",
			"ElementType = MET_SHORT",
			"ElementSpacing = 0.2 0.2 0.2",
			"ElementDataFile = LOCAL",
			"",
		].join("\n");
		const mhaPlainVol = await parseMetaImageVolumeAsync(concatBytes(mhaPlainHeader, rawBytes), {
			id: "mha-async-plain",
		});
		assert.deepEqual(Array.from(mhaPlainVol.data ?? []), Array.from(values));

		// Gzip NRRD roundtrip
		const gz = await compressBytes(rawBytes, "gzip");
		const nrrdGzHeader = [
			"NRRD0005",
			"type: short",
			"dimension: 3",
			"sizes: 2 2 2",
			"encoding: gzip",
			"endian: little",
			"",
			"",
		].join("\n");
		const nrrdGzVol = await parseNrrdVolumeAsync(concatBytes(nrrdGzHeader, gz), { id: "gz-ok" });
		assert.deepEqual(Array.from(nrrdGzVol.data ?? []), Array.from(values));

		// Zlib MetaImage roundtrip with explicit CompressedDataSize
		const zlib = await compressBytes(rawBytes, "deflate");
		const mhaZlibHeader = [
			"ObjectType = Image",
			"NDims = 3",
			"BinaryData = True",
			"CompressedData = True",
			`CompressedDataSize = ${zlib.byteLength}`,
			"DimSize = 2 2 2",
			"ElementType = MET_SHORT",
			"ElementDataFile = LOCAL",
			"",
		].join("\n");
		const mhaZlibVol = await parseMetaImageVolumeAsync(concatBytes(mhaZlibHeader, zlib), { id: "zlib-ok" });
		assert.deepEqual(Array.from(mhaZlibVol.data ?? []), Array.from(values));

		// Gzip bomb guard
		const bomb = await compressBytes(new Uint8Array(64 * 1024), "gzip");
		await assert.rejects(
			() => parseNrrdVolumeAsync(concatBytes(nrrdGzHeader, bomb)),
			(err: unknown) => err instanceof VolumeMetaNrrdError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);
	});
});
