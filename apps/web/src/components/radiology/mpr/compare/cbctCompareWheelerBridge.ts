/**
 * cbctCompareWheelerBridge.ts — Адаптер смещений зубов и костей «До / После» для зубной формулы FDI 11–48.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 (`cmpteeth.pyd`, `compare.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * Переиспользует SSOT:
 * - `computeToothMovementDelta`, `formatToothMovementDeltaRu`, `TOOTH_MOVEMENT_SURE_SPREAD_MM`
 * - `evaluateMandibleKinematics`, `applyTransformToPoint` из `../cbctVolumeCompare`
 * - `escapeHtml` из `@dental/shared`
 */

import { escapeHtml } from "@dental/shared";
import type { Point3D } from "../../cbctMprMath";
import {
	TOOTH_MOVEMENT_SURE_SPREAD_MM,
	applyTransformToPoint,
	computeToothMovementDelta,
	evaluateMandibleKinematics,
	formatToothMovementDeltaRu,
	type MandibleLandmarkMap,
	type RigidMatrix4x4,
	type ToothAxisPoseMm,
	type ToothMovementDeltaOptions,
	type ToothMovementDeltaResult,
	type ToothVec3Mm,
} from "../cbctVolumeCompare";

export const FDI_UPPER_RIGHT = [18, 17, 16, 15, 14, 13, 12, 11] as const;
export const FDI_UPPER_LEFT = [21, 22, 23, 24, 25, 26, 27, 28] as const;
export const FDI_LOWER_RIGHT = [48, 47, 46, 45, 44, 43, 42, 41] as const;
export const FDI_LOWER_LEFT = [31, 32, 33, 34, 35, 36, 37, 38] as const;

export const ALL_FDI_PERMANENT_TEETH: readonly number[] = [
	...FDI_UPPER_RIGHT,
	...FDI_UPPER_LEFT,
	...FDI_LOWER_RIGHT,
	...FDI_LOWER_LEFT,
];

const VALID_FDI_SET = new Set<number>(ALL_FDI_PERMANENT_TEETH);

export type CompareToothDisplacementLevel =
	| "none"
	| "mild"
	| "moderate"
	| "major"
	| "low_confidence";

export interface CompareToothDisplacement {
	readonly toothFdi: number;
	readonly crownShiftMm: number;
	readonly apexShiftMm: number;
	readonly tiltDeg: number;
	readonly crownDeltaMm: ToothVec3Mm;
	readonly apexDeltaMm: ToothVec3Mm;
	readonly spreadMm: number | null;
	readonly sure: boolean;
	readonly isLowConfidence: boolean;
	readonly level: CompareToothDisplacementLevel;
	readonly summaryRu: string;
	readonly tooltipText: string;
	readonly escapedSummaryHtml: string;
	readonly delta: ToothMovementDeltaResult;
}

export interface WheelerToothMovementTooltipPatch {
	readonly toothNumber: number;
	readonly label: string;
	readonly detail: string;
	readonly isLowConfidence: boolean;
	readonly badgeText: string | null;
}

function fmtRu(value: number, digits = 1): string {
	const safe = Number.isFinite(value) ? (Math.abs(value) < 0.05 && digits === 1 ? 0 : value) : 0;
	return safe.toFixed(digits).replace(".", ",");
}

export function isPermanentFdiTooth(fdi: number): boolean {
	return Number.isInteger(fdi) && VALID_FDI_SET.has(fdi);
}

export function isDeltaLowConfidence(delta: ToothMovementDeltaResult): boolean {
	if (delta.sure === false) return true;
	if (
		delta.spreadMm !== undefined &&
		Number.isFinite(delta.spreadMm) &&
		delta.spreadMm >= TOOTH_MOVEMENT_SURE_SPREAD_MM
	) {
		return true;
	}
	return false;
}

function resolveDisplacementLevel(
	delta: ToothMovementDeltaResult,
	isLowConfidence: boolean,
): CompareToothDisplacementLevel {
	if (isLowConfidence) return "low_confidence";
	const maxShift = Math.max(delta.crownShiftMm, delta.apexShiftMm);
	if (maxShift >= 2.0 || delta.tipTorqueAngleDeg >= 10) return "major";
	if (maxShift >= 0.8 || delta.tipTorqueAngleDeg >= 4) return "moderate";
	if (maxShift >= 0.1 || delta.tipTorqueAngleDeg >= 0.5) return "mild";
	return "none";
}

