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
import {
	CEPHALOMETRIC_LANDMARKS,
	type CephalometricAnalysisResult,
	type CephalometricDiagnosis,
	type CephalometricMeasurement,
	type LandmarkKey,
	type LandmarkMap,
} from "./cephalometric";

const LANDMARK_KEY_BY_NAME: ReadonlyMap<string, LandmarkKey> = new Map(
	CEPHALOMETRIC_LANDMARKS.map((item) => [item.key, item.key]),
);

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
		const landmarkKey = LANDMARK_KEY_BY_NAME.get(key);
		if (!landmarkKey) continue;
		if (
			isPlainRecord(value) &&
			typeof value.x === "number" &&
			Number.isFinite(value.x) &&
			typeof value.y === "number" &&
			Number.isFinite(value.y)
		) {
			result[landmarkKey] = { x: value.x, y: value.y };
		}
	}
	return Object.keys(result).length > 0 ? result : undefined;
}

function parseCephalometricMeasurement(raw: unknown): CephalometricMeasurement | null {
	if (!isPlainRecord(raw)) return null;
	const unit = raw.unit === "deg" || raw.unit === "mm" ? raw.unit : null;
	const status = raw.status;
	const validStatus: CephalometricMeasurement["status"] | null =
		status === "normal" ||
		status === "deviation_high" ||
		status === "deviation_low" ||
		status === "unmeasured"
			? status
			: status === "high"
				? "deviation_high"
				: status === "low"
					? "deviation_low"
					: null;
	const category = raw.category;
	const validCategory: CephalometricMeasurement["category"] | null =
		category === "skeletal_sagittal" ||
		category === "skeletal_vertical" ||
		category === "dental_upper" ||
		category === "dental_lower" ||
		category === "interincisal" ||
		category === "soft_tissue"
			? category
			: null;
	const nameRu = typeof raw.nameRu === "string" ? raw.nameRu : typeof raw.name === "string" ? raw.name : null;
	const clinicalInterpretation =
		typeof raw.clinicalInterpretation === "string"
			? raw.clinicalInterpretation
			: typeof raw.interpretation === "string"
				? raw.interpretation
				: null;
	if (
		typeof raw.id !== "string" ||
		nameRu === null ||
		(typeof raw.value !== "number" && raw.value !== null) ||
		!unit ||
		typeof raw.normMin !== "number" ||
		typeof raw.normMax !== "number" ||
		!validStatus ||
		!validCategory ||
		clinicalInterpretation === null
	) {
		return null;
	}
	return {
		id: raw.id,
		nameRu,
		value: raw.value,
		unit,
		normMin: raw.normMin,
		normMax: raw.normMax,
		status: validStatus,
		clinicalInterpretation,
		category: validCategory,
		...(typeof raw.symbol === "string" ? { symbol: raw.symbol } : {}),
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

function parseCephalometricDiagnosis(raw: unknown): CephalometricDiagnosis | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const skeletalClass =
		raw.skeletalClass === "Class I" ||
		raw.skeletalClass === "Class II" ||
		raw.skeletalClass === "Class III" ||
		raw.skeletalClass === "Undefined"
			? raw.skeletalClass
			: null;
	const maxillaryPosition =
		raw.maxillaryPosition === "Normal" ||
		raw.maxillaryPosition === "Prognathism" ||
		raw.maxillaryPosition === "Retrognathism" ||
		raw.maxillaryPosition === "Undefined"
			? raw.maxillaryPosition
			: null;
	const mandibularPosition =
		raw.mandibularPosition === "Normal" ||
		raw.mandibularPosition === "Prognathism" ||
		raw.mandibularPosition === "Retrognathism" ||
		raw.mandibularPosition === "Undefined"
			? raw.mandibularPosition
			: null;
	const growthPattern =
		raw.growthPattern === "Dolichofacial (Hyperdivergent)" ||
		raw.growthPattern === "Mesofacial" ||
		raw.growthPattern === "Brachyfacial (Hypodivergent)" ||
		raw.growthPattern === "Undefined"
			? raw.growthPattern
			: null;
	const upperIncisorInclination =
		raw.upperIncisorInclination === "Normal" ||
		raw.upperIncisorInclination === "Proclination" ||
		raw.upperIncisorInclination === "Retroclination" ||
		raw.upperIncisorInclination === "Undefined"
			? raw.upperIncisorInclination
			: null;
	const lowerIncisorInclination =
		raw.lowerIncisorInclination === "Normal" ||
		raw.lowerIncisorInclination === "Proclination" ||
		raw.lowerIncisorInclination === "Retroclination" ||
		raw.lowerIncisorInclination === "Undefined"
			? raw.lowerIncisorInclination
			: null;
	if (
		!skeletalClass ||
		!maxillaryPosition ||
		!mandibularPosition ||
		!growthPattern ||
		!upperIncisorInclination ||
		!lowerIncisorInclination ||
		typeof raw.skeletalClassRu !== "string" ||
		typeof raw.maxillaryPositionRu !== "string" ||
		typeof raw.mandibularPositionRu !== "string" ||
		typeof raw.growthPatternRu !== "string" ||
		typeof raw.upperIncisorInclinationRu !== "string" ||
		typeof raw.lowerIncisorInclinationRu !== "string" ||
		typeof raw.witsRelationshipRu !== "string" ||
		typeof raw.downsConvexityRu !== "string" ||
		typeof raw.mcnamaraRelationshipRu !== "string" ||
		typeof raw.u1NaRelationshipRu !== "string" ||
		typeof raw.l1NbRelationshipRu !== "string" ||
		typeof raw.summaryRu !== "string" ||
		typeof raw.protocol043Text !== "string"
	) {
		return undefined;
	}
	return {
		skeletalClass,
		skeletalClassRu: raw.skeletalClassRu,
		maxillaryPosition,
		maxillaryPositionRu: raw.maxillaryPositionRu,
		mandibularPosition,
		mandibularPositionRu: raw.mandibularPositionRu,
		growthPattern,
		growthPatternRu: raw.growthPatternRu,
		upperIncisorInclination,
		upperIncisorInclinationRu: raw.upperIncisorInclinationRu,
		lowerIncisorInclination,
		lowerIncisorInclinationRu: raw.lowerIncisorInclinationRu,
		...(typeof raw.rickettsELineRu === "string" ? { rickettsELineRu: raw.rickettsELineRu } : {}),
		witsRelationshipRu: raw.witsRelationshipRu,
		downsConvexityRu: raw.downsConvexityRu,
		mcnamaraRelationshipRu: raw.mcnamaraRelationshipRu,
		u1NaRelationshipRu: raw.u1NaRelationshipRu,
		l1NbRelationshipRu: raw.l1NbRelationshipRu,
		summaryRu: raw.summaryRu,
		protocol043Text: raw.protocol043Text,
	};
}

function parseCephalometricAnalysis(raw: unknown): CephalometricAnalysisResult | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const measurements = parseCephalometricMeasurements(raw.measurements);
	const diagnosis = parseCephalometricDiagnosis(raw.diagnosis);
	const landmarks = parseCephalometricLandmarkMap(raw.landmarks) ?? {};
	if (
		!measurements ||
		!diagnosis ||
		typeof raw.scaleMmPerPixel !== "number" ||
		!Number.isFinite(raw.scaleMmPerPixel) ||
		typeof raw.isComplete !== "boolean" ||
		typeof raw.placedCount !== "number" ||
		typeof raw.totalCount !== "number" ||
		typeof raw.completionPercentage !== "number"
	) {
		return undefined;
	}
	return {
		measurements,
		diagnosis,
		landmarks,
		scaleMmPerPixel: raw.scaleMmPerPixel,
		isComplete: raw.isComplete,
		placedCount: raw.placedCount,
		totalCount: raw.totalCount,
		completionPercentage: raw.completionPercentage,
		...(typeof raw.sna === "number" ? { sna: raw.sna } : {}),
		...(typeof raw.snb === "number" ? { snb: raw.snb } : {}),
		...(typeof raw.anb === "number" ? { anb: raw.anb } : {}),
		...(typeof raw.u1NaDeg === "number" ? { u1NaDeg: raw.u1NaDeg } : {}),
		...(typeof raw.l1NbDeg === "number" ? { l1NbDeg: raw.l1NbDeg } : {}),
		...(typeof raw.fmaDeg === "number" ? { fmaDeg: raw.fmaDeg } : {}),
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
