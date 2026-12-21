import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { DICOM_TRANSFER_SYNTAX } from "../../dicomSliceHeaderParser";
import { CbctEmptyVolumeDropzone } from "../../mpr/CbctEmptyVolumeDropzone";
import {
	readResponseArrayBufferWithProgress,
	resolveAdaptiveDicomConcurrency,
} from "../realDicomTypes";
import { buildVolumeFromDicomBuffers } from "../realDicomVoxelIngestion";
import { buildVolumeFromDicomweb } from "../realDicomWebClient";
import { CbctWorkerBridge } from "../../mpr/cbctWorkerBridge";

function writeAsciiTag(
	chunks: Uint8Array[],
	group: number,
	element: number,
	vr: string,
	value: string,
): void {
	const padded = value.length % 2 === 1 ? `${value}\0` : value;
	const valBytes = new TextEncoder().encode(padded);
	const isLong = vr === "OB" || vr === "OW" || vr === "UN" || vr === "UT";
	const buf = new Uint8Array((isLong ? 12 : 8) + valBytes.length);
	const v = new DataView(buf.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	buf[4] = vr.charCodeAt(0);
	buf[5] = vr.charCodeAt(1);
	if (isLong) {
		v.setUint16(6, 0, true);
		v.setUint32(8, valBytes.length, true);
		buf.set(valBytes, 12);
	} else {
		v.setUint16(6, valBytes.length, true);
		buf.set(valBytes, 8);
	}
	chunks.push(buf);
}

function writeUint16Tag(chunks: Uint8Array[], group: number, element: number, vr: string, val: number): void {
	const buf = new Uint8Array(10);
	const v = new DataView(buf.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	buf[4] = vr.charCodeAt(0);
	buf[5] = vr.charCodeAt(1);
	v.setUint16(6, 2, true);
	v.setUint16(8, val, true);
	chunks.push(buf);
}

function buildSyntheticSliceBuffer(sliceIndex: number, rows = 16, cols = 16): ArrayBuffer {
	const chunks: Uint8Array[] = [];
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44;
	preamble[129] = 0x49;
	preamble[130] = 0x43;
	preamble[131] = 0x4d;
	chunks.push(preamble);

	writeAsciiTag(chunks, 0x0002, 0x0010, "UI", DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN);
	writeAsciiTag(chunks, 0x0010, 0x0010, "PN", "Test Patient");
	writeAsciiTag(chunks, 0x0018, 0x0050, "DS", "0.3");
	writeAsciiTag(chunks, 0x0020, 0x0032, "DS", `0\\0\\${(sliceIndex * 0.3).toFixed(2)}`);
	writeAsciiTag(chunks, 0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	writeUint16Tag(chunks, 0x0028, 0x0010, "US", rows);
	writeUint16Tag(chunks, 0x0028, 0x0011, "US", cols);
	writeAsciiTag(chunks, 0x0028, 0x0030, "DS", "0.3\\0.3");
	writeUint16Tag(chunks, 0x0028, 0x0100, "US", 16);
	writeUint16Tag(chunks, 0x0028, 0x0101, "US", 12);
	writeUint16Tag(chunks, 0x0028, 0x0103, "US", 0);
	writeAsciiTag(chunks, 0x0028, 0x1052, "DS", "-1000");
	writeAsciiTag(chunks, 0x0028, 0x1053, "DS", "1");

	const pixelByteLen = rows * cols * 2;
	const pxHeader = new Uint8Array(12);
	const pxView = new DataView(pxHeader.buffer);
	pxView.setUint16(0, 0x7fe0, true);
	pxView.setUint16(2, 0x0010, true);
	pxHeader[4] = "O".charCodeAt(0);
	pxHeader[5] = "W".charCodeAt(0);
	pxView.setUint32(8, pixelByteLen, true);
	chunks.push(pxHeader);

	const pixelBytes = new Uint8Array(pixelByteLen);
	const pv = new DataView(pixelBytes.buffer);
	for (let i = 0; i < rows * cols; i++) {
		const val = ((sliceIndex * 17 + i * 29) % 2400) + 200;
		pv.setUint16(i * 2, val, true);
	}
	chunks.push(pixelBytes);

	const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out.buffer;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if (signal?.aborted) {
			const err = new Error("Aborted");
			err.name = "AbortError";
			reject(err);
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			const err = new Error("Aborted");
			err.name = "AbortError";
			reject(err);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

describe("CBCT-W1C progressive load, concurrency, abort, and clinical status", () => {
	it("streams 60 slices concurrently with monotonic clinical progress and fires progressive LOD early", async () => {
		const totalSlices = 60;
		const slices = Array.from({ length: totalSlices }, (_, idx) => buildSyntheticSliceBuffer(idx));
		const metadata = slices.map((_, idx) => ({
			"00080018": { Value: [`1.2.826.0.1.3680043.99.${idx}`] },
		}));

		let inFlightCurrent = 0;
		let inFlightMax = 0;
		const progressLog: Array<{ pct: number; msg: string }> = [];
		const events: string[] = [];

		const mockFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(metadata), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			inFlightCurrent++;
			if (inFlightCurrent > inFlightMax) inFlightMax = inFlightCurrent;
			try {
				await delayWithSignal(35, init?.signal ?? undefined);
				const match = /\.(\d+)$/.exec(url);
				const idx = match ? Number.parseInt(match[1] ?? "0", 10) : 0;
				const buf = slices[idx];
				if (!buf) return new Response(null, { status: 404 });
				return new Response(buf, {
					status: 200,
					headers: {
						"Content-Type": "application/dicom",
						"Content-Length": String(buf.byteLength),
					},
				});
			} finally {
				inFlightCurrent--;
			}
		};

		let previewVolume: CbctVoxelVolume | null = null;
		const t0 = performance.now();
		const volume = await buildVolumeFromDicomweb("study-60", "series-60", {
			baseUrl: "http://mock.local",
			fetchFn: mockFetch,
			enableProgressiveLOD: true,
			onProgressiveVolumeReady: (preview) => {
				previewVolume = preview;
				events.push("lod_ready");
			},
			onProgress: (pct, msg) => {
				progressLog.push({ pct, msg });
			},
		});
		events.push("full_ready");
		const elapsedMs = performance.now() - t0;

		assert.equal(resolveAdaptiveDicomConcurrency(99), 8);
		assert.ok(resolveAdaptiveDicomConcurrency() >= 4);
		assert.ok(inFlightMax >= 4, `Expected parallel DICOM slice fetching (>=4), got ${inFlightMax}`);
		assert.ok(
			elapsedMs < totalSlices * 35 * 0.7,
			`Expected concurrent load faster than sequential (${elapsedMs.toFixed(1)} ms)`,
		);
		assert.deepEqual(events, ["lod_ready", "full_ready"]);
		assert.ok(previewVolume !== null && previewVolume.dimensions.depth < totalSlices);
		assert.equal(volume.dimensions.depth, totalSlices);

		assert.ok(progressLog.length >= 4);
		for (let i = 1; i < progressLog.length; i++) {
			const prev = progressLog[i - 1];
			const cur = progressLog[i];
			if (prev && cur) {
				assert.ok(
					cur.pct >= prev.pct,
					`Progress moved backwards: ${prev.pct}% ("${prev.msg}") -> ${cur.pct}% ("${cur.msg}")`,
				);
			}
		}
		assert.equal(progressLog[progressLog.length - 1]?.pct, 100);
		for (const item of progressLog) {
			assert.doesNotMatch(
				item.msg,
				/WADO|PACS|DICOMweb|VRAM|DICOM\s+кадр/i,
				`UI status contains dev-jargon: "${item.msg}"`,
			);
		}
	});

	it("aborts in-flight slice fetches immediately when AbortSignal fires", async () => {
		const totalSlices = 60;
		const slices = Array.from({ length: totalSlices }, (_, idx) => buildSyntheticSliceBuffer(idx));
		const metadata = slices.map((_, idx) => ({
			"00080018": { Value: [`1.2.826.0.1.3680043.77.${idx}`] },
		}));

		const controller = new AbortController();
		let startedSliceFetches = 0;

		const mockFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(metadata), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			startedSliceFetches++;
			if (startedSliceFetches === 8) {
				controller.abort();
			}
			await delayWithSignal(40, init?.signal ?? undefined);
			return new Response(slices[0], { status: 200 });
		};

		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-abort", "series-abort", {
					baseUrl: "http://mock.local",
					fetchFn: mockFetch,
					signal: controller.signal,
				}),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.ok(
			startedSliceFetches < 20,
			`Expected abort to stop queued fetches early (<20), started ${startedSliceFetches}`,
		);
	});

	it("handles failing slices cleanly: aborts siblings in strict mode and completes in skipCorruptSlices mode", async () => {
		const totalSlices = 14;
		const slices = Array.from({ length: totalSlices }, (_, idx) => buildSyntheticSliceBuffer(idx));
		const metadata = slices.map((_, idx) => ({
			"00080018": { Value: [`1.2.826.0.1.3680043.55.${idx}`] },
		}));

		let strictFetched = 0;
		const strictFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(metadata), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			strictFetched++;
			const idx = Number.parseInt(/\.(\d+)$/.exec(url)?.[1] ?? "0", 10);
			if (idx === 1) {
				return new Response("corrupt", { status: 500 });
			}
			await delayWithSignal(35, init?.signal ?? undefined);
			return new Response(slices[idx], { status: 200 });
		};

		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-fail", "series-fail", {
					baseUrl: "http://mock.local",
					fetchFn: strictFetch,
					concurrency: 4,
				}),
			/HTTP 500/,
		);
		assert.ok(strictFetched <= totalSlices);

		const lenientProgress: number[] = [];
		const lenientFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(metadata), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			const idx = Number.parseInt(/\.(\d+)$/.exec(url)?.[1] ?? "0", 10);
			if (idx === 4) {
				return new Response("corrupt", { status: 500 });
			}
			return new Response(slices[idx], { status: 200 });
		};

		const volume = await buildVolumeFromDicomweb("study-skip", "series-skip", {
			baseUrl: "http://mock.local",
			fetchFn: lenientFetch,
			skipCorruptSlices: true,
			onProgress: (pct) => lenientProgress.push(pct),
		});
		assert.equal(volume.dimensions.depth, totalSlices - 1);
		assert.equal(lenientProgress[lenientProgress.length - 1], 100);
	});

	it("reports honest loaded megabytes instead of fake 0% when Content-Length is missing", async () => {
		const synthBuf = buildSyntheticSliceBuffer(0, 64, 64);
		const sliceBytes = new Uint8Array(synthBuf);

		const chunkSize = Math.ceil(sliceBytes.byteLength / 3);
		const progressUpdates: Array<{ pct: number; msg: string }> = [];

		const singleMetadata = [{ "00080018": { Value: ["1.2.826.0.1.3680043.11.0"] } }];
		const streamFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(singleMetadata), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			const body = new ReadableStream<Uint8Array>({
				async start(controller) {
					for (let offset = 0; offset < sliceBytes.byteLength; offset += chunkSize) {
						controller.enqueue(sliceBytes.subarray(offset, Math.min(offset + chunkSize, sliceBytes.byteLength)));
						await new Promise<void>((r) => setTimeout(r, 90));
					}
					controller.close();
				},
			});
			return new Response(body, {
				status: 200,
				headers: { "Content-Type": "application/dicom" },
			});
		};

		const vol = await buildVolumeFromDicomweb("study-stream", "series-stream", {
			baseUrl: "http://mock.local",
			fetchFn: streamFetch,
			onProgress: (pct, msg) => progressUpdates.push({ pct, msg }),
		});

		assert.equal(vol.dimensions.depth, 1);
		assert.ok(vol.maxHU > vol.minHU);
		const mbUpdates = progressUpdates.filter((p) => p.pct === 0 && p.msg.includes("МБ"));
		assert.ok(
			mbUpdates.length >= 1,
			`Expected at least one honest MB progress update when Content-Length is absent, got: ${JSON.stringify(progressUpdates)}`,
		);
		assert.equal(progressUpdates[progressUpdates.length - 1]?.pct, 100);

		const abortCtrl = new AbortController();
		const hangStream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(1024));
			},
		});
		const hangRes = new Response(hangStream, { status: 200 });
		setTimeout(() => abortCtrl.abort(), 20);
		await assert.rejects(
			() => readResponseArrayBufferWithProgress(hangRes, { signal: abortCtrl.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});

	it("ingests >= 16 real demo CBCT slices quickly with progressive LOD", async () => {
		const demoDir = path.resolve(process.cwd(), "apps/api/data/radiology/demo_cbct");
		const dcmNames = fs
			.readdirSync(demoDir)
			.filter((name) => name.toLowerCase().endsWith(".dcm"))
			.sort()
			.slice(0, 24);
		assert.ok(dcmNames.length >= 16, `Expected >= 16 demo CBCT slices, found ${dcmNames.length}`);

		const items = dcmNames.map((fileName) => {
			const raw = fs.readFileSync(path.join(demoDir, fileName));
			return {
				buffer: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
				fileName,
			};
		});

		let previewVolume: CbctVoxelVolume | null = null;
		const t0 = performance.now();
		const itemCount = items.length;
		const vol = await buildVolumeFromDicomBuffers(items, {
			enableProgressiveLOD: true,
			onProgressiveVolumeReady: (preview) => {
				previewVolume = preview;
			},
		});
		const totalMs = performance.now() - t0;
		const msPerSlice = totalMs / itemCount;
		console.info(
			`[CBCT-W1C benchmark] ${itemCount} real slices ingested in ${totalMs.toFixed(1)} ms (${msPerSlice.toFixed(2)} ms/slice)`,
		);

		assert.ok(previewVolume !== null, "Expected progressive LOD preview volume to fire");
		assert.equal(vol.dimensions.depth, itemCount);
		assert.ok(vol.maxHU > vol.minHU);
		assert.ok(msPerSlice < 150, `Expected < 150 ms/slice on real CBCT slices, got ${msPerSlice.toFixed(2)} ms/slice`);
	});

	it("renders clinical progress, cancel action, indeterminate MB without fake 0%, and honest retry banner", () => {
		const dummyRef = { current: null };
		const pctHtml = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				loadingStatus: "Загружаем срезы: 148 из 313 · 47%",
				progress: 47,
				folderInputRef: dummyRef,
				zipInputRef: dummyRef,
				onAbortDicomLoad: () => undefined,
			}),
		);
		assert.ok(pctHtml.includes("Загружаем срезы: 148 из 313 · 47%"));
		assert.ok(pctHtml.includes("47%"));
		assert.ok(pctHtml.includes("Отмена"));

		const mbHtml = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				loadingStatus: "Загружаем снимок: 14.2 МБ…",
				progress: 0,
				folderInputRef: dummyRef,
				zipInputRef: dummyRef,
				onAbortDicomLoad: () => undefined,
			}),
		);
		assert.ok(mbHtml.includes("Загружаем снимок: 14.2 МБ…"));
		assert.equal(mbHtml.includes(">0%<"), false);
		assert.equal(mbHtml.includes("animate-pulse"), false);

		const errHtml = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				loadingStatus: null,
				progress: 0,
				dicomLoadError: "HTTP 500 при загрузке среза 190",
				folderInputRef: dummyRef,
				zipInputRef: dummyRef,
				onRetryDicomLoad: () => undefined,
			}),
		);
		assert.ok(errHtml.includes("Не удалось загрузить исследование"));
		assert.equal(errHtml.includes("HTTP 500"), false);
		assert.ok(errHtml.includes("Не удалось открыть файл исследования."));
		assert.ok(errHtml.includes("Повторить"));
	});

	it("batches slices through workerBridge (chunk 16), releases raw buffers, and reuses ETag/304 cache", async () => {
		const totalSlices = 20;
		const slices = Array.from({ length: totalSlices }, (_, idx) => buildSyntheticSliceBuffer(idx));
		const batchSizes: number[] = [];
		const transferFlags: boolean[] = [];
		const inputItems = slices.map((buffer, idx) => ({
			buffer,
			fileName: `slice_${idx}.dcm`,
		}));

		const vol = await buildVolumeFromDicomBuffers(inputItems, {
			workerBridge: new CbctWorkerBridge({
				workerFactory: () => ({
					onmessage: null,
					onerror: null,
					postMessage(msg) {
						if (msg.type === "DECODE_DICOM_SLICES") {
							batchSizes.push(msg.tasks.length);
							transferFlags.push(true);
							const results = msg.tasks.map((t) => {
								const data = new Int16Array(t.width * t.height).fill(t.sliceIndex * 10);
								return {
									sliceIndex: t.sliceIndex,
									pixelBuffer: data.buffer,
									minHU: t.sliceIndex * 10,
									maxHU: t.sliceIndex * 10,
								};
							});
							this.onmessage?.({
								data: {
									type: "DICOM_SLICES_DECODED",
									requestId: msg.requestId,
									results,
								},
							});
						}
					},
					terminate: () => undefined,
				}),
			}),
		});
		assert.deepEqual(batchSizes, [16, 4]);
		assert.deepEqual(transferFlags, [true, true]);
		assert.equal(inputItems.length, 0);
		assert.equal(vol.dimensions.depth, totalSlices);
		assert.equal(vol.minHU, 0);
		assert.equal(vol.maxHU, 190);

		const cacheMap = new Map<string, { etag: string; buffer: ArrayBuffer }>();
		const sentIfNoneMatch: Array<string | null> = [];
		const metadata = [{ "00080018": { Value: ["1.2.826.0.1.3680043.88.0"] } }];
		const singleBuf = buildSyntheticSliceBuffer(0);
		const etagValue = 'W/"dicom-88-0"';

		const cachingFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/metadata")) {
				return new Response(JSON.stringify(metadata), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			const reqHeaders = new Headers(init?.headers);
			const inm = reqHeaders.get("if-none-match");
			sentIfNoneMatch.push(inm);
			if (inm === etagValue) {
				return new Response(null, { status: 304, headers: { ETag: etagValue } });
			}
			return new Response(singleBuf.slice(0), {
				status: 200,
				headers: {
					"Content-Type": "application/dicom",
					ETag: etagValue,
				},
			});
		};

		const etagCache = {
			get: (url: string) => cacheMap.get(url) ?? null,
			set: (url: string, entry: { etag: string; buffer: ArrayBuffer }) => {
				cacheMap.set(url, entry);
			},
		};

		const firstVol = await buildVolumeFromDicomweb("study-etag", "series-etag", {
			baseUrl: "http://mock.local",
			fetchFn: cachingFetch,
			etagCache,
		});
		const secondVol = await buildVolumeFromDicomweb("study-etag", "series-etag", {
			baseUrl: "http://mock.local",
			fetchFn: cachingFetch,
			etagCache,
		});
		assert.equal(firstVol.dimensions.depth, 1);
		assert.equal(secondVol.dimensions.depth, 1);
		assert.deepEqual(sentIfNoneMatch, [null, etagValue]);
		assert.equal(cacheMap.size, 1);
	});
});
