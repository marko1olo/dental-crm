/**
 * apps/web/src/hooks/appLogic/settingsIntegrationsModules/useImagingAndDicomLogic.ts
 *
 * Sub-hook for DICOM / CBCT imaging studies filtering, MPR projections,
 * and DICOM workbench integration.
 */

import { useMemo } from "react";
import type { Dashboard, Patient } from "@dental/shared";
import { buildMprAxisGuidance, mprProjectionCompassLabels } from "../../../mprControlMath";
import { useImagingStore } from "../../../store/imagingStore";
import type { AppView } from "../../../utils/routeUtils";
import { useDicomWorkbenchModule } from "../../domains/useDicomWorkbenchModule";
import type { DicomAuthContext } from "../../domains/dicomWorkbench/types";
import { useShallow } from "zustand/react/shallow";

export interface UseImagingAndDicomLogicProps {
	auth: DicomAuthContext;
	currentView: AppView;
	dashboard: Dashboard | null;
	documentPatient: Patient | null;
	selectedPatientId: string;
}

export function useImagingAndDicomLogic({
	auth,
	currentView,
	dashboard,
	documentPatient,
	selectedPatientId,
}: UseImagingAndDicomLogicProps) {
	// D-09: Не подписываем корень appLogic на высокочастотные MPR/viewer поля (mprAxisDeg, mprSlabMm,
	// mprProjection, imagingViewerState) — их читаем через .getState() без каскадных ре-рендеров App.tsx.
	const {
		imagingKindFilter,
		imagingToothFilter,
		setImagingToothFilter,
		setImagingViewerState,
	} = useImagingStore(
		useShallow((s) => ({
			imagingKindFilter: s.imagingKindFilter,
			imagingToothFilter: s.imagingToothFilter,
			setImagingToothFilter: s.setImagingToothFilter,
			setImagingViewerState: s.setImagingViewerState,
		})),
	);

	const activeImagingStudies = useMemo(() => {
		if (!dashboard?.imagingStudies?.length) return [];
		const patientId = documentPatient?.id ?? selectedPatientId;
		if (!patientId) return dashboard.imagingStudies;
		return (
			dashboard.imagingStudies.filter(
				(study) => study.patientId === patientId,
			) ?? []
		);
	}, [dashboard?.imagingStudies, documentPatient?.id, selectedPatientId]);

	const visibleImagingStudies = useMemo(() => {
		let list = activeImagingStudies;
		if (imagingKindFilter !== "all") {
			list = list.filter((study) => study.kind === imagingKindFilter);
		}
		if (imagingToothFilter && imagingToothFilter !== "all") {
			list = list.filter(
				(study) =>
					String(study.toothCode ?? "").trim() ===
					String(imagingToothFilter).trim(),
			);
		}
		return list;
	}, [activeImagingStudies, imagingKindFilter, imagingToothFilter]);

	const mprProjectionCompass = useMemo(() => {
		return mprProjectionCompassLabels(useImagingStore.getState().mprProjection);
	}, []);

	const dicomWorkbenchModule = useDicomWorkbenchModule({
		auth,
		currentView,
		visibleImagingStudies,
	});

	const { selectedImagingStudy } = dicomWorkbenchModule;

	const mprAxisGuidance = useMemo(() => {
		const { mprAxisDeg, mprSlabMm } = useImagingStore.getState();
		return buildMprAxisGuidance({
			canOpenMpr: Boolean(selectedImagingStudy?.kind === "cbct"),
			axisDeg: mprAxisDeg ?? 0,
			slabMm: mprSlabMm ?? 1,
			sliceFraction: 0.5,
		});
	}, [selectedImagingStudy?.kind]);

	const imagingViewerState = useMemo(() => useImagingStore.getState().imagingViewerState, []);

	return {
		visibleImagingStudies,
		imagingToothFilter,
		setImagingToothFilter,
		imagingViewerState,
		setImagingViewerState,
		mprProjectionCompass,
		mprAxisGuidance,
		dicomWorkbenchModule,
	};
}
