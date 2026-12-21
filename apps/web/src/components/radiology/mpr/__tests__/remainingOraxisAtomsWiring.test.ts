import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	CbctAirwayVolumeCard,
	evaluateAirwayAnalysisForVolume,
} from "../CbctAirwayVolumeCard";
import {
	hasAlternateCbctVolumeFile,
	loadAlternateCbctVolumeFromFiles,
	type AltVolumeFileLike,
} from "../cbctAltVolumeLoader";
import { serializeVolumeToNifti1, Nifti1IoError } from "../cbctNiftiIo";
import { VolumeMetaNrrdError } from "../cbctMetaNrrdIo";
import { CbctEmptyVolumeDropzone } from "../CbctEmptyVolumeDropzone";
import { CbctNerveSidebarSection } from "../CbctNerveSidebarSection";
import { CephalometricCanvas } from "../../../orthodontics/CephalometricCanvas";

function makeVolume(opts: {
	id?: string;
	width: number;
	height: number;
	depth: number;
	spacing: number;
	fillHu?: number;
}): CbctVoxelVolume {
	const data = new Int16Array(opts.width * opts.height * opts.depth).fill(opts.fillHu ?? 50);
	return {
		id: opts.id ?? "test-airway-vol",
		dimensions: { width: opts.width, height: opts.height, depth: opts.depth },
		spacingMm: { x: opts.spacing, y: opts.spacing, z: opts.spacing },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: {
			x: opts.width * opts.spacing,
			y: opts.height * opts.spacing,
			z: opts.depth * opts.spacing,
		},
		data,
		minHU: opts.fillHu ?? 50,
		maxHU: opts.fillHu ?? 50,
		isCalibrated: true,
		isDisposed: false,
	};
}

function makeFileLike(name: string, bytes: Uint8Array | ArrayBuffer, sizeOverride?: number): AltVolumeFileLike {
	const ab =
		bytes instanceof ArrayBuffer
			? bytes.slice(0)
			: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
	return {
		name,
		size: sizeOverride ?? ab.byteLength,
		arrayBuffer: async () => ab.slice(0),
	};
}

function asciiBytes(text: string): Uint8Array {
	const out = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) {
		out[i] = text.charCodeAt(i) & 0xff;
	}
	return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
	const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const p of parts) {
		out.set(p, offset);
		offset += p.byteLength;
	}
	return out;
}

