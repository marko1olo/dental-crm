import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { CBCT_HOUNSFIELD_PRESETS } from "../../cbctMprMath";
import { CLINICAL_RADIOLOGY_PRESETS } from "../../cbctLutMath";
import { CDVIEWER_CLINICAL_PRESETS } from "../../../dicom/VisiographWindowPresets";
import { mprClinicalPresets } from "../../../../imagingUiLabels";
import { CBCT_HOTKEY_DEFINITIONS } from "../../useCbctKeyboardShortcuts";
import { CbctVolume3DHeaderToolbar } from "../cbctVolume3D/CbctVolume3DHeaderToolbar";
import { CbctVolume3DViewport } from "../CbctVolume3DViewport";
import { CbctLeftToolDock } from "../../CbctLeftToolDock";
import { CbctHeaderBar } from "../CbctHeaderBar";
import { CbctMprGridMobileNav } from "../viewportsGrid/CbctMprGridMobileNav";
import { CbctMprGridWorkspaceRenderer } from "../viewportsGrid/CbctMprGridWorkspaceRenderer";
import type { CbctMprViewportsGridProps } from "../viewportsGrid/CbctMprGridProps";
import { CBCT_WORKSPACE_TABS } from "../cbctStudioTypes";
import { CbctDataPanel, estimateCbctBufferSizeMb } from "../data/CbctDataPanel";
import { CbctTmjWorkspace } from "../workspaces/CbctTmjWorkspace";
import { DEFAULT_OBLIQUE_ROTATION } from "../../cbctObliqueMatrixMath";
import { imagingViewerPlans } from "../../../../appHelpers/imagingModules/imagingViewerHelpers";

function makeCondylePhantom(opts?: {
	readonly width?: number;
	readonly height?: number;
	readonly depth?: number;
	readonly spacing?: number;
	readonly withCondyles?: boolean;
}): CbctVoxelVolume {
	const w = opts?.width ?? 100;
	const h = opts?.height ?? 70;
	const d = opts?.depth ?? 60;
	const sp = opts?.spacing ?? 1.0;
	const data = new Int16Array(w * h * d).fill(-1000);
	const ox = -w * 0.5 * sp;
	const oy = -h * 0.5 * sp;
	const oz = -d * 0.5 * sp;

	const placeSphere = (cx: number, cy: number, cz: number, r: number, hu: number) => {
		for (let z = 0; z < d; z++) {
			const wz = oz + z * sp;
			for (let y = 0; y < h; y++) {
				const wy = oy + y * sp;
				for (let x = 0; x < w; x++) {
					const wx = ox + x * sp;
					if (Math.hypot(wx - cx, wy - cy, wz - cz) <= r) {
						data[z * w * h + y * w + x] = hu;
					}
				}
			}
		}
	};

	const placeBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, hu: number) => {
		for (let z = 0; z < d; z++) {
			const wz = oz + z * sp;
			if (wz < z0 || wz > z1) continue;
			for (let y = 0; y < h; y++) {
				const wy = oy + y * sp;
				if (wy < y0 || wy > y1) continue;
				for (let x = 0; x < w; x++) {
					const wx = ox + x * sp;
					if (wx < x0 || wx > x1) continue;
					data[z * w * h + y * w + x] = hu;
				}
			}
		}
	};

	if (opts?.withCondyles !== false) {
		// Bilateral condyle heads (radius 5 mm) + surrounding glenoid fossa walls (2-3 mm joint space)
		for (const cx of [-30, 30]) {
			placeSphere(cx, 12, 8, 5, 950);
			placeBox(cx - 8, cx + 8, 3, 5, 2, 16, 1100); // Anterior wall (AJS ~ 2 mm)
			placeBox(cx - 8, cx + 8, 19, 21, 2, 16, 1100); // Posterior wall (PJS ~ 2 mm)
			placeBox(cx - 8, cx + 8, 6, 18, 15.5, 18, 1100); // Superior roof (SJS ~ 2.5 mm)
		}
	}

	return {
		id: `tmj-phantom-${w}x${h}x${d}`,
		dimensions: { width: w, height: h, depth: d },
		spacingMm: { x: sp, y: sp, z: sp },
		originMm: { x: ox, y: oy, z: oz },
		physicalSizeMm: { x: w * sp, y: h * sp, z: d * sp },
		data,
		minHU: -1000,
		maxHU: 1100,
		isCalibrated: true,
		isDisposed: false,
	};
}

