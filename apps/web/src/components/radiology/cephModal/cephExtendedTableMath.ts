/**
 * cephExtendedTableMath.ts — Pure view-model builder for the extended Oraxis
 * cephalometric metrics tab inside `BilateralCephTable`.
 *
 * Reuses every computable SSOT formula from `cephOraxisNorms.ts` and
 * `cephalometricMath.ts` without fabricating missing landmarks, scale, or age.
 * Zero DOM dependencies, zero silent fallbacks, zero NaN/Infinity outputs.
 */

import {
	calculateCephalometrics,
	type LandmarkMap,
	type Point2D,
} from "../../orthodontics/cephalometricMath";
import {
	HOLDAWAY_H_ANGLE_NORM,
	JARABAK_NORMS,
	LEGAN_BURSTONE_NORMS,
	MERRIFIELD_NORMS,
	RICKETTS_AGE_ADJUSTMENTS,
	RICKETTS_LOWER_FACIAL_HEIGHT_NORM,
	SLAVICEK_INCISOR_NORMS,
	SLAVICEK_IVP_TOLERANCE_DEG,
	SLAVICEK_LFH2010_SAMPLE_SD_DEG,
	classifyNormStatus,
	computeHoldawayHAngle,
	computeJarabakExtendedAnalysis,
	computeLeganBurstoneSoftTissue,
	computeMerrifieldHeights,
	computeOraxisMdLandmarkFromU6AndUit,
	computeSlavicekIvp,
	computeSlavicekLfh2010,
	evaluateRickettsAnsXiPm,
	evaluateSlavicekIncisorNorms,
	getRickettsAgeAdjustedNorm,
	isFiniteCephPoint,
	isValidCephScale,
	roundCephOneDecimal,
	signedDistanceToLinePx,
	type NormRange,
	type NormStatus,
	type RickettsAgeMetricId,
} from "./cephOraxisNorms";

export type ExtendedCephGroupId =
	| "slavicek"
	| "merrifield"
	| "jarabak"
	| "ricketts_age"
	| "additional";

export type ExtendedCephUnit = "°" | "мм" | "%";

export type ExtendedCephRowStatus = "normal" | "low" | "high" | "unmeasured";

export interface ExtendedCephRow {
	readonly id: string;
	readonly label: string;
	readonly group: ExtendedCephGroupId;
	readonly value: number | null;
	readonly unit: ExtendedCephUnit;
	readonly normText: string;
	readonly status: ExtendedCephRowStatus;
	readonly hintRu?: string | undefined;
	readonly requiresScale?: boolean | undefined;
}

export interface ExtendedCephGroup {
	readonly id: ExtendedCephGroupId;
	readonly titleRu: string;
	readonly noteRu?: string | undefined;
	readonly rows: readonly ExtendedCephRow[];
}

export interface ExtendedCephTableModel {
	readonly primaryGroups: readonly ExtendedCephGroup[];
	readonly additionalGroup: ExtendedCephGroup;
	readonly scaleValid: boolean;
	readonly effectiveAgeYears: number | null;
	readonly isAgeAdjusted: boolean;
	readonly ageLabelRu: string;
}

export interface BuildExtendedCephTableOptions {
	readonly landmarks: LandmarkMap;
	readonly scaleMmPerPixel?: number | undefined;
	readonly patientAgeYears?: number | null | undefined;
	readonly softTissueNPrime?: Point2D | undefined;
	readonly glabellaPrime?: Point2D | undefined;
	readonly subnasale?: Point2D | undefined;
	readonly ansXiPmDeg?: number | null | undefined;
	readonly u6Point?: Point2D | undefined;
}

export function formatExtendedNumberRu(value: number): string {
	const safe = Object.is(value, -0) || Math.abs(value) < 1e-9 ? 0 : value;
	return safe.toFixed(1).replace(".", ",");
}

