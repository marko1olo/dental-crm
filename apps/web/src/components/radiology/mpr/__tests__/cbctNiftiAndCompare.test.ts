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
	decompressStreamWithLimit,
	inspectNifti1Header,
	parseNifti1Volume,
	parseNifti1VolumeAsync,
	serializeVolumeToNifti1,
} from "../cbctNiftiIo";
import {
	HARD_MAX_SURFACE_POINTS,
	MAX_COMPARE_SPACING_RATIO,
	TOOTH_MOVEMENT_SURE_SPREAD_MM,
	applyTransformToPoint,
	computeRigidRegistrationIcp,
	computeRotationDeterminant,
	computeSignedDistanceMapSlice,
	computeToothMovementDelta,
	createIdentityMatrix4x4,
	evaluateCompareOverlap,
	evaluateMandibleKinematics,
	evaluateVolumeCompareChecks,
	formatMandibleKinematicsRu,
	formatToothMovementDeltaRu,
	invertRigidMatrix4x4,
	refineVolumeRegistrationNccHuber,
	rotationAngleDegFromMatrix,
	sampleBoneSurfacePoints,
	type MandibleLandmarkMap,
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

	it("Huber/MAD IRLS drastically outperforms unweighted Horn ICP under 20% gross outliers", () => {
		const fixedPts: Point3D[] = [];
		for (let i = -15; i <= 15; i++) {
			const t = i / 15;
			for (let j = 0; j < 6; j++) {
				const x = t * 26;
				const y = -0.03 * x * x + 18 + (j - 2.5) * 2.0;
				const z = j * 2.8 + Math.sin(t * 2.2) * 4.0;
				fixedPts.push({ x, y, z });
			}
		}

		const trueTransform = makeAxisAngleRigidMatrix(
			{ x: 0.15, y: -0.25, z: 0.95 },
			10.0,
			{ x: 2.8, y: -1.6, z: 3.2 },
		);
		const invTrue = invertRigidMatrix4x4(trueTransform);

		// Inject exactly 20% gross outliers (every 5th point shifted by +14, -11, +9 mm)
		const movingPts: Point3D[] = fixedPts.map((pt, idx) => {
			const base = applyTransformToPoint(invTrue, pt);
			if (idx % 5 === 0) {
				return { x: base.x + 14.0, y: base.y - 11.0, z: base.z + 9.0 };
			}
			return base;
		});

		const unweighted = computeRigidRegistrationIcp(fixedPts, movingPts, {
			maxIterations: 60,
			trimFraction: 1.0,
			useHuberIrls: false,
		});
		const huber = computeRigidRegistrationIcp(fixedPts, movingPts, {
			maxIterations: 60,
			trimFraction: 1.0,
			useHuberIrls: true,
			huberK: 1.5,
		});

		const errTransUnweighted = Math.hypot(
			unweighted.translationMm.x - 2.8,
			unweighted.translationMm.y - -1.6,
			unweighted.translationMm.z - 3.2,
		);
		const errTransHuber = Math.hypot(
			huber.translationMm.x - 2.8,
			huber.translationMm.y - -1.6,
			huber.translationMm.z - 3.2,
		);

		assert.equal(huber.ok, true);
		assert.ok(Math.abs(huber.determinant - 1) < 1e-4);
		assert.ok(
			errTransUnweighted > 0.8,
			`Expected unweighted LSQ/Horn ICP to degrade on 20% outliers, got ${errTransUnweighted.toFixed(3)} mm`,
		);
		assert.ok(
			errTransHuber < 0.2,
			`Expected Huber/MAD IRLS translation error < 0.2 mm, got ${errTransHuber.toFixed(3)} mm`,
		);
		assert.ok(
			errTransHuber < errTransUnweighted * 0.25,
			`Expected Huber IRLS (${errTransHuber.toFixed(3)}) to beat unweighted (${errTransUnweighted.toFixed(3)}) by >4x`,
		);
		assert.ok(huber.rmseMm < unweighted.rmseMm * 0.25);

		console.log(
			JSON.stringify({
				check: "huber_vs_unweighted_20pct_outliers",
				unweightedRmseMm: Number(unweighted.rmseMm.toFixed(4)),
				unweightedTransErrMm: Number(errTransUnweighted.toFixed(4)),
				huberRmseMm: Number(huber.rmseMm.toFixed(4)),
				huberTransErrMm: Number(errTransHuber.toFixed(4)),
				huberWeightedRmseMm: Number((huber.weightedRmseMm ?? 0).toFixed(4)),
				huberInliers: huber.inlierCount,
				totalPoints: movingPts.length,
			}),
		);
	});

	it("filters incompatible normals (dot <= 0.3), runs point-to-plane refinement, and honors AbortSignal & NaN", () => {
		const fixedPts: Point3D[] = [];
		const fixedNormals: Point3D[] = [];
		for (let i = -8; i <= 8; i++) {
			for (let j = -4; j <= 4; j++) {
				const x = i * 2.5;
				const y = 18 - 0.025 * x * x;
				const z = j * 3.0;
				const nx = 0.05 * x;
				const ny = 1;
				const nz = 0;
				const len = Math.hypot(nx, ny, nz);
				fixedPts.push({ x, y, z });
				fixedNormals.push({ x: nx / len, y: ny / len, z: nz / len });
			}
		}

		const trueT = makeAxisAngleRigidMatrix({ x: 0, y: 0, z: 1 }, 5.0, { x: 1.5, y: -1.0, z: 0.8 });
		const invT = invertRigidMatrix4x4(trueT);
		const movingPts = fixedPts.map((p) => applyTransformToPoint(invT, p));
		const movingNormals = fixedNormals.map((n) => ({
			x: invT[0] * n.x + invT[1] * n.y + invT[2] * n.z,
			y: invT[4] * n.x + invT[5] * n.y + invT[6] * n.z,
			z: invT[8] * n.x + invT[9] * n.y + invT[10] * n.z,
		}));

		const p2p = computeRigidRegistrationIcp(fixedPts, movingPts, {
			fixedNormals,
			movingNormals,
			normalMinDot: 0.3,
			maxIterations: 40,
			useHuberIrls: true,
		});
		assert.equal(p2p.ok, true);
		assert.ok(p2p.rmseMm < 0.15, `Expected point-to-plane rmseMm < 0.15, got ${p2p.rmseMm}`);
		assert.ok(Math.abs(p2p.determinant - 1) < 1e-4);

		// Opposing normals (dot = -1 <= 0.3) must be rejected cleanly
		const flippedNormals = movingNormals.map((n) => ({ x: -n.x, y: -n.y, z: -n.z }));
		const rejected = computeRigidRegistrationIcp(fixedPts, movingPts, {
			fixedNormals,
			movingNormals: flippedNormals,
			initialTransform: trueT,
			normalMinDot: 0.3,
		});
		assert.equal(rejected.ok, false);

		// Pre-aborted AbortSignal exits immediately without computing transform
		const controller = new AbortController();
		controller.abort();
		const abortedRes = computeRigidRegistrationIcp(fixedPts, movingPts, { signal: controller.signal });
		assert.equal(abortedRes.ok, false);
		assert.equal(abortedRes.aborted, true);
		assert.ok(abortedRes.warningRu?.includes("отменено"));

		// NaN / Infinity points are filtered out safely (never producing NaN matrix)
		const noisyMoving = [
			{ x: Number.NaN, y: 1, z: 2 },
			{ x: 1, y: Number.POSITIVE_INFINITY, z: 2 },
			...movingPts,
		];
		const nanSafe = computeRigidRegistrationIcp(fixedPts, noisyMoving, { maxIterations: 30 });
		assert.equal(nanSafe.ok, true);
		assert.ok(nanSafe.transform4x4.every((v) => Number.isFinite(v)));

		const allNan = computeRigidRegistrationIcp(
			[{ x: Number.NaN, y: 0, z: 0 }, { x: 0, y: Number.NaN, z: 0 }, { x: 0, y: 0, z: Number.NaN }],
			fixedPts,
		);
		assert.equal(allNan.ok, false);
	});

	it("evaluates non-blocking compatibility warnings via evaluateVolumeCompareChecks", () => {
		const validPair = evaluateVolumeCompareChecks(
			{
				patientName: "Иванов^Иван  Иванович",
				patientSex: "M",
				birthDate: "1990-05-12",
				studyDate: "2025-01-10",
				seriesUid: "1.2.3.4.1",
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			},
			{
				patientName: "иванов иван иванович",
				patientSex: "М",
				birthDate: "19900512",
				studyDate: "20250615",
				seriesUid: "1.2.3.4.2",
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 * MAX_COMPARE_SPACING_RATIO },
			},
		);
		assert.deepEqual(validPair, []);

		// Anonymous / placeholder names must not raise mismatch warnings
		const anonPair = evaluateVolumeCompareChecks(
			{ patientName: "Anonymous", studyDate: "2025-01-01" },
			{ patientName: "Без имени", studyDate: "2025-02-01" },
		);
		assert.deepEqual(anonPair, []);

		// Duplicate series UID
		const dup = evaluateVolumeCompareChecks(
			{ seriesUid: "1.2.840.113619.1" },
			{ seriesUid: "1.2.840.113619.1" },
		);
		assert.deepEqual(dup.map((w) => w.code), ["duplicate_series"]);

		// Name, sex, birth mismatch + inverted dates + spacing ratio > 1.6
		const multi = evaluateVolumeCompareChecks(
			{
				patientName: "Петров Пётр",
				patientSex: "M",
				birthDate: "1985-03-10",
				studyDate: "2025-08-01",
				spacingMm: { x: 0.2, y: 0.2, z: 0.2 },
			},
			{
				patientName: "Сидорова Анна",
				patientSex: "F",
				birthDate: "1992-07-20",
				studyDate: "2025-01-01",
				spacingMm: { x: 0.4, y: 0.2, z: 0.2 },
			},
		);
		const codes = multi.map((w) => w.code);
		assert.ok(codes.includes("patient_name_mismatch"));
		assert.ok(codes.includes("patient_sex_mismatch"));
		assert.ok(codes.includes("birth_date_mismatch"));
		assert.ok(codes.includes("study_date_inverted"));
		assert.ok(codes.includes("spacing_ratio_high"));

		// Minor < 18 triggers skull growth warning; exactly 18 does not
		const minor = evaluateVolumeCompareChecks(
			{ birthDate: "2010-06-15", studyDate: "2025-06-14" },
			{ birthDate: "2010-06-15", studyDate: "2025-12-01" },
		);
		assert.deepEqual(minor.map((w) => w.code), ["patient_under_18_growth"]);

		const adultBoundary = evaluateVolumeCompareChecks(
			{ birthDate: "2007-06-15", studyDate: "2025-06-15" },
			{ birthDate: "2007-06-15", studyDate: "2025-12-01" },
		);
		assert.deepEqual(adultBoundary, []);

		// Invalid calendar date (2024-02-30) never crashes or emits phantom age warning
		const badDate = evaluateVolumeCompareChecks(
			{ birthDate: "2024-02-30", studyDate: "2025-01-01" },
			{ birthDate: "2024-02-30", studyDate: "2025-02-01" },
		);
		assert.deepEqual(badDate, []);
	});

	it("evaluates tooth movement confidence (sure: spread < 0.5 mm) and robust LOO outlier filtering", () => {
		const before = {
			toothFdi: 13,
			crownCenterMm: [0, 0, 10] as const,
			apexMm: [0, 0, 0] as const,
			longAxisUnit: [0, 0, 1] as const,
		};
		const after = {
			toothFdi: 13,
			crownCenterMm: [1.5, 0, 10] as const,
			apexMm: [0.5, 0, 0] as const,
			longAxisUnit: [0, 0, 1] as const,
		};

		const confident = computeToothMovementDelta(before, after, { spreadMm: 0.25 });
		assert.equal(confident.sure, true);
		assert.equal(confident.spreadMm, 0.25);
		assert.ok(!formatToothMovementDeltaRu(confident).includes("низкая точность"));

		// Strict boundary: spread === 0.5 mm is NOT sure (< 0.5)
		const boundary = computeToothMovementDelta(before, after, {
			spreadMm: TOOTH_MOVEMENT_SURE_SPREAD_MM,
		});
		assert.equal(boundary.sure, false);
		assert.ok(formatToothMovementDeltaRu(boundary).includes("низкая точность"));

		// Candidate LOO/MAD filter rejects 1 gross outlier out of 5 repeated estimates
		const robust = computeToothMovementDelta(before, after, {
			candidateCrownDeltasMm: [
				[1.5, 0.0, 0.0],
				[1.55, 0.05, 0.0],
				[1.48, -0.04, 0.0],
				[1.52, 0.02, -0.02],
				[8.5, -6.0, 4.0], // gross outlier
			],
		});
		assert.equal(robust.sure, true);
		assert.equal(robust.outliersFilteredCount, 1);
		assert.ok(Math.abs(robust.crownDeltaMm[0] - 1.51) < 0.05);
		assert.ok((robust.spreadMm ?? 99) < 0.2);

		// NaN input produces sure: false honestly
		const nanDelta = computeToothMovementDelta(
			{ ...before, crownCenterMm: [Number.NaN, 0, 10] },
			after,
		);
		assert.equal(nanDelta.sure, false);
	});

	it("evaluates 8-point mandible kinematics (jaw) with LOO-Kabsch outlier rejection and handles <4/collinear inputs", () => {
		const me = { x: 0, y: 24, z: -28 };
		const pog = { x: 0, y: 27, z: -22 };
		const gn = { x: 0, y: 26, z: -26 };
		const bPt = { x: 0, y: 23, z: -15 };
		const goR = { x: -38, y: -6, z: -18 };
		const goL = { x: 38, y: -6, z: -18 };
		const coR = { x: -46, y: -22, z: 12 };
		const coL = { x: 46, y: -22, z: 12 };
		const beforeLandmarks: MandibleLandmarkMap = {
			Me: me,
			Pog: pog,
			Gn: gn,
			B: bPt,
			GoR: goR,
			GoL: goL,
			CoR: coR,
			CoL: coL,
		};

		// Known rigid mandibular shift: 5.0° rotation around tilted axis + (1.8, -1.2, 2.4) mm
		const trueJaw = makeAxisAngleRigidMatrix({ x: 0.72, y: -0.35, z: 0.6 }, 5.0, {
			x: 1.8,
			y: -1.2,
			z: 2.4,
		});
		const movedCoR = applyTransformToPoint(trueJaw, coR);
		const afterWithOutlier: MandibleLandmarkMap = {
			Me: applyTransformToPoint(trueJaw, me),
			Pog: applyTransformToPoint(trueJaw, pog),
			Gn: applyTransformToPoint(trueJaw, gn),
			B: applyTransformToPoint(trueJaw, bPt),
			GoR: applyTransformToPoint(trueJaw, goR),
			GoL: applyTransformToPoint(trueJaw, goL),
			// Inject +12 mm gross annotation outlier on right condyle
			CoR: { x: movedCoR.x + 12.0, y: movedCoR.y, z: movedCoR.z },
			CoL: applyTransformToPoint(trueJaw, coL),
		};

		const res = evaluateMandibleKinematics(beforeLandmarks, afterWithOutlier);
		assert.equal(res.ok, true);
		assert.deepEqual(res.outlierLabels, ["CoR"]);
		assert.equal(res.usedLabels.length, 7);
		assert.ok(res.rmseMm < 0.05, `Expected clean 7-point RMSE < 0.05 mm, got ${res.rmseMm}`);
		assert.ok(Math.abs(res.determinant - 1) < 1e-4);
		assert.ok(
			Math.abs(res.rotationDeg - 5.0) < 0.1,
			`Expected recovered rotation ~5.0°, got ${res.rotationDeg}°`,
		);

		const trueMeMoved = applyTransformToPoint(trueJaw, beforeLandmarks.Me ?? { x: 0, y: 0, z: 0 });
		const trueMeShift = Math.hypot(
			trueMeMoved.x - (beforeLandmarks.Me?.x ?? 0),
			trueMeMoved.y - (beforeLandmarks.Me?.y ?? 0),
			trueMeMoved.z - (beforeLandmarks.Me?.z ?? 0),
		);
		assert.ok(
			res.meShiftMm !== null && Math.abs(res.meShiftMm - trueMeShift) < 0.05,
			`Expected Me shift ~${trueMeShift.toFixed(3)}, got ${res.meShiftMm}`,
		);
		const trueCoRMoved = applyTransformToPoint(trueJaw, beforeLandmarks.CoR ?? { x: 0, y: 0, z: 0 });
		const trueCoRShift = Math.hypot(
			trueCoRMoved.x - (beforeLandmarks.CoR?.x ?? 0),
			trueCoRMoved.y - (beforeLandmarks.CoR?.y ?? 0),
			trueCoRMoved.z - (beforeLandmarks.CoR?.z ?? 0),
		);
		assert.ok(
			res.coRightShiftMm !== null && Math.abs(res.coRightShiftMm - trueCoRShift) < 0.1,
			`Outlier CoR must report model-consistent shift ~${trueCoRShift.toFixed(3)}, got ${res.coRightShiftMm}`,
		);
		assert.ok(Math.hypot(res.pitchDeg, res.yawDeg, res.rollDeg) > 4.5);

		const summary = formatMandibleKinematicsRu(res);
		assert.ok(summary.includes("Нижняя челюсть"));
		assert.ok(summary.includes("CoR"));
		assert.equal(/kabsch|pitch|yaw|roll|loo/i.test(summary), false);

		// Fewer than 4 landmarks → honest failure
		const tooFew = evaluateMandibleKinematics(
			{ Me: beforeLandmarks.Me, Pog: beforeLandmarks.Pog, Gn: beforeLandmarks.Gn },
			{ Me: beforeLandmarks.Me, Pog: beforeLandmarks.Pog, Gn: beforeLandmarks.Gn },
		);
		assert.equal(tooFew.ok, false);
		assert.ok(tooFew.warningRu?.includes("минимум 4"));

		// Collinear landmarks → honest failure
		const colBefore: MandibleLandmarkMap = {
			Me: { x: 0, y: 0, z: 0 },
			Pog: { x: 5, y: 0, z: 0 },
			Gn: { x: 10, y: 0, z: 0 },
			B: { x: 15, y: 0, z: 0 },
		};
		const collinear = evaluateMandibleKinematics(colBefore, colBefore);
		assert.equal(collinear.ok, false);
		assert.equal(evaluateMandibleKinematics(null, beforeLandmarks).ok, false);
	});

	it("refines shifted noisy CBCT with metal artifact via zero-copy NCC+Huber Gauss-Newton (<0.5 mm, <250 ms, <1 MB)", () => {
		const w = 40;
		const h = 40;
		const d = 28;
		const spacing = { x: 0.8, y: 0.8, z: 1.0 };
		const origin = { x: -16, y: -16, z: -14 };

		// Deterministic synthetic dental-arch-like density field (smooth cortical gradient for realistic CBCT)
		const evalArchHu = (wx: number, wy: number, wz: number, addArtifact: boolean, seed: number): number => {
			// Asymmetric parabolic horseshoe arch + posterior ramus pillar (breaks rotational symmetry)
			const archDist = Math.abs(Math.hypot(wx * 1.15, (wy + 3.0) * 0.9) - 9.0);
			const zBand = Math.abs(wz) - 7.5;
			const boneShell = Math.max(archDist - 2.2, zBand);
			const posteriorCut = wy > 5.5 ? (wy - 5.5) * 1.5 : 0;
			const pillarDist = Math.hypot(wx - 7.5, wy - 2.0, wz + 2.0) - 2.4;
			const sdf = Math.min(Math.max(boneShell, posteriorCut), pillarDist);
			const baseHu = 350 - sdf * 280;
			// Small deterministic noise (~±25 HU)
			const hash = Math.sin(wx * 12.9898 + wy * 78.233 + wz * 37.719 + seed) * 43758.5453;
			const noise = (hash - Math.floor(hash) - 0.5) * 50;
			let hu = Math.max(-950, Math.min(1800, baseHu + noise));
			// Inject bright metal crown artifact spike (> 3200 HU) on one side of moving volume
			if (addArtifact && Math.hypot(wx + 6.5, wy + 1.5, wz - 1.5) < 1.8) {
				hu = 3600;
			}
			return Math.round(hu);
		};

		const fixedVol = makeVolume(w, h, d, spacing, origin, (x, y, z) =>
			evalArchHu(origin.x + x * spacing.x, origin.y + y * spacing.y, origin.z + z * spacing.z, false, 1),
		);

		// True rigid transform moving -> fixed: +2.5° around Z + (1.8, -1.1, 0.9) mm
		const trueT = makeAxisAngleRigidMatrix({ x: 0, y: 0, z: 1 }, 2.5, {
			x: 1.8,
			y: -1.1,
			z: 0.9,
		});
		const movingVol = makeVolume(w, h, d, spacing, origin, (x, y, z) => {
			const mPt = {
				x: origin.x + x * spacing.x,
				y: origin.y + y * spacing.y,
				z: origin.z + z * spacing.z,
			};
			const fPt = applyTransformToPoint(trueT, mPt);
			return evalArchHu(fPt.x, fPt.y, fPt.z, true, 7);
		});

		const initialErrMm = Math.hypot(trueT[3], trueT[7], trueT[11]);
		assert.ok(initialErrMm > 2.0);

		const refined = refineVolumeRegistrationNccHuber(fixedVol, movingVol, {
			initialTransform: createIdentityMatrix4x4(),
			pyramidLevelsMm: [4.0, 1.5, 0.8],
			maxSamples: 2500,
		});
		assert.equal(refined.ok, true);
		assert.equal(refined.improved, true);
		assert.ok(refined.nccAfter > refined.nccBefore + 0.05, `Expected NCC rise: ${refined.nccBefore} -> ${refined.nccAfter}`);
		assert.ok(
			refined.workingMemoryBytes > 0 && refined.workingMemoryBytes < 1_048_576,
			`Expected < 1 MB RAM, got ${refined.workingMemoryBytes} B`,
		);
		assert.ok(refined.durationMs < 250, `Expected fast volumetric refine, got ${refined.durationMs.toFixed(1)} ms`);

		const residualErrMm = Math.hypot(
			refined.translationMm.x - trueT[3],
			refined.translationMm.y - trueT[7],
			refined.translationMm.z - trueT[11],
		);
		assert.ok(residualErrMm < 0.5, `Expected translation error < 0.5 mm, got ${residualErrMm.toFixed(3)} mm`);
		assert.ok(Math.abs(refined.determinant - 1) < 1e-4);

		// Identical volumes stay at identity without regression
		const sameRes = refineVolumeRegistrationNccHuber(fixedVol, fixedVol, {
			initialTransform: createIdentityMatrix4x4(),
			maxSamples: 1500,
		});
		assert.equal(sameRes.ok, true);
		assert.equal(sameRes.improved, false);
		assert.ok(sameRes.nccAfter > 0.99);

		// Pre-aborted AbortSignal exits cleanly
		const ctrl = new AbortController();
		ctrl.abort();
		const aborted = refineVolumeRegistrationNccHuber(fixedVol, movingVol, { signal: ctrl.signal });
		assert.equal(aborted.ok, false);
		assert.equal(aborted.aborted, true);

		// Flat/empty volume fails honestly
		const flatVol = makeVolume(12, 12, 12, spacing, origin, () => -900);
		const flatRes = refineVolumeRegistrationNccHuber(flatVol, flatVol);
		assert.equal(flatRes.ok, false);

		console.log(
			JSON.stringify({
				check: "refineVolumeRegistrationNccHuber",
				initialErrMm: Number(initialErrMm.toFixed(3)),
				residualErrMm: Number(residualErrMm.toFixed(3)),
				nccBefore: Number(refined.nccBefore.toFixed(4)),
				nccAfter: Number(refined.nccAfter.toFixed(4)),
				iterations: refined.iterations,
				samples: refined.sampleCount,
				ramKB: Number((refined.workingMemoryBytes / 1024).toFixed(1)),
				durationMs: Number(refined.durationMs.toFixed(1)),
			}),
		);

		// Opposite sign (-2.5° around Z, -1.8, +1.1, -0.9 mm) + scanner affine intensity drift (1.4 * HU + 150)
		// proves both analytical Jacobian sign and NCC invariance to scanner calibration shift.
		const negTrueT = makeAxisAngleRigidMatrix({ x: 0, y: 0, z: 1 }, -2.5, {
			x: -1.8,
			y: 1.1,
			z: -0.9,
		});
		const driftedMovingVol = makeVolume(w, h, d, spacing, origin, (x, y, z) => {
			const mPt = {
				x: origin.x + x * spacing.x,
				y: origin.y + y * spacing.y,
				z: origin.z + z * spacing.z,
			};
			const fPt = applyTransformToPoint(negTrueT, mPt);
			const base = Math.max(-950, Math.min(1500, evalArchHu(fPt.x, fPt.y, fPt.z, false, 13)));
			return Math.round(1.4 * base + 150);
		});
		const driftedRes = refineVolumeRegistrationNccHuber(fixedVol, driftedMovingVol, {
			initialTransform: createIdentityMatrix4x4(),
			pyramidLevelsMm: [4.0, 1.5, 0.8],
			maxSamples: 2500,
		});
		assert.equal(driftedRes.ok, true);
		assert.equal(driftedRes.improved, true);
		const driftedErrMm = Math.hypot(
			driftedRes.translationMm.x - negTrueT[3],
			driftedRes.translationMm.y - negTrueT[7],
			driftedRes.translationMm.z - negTrueT[11],
		);
		assert.ok(
			driftedErrMm < 0.5,
			`Expected affine-drifted (-2.5°, -1.8 mm) error < 0.5 mm, got ${driftedErrMm.toFixed(3)} mm`,
		);
		assert.ok(driftedRes.nccAfter > 0.9, `Expected drifted NCC > 0.9, got ${driftedRes.nccAfter}`);
		assert.ok(Math.abs(driftedRes.determinant - 1) < 1e-4);

		console.log(
			JSON.stringify({
				check: "refineVolumeRegistrationNccHuber_neg_affine_drift",
				residualErrMm: Number(driftedErrMm.toFixed(3)),
				nccBefore: Number(driftedRes.nccBefore.toFixed(4)),
				nccAfter: Number(driftedRes.nccAfter.toFixed(4)),
				iterations: driftedRes.iterations,
				durationMs: Number(driftedRes.durationMs.toFixed(1)),
			}),
		);
	});

	it("flags thin bone walls (< 1.5 mm) in computeSignedDistanceMapSlice and suppresses false deltas on request", () => {
		const w = 32;
		const h = 32;
		const spacing = { x: 0.5, y: 0.5 };

		// 1.0 mm thick vertical cortical wall (2 px wide at 0.5 mm spacing)
		const thinFixed = new Int16Array(w * h);
		thinFixed.fill(-900);
		for (let y = 6; y <= 25; y++) {
			thinFixed[y * w + 15] = 900;
			thinFixed[y * w + 16] = 900;
		}
		const thinMoving = new Int16Array(w * h);
		thinMoving.fill(-900); // wall dropped below threshold (would look like red resorption!)

		const rawThin = computeSignedDistanceMapSlice(
			{ width: w, height: h, data: thinFixed },
			{ width: w, height: h, data: thinMoving },
			createIdentityMatrix4x4(),
			spacing,
		);
		assert.equal(rawThin.hasThinWalls, true);
		assert.ok(rawThin.thinWallPixelCount >= 30);

		const suppressed = computeSignedDistanceMapSlice(
			{ width: w, height: h, data: thinFixed },
			{ width: w, height: h, data: thinMoving },
			createIdentityMatrix4x4(),
			spacing,
			{ suppressThinWalls: true },
		);
		assert.equal(suppressed.hasThinWalls, true);
		assert.ok(Number.isNaN(suppressed.signedDistancesMm[15 * w + 15]));
		assert.ok(Number.isNaN(suppressed.signedDistancesMm[15 * w + 16]));

		// Thick bone block (6.5 x 6.5 mm) must NOT be marked as thin wall
		const thickData = new Int16Array(w * h);
		thickData.fill(-900);
		for (let y = 10; y <= 22; y++) {
			for (let x = 10; x <= 22; x++) {
				thickData[y * w + x] = 900;
			}
		}
		const thickRes = computeSignedDistanceMapSlice(
			{ width: w, height: h, data: thickData },
			{ width: w, height: h, data: thickData },
			createIdentityMatrix4x4(),
			spacing,
		);
		assert.equal(thickRes.hasThinWalls, false);
		assert.equal(thickRes.thinWallPixelCount, 0);
	});

	it("round-trips .nii.gz via CompressionStream, blocks gzip bombs, and flips X/Y/Z in a single allocation", async () => {
		const compressBytes = async (raw: ArrayBuffer | Uint8Array): Promise<Uint8Array> => {
			const src = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
			const owned = new Uint8Array(src.byteLength);
			owned.set(src);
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
			let off = 0;
			for (const p of parts) {
				out.set(p, off);
				off += p.byteLength;
			}
			return out;
		};

		const original = makeVolume(
			6,
			5,
			4,
			{ x: 0.2, y: 0.3, z: 0.5 },
			{ x: -12, y: 4, z: -8 },
			(x, y, z) => -1000 + x * 120 + y * 55 + z * 210,
		);
		const niiBytes = serializeVolumeToNifti1(original);
		const niiGz = await compressBytes(niiBytes);
		assert.ok(niiGz.byteLength < niiBytes.byteLength);

		const parsedGz = await parseNifti1VolumeAsync(niiGz, { id: "gz-roundtrip" });
		assert.deepEqual(parsedGz.dimensions, original.dimensions);
		assert.equal(parsedGz.minHU, original.minHU);
		assert.equal(parsedGz.maxHU, original.maxHU);
		assert.deepEqual(Array.from(parsedGz.data ?? []), Array.from(original.data ?? []));

		// Gzip bomb guard: 256 KB zeros compresses tightly, must abort while streaming past 32 KB limit
		const bombRaw = new Uint8Array(256 * 1024);
		const bombGz = await compressBytes(bombRaw);
		assert.ok(bombGz.byteLength < 8192);
		await assert.rejects(
			() => decompressStreamWithLimit(bombGz, { format: "gzip", maxOutputBytes: 32 * 1024 }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);
		await assert.rejects(
			() => parseNifti1VolumeAsync(bombGz, { maxDecompressedBytes: 32 * 1024 }),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);

		// Truncated/corrupt gzip fails honestly
		await assert.rejects(
			() => parseNifti1VolumeAsync(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad])),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "DECOMPRESS_FAILED",
		);

		// Pre-aborted signal rejects with AbortError
		const ctrl = new AbortController();
		ctrl.abort();
		await assert.rejects(
			() => parseNifti1VolumeAsync(niiGz, { signal: ctrl.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);

		// Single-allocation flipX + flipY + flipZ verification on INT16 aligned AND FLOAT32 scaled
		const w = 3;
		const h = 2;
		const d = 2;
		const flipInt16 = makeRawNiftiBuffer({
			littleEndian: true,
			width: w,
			height: h,
			depth: d,
			datatype: NIFTI1_DATATYPE_INT16,
			bitpix: 16,
			bytesPerVoxel: 2,
			sformCode: 1,
			writeVoxel: (v, off, i, le) => v.setInt16(off, i * 10 + 1, le),
		});
		const fv16 = new DataView(flipInt16);
		fv16.setFloat32(80, 0.5, true);
		fv16.setFloat32(84, 0.25, true);
		fv16.setFloat32(88, 1.0, true);
		fv16.setFloat32(280, -0.5, true); // flipX
		fv16.setFloat32(292, 10.0, true);
		fv16.setFloat32(300, -0.25, true); // flipY
		fv16.setFloat32(308, 20.0, true);
		fv16.setFloat32(320, -1.0, true); // flipZ
		fv16.setFloat32(324, 30.0, true);

		const res16 = parseNifti1Volume(flipInt16);
		assert.equal(res16.isFlippedX, true);
		assert.equal(res16.isFlippedY, true);
		// Original (x=0,y=0,z=0) value=1 moves to (2,1,1) -> index 1*6 + 1*3 + 2 = 11
		assert.equal(res16.data?.[11], 1);
		// Original (x=2,y=1,z=1) value=111 moves to (0,0,0) -> index 0
		assert.equal(res16.data?.[0], 111);
		assert.ok(Math.abs(res16.originMm.x - (10.0 - 2 * 0.5)) < 1e-5);
		assert.ok(Math.abs(res16.originMm.y - (20.0 - 1 * 0.25)) < 1e-5);
		assert.ok(Math.abs(res16.originMm.z - (30.0 - 1 * 1.0)) < 1e-5);

		const flipF32 = makeRawNiftiBuffer({
			littleEndian: true,
			width: w,
			height: h,
			depth: d,
			datatype: NIFTI1_DATATYPE_FLOAT32,
			bitpix: 32,
			bytesPerVoxel: 4,
			slope: 2,
			inter: -100,
			sformCode: 1,
			writeVoxel: (v, off, i, le) => v.setFloat32(off, i * 10, le),
		});
		const fv32 = new DataView(flipF32);
		fv32.setFloat32(280, -0.2, true);
		fv32.setFloat32(300, 0.25, true);
		fv32.setFloat32(320, -0.4, true);

		const res32 = parseNifti1Volume(flipF32);
		// Original (x=2,y=0,z=1) -> idx 1*6 + 0*3 + 2 = 8 -> raw 80 * 2 - 100 = 60 -> dst (0,0,0)
		assert.equal(res32.data?.[0], 60);
		// Original (x=0,y=0,z=0) -> raw 0 * 2 - 100 = -100 -> dst (2,0,1) -> idx 8
		assert.equal(res32.data?.[8], -100);
		assert.equal(res32.minHU, -100);
		assert.equal(res32.maxHU, 120);

		// Exhaustive verification of all 8 (flipX, flipY, flipZ) combinations against reference copy
		for (const fx of [false, true] as const) {
			for (const fy of [false, true] as const) {
				for (const fz of [false, true] as const) {
					const rawRef = new Int16Array(w * h * d);
					const buf8 = makeRawNiftiBuffer({
						littleEndian: true,
						width: w,
						height: h,
						depth: d,
						datatype: NIFTI1_DATATYPE_INT16,
						bitpix: 16,
						bytesPerVoxel: 2,
						sformCode: 1,
						writeVoxel: (v, off, i, le) => {
							const val = -500 + i * 73;
							rawRef[i] = val;
							v.setInt16(off, val, le);
						},
					});
					const dv8 = new DataView(buf8);
					dv8.setFloat32(80, 0.2, true);
					dv8.setFloat32(84, 0.3, true);
					dv8.setFloat32(88, 0.4, true);
					dv8.setFloat32(280, fx ? -0.2 : 0.2, true);
					dv8.setFloat32(300, fy ? -0.3 : 0.3, true);
					dv8.setFloat32(320, fz ? -0.4 : 0.4, true);

					const parsed8 = parseNifti1Volume(buf8);
					assert.equal(Boolean(parsed8.isFlippedX), fx);
					assert.equal(Boolean(parsed8.isFlippedY), fy);
					for (let z = 0; z < d; z++) {
						const dz = fz ? d - 1 - z : z;
						for (let y = 0; y < h; y++) {
							const dy = fy ? h - 1 - y : y;
							for (let x = 0; x < w; x++) {
								const dx = fx ? w - 1 - x : x;
								const srcVal = rawRef[z * w * h + y * w + x];
								const dstVal = parsed8.data?.[dz * w * h + dy * w + dx];
								assert.equal(dstVal, srcVal, `Mismatch for flip=(${fx},${fy},${fz}) at (${x},${y},${z})`);
							}
						}
					}
				}
			}
		}
	});
});
