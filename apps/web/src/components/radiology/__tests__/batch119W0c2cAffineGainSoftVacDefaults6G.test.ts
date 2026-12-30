import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	applyHuCalibration,
	calibrateCbctVolumeHistogram,
} from "@dental/shared/radiology";
import {
	CANONICAL_CBCT_SETTINGS,
	resolvePanoramicSoftVacHU as resolveSoftVacFromLeaf,
} from "../cbctLutMath";
import { resolvePanoramicSoftVacHU as resolveSoftVacFromCpu } from "../cbctPanoramicCpuEngine";
import {
	computeAutoExposureForPanoramicHu,
	probePanoramicHuField,
} from "../cbctPanoramicAutoExposure";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS } from "../archSpline/cbctArchSplineTypes";
import {
	buildDentalArchCurve,
	buildManualDentalArchCurveFromPoints,
	createDentalArchCurve,
	createEmptyDentalArchCurve,
} from "../archSpline/cbctArchProjectionMath";
import { detectAutoArchSplineV2 } from "../autoArchSplineV2";
import { createEmptyCbctVolume } from "../cbctMprMath";
import {
	DICOM_TRANSFER_SYNTAX,
	decodeSliceVoxels,
} from "../dicomSliceHeaderParser";
import { buildVolumeFromDicomBuffers } from "../dicomLoader/realDicomVoxelIngestion";
import {
	handleDecodeDicomSlices,
} from "../mpr/sliceWorker/cbctWorkerDicomHandlers";
import type { CbctWorkerOutboundMessage } from "../mpr/sliceWorker/cbctSliceWorkerTypes";
import { syncDecodeDicomSlices } from "../mpr/workerBridge/syncFallbackReslice";

function buildSyntheticHistogram(
	specs: ReadonlyArray<readonly [number, number, number]>,
): Float32Array {
	const total = specs.reduce((s, [, , n]) => s + n, 0);
	const out = new Float32Array(total);
	let pos = 0;
	for (const [base, mod, count] of specs) {
		for (let i = 0; i < count; i++) {
			out[pos++] = base + (i % mod);
		}
	}
	return out;
}

function buildPart10DicomSlice(params: {
	readonly rows: number;
	readonly cols: number;
	readonly zPos: number;
	readonly pixels: Uint16Array | Int16Array;
	readonly pixelRepresentation: 0 | 1;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
}): ArrayBuffer {
	const tags: Uint8Array[] = [];
	const pushEl = (group: number, elem: number, vr: string, bytes: Uint8Array) => {
		const pad = bytes.byteLength % 2 === 1 ? 1 : 0;
		const el = new Uint8Array(8 + bytes.byteLength + pad);
		const dv = new DataView(el.buffer);
		dv.setUint16(0, group, true);
		dv.setUint16(2, elem, true);
		el[4] = vr.charCodeAt(0);
		el[5] = vr.charCodeAt(1);
		dv.setUint16(6, bytes.byteLength + pad, true);
		el.set(bytes, 8);
		if (pad) el[8 + bytes.byteLength] = 0x20;
		tags.push(el);
	};
	const encStr = (s: string) => new TextEncoder().encode(s);
	const encU16 = (v: number) => {
		const b = new Uint8Array(2);
		new DataView(b.buffer).setUint16(0, v, true);
		return b;
	};
	pushEl(0x0002, 0x0010, "UI", encStr(DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN));
	pushEl(0x0020, 0x0032, "DS", encStr(`0\\0\\${params.zPos}`));
	pushEl(0x0020, 0x0037, "DS", encStr("1\\0\\0\\0\\1\\0"));
	pushEl(0x0028, 0x0010, "US", encU16(params.rows));
	pushEl(0x0028, 0x0011, "US", encU16(params.cols));
	pushEl(0x0028, 0x0030, "DS", encStr("0.5\\0.5"));
	pushEl(0x0028, 0x0100, "US", encU16(16));
	pushEl(0x0028, 0x0101, "US", encU16(16));
	pushEl(0x0028, 0x0103, "US", encU16(params.pixelRepresentation));
	pushEl(0x0028, 0x1052, "DS", encStr(String(params.rescaleIntercept)));
	pushEl(0x0028, 0x1053, "DS", encStr(String(params.rescaleSlope)));

	const rawBytes = new Uint8Array(params.pixels.buffer, params.pixels.byteOffset, params.pixels.byteLength);
	const pxHdr = new Uint8Array(12);
	const pdv = new DataView(pxHdr.buffer);
	pdv.setUint16(0, 0x7fe0, true);
	pdv.setUint16(2, 0x0010, true);
	pxHdr[4] = "O".charCodeAt(0);
	pxHdr[5] = "W".charCodeAt(0);
	pdv.setUint32(8, rawBytes.byteLength, true);
	tags.push(pxHdr, rawBytes);

	const total = 132 + tags.reduce((s, a) => s + a.byteLength, 0);
	const out = new Uint8Array(total);
	out[128] = 0x44;
	out[129] = 0x49;
	out[130] = 0x43;
	out[131] = 0x4d;
	let off = 132;
	for (const t of tags) {
		out.set(t, off);
		off += t.byteLength;
	}
	return out.buffer;
}

