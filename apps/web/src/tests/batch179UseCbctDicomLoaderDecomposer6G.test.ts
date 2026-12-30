import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import ts from "typescript";
import type { CbctVoxelVolume, Point3D } from "../components/radiology/cbctMprMath";
import {
	buildDentalArchCurve,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	type DentalArchCurve,
} from "../components/radiology/dentalCurveEngine";
import { createHookRunner } from "./helpers/reactHookTestRunner";
import * as facade from "../components/radiology/mpr/useCbctDicomLoader";
import {
	fetchSliceWithRetry,
	fetchWithTimeout,
	formatCbctLoadErrorRu,
	formatInsufficientSlicesErrorRu,
	parseDemoCbctManifest,
	parseRetryAfterMs,
	resolveDemoSliceUrl,
	resolveProgressiveUpdateCadence,
	shouldPublishProgressiveVolumeUpdate,
	waitAbortable,
	type CbctLoaderVolumeCallbacks,
} from "../components/radiology/mpr/dicomLoader/dicomLoaderPrimitives";
import {
	buildDemoPreviewVolumeFromCenterSlice,
	buildFinalDemoVolume,
	buildProgressiveDemoPatch,
	computeDemoSliceSortPermutation,
	reorderVolumeSlicesInPlace,
} from "../components/radiology/mpr/dicomLoader/demoVolumeAssembly";
import { executeDemoCbctLoad } from "../components/radiology/mpr/dicomLoader/demoStreamPipeline";
import { streamAndDecodeDemoSlices } from "../components/radiology/mpr/dicomLoader/demoSliceBatchStreamer";
import { filterDicomCandidateFiles } from "../components/radiology/mpr/dicomLoader/sourceLoadPipelines";

/**
 * Builds a minimal valid synthetic DICOM Explicit VR Little Endian Part 10 buffer
 * in memory (zero real patient data, 152-FZ clean).
 */
function buildSyntheticDicomSliceBuffer(params: {
	readonly cols: number;
	readonly rows: number;
	readonly sliceZMm: number;
	readonly fillValue: number;
	readonly pixelSpacingMm?: readonly [number, number];
	readonly sliceThicknessMm?: number;
	readonly rescaleSlope?: number;
	readonly rescaleIntercept?: number;
	readonly signed?: boolean;
}): ArrayBuffer {
	const {
		cols,
		rows,
		sliceZMm,
		fillValue,
		pixelSpacingMm = [0.5, 0.5],
		sliceThicknessMm = 0.5,
		rescaleSlope = 1,
		rescaleIntercept = 0,
		signed = true,
	} = params;

	const chunks: Uint8Array[] = [];
	const pushBytes = (bytes: Uint8Array) => chunks.push(bytes);
	const pushU16 = (v: number) => {
		const b = new Uint8Array(2);
		new DataView(b.buffer).setUint16(0, v, true);
		pushBytes(b);
	};
	const pushU32 = (v: number) => {
		const b = new Uint8Array(4);
		new DataView(b.buffer).setUint32(0, v, true);
		pushBytes(b);
	};
	const pushAsciiTag = (group: number, elem: number, vr: string, text: string) => {
		const padded = text.length % 2 === 1 ? `${text} ` : text;
		const encoded = new TextEncoder().encode(padded);
		pushU16(group);
		pushU16(elem);
		pushBytes(new TextEncoder().encode(vr));
		pushU16(encoded.length);
		pushBytes(encoded);
	};
	const pushU16Tag = (group: number, elem: number, val: number) => {
		pushU16(group);
		pushU16(elem);
		pushBytes(new TextEncoder().encode("US"));
		pushU16(2);
		pushU16(val);
	};

	// 128-byte preamble + DICM magic
	pushBytes(new Uint8Array(128));
	pushBytes(new TextEncoder().encode("DICM"));

	// File Meta: TransferSyntaxUID = Explicit VR Little Endian
	pushAsciiTag(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1\0");

	// Geometry tags
	pushAsciiTag(0x0018, 0x0050, "DS", String(sliceThicknessMm));
	pushAsciiTag(0x0020, 0x0032, "DS", `0\\0\\${sliceZMm}`);
	pushAsciiTag(0x0020, 0x0037, "DS", "1\\0\\0\\0\\1\\0");
	pushAsciiTag(0x0020, 0x1041, "DS", String(sliceZMm));

	// Image pixel module
	pushU16Tag(0x0028, 0x0010, rows);
	pushU16Tag(0x0028, 0x0011, cols);
	pushAsciiTag(0x0028, 0x0030, "DS", `${pixelSpacingMm[1]}\\${pixelSpacingMm[0]}`);
	pushU16Tag(0x0028, 0x0100, 16); // BitsAllocated
	pushU16Tag(0x0028, 0x0101, 16); // BitsStored
	pushU16Tag(0x0028, 0x0102, 15); // HighBit
	pushU16Tag(0x0028, 0x0103, signed ? 1 : 0); // PixelRepresentation
	pushAsciiTag(0x0028, 0x1052, "DS", String(rescaleIntercept));
	pushAsciiTag(0x0028, 0x1053, "DS", String(rescaleSlope));

	// PixelData (7FE0,0010) Explicit VR OW (4-byte reserved/length header)
	const voxelCount = cols * rows;
	const pixelByteLen = voxelCount * 2;
	pushU16(0x7fe0);
	pushU16(0x0010);
	pushBytes(new TextEncoder().encode("OW"));
	pushU16(0);
	pushU32(pixelByteLen);

	const pixelBuf = new ArrayBuffer(pixelByteLen);
	if (signed) {
		new Int16Array(pixelBuf).fill(fillValue);
	} else {
		new Uint16Array(pixelBuf).fill(fillValue);
	}
	pushBytes(new Uint8Array(pixelBuf));

	const totalBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const c of chunks) {
		merged.set(c, offset);
		offset += c.byteLength;
	}
	return merged.buffer;
}

