/**
 * @dental/web/components/orthodontics/cephalometricPersistence.ts
 * Утилиты сохранения цефалометрии для радиологии (Мандат 8b).
 */

import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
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

function parseCephalometricStudyPayload(raw: unknown): CephalometricSavedStudy | null {
	const payload = unwrapApiEnvelope(raw);
	if (!isPlainRecord(payload) || !isPlainRecord(payload.study)) return null;
	const study = payload.study;
	if (typeof study.id !== "string" && typeof study.patientId !== "string") return null;
	return {
		id: typeof study.id === "string" ? study.id : `ceph-${String(study.patientId)}`,
		...(typeof study.patientId === "string" ? { patientId: study.patientId } : {}),
		...(typeof study.patientName === "string" ? { patientName: study.patientName } : {}),
		...(typeof study.imageUrl === "string" || study.imageUrl === null ? { imageUrl: study.imageUrl } : {}),
		...(typeof study.scaleMmPerPixel === "number" ? { scaleMmPerPixel: study.scaleMmPerPixel } : {}),
		...(typeof study.source === "string" ? { source: study.source } : {}),
		...(typeof study.backendUsed === "string" ? { backendUsed: study.backendUsed } : {}),
		...(typeof study.isCalibratedFallback === "boolean" ? { isCalibratedFallback: study.isCalibratedFallback } : {}),
		...(typeof study.placedCount === "number" ? { placedCount: study.placedCount } : {}),
		...(typeof study.latencyMs === "number" ? { latencyMs: study.latencyMs } : {}),
		...(typeof study.savedAt === "string" ? { savedAt: study.savedAt } : {}),
		...(study.landmarks && typeof study.landmarks === "object" ? { landmarks: study.landmarks as CephalometricSavedStudy["landmarks"] } : {}),
		...(study.analysis && typeof study.analysis === "object" ? { analysis: study.analysis as CephalometricSavedStudy["analysis"] } : {}),
		...(Array.isArray(study.measurements) ? { measurements: study.measurements as CephalometricSavedStudy["measurements"] } : {}),
	};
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
		const parsed = JSON.parse(raw) as CephalometricSavedStudy;
		// Дополнительная валидация: если запрошен конкретный patientId, проверяем соответствие
		if (patientId && parsed.patientId && parsed.patientId !== patientId) {
			return null;
		}
		return parsed;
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