describe("Batch 119: W0c-2c affineGain, softVacHU SSOT, 6.5mm defaults & Int16 saturation telemetry (6G)", () => {
	it("1. Preserves affine invariance on C01-like wide-range 3.7x stretch (gain < 0.15) and 0.25x compression (gain > 3.5) with fail-safe guards", () => {
		// C01-like wide-range histogram: air=-1000, soft=+2484 (span=3484 => gain≈0.29848), bone=+5000, enamel=+10000
		const c01Like = buildSyntheticHistogram([
			[-1000, 15, 900],
			[2484, 30, 1000],
			[5000, 80, 400],
			[10000, 150, 150],
		]);
		const calOrig = calibrateCbctVolumeHistogram(c01Like);
		assert.ok(calOrig.affineGain !== undefined, "Wide-range C01-like scan must calibrate affineGain");
		assert.ok(
			Math.abs(calOrig.affineGain - 0.29848) < 0.03,
			`Expected orig affineGain near 0.29848, got ${calOrig.affineGain}`,
		);

		// Unclipped Float32 affine transform: v' = 3.7 * v - 420 -> true gain = 0.29848 / 3.7 = 0.08067 (< 0.15!)
		const stretched = new Float32Array(c01Like.length);
		for (let i = 0; i < c01Like.length; i++) {
			stretched[i] = (c01Like[i] ?? 0) * 3.7 - 420;
		}
		const calStretch = calibrateCbctVolumeHistogram(stretched);
		assert.ok(calStretch.affineGain !== undefined, "Stretched scan must calibrate affineGain");
		assert.ok(
			calStretch.affineGain < 0.15,
			`Stretched affineGain (${calStretch.affineGain}) must NOT clamp at old 0.15 floor`,
		);
		assert.ok(
			Math.abs(calStretch.affineGain * 3.7 - calOrig.affineGain) <= 0.005,
			`Scale ratio mismatch: ${calStretch.affineGain} * 3.7 = ${(calStretch.affineGain * 3.7).toFixed(5)} vs ${calOrig.affineGain}`,
		);

		// Direct affine-mapped HU parity when true affine transform is unclipped
		const exactAffCal = {
			shiftOffsetHu: 0,
			affineGain: calOrig.affineGain / 3.7,
			affineOffsetHu: (calOrig.affineOffsetHu ?? 0) + (420 * calOrig.affineGain) / 3.7,
		};
		for (const probe of [-1000, 2484, 5000, 10000, 29548]) {
			const diff = Math.abs(
				applyHuCalibration(probe * 3.7 - 420, exactAffCal) - applyHuCalibration(probe, calOrig),
			);
			assert.ok(diff <= 1e-3, `Exact affine parity violated at ${probe}: diff=${diff}`);
		}

		// Histogram-recalibrated parity across physiological range
		let maxStretchErr = 0;
		for (const probe of [-1000, 2484, 5000, 10000]) {
			const origHu = applyHuCalibration(probe, calOrig);
			const affHu = applyHuCalibration(probe * 3.7 - 420, calStretch);
			maxStretchErr = Math.max(maxStretchErr, Math.abs(affHu - origHu));
		}
		assert.ok(
			maxStretchErr <= 180,
			`Expected close histogram-recalibrated HU parity (old clamp caused >2500 HU error!), got maxErr=${maxStretchErr.toFixed(1)}`,
		);

		// Symmetric compression on canonical HU: v' = 0.25 * v + 100 -> span=260 (<280!), true gain = 4.0 (>3.5!)
		const canonical = buildSyntheticHistogram([
			[-1000, 10, 900],
			[40, 10, 1000],
			[700, 30, 350],
			[1900, 60, 150],
		]);
		const compressed = new Float32Array(canonical.length);
		for (let i = 0; i < canonical.length; i++) {
			compressed[i] = (canonical[i] ?? 0) * 0.25 + 100;
		}
		const calComp = calibrateCbctVolumeHistogram(compressed);
		assert.ok(calComp.affineGain !== undefined, "0.25x compressed scan must calibrate affineGain");
		assert.ok(
			calComp.affineGain > 3.5 && calComp.affineGain <= 4.3,
			`Compressed affineGain (${calComp.affineGain}) must recover ~4.0 without clamping at 3.5`,
		);

		// Fail-safe on empty, zero-variance, NaN, Infinity
		for (const bad of [
			[],
			[500, 500, 500, 500],
			[Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
		]) {
			const res = calibrateCbctVolumeHistogram(bad);
			assert.equal(res.affineGain, undefined);
			assert.equal(res.confidence, 0);
			assert.equal(Number.isFinite(res.shiftOffsetHu), true);
		}

		// applyHuCalibration rejects corrupted affineGain (0 / NaN / Infinity / negative) and non-finite offsets
		assert.equal(applyHuCalibration(1234, { shiftOffsetHu: 0, affineGain: 0, affineOffsetHu: -500 }), 1234);
		assert.equal(applyHuCalibration(1234, { shiftOffsetHu: 0, affineGain: Number.NaN, affineOffsetHu: 0 }), 1234);
		assert.equal(
			applyHuCalibration(1234, { shiftOffsetHu: 0, affineGain: Number.POSITIVE_INFINITY, affineOffsetHu: 0 }),
			1234,
		);
		assert.equal(applyHuCalibration(1234, { shiftOffsetHu: 0, affineGain: -2, affineOffsetHu: 0 }), 1234);
		assert.equal(
			applyHuCalibration(1234, { shiftOffsetHu: -1024, affineGain: 0, affineOffsetHu: 0 }),
			210,
		);
		assert.equal(
			applyHuCalibration(1234, { shiftOffsetHu: 0, affineGain: 2.0, affineOffsetHu: Number.NaN }),
			1234,
		);
		assert.equal(applyHuCalibration(1234, { shiftOffsetHu: Number.NaN }), 1234);
	});

	it("2. Shares single acyclic resolvePanoramicSoftVacHU SSOT in auto-exposure and keeps softVacHU === -1000 at -1000/-1050", () => {
		assert.equal(resolveSoftVacFromLeaf, resolveSoftVacFromCpu);
		assert.equal(resolveSoftVacFromLeaf(-500), -950);
		assert.equal(resolveSoftVacFromLeaf(-950), -1000);
		assert.equal(resolveSoftVacFromLeaf(-1000), -1000);
		assert.equal(resolveSoftVacFromLeaf(-1050), -1000);
		assert.equal(resolveSoftVacFromLeaf(-1200), -1650);

		const field = new Float32Array(4000);
		for (let i = 0; i < field.length; i++) {
			const f = i / field.length;
			field[i] = f < 0.25 ? -1000 : f < 0.7 ? 40 + (i % 60) : 700 + (i % 800);
		}
		for (const ac of [-1000, -1050] as const) {
			const ae = computeAutoExposureForPanoramicHu(field, field.length, {
				mode: "ray_sum",
				baseAirCutoffHU: ac,
			});
			assert.ok(ae !== null);
			assert.equal(
				ae.softVacHU,
				-1000,
				`Auto-exposure at airCutoffHU=${ac} must yield softVacHU=-1000 (not ${ae.softVacHU})`,
			);
		}
		const ae500 = computeAutoExposureForPanoramicHu(field, field.length, {
			mode: "film_opg",
			baseAirCutoffHU: -500,
		});
		assert.ok(ae500 !== null);
		assert.equal(ae500.softVacHU, -950);

		// probePanoramicHuField must keep -1000 HU vacuum strictly -1000 and avoid inverted smoothstep/NaN at -1000/-1050
		const vol = createEmptyCbctVolume(24, 24, 16, 1.0, -1000);
		vol.originMm = { x: -12, y: -12, z: -8 };
		if (vol.data) {
			for (let z = 4; z < 12; z++) {
				for (let y = 8; y < 16; y++) {
					for (let x = 8; x < 16; x++) vol.data[z * 24 * 24 + y * 24 + x] = 100;
				}
			}
		}
		const cols = 8;
		const colPtX = new Float64Array(cols).fill(0);
		const colPtY = new Float64Array(cols);
		const colNormX = new Float64Array(cols).fill(1);
		const colNormY = new Float64Array(cols).fill(0);
		// Columns 0..3 sit in pure vacuum (y=-10), columns 4..7 sit in soft tissue (y=0)
		for (let c = 0; c < cols; c++) colPtY[c] = c < 4 ? -10 : 0;

		for (const ac of [-1000, -1050] as const) {
			const probed = probePanoramicHuField(
				vol,
				colPtX,
				colPtY,
				colNormX,
				colNormY,
				cols,
				8,
				6,
				-6,
				3.25,
				"film_opg",
				ac,
			);
			let nonFinite = 0;
			for (let i = 0; i < probed.count; i++) {
				if (!Number.isFinite(probed.field[i] ?? 0)) nonFinite++;
			}
			assert.equal(nonFinite, 0, `probePanoramicHuField airCutoff=${ac} emitted NaN/Inf`);
			assert.equal(probed.field[0], -1000, `probePanoramicHuField airCutoff=${ac} vacuum must stay -1000`);
		}
	});

	it("3. Defaults arch projection & autoArchSplineV2 to CANONICAL_CBCT_SETTINGS.panoThicknessMm (6.5) while preserving explicit 12.0", () => {
		assert.equal(CANONICAL_CBCT_SETTINGS.panoThicknessMm, 6.5);
		assert.equal(buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS).focalTroughThicknessMm, 6.5);
		assert.equal(createDentalArchCurve("mandible").focalTroughThicknessMm, 6.5);
		assert.equal(createEmptyDentalArchCurve("mandible").focalTroughThicknessMm, 6.5);
		assert.equal(createEmptyDentalArchCurve("mandible", Number.NaN).focalTroughThicknessMm, 6.5);
		assert.equal(createEmptyDentalArchCurve("mandible", 0).focalTroughThicknessMm, 6.5);
		assert.equal(
			buildManualDentalArchCurveFromPoints([
				{ x: -10, y: 0 },
				{ x: 0, y: -10 },
				{ x: 10, y: 0 },
			]).focalTroughThicknessMm,
			6.5,
		);
		assert.equal(buildManualDentalArchCurveFromPoints([]).focalTroughThicknessMm, 6.5);

		// Explicit legacy 12.0 must be preserved 1:1
		assert.equal(
			buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0).focalTroughThicknessMm,
			12.0,
		);
		assert.equal(createDentalArchCurve("mandible", "mandible", 12.0).focalTroughThicknessMm, 12.0);
		assert.equal(createEmptyDentalArchCurve("mandible", 12.0).focalTroughThicknessMm, 12.0);
		assert.equal(
			buildManualDentalArchCurveFromPoints(
				[
					{ x: -10, y: 0 },
					{ x: 10, y: 0 },
				],
				"mandible",
				{ focalTroughThicknessMm: 12.0 },
			).focalTroughThicknessMm,
			12.0,
		);

		const vol = createEmptyCbctVolume(48, 48, 24, 1.0, -1000);
		assert.equal(detectAutoArchSplineV2(vol, "mandible").archCurve.focalTroughThicknessMm, 6.5);
		assert.equal(detectAutoArchSplineV2(vol, "mandible", 12.0).archCurve.focalTroughThicknessMm, 12.0);
	});

	it("4. Counts Int16Array saturation accurately across direct, masked, flipped, worker, sync fallback, and end-to-end DICOM ingestion with NaN/Inf guards", async () => {
		// Direct linear integer uint16 saturation
		const rawLin = new Uint16Array([0, 1000, 30000, 40000, 65535, 32767]);
		const dstLin = new Int16Array(6);
		const stLin = decodeSliceVoxels({
			rawSlice: rawLin,
			voxelData: dstLin,
			baseIdx: 0,
			sliceVoxelCount: 6,
			width: 3,
			height: 2,
			bitsStored: 16,
			isSigned: false,
			isLinearInteger: true,
			intIntercept: 0,
			slope: 1,
			intercept: 0,
			flipX: false,
			flipY: false,
		});
		assert.equal(stLin.clippedVoxelCount, 2);
		assert.equal(stLin.clippedHighCount, 2);
		assert.equal(stLin.clippedLowCount, 0);
		assert.equal(stLin.preClipMaxHU, 65535);
		assert.equal(stLin.maxHU, 32767);
		assert.equal(dstLin[3], 32767);
		assert.equal(dstLin[4], 32767);

		// Non-linear float slope > 1 (simulates C01 max=29548 pushed past 32767 by slope=1.5)
		const rawSlope = new Uint16Array([100, 29548, 200, 300]);
		const dstSlope = new Int16Array(4);
		const stSlope = decodeSliceVoxels({
			rawSlice: rawSlope,
			voxelData: dstSlope,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 2,
			height: 2,
			bitsStored: 16,
			isSigned: false,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 1.5,
			intercept: -100,
			flipX: false,
			flipY: false,
		});
		assert.equal(stSlope.clippedVoxelCount, 1);
		assert.equal(stSlope.clippedHighCount, 1);
		assert.equal(stSlope.preClipMaxHU, Math.round(29548 * 1.5 - 100));
		assert.equal(dstSlope[1], 32767);

		// Negative signed overflow + flipped path
		const rawNeg = new Int16Array([-25000, 0, 25000, 10]);
		const dstNeg = new Int16Array(4);
		const stNeg = decodeSliceVoxels({
			rawSlice: rawNeg,
			voxelData: dstNeg,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 2,
			height: 2,
			bitsStored: 16,
			isSigned: true,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 2.0,
			intercept: 0,
			flipX: true,
			flipY: true,
		});
		assert.equal(stNeg.clippedVoxelCount, 2);
		assert.equal(stNeg.clippedLowCount, 1);
		assert.equal(stNeg.clippedHighCount, 1);
		assert.equal(stNeg.preClipMinHU, -50000);
		assert.equal(stNeg.preClipMaxHU, 50000);

		// Non-finite overflow: safeIntercept sanitizes -Infinity -> 0, so raw=0 stays 0 while ±1e308 saturate cleanly
		const rawInf = new Int16Array([10, -10, 0, 1]);
		const dstInf = new Int16Array(4);
		const stInf = decodeSliceVoxels({
			rawSlice: rawInf,
			voxelData: dstInf,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 2,
			height: 2,
			bitsStored: 16,
			isSigned: true,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 1e308,
			intercept: Number.NEGATIVE_INFINITY,
			flipX: false,
			flipY: false,
		});
		assert.equal(stInf.clippedVoxelCount, 3);
		assert.equal(stInf.clippedHighCount, 2);
		assert.equal(stInf.clippedLowCount, 1);
		assert.equal(dstInf[0], 32767);
		assert.equal(dstInf[1], -32768);
		assert.equal(dstInf[2], 0);
		assert.equal(dstInf[3], 32767);

		// Worker handler and sync fallback must return exact clip telemetry parity
		const workerMsgs: CbctWorkerOutboundMessage[] = [];
		handleDecodeDicomSlices(
			{
				type: "DECODE_DICOM_SLICES",
				requestId: 119,
				tasks: [
					{
						sliceIndex: 0,
						buffer: rawSlope.buffer,
						pixelDataByteOffset: 0,
						width: 2,
						height: 2,
						bitsStored: 16,
						isSigned: false,
						rescaleSlope: 1.5,
						rescaleIntercept: -100,
						flipX: false,
						flipY: false,
					},
				],
			},
			(msg) => workerMsgs.push(msg),
		);
		const wMsg = workerMsgs[0];
		assert.ok(wMsg && wMsg.type === "DICOM_SLICES_DECODED");
		assert.equal(wMsg.results[0]?.clippedVoxelCount, 1);
		assert.equal(wMsg.results[0]?.clippedHighCount, 1);
		assert.equal(wMsg.results[0]?.preClipMaxHU, 44222);

		const syncRes = syncDecodeDicomSlices([
			{
				sliceIndex: 0,
				buffer: rawSlope.buffer,
				pixelDataByteOffset: 0,
				width: 2,
				height: 2,
				bitsStored: 16,
				isSigned: false,
				rescaleSlope: 1.5,
				rescaleIntercept: -100,
				flipX: false,
				flipY: false,
			},
		]);
		assert.equal(syncRes[0]?.clippedVoxelCount, 1);
		assert.equal(syncRes[0]?.clippedHighCount, 1);
		assert.equal(syncRes[0]?.preClipMaxHU, 44222);

		// End-to-end buildVolumeFromDicomBuffers saturation reporting + clean scan zero clips
		const satPx = new Uint16Array([100, 29548, 200, 300]);
		const satVol = await buildVolumeFromDicomBuffers([
			{
				buffer: buildPart10DicomSlice({
					rows: 2,
					cols: 2,
					zPos: 0,
					pixels: satPx,
					pixelRepresentation: 0,
					rescaleSlope: 1.5,
					rescaleIntercept: -100,
				}),
				fileName: "s0.dcm",
			},
			{
				buffer: buildPart10DicomSlice({
					rows: 2,
					cols: 2,
					zPos: 1,
					pixels: new Uint16Array([50, 60, 70, 80]),
					pixelRepresentation: 0,
					rescaleSlope: 1.5,
					rescaleIntercept: -100,
				}),
				fileName: "s1.dcm",
			},
		]);
		assert.equal(satVol.clippedVoxelCount, 1);
		assert.equal(satVol.clippedHighCount, 1);
		assert.equal(satVol.clippedLowCount, 0);
		assert.equal(satVol.preClipMaxHU, 44222);
		assert.equal(satVol.maxHU, 32767);

		const cleanVol = await buildVolumeFromDicomBuffers([
			{
				buffer: buildPart10DicomSlice({
					rows: 2,
					cols: 2,
					zPos: 0,
					pixels: new Uint16Array([0, 1000, 2000, 3000]),
					pixelRepresentation: 0,
					rescaleSlope: 1.0,
					rescaleIntercept: -1024,
				}),
				fileName: "c0.dcm",
			},
		]);
		assert.equal(cleanVol.clippedVoxelCount, 0);
		assert.equal(cleanVol.preClipMaxHU, undefined);

		// Verify real local demo_cbct saturation telemetry (152-FZ: numeric stats only, no names)
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const demoDir = [
			path.resolve(testDir, "../../../../../../api/data/radiology/demo_cbct"),
			path.resolve(testDir, "../../../../../public/radiology/demo_cbct"),
		].find((d) => fs.existsSync(path.join(d, "manifest.json")));
		if (demoDir) {
			const parsed: unknown = JSON.parse(fs.readFileSync(path.join(demoDir, "manifest.json"), "utf-8"));
			if (parsed && typeof parsed === "object" && "slices" in parsed && Array.isArray(parsed.slices)) {
				const sliceNames = parsed.slices.filter((s): s is string => typeof s === "string");
				const items = sliceNames.slice(0, 12).map((name) => {
					const buf = fs.readFileSync(path.join(demoDir, name));
					return {
						buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
						fileName: name,
					};
				});
				const demoVol = await buildVolumeFromDicomBuffers(items);
				assert.equal(typeof demoVol.clippedVoxelCount, "number");
				assert.ok(Number.isFinite(demoVol.maxHU));
			}
		}
	});
});
