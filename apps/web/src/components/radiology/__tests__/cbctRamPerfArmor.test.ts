import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fflate from "fflate";
import { createEmptyCbctVolume, type CbctVoxelVolume } from "../cbctMprMath";
import {
	getTrackedCbctResourceCounts,
	revokeAllCbctObjectUrls,
	trackCbctObjectUrl,
	untrackCbctObjectUrl,
} from "../cbctMemoryPurge";
import { WebGl2PanoramicEngine } from "../cbctPanoramicWebGlEngine";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS, buildDentalArchCurve } from "../dentalCurveEngine";
import { DEFAULT_OBLIQUE_ROTATION } from "../cbctObliqueMatrixMath";
import { buildVolumeFromDicomZip, streamUnzipDicomZip } from "../dicomLoader/realDicomZipLoader";
import {
	buildVolumeFromMultiFrameDicom,
	extractDicomFrame,
	generateMultiFrameProgressiveLodVolume,
} from "../dicomMultiFrameLoader";
import { encodeMeshToBinaryStl, extractBoneSurfaceMesh } from "../mpr/cbctBoneMeshStl";
import {
	MAX_WORKER_VOLUME_CACHE_BYTES,
	handleDisposeVolume,
	handleInitVolume,
	hasPendingIdleDisposeTimer,
	purgeWorkerVolumeCache,
	touchWorkerVolume,
} from "../mpr/sliceWorker/cbctWorkerVolumeLifecycle";
import type { CbctWorkerInboundMessage, CbctWorkerOutboundMessage } from "../mpr/cbctSliceWorker";
import { CbctWorkerBridge } from "../mpr/workerBridge/cbctWorkerBridgeCore";
import { canUseSharedArrayBuffer, isExplicitlyNonIsolated } from "../mpr/workerBridge/workerPoolManager";

function withCrossOriginIsolated<T>(value: boolean | undefined, fn: () => T): T {
	const hadProp = Object.prototype.hasOwnProperty.call(globalThis, "crossOriginIsolated");
	const prevDesc = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
	if (value === undefined) {
		Reflect.deleteProperty(globalThis, "crossOriginIsolated");
	} else {
		Object.defineProperty(globalThis, "crossOriginIsolated", {
			value,
			configurable: true,
			writable: true,
		});
	}
	try {
		return fn();
	} finally {
		if (hadProp && prevDesc) {
			Object.defineProperty(globalThis, "crossOriginIsolated", prevDesc);
		} else {
			Reflect.deleteProperty(globalThis, "crossOriginIsolated");
		}
	}
}

async function withCrossOriginIsolatedAsync<T>(
	value: boolean | undefined,
	fn: () => Promise<T>,
): Promise<T> {
	const hadProp = Object.prototype.hasOwnProperty.call(globalThis, "crossOriginIsolated");
	const prevDesc = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
	if (value === undefined) {
		Reflect.deleteProperty(globalThis, "crossOriginIsolated");
	} else {
		Object.defineProperty(globalThis, "crossOriginIsolated", {
			value,
			configurable: true,
			writable: true,
		});
	}
	try {
		return await fn();
	} finally {
		if (hadProp && prevDesc) {
			Object.defineProperty(globalThis, "crossOriginIsolated", prevDesc);
		} else {
			Reflect.deleteProperty(globalThis, "crossOriginIsolated");
		}
	}
}

function createSyntheticDicomSlice(sliceIndex: number): Uint8Array {
	const buf = new Uint8Array(512);
	buf[128] = 0x44;
	buf[129] = 0x49;
	buf[130] = 0x43;
	buf[131] = 0x4d;
	buf[132] = 0x28; buf[133] = 0x00; buf[134] = 0x10; buf[135] = 0x00;
	buf[136] = 0x55; buf[137] = 0x53;
	buf[138] = 0x02; buf[139] = 0x00;
	buf[140] = 0x02; buf[141] = 0x00;
	buf[142] = 0x28; buf[143] = 0x00; buf[144] = 0x11; buf[145] = 0x00;
	buf[146] = 0x55; buf[147] = 0x53;
	buf[148] = 0x02; buf[149] = 0x00;
	buf[150] = 0x02; buf[151] = 0x00;
	buf[152] = 0xe0; buf[153] = 0x7f; buf[154] = 0x10; buf[155] = 0x00;
	buf[156] = 0x4f; buf[157] = 0x57;
	buf[158] = 0x00; buf[159] = 0x00;
	buf[160] = 0x08; buf[161] = 0x00; buf[162] = 0x00; buf[163] = 0x00;
	buf[164] = sliceIndex;
	return buf;
}