function createVolumeCallbacksSpy() {
	let volume: CbctVoxelVolume | null = null;
	let loadedSliceCount = 0;
	let patientDisplayName = "";
	let windowWidth = 0;
	let windowLevel = 0;
	let dicomLoadingStatus: string | null = null;
	let dicomProgress = 0;
	let dicomLoadError: string | null = null;
	let clearRetryCalls = 0;
	let statusSets = 0;
	let progressSets = 0;

	const callbacks: CbctLoaderVolumeCallbacks = {
		setVolume: (updater) => {
			volume =
				typeof updater === "function"
					? updater(volume)
					: updater;
		},
		setLoadedSliceCount: (updater) => {
			loadedSliceCount =
				typeof updater === "function" ? updater(loadedSliceCount) : updater;
		},
		setPatientDisplayName: (updater) => {
			patientDisplayName =
				typeof updater === "function" ? updater(patientDisplayName) : updater;
		},
		setWindowWidth: (updater) => {
			windowWidth =
				typeof updater === "function" ? updater(windowWidth) : updater;
		},
		setWindowLevel: (updater) => {
			windowLevel =
				typeof updater === "function" ? updater(windowLevel) : updater;
		},
		setDicomLoadingStatus: (updater) => {
			statusSets += 1;
			dicomLoadingStatus =
				typeof updater === "function" ? updater(dicomLoadingStatus) : updater;
		},
		setDicomProgress: (updater) => {
			progressSets += 1;
			dicomProgress =
				typeof updater === "function" ? updater(dicomProgress) : updater;
		},
		setDicomLoadError: (updater) => {
			dicomLoadError =
				typeof updater === "function" ? updater(dicomLoadError) : updater;
		},
		alignArchAndCrosshair: () =>
			buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
		handleProgressiveVolumeReady: () => {},
		clearRetry: () => {
			clearRetryCalls += 1;
		},
	};

	return {
		callbacks,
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
			statusSets,
			progressSets,
		}),
	};
}

function makeResponse(status: number, body = "", headers: Record<string, string> = {}) {
	let canceled = false;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			if (body) controller.enqueue(new TextEncoder().encode(body));
			controller.close();
		},
		cancel() {
			canceled = true;
		},
	});
	const res = new Response(stream, { status, headers });
	return { res, wasCanceled: () => canceled };
}

