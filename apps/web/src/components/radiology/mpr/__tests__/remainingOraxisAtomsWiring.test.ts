import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	buildCbctMeasurementRegistry,
	cbctMeasurementsToViewerAnnotations,
	filterCbctMeasurements,
	viewerAnnotationsToCbctMeasurements,
} from "../measurements/cbctMeasurementRegistryAdapter";
import { CbctMeasurementsPanel } from "../measurements/CbctMeasurementsPanel";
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
	it("1. CbctMeasurementsPanel renders honest empty state without 043/у, dev jargon, or disabled CTA", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctMeasurementsPanel, {
				entries: [],
				volume: null,
				patientId: "p-1",
			}),
		);
		assert.ok(html.includes('data-testid="cbct-measurements-panel"'));
		assert.ok(html.includes('data-testid="cbct-measurements-empty-state"'));
		assert.ok(html.includes("Пока нет замеров. Выберите линейку, угол или плотность кости слева."));
		assert.ok(html.includes('data-testid="cbct-measurements-primary-save-btn"'));
		assert.ok(html.includes("Сохранить в карту"));
		assert.ok(html.includes('data-testid="cbct-measurements-protocol-a4-btn"'));
		assert.ok(html.includes("Отчёт А4"));
		assert.match(
			html,
			/<button[^>]*type="button"[^>]*data-testid="cbct-measurements-protocol-a4-btn"[^>]*>[\s\S]*?Отчёт А4[\s\S]*?<\/button>/,
		);
		assert.equal(/043\/у|804н|СОАС|апноэ|Дыхательные пути/i.test(html), false);
		assert.equal(/disabled(=|\s|>)/i.test(html), false, "Mandate 8e: never disable CTA");

		const hiddenFooterHtml = renderToStaticMarkup(
			React.createElement(CbctMeasurementsPanel, {
				entries: [],
				volume: null,
				patientId: "p-1",
				hideFooterActions: true,
			}),
		);
		assert.equal(hiddenFooterHtml.includes('data-testid="cbct-measurements-primary-save-btn"'), false);
		assert.equal(hiddenFooterHtml.includes('data-testid="cbct-measurements-protocol-a4-btn"'), false);
	});

	it("2. buildCbctMeasurementRegistry aggregates rulers, angles, probes, and circular ROI with real HU stats", () => {
		const vol = makeVolume({ id: "roi-vol", width: 20, height: 20, depth: 20, spacing: 0.5, fillHu: 950 });
		const entries = buildCbctMeasurementRegistry({
			volume: vol,
			rulers: [
				{
					id: "r-1",
					plane: "axial",
					startMm: { x: 1, y: 2, z: 12.4 },
					endMm: { x: 9, y: 2, z: 12.4 },
					distanceMm: 8.0,
					fdiTooth: "36",
				},
			],
			angles: [
				{
					id: "a-1",
					plane: "coronal",
					startMm: { x: 0, y: 5, z: 0 },
					vertexMm: { x: 0, y: 5, z: 4 },
					endMm: { x: 4, y: 5, z: 4 },
					angleDeg: 90,
				},
			],
			roiCircles: [
				{
					id: "roi-1",
					plane: "axial",
					centerMm: { x: 5, y: 5, z: 5 },
					radiusMm: 2.0,
					fdiTooth: "36",
				},
			],
			probeMarkers: [
				{
					id: "p-1",
					plane: "sagittal",
					worldMm: { x: 3.2, y: 4, z: 5 },
					hu: 600,
					tissueName: "Пористая кость D3",
				},
			],
		});

		assert.equal(entries.length, 4);
		assert.equal(entries[0]?.locationLabelRu, "Аксиальный · +12,4 мм");
		assert.equal(entries[0]?.primaryValueLabel, "8,0 мм");
		assert.equal(entries[1]?.primaryValueLabel, "90,0°");
		assert.equal(entries[2]?.primaryValueLabel, "950 HU");
		assert.ok(entries[2]?.secondaryMetaLabel.includes("D2"));
		assert.equal(entries[3]?.primaryValueLabel, "600 HU");

		const byPlane = filterCbctMeasurements(entries, "current_plane", { currentPlane: "axial" });
		assert.equal(byPlane.length, 2);
		const byTooth = filterCbctMeasurements(entries, "by_tooth", { activeToothFdi: "36" });
		assert.equal(byTooth.length, 2);
	});

	it("3. 3D measurement viewer-session annotations round-trip z, plane, label, fdiTooth, and isVisible", () => {
		const annotations = cbctMeasurementsToViewerAnnotations({
			rulers: [
				{
					id: "r-hidden",
					plane: "sagittal",
					startMm: { x: 1.5, y: 2, z: 10.2 },
					endMm: { x: 1.5, y: 8, z: 10.2 },
					distanceMm: 6.0,
					fdiTooth: "46",
					label: "Высота гребня",
					isVisible: false,
				},
			],
			nowIso: "2026-12-21T10:00:00.000Z",
		});

		assert.equal(annotations.length, 1);
		assert.equal(annotations[0]?.points[0]?.z, 10.2);
		assert.equal(annotations[0]?.points[0]?.plane, "sagittal");
		assert.equal(annotations[0]?.isVisible, false);
		assert.equal(annotations[0]?.toothCode, "46");
		assert.equal(annotations[0]?.label, "Высота гребня");

		const restored = viewerAnnotationsToCbctMeasurements(annotations);
		assert.equal(restored.rulers.length, 1);
		assert.equal(restored.rulers[0]?.plane, "sagittal");
		assert.equal(restored.rulers[0]?.startMm.z, 10.2);
		assert.equal(restored.rulers[0]?.isVisible, false);
		assert.equal(restored.rulers[0]?.fdiTooth, "46");
		assert.equal(restored.rulers[0]?.label, "Высота гребня");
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

	it("5. loadAlternateCbctVolumeFromFiles supports .nii.gz & gzip .nrrd, rejects corrupt gzip, missing .raw, oversize, and AbortSignal", async () => {
		const compressGzip = async (raw: ArrayBuffer | Uint8Array): Promise<Uint8Array> => {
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

		const srcVol = makeVolume({ id: "src-gz", width: 4, height: 3, depth: 2, spacing: 0.4, fillHu: 320 });
		const niiGzBytes = await compressGzip(serializeVolumeToNifti1(srcVol));
		const gzLoaded = await loadAlternateCbctVolumeFromFiles([makeFileLike("scan.nii.gz", niiGzBytes)], {
			id: "loaded-gz",
		});
		assert.equal(gzLoaded.handled, true);
		if (gzLoaded.handled) {
			assert.equal(gzLoaded.formatLabel, "NIfTI");
			assert.equal(gzLoaded.volume.data?.[0], 320);
			assert.deepEqual(gzLoaded.volume.dimensions, { width: 4, height: 3, depth: 2 });
		}

		// Gzip NRRD via alt volume loader
		const rawI16 = new Int16Array([-500, 0, 100, 200, 400, 800, 1200, 1600]);
		const nrrdGzBytes = concatBytes([
			asciiBytes("NRRD0004\ntype: short\ndimension: 3\nsizes: 2 2 2\nencoding: gzip\nendian: little\n\n"),
			await compressGzip(new Uint8Array(rawI16.buffer)),
		]);
		const nrrdGzLoaded = await loadAlternateCbctVolumeFromFiles([makeFileLike("jaw_gz.nrrd", nrrdGzBytes)]);
		assert.equal(nrrdGzLoaded.handled, true);
		if (nrrdGzLoaded.handled) {
			assert.equal(nrrdGzLoaded.formatLabel, "NRRD");
			assert.deepEqual(Array.from(nrrdGzLoaded.volume.data ?? []), Array.from(rawI16));
		}

		// Truncated 2-byte .nii.gz fails honestly instead of returning empty volume
		await assert.rejects(
			() => loadAlternateCbctVolumeFromFiles([makeFileLike("compressed.nii.gz", new Uint8Array([0x1f, 0x8b]))]),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "DECOMPRESS_FAILED",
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

		// Gzip bomb guard through loader maxFileBytes
		const bombGz = await compressGzip(new Uint8Array(128 * 1024));
		await assert.rejects(
			() =>
				loadAlternateCbctVolumeFromFiles([makeFileLike("bomb.nii.gz", bombGz)], {
					maxFileBytes: 4096,
				}),
			(err: unknown) => err instanceof Nifti1IoError && err.code === "VOXEL_LIMIT_EXCEEDED",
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