function buildCompactToothTooltip(
	delta: ToothMovementDeltaResult,
	isLowConfidence: boolean,
): string {
	const parts = [
		`Зуб ${delta.toothFdi}`,
		`коронка ${fmtRu(delta.crownShiftMm)} мм`,
		`корень ${fmtRu(delta.apexShiftMm)} мм`,
		`наклон ${fmtRu(delta.tipTorqueAngleDeg)}°`,
	];
	if (isLowConfidence) {
		parts.push("низкая точность");
	}
	return parts.join(" · ");
}

/**
 * Преобразует массив результатов `computeToothMovementDelta` в компактную карту по FDI (11–48)
 * для зубной формулы сравнения «До / После». Не создаёт фиктивных зубов при пустом входе.
 */
export function buildToothDisplacementMap(
	deltas: readonly ToothMovementDeltaResult[] | null | undefined,
): Map<number, CompareToothDisplacement> {
	const map = new Map<number, CompareToothDisplacement>();
	if (!deltas || deltas.length === 0) return map;

	for (const delta of deltas) {
		if (!isPermanentFdiTooth(delta.toothFdi)) continue;
		const lowConfidence = isDeltaLowConfidence(delta);
		const normalizedDelta: ToothMovementDeltaResult = lowConfidence
			? { ...delta, sure: false }
			: delta;
		const summaryRu = formatToothMovementDeltaRu(normalizedDelta);
		const tooltipText = buildCompactToothTooltip(normalizedDelta, lowConfidence);
		const spreadMm =
			delta.spreadMm !== undefined && Number.isFinite(delta.spreadMm) ? delta.spreadMm : null;

		map.set(delta.toothFdi, {
			toothFdi: delta.toothFdi,
			crownShiftMm: Number.isFinite(delta.crownShiftMm) ? delta.crownShiftMm : 0,
			apexShiftMm: Number.isFinite(delta.apexShiftMm) ? delta.apexShiftMm : 0,
			tiltDeg: Number.isFinite(delta.tipTorqueAngleDeg) ? delta.tipTorqueAngleDeg : 0,
			crownDeltaMm: delta.crownDeltaMm,
			apexDeltaMm: delta.apexDeltaMm,
			spreadMm,
			sure: !lowConfidence,
			isLowConfidence: lowConfidence,
			level: resolveDisplacementLevel(normalizedDelta, lowConfidence),
			summaryRu,
			tooltipText,
			escapedSummaryHtml: escapeHtml(summaryRu),
			delta: normalizedDelta,
		});
	}

	return map;
}

/**
 * Сопоставляет 3D-позы зубов «до» и «после» по номеру FDI и считает смещения через
 * канонический `computeToothMovementDelta`.
 */
export function computeToothDisplacementsFromPoses(
	beforePoses: readonly ToothAxisPoseMm[] | null | undefined,
	afterPoses: readonly ToothAxisPoseMm[] | null | undefined,
	optionsByFdi?: ReadonlyMap<number, ToothMovementDeltaOptions> | null | undefined,
): {
	readonly deltas: ToothMovementDeltaResult[];
	readonly byFdi: Map<number, CompareToothDisplacement>;
} {
	if (!beforePoses || !afterPoses || beforePoses.length === 0 || afterPoses.length === 0) {
		return { deltas: [], byFdi: new Map() };
	}

	const afterByFdi = new Map<number, ToothAxisPoseMm>();
	for (const pose of afterPoses) {
		if (isPermanentFdiTooth(pose.toothFdi)) {
			afterByFdi.set(pose.toothFdi, pose);
		}
	}

	const deltas: ToothMovementDeltaResult[] = [];
	for (const before of beforePoses) {
		if (!isPermanentFdiTooth(before.toothFdi)) continue;
		const after = afterByFdi.get(before.toothFdi);
		if (!after) continue;
		const opts = optionsByFdi?.get(before.toothFdi);
		deltas.push(computeToothMovementDelta(before, after, opts));
	}

	return {
		deltas,
		byFdi: buildToothDisplacementMap(deltas),
	};
}

/**
 * Формирует компактный патч подсказки для интеграции с `WheelerToothArch` в карте пациента.
 */