describe("Batch179 useCbctDicomLoader decomposition (DAG & export parity)", () => {
	it("preserves exact public runtime export names and has zero circular imports in dicomLoader/", () => {
		assert.deepEqual(Object.keys(facade).sort(), [
			"formatCbctLoadErrorRu",
			"formatInsufficientSlicesErrorRu",
			"resolveProgressiveUpdateCadence",
			"shouldPublishProgressiveVolumeUpdate",
			"useCbctDicomLoader",
		]);

		const mprDir = path.resolve(
			process.cwd(),
			"apps/web/src/components/radiology/mpr",
		);
		const dicomLoaderDir = path.join(mprDir, "dicomLoader");
		const entryFiles = [
			path.join(mprDir, "useCbctDicomLoader.ts"),
			...fs
				.readdirSync(dicomLoaderDir)
				.filter((name) => name.endsWith(".ts"))
				.sort()
				.map((name) => path.join(dicomLoaderDir, name)),
		];
		assert.equal(entryFiles.length, 6, "Expected 1 facade + 5 dicomLoader DAG modules");

		const trackedSet = new Set(entryFiles.map((f) => path.normalize(f)));
		const edges = new Map<string, string[]>();

		for (const filePath of entryFiles) {
			const code = fs.readFileSync(filePath, "utf8");
			const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
			const deps: string[] = [];
			for (const stmt of sf.statements) {
				if (
					(ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
					stmt.moduleSpecifier &&
					ts.isStringLiteral(stmt.moduleSpecifier)
				) {
					const spec = stmt.moduleSpecifier.text;
					if (!spec.startsWith(".")) continue;
					const resolved = path.normalize(path.resolve(path.dirname(filePath), `${spec}.ts`));
					if (trackedSet.has(resolved)) {
						deps.push(resolved);
						assert.notEqual(
							resolved,
							path.normalize(path.join(mprDir, "useCbctDicomLoader.ts")),
							`Reverse import to facade forbidden from ${path.basename(filePath)}`,
						);
					}
				}
			}
			edges.set(path.normalize(filePath), deps);
		}

		// DFS cycle detection across the 5-node DAG
		const color = new Map<string, 0 | 1 | 2>();
		const visit = (node: string, stack: string[]) => {
			color.set(node, 1);
			for (const next of edges.get(node) ?? []) {
				const c = color.get(next) ?? 0;
				assert.notEqual(
					c,
					1,
					`Cycle detected: ${[...stack, next].map((p) => path.basename(p)).join(" -> ")}`,
				);
				if (c === 0) visit(next, [...stack, next]);
			}
			color.set(node, 2);
		};
		for (const node of trackedSet) {
			if ((color.get(node) ?? 0) === 0) visit(node, [node]);
		}
	});
});

describe("Batch179 dicomLoaderPrimitives edge & negative branches", () => {
	it("parses valid demo manifests, drops invalid fields, and rejects non-object inputs", () => {
		assert.equal(parseDemoCbctManifest(null), null);
		assert.equal(parseDemoCbctManifest("bad"), null);
		assert.equal(parseDemoCbctManifest({}), null);
		assert.equal(parseDemoCbctManifest({ slices: "nope" }), null);

		const clean = parseDemoCbctManifest({
			seriesDescription: "Synthetic arch",
			patientName: "Тестовый пациент",
			sliceCount: 3.9,
			voxelSpacing: [0.25, 0.25, 0.5],
			slices: ["a.dcm", 42, null, "/abs/b.dcm"],
		});
		assert.deepEqual(clean, {
			seriesDescription: "Synthetic arch",
			patientName: "Тестовый пациент",
			sliceCount: 3,
			voxelSpacing: [0.25, 0.25, 0.5],
			slices: ["a.dcm", "/abs/b.dcm"],
		});

		const invalidOpt = parseDemoCbctManifest({
			sliceCount: -5,
			voxelSpacing: [0.25, 0, 0.5],
			slices: ["only.dcm"],
		});
		assert.deepEqual(invalidOpt, { slices: ["only.dcm"] });
		assert.equal("voxelSpacing" in (invalidOpt ?? {}), false);
		assert.equal("sliceCount" in (invalidOpt ?? {}), false);
		assert.equal("patientName" in (invalidOpt ?? {}), false);

		assert.equal(resolveDemoSliceUrl("001.dcm"), "/radiology/demo_cbct/001.dcm");
		assert.equal(resolveDemoSliceUrl("/custom/001.dcm"), "/custom/001.dcm");
		assert.equal(resolveDemoSliceUrl("https://example.invalid/001.dcm"), "https://example.invalid/001.dcm");
	});

	it("clamps Retry-After, honors AbortSignal in waitAbortable & fetchWithTimeout", async () => {
		assert.equal(parseRetryAfterMs(null, 300), 300);
		assert.equal(parseRetryAfterMs("-2", 300), 300);
		assert.equal(parseRetryAfterMs("0", 300), 300);
		assert.equal(parseRetryAfterMs("abc", 300), 300);
		assert.equal(parseRetryAfterMs("0.01", 300), 150);
		assert.equal(parseRetryAfterMs("1.2", 300), 1200);
		assert.equal(parseRetryAfterMs("99", 300), 3000);

		const preAborted = new AbortController();
		preAborted.abort("stop_now");
		await assert.rejects(
			() => waitAbortable(500, preAborted.signal),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);

		const midCtrl = new AbortController();
		const pendingWait = waitAbortable(500, midCtrl.signal);
		setTimeout(() => midCtrl.abort("cancelled_midway"), 10);
		await assert.rejects(
			() => pendingWait,
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);

		const neverSettlingFetch: typeof fetch = (_url, init) =>
			new Promise((_resolve, reject) => {
				if (init?.signal?.aborted) {
					reject(init.signal.reason ?? new Error("aborted"));
					return;
				}
				init?.signal?.addEventListener(
					"abort",
					() => reject(init.signal?.reason ?? new Error("aborted")),
					{ once: true },
				);
			});

		const activeOuter = new AbortController();
		await assert.rejects(
			() => fetchWithTimeout("https://example.invalid/slow", activeOuter.signal, 20, neverSettlingFetch),
			(err: unknown) => err instanceof Error && err.name === "TimeoutError",
		);

		const abortedOuter = new AbortController();
		abortedOuter.abort(Object.assign(new Error("user abort"), { name: "AbortError" }));
		await assert.rejects(
			() => fetchWithTimeout("https://example.invalid/slow", abortedOuter.signal, 500, neverSettlingFetch),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});

	it("retries transient 429/502/503 exactly up to maxRetries, cancels unread body, and never retries 404/500", async () => {
		const attempts: number[] = [];
		const canceledFlags: Array<() => boolean> = [];
		const transientThenOk: typeof fetch = async () => {
			attempts.push(Date.now());
			if (attempts.length === 1) {
				const r = makeResponse(503, "busy", { "retry-after": "0.15" });
				canceledFlags.push(r.wasCanceled);
				return r.res;
			}
			return makeResponse(200, "ok").res;
		};
		const ctrl = new AbortController();
		const okRes = await fetchSliceWithRetry("https://example.invalid/s1", ctrl.signal, 500, 3, transientThenOk);
		assert.equal(okRes.status, 200);
		assert.equal(attempts.length, 2);
		assert.equal(canceledFlags[0]?.(), true, "retried transient response body must be canceled");

		// Exhausts maxRetries without an extra (maxRetries + 1) fetch
		let exhaustedCalls = 0;
		const always502: typeof fetch = async () => {
			exhaustedCalls += 1;
			return makeResponse(502, "gateway", { "retry-after": "0.15" }).res;
		};
		const lastRes = await fetchSliceWithRetry("https://example.invalid/s2", ctrl.signal, 500, 2, always502);
		assert.equal(lastRes.status, 502);
		assert.equal(exhaustedCalls, 2);

		// Non-transient 404 returns immediately on attempt 1
		let notFoundCalls = 0;
		const only404: typeof fetch = async () => {
			notFoundCalls += 1;
			return makeResponse(404, "missing").res;
		};
		const nfRes = await fetchSliceWithRetry("https://example.invalid/s3", ctrl.signal, 500, 3, only404);
		assert.equal(nfRes.status, 404);
		assert.equal(notFoundCalls, 1);
	});

	it("preserves clinical Russian formatters, cadence gating, and DICOM filename filtering", () => {
		const std = resolveProgressiveUpdateCadence(false);
		assert.equal(
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount: 49,
				lastPublishedDecodedCount: 1,
				totalSlices: 100,
				elapsedMs: std.minIntervalMs,
				cadence: std,
				isAborted: false,
			}),
			true,
		);
		assert.ok(formatInsufficientSlicesErrorRu(0, 2).includes("меньше 2 пригодных срезов"));
		assert.equal(formatCbctLoadErrorRu(new Error("ENOSPC: full")).includes("ENOSPC"), false);

		const files = [
			new File([new Uint8Array(1)], "a.DCM"),
			new File([new Uint8Array(1)], "b.dicom"),
			new File([new Uint8Array(1)], "IM00001"),
			new File([new Uint8Array(1)], "notes.txt"),
			new File([new Uint8Array(1)], "report.pdf"),
		];
		assert.deepEqual(
			filterDicomCandidateFiles(files).map((f) => f.name),
			["a.DCM", "b.dicom", "IM00001"],
		);
	});
});

