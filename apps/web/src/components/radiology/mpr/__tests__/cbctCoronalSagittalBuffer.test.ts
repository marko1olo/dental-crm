import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../../cbctObliqueMatrixMath";
import { buildVolumeFromDicomBuffers } from "../../realDicomVolumeLoader";
import { syncExtractAllPlanes } from "../workerBridge/syncFallbackReslice";
import { CbctMprViewportsGrid } from "../CbctMprViewportsGrid";
import type { CbctMprViewportsGridProps } from "../viewportsGrid/CbctMprGridProps";
import { CbctMprGridMobileNav } from "../viewportsGrid/CbctMprGridMobileNav";
import { evaluateCbctFov, formatSmallFovSummaryBanner } from "../cbctFovAwareness";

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
		const demoDir = path.resolve(process.cwd(), "apps/api/data/radiology/demo_cbct");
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
		assert.equal(banner, "Область КТ 150×150 мм недостаточна для расчёта ТРГ.");

		const navHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "coronal",
				onSelectMobileTab: () => {},
			}),
		);
		for (const fullLabel of ["Аксиальный", "Корональный", "Сагиттальный", "3D", "Панорама", "Имплантация", "Эндо"]) {
			assert.ok(navHtml.includes(`>${fullLabel}<`), `Missing full tab label "${fullLabel}"`);
		}
		assert.ok(navHtml.includes("overflow-x-auto"));
		assert.ok(navHtml.includes("min-h-[44px]"));
	});
});
