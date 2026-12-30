/**
 * useCbctReportAndExports.ts — снимки отчёта А4, черновик заказ-наряда в лабораторию
 * и перенос результатов КЛКТ/эндодонтии в медкарту, план, смету, расписание и PDF (Layer 3).
 *
 * Гарантирует:
 * - Zero-Leak Draft для `labOrderDraft` при закрытии окна или смене пациента/серии.
 * - Чистый updater в React 19 StrictMode: `saveStudyReportSnapshots` вне `setReportShots`.
 * - Синхронный `reportShotsRef` исключает потерю кадров при быстрых последовательных снимках.
 */

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { DentalLabOrderData } from "../../../lab/DentalLabStudioModal";
import type { TreatmentPlanItem } from "../../../treatment-plans/types";
import { exportEndoToDiary, exportEndoToTreatmentPlan } from "../../endoClinicalIntegrationBridge";
import { getEndoClinicalDataForTooth } from "../../mpr/workspaces/endoCanalPipeline";
import { useCbctStudioExports } from "../../mpr/useCbctStudioExports";
import {
	addReportSnapshot,
	captureViewportShotDataUrl,
	loadStudyReportSnapshots,
	moveReportSnapshot,
	removeReportSnapshot,
	renameReportSnapshot,
	saveStudyReportSnapshots,
	toggleReportSnapshotIncluded,
	type CbctReportShotItem,
} from "../../mpr/exports/cbctReportSnapshots";
import type { RadiologyStudy } from "../../types";
import type { useCbctStudioModalState } from "../useCbctStudioModalState";
import {
	buildCbctShotScopeKey,
	resolveCbctEndoToothFdi,
	resolveReportShotViewport,
} from "./cbctControllerPureHelpers";

function captureEndoSliceDataUrl(
	crossSectionBaseCanvasRef: React.RefObject<HTMLCanvasElement | null> | undefined,
): string | null {
	try {
		if (crossSectionBaseCanvasRef?.current) {
			return crossSectionBaseCanvasRef.current.toDataURL("image/png");
		}
	} catch (err: unknown) {
		clientLogger.debug("[useCbctStudioController] Endo snapshot export skipped (canvas unavailable)", err, {
			module: "useCbctStudioController",
		});
	}
	return null;
}

export interface UseCbctReportAndExportsParams {
	readonly isOpen: boolean;
	readonly study?: RadiologyStudy | null | undefined;
	readonly studyIdForPersistence?: string | null | undefined;
	readonly studySeriesUidForPersistence?: string | null | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly effectiveApplyToDiary?: ((diaryText: string) => void) | undefined;
	readonly onApplyToDiary043?: ((diaryText: string) => void) | undefined;
	readonly onApplyToPlan?: ((item: TreatmentPlanItem) => void) | undefined;
	readonly resolvedClinicTimezone?: string | undefined;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
}

