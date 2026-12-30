import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ResponseSizeLimitError,
	formatByteLimitExceededRu,
	readResponseArrayBufferWithProgress,
} from "../components/radiology/dicomLoader/realDicomTypes";
import { MAX_SINGLE_DICOM_FILE_BYTES } from "../components/radiology/dicomLoader/realDicomZipLoader";
import { MAX_SINGLE_RVG_FILE_BYTES } from "../components/radiology/directRvgFileValidation";
import {
	readHotFolderDropFile,
	validateHotFolderDropFile,
} from "../components/radiology/hotFolderIntake/useHotFolderScanner";
import { streamAndDecodeDemoSlices } from "../components/radiology/mpr/dicomLoader/demoSliceBatchStreamer";
import { executeDemoCbctLoad } from "../components/radiology/mpr/dicomLoader/demoStreamPipeline";
import { buildDemoPreviewVolumeFromCenterSlice } from "../components/radiology/mpr/dicomLoader/demoVolumeAssembly";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { ProgressiveVisiographController } from "../components/radiology/radiologyProgressiveLoader";
import {
	CbctTunerVolumeFormatError,
	MAX_CBCT_TUNER_VOLUME_BYTES,
	parseCbctTunerVolumeHeaders,
	readCbctTunerVolumeResponse,
	validateCbctTunerVolumeBuffer,
} from "../components/radiology/tuner/useCbctTunerData";

function assertCalmRussianLimitError(message: string): void {
	assert.ok(message.includes("превышает лимит"), `Expected calm RU limit message, got: ${message}`);
	assert.equal(/\b(bytes|arrayBuffer|MB)\b/i.test(message), false, `Raw dev token leaked: ${message}`);
}

function makeTrackedStreamResponse(params: {
	readonly status?: number;
	readonly statusText?: string;
	readonly headers?: Record<string, string>;
	readonly chunks: Uint8Array[];
	readonly hangAfterFirst?: boolean;
}) {
	let cancelCalls = 0;
	let pullCalls = 0;
	let idx = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(controller) {
			pullCalls += 1;
			if (params.hangAfterFirst && idx >= 1) {
				return;
			}
			const next = params.chunks[idx++];
			if (!next) {
				controller.close();
				return;
			}
			controller.enqueue(next);
		},
		cancel() {
			cancelCalls += 1;
		},
	});
	const res = new Response(stream, {
		status: params.status ?? 200,
		statusText: params.statusText ?? "OK",
		...(params.headers ? { headers: params.headers } : {}),
	});
	return {
		res,
		getCancelCalls: () => cancelCalls,
		getPullCalls: () => pullCalls,
	};
}

