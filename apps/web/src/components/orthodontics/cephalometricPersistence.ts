/**
 * @dental/web/components/orthodontics/cephalometricPersistence.ts
 * Утилиты сохранения цефалометрии для радиологии (Мандат 8b).
 */

import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { parseJsonRecord } from "../../utils/typeGuards";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchPatientCephAnalysisStudyApi,
	saveCephAnalysisStudyApi,
} from "../../services/orthodonticsApi";
import type { LandmarkMap, CephalometricAnalysisResult, CephalometricMeasurement } from "./cephalometric";

export interface CephalometricSavedStudy {
	id: string;
	patientId?: string | undefined;
	patientName?: string | undefined;
	imageUrl?: string | null | undefined;
	landmarks?: LandmarkMap | undefined;
	scaleMmPerPixel?: number | undefined;
	analysis?: CephalometricAnalysisResult | undefined;
	measurements?: CephalometricMeasurement[] | undefined;
	source?: string | undefined;
	backendUsed?: string | undefined;
	isCalibratedFallback?: boolean | undefined;
	placedCount?: number | undefined;
	latencyMs?: number | undefined;
	savedAt?: string | undefined;
}

function parseCephalometricLandmarkMap(raw: unknown): CephalometricSavedStudy["landmarks"] | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const result: NonNullable<CephalometricSavedStudy["landmarks"]> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (
			isPlainRecord(value) &&
			typeof value.x === "number" &&
			Number.isFinite(value.x) &&
			typeof value.y === "number" &&
			Number.isFinite(value.y)
		) {
			result[key] = { x: value.x, y: value.y };
		}
	}
	return Object.keys(result).length > 0 ? result : undefined;
}

function parseCephalometricMeasurement(raw: unknown): CephalometricMeasurement | null {
	if (!isPlainRecord(raw)) return null;
	const status = raw.status;
	const validStatus =
		status === "normal" || status === "high" || status === "low" || status === "unmeasured"
			? status
			: null;
	if (
		typeof raw.id !== "string" ||
		typeof raw.name !== "string" ||
		typeof raw.shortName !== "string" ||
		(typeof raw.value !== "number" && raw.value !== null) ||
		typeof raw.unit !== "string" ||
		typeof raw.normMin !== "number" ||
		typeof raw.normMax !== "number" ||
		typeof raw.normMean !== "number" ||
		typeof raw.normSd !== "number" ||
		!validStatus ||
		typeof raw.interpretation !== "string"
	) {
		return null;
	}
	return {
		id: raw.id,
		name: raw.name,
		shortName: raw.shortName,
		value: raw.value,
		unit: raw.unit,
		normMin: raw.normMin,
		normMax: raw.normMax,
		normMean: raw.normMean,
		normSd: raw.normSd,
		status: validStatus,
		interpretation: raw.interpretation,
	};
}

function parseCephalometricMeasurements(raw: unknown): CephalometricMeasurement[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const items: CephalometricMeasurement[] = [];
	for (const entry of raw) {
		const parsed = parseCephalometricMeasurement(entry);
		if (parsed) {
			items.push(parsed);
		}
	}
	return items;
}

