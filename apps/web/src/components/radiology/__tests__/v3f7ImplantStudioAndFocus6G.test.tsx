import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { executeCrossSectionMouseMove } from "../mpr/curvedViewport/handlers/crossSectionMouseMoveLogic";
import { computeAnatomicalCtFocusFrame } from "../mpr/curvedViewport/handlers/panoramicCrosshairSync";
import { renderImplantProjection } from "../mpr/curvedOverlay/panoramicImplantRenderer";
import {
	DEFAULT_VIEWPORT_TRANSFORM,
	createEmptyCbctVolume,
} from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	type CrossSectionSliceData,
	type PanoramicReconstructionResult,
} from "../dentalCurveEngine";
import { STANDARD_IMPLANT_CATALOG } from "../implantSafetyEngine";
import { DicomClippingRoiPanel } from "../../imaging/dicomToolboxRibbonModules/DicomClippingRoiPanel";
import { CbctHeaderExportActions } from "../mpr/header/CbctHeaderExportActions";
import { ImplantPoseControls } from "../mpr/workspaces/modules/implant/ImplantPoseControls";
import { ImplantWorkspaceTopBar } from "../mpr/workspaces/modules/implant/ImplantWorkspaceTopBar";
import { CrossSectionCard } from "../mpr/workspaces/implant/grid/CrossSectionCard";
import { CbctMprGridMobileNav } from "../mpr/viewportsGrid/CbctMprGridMobileNav";
import { createPlannedImplantAtSite, parseNearestToothFdi } from "../studioModal/useImplantAxisProState";
import { PanoramicWorkspace } from "../mpr/workspaces/PanoramicWorkspace";
import { PanoramicCrossSectionToolbar } from "../mpr/workspaces/panoramicGrid/PanoramicCrossSectionToolbar";
import type { UseCbctCurvedViewportHandlersParams } from "../mpr/curvedViewport/types";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";

function makeFakeCrossSection(): CrossSectionSliceData {
	return {
		sliceIndex: 10,
		toothIndex: 2,
		nearestToothFdi: "46",
		distanceAlongArchMm: 35,
		centerPointMm: { x: -25, y: -24, z: -6 },
		tangentVector2D: { x: 0, y: -1 },
		normalVector2D: { x: -1, y: 0 },
		widthMm: 24,
		heightMm: 34,
		widthPx: 96,
		heightPx: 136,
		pixelSpacingMm: 0.25,
		pixelData: new Uint8ClampedArray(96 * 136 * 4),
	};
}

function makeFakeCanvas(width: number, height: number): HTMLCanvasElement {
	const stub: {
		width: number;
		height: number;
		getBoundingClientRect: () => DOMRect;
	} = {
		width,
		height,
		getBoundingClientRect: () => ({
			left: 0,
			top: 0,
			right: width,
			bottom: height,
			width,
			height,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		}),
	};
	return stub as unknown as HTMLCanvasElement;
}

