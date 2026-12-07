import { useMemo, useState } from "react";
import { readDenteClinicToken, readDenteStaffToken } from "../../lib/safeLocalStorage";
import {
	computeViewerImageStyle, useEffectiveMprProps, useImagingAiAnalysis,
	useImagingPreviewBlob, useImagingMeasurementsPersistence, type AiProposal,
} from "../../components/imaging";
import { defaultImagingViewerState as fallbackDefaultViewerState } from "../../constants/imagingConstants";
import { imagingKindLabels as defaultImagingKindLabels } from "../../imagingUiLabels";
import { useImagingDicomweb } from "./useImagingDicomweb";
import type { ImagingModalId, ImagingStudy, ImagingViewerState, ImagingViewProps } from "./imagingViewTypes";

export function useImagingViewState(
	props: ImagingViewProps,
	appLogic: { auth?: { token?: string; [key: string]: unknown }; [key: string]: unknown } | null | undefined,
	controller: {
		localImageIds: string[];
		setLocalImageIds: (ids: string[]) => void;
		handleAttachTooth: (toothCode: string) => Promise<void>;
		handleAttachVisit: (visitId: string) => Promise<void>;
		pickBrowserImagingFiles: () => void;
		setActiveModal: (modal: ImagingModalId) => void;
	},
) {
	const auth = appLogic?.auth;
	const {
		selectedImagingStudy, activePatient, defaultImagingViewerState,
		imagingPreviewSource, selectedImagingViewerPlan,
		imagingViewerHref, browserPickedImagingFolder,
	} = props;

	const imagingKindLabels = props.imagingKindLabels ?? defaultImagingKindLabels;
	const [localViewerState, setLocalViewerState] = useState<ImagingViewerState>(
		props.defaultImagingViewerState ?? props.imagingViewerState ?? fallbackDefaultViewerState,
	);
	const imagingViewerState = props.imagingViewerState ?? localViewerState;
	const setImagingViewerState = props.setImagingViewerState ?? setLocalViewerState;

	const authHeaders = useMemo(() => {
		const clinicToken = readDenteClinicToken();
		const staffToken = readDenteStaffToken();
		const token = auth?.token || staffToken || clinicToken;
		return {
			...(clinicToken ? { "x-dente-clinic-token": clinicToken } : {}),
			...(staffToken ? { "x-dente-staff-token": staffToken } : {}),
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		};
	}, [auth?.token]);

	const { isDicomwebLoading, dicomwebLoadProgress, handleLoadFromDicomweb } = useImagingDicomweb({
		selectedImagingStudy: selectedImagingStudy ?? null,
		...(activePatient?.id ? { activePatientId: activePatient.id } : {}),
		authHeaders,
		localImageIds: controller.localImageIds,
		setLocalImageIds: controller.setLocalImageIds,
	});

	const {
		isAnalyzingAI, enhancementOn, setEnhancementOn, selectedStudyHasFile,
		handleAnalyzeAI, selectedStudySummary, selectedStudyToothUpdates,
		selectedStudyAttentionZones,
	} = useImagingAiAnalysis({ selectedImagingStudy: selectedImagingStudy ?? null, auth });

	const [pendingAiProposal, setPendingAiProposal] = useState<AiProposal | null>(null);
	const [isRulerActive, setIsRulerActive] = useState(false);
	const [isPanActive, setIsPanActive] = useState(false);
	const { rulerMeasurements, setRulerMeasurements } = useImagingMeasurementsPersistence({
		selectedImagingStudy: selectedImagingStudy ?? null, auth, setImagingViewerState,
	});

	const currentPixelSpacingMm = useMemo(() => {
		const k = selectedImagingStudy?.kind;
		return (k === "rvg" || k === "periapical" || k === "bitewing") ? 0.04 : (k === "panoramic" || k === "opg") ? 0.10 : (k === "cbct" || k === "ct") ? 0.125 : 0.04;
	}, [selectedImagingStudy?.kind]);

	const computedViewerImageStyle = useMemo(
		() => computeViewerImageStyle(imagingViewerState || defaultImagingViewerState, isPanActive, props.imagingViewerImageStyle),
		[props.imagingViewerImageStyle, imagingViewerState, defaultImagingViewerState, isPanActive],
	);

	const { effectivePreviewUrl, isPreviewLoading, previewLoadError } = useImagingPreviewBlob({
		selectedImagingStudy: selectedImagingStudy ?? null,
		...(imagingPreviewSource ? { imagingPreviewSource } : {}),
		auth,
	});

	const isCbctActive = controller.localImageIds?.length > 0 || selectedImagingStudy?.kind === "cbct";
	const effectiveMprProps = useEffectiveMprProps(props, appLogic, {
		selectedImagingStudy: selectedImagingStudy ?? null, setLocalImageIds: controller.setLocalImageIds,
		selectedImagingViewerPlan,
		...(imagingViewerHref ? { imagingViewerHref } : {}),
	});

	const viewer2dProps = {
		...props, selectedImagingStudy, localImageIds: controller.localImageIds,
		setLocalImageIds: controller.setLocalImageIds, browserPickedImagingFolder,
		imagingViewerState, setImagingViewerState,
		defaultImagingViewerState, computedViewerImageStyle, effectivePreviewUrl,
		isPreviewLoading, previewLoadError, selectedStudyHasFile, imagingKindLabels,
		isDicomwebLoading, dicomwebLoadProgress, onOpenCbctStudio: () => controller.setActiveModal("cbct_studio"),
		onLoadFromDicomweb: handleLoadFromDicomweb, enhancementOn, setEnhancementOn,
		isRulerActive, setIsRulerActive, currentPixelSpacingMm, rulerMeasurements,
		setRulerMeasurements, isPanActive, setIsPanActive, pickBrowserImagingFiles: controller.pickBrowserImagingFiles,
		isAnalyzingAI, onAnalyzeAI: handleAnalyzeAI, selectedStudySummary,
		selectedStudyToothUpdates, selectedStudyAttentionZones, pendingAiProposal, setPendingAiProposal,
		onAttachToTooth: controller.handleAttachTooth, onAttachToVisit: controller.handleAttachVisit,
	};

	return {
		isDicomwebLoading, dicomwebLoadProgress, handleLoadFromDicomweb,
		isAnalyzingAI, enhancementOn, selectedStudyHasFile, handleAnalyzeAI,
		selectedStudySummary, effectivePreviewUrl, isPreviewLoading,
		previewLoadError, isCbctActive, effectiveMprProps, viewer2dProps,
	};
}
