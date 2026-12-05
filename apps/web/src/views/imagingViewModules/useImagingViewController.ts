import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/GlobalToast";
import { processCameraPhotoCapture } from "../../components/imaging";
import { routeOpenCbctPopout } from "../../utils/runtimeRouter";
import type { ImagingModalId, ImagingStudy, ImagingViewProps } from "./imagingViewTypes";
import { useImagingStudyMetadataAttach } from "./useImagingStudyMetadataAttach";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { useClinicDomainInvalidation } from "../../lib/query/index";

export function useImagingViewController(
	props: ImagingViewProps,
	appLogic: {
		auth?: { denteClinicalMutationHeaders?: (headers?: Record<string, string>) => Record<string, string>; [key: string]: unknown } | null | undefined;
		loadDashboard?: () => Promise<unknown> | void;
		[key: string]: unknown;
	} | null | undefined,
) {
	const auth = appLogic?.auth;
	const invalidateDomains = useClinicDomainInvalidation();
	const { activeAppointment, activePatient, selectedImagingStudy, setSelectedImagingStudyId, setImagingKindFilter } = props;
	const [activeModal, setActiveModal] = useState<ImagingModalId>(null);
	const [rvgInitialTooth, setRvgInitialTooth] = useState<string | null>(null);
	const [localImageIds, setLocalImageIds] = useState<string[]>([]);
	const [isCapturingCameraPhoto, setIsCapturingCameraPhoto] = useState(false);

	useEffect(() => {
		if (!activeModal) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") { e.stopPropagation(); setActiveModal(null); }
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [activeModal]);

	const openPopoutStudio = useCallback((studyId?: string, imageIds?: string[]) => {
		if (imageIds?.length) setLocalImageIds(imageIds);
		if (studyId && setSelectedImagingStudyId) setSelectedImagingStudyId(studyId);
		routeOpenCbctPopout({
			patientId: activePatient?.id,
			patientName: activePatient?.name ?? activePatient?.fullName,
			studyId: studyId ?? selectedImagingStudy?.id,
			mode: "mpr",
		});
		showToast("3D КЛКТ Студия запущена на втором мониторе", "info");
	}, [activePatient, selectedImagingStudy, setSelectedImagingStudyId]);

	const handleOpenPanoramic = useCallback(() => {
		setActiveModal("panoramic");
		showToast("Открыта панорамная реконструкция (Curved MPR)", "info");
	}, []);

	useEffect(() => {
		const handleOpen = (rawDetail: unknown) => {
			const modalId =
				rawDetail && typeof rawDetail === "object" && "modalId" in rawDetail && typeof rawDetail.modalId === "string"
					? rawDetail.modalId
					: null;
			if (modalId === "cbct_mpr_workspace" || modalId === "cbct_implant_studio") openPopoutStudio();
			else if (modalId === "panoramic_recon_window") handleOpenPanoramic();
			else if (modalId === "rvg_capture") setActiveModal("rvg_capture");
		};
		const handleOpenRvg = (rawDetail: unknown) => {
			const detail =
				rawDetail && typeof rawDetail === "object"
					? (rawDetail as { tooth?: unknown; toothFdiCode?: unknown; toothNumber?: unknown })
					: {};
			const tooth =
				(typeof detail.tooth === "string" && detail.tooth) ||
				(typeof detail.toothFdiCode === "string" && detail.toothFdiCode) ||
				(typeof detail.toothNumber === "number" ? String(detail.toothNumber) : null);
			setRvgInitialTooth(tooth && tooth !== "all" ? tooth : null);
			setActiveModal("rvg_capture");
		};
		const unsubBackoffice = onClinicEvent("radiology:open-backoffice-modal", handleOpen);
		const unsubRvg = onClinicEvent("radiology:open-rvg", handleOpenRvg);
		return () => {
			unsubBackoffice();
			unsubRvg();
		};
	}, [openPopoutStudio, handleOpenPanoramic]);

	const handleCameraPhotoCapture = async (event: React.ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		if (!file) return;
		if (!activePatient?.id) {
			showToast("Выберите пациента перед добавлением снимка с камеры.", "info", 6000);
			event.target.value = "";
			return;
		}
		setIsCapturingCameraPhoto(true);
		try {
			await processCameraPhotoCapture({
				file,
				activePatientId: activePatient.id,
				...(activeAppointment?.id ? { activeAppointmentId: String(activeAppointment.id) } : {}),
				onStudyCreated: (id) => { setSelectedImagingStudyId?.(id); setImagingKindFilter?.("photo"); },
				onDashboardRefresh: () => { void invalidateDomains(["imaging", "visit", "patients"]); },
			});
		} finally {
			setIsCapturingCameraPhoto(false);
			event.target.value = "";
		}
	};

	const { handleAttachTooth, handleAttachVisit } = useImagingStudyMetadataAttach(
		selectedImagingStudy ?? null, auth, props, appLogic,
	);

	const handleRvgSaveToEmr = useCallback((study: ImagingStudy) => {
		if (study?.id && setSelectedImagingStudyId) setSelectedImagingStudyId(study.id);
		if (props.onStudyCreated) props.onStudyCreated(study);
		void invalidateDomains(["imaging", "visit", "patients"]);
	}, [setSelectedImagingStudyId, props, invalidateDomains]);

	return {
		activeModal, setActiveModal, rvgInitialTooth, localImageIds, setLocalImageIds,
		isCapturingCameraPhoto, openPopoutStudio, handleOpenPanoramic,
		handleCameraPhotoCapture, handleAttachTooth, handleAttachVisit, handleRvgSaveToEmr,
	};
}
