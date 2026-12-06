import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../GlobalToast.js";
import { useVisitStore } from "../../../store/visitStore.js";
import { usePatientStore } from "../../../store/patientStore.js";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext.js";
import { openCbctPopoutWindow } from "../../../native/desktopBridge.js";
import { DEFAULT_DICOM_VIEWPORT_STATE, type CalibratedRulerMeasurement, type DicomViewportState } from "../rvgViewerEngine.js";
import { RADIOLOGY_STANDARD_PROTOCOLS, applyRadiologyProtocolToForm043 } from "../../radiology/radiologyProtocols.js";
import type { RadiologyFilmstripItem } from "../../radiology/RadiologyFilmstripDock.js";
import type { DicomViewerModalProps } from "./types.js";
import { useDicomViewerModalAi } from "./useDicomViewerModalAi.js";
import { teardownViewportCanvases } from "../../../utils/viewportTeardownHelper.js";
import { logger } from "../../../utils/logger.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { denteClinicalMutationHeaders as getDenteMutationHeaders, denteClinicalReadHeaders as getDenteReadHeaders } from "../../../lib/denteRequestHeaders.js";

import { isPlainRecord } from "../../../utils/typeGuards.js";

type AuthWithClinicalHeaders = {
	denteClinicalReadHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
	denteClinicalMutationHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
};

function toStringRecord(value: unknown): Record<string, string> {
	if (!isPlainRecord(value)) return {};
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(value)) {
		if (typeof v === "string") out[k] = v;
	}
	return out;
}

function extractAuthWithClinicalHeaders(auth: unknown): AuthWithClinicalHeaders | undefined {
	if (!isPlainRecord(auth)) return undefined;
	const readFn = auth.denteClinicalReadHeaders;
	const mutFn = auth.denteClinicalMutationHeaders;
	const result: AuthWithClinicalHeaders = {};
	if (typeof readFn === "function") {
		result.denteClinicalReadHeaders = (extra?: Record<string, string>) =>
			toStringRecord(Reflect.apply(readFn, auth, [extra ?? {}]));
	}
	if (typeof mutFn === "function") {
		result.denteClinicalMutationHeaders = (extra?: Record<string, string>) =>
			toStringRecord(Reflect.apply(mutFn, auth, [extra ?? {}]));
	}
	return result;
}