function buildTinyDicomSlice(cols = 4, rows = 4, zMm = 0.5, fillValue = 250): ArrayBuffer {
	const chunks: Uint8Array[] = [];
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44;
	preamble[129] = 0x49;
	preamble[130] = 0x43;
	preamble[131] = 0x4d;
	chunks.push(preamble);

	const writeAscii = (g: number, e: number, vr: string, val: string) => {
		const padded = val.length % 2 === 1 ? `${val} ` : val;
		const bytes = new TextEncoder().encode(padded);
		const out = new Uint8Array(8 + bytes.length);
		const v = new DataView(out.buffer);
		v.setUint16(0, g, true);
		v.setUint16(2, e, true);
		out[4] = vr.charCodeAt(0);
		out[5] = vr.charCodeAt(1);
		v.setUint16(6, bytes.length, true);
		out.set(bytes, 8);
		chunks.push(out);
	};
	const writeU16 = (g: number, e: number, val: number) => {
		const out = new Uint8Array(10);
		const v = new DataView(out.buffer);
		v.setUint16(0, g, true);
		v.setUint16(2, e, true);
		out[4] = 0x55;
		out[5] = 0x53;
		v.setUint16(6, 2, true);
		v.setUint16(8, val, true);
		chunks.push(out);
	};

	writeAscii(0x0020, 0x0032, "DS", `0\\0\\${zMm}`);
	writeAscii(0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	writeU16(0x0028, 0x0010, rows);
	writeU16(0x0028, 0x0011, cols);
	writeAscii(0x0028, 0x0030, "DS", "0.25\\0.25");
	writeU16(0x0028, 0x0100, 16);
	writeU16(0x0028, 0x0101, 16);
	writeU16(0x0028, 0x0102, 15);
	writeU16(0x0028, 0x0103, 0);
	writeAscii(0x0028, 0x1052, "DS", "0");
	writeAscii(0x0028, 0x1053, "DS", "1");

	const pixelByteLen = cols * rows * 2;
	const pxHeader = new Uint8Array(12);
	const pxView = new DataView(pxHeader.buffer);
	pxView.setUint16(0, 0x7fe0, true);
	pxView.setUint16(2, 0x0010, true);
	pxHeader[4] = 0x4f;
	pxHeader[5] = 0x57;
	pxView.setUint32(8, pixelByteLen, true);
	chunks.push(pxHeader);

	const pxData = new Uint8Array(pixelByteLen);
	const dv = new DataView(pxData.buffer);
	for (let i = 0; i < cols * rows; i++) dv.setUint16(i * 2, fillValue, true);
	chunks.push(pxData);

	const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
	const merged = new Uint8Array(total);
	let off = 0;
	for (const c of chunks) {
		merged.set(c, off);
		off += c.byteLength;
	}
	return merged.buffer;
}

function makeDemoCallbacksSpy() {
	let volume: CbctVoxelVolume | null = null;
	let loadedSliceCount = 0;
	let patientDisplayName = "";
	let windowWidth = 0;
	let windowLevel = 0;
	let dicomLoadingStatus: string | null = null;
	let dicomProgress = 0;
	let dicomLoadError: string | null = null;
	let clearRetryCalls = 0;

	return {
		callbacks: {
			setVolume: (action: CbctVoxelVolume | null | ((prev: CbctVoxelVolume | null) => CbctVoxelVolume | null)) => {
				volume = typeof action === "function" ? action(volume) : action;
			},
			setLoadedSliceCount: (action: number | ((prev: number) => number)) => {
				loadedSliceCount = typeof action === "function" ? action(loadedSliceCount) : action;
			},
			setPatientDisplayName: (action: string | ((prev: string) => string)) => {
				patientDisplayName = typeof action === "function" ? action(patientDisplayName) : action;
			},
			setWindowWidth: (action: number | ((prev: number) => number)) => {
				windowWidth = typeof action === "function" ? action(windowWidth) : action;
			},
			setWindowLevel: (action: number | ((prev: number) => number)) => {
				windowLevel = typeof action === "function" ? action(windowLevel) : action;
			},
			setDicomLoadingStatus: (action: string | null | ((prev: string | null) => string | null)) => {
				dicomLoadingStatus = typeof action === "function" ? action(dicomLoadingStatus) : action;
			},
			setDicomProgress: (action: number | ((prev: number) => number)) => {
				dicomProgress = typeof action === "function" ? action(dicomProgress) : action;
			},
			setDicomLoadError: (action: string | null | ((prev: string | null) => string | null)) => {
				dicomLoadError = typeof action === "function" ? action(dicomLoadError) : action;
			},
			alignArchAndCrosshair: () => ({
				jawType: "mandible" as const,
				anchors: [],
				samples: [],
				lengthMm: 0,
				occlusalZMm: 0,
				focalTroughThicknessMm: 6.5,
			}),
			handleProgressiveVolumeReady: () => {},
			clearRetry: () => {
				clearRetryCalls += 1;
			},
		},
		read: () => ({
			volume,
			loadedSliceCount,
			patientDisplayName,
			windowWidth,
			windowLevel,
			dicomLoadingStatus,
			dicomProgress,
			dicomLoadError,
			clearRetryCalls,
		}),
	};
}

function makeTrappedSizeFile(name: string, size: number, type = ""): File {
	const file = new File([], name, { type });
	Object.defineProperty(file, "size", { value: size, configurable: true });
	return file;
}

describe("Batch253: readResponseArrayBufferWithProgress maxBytes & cancellation guards", () => {
	it("rejects content-length > maxBytes before reading chunks, cancels stream, and omits duplicate '(256 МБ)' on +1 B", async () => {
		const tracked = makeTrackedStreamResponse({
			headers: { "content-length": "2049" },
			chunks: [new Uint8Array(1024), new Uint8Array(1025)],
		});

		await assert.rejects(
			() =>
				readResponseArrayBufferWithProgress(tracked.res, {
					maxBytes: 2048,
					limitLabel: "Снимок",
				}),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assertCalmRussianLimitError(err.message);
				return true;
			},
		);
		assert.equal(tracked.getCancelCalls(), 1, "Oversized content-length must cancel response body");
		assert.equal(tracked.getPullCalls(), 0, "Must not pull body chunks when content-length exceeds maxBytes");

		const plusOneMsg = formatByteLimitExceededRu(
			MAX_SINGLE_DICOM_FILE_BYTES + 1,
			MAX_SINGLE_DICOM_FILE_BYTES,
			"Файл «big.dcm»",
		);
		assertCalmRussianLimitError(plusOneMsg);
		assert.equal(plusOneMsg.includes("(256 МБ)"), false, "Must not repeat '(256 МБ)' when rounded label matches");

		const plusTenMbMsg = formatByteLimitExceededRu(
			MAX_SINGLE_DICOM_FILE_BYTES + 10 * 1024 * 1024,
			MAX_SINGLE_DICOM_FILE_BYTES,
			"Файл «big.dcm»",
		);
		assert.ok(plusTenMbMsg.includes("(266 МБ)"), `Expected actual rounded size detail, got: ${plusTenMbMsg}`);
	});

	it("cancels reader via mock getReader() on content-length overflow when body.cancel is absent", async () => {
		let readerCancelCalls = 0;
		let readCalls = 0;
		const fakeRes = new Response(null, {
			status: 200,
			headers: { "content-length": "500" },
		});
		Object.defineProperty(fakeRes, "body", {
			value: {
				getReader: () => ({
					read: async () => {
						readCalls += 1;
						return { done: true, value: undefined };
					},
					cancel: async () => {
						readerCancelCalls += 1;
					},
				}),
			},
		});

		await assert.rejects(
			() => readResponseArrayBufferWithProgress(fakeRes, { maxBytes: 100 }),
			(err: unknown) => err instanceof ResponseSizeLimitError,
		);
		assert.equal(readerCancelCalls, 1);
		assert.equal(readCalls, 0);
	});

	it("cancels chunk stream exceeding maxBytes without content-length, succeeds at exact boundary, and never cancels on EOF", async () => {
		let overflowCancels = 0;
		let readIndex = 0;
		const chunks = [new Uint8Array(6), new Uint8Array(5), new Uint8Array(4)];
		const overflowRes = new Response(null, {
			status: 200,
			headers: { "content-length": "10abc" }, // non-strict header must be ignored
		});
		Object.defineProperty(overflowRes, "body", {
			value: {
				getReader: () => ({
					read: async () => {
						const chunk = chunks[readIndex++];
						return chunk ? { done: false, value: chunk } : { done: true, value: undefined };
					},
					cancel: async () => {
						overflowCancels += 1;
					},
				}),
			},
		});

		await assert.rejects(
			() => readResponseArrayBufferWithProgress(overflowRes, { maxBytes: 10 }),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assertCalmRussianLimitError(err.message);
				return true;
			},
		);
		assert.equal(overflowCancels, 1);
		assert.equal(readIndex, 2, "Must stop immediately on the overflowing chunk without reading chunk #3");

		// Exact boundary succeeds and does NOT cancel reader after normal EOF
		let eofCancels = 0;
		let eofIdx = 0;
		const exactChunks = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8])];
		const exactRes = new Response(null, {
			status: 200,
			headers: { "content-length": "8" },
		});
		Object.defineProperty(exactRes, "body", {
			value: {
				getReader: () => ({
					read: async () => {
						const chunk = exactChunks[eofIdx++];
						return chunk ? { done: false, value: chunk } : { done: true, value: undefined };
					},
					cancel: async () => {
						eofCancels += 1;
					},
				}),
			},
		});

		const buf = await readResponseArrayBufferWithProgress(exactRes, { maxBytes: 8 });
		assert.equal(buf.byteLength, 8);
		assert.deepEqual(Array.from(new Uint8Array(buf)), [1, 2, 3, 4, 5, 6, 7, 8]);
		assert.equal(eofCancels, 0, "Must never call reader.cancel() after normal EOF");

		// Fallback response without body stream enforces maxBytes too
		const noBodyRes = new Response(new ArrayBuffer(12), { status: 200 });
		Object.defineProperty(noBodyRes, "body", { value: null });
		await assert.rejects(
			() => readResponseArrayBufferWithProgress(noBodyRes, { maxBytes: 10 }),
			(err: unknown) => err instanceof ResponseSizeLimitError,
		);
	});
});