function parseCephalometricAnalysis(raw: unknown): CephalometricAnalysisResult | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const measurements = parseCephalometricMeasurements(raw.measurements);
	const skeletalClass = raw.skeletalClass;
	const verticalType = raw.verticalType;
	const incisorProclination = raw.incisorProclination;
	if (
		!measurements ||
		(skeletalClass !== "Class I" &&
			skeletalClass !== "Class II" &&
			skeletalClass !== "Class III" &&
			skeletalClass !== "unknown") ||
		(verticalType !== "normodivergent" &&
			verticalType !== "hyperdivergent" &&
			verticalType !== "hypodivergent" &&
			verticalType !== "unknown") ||
		(incisorProclination !== "normal" &&
			incisorProclination !== "protrusion" &&
			incisorProclination !== "retrusion" &&
			incisorProclination !== "unknown") ||
		typeof raw.summaryRu !== "string" ||
		!Array.isArray(raw.recommendationsRu) ||
		!raw.recommendationsRu.every((item): item is string => typeof item === "string") ||
		!Array.isArray(raw.lines)
	) {
		return undefined;
	}
	const lines: CephalometricAnalysisResult["lines"] = [];
	for (const line of raw.lines) {
		if (
			isPlainRecord(line) &&
			typeof line.id === "string" &&
			typeof line.label === "string" &&
			isPlainRecord(line.from) &&
			typeof line.from.x === "number" &&
			typeof line.from.y === "number" &&
			isPlainRecord(line.to) &&
			typeof line.to.x === "number" &&
			typeof line.to.y === "number" &&
			typeof line.color === "string"
		) {
			lines.push({
				id: line.id,
				label: line.label,
				from: { x: line.from.x, y: line.from.y },
				to: { x: line.to.x, y: line.to.y },
				color: line.color,
				...(typeof line.dashed === "boolean" ? { dashed: line.dashed } : {}),
			});
		}
	}
	return {
		measurements,
		skeletalClass,
		verticalType,
		incisorProclination,
		summaryRu: raw.summaryRu,
		recommendationsRu: raw.recommendationsRu,
		lines,
	};
}

function normalizeSavedCephalometricStudyRecord(
	study: Record<string, unknown>,
	fallbackId?: string,
): CephalometricSavedStudy | null {
	const id =
		typeof study.id === "string" && study.id.length > 0
			? study.id
			: fallbackId;
	if (!id) return null;
	const landmarks = parseCephalometricLandmarkMap(study.landmarks);
	const analysis = parseCephalometricAnalysis(study.analysis);
	const measurements = parseCephalometricMeasurements(study.measurements);
	return {
		id,
		...(typeof study.patientId === "string" ? { patientId: study.patientId } : {}),
		...(typeof study.patientName === "string" ? { patientName: study.patientName } : {}),
		...(typeof study.imageUrl === "string" || study.imageUrl === null ? { imageUrl: study.imageUrl } : {}),
		...(typeof study.scaleMmPerPixel === "number" && Number.isFinite(study.scaleMmPerPixel)
			? { scaleMmPerPixel: study.scaleMmPerPixel }
			: {}),
		...(typeof study.source === "string" ? { source: study.source } : {}),
		...(typeof study.backendUsed === "string" ? { backendUsed: study.backendUsed } : {}),
		...(typeof study.isCalibratedFallback === "boolean" ? { isCalibratedFallback: study.isCalibratedFallback } : {}),
		...(typeof study.placedCount === "number" && Number.isFinite(study.placedCount) ? { placedCount: study.placedCount } : {}),
		...(typeof study.latencyMs === "number" && Number.isFinite(study.latencyMs) ? { latencyMs: study.latencyMs } : {}),
		...(typeof study.savedAt === "string" ? { savedAt: study.savedAt } : {}),
		...(landmarks ? { landmarks } : {}),
		...(analysis ? { analysis } : {}),
		...(measurements ? { measurements } : {}),
	};
}

function parseCephalometricStudyPayload(raw: unknown): CephalometricSavedStudy | null {
	const payload = unwrapApiEnvelope(raw);
	if (!isPlainRecord(payload) || !isPlainRecord(payload.study)) return null;
	const study = payload.study;
	if (typeof study.id !== "string" && typeof study.patientId !== "string") return null;
	return normalizeSavedCephalometricStudyRecord(
		study,
		typeof study.patientId === "string" ? `ceph-${study.patientId}` : undefined,
	);
}