export function toWheelerToothMovementTooltip(
	item: CompareToothDisplacement | undefined,
): WheelerToothMovementTooltipPatch | null {
	if (!item) return null;
	const hasShift = item.crownShiftMm >= 0.1 || item.apexShiftMm >= 0.1 || item.tiltDeg >= 0.5;
	return {
		toothNumber: item.toothFdi,
		label: item.isLowConfidence
			? `${fmtRu(item.crownShiftMm)} мм (низкая точность)`
			: hasShift
				? `${fmtRu(item.crownShiftMm)} мм`
				: "Без сдвига",
		detail: item.tooltipText,
		isLowConfidence: item.isLowConfidence,
		badgeText: hasShift || item.isLowConfidence ? fmtRu(item.crownShiftMm) : null,
	};
}

// ─── Сводка сдвига костей (честно без фантомных нулей) ───────────────────────

export interface CompareBoneLandmarksInput {
	readonly beforeMandible?: MandibleLandmarkMap | null | undefined;
	readonly afterMandible?: MandibleLandmarkMap | null | undefined;
	readonly beforeMaxilla?: Point3D | null | undefined;
	readonly afterMaxilla?: Point3D | null | undefined;
}

export type CompareBoneShiftRowId =
	| "chin"
	| "condyle_right"
	| "condyle_left"
	| "maxilla"
	| "mandible";

export interface CompareBoneShiftRow {
	readonly id: CompareBoneShiftRowId;
	readonly labelRu: string;
	readonly shiftMm: number | null;
	readonly directionRu: string | null;
	readonly available: boolean;
	readonly noteRu: string | null;
}

export interface CompareBoneShiftSummary {
	readonly hasAnyData: boolean;
	readonly rows: readonly CompareBoneShiftRow[];
	readonly rotationSummaryRu: string | null;
	readonly warningRu: string | null;
	readonly emptyReasonRu: string | null;
}

function isFinitePoint(p: Point3D | null | undefined): p is Point3D {
	return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
}

/**
 * Переводит 3D-вектор смещения в DICOM LPS-координатах (мм) в понятное направление:
 * +X = влево (к левой стороне пациента), -X = вправо;
 * +Y = назад (постериорно), -Y = вперёд (антериорно);
 * +Z = вверх (краниально), -Z = вниз (каудально).
 */
export function formatDirectionVectorRu(delta: Point3D | null | undefined): string | null {
	if (!isFinitePoint(delta)) return null;
	const minAxisMm = 0.2;
	const parts: string[] = [];
	if (Math.abs(delta.x) >= minAxisMm) {
		parts.push(`${delta.x > 0 ? "влево" : "вправо"} ${fmtRu(Math.abs(delta.x))} мм`);
	}
	if (Math.abs(delta.y) >= minAxisMm) {
		parts.push(`${delta.y > 0 ? "назад" : "вперёд"} ${fmtRu(Math.abs(delta.y))} мм`);
	}
	if (Math.abs(delta.z) >= minAxisMm) {
		parts.push(`${delta.z > 0 ? "вверх" : "вниз"} ${fmtRu(Math.abs(delta.z))} мм`);
	}
	if (parts.length === 0) return "без заметного сдвига";
	return parts.join(", ");
}

/**
 * Рассчитывает честную сводку сдвига костей (подбородок, правый и левый мыщелки,
 * верхняя и нижняя челюсти). Если общих 3D-ориентиров нет — возвращает `shiftMm: null`
 * и пустое состояние без придуманных цифр.
 */
