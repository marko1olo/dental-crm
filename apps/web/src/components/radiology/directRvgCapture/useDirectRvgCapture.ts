import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { FDI_TOOTH_NAMES } from "../radiologyMath";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { DEFAULT_RVG_FILTERS, type RvgFilterValues } from "../RvgFiltersToolbar";
import type {
	DirectRvgCaptureModalProps,
	ProjectionAngleType,
} from "../directRvgTypes";
import type { AnatomicalZone, PatientCategory } from "../DirectRvgProjectionSelector";
import { useRvgGlCanvas } from "../useRvgGlCanvas";
import { useDirectRvgPanZoom } from "../useDirectRvgPanZoom";
import { useDirectRvgSensorAcquisition } from "./useDirectRvgSensorAcquisition";
import { useDirectRvgEmrActions } from "./useDirectRvgEmrActions";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { analyzeImagingAiPayloadApi } from "../../../services/imagingApi";
import { isLowSpecFilterDisabled } from "../../odontogram/chart/types/toothNumberConstants";

const aiAnalysisResponseSchema = z.object({
	ok: z.boolean().optional(),
	summary: z.string().optional(),
	report: z.string().optional(),
	toothStates: z.record(z.string()).optional(),
	toothUpdates: z
		.array(
			z.object({
				code: z.string(),
				state: z.string(),
				visualRegionNote: z.string().optional(),
			}),
		)
		.optional(),
});

export function buildRvgCssFilterStyle(
	filters: Pick<RvgFilterValues, "brightness" | "contrast" | "clahe" | "invert" | "sharpness">,
	modalId: string,
	lowSpecDisabled: boolean,
): string {
	const enableSharpnessKernel = !lowSpecDisabled && filters.sharpness > 0;
	return [
		`brightness(${filters.brightness}%)`,
		`contrast(${filters.contrast + (filters.clahe > 0 ? filters.clahe * 0.4 : 0)}%)`,
		filters.invert ? "invert(100%)" : "",
		enableSharpnessKernel
			? `url(#rvg-sharpness-kernel-${modalId}) contrast(${100 + Math.round(filters.sharpness * 0.35)}%)`
			: filters.sharpness > 0
				? `contrast(${100 + Math.round(filters.sharpness * 0.35)}%)`
				: "",
	].filter(Boolean).join(" ");
}

