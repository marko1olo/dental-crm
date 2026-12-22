/**
 * useDicomWorkbenchState (Layer 3)
 *
 * Encapsulates computed state, local AbortController operations,
 * MPR slice clamping, session state, and imaging folder draft recovery.
 */

import type {
	Dashboard,
	ImagingViewerSessionState,
} from "@dental/shared";
import { useMemo, useRef, useState } from "react";
import {
	imagingViewerPlans,
	type LocalImagingFolderDraft,
} from "../../../AppConstants";
import {
	isBrowserImagingScanAbortError,
	viewerWindowPresetForStudy,
} from "../../../AppHelpers";
import {
	imagingCaptureDistanceMs,
	imagingComparisonScore,
} from "../../../imagingComparison";
import { useAppStore } from "../../../store/appStore";
import { useImagingStore } from "../../../store/imagingStore";
import { buildLocalImagingFolderRecoveryDraft } from "./dicomStudyLoader";
import { clampMprSlice } from "./dicomSyncCoordinator";
import type { DicomFirstFramePreviewRequestContext } from "./types";
import { useShallow } from "zustand/react/shallow";

export function useDicomWorkbenchState(
	currentView: string,
	visibleImagingStudies: Dashboard["imagingStudies"],
) {
	// D-09: Не подписываем корневой appLogic на все поля imagingStore (включая высокочастотные
	// mprAxisDeg/mprSlabMm/mprProjection/mprSliceIndex/imagingViewerState) — подписываемся только
	// на низкочастотные ключи выбора исследования и фильтра, а остальные читаем через getState().
	const {
		dicomSeriesPreview,
		selectedImagingStudyId,
		dicomWorkbenchServerBundles,
		imagingKindFilter,
	} = useImagingStore(
		useShallow((s) => ({
			dicomSeriesPreview: s.dicomSeriesPreview,
			selectedImagingStudyId: s.selectedImagingStudyId,
			dicomWorkbenchServerBundles: s.dicomWorkbenchServerBundles,
			imagingKindFilter: s.imagingKindFilter,
		})),
	);
	const imagingStore = useImagingStore.getState();
	const dashboard = useAppStore((s) => s.dashboard);

	const [dicomFirstFramePreviewRequest, setDicomFirstFramePreviewRequest] =
		useState<DicomFirstFramePreviewRequestContext | null>(null);

	const localDicomOperationAbortRef = useRef<AbortController | null>(null);

	const activeOrganizationId =
		dashboard?.clinicSettings?.profile?.organizationId ?? null;

	const cbctWorkbenchSeries =
		dicomSeriesPreview?.series?.find(
			(series) => series.mprReadiness.volumeCandidate,
		) ??
		dicomSeriesPreview?.series?.find(
			(series) => series.recommendedViewer === "cbct_mpr",
		) ??
		null;

	const latestImagingStudy = visibleImagingStudies[0] ?? null;
	const selectedImagingStudy =
		visibleImagingStudies?.find(
			(study) => study.id === selectedImagingStudyId,
		) ?? latestImagingStudy;

	const selectedImagingViewerPlan = selectedImagingStudy
		? imagingViewerPlans[selectedImagingStudy.kind]
		: null;

	const latestDicomWorkbenchServerBundle =
		dicomWorkbenchServerBundles?.[0] ?? null;

	const mprSliceMaxIndex = Math.max(
		0,
		(cbctWorkbenchSeries?.fileCount ?? 1) - 1,
	);
	const mprSafeSliceIndex = clampMprSlice(
		imagingStore.mprSliceIndex,
		mprSliceMaxIndex,
	);

	const currentImagingViewerSessionState = useMemo<ImagingViewerSessionState>(() => {
		const latest = useImagingStore.getState();
		return {
			mode:
				selectedImagingViewerPlan?.mode === "cbct_mpr"
					? "mpr"
					: selectedImagingViewerPlan?.mode === "photo"
						? "photo"
						: "two_d",
			activeTool: latest.imagingViewerActiveTool,
			activeQuickActionId: latest.ctPlanningActiveQuickActionId,
			windowPreset:
				selectedImagingStudy?.kind === "cbct"
					? latest.mprWindowPreset
					: viewerWindowPresetForStudy(selectedImagingStudy?.kind),
			windowCenter: null,
			windowWidth: null,
			brightness: latest.imagingViewerState.brightness,
			contrast: latest.imagingViewerState.contrast,
			inverted: latest.imagingViewerState.inverted,
			rotationDeg: latest.imagingViewerState.rotationDeg,
			flipHorizontal: latest.imagingViewerState.flipHorizontal,
			zoom: latest.imagingViewerState.zoom,
			panX: 0,
			panY: 0,
			sliceIndex:
				selectedImagingStudy?.kind === "cbct" ? mprSafeSliceIndex : null,
			projection:
				selectedImagingStudy?.kind === "cbct"
					? latest.mprProjection
					: null,
			axisDeg: latest.mprAxisDeg,
			slabMm: latest.mprSlabMm,
			crosshair: latest.mprCrosshairEnabled,
			linkedPlanes: latest.mprLinkedPlanesEnabled,
			implantPlan: latest.ctPlanningImplantPlan,
		};
	}, [
		mprSafeSliceIndex,
		selectedImagingStudy?.kind,
		selectedImagingViewerPlan?.mode,
	]);

	const imagingPreviewWorkset = useMemo(() => {
		if (currentView !== "imaging" || !dashboard?.imagingStudies?.length) {
			return [];
		}
		const activeStudies = (dashboard.imagingStudies || [])
			.filter((study) => study.patientId === dashboard?.activeVisit?.patientId)
			.sort((left, right) => right.capturedAt.localeCompare(left.capturedAt));
		const visibleStudies =
			imagingKindFilter === "all"
				? activeStudies
				: activeStudies.filter(
						(study) => study.kind === imagingKindFilter,
					);
		const selectedStudy =
			visibleStudies?.find(
				(study) => study.id === selectedImagingStudyId,
			) ??
			visibleStudies[0] ??
			null;
		const comparisonStudies = selectedStudy
			? activeStudies
					.filter((study) => study.id !== selectedStudy.id)
					.map((study) => ({
						study,
						score: imagingComparisonScore(selectedStudy, study),
					}))
					.sort(
						(left, right) =>
							right.score - left.score ||
							imagingCaptureDistanceMs(
								selectedStudy.capturedAt,
								left.study.capturedAt,
							) -
								imagingCaptureDistanceMs(
									selectedStudy.capturedAt,
									right.study.capturedAt,
								) ||
							right.study.capturedAt.localeCompare(left.study.capturedAt),
					)
					.slice(0, 4)
					.map((item) => item.study)
			: [];
		const workset = new Map<string, (typeof visibleStudies)[number]>();
		[selectedStudy, ...comparisonStudies, ...visibleStudies].forEach(
			(study) => {
				if (study) workset.set(study.id, study);
			},
		);
		return Array.from(workset.values());
	}, [
		currentView,
		dashboard,
		imagingKindFilter,
		selectedImagingStudyId,
	]);

	function stageLocalImagingFolderRecovery(
		folderPath: string,
		metadata: Partial<
			Omit<LocalImagingFolderDraft, "version" | "folderPath" | "savedAt">
		> = {},
	) {
		const draft = buildLocalImagingFolderRecoveryDraft(
			folderPath,
			metadata,
			activeOrganizationId,
		);
		imagingStore.setLocalImagingFolderDraft(draft);
		return draft;
	}

	function rememberLocalImagingFolder(
		folderPath: string,
		metadata: Partial<
			Omit<LocalImagingFolderDraft, "version" | "folderPath" | "savedAt">
		> = {},
	) {
		const draft = stageLocalImagingFolderRecovery(folderPath, metadata);
		if (draft) imagingStore.setImagingFolderPath(draft.folderPath);
		return draft;
	}

	function startLocalDicomOperation() {
		localDicomOperationAbortRef.current?.abort();
		const controller = new AbortController();
		localDicomOperationAbortRef.current = controller;
		imagingStore.setIsLocalDicomOperationActive(true);
		return controller;
	}

	function finishLocalDicomOperation(controller: AbortController) {
		if (localDicomOperationAbortRef.current !== controller) return;
		localDicomOperationAbortRef.current = null;
		imagingStore.setIsLocalDicomOperationActive(false);
	}

	function cancelLocalDicomOperation() {
		localDicomOperationAbortRef.current?.abort();
	}

	function isLocalDicomOperationAbortError(error: unknown) {
		return isBrowserImagingScanAbortError(error);
	}

	return {
		imagingStore,
		dashboard,
		activeOrganizationId,
		dicomFirstFramePreviewRequest,
		setDicomFirstFramePreviewRequest,
		cbctWorkbenchSeries,
		latestImagingStudy,
		selectedImagingStudy,
		selectedImagingViewerPlan,
		latestDicomWorkbenchServerBundle,
		mprSliceMaxIndex,
		mprSafeSliceIndex,
		currentImagingViewerSessionState,
		imagingPreviewWorkset,
		stageLocalImagingFolderRecovery,
		rememberLocalImagingFolder,
		startLocalDicomOperation,
		finishLocalDicomOperation,
		cancelLocalDicomOperation,
		isLocalDicomOperationAbortError,
	};
}
