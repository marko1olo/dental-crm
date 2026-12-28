import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../../cbctObliqueMatrixMath";
import { extractObliqueMprSlice } from "../../cbctObliqueSliceMath";
import {
	applyColorMapAndSharpenRgba,
	releaseCbctFilterScratchBuffers,
} from "../../cbctColorizeFilter";
import {
	buildCbctTrgProjection,
	releaseTrgScratchBuffers,
} from "../trg/cbctTrgProjection";
import {
	CbctWorkerBridge,
	disposeSharedCbctWorkerBridge,
	getSharedCbctWorkerBridge,
} from "../workerBridge/cbctWorkerBridgeCore";
import { handleDecodeDicomSlices } from "../sliceWorker/cbctWorkerDicomHandlers";
import { handleRenderSlice } from "../sliceWorker/cbctWorkerRenderHandlers";
import { releaseGlReadPixelsScratch } from "../webgl/volumeGlContext/glRenderPipelines";
import { disposeCbctViewportSession } from "../../cbctMemoryPurge";

function createBonePhantom(w = 48, h = 48, d = 32): CbctVoxelVolume {
	const data = new Int16Array(w * h * d).fill(-1000);
	const sliceSize = w * h;
	for (let z = 6; z < d - 6; z++) {
		for (let y = 10; y < h - 10; y++) {
			for (let x = 10; x < w - 10; x++) {
				// Hollow jaw-like density gradient with high-contrast cortex
				const dist = Math.hypot(x - w * 0.5, y - h * 0.5);
				if (dist >= 8 && dist <= 14) {
					data[z * sliceSize + y * w + x] = 1100 + ((x + y + z) % 300);
				} else if (dist < 8) {
					data[z * sliceSize + y * w + x] = 120;
				}
			}
		}
	}
	return {
		id: "perf-phantom",
		dimensions: { width: w, height: h, depth: d },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: -(w - 1) * 0.25, y: -(h - 1) * 0.25, z: -(d - 1) * 0.25 },
		physicalSizeMm: { x: w * 0.5, y: h * 0.5, z: d * 0.5 },
		data,
		minHU: -1000,
		maxHU: 1400,
		isCalibrated: true,
		isDisposed: false,
	};
}

