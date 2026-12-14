/**
 * imagingMeasurementsApi.ts — Загрузка и сохранение замеров и состояния сессии просмотрщика
 * Mandate 8b: строго <= 120 строк.
 */

import {
	fetchStudyMeasurementsApi,
	fetchStudyViewerSessionApi,
	saveStudyMeasurementsApi,
} from "../../../services/imagingApi.js";
import type { ViewerRulerMeasurement } from "../types.js";

export async function fetchStudyMeasurementsAndSession(
	studyId: string,
	headers: Record<string, string>,
	signal?: AbortSignal,
): Promise<{ measurements: ViewerRulerMeasurement[]; sessionState?: Record<string, unknown> | undefined }> {
	const [measurements, sessionState] = await Promise.all([
		fetchStudyMeasurementsApi(studyId, { headers, signal }),
		fetchStudyViewerSessionApi(studyId, { headers, signal }),
	]);
	return { measurements, sessionState };
}

export async function saveStudyMeasurements(
	studyId: string,
	toothCode: string | null | undefined,
	rulerMeasurements: ViewerRulerMeasurement[],
	headers: Record<string, string>,
	signal?: AbortSignal,
): Promise<boolean> {
	await saveStudyMeasurementsApi(studyId, toothCode, rulerMeasurements, {
		headers,
		signal,
	});
	return true;
}