describe("Package A — Airway UI Purge, Compact Header, TMJ Workspace & Data Panel", () => {
	it("1. removes airway/Дых. пути from visible clinical presets, toolbars, 3D HUD, and shortcut copy", () => {
		assert.equal(CLINICAL_RADIOLOGY_PRESETS.some((p) => p.id === "airway" || /дых/i.test(p.label)), false);
		assert.equal(CDVIEWER_CLINICAL_PRESETS.some((p) => p.id === "airway" || /дых/i.test(p.label)), false);
		assert.equal(mprClinicalPresets.some((p) => p.id === "airway" || /дых/i.test(p.title)), false);
		assert.equal(imagingViewerPlans.ceph.presets.includes("airway"), false);
		assert.equal(CBCT_HOUNSFIELD_PRESETS.some((p) => p.id === "airways_sinus" && p.label.includes("ЛОР")), false);
		assert.equal(CBCT_HOTKEY_DEFINITIONS.some((h) => /airways/i.test(h.descriptionRu)), false);

		const toolbarHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DHeaderToolbar, {
				activePreset: "skull",
				onSelectPreset: () => {},
				isPresetOpen: true,
				onTogglePresetOpen: () => {},
				isProjectionsMenuOpen: false,
				onToggleProjectionsMenuOpen: () => {},
				onSetOrientation: () => {},
				onSelectExtraProjection: () => {},
				isCoronalActive: true,
				isSagittalActive: false,
				isIsometricActive: false,
				isExtraActive: false,
				isAngleNear: () => false,
				isClippingOpen: false,
				hasActiveClipping: false,
				onToggleClipping: () => {},
				implantCountMode: "quad",
				onToggleImplantCountMode: () => {},
				isMarActive: true,
				onToggleMarActive: () => {},
				onResetCamera: () => {},
			}),
		);
		assert.equal(toolbarHtml.includes('data-testid="cbct-3d-quick-preset-airway"'), false);
		assert.equal(toolbarHtml.includes('data-testid="cbct-preset-chip-airway"'), false);
		assert.equal(/дыхательн|дых\. пути/i.test(toolbarHtml), false);

		const vol = makeCondylePhantom();
		const viewportHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DViewport, {
				volume: vol,
				initialPreset: "airway",
			}),
		);
		assert.equal(viewportHtml.includes('data-testid="cbct-airway-analysis-hud"'), false);
		assert.equal(/дыхательные пути/i.test(viewportHtml), false);

		const dockHtml = renderToStaticMarkup(
			React.createElement(CbctLeftToolDock, {
				activeTool: "crosshair",
				onSelectTool: () => {},
			}),
		);
		assert.equal(dockHtml.includes("Дых. пути"), false);
	});

	it("2. CBCT header keeps 1-line 44px geometry with short tabs, ВНЧС, compare button, single right-panel toggle, and mobile overflow menu items", () => {
		const tabLabels = CBCT_WORKSPACE_TABS.map((t) => t.shortLabel);
		assert.deepEqual(tabLabels, ["MPR 3D", "Панорама", "Эндо", "Имплант", "3D", "ВНЧС", "ТРГ"]);

		const html = renderToStaticMarkup(
			React.createElement(CbctHeaderBar, {
				modalId: "pkg-a-header",
				patientDisplayName: "Захаров Иван Дмитриевич",
				resolvedPatientName: "Захаров Иван Дмитриевич",
				loadedSliceCount: 312,
				volume: makeCondylePhantom(),
				studioMode: "tmj",
				handleSelectStudioMode: () => {},
				handleExportToEmr: () => {},
				isSidebarOpen: false,
				setIsSidebarOpen: () => {},
				isStudioMenuOpen: false,
				setIsStudioMenuOpen: () => {},
				studioMenuRef: { current: null },
				handleResetAll: () => {},
				handleAutoDetectArch: () => {},
				showDentalArch: true,
				setShowDentalArch: () => {},
				handleExportPdfReport: () => {},
				maximizedViewport: null,
				setMaximizedViewport: () => {},
				viewLayout: "quad_view",
				setViewLayout: () => {},
				isFullscreen: false,
				handleToggleFullscreenModal: () => {},
				onClose: () => {},
				onOpenComparisonSplit: () => {},
			}),
		);

		assert.ok(html.includes("h-11 min-h-[44px]"));
		assert.ok(html.includes("sm:min-w-[116px]"));
		assert.ok(html.includes('data-testid="cbct-mode-tmj-btn"'));
		assert.ok(html.includes(">ВНЧС<"));
		assert.ok(html.includes('data-testid="cbct-header-compare-btn"'));
		assert.ok(html.includes('data-testid="cbct-header-toggle-sidebar-btn"'));
		assert.equal(html.includes('data-testid="cbct-inspector-tabs"'), false);
		assert.equal(html.includes('data-testid="cbct-header-inspector-tab-'), false);
		assert.equal(html.includes("..."), false);

		const openMenuHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderBar, {
				modalId: "pkg-a-header-open",
				patientDisplayName: "Захаров Иван Дмитриевич",
				resolvedPatientName: "Захаров Иван Дмитриевич",
				loadedSliceCount: 312,
				volume: makeCondylePhantom(),
				studioMode: "diagnostic",
				handleSelectStudioMode: () => {},
				handleExportToEmr: () => {},
				isSidebarOpen: false,
				setIsSidebarOpen: () => {},
				isStudioMenuOpen: true,
				setIsStudioMenuOpen: () => {},
				studioMenuRef: { current: null },
				handleResetAll: () => {},
				handleAutoDetectArch: () => {},
				showDentalArch: true,
				setShowDentalArch: () => {},
				handleExportPdfReport: () => {},
				maximizedViewport: null,
				setMaximizedViewport: () => {},
				viewLayout: "quad_view",
				setViewLayout: () => {},
				isFullscreen: false,
				handleToggleFullscreenModal: () => {},
				onClose: () => {},
				onOpenComparisonSplit: () => {},
			}),
		);
		assert.ok(openMenuHtml.includes('data-testid="cbct-mobile-menu-tools-3d-btn"'));
		assert.ok(openMenuHtml.includes('data-testid="cbct-mobile-menu-compare-btn"'));
		assert.ok(openMenuHtml.includes('data-testid="cbct-mobile-menu-export-a4-btn"'));
		assert.ok(openMenuHtml.includes("max-md:min-h-[44px]"));

		const mobileHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "axial",
				studioMode: "tmj",
				onSelectMobileTab: () => {},
				onSelectStudioMode: () => {},
			}),
		);
		assert.ok(mobileHtml.includes('data-testid="cbct-mobile-tab-tmj"'));
		assert.ok(mobileHtml.includes("min-h-[44px]"));
	});

	it("3. CbctDataPanel renders honest empty state, FOV/voxel/HU/buffer MB, clinicTimezone date, and uncalibrated warning", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(CbctDataPanel, {
				volume: null,
				onImportFolder: () => {},
				onImportZip: () => {},
				onImportVolumeFile: () => {},
				onOpenPatientBind: () => {},
				onClearCache: () => {},
			}),
		);
		assert.ok(emptyHtml.includes('data-testid="cbct-data-panel-empty"'));
		assert.ok(emptyHtml.includes("0,0 МБ"));
		assert.ok(emptyHtml.includes("Не привязан"));
		assert.ok(emptyHtml.includes("Папка DICOM"));
		assert.ok(emptyHtml.includes("ZIP-архив"));
		assert.ok(emptyHtml.includes("NIfTI / NRRD / MHD"));
		assert.ok(emptyHtml.includes("Привязать к пациенту"));
		assert.ok(emptyHtml.includes("Очистить кэш КЛКТ"));
		assert.equal(estimateCbctBufferSizeMb(null), 0);

		const heavyVol: CbctVoxelVolume = {
			id: "vol-heavy-uncal",
			dimensions: { width: 512, height: 512, depth: 512 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: -64, y: -64, z: -64 },
			physicalSizeMm: { x: 128, y: 128, z: 128 },
			data: null,
			minHU: 0,
			maxHU: 4095,
			bitsStored: 16,
			isCalibrated: false,
			isDisposed: false,
		};
		assert.equal(estimateCbctBufferSizeMb(heavyVol), 256);

		// Midnight UTC boundary: 2026-01-01T22:00:00Z is 02.01.2026 01:00 in Europe/Moscow!
		const mskHtml = renderToStaticMarkup(
			React.createElement(CbctDataPanel, {
				volume: heavyVol,
				studyDateIso: "2026-01-01T22:00:00Z",
				clinicTimezone: "Europe/Moscow",
				patientId: "pat-1",
				patientFullName: "Смирнова Анна",
				technicalInfo: {
					seriesUid: "1.2.3",
					studyUid: "1.2.4",
					modality: "CBCT",
					deviceModel: "Carestream CS 8100 3D",
					transferSyntaxLabel: "Explicit VR",
					fileCount: 512,
					skippedCount: 3,
					shapeIjk: [512, 512, 512],
					voxelSpacingMm: [0.25, 0.25, 0.25],
					hasMissingSpacing: false,
					kvp: 90,
					tubeCurrentMa: 5,
					exposureMs: 12000,
					dicomWindowCenter: null,
					dicomWindowWidth: null,
					histogramFitHu: null,
					warnings: ["Пропущено 3 служебных кадра"],
				},
				onExportSnapshot: () => {},
				onExportProtocolA4: () => {},
				onExportBoneMesh: () => {},
				onExportNifti: () => {},
			}),
		);
		assert.ok(mskHtml.includes("128,0×128,0×128,0 мм"));
		assert.ok(mskHtml.includes("0,25×0,25×0,25 мм"));
		assert.ok(mskHtml.includes("512×512×512"));
		assert.ok(mskHtml.includes("0…4095 HU"));
		assert.ok(mskHtml.includes('data-testid="cbct-data-bit-depth">16 бит</dd>'));
		assert.ok(mskHtml.includes("Объём в памяти"));
		assert.equal(mskHtml.includes("4 ГБ ОЗУ"), false);
		assert.ok(mskHtml.includes('data-testid="cbct-data-uncalibrated-warning"'));
		assert.ok(mskHtml.includes("256,0 МБ"));
		assert.ok(mskHtml.includes("02.01.2026 01:00"), "Expected Moscow timezone date 02.01.2026 01:00");
		assert.ok(mskHtml.includes("Привязан"));
		assert.ok(mskHtml.includes("Смирнова Анна"));
		assert.ok(mskHtml.includes("Carestream CS 8100 3D"));
		assert.ok(mskHtml.includes("512 (пропущено 3)"));
		assert.ok(mskHtml.includes("Снимок экрана"));
		assert.ok(mskHtml.includes("Протокол А4"));
		assert.ok(mskHtml.includes("3D-модель кости"));
		assert.ok(mskHtml.includes('data-testid="cbct-data-export-more"'));
		assert.ok(mskHtml.includes("Объём NIfTI"));

		const utcHtml = renderToStaticMarkup(
			React.createElement(CbctDataPanel, {
				volume: heavyVol,
				studyDateIso: "2026-01-01T22:00:00Z",
				clinicTimezone: "UTC",
			}),
		);
		assert.ok(utcHtml.includes("01.01.2026 22:00"), "Expected UTC timezone date 01.01.2026 22:00");
	});

	it("4. CbctTmjWorkspace handles empty volume, non-blocking small FOV, real condyle math, and grid routing", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(CbctTmjWorkspace, { volume: null }),
		);
		assert.ok(emptyHtml.includes('data-testid="cbct-workspace-tmj-empty"'));

		// Zero spacing guard must show empty state safely instead of dividing by zero
		const zeroSpacingVol: CbctVoxelVolume = {
			...makeCondylePhantom({ width: 10, height: 10, depth: 10, withCondyles: false }),
			spacingMm: { x: 0, y: 0, z: 0 },
		};
		const zeroSpacingHtml = renderToStaticMarkup(
			React.createElement(CbctTmjWorkspace, { volume: zeroSpacingVol }),
		);
		assert.ok(zeroSpacingHtml.includes('data-testid="cbct-workspace-tmj-empty"'));

		// Small FOV (60x60x40 mm) must show quiet warning banner WITHOUT blocking viewports
		const smallVol = makeCondylePhantom({ width: 60, height: 60, depth: 40, spacing: 1.0, withCondyles: false });
		const smallHtml = renderToStaticMarkup(
			React.createElement(CbctTmjWorkspace, {
				volume: smallVol,
				initialRightSeedMm: { x: -15, y: 10, z: 5 },
				initialLeftSeedMm: { x: 15, y: 10, z: 5 },
			}),
		);
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-fov-warning"'));
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-viewport-right-sagittal"'));
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-viewport-right-coronal"'));
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-viewport-left-sagittal"'));
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-viewport-left-coronal"'));
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-error-right"'));
		assert.ok(smallHtml.includes('data-testid="cbct-tmj-asymmetry-pending"'));

		// Bilateral condyle phantom produces real AJS/SJS/PJS and asymmetry card
		const condyleVol = makeCondylePhantom({ withCondyles: true });
		const fullHtml = renderToStaticMarkup(
			React.createElement(CbctTmjWorkspace, {
				volume: condyleVol,
				initialRightSeedMm: { x: -30, y: 12, z: 8 },
				initialLeftSeedMm: { x: 30, y: 12, z: 8 },
				boneThresholdHu: 300,
			}),
		);
		assert.equal(fullHtml.includes('data-testid="cbct-tmj-fov-warning"'), false);
		assert.ok(fullHtml.includes("Передняя щель"));
		assert.ok(fullHtml.includes("Верхняя щель"));
		assert.ok(fullHtml.includes("Задняя щель"));
		assert.ok(fullHtml.includes('data-testid="cbct-tmj-asymmetry-card"'));
		assert.ok(fullHtml.includes("Симметрия"));

		// Wired in CbctMprGridWorkspaceRenderer
		const dummyRef = { current: null };
		const gridProps: CbctMprViewportsGridProps = {
			isSidebarOpen: false,
			mobileActiveTab: "axial",
			volume: condyleVol,
			dicomLoadingStatus: null,
			dicomProgress: 0,
			maximizedViewport: null,
			viewLayout: "quad_view",
			studioMode: "tmj",
			folderInputRef: dummyRef,
			zipInputRef: dummyRef,
			handleDicomFilesChange: () => {},
			activeViewport: "sagittal",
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
		const routedHtml = renderToStaticMarkup(React.createElement(CbctMprGridWorkspaceRenderer, gridProps));
		assert.ok(routedHtml.includes('data-testid="cbct-workspace-tmj-root"'));
	});
});
