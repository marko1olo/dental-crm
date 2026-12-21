import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	NIFTI1_DATATYPE_FLOAT32,
	NIFTI1_DATATYPE_INT8,
	NIFTI1_DATATYPE_INT16,
	NIFTI1_DATATYPE_INT32,
	NIFTI1_DATATYPE_UINT8,
	NIFTI1_DATATYPE_UINT16,
	NIFTI1_HEADER_SIZE,
	NIFTI1_VOX_OFFSET,
	Nifti1IoError,
	inspectNifti1Header,
	parseNifti1Volume,
	serializeVolumeToNifti1,
} from "../cbctNiftiIo";
import {
	HARD_MAX_SURFACE_POINTS,
	applyTransformToPoint,
	computeRigidRegistrationIcp,
	computeRotationDeterminant,
	computeSignedDistanceMapSlice,
	createIdentityMatrix4x4,
	evaluateCompareOverlap,
	invertRigidMatrix4x4,
	rotationAngleDegFromMatrix,
	sampleBoneSurfacePoints,
	type RigidMatrix4x4,
} from "../cbctVolumeCompare";

function makeVolume(
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	originMm: { x: number; y: number; z: number },
	fillFn: (x: number, y: number, z: number) => number,
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;
	for (let z = 0; z < depth; z++) {
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const v = fillFn(x, y, z);
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}
	return {
		id: "test-cbct",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		isDisposed: false,
	};
}

function makeRawNiftiBuffer(params: {
	littleEndian: boolean;
	width: number;
	height: number;
	depth: number;
	datatype: number;
	bitpix: number;
	bytesPerVoxel: number;
	slope?: number;
	inter?: number;
	qformCode?: number;
	sformCode?: number;
	qoffset?: [number, number, number];
	magic?: string;
	headerSize?: number;
	voxOffset?: number;
	writeVoxel: (view: DataView, byteOffset: number, idx: number, le: boolean) => void;
}): ArrayBuffer {
	const voxOffset = params.voxOffset ?? NIFTI1_VOX_OFFSET;
	const totalVoxels = params.width * params.height * params.depth;
	const buf = new ArrayBuffer(voxOffset + totalVoxels * params.bytesPerVoxel);
	const view = new DataView(buf);
	const le = params.littleEndian;

	view.setInt32(0, params.headerSize ?? NIFTI1_HEADER_SIZE, le);
	view.setInt16(40, 3, le);
	view.setInt16(42, params.width, le);
	view.setInt16(44, params.height, le);
	view.setInt16(46, params.depth, le);
	view.setInt16(70, params.datatype, le);
	view.setInt16(72, params.bitpix, le);
	view.setFloat32(76, 1, le);
	view.setFloat32(80, 0.2, le);
	view.setFloat32(84, 0.25, le);
	view.setFloat32(88, 0.4, le);
	view.setFloat32(108, voxOffset, le);
	view.setFloat32(112, params.slope ?? 1, le);
	view.setFloat32(116, params.inter ?? 0, le);
	view.setInt16(252, params.qformCode ?? 0, le);
	view.setInt16(254, params.sformCode ?? 0, le);
	if (params.qoffset) {
		view.setFloat32(268, params.qoffset[0], le);
		view.setFloat32(272, params.qoffset[1], le);
		view.setFloat32(276, params.qoffset[2], le);
	}
	const magic = params.magic ?? "n+1\0";
	for (let i = 0; i < 4; i++) {
		view.setUint8(344 + i, magic.charCodeAt(i));
	}
	for (let i = 0; i < totalVoxels; i++) {
		params.writeVoxel(view, voxOffset + i * params.bytesPerVoxel, i, le);
	}
	return buf;
}

function makeAxisAngleRigidMatrix(
	axis: Point3D,
	angleDeg: number,
	translation: Point3D,
): RigidMatrix4x4 {
	const len = Math.hypot(axis.x, axis.y, axis.z);
	const ux = axis.x / len;
	const uy = axis.y / len;
	const uz = axis.z / len;
	const rad = (angleDeg * Math.PI) / 180;
	const c = Math.cos(rad);
	const s = Math.sin(rad);
	const t = 1 - c;

	return [
		t * ux * ux + c, t * ux * uy - s * uz, t * ux * uz + s * uy, translation.x,
		t * ux * uy + s * uz, t * uy * uy + c, t * uy * uz - s * ux, translation.y,
		t * ux * uz - s * uy, t * uy * uz + s * ux, t * uz * uz + c, translation.z,
		0, 0, 0, 1,
	];
}