export function formatExtendedValueRu(
	value: number | null,
	unit: ExtendedCephUnit,
): string {
	if (value === null || !Number.isFinite(value)) return "—";
	const num = formatExtendedNumberRu(value);
	return unit === "мм" ? `${num} мм` : `${num}${unit}`;
}

function unitSuffix(unit: NormRange["unit"]): ExtendedCephUnit {
	if (unit === "mm") return "мм";
	if (unit === "percent") return "%";
	return "°";
}

function formatNormMeanSdRu(mean: number, sd: number, unit: ExtendedCephUnit): string {
	const m = formatExtendedNumberRu(mean).replace(/,0$/, "");
	const s = formatExtendedNumberRu(sd).replace(/,0$/, "");
	return unit === "мм" ? `${m} ± ${s} мм` : `${m} ± ${s}${unit}`;
}

function toRowStatus(status: NormStatus | null): ExtendedCephRowStatus {
	return status ?? "unmeasured";
}

function resolveMeasurementValue(
	measurements: readonly { readonly id: string; readonly value: number | null }[],
	id: string,
): number | null {
	const found = measurements.find((m) => m.id === id);
	if (!found || found.value === null || !Number.isFinite(found.value)) return null;
	return roundCephOneDecimal(found.value);
}

function computeConvexityANPogMm(
	landmarks: LandmarkMap,
	scaleMmPerPixel: number | undefined,
): number | null {
	if (!isValidCephScale(scaleMmPerPixel)) return null;
	const { S, N, A, Pog } = landmarks;
	if (!isFiniteCephPoint(S) || !isFiniteCephPoint(N) || !isFiniteCephPoint(A) || !isFiniteCephPoint(Pog)) {
		return null;
	}
	const dx = N.x - S.x;
	const dy = N.y - S.y;
	const len = Math.hypot(dx, dy);
	if (!Number.isFinite(len) || len < 1e-6) return null;
	const px = signedDistanceToLinePx(A, N, Pog, { x: dx / len, y: dy / len });
	if (px === null) return null;
	const mm = roundCephOneDecimal(px * scaleMmPerPixel);
	return Number.isFinite(mm) ? mm : null;
}

const RICKETTS_METRIC_ORDER: readonly RickettsAgeMetricId[] = [
	"facial_depth",
	"mandibular_plane",
	"convexity_a_npog",
	"mandibular_arc",
	"u6_to_ptv",
	"anterior_cranial_base",
];

function formatAgeYearsRu(age: number): string {
	const rounded = Math.round(age);
	const mod10 = rounded % 10;
	const mod100 = rounded % 100;
	if (mod100 >= 11 && mod100 <= 14) return `${rounded} лет`;
	if (mod10 === 1) return `${rounded} год`;
	if (mod10 >= 2 && mod10 <= 4) return `${rounded} года`;
	return `${rounded} лет`;
}

/**
 * Builds the extended Oraxis cephalometric analysis view-model across 4 primary
 * groups (Slavicek, Merrifield, Jarabak, Ricketts age-adjusted norms) and
 * 1 collapsible additional group (Holdaway, Legan–Burstone, ANS–Xi–Pm).
 */