function createFakeGl2ForPanoramic() {
	let fillVal = 17;
	const uniform2fCalls: Array<{ name: string; x: number; y: number }> = [];
	const canvas = { width: 64, height: 32 };
	const gl = {
		VERTEX_SHADER: 0x8b31,
		FRAGMENT_SHADER: 0x8b30,
		COMPILE_STATUS: 0x8b81,
		LINK_STATUS: 0x8b82,
		TEXTURE_3D: 0x806f,
		TEXTURE_2D: 0x0de1,
		TEXTURE_WRAP_R: 0x8072,
		TEXTURE_WRAP_S: 0x2802,
		TEXTURE_WRAP_T: 0x2803,
		TEXTURE_MIN_FILTER: 0x2801,
		TEXTURE_MAG_FILTER: 0x2800,
		CLAMP_TO_EDGE: 0x812f,
		NEAREST: 0x2600,
		LINEAR: 0x2601,
		UNPACK_ALIGNMENT: 0x0cf5,
		UNPACK_ROW_LENGTH: 0x0cf2,
		UNPACK_IMAGE_HEIGHT: 0x806e,
		UNPACK_SKIP_PIXELS: 0x0cf4,
		UNPACK_SKIP_ROWS: 0x0cf3,
		UNPACK_SKIP_IMAGES: 0x806d,
		MAX_3D_TEXTURE_SIZE: 0x8073,
		RGBA32F: 0x8814,
		RGBA: 0x1908,
		FLOAT: 0x1406,
		UNSIGNED_BYTE: 0x1401,
		TEXTURE0: 0x84c0,
		TEXTURE1: 0x84c1,
		TRIANGLE_STRIP: 0x0005,
		R16I: 0x8235,
		RED_INTEGER: 0x8d94,
		SHORT: 0x1402,
		canvas,
		createShader: () => ({}),
		shaderSource: () => {},
		compileShader: () => {},
		getShaderParameter: () => true,
		deleteShader: () => {},
		createProgram: () => ({}),
		attachShader: () => {},
		linkProgram: () => {},
		getProgramParameter: () => true,
		deleteProgram: () => {},
		createVertexArray: () => ({}),
		bindVertexArray: () => {},
		deleteVertexArray: () => {},
		getUniformLocation: (_program: unknown, name: string) => ({ name }),
		createTexture: () => ({}),
		bindTexture: () => {},
		texParameteri: () => {},
		pixelStorei: () => {},
		texImage3D: () => {},
		texImage2D: () => {},
		texSubImage2D: () => {},
		deleteTexture: () => {},
		getParameter: (pname: number) => (pname === 0x8073 ? 512 : 0),
		viewport: () => {},
		useProgram: () => {},
		activeTexture: () => {},
		uniform1i: () => {},
		uniform1f: () => {},
		uniform2f: (loc: { name?: string } | null, x: number, y: number) => {
			uniform2fCalls.push({ name: loc?.name ?? "", x, y });
		},
		uniform3f: () => {},
		uniform4f: () => {},
		drawArrays: () => {},
		readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) => {
			out.fill(fillVal);
		},
		isContextLost: () => false,
		getExtension: () => null,
	};
	return {
		gl,
		uniform2fCalls,
		setFillValue: (nextVal: number) => {
			fillVal = nextVal;
		},
	};
}

