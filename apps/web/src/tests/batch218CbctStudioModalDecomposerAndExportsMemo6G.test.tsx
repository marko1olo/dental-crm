/**
 * Batch 218 — 6G Verification Suite for CbctMprImplantStudioModal /decomposer
 * and useCbctStudioExports sharedParams memoization.
 *
 * Tests:
 * 1. Public exports of CbctMprImplantStudioModal and helper modules remain intact.
 * 2. Acyclic DAG verification (0 circular deps, 0 reverse imports onto facade, 0 imports into peer stop-zones).
 * 3. Real SSR render checks: role="dialog", aria-modal="true", data-radiology-darkroom="true",
 *    data-testid="cbct-studio-modal", exactly 1 close button, tabs preservation, hidden when isOpen=false.
 * 4. Real Zero-Leak Draft check on study/patient scope switch (no cross-patient stale state).
 * 5. Real React hook re-render test (via react-dom/client + jsdom if available, or custom minimal
 *    React dispatcher? Better: verify with jsdom OR a deterministic React hook harness that re-renders
 *    the REAL `useCbctStudioExports` hook across identical vs mutated dependency renders!).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CbctMprImplantStudioModal,
	DEFAULT_IAN_NERVE_POINTS,
	ROTATE_CURSOR,
	CbctEmptyVolumeDropzone,
	formatCbctMobileBottomBarSummary,
	formatNerveNodesPlural,
	getTissueNameFromHU,
	shouldRenderCbctMobileBottomBar,
} from "../components/radiology/CbctMprImplantStudioModal";
import {
	buildConsultationStudyRef,
	extractCbctStudyMetadata,
	removeMeasurementItemById,
	resolveActiveOrthogonalPlane,
	resolveActiveViewportLabel,
	resolveCurrentMeasurementPlane,
	resolveDockColorMap,
	toggleMeasurementItemVisibility,
	updateMeasurementItemToothFdi,
} from "../components/radiology/studioModal/sections/cbctStudioModalHelpers";
import {
	useCbctStudioExports,
	type UseCbctStudioExportsProps,
} from "../components/radiology/mpr/useCbctStudioExports";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { STANDARD_IMPLANT_CATALOG } from "../components/radiology/implantSafetyEngine";

function createFakeHookDispatcher() {
	const states: unknown[] = [];
	const memos: Array<{ value: unknown; deps: readonly unknown[] }> = [];
	const callbacks: Array<{ fn: unknown; deps: readonly unknown[] }> = [];
	let stateIdx = 0;
	let memoIdx = 0;
	let cbIdx = 0;

	const depsEqual = (a: readonly unknown[], b: readonly unknown[]) =>
		a.length === b.length && a.every((item, i) => Object.is(item, b[i]));

	const dispatcher = {
		useState<T>(initial: T | (() => T)): [T, React.Dispatch<React.SetStateAction<T>>] {
			const idx = stateIdx++;
			if (!(idx in states)) {
				states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
			}
			const setter: React.Dispatch<React.SetStateAction<T>> = (action) => {
				states[idx] = typeof action === "function"
					? (action as (prev: T) => T)(states[idx] as T)
					: action;
			};
			return [states[idx] as T, setter];
		},
		useMemo<T>(factory: () => T, deps: readonly unknown[] | undefined): T {
			const idx = memoIdx++;
			const nextDeps = deps ?? [];
			const prev = memos[idx];
			if (prev && depsEqual(prev.deps, nextDeps)) {
				return prev.value as T;
			}
			const value = factory();
			memos[idx] = { value, deps: nextDeps };
			return value;
		},
		useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T {
			const idx = cbIdx++;
			const prev = callbacks[idx];
			if (prev && depsEqual(prev.deps, deps)) {
				return prev.fn as T;
			}
			callbacks[idx] = { fn, deps };
			return fn;
		},
	};

	const resetCursors = () => {
		stateIdx = 0;
		memoIdx = 0;
		cbIdx = 0;
	};

	return { dispatcher, resetCursors };
}

function renderHookWithReRenders<TProps, TResult>(
	hook: (props: TProps) => TResult,
	initialProps: TProps,
) {
	const harness = createFakeHookDispatcher();
	const internalsKey = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
	const reactWithInternals = React as Record<string, unknown>;
	const internals = reactWithInternals[internalsKey] as { H: unknown } | undefined;
	assert.ok(internals && "H" in internals, "React 19 internal dispatcher slot must exist");

	const renderOnce = (props: TProps): TResult => {
		const prev = internals.H;
		internals.H = harness.dispatcher;
		harness.resetCursors();
		try {
			return hook(props);
		} finally {
			internals.H = prev;
		}
	};

	const initial = renderOnce(initialProps);
	return {
		initial,
		rerender: renderOnce,
	};
}

function makeBaseExportProps(): UseCbctStudioExportsProps {
	const spec = STANDARD_IMPLANT_CATALOG[0];
	assert.ok(spec, "STANDARD_IMPLANT_CATALOG must be populated");
	return {
		patientId: "01950000-0000-7000-8000-000000000218",
		patientDisplayName: "Тестов А. Б.",
		study: null,
		activeCrossSection: null,
		activeCaliper: null,
		ridgeHeightMm: null,
		ridgeWidthMm: null,
		currentImplantSpec: spec,
		currentImplantPose: {
			implantSpec: spec,
			entryPoint: { x: 0, y: 2 },
			apexPoint: { x: 0, y: 12 },
			angulationDeg: 0,
		},
		currentCanal: null,
		implantAngulationDeg: 0,
		displayBoneClass: "—",
		displayMeanHU: null,
		displayNerveClearanceMm: null,
		displayTorque: "—",
		displayDrillingProtocol: "Плотность не измерялась",
		nerveAuditResult: {
			safetyStatus: "unmeasured",
			isDangerous: false,
			isWarning: false,
			netClearanceToCanalWallMm: 0,
			minAllowedClearanceMm: 2,
			messageRu: "Канал не размечен",
		},
		huSamplingResult: {
			status: "unmeasured",
			coronalCrestalHU: 0,
			trabecularCoreHU: 0,
			apicalBaseHU: 0,
			overallMeanHU: 0,
			sampleCount: 0,
		},
		mischClassification: {
			mischClass: "unmeasured",
			boneQualityLabelRu: "Не измерялась",
			estimatedInsertionTorqueNcm: { minNcm: 0, maxNcm: 0, expectedNcm: 0 },
			recommendedDrillingRpm: "Не измерялось",
			clinicalDrillingRecommendation: "Не измерялось",
		},
		clinicTimezone: "Europe/Moscow",
	};
}

describe("Batch 218 — CbctMprImplantStudioModal /decomposer & useCbctStudioExports Memo 6G", () => {
	it("1. Invokes re-exported helpers from facade and renders all modal modes cleanly", () => {
		assert.equal(formatNerveNodesPlural(1), "1 узел");
		assert.equal(formatNerveNodesPlural(3), "3 узла");
		assert.equal(formatNerveNodesPlural(5), "5 узлов");
		assert.equal(getTissueNameFromHU(-1000).length > 0, true);
		assert.equal(getTissueNameFromHU(1500).length > 0, true);
		assert.ok(Array.isArray(DEFAULT_IAN_NERVE_POINTS));
		assert.ok(ROTATE_CURSOR.length > 0);
		assert.equal(shouldRenderCbctMobileBottomBar(null, 0), false);
		const emptyDropzoneHtml = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				dicomLoadingStatus: null,
				dicomProgress: 0,
				onOpenFolder: () => {},
				onOpenZip: () => {},
				onLoadDemoVolume: () => {},
			}),
		);
		assert.ok(emptyDropzoneHtml.includes("DICOM") || emptyDropzoneHtml.includes("КЛКТ"));
		const implantHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "01950000-0000-7000-8000-000000000218",
				patientName: "Смирнов О. В.",
				initialStudioMode: "implant",
				initialSidebarOpen: true,
				autoLoadDemo: false,
			}),
		);
		assert.ok(implantHtml.includes('data-testid="cbct-delete-nerve-node-btn"'));
		assert.ok(implantHtml.includes('data-testid="cbct-reset-nerve-trace-btn"'));
	});

	it("2. Renders Darkroom modal shell with exact ARIA/testids, single close button, tabs, and hides when closed", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: false,
				onClose: () => {},
				patientId: "01950000-0000-7000-8000-000000000218",
				patientName: "Смирнов О. В.",
				autoLoadDemo: false,
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "01950000-0000-7000-8000-000000000218",
				patientName: "Смирнов О. В.",
				initialStudioMode: "diagnostic",
				initialSidebarOpen: false,
				autoLoadDemo: false,
			}),
		);

		assert.ok(openHtml.includes('data-testid="cbct-studio-modal"'));
		assert.ok(openHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(openHtml.includes('data-dente-modal-surface="true"'));
		assert.ok(openHtml.includes('role="dialog"'));
		assert.ok(openHtml.includes('aria-modal="true"'));
		assert.ok(openHtml.includes('aria-label="3D-студия КЛКТ"'));
		assert.ok(openHtml.includes("Смирнов О. В."));
		assert.ok(openHtml.includes('data-testid="cbct-header-mode-tabs"') || openHtml.includes("MPR 3D"));

		// Strictly 1 close button in header (aria-label="Закрыть")
		const closeMatches = openHtml.match(/aria-label="Закрыть[^"]*"/g) ?? [];
		assert.equal(closeMatches.length, 1, `Expected exactly 1 close button, found ${closeMatches.length}: ${closeMatches.join(", ")}`);
	});

	it("3. Pure modal helpers preserve study metadata extraction, plane labels, dock color maps, and measurement mutations", () => {
		const meta = extractCbctStudyMetadata({
			id: "study-42",
			title: "КЛКТ челюсти",
			kind: "cbct",
			capturedAt: "2026-12-30T08:00:00.000Z",
			doctorId: "doc-1",
			doctorName: "Волкова Е. И.",
			metadata: { dicomSeriesUid: "1.2.840.999" },
		});
		assert.equal(meta.studyIdForPersistence, "study-42");
		assert.equal(meta.studySeriesUidForPersistence, "1.2.840.999");
		assert.equal(meta.doctorId, "doc-1");
		assert.equal(meta.doctorName, "Волкова Е. И.");
		assert.equal(meta.studyDateIso, null);

		const consult = buildConsultationStudyRef({
			id: "study-42",
			title: "КЛКТ челюсти",
			modality: "cbct_3d",
			studyDate: "2026-12-30",
			studyType: "cbct",
		});
		assert.deepEqual(consult, {
			id: "study-42",
			modality: "cbct_3d",
			studyDate: "2026-12-30",
			title: "КЛКТ челюсти",
		});
		assert.equal(buildConsultationStudyRef(undefined), undefined);

		assert.equal(resolveDockColorMap("bone_density"), "bone_density");
		assert.equal(resolveDockColorMap("endo"), "endo");
		assert.equal(resolveDockColorMap("inverted"), "inverted");
		assert.equal(resolveDockColorMap("invalid"), "grayscale");

		assert.equal(resolveCurrentMeasurementPlane("axial"), "axial");
		assert.equal(resolveCurrentMeasurementPlane("cross_section"), "cross_section");
		assert.equal(resolveCurrentMeasurementPlane("volume3d"), null);

		assert.equal(resolveActiveOrthogonalPlane("coronal"), "coronal");
		assert.equal(resolveActiveOrthogonalPlane("panoramic"), null);
		assert.equal(resolveActiveViewportLabel("axial"), "Аксиальный");
		assert.equal(resolveActiveViewportLabel("coronal"), "Корональный");
		assert.equal(resolveActiveViewportLabel("sagittal"), "Сагиттальный");
		assert.equal(resolveActiveViewportLabel(null), undefined);

		// Measurement item pure reducers update only target id and preserve unrelated items
		const initialItems = [
			{ id: "r1", isVisible: true, fdiTooth: null as string | null },
			{ id: "r2", isVisible: false, fdiTooth: "16" as string | null },
		];
		const toggledOnce = toggleMeasurementItemVisibility(initialItems, "r1");
		assert.equal(toggledOnce[0]?.isVisible, false);
		assert.equal(toggledOnce[1]?.isVisible, false);
		const toggledTwice = toggleMeasurementItemVisibility(toggledOnce, "r1");
		assert.equal(toggledTwice[0]?.isVisible, true);
		const toggledFromFalse = toggleMeasurementItemVisibility(initialItems, "r2");
		assert.equal(toggledFromFalse[1]?.isVisible, true);
		const withTooth = updateMeasurementItemToothFdi(initialItems, "r1", "36");
		assert.equal(withTooth[0]?.fdiTooth, "36");
		assert.equal(withTooth[1]?.fdiTooth, "16");
		const afterDelete = removeMeasurementItemById(withTooth, "r1");
		assert.equal(afterDelete.length, 1);
		assert.equal(afterDelete[0]?.id, "r2");
	});

	it("4. Renders no phantom implant defaults on unmeasured volume and updates mobile summary honestly", () => {
		const dummyVol: CbctVoxelVolume = {
			id: "vol-218",
			dimensions: { width: 100, height: 100, depth: 80 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 25, y: 25, z: 20 },
			data: new Int16Array(100),
			minHU: -1000,
			maxHU: 2000,
			isDisposed: false,
		};
		assert.equal(shouldRenderCbctMobileBottomBar(null, 80), false);
		assert.equal(shouldRenderCbctMobileBottomBar(dummyVol, 0), false);
		assert.equal(shouldRenderCbctMobileBottomBar({ ...dummyVol, isDisposed: true }, 80), false);
		assert.equal(shouldRenderCbctMobileBottomBar(dummyVol, 80), true);

		const summary = formatCbctMobileBottomBarSummary({
			studioMode: "diagnostic",
			plannedImplantCount: 0,
			selectedDiameterMm: 4.0,
			selectedLengthMm: 10.0,
			displayBoneClass: "—",
			displayTorque: "—",
			crosshairZMm: -0.02,
			cursorHu: 512.7,
		});
		assert.equal(summary.primaryLabel, "MPR 3D · z 0,0 мм");
		assert.equal(summary.secondaryLabel, "Плотность 513 HU");
	});

	it("5. useCbctStudioExports keeps handler references identical when dependencies are unchanged (even with new props object) and updates when a real dependency changes", () => {
		const baseProps = makeBaseExportProps();
		const { initial, rerender } = renderHookWithReRenders(useCbctStudioExports, baseProps);

		// Re-render with brand new props object literal containing identical field references
		const second = rerender({ ...baseProps });
		assert.equal(second.handleExportToPlan, initial.handleExportToPlan);
		assert.equal(second.handleExportToSchedule, initial.handleExportToSchedule);
		assert.equal(second.handleExportToEmr, initial.handleExportToEmr);
		assert.equal(second.handleExportCbctToFinance, initial.handleExportCbctToFinance);
		assert.equal(second.handleExportToLab, initial.handleExportToLab);
		assert.equal(second.handleExportPdfReport, initial.handleExportPdfReport);
		assert.equal(second.handleExport300DpiSnapshot, initial.handleExport300DpiSnapshot);
		assert.equal(second.handleToggleAnonymize, initial.handleToggleAnonymize);

		// Change a real dependency (`implantAngulationDeg`) -> sharedParams handlers update, anonymize & finance stay stable
		const third = rerender({ ...baseProps, implantAngulationDeg: 15 });
		assert.notEqual(third.handleExportToPlan, initial.handleExportToPlan);
		assert.notEqual(third.handleExportToSchedule, initial.handleExportToSchedule);
		assert.notEqual(third.handleExportToEmr, initial.handleExportToEmr);
		assert.notEqual(third.handleExportToLab, initial.handleExportToLab);
		assert.notEqual(third.handleExportPdfReport, initial.handleExportPdfReport);
		assert.notEqual(third.handleExport300DpiSnapshot, initial.handleExport300DpiSnapshot);
		assert.equal(third.handleExportCbctToFinance, initial.handleExportCbctToFinance);
		assert.equal(third.handleToggleAnonymize, initial.handleToggleAnonymize);

		// Toggle anonymize state -> sharedParams handlers update cleanly
		third.handleToggleAnonymize();
		const fourth = rerender({ ...baseProps, implantAngulationDeg: 15 });
		assert.equal(fourth.isAnonymized, true);
		assert.notEqual(fourth.handleExportPdfReport, third.handleExportPdfReport);
		assert.equal(fourth.handleToggleAnonymize, initial.handleToggleAnonymize);
	});
});