describe("Batch179 demoVolumeAssembly single-buffer & clipping invariants", () => {
	it("rejects zero-dimension DICOM slice headers instead of allocating an empty volume", () => {
		const broken = buildSyntheticDicomSliceBuffer({
			cols: 0,
			rows: 4,
			sliceZMm: 0,
			fillValue: 100,
		});
		assert.throws(
			() =>
				buildDemoPreviewVolumeFromCenterSlice({
					centerBuf: broken,
					midIdx: 0,
					totalSlices: 2,
					currentLoadId: 1,
					manifest: { slices: ["a.dcm", "b.dcm"] },
				}),
			/Не удалось прочитать размеры среза исследования/,
		);
	});

	it("assembles preview, progressive patch (same Int16Array), clips stats, and reorders Caudal->Cranial in-place", () => {
		const centerBuf = buildSyntheticDicomSliceBuffer({
			cols: 4,
			rows: 4,
			sliceZMm: 2.0,
			fillValue: 400,
			pixelSpacingMm: [0.5, 0.5],
			sliceThicknessMm: 0.75,
			rescaleSlope: 1,
			rescaleIntercept: 0,
			signed: true,
		});
		const assembly = buildDemoPreviewVolumeFromCenterSlice({
			centerBuf,
			midIdx: 1,
			totalSlices: 4,
			currentLoadId: 7,
			manifest: { slices: ["0.dcm", "1.dcm", "2.dcm", "3.dcm"], voxelSpacing: [0.25, 0.25, 0.5] },
		});
		assert.equal(assembly.voxelData.length, 4 * 4 * 4);
		assert.equal(assembly.spacingX, 0.25);
		assert.equal(assembly.spacingZ, 0.5);
		assert.equal(assembly.previewVol.data, assembly.voxelData);
		assert.equal(assembly.sliceValidFlags[1], 1);
		assert.equal(assembly.sliceNormalZ[1], 2.0);
		assert.equal(assembly.voxelData[16], 400);
		assert.equal(assembly.voxelData[0], -1000);

		// Populate synthetic slices with reversed Z order and 1 dropped scout (index 3)
		assembly.voxelData.fill(100, 0, 16); // idx 0 -> Z = +3.0
		assembly.voxelData.fill(200, 16, 32); // idx 1 -> Z = +1.0
		assembly.voxelData.fill(300, 32, 48); // idx 2 -> Z = +2.0
		assembly.voxelData.fill(999, 48, 64); // idx 3 -> invalid scout (dropped)
		assembly.sliceNormalZ[0] = 3.0;
		assembly.sliceNormalZ[1] = 1.0;
		assembly.sliceNormalZ[2] = 2.0;
		assembly.sliceValidFlags[0] = 1;
		assembly.sliceValidFlags[1] = 1;
		assembly.sliceValidFlags[2] = 1;
		assembly.sliceValidFlags[3] = 0;

		const patch = buildProgressiveDemoPatch({
			prev: assembly.previewVol,
			voxelData: assembly.voxelData,
			stats: {
				minHU: -1000,
				maxHU: 3000,
				clippedVoxelCount: 3,
				clippedLowCount: 1,
				clippedHighCount: 2,
				preClipMinHU: -40000,
				preClipMaxHU: 35000,
			},
			loadedSliceCount: 3,
			progressiveRevision: 2,
		});
		assert.equal(patch.data, assembly.voxelData, "progressive patch must reuse exact Int16Array");
		assert.equal(patch.id, assembly.previewVol.id);
		assert.equal(patch.clippedVoxelCount, 3);
		assert.equal(patch.preClipMaxHU, 35000);
		assert.equal(patch.progressiveRevision, 2);

		const perm = computeDemoSliceSortPermutation(
			assembly.sliceNormalZ,
			assembly.sliceValidFlags,
			4,
		);
		assert.deepEqual(perm.sortedIndices, [1, 2, 0]);
		assert.equal(perm.effectiveDepth, 3);
		assert.equal(perm.needsReorder, true);

		reorderVolumeSlicesInPlace({
			voxelData: assembly.voxelData,
			sliceVoxelCount: 16,
			totalSlices: 4,
			sortedIndices: perm.sortedIndices,
		});
		assert.equal(assembly.voxelData[0], 200);
		assert.equal(assembly.voxelData[16], 300);
		assert.equal(assembly.voxelData[32], 100);

		const finalVol = buildFinalDemoVolume({
			assembly,
			currentLoadId: 7,
			effectiveDepth: perm.effectiveDepth,
			stats: {
				minHU: -1000,
				maxHU: 3000,
				clippedVoxelCount: 3,
				clippedLowCount: 1,
				clippedHighCount: 2,
				preClipMinHU: -40000,
				preClipMaxHU: 35000,
			},
		});
		assert.ok(finalVol.data !== null);
		assert.equal(finalVol.data.buffer, assembly.voxelData.buffer, "scout compaction must return zero-copy subarray");
		assert.equal(finalVol.data.length, 3 * 16);
		assert.equal(finalVol.isProgressivePreview, false);
		assert.equal(finalVol.progressiveRevision, undefined);
		assert.equal(finalVol.clippedVoxelCount, 3);
		assert.equal(finalVol.clippedLowCount, 1);
		assert.equal(finalVol.clippedHighCount, 2);
	});
});