describe("V3-F7 Implant Studio Drag Invariance, Anatomical Focus & Clean UI 6G Suite", () => {
	it("1. Cross-section implant drag does not suffer stale-closure drift across repeated mousemoves", () => {
		let curXOffset = 0.0;
		let curDepth = 2.0;
		let curAng = 0.0;
		let dragStartState = {
			clientX: 100,
			clientY: 100,
			startX: 0.0,
			startY: 2.0,
			startAng: 0.0,
		};

		const fakeCanvas = makeFakeCanvas(200, 200);
		const slice = makeFakeCrossSection();
		const spec = STANDARD_IMPLANT_CATALOG[0];
		assert.ok(spec, "Standard implant catalog must contain at least one spec");

		// Simulate 20 incremental mousemove calls (+2 px X per step = +40 px total; at 0.25 mm/px => wait pxSpacing * dx = +10.0 clamped to 8.0 or +16px => +4.0 mm)
		for (let step = 1; step <= 16; step++) {
			const params: UseCbctCurvedViewportHandlersParams = {
				volume: createEmptyCbctVolume(16, 16, 16, 0.5, -1000),
				nervePoints: [],
				setNervePoints: () => {},
				activeTool: "crosshair",
				studioMode: "implant",
				windowWidth: 4000,
				setWindowWidth: () => {},
				windowLevel: 500,
				setWindowLevel: () => {},
				transforms: {
					axial: DEFAULT_VIEWPORT_TRANSFORM,
					coronal: DEFAULT_VIEWPORT_TRANSFORM,
					sagittal: DEFAULT_VIEWPORT_TRANSFORM,
					panoramic: DEFAULT_VIEWPORT_TRANSFORM,
					cross_section: DEFAULT_VIEWPORT_TRANSFORM,
				},
				setTransforms: () => {},
				crosshairMm: { x: 0, y: 0, z: 0 },
				setCrosshairMm: () => {},
				archCurve: buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
				panoramicData: null,
				crossSections: [slice],
				activeCrossSection: slice,
				setActiveCrossSectionIdx: () => {},
				currentImplantSpec: spec,
				implantEntryXOffsetMm: curXOffset,
				setImplantEntryXOffsetMm: (v) => {
					curXOffset = typeof v === "function" ? v(curXOffset) : v;
				},
				implantEntryDepthMm: curDepth,
				setImplantEntryDepthMm: (v) => {
					curDepth = typeof v === "function" ? v(curDepth) : v;
				},
				implantAngulationDeg: curAng,
				setImplantAngulationDeg: (v) => {
					curAng = typeof v === "function" ? v(curAng) : v;
				},
				hoveredImplantPart: null,
				setHoveredImplantPart: () => {},
				dragImplantPart: "body",
				setDragImplantPart: () => {},
				crossSectionDragStart: dragStartState,
				setCrossSectionDragStart: (next) => {
					dragStartState = typeof next === "function" ? next(dragStartState)! : next!;
				},
				setSelectedMeasurement: () => {},
				handleSelectTooth: () => {},
				panoCanvasRef: { current: null },
				crossSectionCanvasRef: { current: fakeCanvas },
				isDraggingWL: null,
				setIsDraggingWL: () => {},
				isPanning: null,
				setIsPanning: () => {},
				isDraggingZoom: null,
				setIsDraggingZoom: () => {},
				hasDraggedZoomRef: { current: false },
				rulers: [],
				setRulers: () => {},
				activeRuler: null,
				setActiveRuler: () => {},
				angles: [],
				setAngles: () => {},
				activeAngle: null,
				setActiveAngle: () => {},
				hoveredMeasurementHandle: null,
				setHoveredMeasurementHandle: () => {},
				draggingMeasurementHandle: null,
				setDraggingMeasurementHandle: () => {},
			};

			const evt = {
				clientX: 100 + step,
				clientY: 100,
				shiftKey: false,
				currentTarget: fakeCanvas,
			} as unknown as React.MouseEvent<HTMLCanvasElement>;

			executeCrossSectionMouseMove(
				evt,
				params,
				() => ({ x: 0, y: 0, z: 0 }),
			);
		}

		// With frozen pointerdown snapshot: 16 px * 0.25 mm/px = exact +4.0 mm displacement (no cumulative stale drift!)
		assert.equal(curXOffset, 4.0);
		assert.equal(curDepth, 2.0);

		// Also verify Shift precision (0.1 mm quantization) from +1 px delta:
		const shiftEvt = {
			clientX: 101,
			clientY: 101,
			shiftKey: true,
			currentTarget: fakeCanvas,
		} as unknown as React.MouseEvent<HTMLCanvasElement>;
		executeCrossSectionMouseMove(
			shiftEvt,
			{
				volume: null,
				nervePoints: [],
				setNervePoints: () => {},
				activeTool: "crosshair",
				studioMode: "implant",
				windowWidth: 4000,
				setWindowWidth: () => {},
				windowLevel: 500,
				setWindowLevel: () => {},
				transforms: {
					axial: DEFAULT_VIEWPORT_TRANSFORM,
					coronal: DEFAULT_VIEWPORT_TRANSFORM,
					sagittal: DEFAULT_VIEWPORT_TRANSFORM,
					panoramic: DEFAULT_VIEWPORT_TRANSFORM,
					cross_section: DEFAULT_VIEWPORT_TRANSFORM,
				},
				setTransforms: () => {},
				crosshairMm: { x: 0, y: 0, z: 0 },
				setCrosshairMm: () => {},
				archCurve: buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
				panoramicData: null,
				crossSections: [slice],
				activeCrossSection: slice,
				setActiveCrossSectionIdx: () => {},
				currentImplantSpec: spec,
				implantEntryXOffsetMm: curXOffset,
				setImplantEntryXOffsetMm: (v) => {
					curXOffset = typeof v === "function" ? v(curXOffset) : v;
				},
				implantEntryDepthMm: curDepth,
				setImplantEntryDepthMm: (v) => {
					curDepth = typeof v === "function" ? v(curDepth) : v;
				},
				implantAngulationDeg: curAng,
				setImplantAngulationDeg: () => {},
				hoveredImplantPart: null,
				setHoveredImplantPart: () => {},
				dragImplantPart: "body",
				setDragImplantPart: () => {},
				crossSectionDragStart: { clientX: 100, clientY: 100, startX: 0, startY: 2.0, startAng: 0 },
				setCrossSectionDragStart: () => {},
				setSelectedMeasurement: () => {},
				handleSelectTooth: () => {},
				panoCanvasRef: { current: null },
				crossSectionCanvasRef: { current: fakeCanvas },
				isDraggingWL: null,
				setIsDraggingWL: () => {},
				isPanning: null,
				setIsPanning: () => {},
				isDraggingZoom: null,
				setIsDraggingZoom: () => {},
				hasDraggedZoomRef: { current: false },
				rulers: [],
				setRulers: () => {},
				activeRuler: null,
				setActiveRuler: () => {},
				angles: [],
				setAngles: () => {},
				activeAngle: null,
				setActiveAngle: () => {},
				hoveredMeasurementHandle: null,
				setHoveredMeasurementHandle: () => {},
				draggingMeasurementHandle: null,
				setDraggingMeasurementHandle: () => {},
			},
			() => ({ x: 0, y: 0, z: 0 }),
		);
		assert.equal(curXOffset, 0.3);
		assert.equal(curDepth, 2.3);
	});

	it("2. Computes anatomical CT focus frame preserving viewport pan/zoom transforms", () => {
		const slice = makeFakeCrossSection();
		const frame = computeAnatomicalCtFocusFrame([slice], 0, { x: -25, y: -24, z: -6 });
		assert.ok(frame !== null);
		assert.equal(frame.distanceAlongArchMm, 35);
		assert.equal(frame.preserveViewportTransform, true);
		assert.deepEqual(frame.normal2D, { x: -1, y: 0 });
		assert.deepEqual(frame.tangent2D, { x: 0, y: -1 });
	});

	it("3. Renders real mesio-distal tilt & Crown-Down ray onto OPG canvas", () => {
		const recordedLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
		let curX = 0;
		let curY = 0;
		const mockCtx = {
			strokeStyle: "",
			fillStyle: "",
			lineWidth: 1,
			save() {},
			restore() {},
			setLineDash() {},
			beginPath() {},
			closePath() {},
			fill() {},
			stroke() {},
			moveTo(x: number, y: number) {
				curX = x;
				curY = y;
			},
			lineTo(x: number, y: number) {
				recordedLines.push({ x1: curX, y1: curY, x2: x, y2: y });
				curX = x;
				curY = y;
			},
		} as unknown as CanvasRenderingContext2D;

		const slice = makeFakeCrossSection();
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");
		const pano: PanoramicReconstructionResult = {
			widthPx: 600,
			heightPx: 250,
			focalThicknessMm: 12,
			heightMm: 74,
			centerZMm: -6,
			pixelData: new Uint8ClampedArray(600 * 250 * 4),
			toothMarkersOnPano: [],
		};

		renderImplantProjection(
			mockCtx,
			slice,
			{
				entry3D: { x: -25, y: -24, z: -4 },
				apex3D: { x: -25, y: -24, z: -14 },
				platformDiameterMm: 4.0,
				apexDiameterMm: 3.2,
			},
			pano,
			arch,
			{ isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 3.5, clinicalMessageRu: "OK" },
			{ showVirtualCrown: true, crownHeightMm: 8.5, abutmentAngleDeg: 30, mesioDistalDeg: 28 },
		);

		// Confirm centerline visually tilts vs straight 0° baseline along mesioDistalDeg=28°
		const straightLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
		let sCurX = 0;
		let sCurY = 0;
		const straightCtx = {
			strokeStyle: "",
			fillStyle: "",
			lineWidth: 1,
			save() {},
			restore() {},
			setLineDash() {},
			beginPath() {},
			closePath() {},
			fill() {},
			stroke() {},
			moveTo(x: number, y: number) {
				sCurX = x;
				sCurY = y;
			},
			lineTo(x: number, y: number) {
				straightLines.push({ x1: sCurX, y1: sCurY, x2: x, y2: y });
				sCurX = x;
				sCurY = y;
			},
		} as unknown as CanvasRenderingContext2D;

		renderImplantProjection(
			straightCtx,
			slice,
			{
				entry3D: { x: -25, y: -24, z: -4 },
				apex3D: { x: -25, y: -24, z: -14 },
				platformDiameterMm: 4.0,
				apexDiameterMm: 3.2,
			},
			pano,
			arch,
			{ isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 3.5, clinicalMessageRu: "OK" },
			{ showVirtualCrown: true, crownHeightMm: 8.5, abutmentAngleDeg: 30, mesioDistalDeg: 0 },
		);

		const tiltedSegment = recordedLines.find((seg) => Math.abs(seg.x2 - seg.x1) > 4 && Math.abs(seg.y2 - seg.y1) > 10);
		assert.notEqual(tiltedSegment, undefined, "OPG implant centerline must visually tilt along mesioDistalDeg");
		const straightVertical = straightLines.find((seg) => Math.abs(seg.y2 - seg.y1) > 10);
		assert.notEqual(straightVertical, undefined, "0° baseline centerline must render vertical axis");
		const tiltedDx = tiltedSegment ? Math.abs(tiltedSegment.x2 - tiltedSegment.x1) : 0;
		const straightDx = straightVertical ? Math.abs(straightVertical.x2 - straightVertical.x1) : 0;
		assert.equal(tiltedDx > straightDx + 4, true, "28° tilt must produce strictly larger horizontal delta than 0°");
	});

	it("4. DicomClippingRoiPanel & ImplantPoseControls render clean Semantic UI (no #0b1120/#1e293b/043/VATECH)", () => {
		const roiHtml = renderToString(
			React.createElement(DicomClippingRoiPanel, {
				panelRef: { current: null },
				clippingPlane: "sagittal",
				onChangeClippingPlane: () => {},
				clippingRef: "arch_center",
				onChangeClippingRef: () => {},
				clippingDir: "right",
				onChangeClippingDir: () => {},
				isClippingApplied: false,
				onToggleClipping: () => {},
				onClose: () => {},
				activePreset: "remove_antagonist",
				onApplyPreset: () => {},
			}),
		);
		assert.ok(roiHtml.includes("Обрезка области интереса"));
		assert.ok(roiHtml.includes("Вся челюсть"));
		assert.ok(roiHtml.includes("Сегмент зуба"));
		assert.ok(roiHtml.includes("Убрать противоположную челюсть"));
		assert.equal(roiHtml.includes("#0b1120"), false);
		assert.equal(roiHtml.includes("#1e293b"), false);
		assert.equal(roiHtml.includes("10002"), false);
		assert.equal(roiHtml.includes("ОБРЕЗКА ROI"), false);

		const poseHtml = renderToString(
			React.createElement(ImplantPoseControls, {
				currentXOffsetMm: 0.5,
				currentDepthMm: 2.0,
				currentAngulationDeg: 30,
				handleUpdateXOffset: () => {},
				handleUpdateDepth: () => {},
				handleUpdateAngulation: () => {},
				handleResetPose: () => {},
				mesioDistalDeg: -15,
				onChangeMesioDistalDeg: () => {},
				abutmentAngleDeg: 30,
				onChangeAbutmentAngleDeg: () => {},
				implantViewFocusMode: "implant_centric_360",
				onToggleImplantCentricLock: () => {},
				radialSpinDeg: 90,
				onChangeRadialSpinDeg: () => {},
				onRunPositionCritic: () => {},
				positionCriticReport: {
					status: "caution",
					score0to100: 78,
					findings: ["Проверка оси завершена"],
					ghostCorrection: {
						suggestedPlatformWorldMm: [-25, -24, -4],
						suggestedAxisUnit3D: [0, 0, -1],
						suggestedBuccoLingualDeg: 15,
						suggestedMesioDistalDeg: -10,
						suggestedAbutmentAngleDeg: 17,
						reasonSummary: "оптимизация оси",
					},
				},
				onApplyGhostCorrection: () => {},
			}),
		);
		assert.ok(poseHtml.includes("Проверить позицию"));
		assert.ok(poseHtml.includes("Применить поправку"));
		assert.ok(poseHtml.includes("Вест-яз (°)"));
		assert.ok(poseHtml.includes("Мезио-дист (°)"));
		assert.ok(poseHtml.includes("border-[var(--line)]"), "360° lock button must have neutral border in secondary style");
		assert.ok(poseHtml.includes("30°"));
		assert.ok(poseHtml.includes("45°"));
		assert.equal(poseHtml.includes("(L)"), false, "Must not render technical hotkey hint (L) in UI");
		assert.equal(poseHtml.toUpperCase().includes("VATECH"), false);
		assert.equal(poseHtml.includes("043/"), false);
	});

	it("7. Enforces single Primary CTA in implant mode and >=44px mobile touch targets on segmented toolbars", () => {
		const implantHeaderHtml = renderToString(
			React.createElement(CbctHeaderExportActions, {
				studioMode: "implant",
				handleExportToEmr: () => {},
				handleExportCbctToFinance: () => {},
				handleExportPdfReport: () => {},
				onCopySnapshotToClipboard: () => {},
			}),
		);
		assert.equal(implantHeaderHtml.includes("bg-[var(--primary)]"), false, "Отчёт А4 must stay secondary in implant mode so only + В план и смету is primary");
		assert.equal(implantHeaderHtml.includes("В смету"), false, "Header must omit duplicate В смету in implant mode");
		assert.equal(implantHeaderHtml.includes("В карту"), false, "Header must omit duplicate В карту in implant mode");
		assert.ok(implantHeaderHtml.includes("Отчёт А4"));

		const countPrimaryButtons = (html: string): number => {
			const buttonTags = html.match(/<button\b[^>]*>/g) ?? [];
			return buttonTags.filter(
				(tag) =>
					tag.includes("bg-[var(--primary)]") &&
					tag.includes("text-[var(--primary-fg)]"),
			).length;
		};

		const panoHeaderHtml = renderToString(
			React.createElement(CbctHeaderExportActions, {
				studioMode: "panoramic",
				handleExportToEmr: () => {},
				handleExportCbctToFinance: () => {},
				handleExportPdfReport: () => {},
				onCopySnapshotToClipboard: () => {},
			}),
		);
		assert.equal(
			countPrimaryButtons(panoHeaderHtml),
			1,
			"Desktop header must expose strictly 1 Primary CTA when sidebar is closed",
		);
		assert.ok(panoHeaderHtml.includes("В смету"));
		assert.ok(panoHeaderHtml.includes("В карту"));
		const panoWithoutFinanceHtml = renderToString(
			React.createElement(CbctHeaderExportActions, {
				studioMode: "panoramic",
				handleExportToEmr: () => {},
				handleExportPdfReport: () => {},
				onCopySnapshotToClipboard: () => {},
			}),
		);
		assert.equal(
			countPrimaryButtons(panoWithoutFinanceHtml),
			1,
			"Fallback primary action must stay strictly 1 (В карту) when finance callback is absent",
		);
		const emptyVolumeHeaderHtml = renderToString(
			React.createElement(CbctHeaderExportActions, {
				studioMode: "diagnostic",
				hasVolume: false,
				handleExportToEmr: () => {},
				handleExportCbctToFinance: () => {},
				handleExportPdfReport: () => {},
				onCopySnapshotToClipboard: () => {},
			}),
		);
		assert.equal(
			countPrimaryButtons(emptyVolumeHeaderHtml),
			0,
			"Header must keep export actions secondary when no volume is loaded so empty dropzone stays the sole Primary CTA",
		);
		const emptyVolumeNoFinanceHtml = renderToString(
			React.createElement(CbctHeaderExportActions, {
				studioMode: "diagnostic",
				hasVolume: false,
				handleExportToEmr: () => {},
				handleExportPdfReport: () => {},
				onCopySnapshotToClipboard: () => {},
			}),
		);
		assert.equal(
			countPrimaryButtons(emptyVolumeNoFinanceHtml),
			0,
			"Fallback В карту action must also stay secondary when no volume is loaded",
		);

		const toolbarHtml = renderToString(
			React.createElement(PanoramicCrossSectionToolbar, {
				activeStep: 1.5,
				onStepChange: () => {},
				sliceCount: 8,
				onSliceCountChange: () => {},
				onNavigateCenter: () => {},
				activeCrossSectionIdx: 2,
				totalSectionsCount: 20,
			}),
		);
		assert.equal(toolbarHtml.includes("height:24px"), false, "Must not override mobile 44px height with inline 24px");
		assert.ok(toolbarHtml.includes("max-md:min-h-[44px]"));

		const implantTopBarHtml = renderToString(
			React.createElement(ImplantWorkspaceTopBar, {
				selectedBrand: "osstem",
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
				platformColor: "#10b981",
				viewMode: "pano_grid_mode",
				setViewMode: () => {},
				crossSectionStepMm: 1.5,
			}),
		);
		assert.ok(implantTopBarHtml.includes('role="tablist"'));
		assert.ok(implantTopBarHtml.includes("max-md:min-h-[44px]"));
	});

	it("6. Synchronizes mobile active tab with Panoramic/Axial visibility and renders unified B/L cross-section markers", () => {
		const navHtmlPano = renderToString(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "panoramic",
				onSelectMobileTab: () => {},
			}),
		);
		assert.ok(navHtmlPano.includes('data-testid="cbct-mobile-tab-panoramic"'));
		assert.ok(navHtmlPano.includes('data-testid="cbct-mobile-nav-strip"'));
		assert.ok(navHtmlPano.includes('data-testid="cbct-mobile-nav-scroll-fade"'));
		assert.match(
			navHtmlPano,
			/<div class="relative min-w-0"><nav[^>]*data-testid="cbct-mobile-nav-strip"[\s\S]*?<\/nav><div[^>]*data-testid="cbct-mobile-nav-scroll-fade"/,
			"Scroll fade must be scoped inside the secondary <nav> relative wrapper, never over primaryTabs",
		);
		const primaryRowEnd = navHtmlPano.indexOf('<div class="relative min-w-0">');
		assert.ok(primaryRowEnd > 0);
		assert.equal(
			navHtmlPano.slice(0, primaryRowEnd).includes('data-testid="cbct-mobile-nav-scroll-fade"'),
			false,
			"Primary 4-column row must not contain the scroll fade overlay",
		);
		assert.ok(navHtmlPano.includes('aria-label="Панорама (ОПТГ)"'));
		assert.ok(navHtmlPano.includes('min-height:44px'));
		assert.equal(navHtmlPano.includes("..."), false, "Mobile nav tabs must not truncate with ellipsis");
		assert.ok(navHtmlPano.includes("overflow-x-auto"));
		assert.ok(navHtmlPano.includes('data-testid="cbct-mobile-primary-projections"'));
		assert.ok(navHtmlPano.includes("grid-cols-4"), "Primary 4 MPR projections must stay in a 4-column segmented row");
		assert.ok(navHtmlPano.includes('aria-pressed="true"'));

		const makeWorkspaceProps = (tab: "panoramic" | "axial") => ({
			volume: null,
			archCurve: buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
			renderers: {
				renderAxial: () => React.createElement("div", null, "AXIAL_CANVAS"),
				renderCoronal: () => React.createElement("div", null, "CORONAL_CANVAS"),
				renderSagittal: () => React.createElement("div", null, "SAGITTAL_CANVAS"),
				renderPanoramic: () => React.createElement("div", null, "PANO_CANVAS"),
				renderCrossSection: () => React.createElement("div", null, "CROSS_CANVAS"),
				renderVolume3D: () => React.createElement("div", null, "VOL3D_CANVAS"),
			},
			maximizedViewport: null,
			mobileActiveTab: tab,
			activeViewport: "panoramic" as const,
			setActiveViewport: () => {},
			handleToggleMaximize: () => {},
			onChangePanoThicknessMm: () => {},
		});

		const panoVisibleHtml = renderToString(
			React.createElement(PanoramicWorkspace, makeWorkspaceProps("panoramic")),
		);
		assert.ok(panoVisibleHtml.includes('data-testid="cbct-panoramic-dominant-container"'));
		assert.ok(!panoVisibleHtml.includes('data-testid="cbct-panoramic-dominant-container"') || !panoVisibleHtml.match(/class="[^"]*hidden lg:flex[^"]*" data-testid="cbct-panoramic-dominant-container"/));
		assert.ok(panoVisibleHtml.includes('data-testid="cbct-pano-quiet-hud-chip"'));
		assert.ok(panoVisibleHtml.includes("Панорама ОПТГ"));
		const strippedPanoHtml = panoVisibleHtml.replace(/<!--\s*-->/g, "");
		assert.ok(strippedPanoHtml.includes("6,5 мм"));
		assert.equal(strippedPanoHtml.includes("12.0 мм"), false);
		assert.equal(strippedPanoHtml.includes("6.5 мм"), false);
		assert.match(panoVisibleHtml, /class="[^"]*hidden lg:flex[^"]*" data-testid="cbct-panoramic-axial-quadrant"/);

		const axialActiveHtml = renderToString(
			React.createElement(PanoramicWorkspace, makeWorkspaceProps("axial")),
		);
		assert.match(axialActiveHtml, /class="[^"]*hidden lg:flex[^"]*" data-testid="cbct-panoramic-dominant-container"/);
		assert.ok(!axialActiveHtml.match(/class="[^"]*hidden lg:flex[^"]*" data-testid="cbct-panoramic-axial-quadrant"/));

		const cardHtml = renderToString(
			React.createElement(CrossSectionCard, {
				slice: makeFakeCrossSection(),
				sliceIdx: 9,
				isActive: true,
				onClick: () => {},
				showMorphometry: true,
				showGrid: true,
			}),
		);
		assert.ok(cardHtml.includes('data-testid="cbct-cross-badge-b-9"'));
		assert.ok(cardHtml.includes('data-testid="cbct-cross-badge-l-9"'));
		assert.ok(cardHtml.includes(">B<"));
		assert.ok(cardHtml.includes(">L<"));
		assert.ok(!cardHtml.includes('title="Lingual (Язычная)">L</span><span>•</span><span title="Buccal (Щёчная)">B</span>'));
	});

	it("5. Scan session clinical read headers & envelope unwrapping handle wrapped & unwrapped payloads", () => {
		const headers = denteClinicalReadHeaders();
		assert.ok(typeof headers === "object" && headers !== null);

		const wrapped: unknown = {
			data: {
				occlusionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
				files: [{ fileName: "upper.ply", role: "upper" }],
			},
		};
		const unwrapped = unwrapApiEnvelope(wrapped);
		assert.equal(isPlainRecord(unwrapped), true);
		if (isPlainRecord(unwrapped)) {
			assert.equal(Array.isArray(unwrapped["occlusionMatrix"]), true);
			assert.equal(Array.isArray(unwrapped["files"]), true);
		}
	});

	it("8. Never creates a phantom #46 implant when activeCrossSection or nearestToothFdi is missing/invalid", () => {
		assert.equal(parseNearestToothFdi(null), null);
		assert.equal(parseNearestToothFdi(undefined), null);
		assert.equal(parseNearestToothFdi(""), null);
		assert.equal(parseNearestToothFdi("   "), null);
		assert.equal(parseNearestToothFdi("0"), null);
		assert.equal(parseNearestToothFdi("9"), null);
		assert.equal(parseNearestToothFdi("99"), null);
		assert.equal(parseNearestToothFdi("abc"), null);
		assert.equal(parseNearestToothFdi("36"), 36);
		assert.equal(parseNearestToothFdi(" 14 "), 14);

		const baseImplant = {
			id: "imp-36",
			toothFdi: 36,
			specId: "uni-40-10",
			label: "#36 · Ø4.0×10.0",
			diameterMm: 4.0,
			lengthMm: 10.0,
			platformWorldMm: [10, -20, -6] as [number, number, number],
			axisUnit3D: [0, 0, -1] as [number, number, number],
			buccoLingualDeg: 0,
			mesioDistalDeg: 0,
			prosthetic: {
				showVirtualCrown: true,
				crownHeightMm: 8.5,
				screwChannelExtensionMm: 16,
				abutmentAngleDeg: 0 as const,
				abutmentAzimuthDeg: 0,
				collarHeightMm: 2.0,
			},
		};

		let missingToothCalls = 0;
		const noSliceResult = createPlannedImplantAtSite({
			activeCrossSection: null,
			activePlannedImplant: baseImplant,
			plannedImplants: [],
			onMissingTooth: () => { missingToothCalls += 1; },
		});
		assert.equal(noSliceResult, null);
		assert.equal(missingToothCalls, 1);

		const emptyFdiSlice = { ...makeFakeCrossSection(), nearestToothFdi: "" };
		const emptyFdiResult = createPlannedImplantAtSite({
			activeCrossSection: emptyFdiSlice,
			activePlannedImplant: baseImplant,
			plannedImplants: [],
			onMissingTooth: () => { missingToothCalls += 1; },
		});
		assert.equal(emptyFdiResult, null);
		assert.equal(missingToothCalls, 2);

		const invalidFdiSlice = { ...makeFakeCrossSection(), nearestToothFdi: "0" };
		const invalidFdiResult = createPlannedImplantAtSite({
			activeCrossSection: invalidFdiSlice,
			activePlannedImplant: baseImplant,
			plannedImplants: [],
			onMissingTooth: () => { missingToothCalls += 1; },
		});
		assert.equal(invalidFdiResult, null);
		assert.equal(missingToothCalls, 3);

		const validSlice = { ...makeFakeCrossSection(), nearestToothFdi: "36" };
		const created = createPlannedImplantAtSite({
			activeCrossSection: validSlice,
			activePlannedImplant: baseImplant,
			plannedImplants: [],
			onMissingTooth: () => { missingToothCalls += 1; },
			nowIso: "2026-12-20T00:00:00.000Z",
		});
		assert.ok(created);
		assert.equal(created.toothFdi, 36);
		assert.equal(created.id, "imp-36-1");
		assert.equal(missingToothCalls, 3);
	});
});
