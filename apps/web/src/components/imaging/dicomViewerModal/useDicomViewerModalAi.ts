import { useEffect, useRef, useState } from "react";
import { showToast } from "../../GlobalToast.js";
import { logger } from "../../../utils/logger.js";
import {
	analyzeDicomImagePayloadApi,
	saveToothStatesBatchApi,
} from "../../../services/imagingApi.js";
import { openImagingFilePicker } from "../imagingFilePicker.js";
import { planVisiographFindings } from "../visiographFindings.js";

export function useDicomViewerModalAi(
	currentImageSrc: string | null,
	selectedPatientId: string | null | undefined,
	denteClinicalReadHeaders: (extra?: Record<string, string>) => Record<string, string>,
	denteClinicalMutationHeaders: (extra?: Record<string, string>) => Record<string, string>,
	fileInputRef: React.RefObject<HTMLInputElement | null>,
) {
	const [isAnalyzing, setIsAnalyzing] = useState(false);
	const [aiReport, setAiReport] = useState<string | null>(null);
	const [aiToothStates, setAiToothStates] = useState<Record<string, string> | null>(null);
	const [selectedFindingCodes, setSelectedFindingCodes] = useState<Set<string>>(new Set());
	const [appliedToothCodes, setAppliedToothCodes] = useState<string[]>([]);
	const [isApplyingToChart, setIsApplyingToChart] = useState(false);
	const [formulaFailure, setFormulaFailure] = useState<string | null>(null);
	const [showFindingsDrawer, setShowFindingsDrawer] = useState(false);
	const analysisInFlightRef = useRef(false);
	const aiAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		return () => {
			aiAbortRef.current?.abort();
		};
	}, [selectedPatientId, currentImageSrc]);

	const handleRunAiAnalysis = async () => {
		if (!currentImageSrc) {
			if (fileInputRef.current) {
				fileInputRef.current.click();
			} else {
				openImagingFilePicker({ accept: "image/*,.dcm,.rvg,.png,.jpg,.jpeg,.tiff,.bmp", onFilesSelected: () => {} });
			}
			showToast("Выберите снимок RVG/DICOM для анализа", "info");
			return;
		}
		if (analysisInFlightRef.current || isAnalyzing) return;
		aiAbortRef.current?.abort();
		const controller = new AbortController();
		aiAbortRef.current = controller;
		analysisInFlightRef.current = true;
		setIsAnalyzing(true);
		setFormulaFailure(null);
		try {
			const data = await analyzeDicomImagePayloadApi(currentImageSrc, {
				headers: denteClinicalReadHeaders(),
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			setAiReport(data.report);
			setAiToothStates(data.toothStates);
			const plan = planVisiographFindings(data.toothStates);
			setSelectedFindingCodes(new Set(plan.groups.flatMap((g) => g.teeth.map((t) => t.code))));
			setShowFindingsDrawer(true);
			showToast("Анализ снимка завершён", "success");
		} catch (err: unknown) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			logger.error("[DicomViewerModal] AI failed:", err);
			const msg = err instanceof Error ? err.message : "Не удалось выполнить анализ снимка";
			showToast(msg, "error");
		} finally {
			analysisInFlightRef.current = false;
			if (!controller.signal.aborted) {
				setIsAnalyzing(false);
			}
		}
	};

	const handleApplyFindingsToChart = async () => {
		if (!aiToothStates || !selectedPatientId) return;
		const plan = planVisiographFindings(aiToothStates);
		if (selectedFindingCodes.size === 0) {
			showToast("Отметьте хотя бы одну область внимания для переноса в зубную формулу", "info");
			return;
		}
		setIsApplyingToChart(true);
		setFormulaFailure(null);
		const appliedCodes: string[] = [];
		for (const group of plan.groups) {
			const teethToApply = group.teeth.filter((t) => selectedFindingCodes.has(t.code));
			if (teethToApply.length === 0) continue;
			try {
				await saveToothStatesBatchApi(
					selectedPatientId,
					teethToApply.map((t) => t.toothNumber),
					group.state,
					{ headers: denteClinicalMutationHeaders() },
				);
				appliedCodes.push(...teethToApply.map((t) => t.code));
			} catch (err: unknown) {
				logger.error("[DicomViewerModal] chart update error", err);
				setFormulaFailure(err instanceof Error ? err.message : "Не удалось обновить зубную формулу");
			}
		}
		if (appliedCodes.length > 0) {
			setAppliedToothCodes((prev) => Array.from(new Set([...prev, ...appliedCodes])));
			showToast(`В зубную формулу внесено позиций: ${appliedCodes.length}`, "success");
		}
		setIsApplyingToChart(false);
	};

	const resetAiState = () => {
		aiAbortRef.current?.abort();
		setAiReport(null);
		setAiToothStates(null);
		setSelectedFindingCodes(new Set());
		setAppliedToothCodes([]);
		setShowFindingsDrawer(false);
		setFormulaFailure(null);
	};

	return {
		isAnalyzing, aiReport, aiToothStates, selectedFindingCodes, setSelectedFindingCodes,
		appliedToothCodes, isApplyingToChart, formulaFailure, showFindingsDrawer, setShowFindingsDrawer,
		handleRunAiAnalysis, handleApplyFindingsToChart, resetAiState,
	};
}
