import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../../cbctObliqueMatrixMath";
import { buildVolumeFromDicomBuffers, parseDicomSliceHeader } from "../../realDicomVolumeLoader";
import { computeSliceNormalDistance } from "../../dicomSliceHeaderParser";
import { syncExtractAllPlanes } from "../workerBridge/syncFallbackReslice";
import { CbctMprViewportsGrid } from "../CbctMprViewportsGrid";
import type { CbctMprViewportsGridProps } from "../viewportsGrid/CbctMprGridProps";
import { CbctMprGridMobileNav } from "../viewportsGrid/CbctMprGridMobileNav";
import { CbctHeaderModeTabs } from "../header/CbctHeaderModeTabs";
import { CbctEmptyVolumeDropzone, sanitizeCbctLoadErrorDisplayRu } from "../CbctEmptyVolumeDropzone";
import { GlVolumeUploadState } from "../webgl/volumeGlContext/glVolumeUploadState";
import {
	resolveProgressiveUpdateCadence,
	shouldPublishProgressiveVolumeUpdate,
} from "../useCbctDicomLoader";
import { formatCbctMobileBottomBarSummary } from "../../CbctMprImplantStudioModal";
import {
	evaluateCbctFov,
	formatSmallFovSummaryBanner,
	resolveContextualCbctFovBanner,
} from "../cbctFovAwareness";

const TEST_FILE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_FILE_DIR, "../../../../../../..");

function countPaintedRows(
	rgba: Uint8ClampedArray,
	widthPx: number,
	heightPx: number,
	minPixelsPerRow = 2,
	threshold = 16,
): number {
	let paintedRows = 0;
	for (let y = 0; y < heightPx; y++) {
		let rowHits = 0;
		const rowOffset = y * widthPx * 4;
		for (let x = 0; x < widthPx; x++) {
			const i = rowOffset + x * 4;
			const a = rgba[i + 3] ?? 0;
			const lum = Math.max(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0);
			if (a > 16 && lum > threshold) {
				rowHits++;
				if (rowHits >= minPixelsPerRow) break;
			}
		}
		if (rowHits >= minPixelsPerRow) paintedRows++;
	}
	return paintedRows;
}