export function useCbctReportAndExports({
	isOpen,
	study,
	studyIdForPersistence,
	studySeriesUidForPersistence,
	patientName,
	patientId,
	effectiveApplyToDiary,
	onApplyToDiary043,
	onApplyToPlan,
	resolvedClinicTimezone,
	state,
}: UseCbctReportAndExportsParams) {
	const [isLabOrderModalOpen, setIsLabOrderModalOpen] = useState<boolean>(false);
	const [labOrderDraft, setLabOrderDraft] = useState<DentalLabOrderData | null>(null);

	const shotScopeKey = buildCbctShotScopeKey({
		patientId,
		studySeriesUidForPersistence,
		studyIdForPersistence,
		studyId: study?.id,
	});
	const [reportShots, setReportShots] = useState<readonly CbctReportShotItem[]>(() =>
		loadStudyReportSnapshots(shotScopeKey),
	);
	const reportShotsRef = useRef<readonly CbctReportShotItem[]>(reportShots);
	const lastShotScopeKeyRef = useRef<string>(shotScopeKey);

	useEffect(() => {
		if (lastShotScopeKeyRef.current !== shotScopeKey) {
			lastShotScopeKeyRef.current = shotScopeKey;
			const loaded = loadStudyReportSnapshots(shotScopeKey);
			reportShotsRef.current = loaded;
			setReportShots(loaded);
			setIsLabOrderModalOpen(false);
			setLabOrderDraft(null);
			return;
		}
		const loaded = loadStudyReportSnapshots(shotScopeKey);
		reportShotsRef.current = loaded;
		setReportShots(loaded);
	}, [shotScopeKey]);

	useEffect(() => {
		if (!isOpen) {
			setIsLabOrderModalOpen(false);
			setLabOrderDraft(null);
		}
	}, [isOpen]);

	const updateReportShots = useCallback(
		(updater: (prev: readonly CbctReportShotItem[]) => readonly CbctReportShotItem[]) => {
			const current =
				lastShotScopeKeyRef.current === shotScopeKey
					? reportShotsRef.current
					: loadStudyReportSnapshots(shotScopeKey);
			const next = updater(current);
			lastShotScopeKeyRef.current = shotScopeKey;
			reportShotsRef.current = next;
			setReportShots(next);
			saveStudyReportSnapshots(shotScopeKey, next);
		},
		[shotScopeKey],
	);

	const handleCaptureReportShot = useCallback(() => {
		const viewport = resolveReportShotViewport(state.studioMode, state.activeViewport);
		const dataUrl = captureViewportShotDataUrl({
			viewport,
			axialBaseCanvasRef: state.axialBaseCanvasRef,
			axialOverlayCanvasRef: state.axialOverlayCanvasRef,
			coronalBaseCanvasRef: state.coronalBaseCanvasRef,
			coronalOverlayCanvasRef: state.coronalOverlayCanvasRef,
			sagittalBaseCanvasRef: state.sagittalBaseCanvasRef,
			sagittalOverlayCanvasRef: state.sagittalOverlayCanvasRef,
			panoBaseCanvasRef: state.panoBaseCanvasRef,
			panoOverlayCanvasRef: state.panoOverlayCanvasRef,
			crossSectionBaseCanvasRef: state.crossSectionBaseCanvasRef,
			crossSectionOverlayCanvasRef: state.crossSectionOverlayCanvasRef,
		});
		if (!dataUrl) {
			showToast("Не удалось сохранить кадр: откройте снимок КЛКТ и попробуйте снова", "warning");
			return;
		}
		const current =
			lastShotScopeKeyRef.current === shotScopeKey
				? reportShotsRef.current
				: loadStudyReportSnapshots(shotScopeKey);
		const result = addReportSnapshot(current, {
			viewport,
			dataUrl,
			toothFdi: state.activeCrossSection?.nearestToothFdi ?? null,
		});
		if (!result.ok) {
			showToast(result.messageRu || "Не удалось добавить кадр в отчёт", "warning");
			return;
		}
		lastShotScopeKeyRef.current = shotScopeKey;
		reportShotsRef.current = result.shots;
		setReportShots(result.shots);
		saveStudyReportSnapshots(shotScopeKey, result.shots);
		showToast(`Кадр добавлен в отчёт А4 (${result.shots.length})`, "success", 2800);
	}, [
		shotScopeKey,
		state.studioMode,
		state.activeViewport,
		state.activeCrossSection?.nearestToothFdi,
		state.axialBaseCanvasRef,
		state.axialOverlayCanvasRef,
		state.coronalBaseCanvasRef,
		state.coronalOverlayCanvasRef,
		state.sagittalBaseCanvasRef,
		state.sagittalOverlayCanvasRef,
		state.panoBaseCanvasRef,
		state.panoOverlayCanvasRef,
		state.crossSectionBaseCanvasRef,
		state.crossSectionOverlayCanvasRef,
	]);

	const handleRenameReportShot = useCallback(
		(id: string, nextLabel: string) => {
			updateReportShots((prev) => renameReportSnapshot(prev, id, nextLabel));
		},
		[updateReportShots],
	);

	const handleRemoveReportShot = useCallback(
		(id: string) => {
			updateReportShots((prev) => removeReportSnapshot(prev, id));
		},
		[updateReportShots],
	);

	const handleToggleReportShotIncluded = useCallback(
		(id: string) => {
			updateReportShots((prev) => toggleReportSnapshotIncluded(prev, id));
		},
		[updateReportShots],
	);

	const handleMoveReportShot = useCallback(
		(id: string, direction: "up" | "down") => {
			updateReportShots((prev) => moveReportSnapshot(prev, id, direction));
		},
		[updateReportShots],
	);

	const handleOpenLabOrder = useCallback((draft: DentalLabOrderData) => {
		setLabOrderDraft(draft);
		setIsLabOrderModalOpen(true);
	}, []);

	const {
		isAnonymized,
		handleExportToPlan: handleImplantExportToPlan,
		handleExportToSchedule,
		handleExportToEmr: handleImplantExportToEmr,
		handleExportCbctToFinance,
		handleExportToLab,
		handleExportPdfReport,
	} = useCbctStudioExports({
		patientId,
		patientDisplayName: state.patientDisplayName,
		study,
		activeCrossSection: state.activeCrossSection,
		activeCaliper: state.activeCaliper,
		currentImplantSpec: state.currentImplantSpec,
		currentImplantPose: state.currentImplantPose,
		currentCanal: state.currentCanal,
		implantAngulationDeg: state.implantAngulationDeg,
		displayBoneClass: state.displayBoneClass,
		displayMeanHU: state.displayMeanHU,
		displayNerveClearanceMm: state.displayNerveClearanceMm,
		displayTorque: state.displayTorque,
		displayDrillingProtocol: state.displayDrillingProtocol,
		nerveAuditResult: state.nerveAuditResult,
		huSamplingResult: state.huSamplingResult,
		mischClassification: state.mischClassification,
		onApplyToPlan,
		onApplyToDiary043,
		onOpenLabOrder: handleOpenLabOrder,
		reportShots,
		clinicTimezone: resolvedClinicTimezone,
	});

	const handleExportToEmr = useCallback(() => {
		if (state.studioMode === "endo") {
			const toothFdi = resolveCbctEndoToothFdi({
				nearestToothFdi: state.activeCrossSection?.nearestToothFdi,
				targetToothFdi: state.currentImplantPose?.targetToothFdi,
				firstAnchorToothFdi: state.archCurve.anchors[0]?.toothFdi,
			});
			if (toothFdi === null) {
				showToast("Выберите зуб на КЛКТ перед переносом эндопротокола в медкарту", "warning");
				return;
			}
			const { clinicalData, report, canals } = getEndoClinicalDataForTooth(
				state.volume,
				toothFdi,
				state.archCurve,
			);
			const sliceDataUrl = captureEndoSliceDataUrl(state.crossSectionBaseCanvasRef);
			const exported = exportEndoToDiary({
				patientId,
				patientDisplayName: patientName,
				toothFdi,
				clinicalData,
				report,
				canals,
				sliceDataUrl,
			});
			if (effectiveApplyToDiary) {
				effectiveApplyToDiary(`${exported.statusLocalis}\n\n${exported.treatmentDescription}`);
			}
			showToast(`Эндодонтический протокол 3D КЛКТ (зуб #${toothFdi}) перенесен в медицинскую карту`, "success");
			return;
		}
		handleImplantExportToEmr();
	}, [
		state.studioMode,
		state.activeCrossSection,
		state.currentImplantPose,
		state.volume,
		state.archCurve,
		state.crossSectionBaseCanvasRef,
		patientId,
		patientName,
		effectiveApplyToDiary,
		handleImplantExportToEmr,
	]);

	const handleExportToPlan = useCallback(() => {
		if (state.studioMode === "endo") {
			const toothFdi = resolveCbctEndoToothFdi({
				nearestToothFdi: state.activeCrossSection?.nearestToothFdi,
				targetToothFdi: state.currentImplantPose?.targetToothFdi,
				firstAnchorToothFdi: state.archCurve.anchors[0]?.toothFdi,
			});
			if (toothFdi === null) {
				showToast("Выберите зуб на КЛКТ перед добавлением эндодонтии в план лечения", "warning");
				return;
			}
			const { clinicalData, report, canals } = getEndoClinicalDataForTooth(
				state.volume,
				toothFdi,
				state.archCurve,
			);
			const sliceDataUrl = captureEndoSliceDataUrl(state.crossSectionBaseCanvasRef);
			const exportedItems = exportEndoToTreatmentPlan({
				patientId,
				patientDisplayName: patientName,
				toothFdi,
				clinicalData,
				report,
				canals,
				sliceDataUrl,
			});
			if (onApplyToPlan) exportedItems.forEach((it) => onApplyToPlan(it));
			showToast(`Эндодонтические услуги (зуб #${toothFdi}) добавлены в план лечения`, "success");
			return;
		}
		handleImplantExportToPlan();
	}, [
		state.studioMode,
		state.activeCrossSection,
		state.currentImplantPose,
		state.volume,
		state.archCurve,
		state.crossSectionBaseCanvasRef,
		patientId,
		patientName,
		onApplyToPlan,
		handleImplantExportToPlan,
	]);

	return {
		isLabOrderModalOpen,
		setIsLabOrderModalOpen,
		labOrderDraft,
		handleOpenLabOrder,
		reportShots,
		isAnonymized,
		handleCaptureReportShot,
		handleRenameReportShot,
		handleRemoveReportShot,
		handleToggleReportShotIncluded,
		handleMoveReportShot,
		handleExportToEmr,
		handleExportToPlan,
		handleExportToSchedule,
		handleExportCbctToFinance,
		handleExportToLab,
		handleExportPdfReport,
	};
}