describe("Remaining Oraxis atoms live UI wiring", () => {
	it("1. CbctAirwayVolumeCard renders collapsed by default (0px noise) and never diagnoses OSA", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctAirwayVolumeCard, { volume: null, patientId: "p-1" }),
		);
		assert.ok(html.includes('data-testid="cbct-airway-volume-card"'));
		assert.equal(/<details[^>]*\sopen(=|\s|>)/i.test(html), false, "card must start collapsed");
		assert.ok(html.includes("Дыхательные пути"));
		assert.equal(/СОАС|апноэ/i.test(html), false);
		assert.equal(/disabled(=|\s|>)/i.test(html), false, "Mandate 8e: never disable CTA");
	});

	it("2. evaluateAirwayAnalysisForVolume refuses honestly on null volume and small FOV", () => {
		const missing = evaluateAirwayAnalysisForVolume(null);
		assert.equal(missing.ok, false);
		if (!missing.ok) {
			assert.equal(missing.code, "NO_VOLUME");
			assert.ok(missing.reasonRu.includes("не загружен"));
		}

		// Small dental FOV 40x40x40 mm < airwayMinHeightMm (65) / airwayMinDepthMm (55)
		const smallFovVol = makeVolume({ width: 40, height: 40, depth: 40, spacing: 1.0 });
		const smallRes = evaluateAirwayAnalysisForVolume(smallFovVol);
		assert.equal(smallRes.ok, false);
		if (!smallRes.ok) {
			assert.equal(smallRes.code, "SMALL_FOV");
			assert.ok(smallRes.reasonRu.includes("65"));
			assert.ok(smallRes.reasonRu.includes("55"));
		}
	});

	it("3. evaluateAirwayAnalysisForVolume computes real volume and min area on large FOV cylinder", () => {
		const w = 60;
		const h = 60;
		const d = 70;
		const vol = makeVolume({ width: w, height: h, depth: d, spacing: 1.0, fillHu: 50 });
		const data = vol.data;
		assert.ok(data);
		const cx = 30;
		const cy = 30;
		for (let z = 0; z < d; z++) {
			const r = z === 25 ? 4 : 7;
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++) {
					const dist = Math.hypot(x - cx, y - cy);
					if (dist <= r) {
						data[z * w * h + y * w + x] = -950;
					} else if (dist > 26) {
						data[z * w * h + y * w + x] = -1000;
					}
				}
			}
		}

		const res = evaluateAirwayAnalysisForVolume(vol);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.analysis.totalVolumeCm3 > 5);
		assert.equal(res.analysis.minAreaSliceZ, 25);
		assert.ok(res.analysis.minAreaMm2 > 35 && res.analysis.minAreaMm2 < 70);
		assert.equal(res.analysis.touchesBoundary, false);
		assert.equal(/СОАС|апноэ/i.test(res.analysis.clinicalSummary), false);
	});

	it("4. loadAlternateCbctVolumeFromFiles loads .nii, .nrrd, .mha, and paired .mhd+.raw", async () => {
		const srcVol = makeVolume({ id: "src-nii", width: 4, height: 4, depth: 3, spacing: 0.5, fillHu: 250 });
		const niiBuf = serializeVolumeToNifti1(srcVol);
		const niiFile = makeFileLike("scan.nii", niiBuf);
		assert.equal(hasAlternateCbctVolumeFile([niiFile]), true);
		const niiRes = await loadAlternateCbctVolumeFromFiles([niiFile], { id: "loaded-nii" });
		assert.equal(niiRes.handled, true);
		if (niiRes.handled) {
			assert.equal(niiRes.formatLabel, "NIfTI");
			assert.equal(niiRes.volume.dimensions.width, 4);
			assert.equal(niiRes.volume.dimensions.depth, 3);
			assert.equal(niiRes.volume.data?.[0], 250);
		}

		// Inline raw NRRD (int16, 2x2x2)
		const rawInt16 = new Int16Array([10, 20, 30, 40, -100, 200, 300, 400]);
		const nrrdHeader = asciiBytes(
			"NRRD0004\ntype: int16\ndimension: 3\nsizes: 2 2 2\nencoding: raw\nendian: little\nspacings: 0.5 0.5 1.0\n\n",
		);
		const nrrdBytes = concatBytes([
			nrrdHeader,
			new Uint8Array(rawInt16.buffer, rawInt16.byteOffset, rawInt16.byteLength),
		]);
		const nrrdRes = await loadAlternateCbctVolumeFromFiles([makeFileLike("jaw.nrrd", nrrdBytes)]);
		assert.equal(nrrdRes.handled, true);
		if (nrrdRes.handled) {
			assert.equal(nrrdRes.formatLabel, "NRRD");
			assert.equal(nrrdRes.volume.data?.[4], -100);
			assert.equal(nrrdRes.volume.data?.[7], 400);
		}

		// Single-file MetaImage (.mha)
		const mhaHeader = asciiBytes(
			"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementType = MET_SHORT\nElementSpacing = 0.4 0.4 0.8\nElementDataFile = LOCAL\n",
		);
		const mhaBytes = concatBytes([
			mhaHeader,
			new Uint8Array(rawInt16.buffer, rawInt16.byteOffset, rawInt16.byteLength),
		]);
		const mhaRes = await loadAlternateCbctVolumeFromFiles([makeFileLike("local.mha", mhaBytes)]);
		assert.equal(mhaRes.handled, true);
		if (mhaRes.handled) {
			assert.equal(mhaRes.formatLabel, "MetaImage");
			assert.equal(mhaRes.volume.data?.[1], 20);
		}

		// Paired MetaImage (.mhd + .raw)
		const mhdHeader = asciiBytes(
			"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementType = MET_SHORT\nElementDataFile = volume.raw\n",
		);
		const mhdRes = await loadAlternateCbctVolumeFromFiles([
			makeFileLike("volume.mhd", mhdHeader),
			makeFileLike("volume.raw", new Uint8Array(rawInt16.buffer)),
		]);
		assert.equal(mhdRes.handled, true);
		if (mhdRes.handled) {
			assert.equal(mhdRes.formatLabel, "MetaImage");
			assert.equal(mhdRes.volume.data?.[7], 400);
		}

		// Regular DICOM selection stays unhandled so caller routes to DICOM loader
		const dcmOnly = await loadAlternateCbctVolumeFromFiles([makeFileLike("slice_001.dcm", new Uint8Array([1, 2]))]);
		assert.equal(dcmOnly.handled, false);
	});

	it("5. loadAlternateCbctVolumeFromFiles rejects .nii.gz, missing .raw, oversize buffer, and AbortSignal", async () => {
		await assert.rejects(
			() => loadAlternateCbctVolumeFromFiles([makeFileLike("compressed.nii.gz", new Uint8Array([0x1f, 0x8b]))]),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "COMPRESSED_UNSUPPORTED",
		);

		const mhdOnly = asciiBytes(
			"ObjectType = Image\nNDims = 3\nDimSize = 2 2 2\nElementType = MET_SHORT\nElementDataFile = missing.raw\n",
		);
		await assert.rejects(
			() => loadAlternateCbctVolumeFromFiles([makeFileLike("alone.mhd", mhdOnly)]),
			(err: unknown) => err instanceof VolumeMetaNrrdError && err.code === "MISSING_DATA_BUFFER",
		);

		await assert.rejects(
			() =>
				loadAlternateCbctVolumeFromFiles([makeFileLike("huge.nii", new Uint8Array(16), 300 * 1024 * 1024)], {
					maxFileBytes: 1024,
				}),
			(err: unknown) => err instanceof VolumeMetaNrrdError && err.code === "VOXEL_LIMIT_EXCEEDED",
		);

		const ctrl = new AbortController();
		ctrl.abort();
		await assert.rejects(
			() => loadAlternateCbctVolumeFromFiles([makeFileLike("aborted.nii", new Uint8Array(400))], { signal: ctrl.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});

	it("6. CbctEmptyVolumeDropzone advertises .nii/.nrrd/.mhd/.mha and renders calm Darkroom error card", () => {
		const noop = () => {};
		const ref = { current: null };
		const html = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				folderInputRef: ref,
				zipInputRef: ref,
				dicomLoadError: "Файл повреждён.",
				onFilesChange: noop,
			}),
		);
		assert.ok(html.includes(".nii"));
		assert.ok(html.includes(".nrrd"));
		assert.ok(html.includes(".mhd"));
		assert.ok(html.includes(".mha"));
		assert.ok(html.includes("var(--bad-line)"));
		assert.ok(html.includes("var(--paper)"));
		assert.equal(html.includes("bg-[var(--bad-bg)]"), false);
		assert.equal(html.includes("cbct-empty-load-error-banner"), true);
	});

	it("7. CephalometricCanvas accepts PDF and CbctNerveSidebarSection renders auto-trace notice", () => {
		const cephHtml = renderToStaticMarkup(
			React.createElement(CephalometricCanvas, { imageUrl: null }),
		);
		assert.ok(cephHtml.includes("application/pdf"));
		assert.ok(cephHtml.includes("PDF"));

		const noop = () => {};
		const nerveHtml = renderToStaticMarkup(
			React.createElement(CbctNerveSidebarSection, {
				nervePoints: [],
				setNervePoints: noop,
				nerveTotalLengthMm: 0,
				selectedNerveNodeIdx: null,
				setSelectedNerveNodeIdx: noop,
				onAutoTraceCanal: noop,
				autoTraceNoticeRu: "Сначала отметьте 2 точки: ментальное и нижнечелюстное отверстия.",
			}),
		);
		assert.ok(nerveHtml.includes("cbct-auto-trace-nerve-btn"));
		assert.ok(nerveHtml.includes("cbct-auto-trace-notice"));
	});
});