describe("CBCT 073 Coronal/Sagittal pixel buffer & error-state regressions", () => {
	it("fills multiple rows in coronal and sagittal buffers for a full 3D volume, unlike a 1-slice preview", () => {
		const w = 32;
		const h = 32;
		const d = 24;
		const midZ = Math.floor(d / 2);

		// 1-slice progressive preview reproduces the 1px horizontal line symptom on coronal/sagittal
		const previewData = new Int16Array(w * h * d).fill(-1000);
		for (let y = 8; y < 24; y++) {
			for (let x = 8; x < 24; x++) {
				previewData[midZ * w * h + y * w + x] = 1400;
			}
		}
		const previewVol: CbctVoxelVolume = {
			id: "cbct-preview-1slice",
			dimensions: { width: w, height: h, depth: d },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: -w * 0.25, y: -h * 0.25, z: -d * 0.25 },
			physicalSizeMm: { x: w * 0.5, y: h * 0.5, z: d * 0.5 },
			data: previewData,
			minHU: -1000,
			maxHU: 1400,
			isProgressivePreview: true,
			isDisposed: false,
		};
		const previewPlanes = syncExtractAllPlanes({
			volume: previewVol,
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			options: { windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
		});
		const previewCorRows = countPaintedRows(
			previewPlanes.coronal.data,
			previewPlanes.coronal.metadata.widthPx,
			previewPlanes.coronal.metadata.heightPx,
		);
		const previewSagRows = countPaintedRows(
			previewPlanes.sagittal.data,
			previewPlanes.sagittal.metadata.widthPx,
			previewPlanes.sagittal.metadata.heightPx,
		);
		assert.ok(previewCorRows <= 3, `1-slice preview coronal should only paint ~1-3 rows, got ${previewCorRows}`);
		assert.ok(previewSagRows <= 3, `1-slice preview sagittal should only paint ~1-3 rows, got ${previewSagRows}`);

		// Full 3D bone cylinder fills axial, coronal, and sagittal across most rows
		const fullData = new Int16Array(w * h * d).fill(-1000);
		for (let z = 3; z < d - 3; z++) {
			for (let y = 6; y < h - 6; y++) {
				for (let x = 6; x < w - 6; x++) {
					fullData[z * w * h + y * w + x] = 1200;
				}
			}
		}
		const fullVol: CbctVoxelVolume = {
			...previewVol,
			id: "cbct-full-3d",
			data: fullData,
			isProgressivePreview: false,
		};
		const fullPlanes = syncExtractAllPlanes({
			volume: fullVol,
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			options: { windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
		});
		const axialRows = countPaintedRows(
			fullPlanes.axial.data,
			fullPlanes.axial.metadata.widthPx,
			fullPlanes.axial.metadata.heightPx,
		);
		const coronalRows = countPaintedRows(
			fullPlanes.coronal.data,
			fullPlanes.coronal.metadata.widthPx,
			fullPlanes.coronal.metadata.heightPx,
		);
		const sagittalRows = countPaintedRows(
			fullPlanes.sagittal.data,
			fullPlanes.sagittal.metadata.widthPx,
			fullPlanes.sagittal.metadata.heightPx,
		);
		assert.ok(axialRows >= 16, `Expected axial >=16 painted rows, got ${axialRows}`);
		assert.ok(coronalRows >= 16, `Expected coronal >=16 painted rows, got ${coronalRows}`);
		assert.ok(sagittalRows >= 16, `Expected sagittal >=16 painted rows, got ${sagittalRows}`);
	});

	it("renders real multi-row coronal and sagittal slices from apps/api/data/radiology/demo_cbct", async () => {
		const demoDir = path.resolve(REPO_ROOT, "apps/api/data/radiology/demo_cbct");
		const names = fs
			.readdirSync(demoDir)
			.filter((n) => n.toLowerCase().endsWith(".dcm"))
			.sort()
			.slice(140, 172);
		assert.equal(names.length, 32, "Expected 32 mid-arch slices from demo_cbct");

		const buffers = names.map((fileName) => {
			const raw = fs.readFileSync(path.join(demoDir, fileName));
			return {
				buffer: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
				fileName,
			};
		});
		const volume = await buildVolumeFromDicomBuffers(buffers, { enableProgressiveLOD: false });
		const centerMm = {
			x: volume.originMm.x + volume.physicalSizeMm.x * 0.5,
			y: volume.originMm.y + volume.physicalSizeMm.y * 0.5,
			z: volume.originMm.z + volume.physicalSizeMm.z * 0.5,
		};
		const planes = syncExtractAllPlanes({
			volume,
			crosshairMm: centerMm,
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			options: { windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
		});

		const corRows = countPaintedRows(
			planes.coronal.data,
			planes.coronal.metadata.widthPx,
			planes.coronal.metadata.heightPx,
			8,
			24,
		);
		const sagRows = countPaintedRows(
			planes.sagittal.data,
			planes.sagittal.metadata.widthPx,
			planes.sagittal.metadata.heightPx,
			8,
			24,
		);
		assert.ok(corRows >= 20, `Expected real demo_cbct coronal >=20 painted rows, got ${corRows}`);
		assert.ok(sagRows >= 20, `Expected real demo_cbct sagittal >=20 painted rows, got ${sagRows}`);
	});

	it("shows retry error bar (not infinite loading spinner) when dicomLoadError is set on an incomplete preview volume", () => {
		const dummyRef = { current: null };
		const incompleteVol: CbctVoxelVolume = {
			id: "cbct-incomplete-preview",
			dimensions: { width: 16, height: 16, depth: 16 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: -2, y: -2, z: -2 },
			physicalSizeMm: { x: 4, y: 4, z: 4 },
			data: new Int16Array(16 * 16 * 16).fill(-1000),
			minHU: -1000,
			maxHU: -1000,
			isProgressivePreview: true,
			isDisposed: false,
		};
		const props: CbctMprViewportsGridProps = {
			isSidebarOpen: false,
			mobileActiveTab: "axial",
			volume: incompleteVol,
			dicomLoadingStatus: null,
			dicomProgress: 0,
			dicomLoadError: "Не удалось загрузить исследование. Повторите попытку.",
			onRetryDicomLoad: () => {},
			maximizedViewport: null,
			viewLayout: "quad_view",
			studioMode: "diagnostic",
			folderInputRef: dummyRef,
			zipInputRef: dummyRef,
			handleDicomFilesChange: () => {},
			activeViewport: "axial",
			setActiveViewport: () => {},
			handleToggleMaximize: () => {},
			axialBaseCanvasRef: dummyRef,
			axialOverlayCanvasRef: dummyRef,
			coronalBaseCanvasRef: dummyRef,
			coronalOverlayCanvasRef: dummyRef,
			sagittalBaseCanvasRef: dummyRef,
			sagittalOverlayCanvasRef: dummyRef,
			panoBaseCanvasRef: dummyRef,
			panoOverlayCanvasRef: dummyRef,
			crossSectionBaseCanvasRef: dummyRef,
			crossSectionOverlayCanvasRef: dummyRef,
			handleCanvasDoubleClick: () => {},
			handleCanvasMouseDown: () => {},
			handleCanvasMouseMove: () => {},
			handleCanvasMouseUp: () => {},
			handleCanvasWheel: () => {},
			getCanvasCursor: () => "crosshair",
			crosshairMm: { x: 0, y: 0, z: 0 },
			currentVoxel: { x: 0, y: 0, z: 0 },
			slabMode: "single",
			slabThicknessMm: 1,
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			setObliqueAngles: () => {},
			handleFullResetViewport: () => {},
			activeRotationHandle: null,
			isShiftRotating: null,
			hoveredHandle: null,
			transforms: {
				axial: { zoom: 1, panX: 0, panY: 0 },
				coronal: { zoom: 1, panX: 0, panY: 0 },
				sagittal: { zoom: 1, panX: 0, panY: 0 },
				panoramic: { zoom: 1, panX: 0, panY: 0 },
				cross_section: { zoom: 1, panX: 0, panY: 0 },
			},
			windowWidth: 2600,
			windowLevel: 720,
			renderViewportOverlays: () => null,
			handlePanoMouseDown: () => {},
			handlePanoMouseMove: () => {},
			handlePanoMouseUp: () => {},
			handleCrossSectionMouseDown: () => {},
			handleCrossSectionMouseMove: () => {},
			handleCrossSectionMouseUp: () => {},
			dragImplantPart: null,
			hoveredImplantPart: null,
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			crossSections: [],
		};

		const html = renderToStaticMarkup(React.createElement(CbctMprViewportsGrid, props));
		assert.equal(html.includes('data-testid="cbct-progressive-load-bar"'), false);
		assert.equal(html.includes("Дозагружаем объём"), false);
		assert.ok(html.includes('data-testid="cbct-progressive-load-error-bar"'));
		assert.ok(html.includes('data-testid="cbct-progressive-load-retry-btn"'));
	});

	it("uses clean Russian copy for single-module TRG banner and non-truncated mobile nav tabs", () => {
		const banner = formatSmallFovSummaryBanner(
			evaluateCbctFov({
				physicalSizeMm: { x: 150, y: 150, z: 78 },
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			}),
		);
		assert.equal(banner, "Поле КТ 150×150×78 мм: высота ниже 110 мм для полного ТРГ. Просмотр доступен.");

		const navHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "coronal",
				onSelectMobileTab: () => {},
			}),
		);
		for (const fullLabel of ["Аксиал", "Коронал", "Сагиттал", "3D", "Панорама", "Имплантация", "Эндо"]) {
			assert.ok(navHtml.includes(`>${fullLabel}<`), `Missing tab label "${fullLabel}"`);
		}
		for (const ariaLabel of ["Аксиальный срез", "Корональный срез", "Сагиттальный срез"]) {
			assert.ok(navHtml.includes(`aria-label="${ariaLabel}"`), `Missing full aria-label "${ariaLabel}"`);
		}
		assert.equal(navHtml.includes("Аксиал."), false);
		assert.equal(navHtml.includes("Коронал."), false);
		assert.equal(navHtml.includes("Сагиттал."), false);
		assert.ok(navHtml.includes("overflow-x-auto"));
		assert.ok(navHtml.includes("min-h-[44px]"));
	});

function loadRealDemoCbctGeometry(): {
	readonly fullVol: CbctVoxelVolume;
	readonly previewVol: CbctVoxelVolume;
	readonly cols: number;
	readonly rows: number;
	readonly sliceCount: number;
	readonly dzStep: number;
	readonly widthMm: number;
	readonly depthMm: number;
	readonly heightMm: number;
} {
	const demoDir = [
		path.resolve(REPO_ROOT, "apps/api/data/radiology/demo_cbct"),
		path.resolve(REPO_ROOT, "apps/web/public/radiology/demo_cbct"),
	].find((d) => fs.existsSync(path.join(d, "manifest.json")));
	assert.ok(demoDir, "Real demo_cbct manifest.json must exist on disk");

	const manifestRaw: unknown = JSON.parse(fs.readFileSync(path.join(demoDir, "manifest.json"), "utf8"));
	assert.ok(manifestRaw && typeof manifestRaw === "object" && "slices" in manifestRaw && Array.isArray(manifestRaw.slices));
	const slices = manifestRaw.slices.filter((s): s is string => typeof s === "string" && s.endsWith(".dcm"));
	const firstSlice = slices[0];
	const secondSlice = slices[1];
	const lastSlice = slices[slices.length - 1];
	assert.ok(firstSlice && secondSlice && lastSlice, "demo_cbct must contain at least 2 DICOM slices");

	const readHeader = (name: string) => {
		const buf = fs.readFileSync(path.join(demoDir, name));
		return parseDicomSliceHeader(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
	};
	const firstHdr = readHeader(firstSlice);
	const secondHdr = readHeader(secondSlice);
	const lastHdr = readHeader(lastSlice);

	const z0 = computeSliceNormalDistance(firstHdr.imagePositionPatient, firstHdr.imageOrientationPatient, firstHdr.sliceLocationZ);
	const z1 = computeSliceNormalDistance(secondHdr.imagePositionPatient, secondHdr.imageOrientationPatient, secondHdr.sliceLocationZ);
	const zLast = computeSliceNormalDistance(lastHdr.imagePositionPatient, lastHdr.imageOrientationPatient, lastHdr.sliceLocationZ);
	const dzStep = Math.abs(z1 - z0);
	const widthMm = firstHdr.cols * firstHdr.pixelSpacing.x;
	const depthMm = firstHdr.rows * firstHdr.pixelSpacing.y;
	const heightMm = Math.abs(zLast - z0) + dzStep;

	const fullVol: CbctVoxelVolume = {
		id: "cbct-demo-full",
		dimensions: { width: firstHdr.cols, height: firstHdr.rows, depth: slices.length },
		spacingMm: { x: firstHdr.pixelSpacing.x, y: firstHdr.pixelSpacing.y, z: dzStep },
		originMm: { x: -widthMm * 0.5, y: -depthMm * 0.5, z: -heightMm * 0.5 },
		physicalSizeMm: { x: widthMm, y: depthMm, z: heightMm },
		data: new Int16Array(4),
		minHU: -1000,
		maxHU: 2000,
		isProgressivePreview: false,
		isDisposed: false,
	};
	const previewVol: CbctVoxelVolume = {
		...fullVol,
		id: "cbct-demo-preview",
		dimensions: { width: firstHdr.cols, height: firstHdr.rows, depth: 1 },
		physicalSizeMm: { x: widthMm, y: depthMm, z: dzStep },
		isProgressivePreview: true,
	};

	return {
		fullVol,
		previewVol,
		cols: firstHdr.cols,
		rows: firstHdr.rows,
		sliceCount: slices.length,
		dzStep,
		widthMm,
		depthMm,
		heightMm,
	};
}

	it("suppresses FOV alarms while streaming preview, measures real demo_cbct FOV from disk, and keeps MPR 3D banner-free", () => {
		const geo = loadRealDemoCbctGeometry();
		assert.equal(geo.sliceCount, 312);
		assert.equal(geo.cols, 600);
		assert.equal(geo.rows, 600);
		assert.equal(geo.dzStep, 0.25);
		assert.equal(geo.widthMm, 150);
		assert.equal(geo.depthMm, 150);
		assert.equal(geo.heightMm, 78);

		const realFullVol = geo.fullVol;
		const previewVol = geo.previewVol;

		const fullReport = evaluateCbctFov(realFullVol);
		assert.equal(fullReport.modules.panoramic.available, true);
		assert.equal(fullReport.modules.tmj.available, true);
		assert.equal("airway" in fullReport.modules, false);
		assert.equal(fullReport.modules.trg.available, false);
		assert.equal(resolveContextualCbctFovBanner(fullReport, "diagnostic"), null);
		assert.equal(resolveContextualCbctFovBanner(fullReport, "endo"), null);
		assert.equal(resolveContextualCbctFovBanner(fullReport, "volume3d"), null);
		assert.equal(resolveContextualCbctFovBanner(fullReport, "trg"), null);
		assert.equal(
			formatSmallFovSummaryBanner(fullReport),
			"Поле КТ 150×150×78 мм: высота ниже 110 мм для полного ТРГ. Просмотр доступен.",
		);

		const dummyRef = { current: null };
		const makeGridProps = (vol: CbctVoxelVolume, extra?: Partial<CbctMprViewportsGridProps>): CbctMprViewportsGridProps => ({
			isSidebarOpen: false,
			mobileActiveTab: "axial",
			volume: vol,
			dicomLoadingStatus: null,
			dicomProgress: 0,
			maximizedViewport: null,
			viewLayout: "quad_view",
			studioMode: "diagnostic",
			folderInputRef: dummyRef,
			zipInputRef: dummyRef,
			handleDicomFilesChange: () => {},
			onSelectMobileTab: () => {},
			activeViewport: "axial",
			setActiveViewport: () => {},
			handleToggleMaximize: () => {},
			axialBaseCanvasRef: dummyRef,
			axialOverlayCanvasRef: dummyRef,
			coronalBaseCanvasRef: dummyRef,
			coronalOverlayCanvasRef: dummyRef,
			sagittalBaseCanvasRef: dummyRef,
			sagittalOverlayCanvasRef: dummyRef,
			panoBaseCanvasRef: dummyRef,
			panoOverlayCanvasRef: dummyRef,
			crossSectionBaseCanvasRef: dummyRef,
			crossSectionOverlayCanvasRef: dummyRef,
			handleCanvasDoubleClick: () => {},
			handleCanvasMouseDown: () => {},
			handleCanvasMouseMove: () => {},
			handleCanvasMouseUp: () => {},
			handleCanvasWheel: () => {},
			getCanvasCursor: () => "crosshair",
			crosshairMm: { x: 0, y: 0, z: 0 },
			currentVoxel: { x: 0, y: 0, z: 0 },
			slabMode: "single",
			slabThicknessMm: 1,
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			setObliqueAngles: () => {},
			handleFullResetViewport: () => {},
			activeRotationHandle: null,
			isShiftRotating: null,
			hoveredHandle: null,
			transforms: {
				axial: { zoom: 1, panX: 0, panY: 0 },
				coronal: { zoom: 1, panX: 0, panY: 0 },
				sagittal: { zoom: 1, panX: 0, panY: 0 },
				panoramic: { zoom: 1, panX: 0, panY: 0 },
				cross_section: { zoom: 1, panX: 0, panY: 0 },
			},
			windowWidth: 2600,
			windowLevel: 720,
			renderViewportOverlays: () => null,
			handlePanoMouseDown: () => {},
			handlePanoMouseMove: () => {},
			handlePanoMouseUp: () => {},
			handleCrossSectionMouseDown: () => {},
			handleCrossSectionMouseMove: () => {},
			handleCrossSectionMouseUp: () => {},
			dragImplantPart: null,
			hoveredImplantPart: null,
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			crossSections: [],
			...extra,
		});

		// (a) Progressive preview: 0 premature FOV banners & 0 TRG dot while streaming or errored midway
		const streamingHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(previewVol, { dicomLoadingStatus: "Загружаем срезы: 1 из 312…", dicomProgress: 10 })),
		);
		assert.equal(streamingHtml.includes('data-testid="cbct-small-fov-banner"'), false);
		assert.equal(streamingHtml.includes('data-testid="cbct-mobile-tab-trg-fov-dot"'), false);

		const streamingErrorHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(previewVol, { dicomLoadError: "Ошибка сети" })),
		);
		assert.equal(streamingErrorHtml.includes('data-testid="cbct-small-fov-banner"'), false);

		// (b) Loaded demo_cbct on MPR 3D: 0px banner noise, quiet amber dot on TRG tab (desktop + mobile)
		const loadedMprHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(realFullVol)),
		);
		assert.equal(loadedMprHtml.includes('data-testid="cbct-small-fov-banner"'), false);
		const mobileDotMatch = loadedMprHtml.match(/<span[^>]*data-testid="cbct-mobile-tab-trg-fov-dot"[^>]*>/);
		assert.ok(mobileDotMatch && mobileDotMatch[0].includes("inline-block"), "Mobile TRG FOV dot must be inline-block to render non-zero size inside DenteButton truncate wrapper");

		const tabsPreviewHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderModeTabs, { studioMode: "diagnostic", onSelectStudioMode: () => {}, volume: previewVol }),
		);
		assert.equal(tabsPreviewHtml.includes('data-testid="cbct-tab-trg-fov-dot"'), false);

		const tabsFullHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderModeTabs, { studioMode: "diagnostic", onSelectStudioMode: () => {}, volume: realFullVol }),
		);
		const desktopDotMatch = tabsFullHtml.match(/<span[^>]*data-testid="cbct-tab-trg-fov-dot"[^>]*>/);
		assert.ok(desktopDotMatch && desktopDotMatch[0].includes("inline-block"), "Desktop TRG FOV dot must be inline-block to render non-zero size inside DenteButton truncate wrapper");
		assert.ok(tabsFullHtml.includes("150×150×78 мм"));

		// (c) Loaded demo_cbct on TRG mode: no duplicate cbct-small-fov-banner (CbctTrgFromCtWorkspace owns cbct-trg-fov-warning)
		const loadedTrgGridHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(realFullVol, { studioMode: "trg" })),
		);
		assert.equal(loadedTrgGridHtml.includes('data-testid="cbct-small-fov-banner"'), false);

		// (d) Coarse voxel warning IS shown globally on MPR 3D
		const coarseVol: CbctVoxelVolume = {
			...realFullVol,
			id: "cbct-coarse",
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		};
		const coarseMprHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(coarseVol)),
		);
		assert.ok(coarseMprHtml.includes('data-testid="cbct-small-fov-banner"'));
		assert.ok(coarseMprHtml.includes("Крупный воксель (0,5 мм)"));

		// (e) Small FOV panoramic warning IS shown when panoramic mode is active
		const smallPanoVol: CbctVoxelVolume = {
			...realFullVol,
			id: "cbct-small-pano",
			physicalSizeMm: { x: 60, y: 60, z: 60 },
		};
		assert.equal(
			renderToStaticMarkup(React.createElement(CbctMprViewportsGrid, makeGridProps(smallPanoVol, { studioMode: "diagnostic" }))).includes('data-testid="cbct-small-fov-banner"'),
			false,
		);
		assert.ok(
			renderToStaticMarkup(React.createElement(CbctMprViewportsGrid, makeGridProps(smallPanoVol, { studioMode: "panoramic" }))).includes("шириной от 80 мм"),
		);

		// (f) Mobile bottom bar hides implant defaults in diagnostic/panoramic/volume3d modes
		const diagBar = formatCbctMobileBottomBarSummary({
			studioMode: "diagnostic",
			activeToothFdi: "46",
			plannedImplantCount: 0,
			selectedDiameterMm: 4.0,
			selectedLengthMm: 10.0,
			displayBoneClass: "D2",
			displayTorque: "35–45 Н·см",
			volumeDimensions: realFullVol.dimensions,
			volumeSpacingMm: realFullVol.spacingMm,
			physicalSizeMm: realFullVol.physicalSizeMm,
			crosshairZMm: -3.5,
			cursorHu: 1114,
		});
		assert.equal(diagBar.primaryLabel, "MPR 3D · z -3,5 мм");
		assert.equal(diagBar.secondaryLabel, "Плотность 1114 HU");
		for (const forbidden of ["#46", "Ø4.0×10.0", "D2", "35–45 Н·см"]) {
			assert.equal(diagBar.primaryLabel.includes(forbidden), false);
			assert.equal(diagBar.secondaryLabel.includes(forbidden), false);
		}
	});

	it("renders non-empty Coronal/Sagittal slices from a 50% progressive voxelData buffer without copying Int16Array", () => {
		const w = 32;
		const h = 32;
		const d = 24;
		const sharedVoxelBuffer = new Int16Array(w * h * d).fill(-1000);
		// Fill middle 12 slices (50% decoded) with bone cylinder
		for (let z = 6; z < 18; z++) {
			for (let y = 8; y < 24; y++) {
				for (let x = 8; x < 24; x++) {
					sharedVoxelBuffer[z * w * h + y * w + x] = 1350;
				}
			}
		}
		const previewVol: CbctVoxelVolume = {
			id: "cbct-demo-42-preview",
			dimensions: { width: w, height: h, depth: d },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: -w * 0.25, y: -h * 0.25, z: -d * 0.25 },
			physicalSizeMm: { x: w * 0.5, y: h * 0.5, z: d * 0.5 },
			data: sharedVoxelBuffer,
			minHU: -1000,
			maxHU: 1350,
			isProgressivePreview: true,
			progressiveRevision: 1,
			loadedSliceCount: 12,
			isDisposed: false,
		};
		const updatedPreview: CbctVoxelVolume = {
			...previewVol,
			data: sharedVoxelBuffer,
			progressiveRevision: 2,
			loadedSliceCount: 16,
		};
		assert.equal(updatedPreview.data, sharedVoxelBuffer, "Progressive update must reuse the same Int16Array");
		assert.equal(updatedPreview.isProgressivePreview, true);
		assert.equal(updatedPreview.id, previewVol.id, "Progressive update must keep volume.id stable");

		const planes = syncExtractAllPlanes({
			volume: updatedPreview,
			crosshairMm: { x: 0, y: 0, z: 0 },
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			options: { windowWidth: 2600, windowLevel: 720, interpolation: "trilinear" },
		});
		const corRows = countPaintedRows(planes.coronal.data, planes.coronal.metadata.widthPx, planes.coronal.metadata.heightPx);
		const sagRows = countPaintedRows(planes.sagittal.data, planes.sagittal.metadata.widthPx, planes.sagittal.metadata.heightPx);
		assert.ok(corRows >= 10, `Expected 50% progressive coronal >=10 painted rows, got ${corRows}`);
		assert.ok(sagRows >= 10, `Expected 50% progressive sagittal >=10 painted rows, got ${sagRows}`);

		// Verify corner badge does not cover viewport center
		const dummyRef = { current: null };
		const html = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, {
				isSidebarOpen: false,
				mobileActiveTab: "coronal",
				volume: updatedPreview,
				dicomLoadingStatus: "Загружаем срезы: 16 из 24 · 67%",
				dicomProgress: 67,
				maximizedViewport: null,
				viewLayout: "quad_view",
				studioMode: "diagnostic",
				folderInputRef: dummyRef,
				zipInputRef: dummyRef,
				handleDicomFilesChange: () => {},
				activeViewport: "coronal",
				setActiveViewport: () => {},
				handleToggleMaximize: () => {},
				axialBaseCanvasRef: dummyRef,
				axialOverlayCanvasRef: dummyRef,
				coronalBaseCanvasRef: dummyRef,
				coronalOverlayCanvasRef: dummyRef,
				sagittalBaseCanvasRef: dummyRef,
				sagittalOverlayCanvasRef: dummyRef,
				panoBaseCanvasRef: dummyRef,
				panoOverlayCanvasRef: dummyRef,
				crossSectionBaseCanvasRef: dummyRef,
				crossSectionOverlayCanvasRef: dummyRef,
				handleCanvasDoubleClick: () => {},
				handleCanvasMouseDown: () => {},
				handleCanvasMouseMove: () => {},
				handleCanvasMouseUp: () => {},
				handleCanvasWheel: () => {},
				getCanvasCursor: () => "crosshair",
				crosshairMm: { x: 0, y: 0, z: 0 },
				currentVoxel: { x: 0, y: 0, z: 0 },
				slabMode: "single",
				slabThicknessMm: 1,
				obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
				setObliqueAngles: () => {},
				handleFullResetViewport: () => {},
				activeRotationHandle: null,
				isShiftRotating: null,
				hoveredHandle: null,
				transforms: {
					axial: { zoom: 1, panX: 0, panY: 0 },
					coronal: { zoom: 1, panX: 0, panY: 0 },
					sagittal: { zoom: 1, panX: 0, panY: 0 },
					panoramic: { zoom: 1, panX: 0, panY: 0 },
					cross_section: { zoom: 1, panX: 0, panY: 0 },
				},
				windowWidth: 2600,
				windowLevel: 720,
				renderViewportOverlays: () => null,
				handlePanoMouseDown: () => {},
				handlePanoMouseMove: () => {},
				handlePanoMouseUp: () => {},
				handleCrossSectionMouseDown: () => {},
				handleCrossSectionMouseMove: () => {},
				handleCrossSectionMouseUp: () => {},
				dragImplantPart: null,
				hoveredImplantPart: null,
				activeCrossSection: null,
				activeCrossSectionIdx: 0,
				crossSections: [],
			}),
		);
		assert.ok(html.includes('data-testid="cbct-progressive-viewport-badge-coronal"'));
		assert.ok(html.includes('data-testid="cbct-progressive-viewport-badge-sagittal"'));
		assert.ok(html.includes("bottom-2 left-2"));
		assert.ok(html.includes("Загружено 67%"));
		const extractLoadBarHtml = (markup: string): string => {
			const start = markup.indexOf('data-testid="cbct-progressive-load-bar"');
			assert.ok(start >= 0, "expected progressive load bar markup");
			return markup.slice(start, start + 1400).replace(/style="[^"]*"/g, "");
		};
		const textOnlyLoadBar = extractLoadBarHtml(html);
		const textPctMatches = textOnlyLoadBar.match(/67%/g) ?? [];
		assert.equal(textPctMatches.length, 2, "67% appears once in desktop status and once in compact mobile label, never duplicated beside desktop bar");
		assert.equal(textOnlyLoadBar.includes("tabular-nums"), false, "no separate right-hand % badge when status already contains %");

		const htmlNoPctStatus = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, {
				isSidebarOpen: false,
				mobileActiveTab: "coronal",
				volume: updatedPreview,
				dicomLoadingStatus: "Дозагрузка 3D-объёма",
				dicomProgress: 67,
				maximizedViewport: null,
				viewLayout: "quad_view",
				studioMode: "diagnostic",
				folderInputRef: dummyRef,
				zipInputRef: dummyRef,
				handleDicomFilesChange: () => {},
				activeViewport: "coronal",
				setActiveViewport: () => {},
				handleToggleMaximize: () => {},
				axialBaseCanvasRef: dummyRef,
				axialOverlayCanvasRef: dummyRef,
				coronalBaseCanvasRef: dummyRef,
				coronalOverlayCanvasRef: dummyRef,
				sagittalBaseCanvasRef: dummyRef,
				sagittalOverlayCanvasRef: dummyRef,
				panoBaseCanvasRef: dummyRef,
				panoOverlayCanvasRef: dummyRef,
				crossSectionBaseCanvasRef: dummyRef,
				crossSectionOverlayCanvasRef: dummyRef,
				handleCanvasDoubleClick: () => {},
				handleCanvasMouseDown: () => {},
				handleCanvasMouseMove: () => {},
				handleCanvasMouseUp: () => {},
				handleCanvasWheel: () => {},
				getCanvasCursor: () => "crosshair",
				crosshairMm: { x: 0, y: 0, z: 0 },
				currentVoxel: { x: 0, y: 0, z: 0 },
				slabMode: "single",
				slabThicknessMm: 1,
				obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
				setObliqueAngles: () => {},
				handleFullResetViewport: () => {},
				activeRotationHandle: null,
				isShiftRotating: null,
				hoveredHandle: null,
				transforms: {
					axial: { zoom: 1, panX: 0, panY: 0 },
					coronal: { zoom: 1, panX: 0, panY: 0 },
					sagittal: { zoom: 1, panX: 0, panY: 0 },
					panoramic: { zoom: 1, panX: 0, panY: 0 },
					cross_section: { zoom: 1, panX: 0, panY: 0 },
				},
				windowWidth: 2600,
				windowLevel: 720,
				renderViewportOverlays: () => null,
				handlePanoMouseDown: () => {},
				handlePanoMouseMove: () => {},
				handlePanoMouseUp: () => {},
				handleCrossSectionMouseDown: () => {},
				handleCrossSectionMouseMove: () => {},
				handleCrossSectionMouseUp: () => {},
				dragImplantPart: null,
				hoveredImplantPart: null,
				activeCrossSection: null,
				activeCrossSectionIdx: 0,
				crossSections: [],
			}),
		);
		const noPctText = extractLoadBarHtml(htmlNoPctStatus);
		assert.equal((noPctText.match(/67%/g) ?? []).length, 2, "shows single desktop % badge + compact mobile label when status omits %");
		assert.ok(noPctText.includes("font-sans tabular-nums"), "right-hand % badge uses font-sans tabular-nums without mono slashed zero");
	});

	it("throttles progressive updates for standard vs low-spec PCs and blocks updates when aborted or complete", () => {
		const std = resolveProgressiveUpdateCadence(false);
		const low = resolveProgressiveUpdateCadence(true);
		assert.ok(low.minIntervalMs > std.minIntervalMs, "low-spec interval must be longer than standard");
		assert.ok(low.minSlicesDelta > std.minSlicesDelta, "low-spec slice delta must be larger than standard");

		assert.equal(
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount: 60,
				lastPublishedDecodedCount: 1,
				totalSlices: 312,
				elapsedMs: std.minIntervalMs,
				cadence: std,
				isAborted: false,
			}),
			true,
		);
		// Blocked on AbortSignal
		assert.equal(
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount: 180,
				lastPublishedDecodedCount: 1,
				totalSlices: 312,
				elapsedMs: 5000,
				cadence: std,
				isAborted: true,
			}),
			false,
		);
		// Blocked when slice delta is too small
		assert.equal(
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount: 20,
				lastPublishedDecodedCount: 1,
				totalSlices: 312,
				elapsedMs: 5000,
				cadence: std,
				isAborted: false,
			}),
			false,
		);
		// Blocked when elapsed time is too short
		assert.equal(
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount: 120,
				lastPublishedDecodedCount: 1,
				totalSlices: 312,
				elapsedMs: 200,
				cadence: std,
				isAborted: false,
			}),
			false,
		);
		// Blocked at 100% because finalVol handles stabilization
		assert.equal(
			shouldPublishProgressiveVolumeUpdate({
				decodedSliceCount: 312,
				lastPublishedDecodedCount: 1,
				totalSlices: 312,
				elapsedMs: 5000,
				cadence: std,
				isAborted: false,
			}),
			false,
		);
	});

	it("re-uploads WebGL 3D texture when progressiveRevision advances with the same volume.id", () => {
		let texImage3dCalls = 0;
		const deletedTextures: unknown[] = [];
		const fakeTexture = { id: 0 };
		const mockGl: Parameters<GlVolumeUploadState["upload"]>[0] = {
			TEXTURE0: 0x84c0,
			TEXTURE_3D: 0x806f,
			TEXTURE_WRAP_S: 0x2802,
			TEXTURE_WRAP_T: 0x2803,
			TEXTURE_WRAP_R: 0x8072,
			TEXTURE_MIN_FILTER: 0x2801,
			TEXTURE_MAG_FILTER: 0x2800,
			CLAMP_TO_EDGE: 0x812f,
			NEAREST: 0x2600,
			MAX_3D_TEXTURE_SIZE: 0x8073,
			UNPACK_ROW_LENGTH: 0x0cf2,
			UNPACK_IMAGE_HEIGHT: 0x806e,
			UNPACK_SKIP_PIXELS: 0x0cf4,
			UNPACK_SKIP_ROWS: 0x0cf3,
			UNPACK_SKIP_IMAGES: 0x806d,
			UNPACK_ALIGNMENT: 0x0cf5,
			R16I: 0x8233,
			RED_INTEGER: 0x8d94,
			SHORT: 0x1402,
			isContextLost: () => false,
			getParameter: () => 512,
			createTexture: () => ({ id: ++fakeTexture.id }),
			deleteTexture: (t) => {
				deletedTextures.push(t);
			},
			activeTexture: () => {},
			bindTexture: () => {},
			texParameteri: () => {},
			pixelStorei: () => {},
			texImage3D: () => {
				texImage3dCalls += 1;
			},
		};

		const state = new GlVolumeUploadState();
		const volBase: CbctVoxelVolume = {
			id: "cbct-demo-stable",
			dimensions: { width: 8, height: 8, depth: 8 },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: -2, y: -2, z: -2 },
			physicalSizeMm: { x: 4, y: 4, z: 4 },
			data: new Int16Array(8 * 8 * 8).fill(-1000),
			minHU: -1000,
			maxHU: 1000,
			isProgressivePreview: true,
			progressiveRevision: 0,
			isDisposed: false,
		};

		assert.equal(state.upload(mockGl, volBase, 0), true);
		assert.equal(texImage3dCalls, 1);

		// Same volume.id + same progressiveRevision => cache hit (0 redundant uploads)
		assert.equal(state.upload(mockGl, { ...volBase }, 0), true);
		assert.equal(texImage3dCalls, 1);

		// Same volume.id + bumped progressiveRevision => re-uploads updated voxels
		assert.equal(state.upload(mockGl, { ...volBase, progressiveRevision: 1 }, 0), true);
		assert.equal(texImage3dCalls, 2);
		assert.equal(deletedTextures.length, 1);

		state.reset();
		assert.equal(state.uploadedProgressiveRevision, null);
	});

	it("renders calm Darkroom error card in CbctEmptyVolumeDropzone without pink fill or raw HTTP 500", () => {
		const dummyRef = { current: null };
		const html = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				folderInputRef: dummyRef,
				zipInputRef: dummyRef,
				dicomLoadError: "HTTP 500 при загрузке среза 190",
				onRetryDicomLoad: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="cbct-empty-load-error-banner"'));
		assert.ok(html.includes("bg-[var(--paper)]"));
		assert.ok(html.includes("border-[var(--line)]"));
		assert.ok(html.includes("border-l-[var(--bad-line)]"));
		assert.equal(html.includes("bg-[var(--bad-bg)]"), false);
		assert.equal(html.includes("HTTP 500"), false);
		assert.ok(html.includes("Повторить"));
		assert.ok(html.includes("max-md:min-h-[44px]"));

		const sanitized = sanitizeCbctLoadErrorDisplayRu("Failed to fetch");
		assert.equal(sanitized.includes("Failed to fetch"), false);
		assert.ok(sanitized.includes("связь"));
	});
});
