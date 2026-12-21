import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../../cbctMprMath";
import {
	buildCbctMeasurementRegistry,
	cbctMeasurementsToViewerAnnotations,
	filterCbctMeasurements,
	viewerAnnotationsToCbctMeasurements,
} from "../cbctMeasurementRegistryAdapter";
import { CbctMeasurementsPanel } from "../CbctMeasurementsPanel";
import { CbctRightSidebar } from "../../CbctRightSidebar";
import {
	drawCbctAngleMeasurement,
	drawCbctMeasurementRuler,
	drawCbctProbeMarker,
} from "../../../cbctOverlayMeasurementRenderers";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS, buildDentalArchCurve } from "../../../dentalCurveEngine";
import { STANDARD_IMPLANT_CATALOG } from "../../../implantSafetyEngine";

function buildTestVolume(fillHu = 700): CbctVoxelVolume {
	const size = 24;
	const data = new Int16Array(size * size * size).fill(fillHu);
	return {
		id: "meas-panel-vol",
		dimensions: { width: size, height: size, depth: size },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: size * 0.5, y: size * 0.5, z: size * 0.5 },
		data,
		minHU: fillHu,
		maxHU: fillHu,
		isCalibrated: true,
		isDisposed: false,
	};
}

describe("CBCT Measurements Registry & Inspector Panel (Package B)", () => {
	it("builds unified registry for all 7 measurement kinds with Russian clinical location labels", () => {
		const volume = buildTestVolume(900);
		const entries = buildCbctMeasurementRegistry({
			volume,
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
			polylines: [
				{
					id: "pl-1",
					plane: "panoramic",
					pointsMm: [
						{ x: 0, y: 0, z: 2 },
						{ x: 3, y: 4, z: 2 },
						{ x: 6, y: 8, z: 2 },
					],
					lengthMm: 10.0,
				},
			],
			angles: [
				{
					id: "a-1",
					plane: "coronal",
					startMm: { x: 0, y: -3.2, z: 0 },
					vertexMm: { x: 0, y: -3.2, z: 5 },
					endMm: { x: 5, y: -3.2, z: 5 },
					angleDeg: 90.0,
				},
			],
			roiCircles: [
				{
					id: "roi-1",
					plane: "axial",
					centerMm: { x: 6, y: 6, z: 6 },
					radiusMm: 2.0,
					fdiTooth: "36",
				},
			],
			probeMarkers: [
				{
					id: "pm-1",
					plane: "sagittal",
					worldMm: { x: 4.5, y: 2, z: 3 },
					hu: 420,
					tissueName: "Пористая кость D3",
				},
			],
			lesionResult: {
				ok: true,
				voxelCount: 100,
				voxelVolumeMm3: 0.125,
				volumeMm3: 12.5,
				volumeCm3: 0.013,
				equivalentDiameterMm: 2.88,
				seedVoxel: { x: 10, y: 10, z: 10 },
				seedHU: 20,
				lowerThresholdHU: -200,
				upperThresholdHU: 240,
				meanHU: 25,
				minHU: 10,
				maxHU: 40,
				bboxVoxel: { minX: 8, maxX: 12, minY: 8, maxY: 12, minZ: 8, maxZ: 12 },
				bboxSizeMm: { x: 2.5, y: 2.5, z: 2.5 },
				maxExtentMm: 2.5,
				centroidVoxel: { x: 10, y: 10, z: 10 },
				centroidWorldMm: { x: 5.0, y: 5.0, z: 5.0 },
				touchesBoundary: false,
				truncated: false,
				maxVoxelsApplied: 50000,
				classification: "granuloma",
				classificationLabel: "Периапикальный очаг малого объёма",
				summaryRu: "Очаг: 12,5 мм³",
			},
			ridgeMeasurement: {
				toothFdi: 36,
				toothTitleRu: "Зуб #36",
				isMeasured: true,
				crestHeightH_Mm: 11.2,
				crestWidthW2_Mm: 6.4,
				basalWidthW6_Mm: 8.8,
				mischBoneClass: "D2",
				meanHU: 910,
				anatomicalBoundaryRu: "Измерено до канала",
				caliperData: null,
			},
		});

		const kinds = entries.map((e) => e.kind);
		assert.deepEqual(kinds, [
			"ruler",
			"polyline",
			"angle",
			"roi_circle",
			"probe_hu",
			"lesion_volume",
			"ridge_morphometry",
		]);
		assert.equal(entries[0]?.locationLabelRu, "Аксиальный · +12,4 мм");
		assert.equal(entries[2]?.locationLabelRu, "Корональный · -3,2 мм");
		assert.equal(entries[3]?.primaryValueLabel, "900 HU");
		assert.equal(entries[4]?.locationLabelRu, "Сагиттальный · +4,5 мм");
		assert.equal(entries[5]?.primaryValueLabel, "12,5 мм³");
		assert.equal(entries[6]?.primaryValueLabel, "H 11,2 · W2 6,4 мм");

		// Filters
		assert.equal(filterCbctMeasurements(entries, "all", {}).length, 7);
		assert.equal(filterCbctMeasurements(entries, "current_plane", { currentPlane: "axial" }).length, 3);
		assert.equal(filterCbctMeasurements(entries, "by_tooth", { activeToothFdi: "36" }).length, 3);
		assert.equal(filterCbctMeasurements(entries, "by_tooth", { activeToothFdi: "11" }).length, 0);
	});

	it("renders CbctMeasurementsPanel cards with jump target, visibility toggle, FDI selector, and zero forbidden copy", () => {
		const volume = buildTestVolume(1100);
		const entries = buildCbctMeasurementRegistry({
			volume,
			rulers: [
				{
					id: "r-vis",
					plane: "axial",
					startMm: { x: 0, y: 0, z: 6.2 },
					endMm: { x: 5, y: 0, z: 6.2 },
					distanceMm: 5.0,
					fdiTooth: "46",
					isVisible: true,
				},
			],
		});

		const html = renderToStaticMarkup(
			React.createElement(CbctMeasurementsPanel, {
				entries,
				volume,
				crosshairMm: { x: 0, y: 0, z: 6.2 },
				patientId: "p-42",
				currentPlane: "axial",
				onJumpToMeasurement: () => {},
				onToggleVisibility: () => {},
				onChangeToothFdi: () => {},
				onDeleteMeasurement: () => {},
				onSaveToEmr: () => {},
				onPrintProtocolA4: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="cbct-measurements-list"'));
		assert.ok(html.includes('data-testid="cbct-measurement-jump-r-vis"'));
		assert.ok(html.includes('data-testid="cbct-measurement-toggle-vis-r-vis"'));
		assert.ok(html.includes('data-testid="cbct-measurement-tooth-r-vis"'));
		assert.ok(html.includes('data-testid="cbct-measurement-delete-r-vis"'));
		assert.ok(html.includes("Аксиальный · +6,2 мм"));
		assert.ok(html.includes("5,0 мм"));
		assert.ok(html.includes("Сохранить в карту"));
		assert.ok(html.includes("Отчёт А4"));
		assert.ok(html.includes("gap-1.5"));
		assert.equal(/043\/у|804н|UUID|API|disabled(?=[>\s=])/i.test(html), false);
	});

	it("skips canvas drawing when isVisible is false", () => {
		let drawCalls = 0;
		const mockCtx = new Proxy({} as CanvasRenderingContext2D, {
			get(_target, prop) {
				if (prop === "save") return () => { drawCalls += 1; };
				return () => {};
			},
		});

		drawCbctMeasurementRuler(mockCtx, { x: 0, y: 0 }, { x: 50, y: 0 }, 10, false, null, false, false);
		drawCbctAngleMeasurement(mockCtx, { x: 0, y: 0 }, { x: 20, y: 20 }, { x: 40, y: 0 }, 90, false, null, false);
		drawCbctProbeMarker(mockCtx, { x: 10, y: 10 }, 700, "Кость", false, false);
		assert.equal(drawCalls, 0);
	});

	it("round-trips all 3D measurement kinds through ImagingViewerAnnotation format", () => {
		const annotations = cbctMeasurementsToViewerAnnotations({
			rulers: [
				{ id: "r1", plane: "axial", startMm: { x: 1, y: 2, z: 3 }, endMm: { x: 4, y: 5, z: 6 }, distanceMm: 5.2, fdiTooth: "26", isVisible: false },
			],
			angles: [
				{ id: "a1", plane: "coronal", startMm: { x: 1, y: 2, z: 3 }, vertexMm: { x: 4, y: 2, z: 3 }, endMm: { x: 4, y: 2, z: 7 }, angleDeg: 90, fdiTooth: "26", isVisible: true },
			],
			probeMarkers: [
				{ id: "p1", plane: "sagittal", worldMm: { x: 2, y: 3, z: 4 }, hu: 820, tissueName: "Губчатая кость", isVisible: false },
			],
			roiCircles: [
				{ id: "c1", plane: "axial", centerMm: { x: 5, y: 6, z: 7 }, radiusMm: 3, isVisible: true },
			],
			polylines: [
				{ id: "l1", plane: "cross_section", pointsMm: [{ x: 0, y: 0, z: 1 }, { x: 2, y: 0, z: 1 }], lengthMm: 2, isVisible: false },
			],
			nowIso: "2026-12-21T10:00:00.000Z",
		});

		assert.equal(annotations.length, 5);
		const restored = viewerAnnotationsToCbctMeasurements(annotations);
		assert.equal(restored.rulers[0]?.isVisible, false);
		assert.equal(restored.rulers[0]?.startMm.z, 3);
		assert.equal(restored.angles[0]?.plane, "coronal");
		assert.equal(restored.probeMarkers[0]?.isVisible, false);
		assert.equal(restored.roiCircles[0]?.radiusMm, 3);
		assert.equal(restored.polylines[0]?.plane, "cross_section");
		assert.equal(restored.polylines[0]?.isVisible, false);
	});

	it("CbctRightSidebar removes CbctAirwayVolumeCard and exposes plan/measurements/links/data tabs with slots", () => {
		const noop = () => {};
		const ref = { current: null };
		const spec = STANDARD_IMPLANT_CATALOG[0];
		assert.ok(spec);
		const baseProps = {
			isSidebarOpen: true,
			setIsSidebarOpen: noop,
			mobileActiveTab: "planner",
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			setActiveCrossSectionIdx: noop,
			crossSections: [],
			studioMode: "implant" as const,
			setStudioMode: noop,
			implantAngulationDeg: 0,
			setImplantAngulationDeg: noop,
			volume: null,
			handleToggleMaximize: noop,
			crossSectionBaseCanvasRef: ref,
			crossSectionOverlayCanvasRef: ref,
			handleCrossSectionMouseDown: noop,
			handleCrossSectionMouseMove: noop,
			handleCrossSectionMouseUp: noop,
			dragImplantPart: null,
			hoveredImplantPart: null,
			handleFullResetViewport: noop,
			maximizedViewport: null,
			windowWidth: 2500,
			windowLevel: 500,
			renderViewportOverlays: () => null,
			sampledVoxelHU: 0,
			handleSelectTooth: noop,
			implant3DWorld: null,
			nerveAuditResult: { isDangerous: false, isWarning: false, netClearanceToCanalWallMm: 4, clinicalMessageRu: "" },
			huSamplingResult: { coronalCrestalHU: 0, trabecularCoreHU: 0, apicalBaseHU: 0, overallMeanHU: 0, status: "unmeasured" as const },
			currentImplantSpec: spec,
			nervePoints: [],
			setNervePoints: noop,
			nerveTotalLengthMm: 0,
			selectedNerveNodeIdx: null,
			setSelectedNerveNodeIdx: noop,
			displayBoneClass: "—",
			displayMeanHU: null,
			displayTorque: "—",
			displayNerveClearanceMm: null,
			displayDrillingProtocol: "—",
			selectedBrand: spec.brand,
			setSelectedBrand: noop,
			selectedDiameterMm: 4.0,
			setSelectedDiameterMm: noop,
			selectedLengthMm: 10.0,
			setSelectedLengthMm: noop,
			implantEntryXOffsetMm: 0,
			setImplantEntryXOffsetMm: noop,
			setImplantEntryDepthMm: noop,
			handleExportToEmr: noop,
			handleExportPdfReport: noop,
			handleExportToPlan: noop,
			handleExportToSchedule: noop,
			archCurve: buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
		};

		const planHtml = renderToStaticMarkup(React.createElement(CbctRightSidebar, baseProps));
		assert.equal(planHtml.includes("cbct-airway-volume-card"), false);
		assert.equal(planHtml.includes("Дыхательные пути"), false);
		assert.ok(planHtml.includes("cbct-inspector-tab-plan"));
		assert.ok(planHtml.includes("cbct-inspector-tab-measurements"));
		assert.ok(planHtml.includes("cbct-inspector-tab-links"));
		assert.ok(planHtml.includes("cbct-inspector-tab-data"));

		const linksHtml = renderToStaticMarkup(
			React.createElement(CbctRightSidebar, {
				...baseProps,
				inspectorSection: "links",
				linksPanelSlot: React.createElement("div", { "data-testid": "custom-links-slot" }, "Слот связей"),
			}),
		);
		assert.ok(linksHtml.includes("custom-links-slot"));

		const dataHtml = renderToStaticMarkup(
			React.createElement(CbctRightSidebar, {
				...baseProps,
				inspectorSection: "data",
			}),
		);
		assert.ok(dataHtml.includes("cbct-inspector-data-empty"));

		const measHtml = renderToStaticMarkup(
			React.createElement(CbctRightSidebar, {
				...baseProps,
				inspectorSection: "measurements",
				measurementEntries: [],
			}),
		);
		assert.ok(measHtml.includes("cbct-measurements-panel"));
		assert.ok(measHtml.includes("cbct-sidebar-primary-emr-cta"));
		assert.equal(measHtml.includes("cbct-measurements-primary-save-btn"), false, "must not duplicate primary CTA inside sidebar footer");
	});
});
