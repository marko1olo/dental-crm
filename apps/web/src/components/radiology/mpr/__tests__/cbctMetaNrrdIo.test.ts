import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	classifyVolumeMetaNrrdFileName,
	parseMetaImageVolume,
	parseNrrdVolume,
	VolumeMetaNrrdError,
} from "../cbctMetaNrrdIo";

function concatBytes(header: string, body: Uint8Array): Uint8Array {
	const headBytes = new TextEncoder().encode(header);
	const out = new Uint8Array(headBytes.length + body.length);
	out.set(headBytes, 0);
	out.set(body, headBytes.length);
	return out;
}

describe("volio.pyd parity: 3D NRRD and MetaImage (.mhd/.raw, .mha) reader", () => {
	it("classifies file extensions accurately", () => {
		assert.equal(classifyVolumeMetaNrrdFileName("scan.NRRD"), "nrrd");
		assert.equal(classifyVolumeMetaNrrdFileName("jaw.mhd"), "mhd");
		assert.equal(classifyVolumeMetaNrrdFileName("jaw.mha"), "mha");
		assert.equal(classifyVolumeMetaNrrdFileName("jaw.nii"), "other");
	});

	it("parses 3D raw little-endian short NRRD with space directions and origin", () => {
		const values = new Int16Array([-1000, -50, 0, 200, 700, 1200, 1800, 3000]);
		const header = [
			"NRRD0004",
			"type: short",
			"dimension: 3",
			"sizes: 2 2 2",
			"space directions: (0.2,0,0) (0,0.3,0) (0,0,0.5)",
			"space origin: (-10,5,2.5)",
			"endian: little",
			"encoding: raw",
			"",
			"",
		].join("\n");
		const buffer = concatBytes(header, new Uint8Array(values.buffer));

		const vol = parseNrrdVolume(buffer, { id: "nrrd-test" });
		assert.equal(vol.id, "nrrd-test");
		assert.deepEqual(vol.dimensions, { width: 2, height: 2, depth: 2 });
		assert.deepEqual(vol.spacingMm, { x: 0.2, y: 0.3, z: 0.5 });
		assert.deepEqual(vol.originMm, { x: -10, y: 5, z: 2.5 });
		assert.deepEqual(Array.from(vol.data ?? []), Array.from(values));
		assert.equal(vol.minHU, -1000);
		assert.equal(vol.maxHU, 3000);
	});

	it("parses big-endian float NRRD and ASCII NRRD with HU clamping", () => {
		const rawFloat = new ArrayBuffer(2 * 2 * 2 * 4);
		const dv = new DataView(rawFloat);
		const floats = [-40000, -1000, 0, 12.6, 500, 1500, 2500, 40000];
		floats.forEach((f, idx) => dv.setFloat32(idx * 4, f, false));
		const beHeader = [
			"NRRD0005",
			"type: float",
			"dimension: 3",
			"sizes: 2 2 2",
			"spacings: 0.25 0.25 0.25",
			"endian: big",
			"encoding: raw",
			"",
			"",
		].join("\n");
		const beVol = parseNrrdVolume(concatBytes(beHeader, new Uint8Array(rawFloat)));
		assert.equal(beVol.data?.[0], -32768);
		assert.equal(beVol.data?.[3], 13);
		assert.equal(beVol.data?.[7], 32767);

		const asciiHeader = [
			"NRRD0004",
			"type: int16",
			"dimension: 3",
			"sizes: 2 2 1",
			"encoding: ascii",
			"",
			"-900 10 400 1200",
		].join("\n");
		const asciiVol = parseNrrdVolume(new TextEncoder().encode(asciiHeader));
		assert.deepEqual(Array.from(asciiVol.data ?? []), [-900, 10, 400, 1200]);
	});

	it("rejects non-3D, compressed, unknown encoding, truncated, and oversized NRRD cleanly", () => {
		const checkErr = (fn: () => unknown, code: string) => {
			assert.throws(fn, (err: unknown) => err instanceof VolumeMetaNrrdError && err.code === code);
		};

		checkErr(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode("NRRD0004\ntype: short\ndimension: 2\nsizes: 2 2\nencoding: raw\n\n1234"),
				),
			"UNSUPPORTED_NDIMS",
		);
		checkErr(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 4\nsizes: 2 2 2 2\nencoding: raw\n\n1234",
					),
				),
			"UNSUPPORTED_NDIMS",
		);
		checkErr(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 3\nsizes: 2 2 2\nencoding: gzip\n\n1234",
					),
				),
			"COMPRESSED_UNSUPPORTED",
		);
		checkErr(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 3\nsizes: 2 2 2\nencoding: alien\n\n1234",
					),
				),
			"UNSUPPORTED_ENCODING",
		);
		checkErr(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 3\nsizes: 10 10 10\nencoding: raw\n\n1234",
					),
					{ maxVoxels: 500 },
				),
			"VOXEL_LIMIT_EXCEEDED",
		);
		checkErr(
			() =>
				parseNrrdVolume(
					new TextEncoder().encode(
						"NRRD0004\ntype: short\ndimension: 3\nsizes: 2 2 2\nencoding: raw\n\n12",
					),
				),
			"TRUNCATED_DATA",
		);
		checkErr(() => parseNrrdVolume(new TextEncoder().encode("HELLO WORLD")), "INVALID_FORMAT");
	});

	it("parses MetaImage .mhd + .raw (MSB true) and single-file .mha (LOCAL)", () => {
		const mhdHeader = [
			"ObjectType = Image",
			"NDims = 3",
			"BinaryData = True",
			"BinaryDataByteOrderMSB = True",
			"ElementSpacing = 0.2 0.2 0.4",
			"Offset = 1.5 -2.0 3.0",
			"DimSize = 2 2 2",
			"ElementType = MET_SHORT",
			"ElementDataFile = jaw.raw",
		].join("\n");
		const rawBuf = new ArrayBuffer(16);
		const dv = new DataView(rawBuf);
		[-800, -100, 0, 150, 500, 900, 1200, 2100].forEach((v, idx) => dv.setInt16(idx * 2, v, false));

		const mhdVol = parseMetaImageVolume(mhdHeader, { externalData: rawBuf, id: "mhd-1" });
		assert.deepEqual(mhdVol.dimensions, { width: 2, height: 2, depth: 2 });
		assert.deepEqual(mhdVol.spacingMm, { x: 0.2, y: 0.2, z: 0.4 });
		assert.deepEqual(mhdVol.originMm, { x: 1.5, y: -2, z: 3 });
		assert.deepEqual(Array.from(mhdVol.data ?? []), [-800, -100, 0, 150, 500, 900, 1200, 2100]);

		const localHeader = [
			"ObjectType = Image",
			"NDims = 3",
			"DimSize = 2 1 2",
			"ElementType = MET_UCHAR",
			"ElementDataFile = LOCAL",
			"",
		].join("\n");
		const mhaBytes = concatBytes(localHeader, new Uint8Array([10, 20, 30, 250]));
		const mhaVol = parseMetaImageVolume(mhaBytes, { rescaleSlope: 2, rescaleIntercept: -100 });
		assert.deepEqual(Array.from(mhaVol.data ?? []), [-80, -60, -40, 400]);
	});

	it("rejects invalid MetaImage headers, compression, multichannel, missing raw, and cap overflow", () => {
		const checkErr = (fn: () => unknown, code: string) => {
			assert.throws(fn, (err: unknown) => err instanceof VolumeMetaNrrdError && err.code === code);
		};

		checkErr(
			() => parseMetaImageVolume("ObjectType = Image\nNDims = 2\nDimSize = 4 4\nElementType = MET_SHORT"),
			"UNSUPPORTED_NDIMS",
		);
		checkErr(
			() =>
				parseMetaImageVolume(
					"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementNumberOfChannels = 3\nElementType = MET_UCHAR",
				),
			"UNSUPPORTED_CHANNELS",
		);
		checkErr(
			() =>
				parseMetaImageVolume(
					"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nCompressedData = True\nElementType = MET_SHORT",
				),
			"COMPRESSED_UNSUPPORTED",
		);
		checkErr(
			() =>
				parseMetaImageVolume(
					"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementType = MET_SHORT\nElementDataFile = missing.raw",
				),
			"MISSING_DATA_BUFFER",
		);
		checkErr(
			() =>
				parseMetaImageVolume(
					"ObjectType = Image\nNDims = 3\nDimSize = 10 10 10\nElementType = MET_SHORT\nElementDataFile = a.raw",
					{ maxVoxels: 200, externalData: new Uint8Array(2000) },
				),
			"VOXEL_LIMIT_EXCEEDED",
		);
		checkErr(
			() =>
				parseMetaImageVolume(
					"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementType = MET_SHORT\nElementDataFile = a.raw",
					{ externalData: new Uint8Array(4) },
				),
			"TRUNCATED_DATA",
		);
	});
});