describe("CBCT-W6: NIfTI-1 I/O & Rigid ICP Volume Compare", () => {
	it("roundtrips CbctVoxelVolume Int16Array with negative HU, anisotropic spacing, and originMm", () => {
		const original = makeVolume(
			8,
			6,
			5,
			{ x: 0.25, y: 0.3, z: 0.5 },
			{ x: -45.5, y: 12.25, z: -30 },
			(x, y, z) => -1024 + x * 250 + y * 120 + z * 85,
		);

		const serialized = serializeVolumeToNifti1(original);
		const header = inspectNifti1Header(serialized);
		assert.equal(header.littleEndian, true);
		assert.equal(header.datatype, NIFTI1_DATATYPE_INT16);
		assert.equal(header.voxOffset, NIFTI1_VOX_OFFSET);
		assert.equal(header.magic, "n+1\0");

		const parsed = parseNifti1Volume(serialized, { id: "roundtrip-1", patientName: "Тест" });
		assert.deepEqual(parsed.dimensions, original.dimensions);
		assert.ok(Math.abs(parsed.spacingMm.x - 0.25) < 1e-5);
		assert.ok(Math.abs(parsed.spacingMm.y - 0.3) < 1e-5);
		assert.ok(Math.abs(parsed.spacingMm.z - 0.5) < 1e-5);
		assert.ok(Math.abs(parsed.originMm.x - -45.5) < 1e-5);
		assert.ok(Math.abs(parsed.originMm.y - 12.25) < 1e-5);
		assert.ok(Math.abs(parsed.originMm.z - -30) < 1e-5);
		assert.equal(parsed.minHU, original.minHU);
		assert.equal(parsed.maxHU, original.maxHU);
		assert.ok(parsed.data instanceof Int16Array);
		assert.deepEqual(Array.from(parsed.data), Array.from(original.data ?? []));
	});

	it("parses big-endian INT16 with qform origin and applies scl_slope/scl_inter on FLOAT32", () => {
		const beBuf = makeRawNiftiBuffer({
			littleEndian: false,
			width: 4,
			height: 3,
			depth: 2,
			datatype: NIFTI1_DATATYPE_INT16,
			bitpix: 16,
			bytesPerVoxel: 2,
			qformCode: 1,
			qoffset: [-10, 5.5, -2.25],
			writeVoxel: (v, off, i, le) => v.setInt16(off, i * 50 - 500, le),
		});
		const beVol = parseNifti1Volume(beBuf);
		assert.equal(beVol.data?.[0], -500);
		assert.equal(beVol.data?.[23], 23 * 50 - 500);
		assert.ok(Math.abs(beVol.originMm.x - -10) < 1e-5);
		assert.ok(Math.abs(beVol.originMm.y - 5.5) < 1e-5);
		assert.ok(Math.abs(beVol.originMm.z - -2.25) < 1e-5);

		const f32Buf = makeRawNiftiBuffer({
			littleEndian: true,
			width: 4,
			height: 2,
			depth: 2,
			datatype: NIFTI1_DATATYPE_FLOAT32,
			bitpix: 32,
			bytesPerVoxel: 4,
			slope: 2.5,
			inter: -1000,
			writeVoxel: (v, off, i, le) => v.setFloat32(off, i * 100, le),
		});
		const f32Vol = parseNifti1Volume(f32Buf);
		assert.equal(f32Vol.data?.[0], -1000);
		assert.equal(f32Vol.data?.[4], 0); // 400 * 2.5 - 1000 = 0
		assert.equal(f32Vol.data?.[10], 1500); // 1000 * 2.5 - 1000 = 1500
		assert.equal(f32Vol.isCalibrated, true);

		// Quick verification of UINT8, INT8, UINT16, INT32 decoding
		const u8Vol = parseNifti1Volume(
			makeRawNiftiBuffer({
				littleEndian: true,
				width: 2, height: 2, depth: 2,
				datatype: NIFTI1_DATATYPE_UINT8, bitpix: 8, bytesPerVoxel: 1,
				writeVoxel: (v, off, i) => v.setUint8(off, 200 + i),
			}),
		);
		assert.equal(u8Vol.data?.[7], 207);

		const i8Vol = parseNifti1Volume(
			makeRawNiftiBuffer({
				littleEndian: true,
				width: 2, height: 2, depth: 2,
				datatype: NIFTI1_DATATYPE_INT8, bitpix: 8, bytesPerVoxel: 1,
				writeVoxel: (v, off, i) => v.setInt8(off, -100 + i),
			}),
		);
		assert.equal(i8Vol.data?.[0], -100);

		const u16Vol = parseNifti1Volume(
			makeRawNiftiBuffer({
				littleEndian: true,
				width: 2, height: 2, depth: 2,
				datatype: NIFTI1_DATATYPE_UINT16, bitpix: 16, bytesPerVoxel: 2,
				writeVoxel: (v, off, i, le) => v.setUint16(off, 40000 + i, le),
			}),
		);
		assert.equal(u16Vol.data?.[0], 32767); // clamped to Int16 max

		const i32Vol = parseNifti1Volume(
			makeRawNiftiBuffer({
				littleEndian: true,
				width: 2, height: 2, depth: 2,
				datatype: NIFTI1_DATATYPE_INT32, bitpix: 32, bytesPerVoxel: 4,
				writeVoxel: (v, off, i, le) => v.setInt32(off, -1500 + i * 100, le),
			}),
		);
		assert.equal(i32Vol.data?.[2], -1300);
	});

	it("rejects corrupted, truncated, bad-magic, unsupported, and oversized NIfTI-1 buffers", () => {
		assert.throws(
			() => parseNifti1Volume(new ArrayBuffer(120)),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_HEADER",
		);

		const badHdr = makeRawNiftiBuffer({
			littleEndian: true, width: 2, height: 2, depth: 2,
			datatype: NIFTI1_DATATYPE_INT16, bitpix: 16, bytesPerVoxel: 2,
			headerSize: 999,
			writeVoxel: (v, off, _i, le) => v.setInt16(off, 0, le),
		});
		assert.throws(
			() => parseNifti1Volume(badHdr),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_HEADER_SIZE",
		);

		const badMagic = makeRawNiftiBuffer({
			littleEndian: true, width: 2, height: 2, depth: 2,
			datatype: NIFTI1_DATATYPE_INT16, bitpix: 16, bytesPerVoxel: 2,
			magic: "ni1\0",
			writeVoxel: (v, off, _i, le) => v.setInt16(off, 0, le),
		});
		assert.throws(
			() => parseNifti1Volume(badMagic),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_MAGIC",
		);

		const badDim = makeRawNiftiBuffer({
			littleEndian: true, width: 2, height: 2, depth: 2,
			datatype: NIFTI1_DATATYPE_INT16, bitpix: 16, bytesPerVoxel: 2,
			writeVoxel: (v, off, _i, le) => v.setInt16(off, 0, le),
		});
		new DataView(badDim).setInt16(42, 0, true);
		assert.throws(
			() => parseNifti1Volume(badDim),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "INVALID_DIMENSIONS",
		);

		const hugeBuf = makeRawNiftiBuffer({
			littleEndian: true, width: 20, height: 20, depth: 20,
			datatype: NIFTI1_DATATYPE_INT16, bitpix: 16, bytesPerVoxel: 2,
			writeVoxel: (v, off, _i, le) => v.setInt16(off, 0, le),
		});
		assert.throws(
			() => parseNifti1Volume(hugeBuf, { maxVoxels: 1000 }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);

		const unsupported = makeRawNiftiBuffer({
			littleEndian: true, width: 2, height: 2, depth: 2,
			datatype: 64, bitpix: 64, bytesPerVoxel: 8,
			writeVoxel: () => undefined,
		});
		assert.throws(
			() => parseNifti1Volume(unsupported),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "UNSUPPORTED_DATATYPE",
		);

		const truncated = serializeVolumeToNifti1(
			makeVolume(4, 4, 4, { x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, () => 100),
		).slice(0, NIFTI1_VOX_OFFSET + 10);
		assert.throws(
			() => parseNifti1Volume(truncated),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "TRUNCATED_DATA",
		);

		// Gzip-compressed .nii.gz magic (0x1f, 0x8b) must fail explicitly
		const gz = new Uint8Array(400);
		gz[0] = 0x1f;
		gz[1] = 0x8b;
		assert.throws(
			() => parseNifti1Volume(gz.buffer),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "COMPRESSED_UNSUPPORTED",
		);

		// Negative sform X axis (left-right flip) must normalize orientation so surgeon left/right never swaps
		const flippedBuf = makeRawNiftiBuffer({
			littleEndian: true,
			width: 3, height: 2, depth: 2,
			datatype: NIFTI1_DATATYPE_INT16, bitpix: 16, bytesPerVoxel: 2,
			sformCode: 1,
			writeVoxel: (v, off, i, le) => v.setInt16(off, i * 10, le),
		});
		const fv = new DataView(flippedBuf);
		fv.setFloat32(280, -0.2, true); // srow_x[0] negative
		fv.setFloat32(292, 10.0, true); // origin X
		fv.setFloat32(300, 0.25, true);
		fv.setFloat32(320, 0.4, true);
		const flippedHdr = inspectNifti1Header(flippedBuf);
		assert.equal(flippedHdr.axisSigns.x, -1);
		assert.equal(flippedHdr.coordinateSystem, "RAS");
		const flippedVol = parseNifti1Volume(flippedBuf);
		assert.equal(flippedVol.isFlippedX, true);
		// Voxel x=0 of original (0) moved to x=2; original x=2 (20) moved to x=0
		assert.equal(flippedVol.data?.[0], 20);
		assert.equal(flippedVol.data?.[2], 0);
	});

	it("recovers known 12-degree rotation and (3.5, -2.1, 4.0) mm shift with outliers via trimmed ICP", () => {
		// Non-planar parabolic dental arch surface cloud
		const fixedPts: Point3D[] = [];
		for (let i = -18; i <= 18; i++) {
			const t = i / 18;
			for (let j = 0; j < 6; j++) {
				const x = t * 28;
				const y = -0.028 * x * x + 20 + (j - 2.5) * 2.2;
				const z = j * 3.0 + Math.sin(t * 2.5) * 4.5;
				fixedPts.push({ x, y, z });
			}
		}

		// Ground-truth rigid transform moving -> fixed: 12° around tilted axis + (3.5, -2.1, 4.0) mm
		const trueTransform = makeAxisAngleRigidMatrix(
			{ x: 0.2, y: -0.35, z: 0.91 },
			12.0,
			{ x: 3.5, y: -2.1, z: 4.0 },
		);
		const invTrue = invertRigidMatrix4x4(trueTransform);

		// Create moving cloud by applying inverse transform + 8% outliers (simulating metal/extracted tooth)
		const movingPts: Point3D[] = fixedPts.map((pt, idx) => {
			const base = applyTransformToPoint(invTrue, pt);
			if (idx % 13 === 0) {
				return { x: base.x + 11.5, y: base.y - 9.0, z: base.z + 7.0 };
			}
			return base;
		});

		const result = computeRigidRegistrationIcp(fixedPts, movingPts, {
			maxIterations: 60,
			toleranceMm: 1e-4,
			trimFraction: 0.85,
		});

		assert.equal(result.ok, true);
		assert.ok(result.rmseMm < 0.5, `Expected rmseMm < 0.5, got ${result.rmseMm}`);
		assert.ok(Math.abs(result.determinant - 1) < 1e-4, `Expected det(R)≈+1, got ${result.determinant}`);

		// Verify rotation angle error relative to ground truth is < 1°
		const recoveredInv = invertRigidMatrix4x4(result.transform4x4);
		const errRotation = rotationAngleDegFromMatrix([
			trueTransform[0] * recoveredInv[0] + trueTransform[1] * recoveredInv[4] + trueTransform[2] * recoveredInv[8],
			trueTransform[0] * recoveredInv[1] + trueTransform[1] * recoveredInv[5] + trueTransform[2] * recoveredInv[9],
			trueTransform[0] * recoveredInv[2] + trueTransform[1] * recoveredInv[6] + trueTransform[2] * recoveredInv[10],
			0,
			trueTransform[4] * recoveredInv[0] + trueTransform[5] * recoveredInv[4] + trueTransform[6] * recoveredInv[8],
			trueTransform[4] * recoveredInv[1] + trueTransform[5] * recoveredInv[5] + trueTransform[6] * recoveredInv[9],
			trueTransform[4] * recoveredInv[2] + trueTransform[5] * recoveredInv[6] + trueTransform[6] * recoveredInv[10],
			0,
			trueTransform[8] * recoveredInv[0] + trueTransform[9] * recoveredInv[4] + trueTransform[10] * recoveredInv[8],
			trueTransform[8] * recoveredInv[1] + trueTransform[9] * recoveredInv[5] + trueTransform[10] * recoveredInv[9],
			trueTransform[8] * recoveredInv[2] + trueTransform[9] * recoveredInv[6] + trueTransform[10] * recoveredInv[10],
			0,
			0, 0, 0, 1,
		]);
		assert.ok(errRotation < 1.0, `Expected rotation error < 1°, got ${errRotation}°`);

		const errTrans = Math.hypot(
			result.translationMm.x - 3.5,
			result.translationMm.y - -2.1,
			result.translationMm.z - 4.0,
		);
		assert.ok(errTrans < 0.5, `Expected translation error < 0.5 mm, got ${errTrans} mm`);

		// Too few or collinear points → explicit honest failure (never det=-1 reflection)
		const tooFew = computeRigidRegistrationIcp([{ x: 0, y: 0, z: 0 }], [{ x: 1, y: 1, z: 1 }]);
		assert.equal(tooFew.ok, false);
		assert.ok(tooFew.warningRu?.includes("Общей кости"));

		const collinearFixed = [
			{ x: 0, y: 0, z: 0 },
			{ x: 5, y: 0, z: 0 },
			{ x: 10, y: 0, z: 0 },
			{ x: 15, y: 0, z: 0 },
		];
		const collinearRes = computeRigidRegistrationIcp(collinearFixed, collinearFixed);
		assert.equal(collinearRes.ok, false);
		assert.equal(collinearRes.determinant, 1);

		// Mirrored cloud (det = -1 reflection) must still yield a proper rotation det(R) = +1
		const mirroredMoving = fixedPts.map((pt) => ({ x: -pt.x, y: pt.y, z: pt.z }));
		const mirrorRes = computeRigidRegistrationIcp(fixedPts, mirroredMoving, { maxIterations: 20 });
		assert.ok(Math.abs(mirrorRes.determinant - 1) < 1e-4, `Horn solver must forbid reflection, got det=${mirrorRes.determinant}`);
	});

	it("caps sampleBoneSurfacePoints at <= 4000 and evaluates in_field overlap honestly", () => {
		const blockA = makeVolume(
			24,
			24,
			24,
			{ x: 1, y: 1, z: 1 },
			{ x: 0, y: 0, z: 0 },
			(x, y, z) => (x >= 4 && x <= 19 && y >= 4 && y <= 19 && z >= 4 && z <= 19 ? 800 : -900),
		);
		const sampled = sampleBoneSurfacePoints(blockA, 400, 99999);
		assert.ok(sampled.length > 100);
		assert.ok(sampled.length <= HARD_MAX_SURFACE_POINTS);

		// Identical overlap → ok, inField, no warning noise
		const fullOverlap = evaluateCompareOverlap(blockA, blockA, createIdentityMatrix4x4());
		assert.equal(fullOverlap.ok, true);
		assert.equal(fullOverlap.inField, true);
		assert.equal(fullOverlap.isNearBoundary, false);
		assert.equal(fullOverlap.warningRu, null);

		// Near boundary target center → ok + calm Russian edge warning
		const edgeOverlap = evaluateCompareOverlap(blockA, blockA, createIdentityMatrix4x4(), {
			targetCenterMm: { x: 1.0, y: 12.0, z: 12.0 },
			edgeMarginMm: 3.0,
		});
		assert.equal(edgeOverlap.ok, true);
		assert.equal(edgeOverlap.isNearBoundary, true);
		assert.ok(edgeOverlap.warningRu?.includes("у края поля"));

		// Disjoint volumes → ok: false, inField: false + Russian warning
		const disjointTransform: RigidMatrix4x4 = [
			1, 0, 0, 200,
			0, 1, 0, 0,
			0, 0, 1, 0,
			0, 0, 0, 1,
		];
		const noOverlap = evaluateCompareOverlap(blockA, blockA, disjointTransform);
		assert.equal(noOverlap.ok, false);
		assert.equal(noOverlap.inField, false);
		assert.ok(noOverlap.warningRu?.includes("Общей кости"));
	});

	it("computes signed 2D bone distance maps (+ gain, - resorption, NaN out of FOV)", () => {
		const w = 32;
		const h = 32;
		const makeRectSlice = (r: number): Int16Array => {
			const arr = new Int16Array(w * h);
			arr.fill(-900);
			for (let y = 16 - r; y <= 16 + r; y++) {
				for (let x = 16 - r; x <= 16 + r; x++) {
					arr[y * w + x] = 900;
				}
			}
			return arr;
		};

		const fixed = { width: w, height: h, data: makeRectSlice(6) };
		const expanded = { width: w, height: h, data: makeRectSlice(9) }; // +3 px gain
		const resorbed = { width: w, height: h, data: makeRectSlice(3) }; // -3 px resorption
		const spacing = { x: 0.5, y: 0.5 };

		const identical = computeSignedDistanceMapSlice(fixed, fixed, createIdentityMatrix4x4(), spacing);
		assert.equal(identical.rmseMm, 0);
		assert.equal(identical.maxGainMm, 0);
		assert.equal(identical.maxResorptionMm, 0);
		assert.equal(identical.inFieldFraction, 1);

		const gainMap = computeSignedDistanceMapSlice(fixed, expanded, createIdentityMatrix4x4(), spacing);
		assert.ok(gainMap.maxGainMm >= 1.4 && gainMap.maxGainMm <= 2.3, `Expected ~1.5-2.2mm corner gain, got ${gainMap.maxGainMm}`);
		// Flat top edge (16, 16-9) lies exactly 3 pixels = 1.5 mm past fixed boundary
		assert.ok(
			Math.abs((gainMap.signedDistancesMm[(16 - 9) * w + 16] ?? 0) - 1.5) < 0.05,
			`Expected flat edge gain === 1.5mm, got ${gainMap.signedDistancesMm[(16 - 9) * w + 16]}`,
		);
		assert.equal(gainMap.maxResorptionMm, 0);
		assert.ok(gainMap.rmseMm > 0.3);

		const lossMap = computeSignedDistanceMapSlice(fixed, resorbed, createIdentityMatrix4x4(), spacing);
		assert.ok(lossMap.maxResorptionMm <= -1.4 && lossMap.maxResorptionMm >= -2.3, `Expected ~-1.5..-2.2mm resorption, got ${lossMap.maxResorptionMm}`);
		assert.ok(
			Math.abs((lossMap.signedDistancesMm[(16 - 6) * w + 16] ?? 0) - -1.5) < 0.05,
			`Expected flat edge resorption === -1.5mm, got ${lossMap.signedDistancesMm[(16 - 6) * w + 16]}`,
		);
		assert.equal(lossMap.maxGainMm, 0);

		// Anisotropic spacing (x=0.25mm, y=1.0mm): 3px shift along X = 0.75mm, along Y = 3.0mm
		const aniso = computeSignedDistanceMapSlice(fixed, expanded, createIdentityMatrix4x4(), { x: 0.25, y: 1.0 });
		const xEdgeGain = aniso.signedDistancesMm[16 * w + (16 - 9)] ?? 0;
		const yEdgeGain = aniso.signedDistancesMm[(16 - 9) * w + 16] ?? 0;
		assert.ok(yEdgeGain > xEdgeGain * 2.5, `Expected Y gain (${yEdgeGain}) >> X gain (${xEdgeGain}) for anisotropic spacing`);

		// Shift leaving left border out of moving FOV → NaN outside FOV
		const shiftedTransform: RigidMatrix4x4 = [
			1, 0, 0, 4.0,
			0, 1, 0, 0,
			0, 0, 1, 0,
			0, 0, 0, 1,
		];
		const shiftedMap = computeSignedDistanceMapSlice(fixed, fixed, shiftedTransform, spacing);
		assert.ok(shiftedMap.inFieldFraction < 1);
		assert.ok(Number.isNaN(shiftedMap.signedDistancesMm[0]));
	});
});