export function useDicomViewerModalController(props: DicomViewerModalProps) {
	const { isOpen, onClose, imageSrc, title, toothFdiCode, patientName, patientId, studyId, studyDate, initialViewMode = "2d", onInsertToProtocol } = props;
	const [viewMode, setViewMode] = useState(initialViewMode);
	const [isCtSelectorOpen, setIsCtSelectorOpen] = useState(false);
	const [isCbctStudioOpen, setIsCbctStudioOpen] = useState(false);
	const [currentImageSrc, setCurrentImageSrc] = useState<string | null>(imageSrc || null);
	const [activeStudyId, setActiveStudyId] = useState("study-current");
	const [viewportState, setViewportState] = useState<DicomViewportState>(DEFAULT_DICOM_VIEWPORT_STATE);
	const [measurements, setMeasurements] = useState<CalibratedRulerMeasurement[]>([]);
	const [isNormaApplied, setIsNormaApplied] = useState(false);
	const [isProtocolsDropdownOpen, setIsProtocolsDropdownOpen] = useState(false);
	const [appliedProtocolId, setAppliedProtocolId] = useState<string | null>(null);
	const [isDragOver, setIsDragOver] = useState(false);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const modalContainerRef = useRef<HTMLDivElement | null>(null);
	const protocolsDropdownRef = useRef<HTMLDivElement | null>(null);

	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const appLogic = useOptionalAppLogicContext();
	const authRef = useRef<AuthWithClinicalHeaders | undefined>(extractAuthWithClinicalHeaders(appLogic?.auth));
	authRef.current = extractAuthWithClinicalHeaders(appLogic?.auth);

	const denteClinicalReadHeaders = useCallback((extra?: Record<string, string>) => (authRef.current?.denteClinicalReadHeaders ? authRef.current.denteClinicalReadHeaders(extra ?? {}) : getDenteReadHeaders(extra ?? {})), []);
	const denteClinicalMutationHeaders = useCallback((extra?: Record<string, string>) => (authRef.current?.denteClinicalMutationHeaders ? authRef.current.denteClinicalMutationHeaders(extra ?? {}) : getDenteMutationHeaders(extra ?? {})), []);

	const ai = useDicomViewerModalAi(currentImageSrc, selectedPatientId, denteClinicalReadHeaders, denteClinicalMutationHeaders, fileInputRef);

	useEffect(() => { if (imageSrc) setCurrentImageSrc(imageSrc); }, [imageSrc]);

	const handleClose = useCallback(() => {
		if (modalContainerRef.current) teardownViewportCanvases(modalContainerRef.current);
		setMeasurements([]);
		setCurrentImageSrc(null);
		setActiveStudyId("study-current");
		setIsNormaApplied(false);
		setAppliedProtocolId(null);
		setViewportState(DEFAULT_DICOM_VIEWPORT_STATE);
		setIsCtSelectorOpen(false);
		setIsCbctStudioOpen(false);
		setIsProtocolsDropdownOpen(false);
		setIsDragOver(false);
		ai.resetAiState();
		onClose();
	}, [onClose, ai]);

	const handleSwitchViewMode = useCallback((mode: "2d" | "3d_mpr" | "sectioning") => {
		if (mode === "3d_mpr" || mode === "sectioning") {
			const effectiveStudyId = studyId || (activeStudyId !== "study-current" ? activeStudyId : undefined) || "cbct-scan-primary";
			openCbctPopoutWindow({ studyId: effectiveStudyId, patientId: patientId || undefined, patientName: patientName || undefined, title: `3D КТ · ${patientName || "Исследование"}` }).then((res) => {
				if (!res.success) {
					setIsCbctStudioOpen(true);
				}
			}).catch((err) => {
				clientLogger.warn("[Radiology] Не удалось открыть внешнее окно КЛКТ, переключаем на встроенную студию", err, {
					module: "useDicomViewerModalController",
				});
				setIsCbctStudioOpen(true);
			});
			return;
		}
		if (modalContainerRef.current) teardownViewportCanvases(modalContainerRef.current);
		setViewMode(mode);
	}, [patientId, patientName, studyId, activeStudyId]);

	const handleInsertNormaToEmk = useCallback(() => {
		const targetTooth = toothFdiCode ? ` зуба ${toothFdiCode}` : "";
		const statement = `Рентгенологическое исследование (RVG/DICOM)${targetTooth}: норма. Патологических изменений костной ткани не выявлено.`;
		applyRadiologyProtocolToForm043({ protocol: statement, options: { toothFdi: toothFdiCode, modalityLabel: "RVG/DICOM" }, onInsertToProtocol, showNotification: false });
		try {
			useVisitStore.getState().setVisitNoteForm((prev) => ({ ...prev, objectiveStatus: prev.objectiveStatus ? `${prev.objectiveStatus}\n${statement}` : statement }));
		} catch (err) {
			clientLogger.warn("[Radiology] Не удалось записать заключение в дневник визита", err, {
				module: "useDicomViewerModalController",
			});
		}
		if (onInsertToProtocol) onInsertToProtocol(statement);
		setIsNormaApplied(true);
		setAppliedProtocolId("norma");
		showToast(`Заключение «Норма» внесено в медицинскую карту${targetTooth ? ` (${targetTooth.trim()})` : ""}`, "success");
	}, [toothFdiCode, onInsertToProtocol]);

	const handleInsertNormaTo043 = handleInsertNormaToEmk;

	const handleApplyProtocol = useCallback((preset: (typeof RADIOLOGY_STANDARD_PROTOCOLS)[number]) => {
		applyRadiologyProtocolToForm043({ protocol: preset.text, options: { toothFdi: toothFdiCode, modalityLabel: "RVG/DICOM" }, onInsertToProtocol, showNotification: true });
		setAppliedProtocolId(preset.id);
		setIsProtocolsDropdownOpen(false);
	}, [toothFdiCode, onInsertToProtocol]);

	const processFile = useCallback((file: File) => {
		const reader = new FileReader();
		reader.onload = async () => {
			if (typeof reader.result !== "string") {
				showToast(`Не удалось прочитать файл «${file.name}»`, "error");
				return;
			}
			const dataUrl = reader.result;
			setCurrentImageSrc(dataUrl);
			ai.resetAiState();
			setMeasurements([]);
			setViewportState(DEFAULT_DICOM_VIEWPORT_STATE);

			const targetPatientId = patientId || selectedPatientId;
			const hasValidPatientUuid = Boolean(
				targetPatientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetPatientId),
			);
			if (!hasValidPatientUuid) {
				showToast(`Снимок «${file.name}» открыт в просмотрщике`, "info");
				return;
			}
			try {
				const headers = denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				});
				const res = await fetch("/api/imaging/studies", {
					method: "POST",
					headers,
					body: JSON.stringify({
						patientId: targetPatientId,
						title: file.name,
						imageBase64: dataUrl,
						sourceKind: "manual_upload",
						sourceName: file.name.slice(0, 160),
						...(toothFdiCode ? { toothCode: String(toothFdiCode) } : {}),
						kind: "periapical",
					}),
				});
				if (res.ok) {
					const json = await res.json();
					const scan = json?.data ?? json;
					if (scan?.id) setActiveStudyId(scan.id);
					showToast(`Снимок «${file.name}» сохранен в хранилище клиники`, "success");
				} else {
					showToast(`Снимок «${file.name}» открыт в просмотрщике`, "info");
				}
			} catch (err) {
				logger.error("Failed to auto-upload scan to PACS archive", err);
				showToast(`Снимок «${file.name}» открыт в просмотрщике`, "info");
			}
		};
		reader.readAsDataURL(file);
	}, [ai, patientId, selectedPatientId, toothFdiCode, denteClinicalMutationHeaders]);

	return {
		viewMode, isCtSelectorOpen, setIsCtSelectorOpen, isCbctStudioOpen, setIsCbctStudioOpen, currentImageSrc, setCurrentImageSrc,
		activeStudyId, setActiveStudyId, viewportState, setViewportState, measurements, setMeasurements,
		isNormaApplied, isProtocolsDropdownOpen, setIsProtocolsDropdownOpen, appliedProtocolId,
		isDragOver, setIsDragOver, fileInputRef, modalContainerRef, protocolsDropdownRef, ai,
		handleClose, handleSwitchViewMode, handleInsertNormaToEmk, handleInsertNormaTo043, handleApplyProtocol, processFile,
	};
}
