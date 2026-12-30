import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	createEmptyCbctVolume,
	formatCbctClippedVoxelWarningRu,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	buildVolumeFromMultiFrameDicom,
	extractDicomFrame,
	generateMultiFrameProgressiveLodVolume,
	parseMultiFrameDicomHeader,
} from "../dicomMultiFrameLoader";
import {
	handleGenerateProgressiveLod,
} from "../mpr/sliceWorker/cbctWorkerDicomHandlers";
import type { CbctWorkerOutboundMessage } from "../mpr/sliceWorker/cbctSliceWorkerTypes";
import { syncGenerateProgressiveLod } from "../mpr/workerBridge/syncFallbackReslice";
import {
	CbctMprViewportsGrid,
	type CbctMprViewportsGridProps,
} from "../mpr/CbctMprViewportsGrid";
import { DEFAULT_OBLIQUE_ROTATION, DEFAULT_VIEWPORT_TRANSFORM } from "../cbctObliqueMatrixMath";

function buildMultiFramePart10(params: {
	readonly rows: number;
	readonly cols: number;
	readonly frames: number;
	readonly pixels: Uint16Array | Int16Array;
	readonly pixelRepresentation: 0 | 1;
	readonly rescaleSlope: number;
	readonly rescaleIntercept: number;
	readonly bitsStored?: number;
	readonly oddOffset?: boolean;
}): ArrayBuffer {
	const tags: Uint8Array[] = [];
	const encStr = (s: string) => new TextEncoder().encode(s);
	const encU16 = (v: number) => {
		const b = new Uint8Array(2);
		new DataView(b.buffer).setUint16(0, v, true);
		return b;
	};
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

	pushEl(0x0002, 0x0010, "UI", encStr("1.2.840.10008.1.2.1"));
	pushEl(0x0018, 0x0050, "DS", encStr("0.4"));
	pushEl(0x0028, 0x0008, "IS", encStr(String(params.frames)));
	pushEl(0x0028, 0x0010, "US", encU16(params.rows));
	pushEl(0x0028, 0x0011, "US", encU16(params.cols));
	pushEl(0x0028, 0x0030, "DS", encStr("0.25\\0.25"));
	pushEl(0x0028, 0x0100, "US", encU16(16));
	pushEl(0x0028, 0x0101, "US", encU16(params.bitsStored ?? 16));
	pushEl(0x0028, 0x0103, "US", encU16(params.pixelRepresentation));
	pushEl(0x0028, 0x1052, "DS", encStr(String(params.rescaleIntercept)));
	pushEl(0x0028, 0x1053, "DS", encStr(String(params.rescaleSlope)));

	const rawBytes = new Uint8Array(params.pixels.buffer, params.pixels.byteOffset, params.pixels.byteLength);
	const pxHdrLen = params.oddOffset ? 13 : 12;
	const pxHdr = new Uint8Array(pxHdrLen);
	const pdv = new DataView(pxHdr.buffer);
	if (params.oddOffset) {
		pxHdr[0] = 0x00;
		pdv.setUint16(1, 0x7fe0, true);
		pdv.setUint16(3, 0x0010, true);
		pxHdr[5] = "O".charCodeAt(0);
		pxHdr[6] = "W".charCodeAt(0);
		pdv.setUint32(9, rawBytes.byteLength, true);
	} else {
		pdv.setUint16(0, 0x7fe0, true);
		pdv.setUint16(2, 0x0010, true);
		pxHdr[4] = "O".charCodeAt(0);
		pxHdr[5] = "W".charCodeAt(0);
		pdv.setUint32(8, rawBytes.byteLength, true);
	}
	tags.push(pxHdr, rawBytes);

	const total = 132 + tags.reduce((acc, chunk) => acc + chunk.byteLength, 0);
	const out = new Uint8Array(total);
	out[128] = 0x44;
	out[129] = 0x49;
	out[130] = 0x43;
	out[131] = 0x4d;
	let off = 132;
	for (const chunk of tags) {
		out.set(chunk, off);
		off += chunk.byteLength;
	}
	return out.buffer;
}