export function useDirectRvgCapture(props: DirectRvgCaptureModalProps) {
	const {
		isOpen,
		onClose,
		patientId = "",
		patientName = "",
		patientCardNumber = "",
		doctorName = "",
		initialToothFdi = "",
		initialImageUrl,
		onSaveToEmr,
		onSendToLab,
		onExportDicom,
	} = props;
	const modalId = useId();
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId) || isDemoPatientId(patientName);

	// Read active tooth from global application store / active visit store (Mandate 8e: Chairside Autonomy)
	const appStoreActiveTooth = useAppStore((s) => s.activeTooth);
	const visitStoreActiveTooth = useVisitStore((s) => s.activeToothNumber);
	const storeActiveTooth = appStoreActiveTooth ?? visitStoreActiveTooth;
	const effectiveInitialTooth = useMemo(() => {
		const trimmedInitial = initialToothFdi ? String(initialToothFdi).trim() : "";
		if (trimmedInitial && trimmedInitial !== "all") {
			return trimmedInitial;
		}
		if (storeActiveTooth) {
			return String(storeActiveTooth);
		}
		return "";
	}, [initialToothFdi, storeActiveTooth]);

	// 1-Click Anatomical & Patient Category Presets (Mandate 8e: Doctor Autonomy)
	const [patientCategory, setPatientCategory] = useState<PatientCategory>("adult");
	const [anatomicalZone, setAnatomicalZone] = useState<AnatomicalZone>("molar");
	const [exposureSec, setExposureSec] = useState<number>(0.08);

	// Tooth & Projection
	const [selectedTeeth, setSelectedTeeth] = useState<string[]>(() =>
		effectiveInitialTooth ? [effectiveInitialTooth] : [],
	);
	const [isAnalyzingAi, setIsAnalyzingAi] = useState<boolean>(false);

	const handleTriggerAiAnalysis = async () => {
		if (!sensorAcq.capturedImage) {
			showToast("Сначала выполните захват или загрузите снимок для ИИ-анализа", "info");
			return;
		}
		if (isAnalyzingAi) return;
		setIsAnalyzingAi(true);
		try {
			const rawJson = await analyzeImagingAiPayloadApi(
				{
					imageBase64: sensorAcq.capturedImage,
					toothCode: primaryTooth,
					patientId,
				},
				{ idempotencyKey: generateUuidV7() },
			);
			const parsedData = aiAnalysisResponseSchema.safeParse(rawJson);
			if (!parsedData.success) {
				throw new Error("Некорректный формат ответа ИИ-анализа снимка");
			}
			const data = parsedData.data;

			const toothPrefix = primaryTooth ? `Зуб #${primaryTooth}` : "Прицельный снимок";
			const conclusionText = data.summary?.trim() || data.report?.trim() || `${toothPrefix}: визуальный разбор выполнен.`;
			const aiSummary = `[Визуальное описание]: ${toothPrefix}. ${conclusionText}`;
			setClinicalNotes((prev) => (prev.trim() ? `${prev.trim()}\n${aiSummary}` : aiSummary));
			showToast("Анализ снимка выполнен", "success");
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось выполнить ИИ-анализ снимка";
			showToast(`Ошибка анализа: ${msg}`, "error");
		} finally {
			setIsAnalyzingAi(false);
		}
	};
	useEffect(() => {
		if (effectiveInitialTooth && effectiveInitialTooth !== "all") {
			setSelectedTeeth([effectiveInitialTooth]);
		}
	}, [effectiveInitialTooth]);

	const [projectionType, setProjectionType] = useState<ProjectionAngleType>("periapical");
	const [clinicalNotes, setClinicalNotes] = useState<string>("");

	// Sensor Acquisition Sub-hook
	const sensorAcq = useDirectRvgSensorAcquisition({
		initialImageUrl,
		isDemo,
		patientId,
		onTeethDetected: (teeth, suggestedProj) => {
			setSelectedTeeth(teeth);
			if (suggestedProj) setProjectionType(suggestedProj);
		},
		onClinicalNoteDetected: (note) => {
			setClinicalNotes((prev) => (prev.trim().length === 0 ? note : prev));
		},
	});

	// Viewport & Image Filters
	const [filters, setFilters] = useState<RvgFilterValues>(DEFAULT_RVG_FILTERS);
	const [activePresetId, setActivePresetId] = useState<string>("standard");
	const [isSplitCompare, setIsSplitCompare] = useState<boolean>(false);

	// Pan, Zoom, Rotation & Mirroring
	const panZoom = useDirectRvgPanZoom();
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const { isWebGL } = useRvgGlCanvas(canvasRef, sensorAcq.capturedImage, filters);

	// Zero-Leak Draft Reset: clear stale RVG state when patient changes or modal closes (Mandate 8bn/8zq)
	const { setCapturedImage: resetSensorImage, setSensorStatus: resetSensorStatus } = sensorAcq;
	const panZoomResetRef = useRef(panZoom.handleResetTransform);
	panZoomResetRef.current = panZoom.handleResetTransform;
	useEffect(() => {
		if (!isOpen) {
			setClinicalNotes("");
			setActivePresetId("standard");
			setIsSplitCompare(false);
			setFilters(DEFAULT_RVG_FILTERS);
			setProjectionType("periapical");
			setAnatomicalZone("molar");
			setPatientCategory("adult");
			panZoomResetRef.current();
			resetSensorImage(initialImageUrl ?? "");
			resetSensorStatus(isDemo ? "ready" : "not_detected");
		}
	}, [isOpen, patientId, initialImageUrl, isDemo, resetSensorImage, resetSensorStatus]);

	// Standard calibrated effective dose in µSv (quiet telemetry)
	const calculatedDoseMicrosv = useMemo(() => {
		const zoneMult = anatomicalZone === "molar" ? 1.2 : anatomicalZone === "premolar" ? 1.0 : 0.8;
		const ageMult = patientCategory === "child" ? 0.6 : 1.0;
		return Number((65 * 7.0 * exposureSec * 0.0825 * zoneMult * ageMult).toFixed(1));
	}, [exposureSec, anatomicalZone, patientCategory]);

	const primaryTooth = selectedTeeth[0] || "";
	const primaryToothName = primaryTooth ? (FDI_TOOTH_NAMES[primaryTooth] || `Зуб ${primaryTooth}`) : "Зуб не указан";
	const calibratedPixelSpacingMm = useMemo(() => {
		if (!sensorAcq.selectedSensorModel || sensorAcq.selectedSensorModel === "none" || sensorAcq.sensorStatus === "not_detected") {
			return undefined;
		}
		return sensorAcq.availableSensors.find((s) => s.id === sensorAcq.selectedSensorModel)?.pixelSpacing;
	}, [sensorAcq.selectedSensorModel, sensorAcq.sensorStatus, sensorAcq.availableSensors]);

	// EMR & Export Actions Sub-hook
	const emrActions = useDirectRvgEmrActions({
		patientId,
		patientName,
		patientCardNumber,
		doctorName,
		selectedSensorModel: sensorAcq.selectedSensorModel,
		selectedTeeth,
		primaryToothName,
		initialToothFdi: effectiveInitialTooth,
		exposureSec,
		calculatedDoseMicrosv,
		capturedImage: sensorAcq.capturedImage,
		clinicalNotes,
		canvasRef,
		onSaveToEmr,
		onSendToLab,
		onExportDicom,
		onClose,
	});

	// Handle tooth selection click (1-click fast toggle)
	const handleToothToggle = (tooth: string, multiSelect = false) => {
		if (multiSelect || projectionType === "bitewing" || projectionType === "occlusal") {
			if (selectedTeeth.includes(tooth)) {
				if (selectedTeeth.length > 1) {
					setSelectedTeeth(selectedTeeth.filter((t) => t !== tooth));
				}
			} else {
				setSelectedTeeth([...selectedTeeth, tooth].sort());
			}
		} else {
			if (selectedTeeth.includes(tooth) && selectedTeeth.length > 1) {
				setSelectedTeeth(selectedTeeth.filter((t) => t !== tooth));
			} else {
				setSelectedTeeth([tooth]);
			}
		}
	};

	// Keyboard Shortcuts & Paste
	useEffect(() => {
		if (!isOpen) return;

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
				return;
			}

			if (e.code === "Space") {
				e.preventDefault();
				sensorAcq.handleTriggerCapture();
			} else if (e.key === "Escape") {
				e.preventDefault();
				onClose();
			} else if (e.key === "r" || e.key === "R" || e.key === "к" || e.key === "К") {
				e.preventDefault();
				panZoom.handleRotate();
			} else if (e.key === "+" || e.key === "=") {
				e.preventDefault();
				panZoom.handleZoomIn();
			} else if (e.key === "-" || e.key === "_") {
				e.preventDefault();
				panZoom.handleZoomOut();
			} else if (e.key === "0") {
				e.preventDefault();
				panZoom.handleResetTransform();
			}
		};

		const handlePaste = (e: ClipboardEvent) => {
			if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
				return;
			}
			const items = e.clipboardData?.items;
			if (!items) return;
			for (let i = 0; i < items.length; i++) {
				const item = items[i];
				if (item && item.kind === "file") {
					const file = item.getAsFile();
					if (file) {
						e.preventDefault();
						void sensorAcq.handleProcessFile(file);
						showToast("Снимок вставлен из буфера обмена", "success");
						break;
					}
				}
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		window.addEventListener("paste", handlePaste);
		return () => {
			window.removeEventListener("keydown", handleKeyDown);
			window.removeEventListener("paste", handlePaste);
		};
	}, [isOpen, sensorAcq, onClose, panZoom]);

	const handleSelectProjectionType = (projId: ProjectionAngleType, typicalExp?: number) => {
		setProjectionType(projId);
		if (typicalExp) {
			setExposureSec(typicalExp);
		}
	};

	// Compute CSS filter string with authentic SVG convolution kernel for clinical sharpness (gated off under low-spec mode)
	const cssFilterStyle = buildRvgCssFilterStyle(filters, modalId, isLowSpecFilterDisabled());

	return {
		modalId,
		isDemo,
		sensorStatus: sensorAcq.sensorStatus,
		selectedSensorModel: sensorAcq.selectedSensorModel,
		setSelectedSensorModel: sensorAcq.setSelectedSensorModel,
		acquisitionProgress: sensorAcq.acquisitionProgress,
		isSaving: emrActions.isSaving,
		isDetectingSensor: sensorAcq.isDetectingSensor,
		sensorHealthStatus: sensorAcq.sensorHealthStatus,
		handleAutoDetectSensor: sensorAcq.handleAutoDetectSensor,
		handleTestSensorConnection: sensorAcq.handleTestSensorConnection,
		isCatalogOpen: sensorAcq.isCatalogOpen,
		handleOpenCatalog: sensorAcq.handleOpenCatalog,
		handleCloseCatalog: sensorAcq.handleCloseCatalog,
		handleSelectSensorFromCatalog: sensorAcq.handleSelectSensorFromCatalog,
		patientCategory,
		setPatientCategory,
		anatomicalZone,
		setAnatomicalZone,
		exposureSec,
		setExposureSec,
		selectedTeeth,
		setSelectedTeeth,
		projectionType,
		clinicalNotes,
		setClinicalNotes,
		capturedImage: sensorAcq.capturedImage,
		setCapturedImage: sensorAcq.setCapturedImage,
		filters,
		setFilters,
		activePresetId,
		setActivePresetId,
		isSplitCompare,
		setIsSplitCompare,
		panZoom,
		canvasRef,
		isWebGL,
		calculatedDoseMicrosv,
		primaryTooth,
		primaryToothName,
		availableSensors: sensorAcq.availableSensors,
		handleToothToggle,
		handleTriggerCapture: sensorAcq.handleTriggerCapture,
		handleLoadDemo: sensorAcq.handleLoadDemo,
		fileInputRef: sensorAcq.fileInputRef,
		isDragOver: sensorAcq.isDragOver,
		handleFileInputChange: sensorAcq.handleFileInputChange,
		handleProcessFile: sensorAcq.handleProcessFile,
		handleViewportDragOver: sensorAcq.handleViewportDragOver,
		handleViewportDragLeave: sensorAcq.handleViewportDragLeave,
		handleViewportDrop: sensorAcq.handleViewportDrop,
		handleSaveToEmr: emrActions.handleSaveToEmr,
		handleSendToLab: emrActions.handleSendToLab,
		handleSendToPlan: emrActions.handleSendToPlan,
		handleExportDicom: emrActions.handleExportDicom,
		handleSelectProjectionType,
		handleTriggerAiAnalysis,
		isAnalyzingAi,
		cssFilterStyle,
		calibratedPixelSpacingMm,
	};
}