export function buildExtendedCephTable(
	options: BuildExtendedCephTableOptions,
): ExtendedCephTableModel {
	const { landmarks, scaleMmPerPixel, patientAgeYears } = options;
	const scaleValid = isValidCephScale(scaleMmPerPixel);
	const effectiveScale = scaleValid ? scaleMmPerPixel : 0;

	const baseAnalysis = calculateCephalometrics(landmarks, effectiveScale);

	// 1. Slavicek IVP, LFH 2010 & incisor norms
	const ivp = computeSlavicekIvp(
		landmarks,
		options.ansXiPmDeg !== undefined ? { ansXiPmDeg: options.ansXiPmDeg } : undefined,
	);
	const lfh2010 = computeSlavicekLfh2010(landmarks);
	const incisors = evaluateSlavicekIncisorNorms(landmarks);

	const ivpStatus: ExtendedCephRowStatus =
		ivp?.relation === "match"
			? "normal"
			: ivp?.relation === "below"
				? "low"
				: ivp?.relation === "above"
					? "high"
					: "unmeasured";

	const slavicekGroup: ExtendedCephGroup = {
		id: "slavicek",
		titleRu: "Анализ Славичека",
		rows: [
			{
				id: "slavicek_ivp",
				label: "Расчётный IVP",
				group: "slavicek",
				value: ivp ? roundCephOneDecimal(ivp.ivpDeg) : null,
				unit: "°",
				normText: `± ${SLAVICEK_IVP_TOLERANCE_DEG}° к ANS–Xi–Pm`,
				status: ivpStatus,
				hintRu: ivp
					? ivp.labelRu
					: "Не хватает точек: Me, Go, Or, Po, Gn, Pt, Ba, N.",
			},
			{
				id: "slavicek_lfh2010",
				label: "Нижняя высота LFH 2010",
				group: "slavicek",
				value: lfh2010 ? roundCephOneDecimal(lfh2010.lfh2010Deg) : null,
				unit: "°",
				normText: formatNormMeanSdRu(44, SLAVICEK_LFH2010_SAMPLE_SD_DEG, "°"),
				status: lfh2010
					? toRowStatus(
							classifyNormStatus(lfh2010.lfh2010Deg, {
								mean: 43.97,
								sd: SLAVICEK_LFH2010_SAMPLE_SD_DEG,
								min: 43.97 - SLAVICEK_LFH2010_SAMPLE_SD_DEG,
								max: 43.97 + SLAVICEK_LFH2010_SAMPLE_SD_DEG,
								unit: "deg",
							}),
						)
					: "unmeasured",
				hintRu: lfh2010
					? `Индекс отклонения: ${formatExtendedNumberRu(lfh2010.zScore)}`
					: "Не хватает точек: Pt, N, A, S, Po, Or.",
			},
			{
				id: "slavicek_u1_nsl",
				label: "U1–NSL",
				group: "slavicek",
				value: incisors.u1ToNslDeg,
				unit: "°",
				normText: formatNormMeanSdRu(
					SLAVICEK_INCISOR_NORMS.u1ToNsl.mean,
					SLAVICEK_INCISOR_NORMS.u1ToNsl.sd,
					"°",
				),
				status: toRowStatus(incisors.u1ToNslStatus),
				hintRu: incisors.u1ToNslDeg === null ? "Не хватает точек: S, N, U1t, U1a." : undefined,
			},
			{
				id: "slavicek_l1_ml",
				label: "L1–ML",
				group: "slavicek",
				value: incisors.l1ToMlDeg,
				unit: "°",
				normText: formatNormMeanSdRu(
					SLAVICEK_INCISOR_NORMS.l1ToMl.mean,
					SLAVICEK_INCISOR_NORMS.l1ToMl.sd,
					"°",
				),
				status: toRowStatus(incisors.l1ToMlStatus),
				hintRu: incisors.l1ToMlDeg === null ? "Не хватает точек: Go, Me, L1t, L1a." : undefined,
			},
			{
				id: "slavicek_u1_l1",
				label: "Межрезцовый угол U1–L1",
				group: "slavicek",
				value: incisors.interincisalDeg,
				unit: "°",
				normText: formatNormMeanSdRu(
					SLAVICEK_INCISOR_NORMS.interincisal.mean,
					SLAVICEK_INCISOR_NORMS.interincisal.sd,
					"°",
				),
				status: toRowStatus(incisors.interincisalStatus),
				hintRu: incisors.interincisalDeg === null ? "Не хватает точек резцов U1 и L1." : undefined,
			},
		],
	};

	// 2. Merrifield PFH / AFH
	const merrifield = computeMerrifieldHeights(landmarks, scaleMmPerPixel);
	const merrifieldGroup: ExtendedCephGroup = {
		id: "merrifield",
		titleRu: "Высоты по Меррифилду",
		rows: [
			{
				id: "merrifield_ratio",
				label: "PFH / AFH",
				group: "merrifield",
				value: merrifield ? merrifield.ratioPercent : null,
				unit: "%",
				normText: formatNormMeanSdRu(
					MERRIFIELD_NORMS.pfhToAfhPercent.mean,
					MERRIFIELD_NORMS.pfhToAfhPercent.sd,
					"%",
				),
				status: merrifield ? toRowStatus(merrifield.status) : "unmeasured",
				hintRu: merrifield
					? merrifield.labelRu
					: "Не хватает точек: Ar, Go, Me, ANS, PNS.",
			},
			{
				id: "merrifield_pfh_mm",
				label: "Задняя высота PFH",
				group: "merrifield",
				value: merrifield ? merrifield.pfhMm : null,
				unit: "мм",
				normText: `≈ ${MERRIFIELD_NORMS.pfhMmApprox} мм`,
				status: "unmeasured",
				requiresScale: true,
				hintRu: !scaleValid
					? "Задайте масштаб снимка в мм/пикс."
					: merrifield === null
						? "Не хватает точек: Ar, Go, Me, ANS, PNS."
						: undefined,
			},
			{
				id: "merrifield_afh_mm",
				label: "Передняя высота AFH",
				group: "merrifield",
				value: merrifield ? merrifield.afhMm : null,
				unit: "мм",
				normText: `≈ ${MERRIFIELD_NORMS.afhMmApprox} мм`,
				status: "unmeasured",
				requiresScale: true,
				hintRu: !scaleValid
					? "Задайте масштаб снимка в мм/пикс."
					: merrifield === null
						? "Не хватает точек: Ar, Go, Me, ANS, PNS."
						: undefined,
			},
		],
	};

	// 3. Jarabak extended linear & proportional analysis
	const jarabak = computeJarabakExtendedAnalysis(landmarks, scaleMmPerPixel);
	const jarabakGroup: ExtendedCephGroup = {
		id: "jarabak",
		titleRu: "Расширенный анализ Ярабака",
		rows: [
			{
				id: "jarabak_sar_argo_pct",
				label: "S–Ar / Ar–Go",
				group: "jarabak",
				value: jarabak.sArToArGoPercent,
				unit: "%",
				normText: formatNormMeanSdRu(
					JARABAK_NORMS.sArToArGoPercent.mean,
					JARABAK_NORMS.sArToArGoPercent.sd,
					"%",
				),
				status:
					jarabak.sArToArGoPercent !== null
						? toRowStatus(classifyNormStatus(jarabak.sArToArGoPercent, JARABAK_NORMS.sArToArGoPercent))
						: "unmeasured",
			},
			{
				id: "jarabak_gome_sn_pct",
				label: "Go–Me / S–N",
				group: "jarabak",
				value: jarabak.goMeToSnPercent,
				unit: "%",
				normText: formatNormMeanSdRu(
					JARABAK_NORMS.goMeToSnPercent.mean,
					JARABAK_NORMS.goMeToSnPercent.sd,
					"%",
				),
				status:
					jarabak.goMeToSnPercent !== null
						? toRowStatus(classifyNormStatus(jarabak.goMeToSnPercent, JARABAK_NORMS.goMeToSnPercent))
						: "unmeasured",
			},
			{
				id: "jarabak_y_axis_sn",
				label: "Ось роста Y (N–S–Gn)",
				group: "jarabak",
				value: jarabak.yAxisToSnDeg,
				unit: "°",
				normText: formatNormMeanSdRu(
					JARABAK_NORMS.yAxisToSnDeg.mean,
					JARABAK_NORMS.yAxisToSnDeg.sd,
					"°",
				),
				status:
					jarabak.yAxisToSnDeg !== null
						? toRowStatus(classifyNormStatus(jarabak.yAxisToSnDeg, JARABAK_NORMS.yAxisToSnDeg))
						: "unmeasured",
			},
			{
				id: "jarabak_sn_mm",
				label: "Основание черепа S–N",
				group: "jarabak",
				value: jarabak.snMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.snMm.mean, JARABAK_NORMS.snMm.sd, "мм"),
				status:
					jarabak.snMm !== null
						? toRowStatus(classifyNormStatus(jarabak.snMm, JARABAK_NORMS.snMm))
						: "unmeasured",
				requiresScale: true,
			},
			{
				id: "jarabak_sar_mm",
				label: "Заднее основание S–Ar",
				group: "jarabak",
				value: jarabak.sArMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.sArMm.mean, JARABAK_NORMS.sArMm.sd, "мм"),
				status:
					jarabak.sArMm !== null
						? toRowStatus(classifyNormStatus(jarabak.sArMm, JARABAK_NORMS.sArMm))
						: "unmeasured",
				requiresScale: true,
			},
			{
				id: "jarabak_argo_mm",
				label: "Высота ветви Ar–Go",
				group: "jarabak",
				value: jarabak.arGoMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.arGoMm.mean, JARABAK_NORMS.arGoMm.sd, "мм"),
				status:
					jarabak.arGoMm !== null
						? toRowStatus(classifyNormStatus(jarabak.arGoMm, JARABAK_NORMS.arGoMm))
						: "unmeasured",
				requiresScale: true,
			},
			{
				id: "jarabak_gome_mm",
				label: "Длина тела Go–Me",
				group: "jarabak",
				value: jarabak.goMeMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.goMeMm.mean, JARABAK_NORMS.goMeMm.sd, "мм"),
				status:
					jarabak.goMeMm !== null
						? toRowStatus(classifyNormStatus(jarabak.goMeMm, JARABAK_NORMS.goMeMm))
						: "unmeasured",
				requiresScale: true,
			},
			{
				id: "jarabak_sgo_mm",
				label: "Задняя высота лица S–Go",
				group: "jarabak",
				value: jarabak.sGoMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.sGoMaleMm.mean, JARABAK_NORMS.sGoMaleMm.sd, "мм"),
				status:
					jarabak.sGoMm !== null
						? toRowStatus(classifyNormStatus(jarabak.sGoMm, JARABAK_NORMS.sGoMaleMm))
						: "unmeasured",
				requiresScale: true,
				hintRu: "Ориентир по взрослой мужской базе",
			},
			{
				id: "jarabak_nme_mm",
				label: "Передняя высота лица N–Me",
				group: "jarabak",
				value: jarabak.nMeMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.nMeMaleMm.mean, JARABAK_NORMS.nMeMaleMm.sd, "мм"),
				status:
					jarabak.nMeMm !== null
						? toRowStatus(classifyNormStatus(jarabak.nMeMm, JARABAK_NORMS.nMeMaleMm))
						: "unmeasured",
				requiresScale: true,
				hintRu: "Ориентир по взрослой мужской базе",
			},
			{
				id: "jarabak_u1_npog_mm",
				label: "U1 к линии N–Pog",
				group: "jarabak",
				value: jarabak.u1ToNPogMm,
				unit: "мм",
				normText: formatNormMeanSdRu(JARABAK_NORMS.u1ToNPogMm.mean, JARABAK_NORMS.u1ToNPogMm.sd, "мм"),
				status:
					jarabak.u1ToNPogMm !== null
						? toRowStatus(classifyNormStatus(jarabak.u1ToNPogMm, JARABAK_NORMS.u1ToNPogMm))
						: "unmeasured",
				requiresScale: true,
			},
		],
	};

	// 4. Ricketts age-adjusted norms (never fabricates age)
	const sampleNorm = getRickettsAgeAdjustedNorm("facial_depth", patientAgeYears);
	const isAgeAdjusted = sampleNorm.isAgeAdjusted;
	const effectiveAgeYears = sampleNorm.effectiveAgeYears;
	const rawAgeValid =
		patientAgeYears !== undefined &&
		patientAgeYears !== null &&
		Number.isFinite(patientAgeYears) &&
		patientAgeYears >= 0;
	const ageLabelRu = isAgeAdjusted && effectiveAgeYears !== null
		? rawAgeValid && patientAgeYears > 18
			? "Возраст: 18+ (взрослая норма Риккетса)"
			: `Возраст пациента: ${formatAgeYearsRu(effectiveAgeYears)}`
		: "Возраст не указан — базовые нормы (8,5–9 лет)";

	const rickettsValues: Readonly<Record<RickettsAgeMetricId, number | null>> = {
		facial_depth: resolveMeasurementValue(baseAnalysis.measurements, "Downs-FA"),
		mandibular_plane: resolveMeasurementValue(baseAnalysis.measurements, "FMA"),
		convexity_a_npog: computeConvexityANPogMm(landmarks, scaleMmPerPixel),
		mandibular_arc: null,
		u6_to_ptv: null,
		anterior_cranial_base: null,
	};

	const distalMolarMd =
		options.u6Point && landmarks.U1t
			? computeOraxisMdLandmarkFromU6AndUit(options.u6Point, landmarks.U1t, scaleMmPerPixel)
			: null;

	const rickettsHints: Readonly<Record<RickettsAgeMetricId, string | undefined>> = {
		facial_depth: undefined,
		mandibular_plane: undefined,
		convexity_a_npog: !scaleValid ? "Задайте масштаб снимка в мм/пикс." : undefined,
		mandibular_arc: "Нужны доп. ориентиры: DC, Xi, Pm",
		u6_to_ptv: distalMolarMd
			? `Md рассчитана (${Math.round(distalMolarMd.point.x)}, ${Math.round(distalMolarMd.point.y)} пикс.). ${distalMolarMd.noteRu}`
			: "Нужны доп. ориентиры: U6, PTV",
		anterior_cranial_base: "Нужен доп. ориентир: CC",
	};

	const rickettsGroup: ExtendedCephGroup = {
		id: "ricketts_age",
		titleRu: "Возрастные нормы Риккетса",
		noteRu: ageLabelRu,
		rows: RICKETTS_METRIC_ORDER.map((metricId) => {
			const rule = RICKETTS_AGE_ADJUSTMENTS[metricId];
			const adjusted = getRickettsAgeAdjustedNorm(metricId, patientAgeYears);
			const value = rickettsValues[metricId];
			const unit = unitSuffix(adjusted.unit);
			const normRange: NormRange = {
				mean: adjusted.mean,
				sd: adjusted.sd,
				min: adjusted.min,
				max: adjusted.max,
				unit: adjusted.unit,
			};
			return {
				id: `ricketts_${metricId}`,
				label: rule.labelRu,
				group: "ricketts_age",
				value,
				unit,
				normText: formatNormMeanSdRu(adjusted.mean, adjusted.sd, unit),
				status: value !== null ? toRowStatus(classifyNormStatus(value, normRange)) : "unmeasured",
				requiresScale: metricId === "convexity_a_npog" || metricId === "u6_to_ptv" || metricId === "anterior_cranial_base",
				hintRu: rickettsHints[metricId],
			};
		}),
	};

	// 5. Additional soft-tissue & specialized landmarks (Holdaway, Legan–Burstone, ANS–Xi–Pm)
	const holdaway = computeHoldawayHAngle(
		landmarks,
		options.softTissueNPrime ? { nPrime: options.softTissueNPrime } : undefined,
	);
	const legan = computeLeganBurstoneSoftTissue({
		gPrime: options.glabellaPrime,
		sn: options.subnasale,
		pogPrime: landmarks.Pog_prime,
		scaleMmPerPixel,
	});
	const ansXiPm =
		options.ansXiPmDeg !== undefined && options.ansXiPmDeg !== null
			? evaluateRickettsAnsXiPm(options.ansXiPmDeg)
			: null;

	const holdawayStatus: ExtendedCephRowStatus =
		holdaway?.zone === "normal"
			? "normal"
			: holdaway?.zone === "retruded"
				? "low"
				: holdaway?.zone === "protruded"
					? "high"
					: "unmeasured";

	const additionalGroup: ExtendedCephGroup = {
		id: "additional",
		titleRu: "Мягкие ткани и доп. ориентиры",
		noteRu: "Показывают «—», пока на снимке не отмечены дополнительные кожные и скелетные точки.",
		rows: [
			{
				id: "holdaway_h_angle",
				label: "H-угол Holdaway (Ls–Pog' / N'–Pog')",
				group: "additional",
				value: holdaway ? holdaway.angleDeg : null,
				unit: "°",
				normText: formatNormMeanSdRu(HOLDAWAY_H_ANGLE_NORM.mean, HOLDAWAY_H_ANGLE_NORM.sd, "°"),
				status: holdawayStatus,
				hintRu: holdaway ? holdaway.labelRu : "Нужна мягкотканная точка N'",
			},
			{
				id: "legan_convexity",
				label: "Выпуклость профиля G'–Sn–Pog'",
				group: "additional",
				value: legan.facialConvexityDeg,
				unit: "°",
				normText: formatNormMeanSdRu(
					LEGAN_BURSTONE_NORMS.facialConvexityDeg.mean,
					LEGAN_BURSTONE_NORMS.facialConvexityDeg.sd,
					"°",
				),
				status: toRowStatus(legan.facialConvexityStatus),
				hintRu: legan.facialConvexityDeg === null ? "Нужны точки G', Sn, Pog'" : undefined,
			},
			{
				id: "legan_maxilla_sn",
				label: "Положение ВЧ G'–Sn",
				group: "additional",
				value: legan.maxillaGPrimeSnMm,
				unit: "мм",
				normText: formatNormMeanSdRu(
					LEGAN_BURSTONE_NORMS.maxillaGPrimeSnMm.mean,
					LEGAN_BURSTONE_NORMS.maxillaGPrimeSnMm.sd,
					"мм",
				),
				status: toRowStatus(legan.maxillaStatus),
				requiresScale: true,
				hintRu: !scaleValid
					? "Задайте масштаб снимка в мм/пикс."
					: legan.maxillaGPrimeSnMm === null
						? "Нужны точки G', Sn"
						: undefined,
			},
			{
				id: "legan_mandible_pog",
				label: "Положение НЧ G'–Pog'",
				group: "additional",
				value: legan.mandibleGPrimePogPrimeMm,
				unit: "мм",
				normText: formatNormMeanSdRu(
					LEGAN_BURSTONE_NORMS.mandibleGPrimePogPrimeMm.mean,
					LEGAN_BURSTONE_NORMS.mandibleGPrimePogPrimeMm.sd,
					"мм",
				),
				status: toRowStatus(legan.mandibleStatus),
				requiresScale: true,
				hintRu: !scaleValid
					? "Задайте масштаб снимка в мм/пикс."
					: legan.mandibleGPrimePogPrimeMm === null
						? "Нужны точки G', Pog'"
						: undefined,
			},
			{
				id: "ricketts_ans_xi_pm",
				label: "Нижняя высота ANS–Xi–Pm",
				group: "additional",
				value: ansXiPm ? ansXiPm.angleDeg : null,
				unit: "°",
				normText: formatNormMeanSdRu(
					RICKETTS_LOWER_FACIAL_HEIGHT_NORM.mean,
					RICKETTS_LOWER_FACIAL_HEIGHT_NORM.sd,
					"°",
				),
				status: ansXiPm ? toRowStatus(ansXiPm.status) : "unmeasured",
				hintRu: ansXiPm ? ansXiPm.labelRu : "Нужны ориентиры Xi и Pm",
			},
		],
	};

	return {
		primaryGroups: [slavicekGroup, merrifieldGroup, jarabakGroup, rickettsGroup],
		additionalGroup,
		scaleValid,
		effectiveAgeYears,
		isAgeAdjusted,
		ageLabelRu,
	};
}