function createMultiFrameBufferWithOffset(opts: {
	rows: number;
	cols: number;
	frames: number;
	oddPixelOffset: boolean;
	rescaleIntercept: number;
	pixelValues: number[];
}): ArrayBuffer {
	const { rows, cols, frames, oddPixelOffset, rescaleIntercept, pixelValues } = opts;
	const totalPixels = rows * cols * frames;
	const pixelBytes = totalPixels * 2;
	const headerScratch = new ArrayBuffer(1024 + (oddPixelOffset ? 1 : 0) + pixelBytes);
	const view = new DataView(headerScratch);
	const u8 = new Uint8Array(headerScratch);
	u8[128] = 0x44;
	u8[129] = 0x49;
	u8[130] = 0x43;
	u8[131] = 0x4d;
	let off = 132;

	const writeUS = (g: number, e: number, val: number) => {
		view.setUint16(off, g, true);
		view.setUint16(off + 2, e, true);
		u8[off + 4] = 0x55;
		u8[off + 5] = 0x53;
		view.setUint16(off + 6, 2, true);
		view.setUint16(off + 8, val, true);
		off += 10;
	};
	const writeStr = (g: number, e: number, vr: string, text: string) => {
		let bytes = new TextEncoder().encode(text);
		if (bytes.length % 2 !== 0) {
			const pad = new Uint8Array(bytes.length + 1);
			pad.set(bytes);
			pad[bytes.length] = 0x20;
			bytes = pad;
		}
		view.setUint16(off, g, true);
		view.setUint16(off + 2, e, true);
		u8[off + 4] = vr.charCodeAt(0);
		u8[off + 5] = vr.charCodeAt(1);
		view.setUint16(off + 6, bytes.length, true);
		u8.set(bytes, off + 8);
		off += 8 + bytes.length;
	};

	writeStr(0x0028, 0x0008, "IS", String(frames));
	writeUS(0x0028, 0x0010, rows);
	writeUS(0x0028, 0x0011, cols);
	writeStr(0x0028, 0x0030, "DS", "0.25\\0.25");
	writeStr(0x0018, 0x0088, "DS", "0.5");
	writeUS(0x0028, 0x0100, 16);
	writeUS(0x0028, 0x0101, 16);
	writeUS(0x0028, 0x0102, 15);
	writeUS(0x0028, 0x0103, 1); // signed
	writeStr(0x0028, 0x1052, "DS", String(rescaleIntercept));
	writeStr(0x0028, 0x1053, "DS", "1");

	// Private tag with intentionally odd declared VL (1 byte) to reproduce odd PixelData offset
	if (oddPixelOffset) {
		view.setUint16(off, 0x0009, true);
		view.setUint16(off + 2, 0x1001, true);
		u8[off + 4] = 0x4f; // OB
		u8[off + 5] = 0x42;
		view.setUint16(off + 6, 0, true);
		view.setUint32(off + 8, 1, true);
		u8[off + 12] = 0x00;
		off += 13;
	}

	view.setUint16(off, 0x7fe0, true);
	view.setUint16(off + 2, 0x0010, true);
	u8[off + 4] = 0x4f;
	u8[off + 5] = 0x57;
	view.setUint16(off + 6, 0, true);
	view.setUint32(off + 8, pixelBytes, true);
	off += 12;

	assert.equal(off % 2, oddPixelOffset ? 1 : 0);

	const rawBytes = new Uint8Array(pixelBytes);
	const rawView = new DataView(rawBytes.buffer);
	for (let i = 0; i < totalPixels; i++) {
		rawView.setInt16(i * 2, pixelValues[i] ?? 0, true);
	}
	u8.set(rawBytes, off);
	off += pixelBytes;
	return headerScratch.slice(0, off);
}