function makeGridProps(
	volume: CbctVoxelVolume | null,
	extra?: Partial<CbctMprViewportsGridProps>,
): CbctMprViewportsGridProps {
	const noop = () => {};
	const emptyRef: React.RefObject<HTMLCanvasElement | null> = { current: null };
	const emptyInputRef: React.RefObject<HTMLInputElement | null> = { current: null };
	return {
		isSidebarOpen: false,
		mobileActiveTab: "axial",
		volume,
		dicomLoadingStatus: null,
		dicomProgress: 100,
		dicomLoadError: null,
		maximizedViewport: null,
		viewLayout: "quad_view",
		studioMode: "diagnostic",
		folderInputRef: emptyInputRef,
		zipInputRef: emptyInputRef,
		handleDicomFilesChange: noop,
		activeViewport: "axial",
		setActiveViewport: noop,
		handleToggleMaximize: noop,
		axialBaseCanvasRef: emptyRef,
		axialOverlayCanvasRef: emptyRef,
		coronalBaseCanvasRef: emptyRef,
		coronalOverlayCanvasRef: emptyRef,
		sagittalBaseCanvasRef: emptyRef,
		sagittalOverlayCanvasRef: emptyRef,
		panoBaseCanvasRef: emptyRef,
		panoOverlayCanvasRef: emptyRef,
		crossSectionBaseCanvasRef: emptyRef,
		crossSectionOverlayCanvasRef: emptyRef,
		handleCanvasDoubleClick: noop,
		handleCanvasMouseDown: noop,
		handleCanvasMouseMove: noop,
		handleCanvasMouseUp: noop,
		handleCanvasWheel: noop,
		getCanvasCursor: () => "crosshair",
		crosshairMm: { x: 0, y: 0, z: 0 },
		currentVoxel: { x: 0, y: 0, z: 0 },
		slabMode: "single",
		slabThicknessMm: 1,
		obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
		setObliqueAngles: noop,
		handleFullResetViewport: noop,
		activeRotationHandle: null,
		isShiftRotating: null,
		hoveredHandle: null,
		transforms: {
			axial: DEFAULT_VIEWPORT_TRANSFORM,
			coronal: DEFAULT_VIEWPORT_TRANSFORM,
			sagittal: DEFAULT_VIEWPORT_TRANSFORM,
			panoramic: DEFAULT_VIEWPORT_TRANSFORM,
			cross_section: DEFAULT_VIEWPORT_TRANSFORM,
		},
		windowWidth: 4400,
		windowLevel: 1300,
		renderViewportOverlays: () => null,
		handlePanoMouseDown: noop,
		handlePanoMouseMove: noop,
		handlePanoMouseUp: noop,
		handleCrossSectionMouseDown: noop,
		handleCrossSectionMouseMove: noop,
		handleCrossSectionMouseUp: noop,
		dragImplantPart: null,
		hoveredImplantPart: null,
		activeCrossSection: null,
		activeCrossSectionIdx: 0,
		crossSections: [],
		...extra,
	};
}