describe("CBCT Zero-Waste Performance & Scratch-Lifecycle Invariants", () => {
	it("1. TRG keeps independent rgba buffers across calls and fast path matches general tilted path", () => {
		const vol = createBonePhantom();
		const right = buildCbctTrgProjection(vol, { view: "right", maxOutputDim: 64 });
		const left = buildCbctTrgProjection(vol, { view: "left", maxOutputDim: 64 });
		const ap = buildCbctTrgProjection(vol, { view: "ap", maxOutputDim: 64 });
		assert.ok(right && left && ap);
		assert.notEqual(right.rgba.buffer, left.rgba.buffer);
		assert.notEqual(left.rgba.buffer, ap.rgba.buffer);
		assert.ok(right.nonZeroPixels > 100 && ap.nonZeroPixels > 100);

		const apNearZeroTilt = buildCbctTrgProjection(vol, {
			view: "ap",
			maxOutputDim: 64,
			tiltDeg: 0.01,
		});
		assert.ok(apNearZeroTilt);
		assert.equal(apNearZeroTilt.widthPx, ap.widthPx);
		assert.equal(apNearZeroTilt.heightPx, ap.heightPx);
		let maxDiff = 0;
		for (let i = 0; i < ap.rgba.length; i += 4) {
			const diff = Math.abs((ap.rgba[i] ?? 0) - (apNearZeroTilt.rgba[i] ?? 0));
			if (diff > maxDiff) maxDiff = diff;
		}
		assert.ok(maxDiff <= 12, `Expected fast path parity vs 0.01° tilted path, maxDiff=${maxDiff}`);

		releaseTrgScratchBuffers();
		const rightAfterPurge = buildCbctTrgProjection(vol, { view: "right", maxOutputDim: 64 });
		assert.ok(rightAfterPurge);
		assert.deepEqual(rightAfterPurge.rgba, right.rgba);
	});

	it("2. Colorize filter scratch reuse produces deterministic output across repeated frames and releases cleanly", () => {
		const w = 32;
		const h = 32;
		const src = new Uint8ClampedArray(w * h * 4);
		for (let i = 0; i < w * h; i++) {
			const v = i === 528 ? 255 : (i * 19) % 210;
			src[i * 4] = v;
			src[i * 4 + 1] = v;
			src[i * 4 + 2] = v;
			src[i * 4 + 3] = 255;
		}

		const pass1 = new Uint8ClampedArray(src);
		applyColorMapAndSharpenRgba(pass1, w, h, "grayscale", 0.4, {
			denoiseAmount: 0.5,
			gamma: 1.25,
			metalArtifactReduction: true,
		});

		const pass2 = new Uint8ClampedArray(src);
		applyColorMapAndSharpenRgba(pass2, w, h, "grayscale", 0.4, {
			denoiseAmount: 0.5,
			gamma: 1.25,
			metalArtifactReduction: true,
		});
		assert.deepEqual(pass2, pass1);

		releaseCbctFilterScratchBuffers();
		const pass3 = new Uint8ClampedArray(src);
		applyColorMapAndSharpenRgba(pass3, w, h, "grayscale", 0.4, {
			denoiseAmount: 0.5,
			gamma: 1.25,
			metalArtifactReduction: true,
		});
		assert.deepEqual(pass3, pass1);
	});

	it("3. Oblique reslice constant-Z axial fast path matches general trilinear path and preserves alpha=255", () => {
		const vol = createBonePhantom();
		const fastSlice = extractObliqueMprSlice(
			vol,
			"axial",
			{ x: 0, y: 0, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			{ windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
		);
		const tiltedSlice = extractObliqueMprSlice(
			vol,
			"axial",
			{ x: 0, y: 0, z: 0 },
			{ axialAngleDeg: 0.001, coronalTiltDeg: 0.001, sagittalTiltDeg: 0 },
			{ windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
		);
		assert.equal(fastSlice.metadata.widthPx, vol.dimensions.width);
		assert.equal(fastSlice.metadata.heightPx, vol.dimensions.height);
		let maxDiff = 0;
		for (let i = 0; i < fastSlice.data.length; i += 4) {
			assert.equal(fastSlice.data[i + 3], 255);
			const d = Math.abs((fastSlice.data[i] ?? 0) - (tiltedSlice.data[i] ?? 0));
			if (d > maxDiff) maxDiff = d;
		}
		assert.ok(maxDiff <= 2, `Axial fast path drifted from general path, maxDiff=${maxDiff}`);
	});

	it("4. CbctWorkerBridge deduplicates transferable ArrayBuffers and disposeSharedCbctWorkerBridge cleans up cleanly", async () => {
		let receivedTransfer: Transferable[] = [];
		const sharedBuf = new ArrayBuffer(64);
		const bridge = new CbctWorkerBridge({
			poolSize: 1,
			workerFactory: () => {
				const mock = {
					onmessage: null as ((ev: { data: import("../cbctSliceWorker").CbctWorkerOutboundMessage }) => void) | null,
					onerror: null,
					postMessage: (msg: import("../cbctSliceWorker").CbctWorkerInboundMessage, transfer?: Transferable[]) => {
						receivedTransfer = transfer ?? [];
						if (msg.type === "DECODE_DICOM_SLICES" && mock.onmessage) {
							mock.onmessage({
								data: {
									type: "DICOM_SLICES_DECODED",
									requestId: msg.requestId,
									results: [],
								},
							});
						}
					},
					terminate: () => {},
				};
				return mock;
			},
		});

		await bridge.decodeDicomSlices(
			[
				{
					sliceIndex: 0,
					buffer: sharedBuf,
					pixelDataByteOffset: 0,
					width: 4,
					height: 4,
					bitsStored: 16,
					isSigned: true,
					rescaleSlope: 1,
					rescaleIntercept: 0,
					flipX: false,
					flipY: false,
				},
				{
					sliceIndex: 1,
					buffer: sharedBuf,
					pixelDataByteOffset: 0,
					width: 4,
					height: 4,
					bitsStored: 16,
					isSigned: true,
					rescaleSlope: 1,
					rescaleIntercept: 0,
					flipX: false,
					flipY: false,
				},
			],
			true,
		);
		assert.equal(receivedTransfer.length, 1, "Duplicate shared ArrayBuffer must appear only once in transferList");
		bridge.dispose();

		const shared = getSharedCbctWorkerBridge();
		assert.ok(shared);
		assert.equal(disposeSharedCbctWorkerBridge(), true);
		assert.equal(disposeSharedCbctWorkerBridge(), false);
	});

	it("5. Worker handlers transfer slice buffers zero-copy and fast-path linear DICOM decode matches 16-bit/12-bit values", () => {
		const vol = createBonePhantom(16, 16, 8);
		const cache = new Map<string, CbctVoxelVolume>([[vol.id, vol]]);
		let transferredCount = 0;
		let receivedByteLen = 0;
		handleRenderSlice(
			{
				type: "RENDER_SLICE",
				requestId: 1,
				volumeId: vol.id,
				plane: "axial",
				crosshairMm: { x: 0, y: 0, z: 0 },
				angles: DEFAULT_OBLIQUE_ROTATION,
				options: { windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
			},
			(resp, transfer) => {
				if (resp.type === "SLICE_RENDERED") {
					receivedByteLen = resp.pixelBuffer.byteLength;
					transferredCount = transfer?.length ?? 0;
					assert.equal(transfer?.[0], resp.pixelBuffer, "Must transfer exact buffer zero-copy");
				}
			},
			cache,
		);
		assert.equal(transferredCount, 1);
		assert.equal(receivedByteLen, 16 * 16 * 4);

		// Verify 12-bit unsigned and 16-bit signed linear fast decode paths
		const raw16 = new Int16Array([10, 200, -50, 1500]);
		const raw12 = new Uint16Array([0x1005, 0x2010, 0x0ff0, 0x0000]);
		let decoded: Array<{ sliceIndex: number; pixelBuffer: ArrayBufferLike; minHU: number; maxHU: number }> = [];
		handleDecodeDicomSlices(
			{
				type: "DECODE_DICOM_SLICES",
				requestId: 2,
				tasks: [
					{
						sliceIndex: 0,
						buffer: raw16.buffer,
						pixelDataByteOffset: 0,
						width: 2,
						height: 2,
						bitsStored: 16,
						isSigned: true,
						rescaleSlope: 1,
						rescaleIntercept: -1000,
						flipX: false,
						flipY: false,
					},
					{
						sliceIndex: 1,
						buffer: raw12.buffer,
						pixelDataByteOffset: 0,
						width: 2,
						height: 2,
						bitsStored: 12,
						isSigned: false,
						hasEmbeddedOverlay: true,
						rescaleSlope: 1,
						rescaleIntercept: -1024,
						flipX: false,
						flipY: false,
					},
				],
			},
			(resp) => {
				if (resp.type === "DICOM_SLICES_DECODED") {
					decoded = resp.results;
				}
			},
		);
		assert.equal(decoded.length, 2);
		const d0 = new Int16Array(decoded[0]?.pixelBuffer as ArrayBuffer);
		assert.deepEqual(Array.from(d0), [-990, -800, -1050, 500]);
		const d1 = new Int16Array(decoded[1]?.pixelBuffer as ArrayBuffer);
		assert.deepEqual(Array.from(d1), [-1019, -1008, 3056, -1024]);
	});

	it("6. disposeCbctViewportSession purges all scratch buffers and is safely idempotent", () => {
		const vol = createBonePhantom(16, 16, 8);
		buildCbctTrgProjection(vol, { view: "right", maxOutputDim: 32 });
		releaseGlReadPixelsScratch();
		const report1 = disposeCbctViewportSession({ volume: vol });
		assert.equal(report1.volumeDisposed, true);
		const report2 = disposeCbctViewportSession({ volume: vol });
		assert.equal(report2.volumeDisposed, false);
	});

	it("7. CbctWorkerBridge lazily initializes only targeted workers on demand (no eager broadcast)", async () => {
		const vol = createBonePhantom(16, 16, 8);
		const initCalls: Array<{ workerIdx: number; byteLength: number }> = [];
		const disposeCalls: Array<{ workerIdx: number; volumeId: string }> = [];
		let workerCounter = 0;

		const bridge = new CbctWorkerBridge({
			poolSize: 4,
			workerFactory: () => {
				const idx = workerCounter++;
				const mock = {
					onmessage: null as ((ev: { data: import("../cbctSliceWorker").CbctWorkerOutboundMessage }) => void) | null,
					onerror: null,
					postMessage: (msg: import("../cbctSliceWorker").CbctWorkerInboundMessage) => {
						if (msg.type === "INIT_VOLUME") {
							initCalls.push({ workerIdx: idx, byteLength: msg.data.byteLength });
						} else if (msg.type === "DISPOSE_VOLUME") {
							disposeCalls.push({ workerIdx: idx, volumeId: msg.volumeId });
						} else if (msg.type === "RENDER_SLICE" && mock.onmessage) {
							queueMicrotask(() => {
								mock.onmessage?.({
									data: {
										type: "SLICE_RENDERED",
										requestId: msg.requestId,
										volumeId: msg.volumeId,
										plane: msg.plane,
										pixelBuffer: new Uint8ClampedArray(64).buffer,
										metadata: {
											plane: msg.plane,
											widthPx: 4,
											heightPx: 4,
											pixelSpacingMm: { x: 0.5, y: 0.5 },
											originWorldMm: { x: 0, y: 0, z: 0 },
											slabThicknessMm: 0.5,
											slabMode: "single",
											sliceThicknessMm: 0.5,
											windowWidth: 2000,
											windowLevel: 400,
										},
									},
								});
							});
						}
					},
					terminate: () => {},
				};
				return mock;
			},
		});

		// Registering volume must NOT eagerly clone to all 4 workers
		bridge.initVolume(vol);
		assert.equal(initCalls.length, 0, "initVolume must not eagerly broadcast INIT_VOLUME to idle workers");

		// One single-plane CPU request initializes strictly 1 worker
		await bridge.renderSlice({
			volume: vol,
			plane: "axial",
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			options: { windowWidth: 2000, windowLevel: 400 },
		});
		assert.equal(initCalls.length, 1, "Single renderSlice must initialize exactly 1 worker");

		// Second request hitting a different worker initializes that worker only once
		await bridge.renderSlice({
			volume: vol,
			plane: "coronal",
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			options: { windowWidth: 2000, windowLevel: 400 },
		});
		assert.equal(initCalls.length, 2, "Second distinct worker initializes lazily on demand");

		bridge.dispose();
		assert.equal(disposeCalls.length, 4);
	});
});