describe("Helium-169: CBCT RAM & Performance Armor", () => {
	it("1. WorkerPoolManager forces poolSize=1 when crossOriginIsolated=false and reuses SharedArrayBuffer zero-copy when true", async () => {
		await withCrossOriginIsolatedAsync(false, async () => {
			assert.equal(isExplicitlyNonIsolated(), true);
			assert.equal(canUseSharedArrayBuffer(), false);
			const receivedByWorker: Array<{ idx: number; type: string }> = [];
			let created = 0;
			const bridge = new CbctWorkerBridge({
				poolSize: 4,
				workerFactory: () => {
					const idx = created++;
					const mock = {
						onmessage: null as ((ev: { data: CbctWorkerOutboundMessage }) => void) | null,
						onerror: null,
						postMessage: (msg: CbctWorkerInboundMessage) => {
							receivedByWorker.push({ idx, type: msg.type });
							if (msg.type === "RENDER_ALL_PLANES" && mock.onmessage) {
								queueMicrotask(() => {
									mock.onmessage?.({
										data: {
											type: "ALL_PLANES_RENDERED",
											requestId: msg.requestId,
											volumeId: msg.volumeId,
											slices: {
												axial: {
													metadata: {
														plane: "axial", widthPx: 2, heightPx: 2,
														pixelSpacingMm: { x: 1, y: 1 }, originWorldMm: { x: 0, y: 0, z: 0 },
														slabThicknessMm: 1, slabMode: "single", sliceThicknessMm: 1,
														windowWidth: 2000, windowLevel: 400,
													},
													pixelBuffer: new Uint8ClampedArray(16).buffer,
												},
												coronal: {
													metadata: {
														plane: "coronal", widthPx: 2, heightPx: 2,
														pixelSpacingMm: { x: 1, y: 1 }, originWorldMm: { x: 0, y: 0, z: 0 },
														slabThicknessMm: 1, slabMode: "single", sliceThicknessMm: 1,
														windowWidth: 2000, windowLevel: 400,
													},
													pixelBuffer: new Uint8ClampedArray(16).buffer,
												},
												sagittal: {
													metadata: {
														plane: "sagittal", widthPx: 2, heightPx: 2,
														pixelSpacingMm: { x: 1, y: 1 }, originWorldMm: { x: 0, y: 0, z: 0 },
														slabThicknessMm: 1, slabMode: "single", sliceThicknessMm: 1,
														windowWidth: 2000, windowLevel: 400,
													},
													pixelBuffer: new Uint8ClampedArray(16).buffer,
												},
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

			assert.equal(bridge.getPoolSize(), 1, "Explicit poolSize:4 must clamp to 1 when crossOriginIsolated===false");
			assert.equal(created, 1);

			const vol = createEmptyCbctVolume(8, 8, 4, 0.5, 0);
			await bridge.renderAllPlanes({
				volume: vol,
				crosshairMm: { x: 0, y: 0, z: 0 },
				obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
				options: { windowWidth: 2000, windowLevel: 400 },
			});
			assert.equal(receivedByWorker.filter((e) => e.type === "INIT_VOLUME").length, 1);
			assert.equal(receivedByWorker.filter((e) => e.type === "RENDER_ALL_PLANES").length, 1);
			bridge.dispose();
		});

		// Without poolSize override and crossOriginIsolated undefined, poolSize also defaults to 1
		withCrossOriginIsolated(undefined, () => {
			let created = 0;
			const bridge = new CbctWorkerBridge({
				workerFactory: () => {
					created++;
					return { onmessage: null, onerror: null, postMessage: () => {}, terminate: () => {} };
				},
			});
			assert.equal(bridge.getPoolSize(), 1);
			assert.equal(created, 1);
			bridge.dispose();
		});

		// Under crossOriginIsolated===true, SharedArrayBuffer-backed volume is passed without cloning
		await withCrossOriginIsolatedAsync(true, async () => {
			assert.equal(canUseSharedArrayBuffer(), true);
			const initDatas: Int16Array[] = [];
			let created = 0;
			const bridge = new CbctWorkerBridge({
				poolSize: 3,
				workerFactory: () => {
					created++;
					const mock = {
						onmessage: null as ((ev: { data: CbctWorkerOutboundMessage }) => void) | null,
						onerror: null,
						postMessage: (msg: CbctWorkerInboundMessage) => {
							if (msg.type === "INIT_VOLUME") {
								initDatas.push(msg.data);
							} else if (msg.type === "RENDER_SLICE" && mock.onmessage) {
								queueMicrotask(() => {
									mock.onmessage?.({
										data: {
											type: "SLICE_RENDERED",
											requestId: msg.requestId,
											volumeId: msg.volumeId,
											plane: msg.plane,
											pixelBuffer: new Uint8ClampedArray(16).buffer,
											metadata: {
												plane: msg.plane, widthPx: 2, heightPx: 2,
												pixelSpacingMm: { x: 1, y: 1 }, originWorldMm: { x: 0, y: 0, z: 0 },
												slabThicknessMm: 1, slabMode: "single", sliceThicknessMm: 1,
												windowWidth: 2000, windowLevel: 400,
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
			assert.equal(bridge.getPoolSize(), 3);
			assert.equal(created, 3);

			// Case A: Volume already backed by SharedArrayBuffer -> zero copy (exact same object/buffer)
			const sab = new SharedArrayBuffer(8 * 8 * 4 * 2);
			const sabView = new Int16Array(sab);
			sabView.fill(250);
			const sabVol: CbctVoxelVolume = {
				...createEmptyCbctVolume(8, 8, 4, 0.5, 0),
				id: "sab-vol",
				data: sabView,
			};
			await bridge.renderAllPlanes({
				volume: sabVol,
				crosshairMm: { x: 0, y: 0, z: 0 },
				obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
				options: { windowWidth: 2000, windowLevel: 400 },
			});
			assert.equal(initDatas.length, 3);
			assert.equal(initDatas[0], sabView);
			assert.equal(initDatas[1]?.buffer, sab);
			assert.equal(initDatas[2]?.buffer, sab);

			// Case B: Plain ArrayBuffer volume -> converted ONCE to SharedArrayBuffer and shared across all 3 workers
			initDatas.length = 0;
			const plainVol: CbctVoxelVolume = {
				...createEmptyCbctVolume(8, 8, 4, 0.5, 100),
				id: "plain-vol",
			};
			await bridge.renderAllPlanes({
				volume: plainVol,
				crosshairMm: { x: 0, y: 0, z: 0 },
				obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
				options: { windowWidth: 2000, windowLevel: 400 },
			});
			assert.equal(initDatas.length, 3);
			assert.ok(initDatas[0]?.buffer instanceof SharedArrayBuffer);
			assert.equal(initDatas[0]?.buffer, initDatas[1]?.buffer);
			assert.equal(initDatas[1]?.buffer, initDatas[2]?.buffer);
			bridge.dispose();
		});
	});

	it("2. handleDisposeVolume nulls data & sets isDisposed=true; oversized non-isolated clone releases on idle without interrupting drag", async () => {
		const cache = new Map<string, CbctVoxelVolume>();
		const events: CbctWorkerOutboundMessage[] = [];
		const postMessage = (msg: CbctWorkerOutboundMessage) => {
			events.push(msg);
		};

		const smallData = new Int16Array(64).fill(500);
		handleInitVolume(
			{
				volumeId: "disp-test",
				dimensions: { width: 4, height: 4, depth: 4 },
				spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
				originMm: { x: 0, y: 0, z: 0 },
				data: smallData,
				minHU: 0,
				maxHU: 500,
			},
			postMessage,
			cache,
		);
		const storedVol = cache.get("disp-test");
		assert.ok(storedVol && storedVol.data === smallData && storedVol.isDisposed === false);

		handleDisposeVolume({ volumeId: "disp-test" }, postMessage, cache);
		assert.equal(cache.has("disp-test"), false);
		assert.equal(storedVol.data, null, "handleDisposeVolume must null volume.data");
		assert.equal(storedVol.isDisposed, true, "handleDisposeVolume must set volume.isDisposed=true");
		assert.equal(events[events.length - 1]?.type, "VOLUME_DISPOSED");

		// Oversized (>64 MiB) volume under crossOriginIsolated=false schedules idle dispose timer
		await withCrossOriginIsolatedAsync(false, async () => {
			const bigCache = new Map<string, CbctVoxelVolume>();
			const bigEvents: CbctWorkerOutboundMessage[] = [];
			const overLimitSamples = MAX_WORKER_VOLUME_CACHE_BYTES / 2 + 1024;
			const bigData = new Int16Array(overLimitSamples);
			handleInitVolume(
				{
					volumeId: "big-idle",
					dimensions: { width: 512, height: 512, depth: 129 },
					spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
					originMm: { x: 0, y: 0, z: 0 },
					data: bigData,
					minHU: -1000,
					maxHU: 2000,
				},
				(m) => bigEvents.push(m),
				bigCache,
				60,
			);
			const bigVol = bigCache.get("big-idle");
			assert.ok(bigVol);
			assert.equal(hasPendingIdleDisposeTimer("big-idle", bigCache), true);

			// Simulate active MPR scrubbing extending the idle timer
			await new Promise((r) => setTimeout(r, 35));
			touchWorkerVolume("big-idle", bigCache);
			await new Promise((r) => setTimeout(r, 35));
			assert.equal(bigCache.has("big-idle"), true, "Active MPR touch must keep volume alive");

			// Wait past idle timeout -> volume automatically disposed
			await new Promise((r) => setTimeout(r, 60));
			assert.equal(bigCache.has("big-idle"), false);
			assert.equal(bigVol.data, null);
			assert.equal(bigVol.isDisposed, true);
			assert.equal(bigEvents.some((e) => e.type === "VOLUME_DISPOSED" && e.volumeId === "big-idle"), true);
			purgeWorkerVolumeCache(bigCache);
		});

		// Under crossOriginIsolated=true, no idle timer is created
		withCrossOriginIsolated(true, () => {
			const sabCache = new Map<string, CbctVoxelVolume>();
			const overLimitSamples = MAX_WORKER_VOLUME_CACHE_BYTES / 2 + 1024;
			handleInitVolume(
				{
					volumeId: "big-iso",
					dimensions: { width: 512, height: 512, depth: 129 },
					spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
					originMm: { x: 0, y: 0, z: 0 },
					data: new Int16Array(overLimitSamples),
					minHU: -1000,
					maxHU: 2000,
				},
				() => {},
				sabCache,
				30,
			);
			assert.equal(hasPendingIdleDisposeTimer("big-iso", sabCache), false);
			purgeWorkerVolumeCache(sabCache);
		});
	});

	it("3. streamUnzipDicomZip streams Blob entries, rejects corrupted deflate streams, honors abort, and untrackCbctObjectUrl cleans single URLs", async () => {
		const zipEntries: Record<string, Uint8Array> = {
			"study/slice_001.dcm": createSyntheticDicomSlice(1),
			"study/slice_002.dcm": createSyntheticDicomSlice(2),
			"study/._slice_001.dcm": new Uint8Array([1, 2, 3]),
			"study/DICOMDIR": new Uint8Array([4, 5, 6]),
			"study/notes.txt": new TextEncoder().encode("ignore me"),
		};
		const zipped = fflate.zipSync(zipEntries, { level: 6 });
		const blob = new Blob([zipped], { type: "application/zip" });

		const seen: string[] = [];
		const stats = await streamUnzipDicomZip(blob, {
			shouldIncludeEntry: (name) => name.toLowerCase().endsWith(".dcm") && !name.includes("/._"),
			onEntry: (name, bytes) => {
				seen.push(name);
				assert.equal(bytes.byteLength, 512);
			},
		});
		assert.deepEqual(seen.sort(), ["study/slice_001.dcm", "study/slice_002.dcm"]);
		assert.equal(stats.processedEntries, 2);

		// buildVolumeFromDicomZip accepts Blob directly without requiring caller arrayBuffer()
		const volFromBlob = await buildVolumeFromDicomZip(blob);
		assert.equal(volFromBlob.dimensions.depth, 2);
		assert.equal(volFromBlob.dimensions.width, 2);

		// Corrupt compressed deflate payload strictly after the first entry's local header (30 + nameLen + extraLen)
		const corrupt = new Uint8Array(zipped);
		const view = new DataView(corrupt.buffer, corrupt.byteOffset, corrupt.byteLength);
		const firstNameLen = view.getUint16(26, true);
		const firstExtraLen = view.getUint16(28, true);
		const firstCompSize = view.getUint32(18, true);
		const payloadStart = 30 + firstNameLen + firstExtraLen;
		assert.ok(firstCompSize > 6 && payloadStart + 6 < corrupt.byteLength);
		corrupt[payloadStart] = (corrupt[payloadStart] ?? 0) ^ 0xff;
		corrupt[payloadStart + 1] = (corrupt[payloadStart + 1] ?? 0) ^ 0xaa;
		corrupt[payloadStart + 2] = (corrupt[payloadStart + 2] ?? 0) ^ 0x55;
		corrupt[payloadStart + 3] = (corrupt[payloadStart + 3] ?? 0) ^ 0xff;
		await assert.rejects(
			() =>
				streamUnzipDicomZip(new Blob([corrupt]), {
					onEntry: () => {},
				}),
		);

		// Truncated ZIP archive (cut mid-entry) must fail cleanly instead of silently resolving empty
		const truncated = new Uint8Array(zipped.subarray(0, payloadStart + Math.max(1, Math.floor(firstCompSize / 2))));
		await assert.rejects(
			() =>
				streamUnzipDicomZip(new Blob([truncated]), {
					onEntry: () => {},
				}),
		);

		// Pre-aborted signal rejects immediately with AbortError
		const abortCtrl = new AbortController();
		abortCtrl.abort();
		await assert.rejects(
			() =>
				streamUnzipDicomZip(blob, {
					signal: abortCtrl.signal,
					onEntry: () => {},
				}),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);

		// trackCbctObjectUrl / untrackCbctObjectUrl keeps unrelated URLs intact
		revokeAllCbctObjectUrls();
		trackCbctObjectUrl("blob:http://127.0.0.1:5173/url-keep");
		trackCbctObjectUrl("blob:http://127.0.0.1:5173/url-drop");
		assert.equal(getTrackedCbctResourceCounts().objectUrls, 2);
		untrackCbctObjectUrl("blob:http://127.0.0.1:5173/url-drop");
		assert.equal(getTrackedCbctResourceCounts().objectUrls, 1);
		assert.equal(revokeAllCbctObjectUrls(), 1);
		assert.equal(getTrackedCbctResourceCounts().objectUrls, 0);
	});

	it("4. WebGl2PanoramicEngine reuses scratch on coarsePreview/outputBuffer without aliasing full-res frames and clears on releaseScratchBuffers/dispose", () => {
		const { gl, uniform2fCalls, setFillValue } = createFakeGl2ForPanoramic();
		const engine: WebGl2PanoramicEngine = Reflect.construct(WebGl2PanoramicEngine, [gl]);
		const vol = createEmptyCbctVolume(24, 24, 12, 0.5, 400);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");

		setFillValue(11);
		const coarse1 = engine.reconstruct(vol, arch, { widthPx: 32, heightPx: 16, coarsePreview: true });
		assert.ok(coarse1);
		assert.deepEqual(uniform2fCalls[uniform2fCalls.length - 1], {
			name: "u_huCal",
			x: 1,
			y: 0,
		});
		const buf1 = coarse1.pixelData.buffer;
		assert.equal(coarse1.pixelData[0], 11);

		const calibratedArch = {
			...arch,
			huCalibration: {
				airPeakHu: -900,
				softTissuePeakHu: 40,
				cancellousBoneThresholdHu: 320,
				corticalBoneThresholdHu: 650,
				enamelThresholdHu: 1650,
				metalArtifactThresholdHu: 2800,
				isShiftedRawScale: false,
				shiftOffsetHu: 0,
				affineGain: 1.25,
				affineOffsetHu: -120,
				confidence: 0.9,
			},
		};
		const calFrame = engine.reconstruct(vol, calibratedArch, { widthPx: 16, heightPx: 8, coarsePreview: true });
		assert.ok(calFrame);
		assert.deepEqual(uniform2fCalls[uniform2fCalls.length - 1], {
			name: "u_huCal",
			x: 1.25,
			y: -120,
		});

		setFillValue(22);
		const coarse2 = engine.reconstruct(vol, arch, { widthPx: 32, heightPx: 16, coarsePreview: true });
		assert.ok(coarse2);
		assert.equal(coarse2.pixelData.buffer, buf1, "coarsePreview frames must reuse scratch buffer");
		assert.equal(coarse2.pixelData[0], 22);

		// Smaller coarse frame returns exact-length subarray over existing scratch without allocating
		setFillValue(33);
		const coarseSmaller = engine.reconstruct(vol, arch, { widthPx: 16, heightPx: 8, coarsePreview: true });
		assert.ok(coarseSmaller);
		assert.equal(coarseSmaller.pixelData.buffer, buf1);
		assert.equal(coarseSmaller.pixelData.length, 16 * 8 * 4);
		assert.equal(coarseSmaller.pixelData[0], 33);

		// Caller-supplied outputBuffer is written directly zero-alloc
		const callerBuf = new Uint8ClampedArray(20 * 10 * 4);
		setFillValue(44);
		const outRes = engine.reconstruct(vol, arch, {
			widthPx: 20,
			heightPx: 10,
			outputBuffer: callerBuf,
		});
		assert.ok(outRes);
		assert.equal(outRes.pixelData.buffer, callerBuf.buffer);
		assert.equal(callerBuf[0], 44);

		// Full-res frames without outputBuffer stay independent (no multi-layer aliasing)
		setFillValue(55);
		const full1 = engine.reconstruct(vol, arch, { widthPx: 24, heightPx: 12, coarsePreview: false });
		setFillValue(66);
		const full2 = engine.reconstruct(vol, arch, { widthPx: 24, heightPx: 12, coarsePreview: false });
		assert.ok(full1 && full2);
		assert.notEqual(full1.pixelData.buffer, full2.pixelData.buffer);
		assert.equal(full1.pixelData[0], 55);
		assert.equal(full2.pixelData[0], 66);

		engine.releaseScratchBuffers();
		assert.equal(Reflect.get(engine, "readPixelsScratch"), null);
		assert.equal(Reflect.get(engine, "readPixelsClampedView"), null);
		engine.dispose();
		assert.equal(Reflect.get(engine, "splineBuffer"), null);
	});

	it("5. dicomMultiFrameLoader produces byte-for-byte identical HU output for odd-offset PixelData via reusable sliceScratch", async () => {
		const rows = 4;
		const cols = 4;
		const frames = 6;
		const pixelValues: number[] = [];
		for (let z = 0; z < frames; z++) {
			for (let p = 0; p < rows * cols; p++) {
				pixelValues.push((z + 1) * 300 + p - 500);
			}
		}

		const evenBuf = createMultiFrameBufferWithOffset({
			rows,
			cols,
			frames,
			oddPixelOffset: false,
			rescaleIntercept: -100,
			pixelValues,
		});
		const oddBuf = createMultiFrameBufferWithOffset({
			rows,
			cols,
			frames,
			oddPixelOffset: true,
			rescaleIntercept: -100,
			pixelValues,
		});

		const evenVol = await buildVolumeFromMultiFrameDicom(evenBuf);
		const oddVol = await buildVolumeFromMultiFrameDicom(oddBuf);
		assert.ok(evenVol.data && oddVol.data);
		assert.deepEqual(oddVol.data, evenVol.data);
		assert.equal(oddVol.minHU, evenVol.minHU);
		assert.equal(oddVol.maxHU, evenVol.maxHU);

		// Verify progressive LOD & single-frame extraction also match byte-for-byte on odd offset
		const { parseMultiFrameDicomHeader } = await import("../dicomMultiFrameParser");
		const evenHeader = parseMultiFrameDicomHeader(evenBuf);
		const oddHeader = parseMultiFrameDicomHeader(oddBuf);
		assert.equal(evenHeader.pixelDataByteOffset % 2, 0);
		assert.equal(oddHeader.pixelDataByteOffset % 2, 1);

		const evenLod = generateMultiFrameProgressiveLodVolume(evenBuf, evenHeader);
		const oddLod = generateMultiFrameProgressiveLodVolume(oddBuf, oddHeader);
		assert.deepEqual(oddLod.data, evenLod.data);

		const evenFrame = extractDicomFrame(evenBuf, 3, evenHeader);
		const oddFrame = extractDicomFrame(oddBuf, 3, oddHeader);
		assert.deepEqual(oddFrame.data, evenFrame.data);
	});

	it("6. extractBoneSurfaceMesh returns exact-length subarray views compatible with encodeMeshToBinaryStl", () => {
		const w = 18;
		const h = 18;
		const d = 18;
		const vol = createEmptyCbctVolume(w, h, d, 1.0, -900);
		assert.ok(vol.data);
		for (let z = 4; z <= 13; z++) {
			for (let y = 4; y <= 13; y++) {
				for (let x = 4; x <= 13; x++) {
					vol.data[z * w * h + y * w + x] = 950;
				}
			}
		}
		const meshRes = extractBoneSurfaceMesh(vol, { thresholdHu: 400, minComponentVoxels: 8, keepLargestK: 1 });
		assert.equal(meshRes.ok, true);
		if (!meshRes.ok) return;

		assert.equal(meshRes.mesh.vertices.length, meshRes.mesh.vertexCount * 3);
		assert.equal(meshRes.mesh.indices.length, meshRes.mesh.triangleCount * 3);
		assert.equal(meshRes.mesh.faceNormals.length, meshRes.mesh.triangleCount * 3);
		assert.ok(meshRes.mesh.vertices.byteLength <= meshRes.mesh.vertices.buffer.byteLength);

		const stl = encodeMeshToBinaryStl(meshRes.mesh, "DENTE Subarray Test");
		assert.equal(stl.ok, true);
		if (!stl.ok) return;
		assert.equal(stl.byteLength, 84 + 50 * meshRes.mesh.triangleCount);
	});
});