describe("Batch 136: clippedVoxelCount Darkroom HUD badge & Multi-Frame / LOD parity (6G)", () => {
	it("1. formatCbctClippedVoxelWarningRu returns null on clean/invalid volumes (0px noise) and honest Russian text when clipped > 0", () => {
		const baseDims = { width: 10, height: 10, depth: 10 };
		assert.equal(formatCbctClippedVoxelWarningRu(null), null);
		assert.equal(formatCbctClippedVoxelWarningRu(undefined), null);
		assert.equal(formatCbctClippedVoxelWarningRu({ dimensions: baseDims }), null);
		assert.equal(formatCbctClippedVoxelWarningRu({ dimensions: baseDims, clippedVoxelCount: 0 }), null);
		assert.equal(formatCbctClippedVoxelWarningRu({ dimensions: baseDims, clippedVoxelCount: 0.5 }), null);
		assert.equal(formatCbctClippedVoxelWarningRu({ dimensions: baseDims, clippedVoxelCount: -5 }), null);
		assert.equal(formatCbctClippedVoxelWarningRu({ dimensions: baseDims, clippedVoxelCount: Number.NaN }), null);
		assert.equal(
			formatCbctClippedVoxelWarningRu({ dimensions: baseDims, clippedVoxelCount: Number.POSITIVE_INFINITY }),
			null,
		);

		const highOnly = formatCbctClippedVoxelWarningRu({
			dimensions: baseDims,
			clippedVoxelCount: 1200,
			clippedLowCount: 0,
			clippedHighCount: 1200,
			preClipMaxHU: 44222,
		});
		assert.ok(highOnly !== null);
		assert.equal(highOnly.clippedVoxelCount, 1200);
		assert.equal(highOnly.clippedHighCount, 1200);
		assert.equal(highOnly.clippedLowCount, 0);
		assert.equal(highOnly.labelRu, "Часть плотных участков у верхней границы шкалы");
		assert.ok(highOnly.shortHintRu.includes("детали металла и эмали могут быть обрезаны"));
		assert.ok(highOnly.detailRu.includes("44222 HU"));
		assert.ok(!/int16|overflow|clip|uuid|api/i.test(highOnly.labelRu + " " + highOnly.detailRu));

		const lowOnly = formatCbctClippedVoxelWarningRu({
			dimensions: baseDims,
			clippedVoxelCount: 7,
			clippedLowCount: 7,
			clippedHighCount: 0,
			preClipMinHU: -40000,
		});
		assert.ok(lowOnly !== null);
		assert.equal(lowOnly.labelRu, "Часть участков у нижней границы шкалы");
		assert.ok(lowOnly.shortHintRu.includes("воздуха"));
		assert.ok(lowOnly.detailRu.includes("-40000 HU"));

		const both = formatCbctClippedVoxelWarningRu({
			dimensions: baseDims,
			clippedVoxelCount: 3,
			clippedLowCount: 1,
			clippedHighCount: 2,
			preClipMinHU: -50000,
			preClipMaxHU: 50000,
		});
		assert.ok(both !== null);
		assert.equal(both.labelRu, "Часть участков у границ шкалы плотности");
		assert.ok(both.detailRu.includes("2 сверху, 1 снизу"));
		assert.ok(both.detailRu.includes("50000 HU"));
		assert.ok(both.detailRu.includes("-50000 HU"));
	});

	it("2. CbctMprViewportsGrid hides badge on clean/preview/disposed scans and renders graphite-900 badge only when clippedVoxelCount > 0", () => {
		const cleanVol = { ...createEmptyCbctVolume(8, 8, 4, 0.25, -1000), clippedVoxelCount: 0 };
		const cleanHtml = renderToStaticMarkup(React.createElement(CbctMprViewportsGrid, makeGridProps(cleanVol)));
		assert.equal(cleanHtml.includes('data-testid="cbct-clipped-voxel-badge"'), false);

		const undefinedVol = createEmptyCbctVolume(8, 8, 4, 0.25, -1000);
		const undefinedHtml = renderToStaticMarkup(React.createElement(CbctMprViewportsGrid, makeGridProps(undefinedVol)));
		assert.equal(undefinedHtml.includes('data-testid="cbct-clipped-voxel-badge"'), false);

		const previewClippedVol: CbctVoxelVolume = {
			...cleanVol,
			id: "vol-preview-clipped",
			isProgressivePreview: true,
			clippedVoxelCount: 12,
			clippedHighCount: 12,
		};
		const previewHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(previewClippedVol)),
		);
		assert.equal(previewHtml.includes('data-testid="cbct-clipped-voxel-badge"'), false);

		const disposedClippedVol: CbctVoxelVolume = {
			...cleanVol,
			id: "vol-disposed-clipped",
			isDisposed: true,
			clippedVoxelCount: 12,
			clippedHighCount: 12,
		};
		const disposedHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(disposedClippedVol)),
		);
		assert.equal(disposedHtml.includes('data-testid="cbct-clipped-voxel-badge"'), false);

		const satVol: CbctVoxelVolume = {
			...cleanVol,
			id: "vol-sat-high",
			clippedVoxelCount: 42,
			clippedLowCount: 0,
			clippedHighCount: 42,
			preClipMaxHU: 45123,
		};
		const satHtml = renderToStaticMarkup(React.createElement(CbctMprViewportsGrid, makeGridProps(satVol)));
		assert.ok(satHtml.includes('data-testid="cbct-clipped-voxel-badge"'));
		assert.ok(satHtml.includes('data-testid="cbct-clipped-voxel-badge-dismiss"'));
		assert.ok(satHtml.includes("bg-[var(--palette-graphite-900)]"));
		assert.ok(satHtml.includes("text-[var(--palette-graphite-100)]"));
		assert.ok(satHtml.includes("Часть плотных участков у верхней границы шкалы"));
		assert.ok(satHtml.includes("45123 HU"));
		const badgeMatch = satHtml.match(/<div[^>]*data-testid="cbct-clipped-voxel-badge"[\s\S]*?<\/div>/);
		assert.ok(badgeMatch, "Badge element markup must exist");
		assert.ok(!/int16|overflow|uuid|api/i.test(badgeMatch[0]));
	});

	it("3. buildVolumeFromMultiFrameDicom tracks clippedVoxelCount accurately with single Int16Array allocation and odd-offset safety", async () => {
		const rows = 2;
		const cols = 2;
		const frames = 2;
		const pixels = new Uint16Array([
			100, 29548, 200, 300,
			50, 60, 32767, 80,
		]);
		const bufEven = buildMultiFramePart10({
			rows,
			cols,
			frames,
			pixels,
			pixelRepresentation: 0,
			rescaleSlope: 1.5,
			rescaleIntercept: -100,
		});
		const bufOdd = buildMultiFramePart10({
			rows,
			cols,
			frames,
			pixels,
			pixelRepresentation: 0,
			rescaleSlope: 1.5,
			rescaleIntercept: -100,
			oddOffset: true,
		});

		const volEven = await buildVolumeFromMultiFrameDicom(bufEven);
		const volOdd = await buildVolumeFromMultiFrameDicom(bufOdd);

		assert.equal(volEven.clippedVoxelCount, 2);
		assert.equal(volEven.clippedHighCount, 2);
		assert.equal(volEven.clippedLowCount, 0);
		assert.equal(volEven.preClipMaxHU, Math.round(32767 * 1.5 - 100));
		assert.equal(volEven.maxHU, 32767);
		assert.equal(volEven.data?.length, rows * cols * frames);
		assert.equal(volOdd.clippedVoxelCount, volEven.clippedVoxelCount);
		assert.equal(volOdd.preClipMaxHU, volEven.preClipMaxHU);
		assert.deepEqual(volOdd.data, volEven.data);

		const cleanBuf = buildMultiFramePart10({
			rows: 2,
			cols: 2,
			frames: 2,
			pixels: new Uint16Array([0, 500, 1000, 1500, 2000, 2500, 3000, 3500]),
			pixelRepresentation: 0,
			rescaleSlope: 1.0,
			rescaleIntercept: -1024,
		});
		const cleanVol = await buildVolumeFromMultiFrameDicom(cleanBuf);
		assert.equal(cleanVol.clippedVoxelCount, 0);
		assert.equal(cleanVol.preClipMaxHU, undefined);

		const mfLod = generateMultiFrameProgressiveLodVolume(bufEven, parseMultiFrameDicomHeader(bufEven));
		assert.equal(mfLod.isProgressivePreview, true);
		assert.equal(mfLod.lodLevel, 1);
		assert.equal(mfLod.dimensions.width, 1);
		assert.equal(mfLod.dimensions.height, 1);
		assert.equal(mfLod.dimensions.depth, 2);
		assert.equal(mfLod.clippedVoxelCount, 0);

		const satLodPixels = new Uint16Array([
			29548, 0, 0, 0,
			0, 0, 0, 0,
		]);
		const satLodBuf = buildMultiFramePart10({
			rows: 2,
			cols: 2,
			frames: 2,
			pixels: satLodPixels,
			pixelRepresentation: 0,
			rescaleSlope: 1.5,
			rescaleIntercept: -100,
		});
		const satMfLod = generateMultiFrameProgressiveLodVolume(satLodBuf, parseMultiFrameDicomHeader(satLodBuf));
		assert.equal(satMfLod.clippedVoxelCount, 1);
		assert.equal(satMfLod.clippedHighCount, 1);
		assert.equal(satMfLod.preClipMaxHU, 44222);

		// Truncated buffer in generateMultiFrameProgressiveLodVolume throws clearly (no silent zeros)
		const truncHeader = { ...parseMultiFrameDicomHeader(bufEven), numberOfFrames: 100 };
		assert.throws(
			() => generateMultiFrameProgressiveLodVolume(bufEven, truncHeader),
			/Размер буфера DICOM/,
		);

		// extractDicomFrame with NaN/negative slope & Infinity intercept falls back cleanly to 1.0 / 0.0 without emitting NaN
		const badHeader = {
			...parseMultiFrameDicomHeader(cleanBuf),
			rescaleSlope: -2.0,
			rescaleIntercept: Number.POSITIVE_INFINITY,
		};
		const safeFrame = extractDicomFrame(cleanBuf, 0, badHeader);
		assert.equal(safeFrame.data[1], 500);
		assert.equal(safeFrame.rescaleSlope, 1.0);
		assert.equal(safeFrame.rescaleIntercept, 0.0);
	});

	it("4. handleGenerateProgressiveLod and syncGenerateProgressiveLod maintain exact parity for saturation, NaN/Inf/negative slope, and flags", () => {
		const width = 4;
		const height = 4;
		const slicePx = new Uint16Array(width * height);
		slicePx[0] = 29548; // sampled at (0,0) -> 29548 * 1.5 - 100 = 44222 (clip high)
		slicePx[2] = 100; // sampled at (2,0) -> 50
		slicePx[8] = 500; // sampled at (0,2) -> 650
		slicePx[10] = 40000; // sampled at (2,2) -> 59900 (clip high)

		const basePayload = {
			seriesId: "parity-test",
			width,
			height,
			depth: 2,
			spacingMm: { x: 0.25, y: 0.25, z: 0.5 },
			originMm: { x: -0.5, y: -0.5, z: -0.5 },
			physicalSizeMm: { x: 1.0, y: 1.0, z: 1.0 },
			rescaleSlope: 1.5,
			rescaleIntercept: -100,
			bitsStored: 16,
			isSigned: false,
			flipX: false,
			flipY: false,
			sampledSlices: [{ lodZ: 0, buffer: slicePx.buffer, pixelDataByteOffset: 0 }],
		};

		const workerMsgs: CbctWorkerOutboundMessage[] = [];
		handleGenerateProgressiveLod({ type: "GENERATE_PROGRESSIVE_LOD", requestId: 136, ...basePayload }, (m) => {
			workerMsgs.push(m);
		});
		const wResp = workerMsgs[0];
		assert.ok(wResp && wResp.type === "PROGRESSIVE_LOD_GENERATED");

		const syncVol = syncGenerateProgressiveLod(basePayload);
		const workerVol = wResp.volume;

		assert.deepEqual(workerVol.data, syncVol.data);
		assert.equal(workerVol.clippedVoxelCount, 2);
		assert.equal(syncVol.clippedVoxelCount, 2);
		assert.equal(workerVol.clippedHighCount, 2);
		assert.equal(syncVol.clippedHighCount, 2);
		assert.equal(workerVol.preClipMaxHU, 59900);
		assert.equal(syncVol.preClipMaxHU, 59900);
		assert.equal(workerVol.isProgressivePreview, true);
		assert.equal(syncVol.isProgressivePreview, true);
		assert.equal(workerVol.lodLevel, 1);
		assert.equal(syncVol.lodLevel, 1);

		// NaN/negative slope & Infinity intercept must sanitize cleanly (slope -> 1.0, intercept -> 0.0) in both paths
		const infPx = new Int16Array([10, 0, -10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
		const infPayload = {
			...basePayload,
			rescaleSlope: -2.0,
			rescaleIntercept: Number.POSITIVE_INFINITY,
			isSigned: true,
			sampledSlices: [{ lodZ: 0, buffer: infPx.buffer, pixelDataByteOffset: 0 }],
		};
		const infMsgs: CbctWorkerOutboundMessage[] = [];
		handleGenerateProgressiveLod({ type: "GENERATE_PROGRESSIVE_LOD", requestId: 137, ...infPayload }, (m) => {
			infMsgs.push(m);
		});
		const infWorker = infMsgs[0];
		assert.ok(infWorker && infWorker.type === "PROGRESSIVE_LOD_GENERATED");
		const infSync = syncGenerateProgressiveLod(infPayload);
		assert.deepEqual(infWorker.volume.data, infSync.data);
		assert.equal(infWorker.volume.rescaleSlope, 1.0);
		assert.equal(infSync.rescaleSlope, 1.0);
		assert.equal(infWorker.volume.rescaleIntercept, 0.0);
		assert.equal(infSync.rescaleIntercept, 0.0);
		assert.equal(infWorker.volume.clippedVoxelCount, 0);
		assert.equal(infSync.clippedVoxelCount, 0);
		assert.equal(infWorker.volume.data?.[0], 10);
		assert.equal(infSync.data?.[0], 10);

		// Extreme finite overflow clips cleanly with Infinity guard on both paths
		// Note: width=4, height=4 -> sampled indices are (0,0)=0, (2,0)=2, (0,2)=8, (2,2)=10
		const extremePx = new Int16Array(width * height);
		extremePx[0] = 10;
		extremePx[2] = -10;
		const extremePayload = {
			...basePayload,
			rescaleSlope: 1e308,
			rescaleIntercept: 0,
			isSigned: true,
			sampledSlices: [{ lodZ: 0, buffer: extremePx.buffer, pixelDataByteOffset: 0 }],
		};
		const extMsgs: CbctWorkerOutboundMessage[] = [];
		handleGenerateProgressiveLod({ type: "GENERATE_PROGRESSIVE_LOD", requestId: 138, ...extremePayload }, (m) => {
			extMsgs.push(m);
		});
		const extWorker = extMsgs[0];
		assert.ok(extWorker && extWorker.type === "PROGRESSIVE_LOD_GENERATED");
		const extSync = syncGenerateProgressiveLod(extremePayload);
		assert.deepEqual(extWorker.volume.data, extSync.data);
		assert.equal(extWorker.volume.clippedVoxelCount, 2);
		assert.equal(extSync.clippedVoxelCount, 2);
		assert.equal(extWorker.volume.clippedHighCount, 1);
		assert.equal(extWorker.volume.clippedLowCount, 1);
		assert.equal(extWorker.volume.data?.[0], 32767);
		assert.equal(extWorker.volume.data?.[1], -32768);
	});
});
