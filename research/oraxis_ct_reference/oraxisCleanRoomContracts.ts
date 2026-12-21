/**
 * oraxisCleanRoomContracts.ts — Переходник контрактов и стандартных
 * математических формул КЛКТ / ТРГ для DENTE CRM.
 *
 * Перенесённые в боевой код SSOT-контракты и формулы реэкспортируются напрямую из
 * `apps/web/src/components/radiology/mpr/*` без дублирования:
 *  - `panoramic/cbctCrossSectionSeriesMath.ts`
 *  - `session/cbctSessionSidecar.ts`
 *  - `cbctVolumeCompare.ts`
 *
 * Оставшиеся исследовательские контракты (ещё не перенесённые в прод):
 *  - `OrientedAirwayRoiBox` / `isPointInsideOrientedAirwayBox`
 *  - `CANONICAL_3D_CEPH_LANDMARKS` / `projectToSellaNasionBasis` / `normalizeSagittalContourToSellaNasion`
 *  - `computeBeerLambertAttenuation01`
 *
 * Strict TypeScript: без `any`, без `!`, без тихих `catch`.
 */

import type { PanoCrossSectionSeriesConfig, Vec2 } from "../../apps/web/src/components/radiology/mpr/panoramic/cbctCrossSectionSeriesMath";
import type { CbctSessionSidecarV1 as ProdCbctSessionSidecarV1, Vec3 } from "../../apps/web/src/components/radiology/mpr/session/cbctSessionSidecar";

export {
	DEFAULT_PANO_CROSS_SECTION_CONFIG,
	computeCrossSectionArcPositionsMm,
	samplePanoArchFrameAtArc,
	type PanoArchFrame2D,
	type PanoCrossSectionSeriesConfig,
	type Vec2,
} from "../../apps/web/src/components/radiology/mpr/panoramic/cbctCrossSectionSeriesMath";

export {
	buildDicomIjkToWorldMatrix4x4,
	computePercentileWindowLevel,
	createDiagnosticJournalRing,
	isSidecarGeometryCompatible,
	transformIjkToWorldMm,
	type Camera3DState,
	type CbctGeometryFingerprint,
	type CbctSeriesTechnicalInfo,
	type DiagnosticJournalEntry,
	type Matrix4x4Tuple,
	type MprPlaneId,
	type PerViewportSlabState,
	type PerViewportViewState,
	type SlabBlendMode,
	type StudySnapshotShot,
	type Vec3,
	type Volume3DRenderState,
	type WindowScopeMode,
} from "../../apps/web/src/components/radiology/mpr/session/cbctSessionSidecar";

export {
	MANDIBLE_LANDMARK_LABELS,
	computeToothMovementDelta,
	evaluateMandibleKinematics,
	formatMandibleKinematicsRu,
	refineVolumeRegistrationNccHuber,
	type MandibleKinematicsOptions,
	type MandibleKinematicsResult,
	type MandibleLandmarkLabel,
	type MandibleLandmarkMap,
	type ToothAxisPoseMm,
	type ToothMovementDeltaResult,
	type VolumetricRefineOptions,
	type VolumetricRefineResult,
} from "../../apps/web/src/components/radiology/mpr/cbctVolumeCompare";

/** Локальный ортонормированный базис дыхательных путей (origin + left/anterior/superior). */
export interface OrientedLocalFrame {
	readonly originMm: Vec3;
	readonly leftUnit: Vec3;
	readonly anteriorUnit: Vec3;
	readonly superiorUnit: Vec3;
}

/** Анизотропные границы ROI дыхательных путей относительно `frame.originMm` (мм). */
export interface OrientedAirwayRoiBox {
	readonly frame: OrientedLocalFrame;
	readonly lateralHalfMm: number;
	readonly anteriorMm: number;
	readonly posteriorMm: number;
	readonly superiorMm: number;
	readonly inferiorMm: number;
	/** Пояснение опорной точки (например "crosshair" | "auto"). */
	readonly referenceMode: "crosshair" | "auto";
}

export const DEFAULT_AIRWAY_ROI_OFFSETS = {
	lateralHalfMm: 22,
	anteriorMm: 10,
	posteriorMm: -35,
	superiorMm: 25,
	inferiorMm: -45,
} as const;

/**
 * Расширенный исследовательский тип слепка (включает airwayRoi; боевой `CbctSessionSidecarV1`
 * в `apps/web/src/components/radiology/mpr/session/cbctSessionSidecar.ts` идёт без `airwayRoi`).
 */
export interface CbctSessionSidecarV1 extends ProdCbctSessionSidecarV1 {
	readonly airwayRoi: OrientedAirwayRoiBox | null;
	readonly pano: {
		readonly archAnchorsMm: readonly Vec2[];
		readonly thicknessMm: number;
		readonly heightMm: number;
		readonly crossSection: PanoCrossSectionSeriesConfig;
	};
}

