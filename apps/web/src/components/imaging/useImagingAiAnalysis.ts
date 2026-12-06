import { useState, useCallback } from "react";
import { showToast } from "../GlobalToast";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { logger } from "../../utils/logger";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { type ImagingStudy, imagingStudyHasFile } from "./types";
import type { ToothUpdate } from "./xrayProtocol/types";

function normalizeToothUpdatesList(rawList: unknown): ToothUpdate[] {
	if (!Array.isArray(rawList)) return [];
	return rawList.filter(isPlainRecord).map((item) => ({
		code: typeof item.code === "string" || typeof item.code === "number" ? String(item.code) : "",
		state: readOptionalStringProp(item, "state") ?? "",
		diagnosisOrFinding:
			readOptionalStringProp(item, "diagnosisOrFinding") ??
			readOptionalStringProp(item, "diagnosis") ??
			"",
	}));
}

export interface UseImagingAiAnalysisOptions {
	selectedImagingStudy: ImagingStudy | null | undefined;
	auth?: {
		denteClinicalMutationHeaders?: (headers?: Record<string, string>) => Record<string, string>;
		[key: string]: unknown;
	} | undefined;
}

interface ImagingAiAnalysisPayload {
	message?: string;
	analysisResult?: {
		summary?: string;
		toothUpdates?: Array<{
			code?: string | number;
			state?: string;
			diagnosisOrFinding?: string;
			diagnosis?: string;
		}>;
	};
}

export function useImagingAiAnalysis({
	selectedImagingStudy,
	auth,
}: UseImagingAiAnalysisOptions) {
	const [analysisByStudy, setAnalysisByStudy] = useState<
		Record<string, { summary: string; toothUpdates: ToothUpdate[] }>
	>({});
	const [isAnalyzingAI, setIsAnalyzingAI] = useState(false);
	const [enhancementOn, setEnhancementOn] = useState(false);

	const selectedStudyHasFile = imagingStudyHasFile(selectedImagingStudy);

	const handleAnalyzeAI = useCallback(async () => {
		if (!selectedImagingStudy) return;
		if (!selectedStudyHasFile) {
			showToast(
				"Разбирать нечего: к этой карточке не загружен файл снимка. Добавьте снимок через импорт снимков.",
				"error",
			);
			return;
		}
		const studyId = selectedImagingStudy.id;
		setIsAnalyzingAI(true);
		try {
			const headers = auth && typeof auth.denteClinicalMutationHeaders === "function"
				? auth.denteClinicalMutationHeaders({
						"Content-Type": "application/json",
					})
				: { "Content-Type": "application/json" };
			const res = await fetch(`/api/imaging/studies/${studyId}/analyze`, {
				method: "POST",
				headers,
			});
			const rawBody = await res.text();
			let parsedRaw: unknown = null;
			try {
				parsedRaw = rawBody.trim() ? JSON.parse(rawBody) : null;
			} catch (parseErr) {
				logger.warn("[imaging analyze] Invalid JSON response", parseErr);
				parsedRaw = null;
			}
			const unwrapped = unwrapApiEnvelope(parsedRaw);
			const payloadObj = isPlainRecord(unwrapped)
				? unwrapped
				: isPlainRecord(parsedRaw)
					? parsedRaw
					: null;
			const analysisResult = payloadObj && isPlainRecord(payloadObj.analysisResult)
				? payloadObj.analysisResult
				: null;

			if (!res.ok) {
				const serverMessage =
					readOptionalStringProp(payloadObj, "message") ??
					readOptionalStringProp(parsedRaw, "message") ??
					"";
				showToast(
					serverMessage || "Разбор снимка не выполнен. Проверьте, что файл снимка загружен.",
					"error",
				);
				return;
			}
			if (!analysisResult) {
				showToast("Ответ сервера не удалось прочитать. Повторите разбор снимка.", "error");
				return;
			}

			const summary = readOptionalStringProp(analysisResult, "summary") ?? "";
			const toothUpdates = normalizeToothUpdatesList(analysisResult.toothUpdates);
			setAnalysisByStudy((current) => ({
				...current,
				[studyId]: { summary, toothUpdates },
			}));

			setEnhancementOn(true);
			showToast("Анализ рентген-снимка завершён", "success");
		} catch (error) {
			logger.error("[imaging analyze] error", error);
			showToast("Сервер не ответил на разбор снимка. Проверьте связь.", "error");
		} finally {
			setIsAnalyzingAI(false);
		}
	}, [selectedImagingStudy, selectedStudyHasFile, auth]);

	const analysisForSelected = selectedImagingStudy
		? analysisByStudy[selectedImagingStudy.id]
		: undefined;
	const selectedStudySummary: string | null =
		analysisForSelected?.summary ??
		(typeof selectedImagingStudy?.aiSummary === "string" ? selectedImagingStudy.aiSummary : null);
	const selectedStudyToothUpdates: ToothUpdate[] | undefined =
		analysisForSelected?.toothUpdates ??
		(Array.isArray(selectedImagingStudy?.aiToothUpdates)
			? normalizeToothUpdatesList(selectedImagingStudy.aiToothUpdates)
			: undefined);

	return {
		isAnalyzingAI,
		enhancementOn,
		setEnhancementOn,
		selectedStudyHasFile,
		handleAnalyzeAI,
		selectedStudySummary,
		selectedStudyToothUpdates,
	};
}
