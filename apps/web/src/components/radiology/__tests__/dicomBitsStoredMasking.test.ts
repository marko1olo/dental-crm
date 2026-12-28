/**
 * dicomBitsStoredMasking.test.ts — Regression & Negative Tests for DICOM BitsStored Masking
 *
 * Covers the CT5 FONA XPan 3D P0 bug (BA=16, BS=14, PR=0, slope=1, intercept=-1024, overlays=0):
 * unsigned high-density voxels 16384..29823 (fillings/crowns/gutta-percha) MUST NOT be
 * truncated by `raw & 0x3FFF` into wraparound holes (-901..+12415).
 *
 * Verifies all 5 decoding paths + header overlay detection (DICOM PS3.3 C.9.2):
 * 1. dicomSliceHeaderParser.ts (parseDicomSliceHeader, extractCalibratedVoxelHU, decodeSliceVoxels)
 * 2. dicomMultiFrameLoader.ts / dicomMultiFrameParser.ts (parseMultiFrameDicomHeader, calibrateMultiFrameVoxel, extractDicomFrame, generateMultiFrameProgressiveLodVolume, buildVolumeFromMultiFrameDicom)
 * 3. dicomProgressiveLod.ts (generateProgressiveLodVolume)
 * 4. mpr/sliceWorker/cbctWorkerDicomHandlers.ts (handleDecodeDicomSlices, handleGenerateProgressiveLod)
 * 5. mpr/workerBridge/syncFallbackReslice.ts (syncDecodeDicomSlices, syncGenerateProgressiveLod)
 * + end-to-end buildVolumeFromDicomBuffers
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	decodeSliceVoxels,
	decodeStoredSampleValue,
	extractCalibratedVoxelHU,
	parseDicomSliceHeader,
	resolveEffectiveBitsMask,
} from "../dicomSliceHeaderParser";
import {
	buildVolumeFromMultiFrameDicom,
	calibrateMultiFrameVoxel,
	extractDicomFrame,
	generateMultiFrameProgressiveLodVolume,
	parseMultiFrameDicomHeader,
} from "../dicomMultiFrameLoader";
import { generateProgressiveLodVolume } from "../dicomProgressiveLod";
import {
	handleDecodeDicomSlices,
	handleGenerateProgressiveLod,
} from "../mpr/sliceWorker/cbctWorkerDicomHandlers";
import {
	syncDecodeDicomSlices,
	syncGenerateProgressiveLod,
} from "../mpr/workerBridge/syncFallbackReslice";
import { buildVolumeFromDicomBuffers } from "../realDicomVolumeLoader";
import type { CbctWorkerOutboundMessage } from "../mpr/sliceWorker/cbctSliceWorkerTypes";

const CT5_RAW_SAMPLES = [15990, 16383, 16507, 18400, 29823, 40000] as const;
const CT5_EXPECTED_UNMASKED_HU = [14966, 15359, 15483, 17376, 28799, 32767] as const;
const CT5_EXPECTED_MASKED_HU = [14966, 15359, -901, 992, 12415, 6208] as const;

interface SyntheticDicomOptions {
	readonly rows: number;
	readonly cols: number;
	readonly numberOfFrames?: number;
	readonly bitsAllocated?: number;
	readonly bitsStored: number;
	readonly highBit?: number;
	readonly pixelRepresentation: number;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly pixels: readonly number[];
	readonly overlayMode?: "none" | "separate_modern" | "embedded_6000" | "embedded_6002_pos_only";
	readonly zMm?: number;
}

function buildSyntheticPart10Dicom(opts: SyntheticDicomOptions): ArrayBuffer {
	const frames = opts.numberOfFrames ?? 1;
	const bitsAllocated = opts.bitsAllocated ?? 16;
	const pixelCount = opts.rows * opts.cols * frames;
	const pixelBytes = pixelCount * 2;
	const buffer = new ArrayBuffer(2048 + pixelBytes);
	const view = new DataView(buffer);
	const u8 = new Uint8Array(buffer);

	// Preamble + DICM magic
	u8[128] = 0x44;
	u8[129] = 0x49;
	u8[130] = 0x43;
	u8[131] = 0x4d;
	let off = 132;

	const writeUS = (group: number, element: number, val: number) => {
		view.setUint16(off, group, true);
		view.setUint16(off + 2, element, true);
		u8[off + 4] = 0x55; // 'U'
		u8[off + 5] = 0x53; // 'S'
		view.setUint16(off + 6, 2, true);
		view.setUint16(off + 8, val, true);
		off += 10;
	};

	const writeStr = (group: number, element: number, vr: string, text: string) => {
		let s = text;
		if (s.length % 2 !== 0) s += " ";
		const bytes = new TextEncoder().encode(s);
		view.setUint16(off, group, true);
		view.setUint16(off + 2, element, true);
		u8[off + 4] = vr.charCodeAt(0);
		u8[off + 5] = vr.charCodeAt(1);
		view.setUint16(off + 6, bytes.length, true);
		u8.set(bytes, off + 8);
		off += 8 + bytes.length;
	};

	const writeOB = (group: number, element: number, payload: Uint8Array) => {
		view.setUint16(off, group, true);
		view.setUint16(off + 2, element, true);
		u8[off + 4] = 0x4f; // 'O'
		u8[off + 5] = 0x42; // 'B'
		view.setUint16(off + 6, 0, true);
		view.setUint32(off + 8, payload.byteLength, true);
		u8.set(payload, off + 12);
		off += 12 + payload.byteLength;
	};

	writeStr(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	writeStr(0x0018, 0x0050, "DS", "0.25");
	writeStr(0x0020, 0x0032, "DS", `0\\0\\${opts.zMm ?? 0}`);
	writeStr(0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	if (frames > 1) {
		writeStr(0x0028, 0x0008, "IS", String(frames));
	}
	writeUS(0x0028, 0x0010, opts.rows);
	writeUS(0x0028, 0x0011, opts.cols);
	writeStr(0x0028, 0x0030, "DS", "0.25\\0.25");
	writeUS(0x0028, 0x0100, bitsAllocated);
	writeUS(0x0028, 0x0101, opts.bitsStored);
	writeUS(0x0028, 0x0102, opts.highBit ?? opts.bitsStored - 1);
	writeUS(0x0028, 0x0103, opts.pixelRepresentation);
	writeStr(0x0028, 0x1050, "DS", "11873");
	writeStr(0x0028, 0x1051, "DS", "16383");
	writeStr(0x0028, 0x1052, "DS", String(opts.rescaleIntercept));
	writeStr(0x0028, 0x1053, "DS", String(opts.rescaleSlope));

	if (opts.overlayMode === "separate_modern") {
		writeUS(0x6000, 0x0100, 1);
		writeUS(0x6000, 0x0102, 0);
		writeOB(0x6000, 0x3000, new Uint8Array([0x01, 0x02]));
	} else if (opts.overlayMode === "embedded_6000") {
		writeUS(0x6000, 0x0100, bitsAllocated);
		writeUS(0x6000, 0x0102, opts.bitsStored);
	} else if (opts.overlayMode === "embedded_6002_pos_only") {
		writeUS(0x6002, 0x0100, 1);
		writeUS(0x6002, 0x0102, opts.bitsStored);
	}

	// Ensure even pixel data alignment
	view.setUint16(off, 0x7fe0, true);
	view.setUint16(off + 2, 0x0010, true);
	u8[off + 4] = 0x4f;
	u8[off + 5] = 0x57;
	view.setUint16(off + 6, 0, true);
	view.setUint32(off + 8, pixelBytes, true);
	off += 12;

	for (let i = 0; i < pixelCount; i++) {
		const sample = opts.pixels[i % opts.pixels.length] ?? 0;
		if (opts.pixelRepresentation === 1) {
			view.setInt16(off + i * 2, sample, true);
		} else {
			view.setUint16(off + i * 2, sample, true);
		}
	}
	return buffer.slice(0, off + pixelBytes);
}

describe("DICOM BitsStored masking SSOT (CT5 FONA XPan 3D P0 regression)", () => {
	it("SSOT resolveEffectiveBitsMask & decodeStoredSampleValue obey signed / overlay / unsigned rules", () => {
		// Unsigned 14-bit without embedded overlay -> DO NOT mask (preserve full uint16)
		const unmasked = resolveEffectiveBitsMask(14, false, false);
		assert.equal(unmasked.shouldMask, false);
		assert.equal(unmasked.mask, 0xffff);
		assert.equal(decodeStoredSampleValue(16507, unmasked, false), 16507);
		assert.equal(decodeStoredSampleValue(29823, unmasked, false), 29823);

		// Unsigned 14-bit with embedded overlay -> MUST mask to 0x3FFF
		const masked = resolveEffectiveBitsMask(14, false, true);
		assert.equal(masked.shouldMask, true);
		assert.equal(masked.mask, 0x3fff);
		assert.equal(decodeStoredSampleValue(16507, masked, false), 123);

		// Signed 12-bit without overlay -> MUST mask & sign-extend (0xFFFB -> -5)
		const signed12 = resolveEffectiveBitsMask(12, true, false);
		assert.equal(signed12.shouldMask, true);
		assert.equal(signed12.mask, 0x0fff);
		assert.equal(decodeStoredSampleValue(0xfffb, signed12, true), -5);

		// Single-value helpers agree identically
		for (let i = 0; i < CT5_RAW_SAMPLES.length; i++) {
			const raw = CT5_RAW_SAMPLES[i]!;
			assert.equal(
				extractCalibratedVoxelHU(raw, 14, false, 1, -1024, false),
				CT5_EXPECTED_UNMASKED_HU[i],
			);
			assert.equal(
				calibrateMultiFrameVoxel(raw, 14, false, 1, -1024, false),
				CT5_EXPECTED_UNMASKED_HU[i],
			);
			assert.equal(
				extractCalibratedVoxelHU(raw, 14, false, 1, -1024, true),
				CT5_EXPECTED_MASKED_HU[i],
			);
			assert.equal(
				calibrateMultiFrameVoxel(raw, 14, false, 1, -1024, true),
				CT5_EXPECTED_MASKED_HU[i],
			);
		}
		assert.equal(extractCalibratedVoxelHU(0xfffb, 12, true, 1, 0, false), -5);
		assert.equal(calibrateMultiFrameVoxel(0xfffb, 12, true, 1, 0, false), -5);
	});

	it("detects retired embedded 60xx overlays while ignoring modern separate (60xx,3000) overlays", () => {
		const noOverlay = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "none",
		});
		assert.equal(parseDicomSliceHeader(noOverlay).hasEmbeddedOverlay, false);
		assert.equal(parseMultiFrameDicomHeader(noOverlay).hasEmbeddedOverlay, false);

		const separateOverlay = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "separate_modern",
		});
		assert.equal(parseDicomSliceHeader(separateOverlay).hasEmbeddedOverlay, false);
		assert.equal(parseMultiFrameDicomHeader(separateOverlay).hasEmbeddedOverlay, false);

		const embedded6000 = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "embedded_6000",
		});
		assert.equal(parseDicomSliceHeader(embedded6000).hasEmbeddedOverlay, true);
		assert.equal(parseMultiFrameDicomHeader(embedded6000).hasEmbeddedOverlay, true);

		const embedded6002 = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "embedded_6002_pos_only",
		});
		assert.equal(parseDicomSliceHeader(embedded6002).hasEmbeddedOverlay, true);
		assert.equal(parseMultiFrameDicomHeader(embedded6002).hasEmbeddedOverlay, true);
	});

	it("1) dicomSliceHeaderParser.decodeSliceVoxels preserves CT5 values, masks overlays, and sign-extends PR=1", () => {
		const rawCt5 = new Uint16Array(CT5_RAW_SAMPLES);
		const out = new Int16Array(6);

		// Unmasked fast-path (no flip)
		decodeSliceVoxels({
			rawSlice: rawCt5,
			voxelData: out,
			baseIdx: 0,
			sliceVoxelCount: 6,
			width: 3,
			height: 2,
			bitsStored: 14,
			isSigned: false,
			isLinearInteger: true,
			intIntercept: -1024,
			slope: 1,
			intercept: -1024,
			hasEmbeddedOverlay: false,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(out), Array.from(CT5_EXPECTED_UNMASKED_HU));

		// Unmasked flipped path (with non-linear float rescale branch check using slope=1, intercept=-1024)
		decodeSliceVoxels({
			rawSlice: rawCt5,
			voxelData: out,
			baseIdx: 0,
			sliceVoxelCount: 6,
			width: 3,
			height: 2,
			bitsStored: 14,
			isSigned: false,
			isLinearInteger: false,
			intIntercept: -1024,
			slope: 1,
			intercept: -1024,
			hasEmbeddedOverlay: false,
			flipX: true,
			flipY: false,
		});
		// Row 0 reversed: [16507, 16383, 15990] -> [15483, 15359, 14966]
		assert.equal(out[0], 15483);
		assert.equal(out[1], 15359);
		assert.equal(out[2], 14966);

		// Embedded overlay masks bit 14 -> 16507 wraps to -901
		decodeSliceVoxels({
			rawSlice: rawCt5,
			voxelData: out,
			baseIdx: 0,
			sliceVoxelCount: 6,
			width: 3,
			height: 2,
			bitsStored: 14,
			isSigned: false,
			isLinearInteger: true,
			intIntercept: -1024,
			slope: 1,
			intercept: -1024,
			hasEmbeddedOverlay: true,
			flipX: false,
			flipY: false,
		});
		assert.equal(out[2], -901);

		// Signed 12-bit: 0xFFFB -> -5
		const rawSigned12 = new Int16Array([new Int16Array(new Uint16Array([0xfffb]).buffer)[0]!]);
		const outS = new Int16Array(1);
		decodeSliceVoxels({
			rawSlice: rawSigned12,
			voxelData: outS,
			baseIdx: 0,
			sliceVoxelCount: 1,
			width: 1,
			height: 1,
			bitsStored: 12,
			isSigned: true,
			isLinearInteger: true,
			intIntercept: 0,
			slope: 1,
			intercept: 0,
			hasEmbeddedOverlay: false,
			flipX: false,
			flipY: false,
		});
		assert.equal(outS[0], -5);
	});

	it("2) dicomMultiFrameLoader preserves CT5 values across extractDicomFrame, LOD, and full volume", async () => {
		const mfUnmasked = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 6,
			numberOfFrames: 2,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: [...CT5_RAW_SAMPLES, ...CT5_RAW_SAMPLES],
			overlayMode: "separate_modern",
		});

		const frame0 = extractDicomFrame(mfUnmasked, 0);
		assert.deepEqual(Array.from(frame0.data.subarray(0, 6)), Array.from(CT5_EXPECTED_UNMASKED_HU));

		const volUnmasked = await buildVolumeFromMultiFrameDicom(mfUnmasked);
		assert.deepEqual(Array.from(volUnmasked.data!.subarray(0, 6)), Array.from(CT5_EXPECTED_UNMASKED_HU));

		// Downsampled 2x picks columns sx=0,2,4 -> raw [15990, 16507, 29823] -> [14966, 15483, 28799]
		const mfHeader = parseMultiFrameDicomHeader(mfUnmasked);
		const lodUnmasked = generateMultiFrameProgressiveLodVolume(mfUnmasked, mfHeader);
		assert.deepEqual(Array.from(lodUnmasked.data!.subarray(0, 3)), [14966, 15483, 28799]);

		// With embedded overlay, bit 14 MUST be masked (16507 -> -901)
		const mfOverlay = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 6,
			numberOfFrames: 2,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: [...CT5_RAW_SAMPLES, ...CT5_RAW_SAMPLES],
			overlayMode: "embedded_6000",
		});
		const volOverlay = await buildVolumeFromMultiFrameDicom(mfOverlay);
		assert.equal(volOverlay.data![2], -901);
		const frameOverlay = extractDicomFrame(mfOverlay, 0);
		assert.equal(frameOverlay.data[2], -901);
		const lodOverlay = generateMultiFrameProgressiveLodVolume(mfOverlay, parseMultiFrameDicomHeader(mfOverlay));
		assert.equal(lodOverlay.data![1], -901);
	});

	it("3) dicomProgressiveLod preserves CT5 values without overlay and masks with embedded overlay", () => {
		const bufNoOverlay = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 6,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: [...CT5_RAW_SAMPLES, ...CT5_RAW_SAMPLES],
			overlayMode: "none",
		});
		const hdrNoOverlay = parseDicomSliceHeader(bufNoOverlay);
		const lodNoOverlay = generateProgressiveLodVolume(
			[{ header: hdrNoOverlay, buffer: bufNoOverlay, fileName: "ct5.dcm" }],
			hdrNoOverlay,
			0.25,
			false,
			false,
		);
		assert.deepEqual(Array.from(lodNoOverlay.data!), [14966, 15483, 28799]);

		const bufOverlay = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 6,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: [...CT5_RAW_SAMPLES, ...CT5_RAW_SAMPLES],
			overlayMode: "embedded_6000",
		});
		const hdrOverlay = parseDicomSliceHeader(bufOverlay);
		const lodOverlay = generateProgressiveLodVolume(
			[{ header: hdrOverlay, buffer: bufOverlay, fileName: "ov.dcm" }],
			hdrOverlay,
			0.25,
			false,
			false,
		);
		assert.equal(lodOverlay.data![1], -901);
	});

	it("4) cbctWorkerDicomHandlers preserves CT5 values, masks overlays, and sign-extends PR=1", () => {
		const rawCt5 = new Uint16Array([...CT5_RAW_SAMPLES, ...CT5_RAW_SAMPLES]);
		const rawS12 = new Int16Array([new Int16Array(new Uint16Array([0xfffb]).buffer)[0]!]);
		const messages: CbctWorkerOutboundMessage[] = [];

		handleDecodeDicomSlices(
			{
				type: "DECODE_DICOM_SLICES",
				requestId: 101,
				tasks: [
					{
						sliceIndex: 0,
						buffer: rawCt5.buffer,
						pixelDataByteOffset: 0,
						width: 6,
						height: 2,
						bitsStored: 14,
						isSigned: false,
						hasEmbeddedOverlay: false,
						rescaleSlope: 1,
						rescaleIntercept: -1024,
						flipX: false,
						flipY: false,
					},
					{
						sliceIndex: 1,
						buffer: rawCt5.buffer,
						pixelDataByteOffset: 0,
						width: 6,
						height: 2,
						bitsStored: 14,
						isSigned: false,
						hasEmbeddedOverlay: true,
						rescaleSlope: 1,
						rescaleIntercept: -1024,
						flipX: false,
						flipY: false,
					},
					{
						sliceIndex: 2,
						buffer: rawS12.buffer,
						pixelDataByteOffset: 0,
						width: 1,
						height: 1,
						bitsStored: 12,
						isSigned: true,
						hasEmbeddedOverlay: false,
						rescaleSlope: 1,
						rescaleIntercept: 0,
						flipX: false,
						flipY: false,
					},
				],
			},
			(resp) => messages.push(resp),
		);

		assert.equal(messages.length, 1);
		const msg = messages[0]!;
		assert.equal(msg.type, "DICOM_SLICES_DECODED");
		if (msg.type !== "DICOM_SLICES_DECODED") return;
		assert.deepEqual(Array.from(new Int16Array(msg.results[0]!.pixelBuffer).subarray(0, 6)), Array.from(CT5_EXPECTED_UNMASKED_HU));
		assert.equal(new Int16Array(msg.results[1]!.pixelBuffer)[2], -901);
		assert.equal(new Int16Array(msg.results[2]!.pixelBuffer)[0], -5);

		// Progressive LOD handler
		const lodMsgs: CbctWorkerOutboundMessage[] = [];
		handleGenerateProgressiveLod(
			{
				type: "GENERATE_PROGRESSIVE_LOD",
				requestId: 102,
				seriesId: "ct5",
				width: 6,
				height: 2,
				depth: 1,
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
				originMm: { x: -0.75, y: -0.25, z: -0.125 },
				physicalSizeMm: { x: 1.5, y: 0.5, z: 0.25 },
				rescaleSlope: 1,
				rescaleIntercept: -1024,
				bitsStored: 14,
				isSigned: false,
				hasEmbeddedOverlay: false,
				sampledSlices: [{ lodZ: 0, buffer: rawCt5.buffer, pixelDataByteOffset: 0 }],
			},
			(resp) => lodMsgs.push(resp),
		);
		const lodResp = lodMsgs[0]!;
		assert.equal(lodResp.type, "PROGRESSIVE_LOD_GENERATED");
		if (lodResp.type !== "PROGRESSIVE_LOD_GENERATED") return;
		assert.deepEqual(Array.from(lodResp.volume.data!), [14966, 15483, 28799]);
	});

	it("5) syncFallbackReslice preserves CT5 values, masks overlays, and sign-extends PR=1", () => {
		const rawCt5 = new Uint16Array([...CT5_RAW_SAMPLES, ...CT5_RAW_SAMPLES]);
		const rawS12 = new Int16Array([new Int16Array(new Uint16Array([0xfffb]).buffer)[0]!]);

		const decoded = syncDecodeDicomSlices([
			{
				sliceIndex: 0,
				buffer: rawCt5.buffer,
				pixelDataByteOffset: 0,
				width: 6,
				height: 2,
				bitsStored: 14,
				isSigned: false,
				hasEmbeddedOverlay: false,
				rescaleSlope: 1,
				rescaleIntercept: -1024,
				flipX: false,
				flipY: false,
			},
			{
				sliceIndex: 1,
				buffer: rawCt5.buffer,
				pixelDataByteOffset: 0,
				width: 6,
				height: 2,
				bitsStored: 14,
				isSigned: false,
				hasEmbeddedOverlay: true,
				rescaleSlope: 1,
				rescaleIntercept: -1024,
				flipX: false,
				flipY: false,
			},
			{
				sliceIndex: 2,
				buffer: rawS12.buffer,
				pixelDataByteOffset: 0,
				width: 1,
				height: 1,
				bitsStored: 12,
				isSigned: true,
				rescaleSlope: 1,
				rescaleIntercept: 0,
				flipX: false,
				flipY: false,
			},
		]);

		assert.deepEqual(Array.from(decoded[0]!.data.subarray(0, 6)), Array.from(CT5_EXPECTED_UNMASKED_HU));
		assert.equal(decoded[1]!.data[2], -901);
		assert.equal(decoded[2]!.data[0], -5);

		const lodUnmasked = syncGenerateProgressiveLod({
			seriesId: "ct5",
			width: 6,
			height: 2,
			depth: 1,
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: -0.75, y: -0.25, z: -0.125 },
			physicalSizeMm: { x: 1.5, y: 0.5, z: 0.25 },
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			bitsStored: 14,
			isSigned: false,
			hasEmbeddedOverlay: false,
			sampledSlices: [{ lodZ: 0, buffer: rawCt5.buffer, pixelDataByteOffset: 0 }],
		});
		assert.deepEqual(Array.from(lodUnmasked.data!), [14966, 15483, 28799]);

		const lodOverlay = syncGenerateProgressiveLod({
			seriesId: "ct5-ov",
			width: 6,
			height: 2,
			depth: 1,
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: -0.75, y: -0.25, z: -0.125 },
			physicalSizeMm: { x: 1.5, y: 0.5, z: 0.25 },
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			bitsStored: 14,
			isSigned: false,
			hasEmbeddedOverlay: true,
			sampledSlices: [{ lodZ: 0, buffer: rawCt5.buffer, pixelDataByteOffset: 0 }],
		});
		assert.equal(lodOverlay.data![1], -901);
	});

	it("end-to-end buildVolumeFromDicomBuffers keeps CT5 fillings bright and masks real embedded overlays", async () => {
		const s0 = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "none",
			zMm: 0,
		});
		const s1 = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "none",
			zMm: 0.25,
		});
		const vol = await buildVolumeFromDicomBuffers([
			{ buffer: s0, fileName: "I0000274.dcm" },
			{ buffer: s1, fileName: "I0000275.dcm" },
		]);
		assert.deepEqual(Array.from(vol.data!.subarray(0, 6)), Array.from(CT5_EXPECTED_UNMASKED_HU));
		assert.equal(vol.maxHU, 32767);

		const ov0 = buildSyntheticPart10Dicom({
			rows: 2,
			cols: 3,
			bitsStored: 14,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
			pixels: CT5_RAW_SAMPLES,
			overlayMode: "embedded_6000",
			zMm: 0,
		});
		const volOv = await buildVolumeFromDicomBuffers([{ buffer: ov0, fileName: "overlay.dcm" }]);
		assert.equal(volOv.data![2], -901);
	});
});
