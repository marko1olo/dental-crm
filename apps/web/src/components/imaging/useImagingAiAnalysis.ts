import { useState, useCallback } from "react";
import { showToast } from "../GlobalToast";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { logger } from "../../utils/logger";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { type ImagingStudy, imagingStudyHasFile } from "./types";
import type { ToothUpdate } from "./xrayProtocol/types";
import type { VisionAttentionZoneItem, VisionNormalizedBox } from "./VisionOverlayLayer";

function parseVisionBox(raw: unknown): VisionNormalizedBox | null {
	if (!isPlainRecord(raw)) return null;
	const x = typeof raw.x === "number" ? raw.x : Number.NaN;
	const y = typeof raw.y === "number" ? raw.y : Number.NaN;
	const width = typeof raw.width === "number" ? raw.width : Number.NaN;
	const height = typeof raw.height === "number" ? raw.height : Number.NaN;
	if (![x, y, width, height].every((v) => Number.isFinite(v))) return null;
	if (width <= 0 || height <= 0) return null;
	return {
		x: Math.min(1, Math.max(0, x)),
		y: Math.min(1, Math.max(0, y)),
		width: Math.min(1, width),
		height: Math.min(1, height),
	};
}

function normalizeAttentionZones(rawList: unknown): VisionAttentionZoneItem[] {
	if (!Array.isArray(rawList)) return [];
	const items: VisionAttentionZoneItem[] = [];
	for (const raw of rawList) {
		if (!isPlainRecord(raw)) continue;
		const box = parseVisionBox(raw.box ?? raw.bbox ?? raw.zoneBox);
		if (!box) continue;
		const toothCode =
			readOptionalStringProp(raw, "toothCode") ??
			readOptionalStringProp(raw, "code") ??
			"";
		const state = readOptionalStringProp(raw, "state") ?? "attention";
		const label =
			readOptionalStringProp(raw, "label") ??
			readOptionalStringProp(raw, "visualRegionNote") ??
			readOptionalStringProp(raw, "diagnosisOrFinding") ??
			"Область внимания";
		const confidence =
			typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
				? raw.confidence
				: undefined;
		items.push({
			id: readOptionalStringProp(raw, "id"),
			findingId: readOptionalStringProp(raw, "findingId") ?? null,
			toothCode,
			state,
			label,
			confidence,
			box,
		});
	}
	return items;
}

function normalizeToothUpdatesList(rawList: unknown): ToothUpdate[] {
	if (!Array.isArray(rawList)) return [];
	return rawList.filter(isPlainRecord).map((item) => ({
		code: typeof item.code === "string" || typeof item.code === "number" ? String(item.code) : "",
		state: readOptionalStringProp(item, "state") ?? "",
		visualRegionNote:
			readOptionalStringProp(item, "visualRegionNote") ??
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
			visualRegionNote?: string;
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
		Record<
			string,
			{
				summary: string;
				toothUpdates: ToothUpdate[];
				attentionZones: VisionAttentionZoneItem[];
			}
		>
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
			const rawZones = Array.isArray(analysisResult.attentionZones)
				? analysisResult.attentionZones
				: analysisResult.toothUpdates;
			const attentionZones = normalizeAttentionZones(rawZones);
			setAnalysisByStudy((current) => ({
				...current,
				[studyId]: { summary, toothUpdates, attentionZones },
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
	const selectedStudyAttentionZones: readonly VisionAttentionZoneItem[] =
		analysisForSelected?.attentionZones ??
		normalizeAttentionZones(selectedImagingStudy?.aiToothUpdates);

	return {
		isAnalyzingAI,
		enhancementOn,
		setEnhancementOn,
		selectedStudyHasFile,
		handleAnalyzeAI,
		selectedStudySummary,
		selectedStudyToothUpdates,
		selectedStudyAttentionZones,
	};
}
