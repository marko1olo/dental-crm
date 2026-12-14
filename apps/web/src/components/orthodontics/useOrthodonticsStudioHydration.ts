/**
 * @dental/web/components/orthodontics/useOrthodonticsStudioHydration.ts
 *
 * Честная гидратация данных пациента ортодонтической студии из PostgreSQL 18 и ТРГ-синхронизация.
 */

import { useEffect, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { createDefaultOrthoProtocolState, normalizeAngleClass, type OrthoProtocolState } from "./orthodonticsCatalogData";
import { subscribeCephSyncChannel, getActiveCephStudy } from "./cephStudioSyncChannel";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchPatientCephAnalysisStudyApi,
	fetchPatientOrthoProgressApi,
} from "../../services/orthodonticsApi";
import type { CephalometricSavedStudy } from "./cephalometricPersistence";

function toCephalometricSavedStudy(raw: unknown, fallbackPatientId: string): CephalometricSavedStudy | null {
	if (!isPlainRecord(raw)) return null;
	const obj = raw;
	const id = typeof obj.id === "string" && obj.id.length > 0
		? obj.id
		: `ceph-${typeof obj.patientId === "string" ? obj.patientId : fallbackPatientId}`;
	return {
		id,
		patientId: typeof obj.patientId === "string" ? obj.patientId : fallbackPatientId,
		...(typeof obj.patientName === "string" ? { patientName: obj.patientName } : {}),
		...(typeof obj.imageUrl === "string" || obj.imageUrl === null ? { imageUrl: obj.imageUrl } : {}),
		...(obj.landmarks && typeof obj.landmarks === "object" ? { landmarks: obj.landmarks as CephalometricSavedStudy["landmarks"] } : {}),
		...(typeof obj.scaleMmPerPixel === "number" ? { scaleMmPerPixel: obj.scaleMmPerPixel } : {}),
		...(obj.analysis && typeof obj.analysis === "object" ? { analysis: obj.analysis as CephalometricSavedStudy["analysis"] } : {}),
		...(Array.isArray(obj.measurements) ? { measurements: obj.measurements as CephalometricSavedStudy["measurements"] } : {}),
		...(typeof obj.source === "string" ? { source: obj.source } : {}),
		...(typeof obj.backendUsed === "string" ? { backendUsed: obj.backendUsed } : {}),
		...(typeof obj.isCalibratedFallback === "boolean" ? { isCalibratedFallback: obj.isCalibratedFallback } : {}),
		...(typeof obj.placedCount === "number" ? { placedCount: obj.placedCount } : {}),
		...(typeof obj.latencyMs === "number" ? { latencyMs: obj.latencyMs } : {}),
		...(typeof obj.savedAt === "string" ? { savedAt: obj.savedAt } : {}),
	};
}

export interface OrthodonticsHydrationResult {
	cephStudy: CephalometricSavedStudy | null;
	setCephStudy: React.Dispatch<React.SetStateAction<CephalometricSavedStudy | null>>;
}

export interface RawCephMeasurement {
	id?: string;
	parameterKey?: string;
	parameter?: string;
	value?: number | null;
}

export function parseCephMeasurementsArray(
	measurements: RawCephMeasurement[],
): Record<string, number> {
	const vals: Record<string, number> = {};
	for (const m of measurements) {
		if (typeof m.value !== "number") continue;
		const rawId = m.id || m.parameterKey || m.parameter || "";
		if (!rawId) continue;
		if (rawId === "SNA") vals.sna = m.value;
		else if (rawId === "SNB") vals.snb = m.value;
		else if (rawId === "ANB") vals.anb = m.value;
		else if (rawId === "1-NA-Angle") vals.u1_na = m.value;
		else if (rawId === "1-NB-Angle") vals.l1_nb = m.value;
		else if (rawId === "FMA") vals.fma = m.value;
		else {
			const k = rawId.toLowerCase().replace(/[^a-z0-9]/g, "_");
			if (k) vals[k] = m.value;
		}
	}
	return vals;
}