export function buildBoneShiftSummary(
	landmarks: CompareBoneLandmarksInput | null | undefined,
	alignmentTransform?: RigidMatrix4x4 | null | undefined,
): CompareBoneShiftSummary {
	const hasMandible = Boolean(landmarks?.beforeMandible && landmarks?.afterMandible);
	const mandibleRes = hasMandible
		? evaluateMandibleKinematics(landmarks?.beforeMandible, landmarks?.afterMandible, {
				...(alignmentTransform ? { alignmentTransform } : {}),
			})
		: null;

	const maxillaBefore = landmarks?.beforeMaxilla;
	const maxillaAfterRaw = landmarks?.afterMaxilla;
	const hasMaxilla = isFinitePoint(maxillaBefore) && isFinitePoint(maxillaAfterRaw);
	const maxillaDelta: Point3D | null =
		hasMaxilla && maxillaBefore && maxillaAfterRaw
			? (() => {
					const alignedAfter = alignmentTransform
						? applyTransformToPoint(alignmentTransform, maxillaAfterRaw)
						: maxillaAfterRaw;
					return {
						x: alignedAfter.x - maxillaBefore.x,
						y: alignedAfter.y - maxillaBefore.y,
						z: alignedAfter.z - maxillaBefore.z,
					};
				})()
			: null;
	const maxillaShiftMm = maxillaDelta
		? Math.hypot(maxillaDelta.x, maxillaDelta.y, maxillaDelta.z)
		: null;

	const computeRawPairDelta = (beforePt: Point3D | null | undefined, afterPt: Point3D | null | undefined): Point3D | null => {
		if (!isFinitePoint(beforePt) || !isFinitePoint(afterPt)) return null;
		const mapped = alignmentTransform ? applyTransformToPoint(alignmentTransform, afterPt) : afterPt;
		return {
			x: mapped.x - beforePt.x,
			y: mapped.y - beforePt.y,
			z: mapped.z - beforePt.z,
		};
	};

	const coRDelta = mandibleRes?.ok
		? computeRawPairDelta(landmarks?.beforeMandible?.CoR, landmarks?.afterMandible?.CoR)
		: null;
	const coLDelta = mandibleRes?.ok
		? computeRawPairDelta(landmarks?.beforeMandible?.CoL, landmarks?.afterMandible?.CoL)
		: null;

	const rows: CompareBoneShiftRow[] = [
		{
			id: "chin",
			labelRu: "Подбородок",
			shiftMm: mandibleRes?.ok ? mandibleRes.meShiftMm : null,
			directionRu: mandibleRes?.ok ? formatDirectionVectorRu(mandibleRes.meDeltaMm) : null,
			available: Boolean(mandibleRes?.ok && mandibleRes.meShiftMm !== null),
			noteRu: null,
		},
		{
			id: "condyle_right",
			labelRu: "Правый мыщелок",
			shiftMm: mandibleRes?.ok ? mandibleRes.coRightShiftMm : null,
			directionRu: mandibleRes?.ok
				? mandibleRes.outlierLabels.includes("CoR")
					? "пересчитан по модели (точка исключена)"
					: formatDirectionVectorRu(coRDelta)
				: null,
			available: Boolean(mandibleRes?.ok && mandibleRes.coRightShiftMm !== null),
			noteRu: null,
		},
		{
			id: "condyle_left",
			labelRu: "Левый мыщелок",
			shiftMm: mandibleRes?.ok ? mandibleRes.coLeftShiftMm : null,
			directionRu: mandibleRes?.ok
				? mandibleRes.outlierLabels.includes("CoL")
					? "пересчитан по модели (точка исключена)"
					: formatDirectionVectorRu(coLDelta)
				: null,
			available: Boolean(mandibleRes?.ok && mandibleRes.coLeftShiftMm !== null),
			noteRu: null,
		},
		{
			id: "maxilla",
			labelRu: "Верхняя челюсть",
			shiftMm: maxillaShiftMm,
			directionRu: formatDirectionVectorRu(maxillaDelta),
			available: maxillaShiftMm !== null,
			noteRu: null,
		},
		{
			id: "mandible",
			labelRu: "Нижняя челюсть",
			shiftMm: mandibleRes?.ok
				? Math.hypot(
						mandibleRes.translationMm.x,
						mandibleRes.translationMm.y,
						mandibleRes.translationMm.z,
					)
				: null,
			directionRu: mandibleRes?.ok
				? `Наклон ${fmtRu(mandibleRes.pitchDeg)}°, поворот ${fmtRu(mandibleRes.yawDeg)}°, крен ${fmtRu(mandibleRes.rollDeg)}°`
				: null,
			available: Boolean(mandibleRes?.ok),
			noteRu: mandibleRes?.ok ? null : (mandibleRes?.warningRu ?? null),
		},
	];

	const hasAnyData = rows.some((row) => row.available);
	const rotationSummaryRu = mandibleRes?.ok
		? `Поворот нижней челюсти: ${fmtRu(mandibleRes.rotationDeg)}°`
		: null;

	return {
		hasAnyData,
		rows,
		rotationSummaryRu,
		warningRu: mandibleRes?.warningRu ?? null,
		emptyReasonRu: hasAnyData
			? null
			: "Укажите общие 3D-ориентиры на обеих КТ, чтобы рассчитать сдвиг подбородка, мыщелков и челюстей.",
	};
}