export async function saveCephalometricAnalysisToApi(
	study: Partial<CephalometricSavedStudy>,
	clientMutationId?: string,
): Promise<CephalometricSavedStudy | null> {
	if (!study.patientId || typeof window === "undefined") return null;
	try {
		const raw = await saveCephAnalysisStudyApi(
			study.patientId,
			{
				id: study.id,
				patientName: study.patientName,
				imageUrl: study.imageUrl,
				landmarks: study.landmarks,
				scaleMmPerPixel: study.scaleMmPerPixel,
				analysis: study.analysis,
				source: study.source,
				backendUsed: study.backendUsed,
				isCalibratedFallback: study.isCalibratedFallback,
				placedCount: study.placedCount,
				latencyMs: study.latencyMs,
			},
			...(clientMutationId ? [{ idempotencyKey: clientMutationId }] : []),
		);
		return parseCephalometricStudyPayload(raw);
	} catch (err) {
		clientLogger.warn("API save offline fallback", err, { module: "cephalometricPersistence" });
	}
	return null;
}

export async function fetchPatientCephalometricStudyFromApi(patientId: string): Promise<CephalometricSavedStudy | null> {
	if (!patientId || typeof window === "undefined") return null;
	try {
		const raw = await fetchPatientCephAnalysisStudyApi(patientId);
		return parseCephalometricStudyPayload(raw);
	} catch (err) {
		clientLogger.warn("API fetch offline fallback", err, { module: "cephalometricPersistence" });
	}
	return null;
}

export function saveCephalometricAnalysisToEmr(study: Partial<CephalometricSavedStudy>): CephalometricSavedStudy {
	const id = study.id || `ceph-${Date.now()}`;
	const record: CephalometricSavedStudy = {
		id,
		patientId: study.patientId,
		patientName: study.patientName,
		imageUrl: study.imageUrl,
		landmarks: study.landmarks,
		scaleMmPerPixel: study.scaleMmPerPixel,
		analysis: study.analysis,
		source: study.source,
		backendUsed: study.backendUsed,
		isCalibratedFallback: study.isCalibratedFallback,
		placedCount: study.placedCount,
		latencyMs: study.latencyMs,
		savedAt: new Date().toISOString(),
	};
	if (typeof window !== "undefined") {
		try {
			// DEF-ORTHO-SEV1-04 (Мандаты 8zq, 8bn): Изоляция ТРГ строго по patientId без глобальных сливов
			const key = getCephStorageKey(study.patientId);
			localStorage.setItem(key, JSON.stringify(record));
		} catch (err: unknown) {
			clientLogger.warn("Local ceph storage write failed", err, { module: "cephalometricPersistence" });
		}

		// Фоновая сетевая синхронизация с Fastify API и PostgreSQL 18
		if (study.patientId) {
			void saveCephalometricAnalysisToApi(record);
		}
	}
	return record;
}

export function loadLatestCephalometricStudy(patientId?: string): CephalometricSavedStudy | null {
	if (typeof window === "undefined") return null;
	try {
		// DEF-ORTHO-SEV1-04: Читаем строго ключ указанного patientId без фолбэка на чужих пациентов
		const key = getCephStorageKey(patientId);
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const parsed = parseJsonRecord(raw);
		if (!parsed || typeof parsed.id !== "string") return null;
		// Дополнительная валидация: если запрошен конкретный patientId, проверяем соответствие
		if (patientId && typeof parsed.patientId === "string" && parsed.patientId && parsed.patientId !== patientId) {
			return null;
		}
		return normalizeSavedCephalometricStudyRecord(parsed);
	} catch (err: unknown) {
		clientLogger.warn("Local ceph storage read failed", err, { module: "cephalometricPersistence" });
		return null;
	}
}

export function clearPatientCephalometricStudy(patientId?: string): void {
	if (typeof window === "undefined") return;
	try {
		const key = getCephStorageKey(patientId);
		localStorage.removeItem(key);
	} catch (err: unknown) {
		clientLogger.warn("Local ceph storage remove failed", err, { module: "cephalometricPersistence" });
	}
}

export function loadPatientCephalometricStudies(patientId: string): CephalometricSavedStudy[] {
	const latest = loadLatestCephalometricStudy(patientId);
	return latest ? [latest] : [];
}

export function getCephStorageKey(patientId?: string): string {
	return patientId ? `dente_ceph_${patientId}` : "dente_ceph_anonymous_draft";
}