describe("Batch253: useCbctTunerData binary volume header & Int16 guards", () => {
	it("accepts exact dimX*dimY*dimZ*2 buffer and preserves numeric zero minHU", async () => {
		const raw = new Int16Array([10, -20, 30, 40]);
		const res = new Response(raw.buffer, {
			status: 200,
			headers: {
				"x-cbct-dim-x": "2",
				"x-cbct-dim-y": "2",
				"x-cbct-dim-z": "1",
				"x-cbct-sp-x": "0.2",
				"x-cbct-sp-y": "0.2",
				"x-cbct-sp-z": "0.3",
				"x-cbct-min-hu": "0",
				"x-cbct-max-hu": "2500",
			},
		});

		const payload = await readCbctTunerVolumeResponse(res);
		assert.equal(payload.dimX, 2);
		assert.equal(payload.dimY, 2);
		assert.equal(payload.dimZ, 1);
		assert.equal(payload.minHU, 0);
		assert.equal(payload.maxHU, 2500);
		assert.deepEqual(Array.from(payload.data), [10, -20, 30, 40]);
	});

	it("rejects odd byteLength and dimension mismatches cleanly without RangeError", () => {
		assert.throws(
			() => validateCbctTunerVolumeBuffer(new ArrayBuffer(7), { dimX: 2, dimY: 2, dimZ: 1 }),
			(err: unknown) => {
				assert.ok(err instanceof CbctTunerVolumeFormatError);
				assert.equal(err instanceof RangeError, false);
				return true;
			},
		);
		assert.throws(
			() => validateCbctTunerVolumeBuffer(new ArrayBuffer(6), { dimX: 2, dimY: 2, dimZ: 1 }),
			(err: unknown) => err instanceof CbctTunerVolumeFormatError,
		);
		assert.throws(
			() =>
				parseCbctTunerVolumeHeaders(
					new Headers({ "x-cbct-dim-x": "2", "x-cbct-dim-y": "2", "x-cbct-dim-z": "0" }),
				),
			(err: unknown) => err instanceof CbctTunerVolumeFormatError,
		);
		assert.throws(
			() =>
				parseCbctTunerVolumeHeaders(
					new Headers({ "x-cbct-dim-x": "2", "x-cbct-dim-y": "2", "x-cbct-dim-z": "1.5" }),
				),
			(err: unknown) => err instanceof CbctTunerVolumeFormatError,
		);
	});

	it("cancels body on !res.ok, oversized headers, and mid-stream overflow beyond dimX*dimY*dimZ*2", async () => {
		const nonOk = makeTrackedStreamResponse({ status: 503, chunks: [new Uint8Array(16)] });
		await assert.rejects(() => readCbctTunerVolumeResponse(nonOk.res));
		assert.equal(nonOk.getCancelCalls(), 1);

		const hugeHeaders = makeTrackedStreamResponse({
			status: 200,
			headers: { "x-cbct-dim-x": "1000", "x-cbct-dim-y": "1000", "x-cbct-dim-z": "1000" },
			chunks: [new Uint8Array(64)],
		});
		await assert.rejects(
			() => readCbctTunerVolumeResponse(hugeHeaders.res),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assertCalmRussianLimitError(err.message);
				return true;
			},
		);
		assert.equal(hugeHeaders.getCancelCalls(), 1);
		assert.equal(hugeHeaders.getPullCalls(), 0);
		assert.equal(MAX_CBCT_TUNER_VOLUME_BYTES, 512 * 1024 * 1024);

		const streamOverflow = makeTrackedStreamResponse({
			status: 200,
			headers: { "x-cbct-dim-x": "2", "x-cbct-dim-y": "2", "x-cbct-dim-z": "1" },
			chunks: [new Uint8Array(8), new Uint8Array(1), new Uint8Array(1)],
		});
		await assert.rejects(
			() => readCbctTunerVolumeResponse(streamOverflow.res),
			(err: unknown) => err instanceof ResponseSizeLimitError,
		);
		assert.equal(streamOverflow.getCancelCalls(), 1);
	});
});