/** Стандартные 21 анатомические точки для 3D/двусторонней цефалометрии (включая 4 парных). */
export const CANONICAL_3D_CEPH_LANDMARKS = [
	// 13 срединных
	"S", "N", "ANS", "PNS", "A", "B", "Pog", "Gn", "Me", "UIT", "UIA", "LIT", "LIA",
	// 4 билатеральные пары
	"PoL", "PoR", "OrL", "OrR", "GoL", "GoR", "CoL", "CoR",
] as const;

export type Canonical3DCephLandmarkKey = (typeof CANONICAL_3D_CEPH_LANDMARKS)[number];

/**
 * Проецирует 2D-точку в нормализованную систему координат основания черепа:
 * начало в `S`, ось `+s` вдоль вектора `S -> N` (длина = 1.0),
 * ось `+t` перпендикулярна вниз к лицу.
 * Общеизвестная инвариантная к масштабу формула для контроля выбросов ТРГ.
 */
export function projectToSellaNasionBasis(
	point: Vec2,
	sella: Vec2,
	nasion: Vec2,
): Vec2 | null {
	const snX = nasion[0] - sella[0];
	const snY = nasion[1] - sella[1];
	const snLen = Math.hypot(snX, snY);
	if (!Number.isFinite(snLen) || snLen < 1e-3) {
		return null;
	}
	const ux = snX / snLen;
	const uy = snY / snLen;
	// Перпендикуляр вниз к лицу (при Y вниз на экране сохраняем vy >= 0, в т.ч. для facing="left" где ux < 0)
	const sign = ux < 0 ? -1 : 1;
	const vx = -uy * sign;
	const vy = ux * sign;
	const dx = point[0] - sella[0];
	const dy = point[1] - sella[1];
	return [(dx * ux + dy * uy) / snLen, (dx * vx + dy * vy) / snLen];
}

/**
 * Проверяет попадание 3D-точки (мм) внутрь локально ориентированного ROI дыхательных путей
 * (`OrientedAirwayRoiBox` в ортонормированном базисе `left / anterior / superior`).
 */
export function isPointInsideOrientedAirwayBox(
	pointMm: Vec3,
	roi: OrientedAirwayRoiBox,
): boolean {
	const { frame } = roi;
	const dx = pointMm[0] - frame.originMm[0];
	const dy = pointMm[1] - frame.originMm[1];
	const dz = pointMm[2] - frame.originMm[2];

	const lat = dx * frame.leftUnit[0] + dy * frame.leftUnit[1] + dz * frame.leftUnit[2];
	const ant = dx * frame.anteriorUnit[0] + dy * frame.anteriorUnit[1] + dz * frame.anteriorUnit[2];
	const sup = dx * frame.superiorUnit[0] + dy * frame.superiorUnit[1] + dz * frame.superiorUnit[2];

	const minAnt = Math.min(roi.anteriorMm, roi.posteriorMm);
	const maxAnt = Math.max(roi.anteriorMm, roi.posteriorMm);
	const minSup = Math.min(roi.superiorMm, roi.inferiorMm);
	const maxSup = Math.max(roi.superiorMm, roi.inferiorMm);

	return (
		Math.abs(lat) <= Math.abs(roi.lateralHalfMm) &&
		ant >= minAnt &&
		ant <= maxAnt &&
		sup >= minSup &&
		sup <= maxSup
	);
}

/**
 * Стандартная физическая проекция по закону Бугера–Ламберта–Бера (DRR / ТРГ / X-ray Ray-Sum):
 * переводит выборку HU вдоль луча (с шагом `stepMm`) в ослабление рентгеновского пучка
 * `1 - exp(-sum(mu(HU) * ds))` в диапазоне `[0..1]`.
 */
export function computeBeerLambertAttenuation01(
	huSamples: ArrayLike<number>,
	stepMm: number,
	muWaterPerMm = 0.019,
): number {
	if (!Number.isFinite(stepMm) || stepMm <= 0 || !Number.isFinite(muWaterPerMm) || muWaterPerMm <= 0) {
		return 0;
	}
	let opticalDepth = 0;
	for (let i = 0; i < huSamples.length; i++) {
		const hu = huSamples[i];
		if (hu === undefined || !Number.isFinite(hu)) continue;
		// Линейный коэффициент ослабления из определения шкалы Хаунсфилда:
		// mu(HU) = mu_water * max(0, 1 + HU / 1000)
		const relDensity = Math.max(0, 1 + hu / 1000);
		opticalDepth += muWaterPerMm * relDensity * stepMm;
	}
	const absorbed = 1 - Math.exp(-opticalDepth);
	return Math.max(0, Math.min(1, absorbed));
}

/**
 * Нормализует 2D-контур сагиттального профиля в S-центрированный базис `S -> N`
 * (подготовка облака контура к сопоставлению шаблонов без нейросети).
 */
export function normalizeSagittalContourToSellaNasion(
	contourPoints: readonly Vec2[],
	sella: Vec2,
	nasion: Vec2,
): Vec2[] {
	const out: Vec2[] = [];
	for (const pt of contourPoints) {
		const mapped = projectToSellaNasionBasis(pt, sella, nasion);
		if (mapped) out.push(mapped);
	}
	return out;
}