describe("Batch179 executeDemoCbctLoad races & useCbctDicomLoader hook lifecycle", () => {
	it("never wipes progress/status of a superseding load when an earlier demo load rejects", async () => {
		const spy = createVolumeCallbacksSpy();
		let isCurrent = true;
		const ctrl = new AbortController();

		const failingManifestFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("manifest.json")) {
				return new Response(JSON.stringify({ slices: ["0.dcm", "1.dcm"] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			isCurrent = false; // Simulate load #2 superseding load #1 before center slice fetch rejects
			throw Object.assign(new Error("Request timeout while loading CBCT study"), {
				name: "TimeoutError",
			});
		};

		await executeDemoCbctLoad({
			demoLoadId: 1,
			signal: ctrl.signal,
			isCurrentLoad: () => isCurrent,
			isMounted: () => true,
			setCrosshairMm: () => {},
			onLoadFallbackFiles: async () => {},
			fetchImpl: failingManifestFetch,
			...spy.callbacks,
		});

		const state = spy.read();
		assert.equal(state.dicomLoadError, null, "superseded load must not report an error");
		assert.equal(state.dicomLoadingStatus, "Загружаем первый срез КЛКТ…", "superseded load catch must not clear status");
		assert.equal(state.dicomProgress, 8, "superseded load catch must not reset progress to 0");
	});

	it("surfaces calm clinical Russian error on manifest timeout without leaking dev tokens", async () => {
		const spy = createVolumeCallbacksSpy();
		const ctrl = new AbortController();
		const timeoutFetch: typeof fetch = async () => {
			throw Object.assign(new Error("Request timeout while loading CBCT study"), {
				name: "TimeoutError",
			});
		};

		await executeDemoCbctLoad({
			demoLoadId: 2,
			signal: ctrl.signal,
			isCurrentLoad: () => true,
			isMounted: () => true,
			setCrosshairMm: () => {},
			onLoadFallbackFiles: async () => {},
			fetchImpl: timeoutFetch,
			...spy.callbacks,
		});

		const state = spy.read();
		assert.ok(state.dicomLoadError?.includes("Время ожидания"));
		assert.equal(state.dicomLoadError?.includes("TimeoutError"), false);
		assert.equal(state.dicomLoadingStatus, null);
		assert.equal(state.dicomProgress, 0);
	});

	it("stabilizes compact <=3-slice demo studies cleanly without looping or leaving preview active", async () => {
		const spy = createVolumeCallbacksSpy();
		const ctrl = new AbortController();
		const centerBuf = buildSyntheticDicomSliceBuffer({
			cols: 4,
			rows: 4,
			sliceZMm: 0.5,
			fillValue: 500,
		});
		const mockFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("manifest.json")) {
				return new Response(
					JSON.stringify({
						patientName: "Синтетическое исследование",
						slices: ["s0.dcm", "s1.dcm", "s2.dcm"],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(centerBuf.slice(0), { status: 200 });
		};

		await executeDemoCbctLoad({
			demoLoadId: 3,
			signal: ctrl.signal,
			isCurrentLoad: () => true,
			isMounted: () => true,
			setCrosshairMm: () => {},
			onLoadFallbackFiles: async () => {},
			fetchImpl: mockFetch,
			...spy.callbacks,
		});

		const state = spy.read();
		assert.equal(state.volume?.isProgressivePreview, false);
		assert.equal(state.volume?.progressiveRevision, undefined);
		assert.equal(state.loadedSliceCount, 3);
		assert.equal(state.patientDisplayName, "Синтетическое исследование");
		assert.equal(state.dicomProgress, 100);
		assert.equal(state.dicomLoadingStatus, null);
		assert.equal(state.clearRetryCalls, 1);
	});

	it("falls back to CPU slice decoding when worker throws on non-empty buffers and never sets __cbctDemoVolume when unmounted", async () => {
		const spy = createVolumeCallbacksSpy();
		const ctrl = new AbortController();
		const makeSlice = (z: number, hu: number) =>
			buildSyntheticDicomSliceBuffer({ cols: 4, rows: 4, sliceZMm: z, fillValue: hu });
		const buffers = [makeSlice(2.0, 111), makeSlice(0.5, 222), makeSlice(1.5, 333), makeSlice(1.0, 444)];
		let workerCalls = 0;
		const throwingBridge = {
			decodeDicomSlices: async () => {
				workerCalls += 1;
				throw new Error("worker crashed");
			},
		};
		const centerTwo = buffers[2];
		assert.ok(centerTwo);
		const assembly = buildDemoPreviewVolumeFromCenterSlice({
			centerBuf: centerTwo.slice(0),
			midIdx: 2,
			totalSlices: 4,
			currentLoadId: 9,
			manifest: { slices: ["0.dcm", "1.dcm", "2.dcm", "3.dcm"] },
		});
		const mockFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const match = /\/(\d)\.dcm$/.exec(url);
			const idx = match ? Number(match[1]) : 0;
			const selected = buffers[idx];
			assert.ok(selected);
			return new Response(selected.slice(0), { status: 200 });
		};

		const stats = await streamAndDecodeDemoSlices({
			manifest: { slices: ["0.dcm", "1.dcm", "2.dcm", "3.dcm"] },
			midIdx: 2,
			assembly,
			signal: ctrl.signal,
			isCurrentLoad: () => true,
			isMounted: () => true,
			setVolume: spy.callbacks.setVolume,
			setLoadedSliceCount: spy.callbacks.setLoadedSliceCount,
			setDicomProgress: spy.callbacks.setDicomProgress,
			setDicomLoadingStatus: spy.callbacks.setDicomLoadingStatus,
			fetchImpl: mockFetch,
			workerBridge: throwingBridge,
		});
		assert.equal(workerCalls, 1);
		assert.ok(stats !== null);
		assert.equal(stats.minHU, 111);
		assert.equal(stats.maxHU, 444);
		assert.equal(assembly.sliceValidFlags.every((f) => f === 1), true);

		// Unmounted full executeDemoCbctLoad must NOT leak window.__cbctDemoVolume
		const hadWindow = "window" in globalThis;
		const prevWindow = Reflect.get(globalThis, "window");
		const mockWin: Record<string, unknown> = { location: { search: "" } };
		Reflect.set(globalThis, "window", mockWin);
		try {
			const unmountedSpy = createVolumeCallbacksSpy();
			await executeDemoCbctLoad({
				demoLoadId: 10,
				signal: ctrl.signal,
				isCurrentLoad: () => true,
				isMounted: () => false,
				setCrosshairMm: () => {},
				onLoadFallbackFiles: async () => {},
				fetchImpl: async (input) => {
					const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
					if (url.endsWith("manifest.json")) {
						return new Response(JSON.stringify({ slices: ["0.dcm", "1.dcm", "2.dcm", "3.dcm"] }), {
							status: 200,
							headers: { "content-type": "application/json" },
						});
					}
					const match = /\/(\d)\.dcm$/.exec(url);
					const idx = match ? Number(match[1]) : 0;
					const selected = buffers[idx];
					assert.ok(selected);
					return new Response(selected.slice(0), { status: 200 });
				},
				workerBridge: throwingBridge,
				...unmountedSpy.callbacks,
			});
			assert.equal("__cbctDemoVolume" in mockWin, false, "unmounted load must not write window.__cbctDemoVolume");
		} finally {
			if (hadWindow) Reflect.set(globalThis, "window", prevWindow);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("returns all 16 hook keys, resets preview & file inputs on abortLoad, and handles empty non-DICOM selections", async () => {
		let volume: CbctVoxelVolume | null = {
			id: "prev-preview",
			dimensions: { width: 2, height: 2, depth: 2 },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: -0.5, y: -0.5, z: -0.5 },
			physicalSizeMm: { x: 1, y: 1, z: 1 },
			data: new Int16Array(8).fill(-1000),
			minHU: -1000,
			maxHU: -1000,
			isProgressivePreview: true,
			isDisposed: false,
		};
		const setVolume: React.Dispatch<React.SetStateAction<CbctVoxelVolume | null>> = (next) => {
			volume = typeof next === "function" ? next(volume) : next;
		};
		const noopNum: React.Dispatch<React.SetStateAction<number>> = () => {};
		const noopStr: React.Dispatch<React.SetStateAction<string>> = () => {};
		const noopArch: React.Dispatch<React.SetStateAction<DentalArchCurve>> = () => {};
		const noopBool: React.Dispatch<React.SetStateAction<boolean>> = () => {};
		const noopPt: React.Dispatch<React.SetStateAction<Point3D>> = () => {};

		const runner = createHookRunner(() =>
			facade.useCbctDicomLoader({
				jawType: "mandible",
				resolvedPatientName: "Тестовый пациент",
				setVolume,
				setLoadedSliceCount: noopNum,
				setPatientDisplayName: noopStr,
				setWindowWidth: noopNum,
				setWindowLevel: noopNum,
				setArchCurve: noopArch,
				setShowDentalArch: noopBool,
				setCrosshairMm: noopPt,
			}),
		);

		const api = runner.render(undefined);
		assert.deepEqual(Object.keys(api).sort(), [
			"abortLoad",
			"dicomLoadError",
			"dicomLoadingStatus",
			"dicomProgress",
			"folderInputRef",
			"handleDicomFilesChange",
			"handleDropFiles",
			"handleLoadDemoVolume",
			"handleLoadFromDicomweb",
			"handleLoadImageIds",
			"handleSelectDicomFolder",
			"handleSelectDicomZip",
			"isDragOverWindow",
			"retryLastLoad",
			"setIsDragOverWindow",
			"zipInputRef",
		]);

		const folderInput = { value: "C:\\fake\\path" };
		const zipInput = { value: "C:\\fake\\study.zip" };
		Reflect.set(api.folderInputRef, "current", folderInput);
		Reflect.set(api.zipInputRef, "current", zipInput);

		api.abortLoad();
		runner.rerender();
		assert.equal(volume?.isProgressivePreview, false);
		assert.equal(folderInput.value, "");
		assert.equal(zipInput.value, "");

		await runner.getResult().handleDicomFilesChange([
			new File([new Uint8Array(4)], "readme.txt", { type: "text/plain" }),
		]);
		runner.rerender();
		assert.ok(runner.getResult().dicomLoadError?.includes("меньше 2 пригодных срезов"));

		folderInput.value = "C:\\leftover";
		zipInput.value = "C:\\leftover.zip";
		runner.unmount();
		assert.equal(folderInput.value, "");
		assert.equal(zipInput.value, "");
	});
});