describe("Batch253: ProgressiveVisiographController cancel, abort, odd buffer & overflow guards", () => {
	it("cancels response body on !res.ok and overflow, ignores aborted/stale writes, and rejects odd buffers", async () => {
		const prevFetch = globalThis.fetch;
		try {
			// 1. !res.ok cancels body
			const errTracked = makeTrackedStreamResponse({ status: 500, chunks: [new Uint8Array(8)] });
			globalThis.fetch = async () => errTracked.res;
			const errCtrl = new ProgressiveVisiographController("p.jpg", 2, 2, {
				raw16BitUrl: "/api/raw16/err",
			});
			assert.equal(await errCtrl.onZoomChanged(2.0), false);
			assert.equal(errTracked.getCancelCalls(), 1);
			assert.equal(errCtrl.getState().raw16BitBuffer, null);
			assert.equal(errCtrl.getState().isLoading16Bit, false);

			// 2. Overflow without content-length cancels reader
			const overflowTracked = makeTrackedStreamResponse({
				status: 200,
				chunks: [new Uint8Array(8), new Uint8Array(4), new Uint8Array(4)],
			});
			globalThis.fetch = async () => overflowTracked.res;
			const capCtrl = new ProgressiveVisiographController("p.jpg", 2, 2, {
				raw16BitUrl: "/api/raw16/big",
				maxRawBytes: 8,
			});
			assert.equal(await capCtrl.onZoomChanged(2.0), false);
			assert.equal(overflowTracked.getCancelCalls(), 1);
			assert.equal(capCtrl.getState().raw16BitBuffer, null);
			assert.equal(capCtrl.getState().is16BitLoaded, false);
			assert.equal(capCtrl.getState().isLoading16Bit, false);

			// 3. Odd byteLength rejected cleanly
			globalThis.fetch = async () => new Response(new Uint8Array(5), { status: 200 });
			const oddCtrl = new ProgressiveVisiographController("p.jpg", 2, 2, {
				raw16BitUrl: "/api/raw16/odd",
			});
			assert.equal(await oddCtrl.onZoomChanged(2.0), false);
			assert.equal(oddCtrl.getState().raw16BitBuffer, null);

			// 4. Aborted while fetch resolves never writes raw16BitBuffer
			const abortController = new AbortController();
			const abortTracked = makeTrackedStreamResponse({
				status: 200,
				chunks: [new Uint8Array(new Uint16Array([1, 2, 3, 4]).buffer)],
			});
			globalThis.fetch = async () => {
				abortController.abort();
				return abortTracked.res;
			};
			const abortedCtrl = new ProgressiveVisiographController("p.jpg", 2, 2, {
				raw16BitUrl: "/api/raw16/abort",
			});
			assert.equal(await abortedCtrl.onZoomChanged(2.0, abortController.signal), false);
			assert.equal(abortTracked.getCancelCalls(), 1);
			assert.equal(abortedCtrl.getState().raw16BitBuffer, null);
			assert.equal(abortedCtrl.getState().is16BitLoaded, false);

			// 5. releaseRawBuffer during in-flight request prevents stale resurrection
			let resolvePending!: (val: Uint16Array | ArrayBuffer) => void;
			const staleCtrl = new ProgressiveVisiographController("p.jpg", 2, 2, {
				rawBufferFetcher: () =>
					new Promise<Uint16Array | ArrayBuffer>((resolve) => {
						resolvePending = resolve;
					}),
			});
			const pendingPromise = staleCtrl.onZoomChanged(2.0);
			staleCtrl.releaseRawBuffer();
			resolvePending(new Uint16Array([11, 22, 33, 44]));
			assert.equal(await pendingPromise, false);
			assert.equal(staleCtrl.getState().raw16BitBuffer, null);
			assert.equal(staleCtrl.getState().is16BitLoaded, false);

			// 6. Valid raw16BitUrl loads Uint16Array
			const okData = new Uint16Array([100, 200, 300, 400]);
			globalThis.fetch = async () => new Response(okData.buffer, { status: 200 });
			const okCtrl = new ProgressiveVisiographController("p.jpg", 2, 2, {
				raw16BitUrl: "/api/raw16/ok",
				maxRawBytes: 64,
			});
			assert.equal(await okCtrl.onZoomChanged(2.0), true);
			assert.deepEqual(Array.from(okCtrl.getState().raw16BitBuffer ?? []), [100, 200, 300, 400]);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});
});

describe("Batch253: demoSliceBatchStreamer & demoStreamPipeline cancel & overflow guards", () => {
	it("streamAndDecodeDemoSlices cancels body on !res.ok and enforces maxSliceBytes", async () => {
		const centerBuf = buildTinyDicomSlice(4, 4, 0.5, 500);
		const assembly = buildDemoPreviewVolumeFromCenterSlice({
			centerBuf: centerBuf.slice(0),
			midIdx: 1,
			totalSlices: 2,
			currentLoadId: 1,
			manifest: { slices: ["s0.dcm", "s1.dcm"] },
		});
		const spy = makeDemoCallbacksSpy();

		const failTracked = makeTrackedStreamResponse({ status: 404, chunks: [new Uint8Array(8)] });
		await assert.rejects(
			() =>
				streamAndDecodeDemoSlices({
					manifest: { slices: ["s0.dcm", "s1.dcm"] },
					midIdx: 1,
					assembly,
					signal: new AbortController().signal,
					isCurrentLoad: () => true,
					isMounted: () => true,
					setVolume: spy.callbacks.setVolume,
					setLoadedSliceCount: spy.callbacks.setLoadedSliceCount,
					setDicomProgress: spy.callbacks.setDicomProgress,
					setDicomLoadingStatus: spy.callbacks.setDicomLoadingStatus,
					fetchImpl: async () => failTracked.res,
				}),
			/HTTP 404/,
		);
		assert.equal(failTracked.getCancelCalls(), 1);

		const bigSlice = makeTrackedStreamResponse({
			status: 200,
			chunks: [new Uint8Array(64), new Uint8Array(64), new Uint8Array(64)],
		});
		await assert.rejects(
			() =>
				streamAndDecodeDemoSlices({
					manifest: { slices: ["s0.dcm", "s1.dcm"] },
					midIdx: 1,
					assembly,
					signal: new AbortController().signal,
					isCurrentLoad: () => true,
					isMounted: () => true,
					setVolume: spy.callbacks.setVolume,
					setLoadedSliceCount: spy.callbacks.setLoadedSliceCount,
					setDicomProgress: spy.callbacks.setDicomProgress,
					setDicomLoadingStatus: spy.callbacks.setDicomLoadingStatus,
					fetchImpl: async () => bigSlice.res,
					maxSliceBytes: 100,
				}),
			(err: unknown) => err instanceof ResponseSizeLimitError,
		);
		assert.equal(bigSlice.getCancelCalls(), 1);
	});

	it("executeDemoCbctLoad cancels non-OK manifest/center/fallback bodies and preserves RU size-limit errors", async () => {
		const manifestFail = makeTrackedStreamResponse({ status: 500, chunks: [new Uint8Array(4)] });
		const fallbackFail = makeTrackedStreamResponse({ status: 503, chunks: [new Uint8Array(4)] });
		const spy1 = makeDemoCallbacksSpy();
		await executeDemoCbctLoad({
			demoLoadId: 1,
			signal: new AbortController().signal,
			isCurrentLoad: () => true,
			isMounted: () => true,
			setCrosshairMm: () => {},
			onLoadFallbackFiles: async () => {},
			fetchImpl: async (input) => {
				const url = typeof input === "string" ? input : input.toString();
				return url.includes("manifest.json") ? manifestFail.res : fallbackFail.res;
			},
			...spy1.callbacks,
		});
		assert.equal(manifestFail.getCancelCalls(), 1);
		assert.equal(fallbackFail.getCancelCalls(), 1);

		const centerBig = makeTrackedStreamResponse({
			status: 200,
			chunks: [new Uint8Array(80), new Uint8Array(40), new Uint8Array(40)],
		});
		const spy2 = makeDemoCallbacksSpy();
		await executeDemoCbctLoad({
			demoLoadId: 2,
			signal: new AbortController().signal,
			isCurrentLoad: () => true,
			isMounted: () => true,
			setCrosshairMm: () => {},
			onLoadFallbackFiles: async () => {},
			maxSliceBytes: 100,
			fetchImpl: async (input) => {
				const url = typeof input === "string" ? input : input.toString();
				if (url.includes("manifest.json")) {
					return new Response(JSON.stringify({ slices: ["s0.dcm", "s1.dcm"] }), { status: 200 });
				}
				return centerBig.res;
			},
			...spy2.callbacks,
		});
		assert.equal(centerBig.getCancelCalls(), 1);
		const err2 = spy2.read().dicomLoadError ?? "";
		assertCalmRussianLimitError(err2);
	});
});

describe("Batch253: useHotFolderScanner pre-read FileReader size & fallback guards", () => {
	it("rejects 0 B, invalid sizes, oversized DICOM/RVG, and unsupported files BEFORE creating FileReader", () => {
		const prevFileReader = globalThis.FileReader;
		let readArrayBufferCalls = 0;
		let readAsDataUrlCalls = 0;

		class TrappedFileReader {
			onload: (() => void) | null = null;
			onerror: (() => void) | null = null;
			result: string | ArrayBuffer | null = null;
			error: Error | null = null;

			readAsArrayBuffer(_file: File) {
				readArrayBufferCalls += 1;
				this.result = new ArrayBuffer(16);
				this.onload?.();
			}

			readAsDataURL(_file: File) {
				readAsDataUrlCalls += 1;
				this.result = "data:image/png;base64,AA==";
				this.onload?.();
			}
		}

		Reflect.set(globalThis, "FileReader", TrappedFileReader);
		try {
			const errors: string[] = [];
			const successes: string[] = [];

			assert.equal(
				readHotFolderDropFile(makeTrappedSizeFile("empty.dcm", 0), {
					onSuccess: (u) => successes.push(u),
					onError: (e) => errors.push(e),
				}),
				false,
			);
			assert.equal(
				readHotFolderDropFile(makeTrappedSizeFile("empty.png", 0, "image/png"), {
					onSuccess: (u) => successes.push(u),
					onError: (e) => errors.push(e),
				}),
				false,
			);
			assert.equal(
				readHotFolderDropFile(makeTrappedSizeFile("huge.dcm", MAX_SINGLE_DICOM_FILE_BYTES + 1), {
					onSuccess: (u) => successes.push(u),
					onError: (e) => errors.push(e),
				}),
				false,
			);
			assert.equal(
				readHotFolderDropFile(
					makeTrappedSizeFile("huge_rvg.png", MAX_SINGLE_RVG_FILE_BYTES + 1, "image/png"),
					{
						onSuccess: (u) => successes.push(u),
						onError: (e) => errors.push(e),
					},
				),
				false,
			);
			assert.equal(
				readHotFolderDropFile(makeTrappedSizeFile("script.exe", 512), {
					onSuccess: (u) => successes.push(u),
					onError: (e) => errors.push(e),
				}),
				false,
			);
			assert.equal(validateHotFolderDropFile({ name: "nan.png", type: "image/png", size: Number.NaN }).ok, false);

			assert.equal(readArrayBufferCalls, 0, "FileReader.readAsArrayBuffer must NOT run for invalid/oversized files");
			assert.equal(readAsDataUrlCalls, 0, "FileReader.readAsDataURL must NOT run for invalid/oversized files");
			assert.equal(successes.length, 0);
			assert.equal(errors.length, 5);
			assert.ok(errors[0]?.includes("пуст"));
			assertCalmRussianLimitError(errors[2] ?? "");
			assert.equal(errors[2]?.includes("(256 МБ)"), false);
			assertCalmRussianLimitError(errors[3] ?? "");
			assert.equal(errors[3]?.includes("(64 МБ)"), false);

			// Oversized undecodable DICOM (> 64 MB, <= 256 MB) must NOT trigger fallback readAsDataURL
			const midErrors: string[] = [];
			assert.equal(
				readHotFolderDropFile(makeTrappedSizeFile("huge_3d.dcm", MAX_SINGLE_RVG_FILE_BYTES + 1024), {
					onSuccess: (u) => successes.push(u),
					onError: (e) => midErrors.push(e),
				}),
				true,
			);
			assert.equal(readArrayBufferCalls, 1);
			assert.equal(readAsDataUrlCalls, 0, "DICOM > 64 MB must not fall back to readAsDataURL");
			assert.equal(midErrors.length, 1);
			assertCalmRussianLimitError(midErrors[0] ?? "");

			// Valid small PNG succeeds via readAsDataURL
			assert.equal(
				readHotFolderDropFile(makeTrappedSizeFile("small.png", 1024, "image/png"), {
					onSuccess: (u) => successes.push(u),
					onError: (e) => errors.push(e),
				}),
				true,
			);
			assert.equal(readAsDataUrlCalls, 1);
			assert.equal(successes.length, 1);
		} finally {
			Reflect.set(globalThis, "FileReader", prevFileReader);
		}
	});
});
