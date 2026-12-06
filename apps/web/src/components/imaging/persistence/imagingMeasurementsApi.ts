/**
 * imagingMeasurementsApi.ts — Загрузка и сохранение замеров и состояния сессии просмотрщика
 * Mandate 8b: строго <= 120 строк.
 */

import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards.js";
import type { ViewerRulerMeasurement } from "../types.js";

function readNumberProp(obj: unknown, key: string): number | undefined {
	if (!isPlainRecord(obj)) return undefined;
	const val = obj[key];
	if (typeof val === "number" && Number.isFinite(val)) return val;
	if (typeof val === "string" && val.trim() !== "") {
		const num = Number(val);
		if (Number.isFinite(num)) return num;
	}
	return undefined;
}

export async function fetchStudyMeasurementsAndSession(
	studyId: string,
	headers: Record<string, string>,
): Promise<{ measurements: ViewerRulerMeasurement[]; sessionState?: Record<string, unknown> | undefined }> {
	const [measRes, sessionRes] = await Promise.all([
		fetch(`/api/imaging/studies/${studyId}/measurements`, { headers }),
		fetch(`/api/imaging/studies/${studyId}/viewer-session`, { headers }),
	]);

	let measurements: ViewerRulerMeasurement[] = [];
	if (measRes.ok) {
		const data: unknown = await measRes.json();
		if (Array.isArray(data)) {
			measurements = data
				.filter(isPlainRecord)
				.map((item) => {
					const coords = isPlainRecord(item.coordinates) ? item.coordinates : {};
					const startNested = isPlainRecord(coords.start) ? coords.start : undefined;
					const endNested = isPlainRecord(coords.end) ? coords.end : undefined;
					const measures = isPlainRecord(item.measurements) ? item.measurements : {};
					const lengthMm =
						readNumberProp(measures, "lengthMm") ??
						readNumberProp(measures, "distanceMm") ??
						readNumberProp(measures, "value") ??
						0;
					const distanceMm =
						readNumberProp(measures, "distanceMm") ??
						readNumberProp(measures, "lengthMm") ??
						readNumberProp(measures, "value") ??
						0;
					const id = readOptionalStringProp(item, "id") ?? `m_${Math.random().toString(36).substring(2, 9)}`;
					const notes = readOptionalStringProp(item, "notes");
					const toothCode = readOptionalStringProp(item, "toothCode");
					return {
						id,
						startX: readNumberProp(coords, "startX") ?? readNumberProp(startNested, "x") ?? 0,
						startY: readNumberProp(coords, "startY") ?? readNumberProp(startNested, "y") ?? 0,
						endX: readNumberProp(coords, "endX") ?? readNumberProp(endNested, "x") ?? 0,
						endY: readNumberProp(coords, "endY") ?? readNumberProp(endNested, "y") ?? 0,
						lengthMm,
						distanceMm,
						label: notes || (toothCode ? `Зуб ${toothCode}` : undefined),
					};
				});
		}
	}

	let sessionState: Record<string, unknown> | undefined = undefined;
	if (sessionRes.ok) {
		const sessionData: unknown = await sessionRes.json();
		if (isPlainRecord(sessionData) && isPlainRecord(sessionData.session) && isPlainRecord(sessionData.session.state)) {
			sessionState = sessionData.session.state;
		}
	}

	return { measurements, sessionState };
}

export async function saveStudyMeasurements(
	studyId: string,
	toothCode: string | null | undefined,
	rulerMeasurements: ViewerRulerMeasurement[],
	headers: Record<string, string>,
): Promise<boolean> {
	const payload = {
		measurements: rulerMeasurements.map((m) => ({
			id: m.id,
			toothCode: toothCode ?? null,
			annotationType: "distance",
			coordinates: { startX: m.startX, startY: m.startY, endX: m.endX, endY: m.endY },
			measurements: { lengthMm: m.lengthMm, distanceMm: m.distanceMm ?? m.lengthMm },
			notes: m.label ?? null,
		})),
	};
	const res = await fetch(`/api/imaging/studies/${studyId}/measurements`, {
		method: "PUT",
		headers,
		body: JSON.stringify(payload),
	});
	return res.ok;
}