export function useOrthodonticsStudioHydration(
	patientId: string | undefined,
	setProtocol: React.Dispatch<React.SetStateAction<OrthoProtocolState>>,
	onCephStudyLoaded?: ((study: CephalometricSavedStudy | null) => void) | undefined,
): OrthodonticsHydrationResult {
	const [cephStudy, setCephStudy] = useState<CephalometricSavedStudy | null>(null);

	// 1. Честная гидратация данных пациента из базы PostgreSQL 18 (Zero-Leak Draft: Mandates 8d/8zq, 8bn)
	useEffect(() => {
		if (!patientId) {
			setProtocol(createDefaultOrthoProtocolState());
			setCephStudy(null);
			onCephStudyLoaded?.(null);
			return;
		}

		// Немедленный сброс черновика при смене patientId во избежание утечки чужих клинических данных
		setProtocol(createDefaultOrthoProtocolState());
		setCephStudy(null);
		onCephStudyLoaded?.(null);
		let isCancelled = false;

		const fetchProgress = async () => {
			try {
				const rawData = await fetchPatientOrthoProgressApi(patientId);
				if (isCancelled) return;
				if (!rawData || rawData.hasActiveTreatment === false) {
					setProtocol(createDefaultOrthoProtocolState());
					return;
				}
				const rawApplianceCat = rawData.applianceCategory;
				const applianceCategory =
					rawApplianceCat === "brackets" || rawApplianceCat === "aligners" || rawApplianceCat === "plate"
						? rawApplianceCat
						: undefined;
				const rawAngleClass = typeof rawData.angleClass === "string" ? normalizeAngleClass(rawData.angleClass) : undefined;
				const rawVerticalBite = rawData.verticalBite;
				const verticalBite =
					rawVerticalBite === "normal" ||
					rawVerticalBite === "deep" ||
					rawVerticalBite === "open" ||
					rawVerticalBite === "cross"
						? rawVerticalBite
						: undefined;
				const selectedElasticId =
					typeof rawData.selectedElasticId === "string" || rawData.selectedElasticId === null
						? rawData.selectedElasticId
						: undefined;
				const selectedActionIds = Array.isArray(rawData.selectedActionIds)
					? rawData.selectedActionIds.filter((id): id is string => typeof id === "string")
					: undefined;
				const applianceId = typeof rawData.applianceId === "string" ? rawData.applianceId : undefined;
				const applianceName = typeof rawData.applianceName === "string" ? rawData.applianceName : undefined;
				const overjetMm = typeof rawData.overjetMm === "number" ? rawData.overjetMm : undefined;
				const overbitePercent = typeof rawData.overbitePercent === "number" ? rawData.overbitePercent : undefined;
				const treatmentPlanId = typeof rawData.treatmentPlanId === "string" ? rawData.treatmentPlanId : undefined;
				const anbAngle = typeof rawData.anbAngle === "number" ? rawData.anbAngle : undefined;
				const currentAligner = typeof rawData.currentAligner === "number" ? rawData.currentAligner : undefined;
				const totalAligners = typeof rawData.totalAligners === "number" ? rawData.totalAligners : undefined;
				const currentStage = typeof rawData.currentStage === "number" ? rawData.currentStage : undefined;
				setProtocol((prev) => ({
					...prev,
					...(applianceId ? { applianceId } : {}),
					...(applianceName ? { applianceName } : {}),
					...(applianceCategory ? { applianceCategory } : {}),
					...(selectedElasticId !== undefined ? { selectedElasticId } : {}),
					...(selectedActionIds ? { selectedActionIds } : {}),
					...(rawAngleClass ? { angleClass: rawAngleClass } : {}),
					...(verticalBite ? { verticalBite } : {}),
					...(typeof overjetMm === "number" ? { overjetMm } : {}),
					...(typeof overbitePercent === "number" ? { overbitePercent } : {}),
					...(treatmentPlanId ? { treatmentPlanId } : {}),
					...(typeof anbAngle === "number"
						? {
								trgValues: {
									...(prev.trgValues || {}),
									anb: anbAngle,
								},
						  }
						: {}),
					...(currentAligner
						? {
								alignerTracking: {
									...prev.alignerTracking,
									currentStep: currentAligner,
									totalSteps: totalAligners ?? prev.alignerTracking.totalSteps,
								},
						  }
						: {}),
					...(currentStage ? { currentMonth: currentStage } : {}),
				}));
			} catch (err) {
				if (!isCancelled) {
					clientLogger.warn("Failed to fetch ortho progress", err, { module: "useOrthodonticsStudioHydration" });
				}
			}
		};

		fetchProgress();
		return () => {
			isCancelled = true;
		};
	}, [patientId, setProtocol]);

	// 2. Честная гидратация ТРГ-анализа пациента из базы PostgreSQL 18 (DEF-ORTHO-03, DEF-ORTHO-FE-01)
	useEffect(() => {
		if (!patientId) return;
		let isCancelled = false;

		const fetchCephAnalysis = async () => {
			try {
				const raw = await fetchPatientCephAnalysisStudyApi(patientId);
				if (isCancelled || !raw) return;
				const unwrapped = unwrapApiEnvelope(raw);
				const studyRaw = isPlainRecord(unwrapped) ? unwrapped.study : isPlainRecord(raw) ? raw.study : undefined;
				const study = toCephalometricSavedStudy(studyRaw, patientId);
				if (study) {
					setCephStudy(study);
					onCephStudyLoaded?.(study);
					if (study.analysis) {
						const ca = study.analysis;
						const extracted: Record<string, number> = {};

						if (Array.isArray(ca.measurements)) {
							Object.assign(extracted, parseCephMeasurementsArray(ca.measurements));
						}

						if (typeof ca.sna === "number") extracted.sna = ca.sna;
						if (typeof ca.snb === "number") extracted.snb = ca.snb;
						if (typeof ca.anb === "number") extracted.anb = ca.anb;
						if (typeof ca.u1NaDeg === "number") extracted.u1_na = ca.u1NaDeg;
						if (typeof ca.l1NbDeg === "number") extracted.l1_nb = ca.l1NbDeg;
						if (typeof ca.fmaDeg === "number") extracted.fma = ca.fmaDeg;

						if (Object.keys(extracted).length > 0) {
							setProtocol((prev) => ({
								...prev,
								trgValues: {
									...(prev.trgValues || {}),
									...extracted,
								},
							}));
						}
					}
				}
			} catch (err) {
				if (!isCancelled) {
					clientLogger.warn("Failed to fetch ceph analysis", err, { module: "useOrthodonticsStudioHydration" });
				}
			}
		};

		fetchCephAnalysis();
		return () => {
			isCancelled = true;
		};
	}, [patientId, setProtocol]);

	// 3. Реактивная синхронизация ТРГ через BroadcastChannel (DEF-ORTHO-SEV1-04: изоляция по patientId, DEF-ORTHO-FE-01)
	useEffect(() => {
		if (!patientId) return;

		const cachedStudy = getActiveCephStudy<{
			patientId?: string;
			analysis?: {
				sna?: number;
				snb?: number;
				anb?: number;
				u1NaDeg?: number;
				l1NbDeg?: number;
				fmaDeg?: number;
				measurements?: RawCephMeasurement[];
			};
			measurements?: RawCephMeasurement[];
		}>(patientId);

		if (cachedStudy) {
			const normalizedStudy = toCephalometricSavedStudy(cachedStudy, patientId);
			setCephStudy(normalizedStudy);
			onCephStudyLoaded?.(normalizedStudy);
			const mList = cachedStudy.measurements || cachedStudy.analysis?.measurements;
			if (Array.isArray(mList) && mList.length > 0) {
				const vals = parseCephMeasurementsArray(mList);
				if (Object.keys(vals).length > 0) {
					setProtocol((prev) => ({
						...prev,
						trgValues: { ...(prev.trgValues || {}), ...vals },
					}));
				}
			}
		}

		const unsubscribe = subscribeCephSyncChannel((msg) => {
			// DEF-ORTHO-SEV1-04: Игнорируем широковещательные сообщения от других пациентов
			if (msg.patientId && msg.patientId !== patientId) {
				return;
			}

			if (msg.type === "CEPH_STUDY_CACHED" || msg.type === "CEPH_ANALYSIS_UPDATED") {
				const study = msg.payload as CephalometricSavedStudy | undefined;
				if (study?.patientId && study.patientId !== patientId) {
					return;
				}
				if (study) {
					setCephStudy(study);
					onCephStudyLoaded?.(study);
				}
				const mList = study?.measurements || (study?.analysis && "measurements" in study.analysis ? study.analysis.measurements : undefined);
				if (Array.isArray(mList) && mList.length > 0) {
					const vals = parseCephMeasurementsArray(mList);
					if (Object.keys(vals).length > 0) {
						setProtocol((prev) => ({
							...prev,
							trgValues: { ...(prev.trgValues || {}), ...vals },
						}));
					}
				} else if (study?.analysis) {
					const ca = study.analysis;
					setProtocol((prev) => ({
						...prev,
						trgValues: {
							...(prev.trgValues || {}),
							...(typeof ca.sna === "number" ? { sna: ca.sna } : {}),
							...(typeof ca.snb === "number" ? { snb: ca.snb } : {}),
							...(typeof ca.anb === "number" ? { anb: ca.anb } : {}),
							...(typeof ca.u1NaDeg === "number" ? { u1_na: ca.u1NaDeg } : {}),
							...(typeof ca.l1NbDeg === "number" ? { l1_nb: ca.l1NbDeg } : {}),
							...(typeof ca.fmaDeg === "number" ? { fma: ca.fmaDeg } : {}),
						},
					}));
				}
			} else if (msg.type === "CEPH_STUDY_CLEARED") {
				if (!msg.patientId || msg.patientId === patientId) {
					setCephStudy(null);
					onCephStudyLoaded?.(null);
				}
			}
		});

		return () => {
			unsubscribe();
		};
	}, [patientId, setProtocol, onCephStudyLoaded]);

	return { cephStudy, setCephStudy };
}
