/**
 * Batch 203 — 6G Verification & Mutation Suite for useCbctStudioController /decomposer.
 *
 * Tests:
 * 1. Exact 47-key return parity of the real `useCbctStudioController` facade (via React SSR).
 * 2. Complete behavioral parity of re-exported public helpers (`applyCbctStudioResetAll`,
 *    `resolveCbctEndoToothFdi`, `resolveAdaptivePresetWindow`).
 * 3. Direct unit tests for every extracted pure helper in `studioModal/controller/cbctControllerPureHelpers.ts`
 *    (GL color map parsing, preset plans, shot scope isolation, viewport resolution, inline imageIds dedup key,
 *    endo ROI dentin centroid snap & clamped transforms, active viewport HUD info).
 * 4. Report snapshot scope isolation & safe failure paths (152-ФЗ synthetic IDs only, zero real DICOM/FIO).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import {
	createEmptyCbctVolume,
	type CbctVoxelVolume,
} from "../components/radiology/cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
} from "../components/radiology/dentalCurveEngine";
import {
	addReportSnapshot,
	clearStudyReportSnapshots,
	loadStudyReportSnapshots,
	saveStudyReportSnapshots,
} from "../components/radiology/mpr/exports/cbctReportSnapshots";
import { useCbctStudioModalState } from "../components/radiology/studioModal/useCbctStudioModalState";
import {
	applyCbctStudioResetAll,
	resolveAdaptivePresetWindow,
	resolveCbctEndoToothFdi,
	useCbctStudioController,
	type CbctResetAllStateSlice,
} from "../components/radiology/studioModal/useCbctStudioController";
import {
	buildCbctShotScopeKey,
	buildInitialImageIdsKey,
	computeEndoRoiFocusTarget,
	parseGlColorMapMode,
	resolveActiveViewportHudInfo,
	resolvePresetApplicationPlan,
	resolveReportShotViewport,
} from "../components/radiology/studioModal/controller/cbctControllerPureHelpers";

const EXPECTED_CONTROLLER_KEYS = [
	"clipboardSnapshot",
	"dicomLoader",
	"focusEndoToothRoi",
	"handleAlignOcclusalHorizon",
	"handleApplyDoctorSettings",
	"handleAutoDetectArch",
	"handleCaptureReportShot",
	"handleChangeColorMap",
	"handleChangeSharpenAmount",
	"handleClearAngles",
	"handleClearArch",
	"handleClearRulers",
	"handleCloseStudio",
	"handleDeleteSelectedNode",
	"handleDrawArch",
	"handleExportCbctToFinance",
	"handleExportPdfReport",
	"handleExportToEmr",
	"handleExportToLab",
	"handleExportToPlan",
	"handleExportToSchedule",
	"handleFullResetViewport",
	"handleGenerateShiftedPanoramicLayers",
	"handleMoveReportShot",
	"handleOpenLabOrder",
	"handleOpenPopoutWindow",
	"handleRemoveReportShot",
	"handleRenameReportShot",
	"handleResetAll",
	"handleResetNerve",
	"handleSelectClinicalPreset",
	"handleSelectPreset",
	"handleSelectQuickWlPreset",
	"handleSelectStudioMode",
	"handleSwitchJaw",
	"handleToggleMaximize",
	"handleToggleReportShotIncluded",
	"handleToggleUnsharp",
	"interactions",
	"isAnonymized",
	"isLabOrderModalOpen",
	"labOrderDraft",
	"lastSavedAtIso",
	"renderViewportOverlays",
	"reportShots",
	"resolvedClinicTimezone",
	"setIsLabOrderModalOpen",
];

const TINY_SYNTH_PNG_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function makeMultimodalVolume(offset: number, id = "vol-b203-test"): CbctVoxelVolume {
	const len = 4000;
	const data = new Int16Array(len);
	for (let i = 0; i < len; i++) {
		const f = i / len;
		if (f < 0.45) data[i] = offset - 960 + (i % 40);
		else if (f < 0.75) data[i] = offset + 30 + (i % 40);
		else if (f < 0.92) data[i] = offset + 700 + (i % 120);
		else if (f < 0.985) data[i] = offset + 1850 + (i % 180);
		else data[i] = offset + 2900 + (i % 120);
	}
	return {
		id,
		dimensions: { width: 20, height: 20, depth: 10 },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: 5, y: 5, z: 2.5 },
		data,
		minHU: offset - 960,
		maxHU: offset + 3019,
		isDisposed: false,
	};
}

function makeResetRecorder(overrides?: Partial<CbctResetAllStateSlice>) {
	const calls: Record<string, unknown> = {};
	const counts: Record<string, number> = {};
	const record = (key: string) => (val: unknown) => {
		calls[key] = val;
		counts[key] = (counts[key] ?? 0) + 1;
	};
	const slice: CbctResetAllStateSlice = {
		volume: null,
		doctorDefaults: {},
		setCrosshairMm: record("crosshairMm"),
		setObliqueAngles: record("obliqueAngles"),
		setTransforms: record("transforms"),
		setRulers: record("rulers"),
		setAngles: record("angles"),
		setAreaMeasurements: record("areaMeasurements"),
		setActiveArea: record("activeArea"),
		setArrowAnnotations: record("arrowAnnotations"),
		setActiveArrow: record("activeArrow"),
		setPendingArrowDraft: record("pendingArrowDraft"),
		setProbeMarkers: record("probeMarkers"),
		setActiveTool: record("activeTool"),
		setSelectedMeasurement: record("selectedMeasurement"),
		setWindowWidth: record("windowWidth"),
		setWindowLevel: record("windowLevel"),
		setWindowScope: record("windowScope"),
		setViewportWindowOverrides: record("viewportWindowOverrides"),
		setSlabMode: record("slabMode"),
		setSlabThicknessMm: record("slabThicknessMm"),
		setPanoThicknessMm: record("panoThicknessMm"),
		setPanoTroughPreset: record("panoTroughPreset"),
		setPanoProjectionMode: record("panoProjectionMode"),
		setPanoTiltMode: record("panoTiltMode"),
		setPanoSharpnessAmount: record("panoSharpnessAmount"),
		setPanoHeightMm: record("panoHeightMm"),
		setPanoLayerOffsetMm: record("panoLayerOffsetMm"),
		setActivePreset: record("activePreset"),
		setGamma: record("gamma"),
		setDenoiseAmount: record("denoiseAmount"),
		setMetalArtifactReduction: record("metalArtifactReduction"),
		...overrides,
	};
	return { slice, calls, counts };
}

function renderControllerProbe(params: {
	readonly isOpen: boolean;
	readonly patientId?: string | undefined;
	readonly studyIdForPersistence?: string | null | undefined;
	readonly initialVolume?: CbctVoxelVolume | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly initialImageIds?: readonly string[] | undefined;
}) {
	let captured: ReturnType<typeof useCbctStudioController> | null = null;
	let overlayHtml = "";
	let nonActiveOverlayHtml = "";

	function Probe() {
		const modalContainerRef = useRef<HTMLDivElement | null>(null);
		const state = useCbctStudioModalState({
			initialStudioMode: "diagnostic",
			initialVolume: params.initialVolume ?? null,
			patientId: params.patientId,
		});
		const ctrl = useCbctStudioController({
			isOpen: params.isOpen,
			onClose: () => {},
			patientId: params.patientId,
			studyIdForPersistence: params.studyIdForPersistence,
			initialVolume: params.initialVolume ?? null,
			initialImageIds: params.initialImageIds,
			clinicTimezone: params.clinicTimezone,
			state,
			modalContainerRef,
		});
		captured = ctrl;
		return React.createElement(
			"div",
			{ "data-testid": "probe-root" },
			React.createElement("div", { "data-testid": "active-overlay" }, ctrl.renderViewportOverlays("axial")),
			React.createElement("div", { "data-testid": "inactive-overlay" }, ctrl.renderViewportOverlays("coronal")),
		);
	}

	const html = renderToStaticMarkup(React.createElement(Probe));
	if (captured) {
		overlayHtml = html;
		nonActiveOverlayHtml = html.includes('data-testid="inactive-overlay"></div>') ? "" : "non-empty";
	}
	return { ctrl: captured, html, overlayHtml, nonActiveOverlayHtml };
}

describe("Batch 203 — useCbctStudioController /decomposer 6G Suite", () => {
	afterEach(() => {
		clearStudyReportSnapshots();
	});

	it("1. Preserves exact 47-key return contract and renders active WL HUD only on active viewport", () => {
		const closedProbe = renderControllerProbe({
			isOpen: false,
			patientId: "synth-pat-1",
			studyIdForPersistence: "synth-study-1",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(closedProbe.ctrl !== null);
		const actualKeys = Object.keys(closedProbe.ctrl).sort();
		assert.deepEqual(actualKeys, [...EXPECTED_CONTROLLER_KEYS].sort());
		assert.equal(closedProbe.ctrl.resolvedClinicTimezone, "Asia/Vladivostok");
		assert.equal(closedProbe.ctrl.isLabOrderModalOpen, false);
		assert.equal(closedProbe.ctrl.labOrderDraft, null);
		assert.equal(closedProbe.html.includes('data-testid="cbct-active-wl-hud"'), true);
		assert.equal(closedProbe.html.includes("Окно "), true);
		assert.equal(closedProbe.nonActiveOverlayHtml, "");

		// Verify unconditional hook order when volume transitions to non-null & open=true
		const vol = makeMultimodalVolume(0, "vol-probe-open");
		const openProbe = renderControllerProbe({
			isOpen: true,
			patientId: "synth-pat-2",
			studyIdForPersistence: "synth-study-2",
			initialVolume: vol,
			clinicTimezone: "Europe/Samara",
		});
		assert.ok(openProbe.ctrl !== null);
		assert.deepEqual(Object.keys(openProbe.ctrl).sort(), [...EXPECTED_CONTROLLER_KEYS].sort());
		assert.equal(openProbe.ctrl.resolvedClinicTimezone, "Europe/Samara");
		assert.equal(openProbe.html.includes('data-testid="cbct-active-wl-hud"'), true);
	});

	it("2. Re-exported applyCbctStudioResetAll clamps gamma, syncs trough preset, and guards crosshair on null volume", () => {
		const noVol = makeResetRecorder({ volume: null, doctorDefaults: { gamma: 9.5 } });
		applyCbctStudioResetAll(noVol.slice);
		assert.equal(noVol.counts.crosshairMm ?? 0, 0);
		assert.equal(noVol.calls.gamma, 2.4);
		assert.equal(noVol.calls.panoThicknessMm, 6.5);
		assert.equal(noVol.calls.panoTroughPreset, "6.5mm");
		assert.equal(noVol.calls.panoProjectionMode, "film_opg");
		assert.equal(noVol.calls.panoTiltMode, "teeth");
		assert.equal(noVol.calls.panoSharpnessAmount, OPG_R4_SHARPEN_AMOUNT);
		assert.equal(noVol.calls.panoHeightMm, undefined);
		assert.equal(noVol.calls.panoLayerOffsetMm, 0);
		assert.deepEqual(noVol.calls.areaMeasurements, []);
		assert.equal(noVol.calls.activeArea, null);
		assert.deepEqual(noVol.calls.arrowAnnotations, []);
		assert.equal(noVol.calls.activeArrow, null);
		assert.equal(noVol.calls.pendingArrowDraft, null);

		const lowGamma = makeResetRecorder({ volume: makeMultimodalVolume(0), doctorDefaults: { gamma: 0.1 } });
		applyCbctStudioResetAll(lowGamma.slice);
		assert.deepEqual(lowGamma.calls.crosshairMm, { x: 0, y: 0, z: 0 });
		assert.equal(lowGamma.calls.gamma, 0.4);

		const defaultGamma = makeResetRecorder({ volume: null, doctorDefaults: {} });
		applyCbctStudioResetAll(defaultGamma.slice);
		assert.equal(defaultGamma.calls.gamma, 1.05);
	});

	it("3. Re-exported resolveCbctEndoToothFdi enforces strict FDI priority including deciduous teeth", () => {
		assert.equal(resolveCbctEndoToothFdi({}), null);
		assert.equal(
			resolveCbctEndoToothFdi({
				nearestToothFdi: "   ",
				targetToothFdi: "99",
				firstAnchorToothFdi: "abc",
			}),
			null,
		);
		assert.equal(
			resolveCbctEndoToothFdi({
				nearestToothFdi: "16",
				targetToothFdi: 26,
				firstAnchorToothFdi: "36",
			}),
			16,
		);
		assert.equal(
			resolveCbctEndoToothFdi({
				nearestToothFdi: "99",
				targetToothFdi: 55,
				firstAnchorToothFdi: "36",
			}),
			55,
		);
		assert.equal(
			resolveCbctEndoToothFdi({
				nearestToothFdi: null,
				targetToothFdi: Number.NaN,
				firstAnchorToothFdi: "85",
			}),
			85,
		);
	});

	it("4. Pure helpers parse GL modes, resolve preset plans, shot scope keys, viewports, and inline imageIds dedup key", () => {
		assert.equal(parseGlColorMapMode("bone_density"), "bone_density");
		assert.equal(parseGlColorMapMode("endo"), "endo");
		assert.equal(parseGlColorMapMode("inverted"), "inverted");
		assert.equal(parseGlColorMapMode("unknown_mode"), "grayscale");
		assert.equal(parseGlColorMapMode(""), "grayscale");

		// Adaptive preset plan on real multimodal volume
		const vol = makeMultimodalVolume(0, "vol-plan-adaptive");
		const adaptivePlan = resolvePresetApplicationPlan("teeth", vol);
		assert.equal(adaptivePlan.kind, "adaptive");
		assert.equal(adaptivePlan.sharpenAmount, undefined);
		assert.ok(typeof adaptivePlan.windowWidth === "number" && adaptivePlan.windowWidth > 0);
		assert.ok(Boolean(adaptivePlan.toastLabel));

		// Clinical preset plan fallback when volume is null (endo forces sharpen 0.75)
		const endoPlan = resolvePresetApplicationPlan("endo", null);
		assert.equal(endoPlan.kind, "clinical");
		assert.equal(endoPlan.sharpenAmount, 0.75);
		assert.equal(endoPlan.panoThicknessMm, 4.0);
		assert.ok(Boolean(endoPlan.panoProjectionMode));

		// Hounsfield preset fallback
		const hfPlan = resolvePresetApplicationPlan("bone_dense", null);
		assert.equal(hfPlan.kind, "hounsfield");
		assert.equal(hfPlan.windowWidth, 4400);
		assert.equal(hfPlan.windowLevel, 1300);
		assert.equal(hfPlan.toastLabel, undefined);

		// Unknown preset
		assert.deepEqual(resolvePresetApplicationPlan("nonexistent_preset", null), { kind: "none" });

		// Adaptive window helper returns null on disposed / empty volume
		assert.equal(resolveAdaptivePresetWindow("teeth", { ...vol, isDisposed: true }), null);
		assert.equal(resolveAdaptivePresetWindow("teeth", { ...vol, data: new Int16Array(0) }), null);

		// Shot scope key priority
		assert.equal(
			buildCbctShotScopeKey({
				patientId: "p1",
				studySeriesUidForPersistence: "uid-1",
				studyIdForPersistence: "id-1",
				studyId: "study-1",
			}),
			"p1|uid-1",
		);
		assert.equal(
			buildCbctShotScopeKey({
				patientId: "p1",
				studyIdForPersistence: "id-1",
				studyId: "study-1",
			}),
			"p1|id-1",
		);
		assert.equal(buildCbctShotScopeKey({ studyId: "study-1" }), "|study-1");
		assert.equal(buildCbctShotScopeKey({}), "|default");

		// Report shot viewport mapping
		assert.equal(resolveReportShotViewport("volume3d", "axial"), "volume3d");
		assert.equal(resolveReportShotViewport("diagnostic", "sagittal"), "sagittal");
		assert.equal(resolveReportShotViewport("panoramic", "panoramic"), "panoramic");
		assert.equal(resolveReportShotViewport("implant", "volume3d"), "cross_section");

		// Inline initialImageIds dedup key (prevents retry storm on new array literal)
		assert.equal(buildInitialImageIdsKey(undefined), null);
		assert.equal(buildInitialImageIdsKey([]), null);
		const k1 = buildInitialImageIdsKey(["wadouri:1", "wadouri:2"]);
		const k2 = buildInitialImageIdsKey(["wadouri:1", "wadouri:2"]);
		const k3 = buildInitialImageIdsKey(["wadouri:2", "wadouri:1"]);
		assert.equal(k1, k2);
		assert.notEqual(k1, k3);
	});

	it("5. computeEndoRoiFocusTarget snaps to shifted high-density dentin centroid and clamps transforms strictly", () => {
		const archCurve = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");
		const anchor36 = archCurve.anchors.find((a) => a.toothFdi === "36");
		assert.ok(anchor36);

		// Null volume leaves transforms null and returns initial crosshair
		const nullTarget = computeEndoRoiFocusTarget({
			volume: null,
			toothFdi: "36",
			archCurve,
			crosshairMm: { x: 0, y: 0, z: 0 },
		});
		assert.equal(nullTarget.snappedCrosshair, null);
		assert.equal(nullTarget.transforms, null);
		assert.ok(nullTarget.initialCrosshair !== null);
		assert.equal(nullTarget.initialCrosshair.x, anchor36.positionMm.x);

		// Volume filled with uniform air (-1000 HU) -> no dentin snap, transforms clamped to [dim*(1-3.2), 0]
		const airVol = createEmptyCbctVolume(40, 40, 20, 1.0, -1000);
		const airTarget = computeEndoRoiFocusTarget({
			volume: airVol,
			toothFdi: "36",
			archCurve,
			crosshairMm: { x: 0, y: 0, z: 0 },
		});
		assert.equal(airTarget.snappedCrosshair, null);
		assert.ok(airTarget.transforms !== null);
		for (const plane of [airTarget.transforms.axial, airTarget.transforms.coronal, airTarget.transforms.sagittal]) {
			assert.equal(plane.zoom, 3.2);
			assert.ok(plane.panX <= 0 && plane.panY <= 0);
		}

		// Place dense dentin block shifted +2 mm on X and +1 mm on Y from anchor 36
		const dentinVol = createEmptyCbctVolume(100, 100, 40, 1.0, -1000);
		const shiftedX = Math.max(2, Math.min(97, Math.round(anchor36.positionMm.x - dentinVol.originMm.x + 2)));
		const shiftedY = Math.max(2, Math.min(97, Math.round(anchor36.positionMm.y - dentinVol.originMm.y + 1)));
		const anchorZ = Math.max(0, Math.min(39, Math.round((anchor36.zMm ?? archCurve.centerZMm ?? 0) - dentinVol.originMm.z)));
		assert.ok(dentinVol.data);
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const idx = anchorZ * 100 * 100 + (shiftedY + dy) * 100 + (shiftedX + dx);
				dentinVol.data[idx] = 2200;
			}
		}
		const snappedTarget = computeEndoRoiFocusTarget({
			volume: dentinVol,
			toothFdi: 36,
			archCurve,
			crosshairMm: { x: 0, y: 0, z: 0 },
		});
		assert.ok(snappedTarget.snappedCrosshair !== null);
		const expectedWorldX = dentinVol.originMm.x + shiftedX;
		const expectedWorldY = dentinVol.originMm.y + shiftedY;
		assert.ok(Math.abs(snappedTarget.snappedCrosshair.x - expectedWorldX) <= 0.1);
		assert.ok(Math.abs(snappedTarget.snappedCrosshair.y - expectedWorldY) <= 0.1);

		// Disposed volume skips snapping and returns null transforms safely
		const disposedTarget = computeEndoRoiFocusTarget({
			volume: { ...dentinVol, isDisposed: true },
			toothFdi: "36",
			archCurve,
			crosshairMm: { x: 0, y: 0, z: 0 },
		});
		assert.equal(disposedTarget.snappedCrosshair, null);
		assert.equal(disposedTarget.transforms, null);
	});

	it("6. resolveActiveViewportHudInfo isolates per-viewport overrides and returns null for inactive viewports", () => {
		const overrides = { axial: { ww: 3200, wl: 950 } };
		assert.equal(
			resolveActiveViewportHudInfo({
				viewport: "coronal",
				activeViewport: "axial",
				activePreset: "endo",
				windowWidth: 4400,
				windowLevel: 1300,
				viewportWindowOverrides: overrides,
			}),
			null,
		);

		const axialHud = resolveActiveViewportHudInfo({
			viewport: "axial",
			activeViewport: "axial",
			activePreset: "endo",
			windowWidth: 4400,
			windowLevel: 1300,
			viewportWindowOverrides: overrides,
		});
		assert.ok(axialHud !== null);
		assert.equal(axialHud.hasViewportOverride, true);
		assert.deepEqual(axialHud.hudWin, { ww: 3200, wl: 950 });

		const coronalHud = resolveActiveViewportHudInfo({
			viewport: "coronal",
			activeViewport: "coronal",
			activePreset: "custom_preset",
			windowWidth: 4400,
			windowLevel: 1300,
			viewportWindowOverrides: overrides,
		});
		assert.ok(coronalHud !== null);
		assert.equal(coronalHud.hasViewportOverride, false);
		assert.equal(coronalHud.presetLabel, "custom_preset");
		assert.deepEqual(coronalHud.hudWin, { ww: 4400, wl: 1300 });

		const panoHud = resolveActiveViewportHudInfo({
			viewport: "panoramic",
			activeViewport: "panoramic",
			activePreset: "endo",
			windowWidth: 4400,
			windowLevel: 1300,
			viewportWindowOverrides: overrides,
		});
		assert.ok(panoHud !== null);
		assert.equal(panoHud.hasViewportOverride, false);
		assert.deepEqual(panoHud.hudWin, { ww: 4400, wl: 1300 });
	});

	it("7. Report snapshot state isolates strictly by study scope key and never leaks across patients", () => {
		const scopeA = buildCbctShotScopeKey({ patientId: "synth-pat-a", studyId: "synth-study-a" });
		const scopeB = buildCbctShotScopeKey({ patientId: "synth-pat-b", studyId: "synth-study-b" });
		const added = addReportSnapshot([], {
			viewport: "axial",
			dataUrl: TINY_SYNTH_PNG_DATA_URL,
			toothFdi: "26",
			capturedAtIso: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(added.ok, true);
		saveStudyReportSnapshots(scopeA, added.shots);

		const probeA = renderControllerProbe({
			isOpen: true,
			patientId: "synth-pat-a",
			studyIdForPersistence: "synth-study-a",
		});
		const probeB = renderControllerProbe({
			isOpen: true,
			patientId: "synth-pat-b",
			studyIdForPersistence: "synth-study-b",
		});
		assert.ok(probeA.ctrl && probeB.ctrl);
		assert.equal(probeA.ctrl.reportShots.length, 1);
		assert.equal(probeB.ctrl.reportShots.length, 0);
		assert.equal(loadStudyReportSnapshots(scopeB).length, 0);
	});
});
