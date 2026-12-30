/**
 * batch217CbctTools3DActionsDecomposerAndNiiGz6G.test.tsx — Strict 6G test suite for:
 * 1. `cbctTools3DActions.ts` decomposition into 6 acyclic DAG modules under `tools3dActions/`
 *    (100% export parity + exact reference identity + single shared journal ring state).
 * 2. Async streaming `.nii.gz` comparison via `runCompareVolumeBufferAsync` (real `gzipSync`,
 *    shifted/rotated volume registration, AbortSignal cancellation, race preemption, gzip-bomb cap,
 *    truncated/corrupt gzip, giant-dims `.nii`, and honest clinical Russian errors).
 * 3. `CbctTools3DMenu` SSR verification (`accept=".nii,.nii.gz"`, `.nii или .nii.gz`, 0 disabled, 0 jargon).
 *
 * All buffers are 100% synthetic (152-ФЗ clean, <= 1 MB RAM, <= 10s).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { NIFTI1_DATATYPE_INT16, NIFTI1_HEADER_SIZE, NIFTI1_VOX_OFFSET } from "../components/radiology/mpr/cbctNiftiIo";
import { CbctTools3DMenu } from "../components/radiology/mpr/CbctTools3DMenu";
import * as facade from "../components/radiology/mpr/cbctTools3DActions";
import {
	clearCbct3DDiagnosticJournal,
	getCbct3DDiagnosticJournalSnapshot,
	runBoneStlExport,
	runCompareVolumeBuffer,
	runCompareVolumeBufferAsync,
	runNiftiVolumeExport,
} from "../components/radiology/mpr/cbctTools3DActions";

function makeSyntheticSphereVolume(
	id: string,
	shift = { x: 0, y: 0, z: 0 },
): CbctVoxelVolume {
	const width = 24;
	const height = 24;
	const depth = 16;
	const spacingMm = { x: 0.6, y: 0.6, z: 0.6 };
	const originMm = { x: -7.2, y: -7.2, z: -4.8 };
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;

	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				const d = Math.hypot(wx - shift.x, wy - shift.y, wz - shift.z);
				const v = d <= 4.0 ? 950 : -900;
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}

	return {
		id,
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
		isCalibrated: true,
		isDisposed: false,
	};
}

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const out = new Uint8Array(bytes.byteLength);
	out.set(bytes);
	return out.buffer;
}

function makeGiantDimsNiftiHeader(): ArrayBuffer {
	const buf = new ArrayBuffer(NIFTI1_VOX_OFFSET);
	const view = new DataView(buf);
	view.setInt32(0, NIFTI1_HEADER_SIZE, true);
	view.setInt16(40, 3, true);
	view.setInt16(42, 30000, true);
	view.setInt16(44, 30000, true);
	view.setInt16(46, 30000, true);
	view.setInt16(70, NIFTI1_DATATYPE_INT16, true);
	view.setInt16(72, 16, true);
	view.setFloat32(80, 0.5, true);
	view.setFloat32(84, 0.5, true);
	view.setFloat32(88, 0.5, true);
	view.setFloat32(108, NIFTI1_VOX_OFFSET, true);
	view.setFloat32(112, 1, true);
	view.setFloat32(116, 0, true);
	const magic = "n+1\0";
	for (let i = 0; i < 4; i++) {
		view.setUint8(344 + i, magic.charCodeAt(i));
	}
	return buf;
}

describe("Batch217: cbctTools3DActions facade parity & DAG integrity", () => {
	it("preserves 100% of public runtime exports without leaking internal helpers", () => {
		const expectedExports = [
			"DEFAULT_MANDIBLE_TARGET_VOXELS",
			"MAX_COMPARE_VOLUME_BYTES",
			"MAX_CROSSHAIR_SNAPSHOT_ENTRIES",
			"MAX_PERF_SAMPLES_PER_METRIC",
			"SYSTEM_SLEEP_MONOTONIC_GAP_MS",
			"buildAnonymizedCbctProblemReport",
			"buildCbctGeometrySnapshot",
			"clearCbct3DDiagnosticJournal",
			"downloadCbctBinaryArtifact",
			"formatBytesRu",
			"getCbct3DDiagnosticJournalSnapshot",
			"getCbctCrosshairSnapshot",
			"getCbctPerformanceSnapshot",
			"getEffectiveCrosshairMm",
			"getVolumeCenterMm",
			"publishCbctCrosshairSnapshot",
			"recordCbct3DDiagnosticEntry",
			"recordCbctPerfTiming",
			"resetCbctPerformanceMetrics",
			"resolveStudyDentineHu",
			"runAutoContrastPreset",
			"runBoneStlExport",
			"runCompareVolumeBuffer",
			"runCompareVolumeBufferAsync",
			"runCompareVolumesCheck",
			"runFullArchToothMapCheck",
			"runHeadMidlineCheck",
			"runMandibleDraftIsolation",
			"runNiftiVolumeExport",
			"runScanMeshImport",
			"runTmjCondyleCheck",
			"runToothAxisCheck",
			"scrubCbctProblemReportText",
			"serializeCbctProblemReportJsonl",
			"setCbctActiveSeriesCount",
			"verifyCbctVolumeGeometryMatch",
		].sort();

		assert.deepEqual(Object.keys(facade).sort(), expectedExports);
	});

	it("matches exact runtime references between facade and all 6 DAG leaf modules", async () => {
		const diag = await import("../components/radiology/mpr/tools3dActions/diagnosticsAndPerf");
		const geom = await import("../components/radiology/mpr/tools3dActions/tools3dGeometryAndFormat");
		const bone = await import("../components/radiology/mpr/tools3dActions/boneExportAndScanActions");
		const tooth = await import("../components/radiology/mpr/tools3dActions/toothAndTmjAnalysis");
		const mand = await import("../components/radiology/mpr/tools3dActions/mandibleDraftIsolation");
		const cmp = await import("../components/radiology/mpr/tools3dActions/compareVolumePipeline");

		assert.equal(facade.MAX_PERF_SAMPLES_PER_METRIC, diag.MAX_PERF_SAMPLES_PER_METRIC);
		assert.equal(facade.SYSTEM_SLEEP_MONOTONIC_GAP_MS, diag.SYSTEM_SLEEP_MONOTONIC_GAP_MS);
		assert.equal(facade.scrubCbctProblemReportText, diag.scrubCbctProblemReportText);
		assert.equal(facade.recordCbctPerfTiming, diag.recordCbctPerfTiming);
		assert.equal(facade.setCbctActiveSeriesCount, diag.setCbctActiveSeriesCount);
		assert.equal(facade.getCbctPerformanceSnapshot, diag.getCbctPerformanceSnapshot);
		assert.equal(facade.resetCbctPerformanceMetrics, diag.resetCbctPerformanceMetrics);
		assert.equal(facade.buildAnonymizedCbctProblemReport, diag.buildAnonymizedCbctProblemReport);
		assert.equal(facade.serializeCbctProblemReportJsonl, diag.serializeCbctProblemReportJsonl);
		assert.equal(facade.getCbct3DDiagnosticJournalSnapshot, diag.getCbct3DDiagnosticJournalSnapshot);
		assert.equal(facade.clearCbct3DDiagnosticJournal, diag.clearCbct3DDiagnosticJournal);
		assert.equal(facade.recordCbct3DDiagnosticEntry, diag.recordCbct3DDiagnosticEntry);

		assert.equal(facade.MAX_CROSSHAIR_SNAPSHOT_ENTRIES, geom.MAX_CROSSHAIR_SNAPSHOT_ENTRIES);
		assert.equal(facade.buildCbctGeometrySnapshot, geom.buildCbctGeometrySnapshot);
		assert.equal(facade.verifyCbctVolumeGeometryMatch, geom.verifyCbctVolumeGeometryMatch);
		assert.equal(facade.publishCbctCrosshairSnapshot, geom.publishCbctCrosshairSnapshot);
		assert.equal(facade.getCbctCrosshairSnapshot, geom.getCbctCrosshairSnapshot);
		assert.equal(facade.getVolumeCenterMm, geom.getVolumeCenterMm);
		assert.equal(facade.getEffectiveCrosshairMm, geom.getEffectiveCrosshairMm);
		assert.equal(facade.formatBytesRu, geom.formatBytesRu);
		assert.equal(facade.downloadCbctBinaryArtifact, geom.downloadCbctBinaryArtifact);

		assert.equal(facade.runBoneStlExport, bone.runBoneStlExport);
		assert.equal(facade.runNiftiVolumeExport, bone.runNiftiVolumeExport);
		assert.equal(facade.runHeadMidlineCheck, bone.runHeadMidlineCheck);
		assert.equal(facade.runScanMeshImport, bone.runScanMeshImport);
		assert.equal(facade.runAutoContrastPreset, bone.runAutoContrastPreset);

		assert.equal(facade.resolveStudyDentineHu, tooth.resolveStudyDentineHu);
		assert.equal(facade.runToothAxisCheck, tooth.runToothAxisCheck);
		assert.equal(facade.runFullArchToothMapCheck, tooth.runFullArchToothMapCheck);
		assert.equal(facade.runTmjCondyleCheck, tooth.runTmjCondyleCheck);

		assert.equal(facade.DEFAULT_MANDIBLE_TARGET_VOXELS, mand.DEFAULT_MANDIBLE_TARGET_VOXELS);
		assert.equal(facade.runMandibleDraftIsolation, mand.runMandibleDraftIsolation);

		assert.equal(facade.MAX_COMPARE_VOLUME_BYTES, cmp.MAX_COMPARE_VOLUME_BYTES);
		assert.equal(facade.runCompareVolumesCheck, cmp.runCompareVolumesCheck);
		assert.equal(facade.runCompareVolumeBuffer, cmp.runCompareVolumeBuffer);
		assert.equal(facade.runCompareVolumeBufferAsync, cmp.runCompareVolumeBufferAsync);
	});
});

describe("Batch217: runCompareVolumeBufferAsync streaming .nii.gz & failure matrix", () => {
	it("accepts real gzip-compressed .nii.gz and records shared diagnostic journal entries across modules", async () => {
		clearCbct3DDiagnosticJournal();
		const baseVol = makeSyntheticSphereVolume("b217-base");
		const stl = runBoneStlExport(baseVol, "b217");
		assert.equal(stl.ok, true);

		const exported = runNiftiVolumeExport(baseVol, "b217-followup");
		assert.equal(exported.ok, true);
		if (!exported.ok) return;

		const gzBuf = toOwnedArrayBuffer(gzipSync(new Uint8Array(exported.buffer)));
		assert.ok(gzBuf.byteLength < exported.buffer.byteLength, "Expected gzip to shrink synthetic .nii");

		// Legacy sync API keeps refusing .nii.gz for backward compatibility
		const syncRefusal = runCompareVolumeBuffer(baseVol, gzBuf, "followup.nii.gz");
		assert.equal(syncRefusal.ok, false);
		if (!syncRefusal.ok) assert.equal(syncRefusal.code, "COMPRESSED_UNSUPPORTED");

		// Async API decompresses streaming .nii.gz and registers accurately
		const asyncOk = await runCompareVolumeBufferAsync(baseVol, gzBuf, "followup.nii.gz");
		assert.equal(asyncOk.ok, true, asyncOk.ok ? "" : asyncOk.messageRu);
		if (!asyncOk.ok) return;
		assert.equal(asyncOk.inField, true);
		assert.ok(asyncOk.rmseMm < 0.5, `Expected near-zero RMSE, got ${asyncOk.rmseMm}`);
		assert.equal(asyncOk.overlapPercent, 100, `Expected 100% overlap after B226 float32 eps fix, got ${asyncOk.overlapPercent}`);

		// Exact parity between sync `.nii` and async streaming `.nii.gz` registration outputs
		// (NIfTI float32 header rounding ~1e-7 mm was fixed in Batch226 `1f9a74d5df` via
		// `computeAxisBoundEpsilonMm`, restoring full 100% overlap instead of the legacy ~47% drop.)
		const plainSync = runCompareVolumeBuffer(baseVol, exported.buffer, "followup.nii");
		const plainOk = await runCompareVolumeBufferAsync(baseVol, exported.buffer, "followup.nii");
		assert.equal(plainSync.ok, true, plainSync.ok ? "" : plainSync.messageRu);
		assert.equal(plainOk.ok, true, plainOk.ok ? "" : plainOk.messageRu);
		if (plainSync.ok && plainOk.ok) {
			assert.equal(asyncOk.overlapPercent, plainSync.overlapPercent);
			assert.ok(Math.abs(asyncOk.rmseMm - plainSync.rmseMm) < 1e-6);
			assert.equal(plainOk.inField, true);
			assert.equal(plainOk.overlapPercent, plainSync.overlapPercent);
			assert.ok(Math.abs(plainOk.rmseMm - plainSync.rmseMm) < 1e-6);
		}

		// Verify all Layer 2 modules wrote to the same Layer 1 diagnostic journal ring
		const messages = getCbct3DDiagnosticJournalSnapshot().map((entry) => entry.message);
		assert.ok(messages.some((m) => m.startsWith("stl_export ok")));
		assert.ok(messages.some((m) => m.startsWith("nifti_export ok")));
		assert.ok(messages.filter((m) => m.startsWith("compare_volumes ok")).length >= 2);
	});

	it("registers a shifted second study packed as real .nii.gz", async () => {
		const baseVol = makeSyntheticSphereVolume("b217-shift-base", { x: 0, y: 0, z: 0 });
		const shiftedVol = makeSyntheticSphereVolume("b217-shift-moved", { x: 1.2, y: -0.6, z: 0 });
		const exported = runNiftiVolumeExport(shiftedVol, "shifted");
		assert.equal(exported.ok, true);
		if (!exported.ok) return;

		const gzBuf = toOwnedArrayBuffer(gzipSync(new Uint8Array(exported.buffer)));
		const res = await runCompareVolumeBufferAsync(baseVol, gzBuf, "SHIFTED.NII.GZ");
		assert.equal(res.ok, true, res.ok ? "" : res.messageRu);
		if (!res.ok) return;
		assert.equal(res.inField, true);
		assert.ok(res.rmseMm < 1.0, `Expected RMSE < 1.0 mm on shifted sphere, got ${res.rmseMm}`);
		assert.ok(res.translationMm > 0.5, `Expected non-zero shift recovery, got ${res.translationMm}`);
	});

	it("honors pre-aborted and mid-flight AbortSignal and prevents stale result preemption", async () => {
		const baseVol = makeSyntheticSphereVolume("b217-abort-base");
		const exported = runNiftiVolumeExport(baseVol, "abort-case");
		assert.equal(exported.ok, true);
		if (!exported.ok) return;
		const gzBuf = toOwnedArrayBuffer(gzipSync(new Uint8Array(exported.buffer)));

		// Pre-aborted signal exits cleanly before base validation or decompression
		const preAborted = new AbortController();
		preAborted.abort();
		const preRes = await runCompareVolumeBufferAsync(baseVol, gzBuf, "pre.nii.gz", preAborted.signal);
		assert.equal(preRes.ok, false);
		if (!preRes.ok) {
			assert.equal(preRes.code, "ABORTED");
			assert.ok(preRes.messageRu.includes("отменено"));
		}
		const preEmptyRes = await runCompareVolumeBufferAsync(null, new ArrayBuffer(0), "pre.nii.gz", preAborted.signal);
		assert.equal(preEmptyRes.ok, false);
		if (!preEmptyRes.ok) {
			assert.equal(preEmptyRes.code, "ABORTED");
		}

		// Overlapping slow .nii.gz aborted when fast .nii starts
		const oldCtrl = new AbortController();
		const newCtrl = new AbortController();
		const slowPromise = runCompareVolumeBufferAsync(baseVol, gzBuf, "old.nii.gz", oldCtrl.signal);
		oldCtrl.abort();
		const fastPromise = runCompareVolumeBufferAsync(baseVol, exported.buffer, "new.nii", newCtrl.signal);

		const [slowRes, fastRes] = await Promise.all([slowPromise, fastPromise]);
		assert.equal(slowRes.ok, false);
		if (!slowRes.ok) assert.equal(slowRes.code, "ABORTED");
		assert.equal(fastRes.ok, true);
		if (fastRes.ok) assert.equal(fastRes.inField, true);
	});

	it("rejects gzip bombs, giant-dims .nii, truncated/corrupt gzip, empty, null base, and unsupported extensions with honest Russian copy", async () => {
		const baseVol = makeSyntheticSphereVolume("b217-err-base");
		const forbiddenErrorCopy = /Ошибка выполнения операции|\bNIfTI\b|\bgzip\b|\bUUID\b/i;

		const exported = runNiftiVolumeExport(baseVol, "valid-edge");
		assert.equal(exported.ok, true);
		if (!exported.ok) return;
		const validGz = toOwnedArrayBuffer(gzipSync(new Uint8Array(exported.buffer)));

		// Null base volume
		const noBase = await runCompareVolumeBufferAsync(null, validGz, "a.nii.gz");
		assert.equal(noBase.ok, false);
		if (!noBase.ok) assert.equal(noBase.code, "INVALID_BASE_VOLUME");

		// Empty buffer
		const empty = await runCompareVolumeBufferAsync(baseVol, new ArrayBuffer(0), "empty.nii.gz");
		assert.equal(empty.ok, false);
		if (!empty.ok) assert.equal(empty.code, "EMPTY_FILE");

		// Unsupported formats
		for (const badName of ["notes.txt", "archive.zip", "slice.dcm"]) {
			const badFmt = await runCompareVolumeBufferAsync(baseVol, new ArrayBuffer(64), badName);
			assert.equal(badFmt.ok, false);
			if (!badFmt.ok) {
				assert.equal(badFmt.code, "UNSUPPORTED_FORMAT");
				assert.ok(badFmt.messageRu.includes(".nii.gz"));
				assert.equal(forbiddenErrorCopy.test(badFmt.messageRu), false);
			}
		}

		// Real gzip bomb (64 KB zeros compressed to ~200 bytes) capped at 1024 bytes
		const bombGz = toOwnedArrayBuffer(gzipSync(new Uint8Array(64 * 1024)));
		const bombRes = await runCompareVolumeBufferAsync(baseVol, bombGz, "bomb.nii.gz", undefined, {
			maxDecompressedBytes: 1024,
		});
		assert.equal(bombRes.ok, false);
		if (!bombRes.ok) {
			assert.equal(bombRes.code, "VOXEL_LIMIT_EXCEEDED");
			assert.ok(bombRes.messageRu.includes("слишком большой"));
			assert.equal(forbiddenErrorCopy.test(bombRes.messageRu), false);
		}

		// Non-finite maxDecompressedBytes safely falls back to MAX_COMPARE_VOLUME_BYTES
		const fallbackCapOk = await runCompareVolumeBufferAsync(baseVol, validGz, "safe.nii.gz", undefined, {
			maxDecompressedBytes: Number.POSITIVE_INFINITY,
		});
		assert.equal(fallbackCapOk.ok, true);

		// Giant-dims uncompressed .nii (352 bytes only, zero voxel allocation)
		const giantRes = await runCompareVolumeBufferAsync(baseVol, makeGiantDimsNiftiHeader(), "giant.nii");
		assert.equal(giantRes.ok, false);
		if (!giantRes.ok) {
			assert.equal(giantRes.code, "VOXEL_LIMIT_EXCEEDED");
			assert.equal(forbiddenErrorCopy.test(giantRes.messageRu), false);
		}

		// Truncated gzip stream (valid magic 0x1f 0x8b, broken payload)
		const truncatedGz = toOwnedArrayBuffer(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02]));
		const truncGzRes = await runCompareVolumeBufferAsync(baseVol, truncatedGz, "broken.nii.gz");
		assert.equal(truncGzRes.ok, false);
		if (!truncGzRes.ok) {
			assert.equal(truncGzRes.code, "DECOMPRESS_FAILED");
			assert.ok(truncGzRes.messageRu.includes(".nii.gz"));
			assert.ok(truncGzRes.messageRu.includes("повреждён"));
			assert.equal(forbiddenErrorCopy.test(truncGzRes.messageRu), false);
		}

		// Corrupt .nii.gz without gzip magic (short bytes)
		const shortGarbage = toOwnedArrayBuffer(new Uint8Array([1, 2, 3, 4]));
		const shortRes = await runCompareVolumeBufferAsync(baseVol, shortGarbage, "corrupt.nii.gz");
		assert.equal(shortRes.ok, false);
		if (!shortRes.ok) {
			assert.equal(shortRes.code, "TRUNCATED_HEADER");
			assert.ok(shortRes.messageRu.includes("обрезан"));
			assert.equal(forbiddenErrorCopy.test(shortRes.messageRu), false);
		}

		// Random 400-byte garbage .nii.gz (invalid sizeof_hdr)
		const randomHdr = toOwnedArrayBuffer(new Uint8Array(400).fill(0x5a));
		const randRes = await runCompareVolumeBufferAsync(baseVol, randomHdr, "random.nii.gz");
		assert.equal(randRes.ok, false);
		if (!randRes.ok) {
			assert.equal(randRes.code, "INVALID_HEADER_SIZE");
			assert.equal(forbiddenErrorCopy.test(randRes.messageRu), false);
		}

		// Truncated uncompressed .nii payload
		const truncNii = exported.buffer.slice(0, NIFTI1_VOX_OFFSET + 12);
		const truncNiiRes = await runCompareVolumeBufferAsync(baseVol, truncNii, "short.nii");
		assert.equal(truncNiiRes.ok, false);
		if (!truncNiiRes.ok) {
			assert.equal(truncNiiRes.code, "TRUNCATED_DATA");
			assert.ok(truncNiiRes.messageRu.includes("обрезан"));
		}
	});
});

describe("Batch217: CbctTools3DMenu .nii.gz picker contract", () => {
	it("accepts both .nii and .nii.gz in the compare file input with zero disabled buttons and zero jargon", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctTools3DMenu, {
				volume: makeSyntheticSphereVolume("b217-ui-vol"),
				studyId: "b217-ui",
				initialOpen: true,
			}),
		);
		assert.ok(
			html.includes('accept=".nii,.nii.gz"'),
			"Compare dropzone must accept both .nii and .nii.gz",
		);
		assert.ok(
			html.includes(".nii или .nii.gz"),
			"Menu hint must honestly tell clinicians .nii or .nii.gz is supported",
		);
		assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(html), false);
		for (const rx of [/\bNIfTI\b/i, /\bICP\b/i, /\bgzip\b/i, /\bFOV\b/i, /\bHU\b/, /\bUUID\b/i, /1 клик/i]) {
			assert.equal(rx.test(html), false, `Forbidden jargon ${rx} found in menu markup`);
		}
	});
});
