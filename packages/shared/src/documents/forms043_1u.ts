import { z } from "zod";

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ФОРМА № 043-1/у — МЕДИЦИНСКАЯ КАРТА ОРТОДОНТИЧЕСКОГО ПАЦИЕНТА
 * Приказ Минздрава РФ / Стандарты оказания ортодонтической помощи
 * ═══════════════════════════════════════════════════════════════════════════
 */

/** Тип лица по антропометрии */
export const facialMorphologicalTypeSchema = z.enum([
	"leptoprosopic", // Лептопрозоп (узкое / длинное лицо)
	"mesoprosopic", // Мезопрозоп (среднее / пропорциональное лицо)
	"euryprosopic", // Эурипрозоп (широкое / низкое лицо)
]);
export type FacialMorphologicalType = z.infer<typeof facialMorphologicalTypeSchema>;

export const facialMorphologicalTypeLabels: Record<FacialMorphologicalType, string> = {
	leptoprosopic: "Лептопрозоп (долихофациальный / узкий тип лица)",
	mesoprosopic: "Мезопрозоп (мезофациальный / гармоничный тип лица)",
	euryprosopic: "Эурипрозоп (брахифациальный / широкий тип лица)",
};

/** Профиль лица */
export const facialProfileTypeSchema = z.enum([
	"straight", // Прямой
	"convex", // Выпуклый (прогнатия в/ч или ретрогнатия н/ч, сагиттальный II класс)
	"concave", // Вогнутый (прогнатия н/ч или ретрогнатия в/ч, сагиттальный III класс)
]);
export type FacialProfileType = z.infer<typeof facialProfileTypeSchema>;

/** Антропометрия и фотометрия лица */
export const facialAnthropometrySchema = z.object({
	facialType: facialMorphologicalTypeSchema.nullable().default(null),
	profileType: facialProfileTypeSchema.nullable().default(null),
	facialSymmetry: z.enum(["symmetric", "chin_deviation_left", "chin_deviation_right"]).nullable().default(null),
	chinDeviationMm: z.number().min(0).max(30).nullable().default(null),
	nasolabialAngleDegrees: z.number().min(50).max(150).nullable().default(null), // Норма 90-110°
	mentolabialSulcus: z.enum(["normal", "deep_pronounced", "smoothed"]).nullable().default(null),
	lipCompetenceAtRest: z.enum(["competent_closed", "incompetent_open", "closed_with_strain"]).nullable().default(null),
	incisalDisplayAtSmileMm: z.number().min(-5).max(15).nullable().default(null), // Экспозиция резцов при улыбке (норма 2-4 мм)
	gummySmileMm: z.number().min(0).max(15).nullable().default(null), // Десневая улыбка (>2 мм)
	photoProtocolCompleted: z.boolean().default(false), // Фотометрия (анфас, улыбка, профиль 90°, 45°, внутриротовые)
}).strict();
export type FacialAnthropometry = z.infer<typeof facialAnthropometrySchema>;
export type FacialAnthropometryInput = z.input<typeof facialAnthropometrySchema>;

const EMPTY_FACIAL_ANTHROPOMETRY: FacialAnthropometry = {
	facialType: null,
	profileType: null,
	facialSymmetry: null,
	chinDeviationMm: null,
	nasolabialAngleDegrees: null,
	mentolabialSulcus: null,
	lipCompetenceAtRest: null,
	incisalDisplayAtSmileMm: null,
	gummySmileMm: null,
	photoProtocolCompleted: false,
};

/** Цефалометрия ТРГ (Телерентгенография черепа в боковой проекции) */
export const cephalometricTrgAnalysisSchema = z.object({
	snaAngle: z.number().min(60).max(110).nullable().default(null), // Норма 82° ± 2° (положение верхней челюсти)
	snbAngle: z.number().min(60).max(110).nullable().default(null), // Норма 80° ± 2° (положение нижней челюсти)
	anbAngle: z.number().min(-15).max(25).nullable().default(null), // Норма 2° ± 1° (сагиттальная межчелюстная разница)
	witsAppraisalMm: z.number().min(-20).max(20).nullable().default(null), // Число Витса (норма -1..0 мм)
	fmaAngle: z.number().min(10).max(50).nullable().default(null), // Плоскость нижней челюсти к Франкфурту (25° ± 3°)
	snGoGnAngle: z.number().min(15).max(60).nullable().default(null), // Норма 32° ± 3° (вертикальный тип роста)
	upperIncisorToNaAngle: z.number().min(5).max(50).nullable().default(null), // 1-NA наклон верхних резцов (22°)
	upperIncisorToNaMm: z.number().min(-10).max(20).nullable().default(null), // 1-NA положение верхних резцов (4 мм)
	lowerIncisorToNbAngle: z.number().min(5).max(50).nullable().default(null), // 1-NB наклон нижних резцов (25°)
	lowerIncisorToNbMm: z.number().min(-10).max(20).nullable().default(null), // 1-NB положение нижних резцов (4 мм)
	interincisalAngle: z.number().min(90).max(170).nullable().default(null), // Межрезцовый угол (130° ± 5°)
	growthPattern: z.enum(["normodivergent", "hyperdivergent_vertical", "hypodivergent_horizontal"]).nullable().default(null),
	skeletalClass: z.enum(["class_1", "class_2_sub_1", "class_2_sub_2", "class_3"]).nullable().default(null),
}).strict();
export type CephalometricTrgAnalysis = z.infer<typeof cephalometricTrgAnalysisSchema>;
export type CephalometricTrgAnalysisInput = z.input<typeof cephalometricTrgAnalysisSchema>;

const EMPTY_CEPHALOMETRIC_TRG_ANALYSIS: CephalometricTrgAnalysis = {
	snaAngle: null,
	snbAngle: null,
	anbAngle: null,
	witsAppraisalMm: null,
	fmaAngle: null,
	snGoGnAngle: null,
	upperIncisorToNaAngle: null,
	upperIncisorToNaMm: null,
	lowerIncisorToNbAngle: null,
	lowerIncisorToNbMm: null,
	interincisalAngle: null,
	growthPattern: null,
	skeletalClass: null,
};

function isPositiveFinite(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Расчет индекса Тона (Tonn index) */
export interface TonnIndexResult {
	sumUpperIncisorsMm: number; // SI = 11 + 12 + 21 + 22
	sumLowerIncisorsMm: number; // Si = 31 + 32 + 41 + 42
	tonnRatio: number; // SI / Si
	ratio: number;
	isDeciduous: boolean;
	normRatio: number; // 1.33 для постоянных, 1.30 для временных
	normReference: number;
	discrepancyType: "normal" | "upper_macrodontia" | "lower_macrodontia" | "insufficient_data";
	interpretation: string;
	deviationInterpretation: string;
}

export function calculateTonnIndex(
	upperIncisors: [number, number, number, number] | number,
	lowerIncisors: [number, number, number, number] | number,
	isDeciduous = false,
): TonnIndexResult {
	const upperValid = typeof upperIncisors === "number"
		? isPositiveFinite(upperIncisors)
		: upperIncisors.length === 4 && upperIncisors.every(isPositiveFinite);
	const lowerValid = typeof lowerIncisors === "number"
		? isPositiveFinite(lowerIncisors)
		: lowerIncisors.length === 4 && lowerIncisors.every(isPositiveFinite);

	const sumUpper = upperValid
		? typeof upperIncisors === "number"
			? upperIncisors
			: upperIncisors.reduce((a, b) => a + b, 0)
		: 0;
	const sumLower = lowerValid
		? typeof lowerIncisors === "number"
			? lowerIncisors
			: lowerIncisors.reduce((a, b) => a + b, 0)
		: 0;

	const norm = isDeciduous ? 1.30 : 1.33;

	if (!upperValid || !lowerValid || sumUpper <= 0 || sumLower <= 0) {
		const insufficientMsg = "Недостаточно данных для расчёта индекса Тона — укажите ширину верхних и нижних резцов (> 0 мм).";
		return {
			sumUpperIncisorsMm: Number(sumUpper.toFixed(1)),
			sumLowerIncisorsMm: Number(sumLower.toFixed(1)),
			tonnRatio: 0,
			ratio: 0,
			isDeciduous,
			normRatio: norm,
			normReference: norm,
			discrepancyType: "insufficient_data",
			interpretation: insufficientMsg,
			deviationInterpretation: insufficientMsg,
		};
	}

	const ratio = Number((sumUpper / sumLower).toFixed(2));

	let discrepancyType: TonnIndexResult["discrepancyType"] = "normal";
	let interpretation = "Пропорциональное соотношение размеров коронок верхних и нижних резцов (норма).";
	if (ratio > norm + 0.02) {
		discrepancyType = "upper_macrodontia";
		interpretation = `Относительная макродентия верхних резцов или микродентия нижних (индекс ${ratio} > нормы ${norm}).`;
	} else if (ratio < norm - 0.02) {
		discrepancyType = "lower_macrodontia";
		interpretation = `Относительная макродентия нижних резцов или микродентия верхних (индекс ${ratio} < нормы ${norm}).`;
	}

	return {
		sumUpperIncisorsMm: Number(sumUpper.toFixed(1)),
		sumLowerIncisorsMm: Number(sumLower.toFixed(1)),
		tonnRatio: ratio,
		ratio,
		isDeciduous,
		normRatio: norm,
		normReference: norm,
		discrepancyType,
		interpretation,
		deviationInterpretation: interpretation,
	};
}

/** Расчет индекса Пона (Pont index) */
export interface PontIndexResult {
	sumUpperIncisorsMm: number; // SI
	calculatedPremolarWidthMm: number; // SI * 100 / 80
	calculatedMolarWidthMm: number; // SI * 100 / 64
	measuredPremolarWidthMm: number;
	measuredMolarWidthMm: number;
	premolarDiscrepancyMm: number; // measured - calculated (отрицательный = сужение)
	molarDiscrepancyMm: number;
	premolars: {
		expectedWidthMm: number;
		actualWidthMm: number;
		discrepancyMm: number;
		status: "narrowed" | "widened" | "normal" | "insufficient_data";
	};
	molars: {
		expectedWidthMm: number;
		actualWidthMm: number;
		discrepancyMm: number;
		status: "narrowed" | "widened" | "normal" | "insufficient_data";
	};
	interpretation: string;
}

export function calculatePontIndex(
	sumUpperIncisorsMm: number,
	measuredPremolarWidthMm: number,
	measuredMolarWidthMm: number,
): PontIndexResult {
	const hasIncisors = isPositiveFinite(sumUpperIncisorsMm);
	const hasPremolar = isPositiveFinite(measuredPremolarWidthMm);
	const hasMolar = isPositiveFinite(measuredMolarWidthMm);

	const safeSumUpper = hasIncisors ? Number(sumUpperIncisorsMm.toFixed(1)) : 0;
	const safePremolar = hasPremolar ? Number(measuredPremolarWidthMm.toFixed(1)) : 0;
	const safeMolar = hasMolar ? Number(measuredMolarWidthMm.toFixed(1)) : 0;

	if (!hasIncisors) {
		return {
			sumUpperIncisorsMm: 0,
			calculatedPremolarWidthMm: 0,
			calculatedMolarWidthMm: 0,
			measuredPremolarWidthMm: safePremolar,
			measuredMolarWidthMm: safeMolar,
			premolarDiscrepancyMm: 0,
			molarDiscrepancyMm: 0,
			premolars: {
				expectedWidthMm: 0,
				actualWidthMm: safePremolar,
				discrepancyMm: 0,
				status: "insufficient_data",
			},
			molars: {
				expectedWidthMm: 0,
				actualWidthMm: safeMolar,
				discrepancyMm: 0,
				status: "insufficient_data",
			},
			interpretation: "Недостаточно данных для расчёта индекса Пона — укажите сумму 4 верхних резцов (> 0 мм).",
		};
	}

	const calcPremolar = Number(((sumUpperIncisorsMm * 100) / 80).toFixed(1));
	const calcMolar = Number(((sumUpperIncisorsMm * 100) / 64).toFixed(1));

	const diffP = hasPremolar ? Number((measuredPremolarWidthMm - calcPremolar).toFixed(1)) : 0;
	const diffM = hasMolar ? Number((measuredMolarWidthMm - calcMolar).toFixed(1)) : 0;

	const pStatus: PontIndexResult["premolars"]["status"] = !hasPremolar
		? "insufficient_data"
		: diffP < -0.5
			? "narrowed"
			: diffP > 0.5
				? "widened"
				: "normal";
	const mStatus: PontIndexResult["molars"]["status"] = !hasMolar
		? "insufficient_data"
		: diffM < -0.5
			? "narrowed"
			: diffM > 0.5
				? "widened"
				: "normal";

	const pDesc = !hasPremolar
		? "премоляры не измерены"
		: diffP < -0.5
			? `сужение в области премоляров на ${Math.abs(diffP)} мм`
			: diffP > 0.5
				? `расширение в премолярах на ${diffP} мм`
				: "норма в премолярах";
	const mDesc = !hasMolar
		? "моляры не измерены"
		: diffM < -0.5
			? `сужение в области моляров на ${Math.abs(diffM)} мм`
			: diffM > 0.5
				? `расширение в молярах на ${diffM} мм`
				: "норма в молярах";

	const interpretation = !hasPremolar && !hasMolar
		? "Недостаточно данных для оценки по Пону — укажите фактическую ширину в области премоляров и моляров (> 0 мм)."
		: `Индекс Пона: ${pDesc}, ${mDesc}.`;

	return {
		sumUpperIncisorsMm: safeSumUpper,
		calculatedPremolarWidthMm: calcPremolar,
		calculatedMolarWidthMm: calcMolar,
		measuredPremolarWidthMm: safePremolar,
		measuredMolarWidthMm: safeMolar,
		premolarDiscrepancyMm: diffP,
		molarDiscrepancyMm: diffM,
		premolars: {
			expectedWidthMm: calcPremolar,
			actualWidthMm: safePremolar,
			discrepancyMm: diffP,
			status: pStatus,
		},
		molars: {
			expectedWidthMm: calcMolar,
			actualWidthMm: safeMolar,
			discrepancyMm: diffM,
			status: mStatus,
		},
		interpretation,
	};
}

export const BOLTON_NORMS = {
	anteriorRatioPercent: 77.2,
	anteriorTolerancePercent: 1.6,
	overallRatioPercent: 91.3,
	overallTolerancePercent: 1.9,
} as const;

/** Расчет индекса Болтона (Bolton index) */
export interface BoltonIndexResult {
	sumUpper6Mm: number; // 13-23
	sumLower6Mm: number; // 33-43
	anteriorCalculated: boolean;
	anteriorRatio: number; // (sumLower6 / sumUpper6) * 100% (норма 77.2%)
	anteriorRatioPercent: number;
	anteriorDiscrepancyInterpretation: string;
	sumUpper12Mm: number; // 16-26
	sumLower12Mm: number; // 36-46
	overallCalculated: boolean;
	overallRatio: number; // (sumLower12 / sumUpper12) * 100% (норма 91.3%)
	overallRatioPercent: number;
	overallDiscrepancyMm: number;
	overallDiscrepancyInterpretation: string;
}

export function calculateBoltonIndex(
	upperInput: number[] | number, // массив 12 ширины или sumUpper6
	lowerInput: number[] | number, // массив 12 ширины или sumLower6
	overallUpperSum?: number,
	overallLowerSum?: number,
): BoltonIndexResult {
	let upper6 = 0;
	let lower6 = 0;
	let upper12 = 0;
	let lower12 = 0;

	if (typeof upperInput === "number" && typeof lowerInput === "number") {
		upper6 = isPositiveFinite(upperInput) ? upperInput : 0;
		lower6 = isPositiveFinite(lowerInput) ? lowerInput : 0;
		upper12 = isPositiveFinite(overallUpperSum) ? overallUpperSum : 0;
		lower12 = isPositiveFinite(overallLowerSum) ? overallLowerSum : 0;
	} else if (Array.isArray(upperInput) && Array.isArray(lowerInput)) {
		const upperAnt = upperInput.slice(3, 9);
		const lowerAnt = lowerInput.slice(3, 9);
		if (upperAnt.length === 6 && upperAnt.every(isPositiveFinite) && lowerAnt.length === 6 && lowerAnt.every(isPositiveFinite)) {
			upper6 = upperAnt.reduce((a, b) => a + b, 0);
			lower6 = lowerAnt.reduce((a, b) => a + b, 0);
		}
		if (upperInput.length >= 12 && upperInput.slice(0, 12).every(isPositiveFinite) && lowerInput.length >= 12 && lowerInput.slice(0, 12).every(isPositiveFinite)) {
			upper12 = upperInput.slice(0, 12).reduce((a, b) => a + b, 0);
			lower12 = lowerInput.slice(0, 12).reduce((a, b) => a + b, 0);
		}
	}

	const anteriorCalculated = upper6 > 0 && lower6 > 0;
	const overallCalculated = upper12 > 0 && lower12 > 0;

	const antRatio = anteriorCalculated ? Number(((lower6 / upper6) * 100).toFixed(1)) : 0;
	const overRatio = overallCalculated ? Number(((lower12 / upper12) * 100).toFixed(1)) : 0;
	const overDiscrepancy = overallCalculated
		? Number((lower12 - (upper12 * BOLTON_NORMS.overallRatioPercent) / 100).toFixed(1))
		: 0;

	let antDesc = "Недостаточно данных для расчёта переднего индекса Болтона (6 передних зубов).";
	if (anteriorCalculated) {
		antDesc = `Переднее соотношение Болтона гармонично (норма ${BOLTON_NORMS.anteriorRatioPercent}% ± ${BOLTON_NORMS.anteriorTolerancePercent}%).`;
		if (antRatio > BOLTON_NORMS.anteriorRatioPercent + BOLTON_NORMS.anteriorTolerancePercent) {
			const excessLower = Number(
				(lower6 - (upper6 * BOLTON_NORMS.anteriorRatioPercent) / 100).toFixed(1),
			);
			antDesc = `Избыток ткани нижних резцов/клыков: ${antRatio}% (избыток ~${excessLower} мм).`;
		} else if (antRatio < BOLTON_NORMS.anteriorRatioPercent - BOLTON_NORMS.anteriorTolerancePercent) {
			const excessUpper = Number(
				(upper6 - (lower6 * 100) / BOLTON_NORMS.anteriorRatioPercent).toFixed(1),
			);
			antDesc = `Избыток ткани верхних резцов/клыков: ${antRatio}% (избыток ~${excessUpper} мм).`;
		}
	}

	let overDesc = "Недостаточно данных для расчёта полного индекса Болтона (12 зубов).";
	if (overallCalculated) {
		overDesc = `Полное соотношение Болтона гармонично (норма ${BOLTON_NORMS.overallRatioPercent}% ± ${BOLTON_NORMS.overallTolerancePercent}%).`;
		if (overRatio > BOLTON_NORMS.overallRatioPercent + BOLTON_NORMS.overallTolerancePercent) {
			overDesc = `Избыток нижнего зубного ряда: ${overRatio}% (> нормы ${BOLTON_NORMS.overallRatioPercent}%).`;
		} else if (overRatio < BOLTON_NORMS.overallRatioPercent - BOLTON_NORMS.overallTolerancePercent) {
			overDesc = `Избыток верхнего зубного ряда: ${overRatio}% (< нормы ${BOLTON_NORMS.overallRatioPercent}%).`;
		}
	}

	return {
		sumUpper6Mm: Number(upper6.toFixed(1)),
		sumLower6Mm: Number(lower6.toFixed(1)),
		anteriorCalculated,
		anteriorRatio: antRatio,
		anteriorRatioPercent: antRatio,
		anteriorDiscrepancyInterpretation: antDesc,
		sumUpper12Mm: Number(upper12.toFixed(1)),
		sumLower12Mm: Number(lower12.toFixed(1)),
		overallCalculated,
		overallRatio: overRatio,
		overallRatioPercent: overRatio,
		overallDiscrepancyMm: overDiscrepancy,
		overallDiscrepancyInterpretation: overDesc,
	};
}

/** Расчет индекса Снагиной (Snagina index) */
export interface SnaginaIndexResult {
	jaw: "maxilla" | "mandible";
	sumIncisorsMm: number; // Сумма мезиодистальных диаметров 4 постоянных резцов
	apicalBaseWidthMm: number; // Ширина апикального базиса челюсти
	ratioPercent: number; // (sumIncisors / apicalBaseWidth) * 100%
	normPercent: number; // Норма: 61.4% для ВЧ, 63.8% для НЧ
	discrepancyType: "normal" | "narrowed_base" | "widened_base" | "insufficient_data";
	interpretation: string;
}

export function calculateSnaginaIndex(
	sumIncisorsMm: number,
	apicalBaseWidthMm: number,
	jaw: "maxilla" | "mandible" = "maxilla",
): SnaginaIndexResult {
	const norm = jaw === "maxilla" ? 61.4 : 63.8;
	const jawLabel = jaw === "maxilla" ? "ВЧ" : "НЧ";
	const hasIncisors = isPositiveFinite(sumIncisorsMm);
	const hasApicalBase = isPositiveFinite(apicalBaseWidthMm);

	if (!hasIncisors || !hasApicalBase) {
		return {
			jaw,
			sumIncisorsMm: hasIncisors ? Number(sumIncisorsMm.toFixed(1)) : 0,
			apicalBaseWidthMm: hasApicalBase ? Number(apicalBaseWidthMm.toFixed(1)) : 0,
			ratioPercent: 0,
			normPercent: norm,
			discrepancyType: "insufficient_data",
			interpretation: `Индекс Снагиной (${jawLabel}): недостаточно данных — укажите сумму 4 резцов и ширину апикального базиса (> 0 мм).`,
		};
	}

	const ratio = Number(((sumIncisorsMm / apicalBaseWidthMm) * 100).toFixed(1));

	let discrepancyType: SnaginaIndexResult["discrepancyType"] = "normal";
	let interpretation = `Индекс Снагиной (${jawLabel}): ${ratio}% — норма (норма ${norm}%). Апикальный базис гармоничен размерам резцов.`;

	if (ratio > norm + 1.5) {
		discrepancyType = "narrowed_base";
		interpretation = `Индекс Снагиной (${jawLabel}): ${ratio}% > нормы ${norm}%. Сужение апикального базиса (дефицит базиса по отношению к ширине резцов).`;
	} else if (ratio < norm - 1.5) {
		discrepancyType = "widened_base";
		interpretation = `Индекс Снагиной (${jawLabel}): ${ratio}% < нормы ${norm}%. Расширение апикального базиса челюсти.`;
	}

	return {
		jaw,
		sumIncisorsMm: Number(sumIncisorsMm.toFixed(1)),
		apicalBaseWidthMm: Number(apicalBaseWidthMm.toFixed(1)),
		ratioPercent: ratio,
		normPercent: norm,
		discrepancyType,
		interpretation,
	};
}

/** План ортодонтического аппаратурного лечения */
export const orthodonticAppliancePlanSchema = z.object({
	applianceType: z.enum([
		"metal_braces_standard", // Металлическая лигатурная брекет-система
		"metal_braces_self_ligating", // Металлическая самолигирующая (паз .022 / .018, пропись Roth / MBT / Damon)
		"ceramic_braces_aesthetic", // Эстетическая керамическая / сапфировая брекет-система
		"lingual_braces", // Лингвальная брекет-система (язычная пропись)
		"clear_aligners", // Элайнеры прозрачные (серия кап с аттачментами)
		"rapid_palatal_expander_haas", // Аппарат Хааса / Марко Роса (несъемный нёбный расширитель)
		"functional_twin_block", // Функциональный двучелюстной аппарат Твин-Блок
		"plate_removable_orthodontic", // Пластиночный съемный аппарат с винтом Бертони
		"skeletal_anchorage_miniscrews", // Микроимпланты / скелетный анкораж
	]).nullable().default(null),
	alignerStepsCount: z.number().int().min(0).max(120).nullable().default(null),
	extractionPlan: z.enum(["non_extraction", "premolars_extraction", "wisdom_teeth_extraction", "asymmetric_extraction"]).nullable().default(null),
	treatmentStages: z.array(z.string().trim().min(1).max(500)).default([]),
	estimatedDurationMonths: z.number().int().min(1).max(48).nullable().default(null),
	retentionProtocol: z.string().trim().max(1000).default(""),
}).strict();
export type OrthodonticAppliancePlan = z.infer<typeof orthodonticAppliancePlanSchema>;
export type OrthodonticAppliancePlanInput = z.input<typeof orthodonticAppliancePlanSchema>;

const EMPTY_ORTHODONTIC_APPLIANCE_PLAN: OrthodonticAppliancePlan = {
	applianceType: null,
	alignerStepsCount: null,
	extractionPlan: null,
	treatmentStages: [],
	estimatedDurationMonths: null,
	retentionProtocol: "",
};

/** Полный структурированный Payload формы ортодонтической карты */
export const orthodonticCard043_1uPayloadSchema = z.object({
	formNumber: z.enum(["043-1/у", "ortho_card"]),
	// Реквизиты медорганизации
	clinicLegalName: z.string().trim().max(240).default(""),
	clinicAddress: z.string().trim().max(240).nullable().optional(),
	clinicOgrn: z.string().trim().max(32).nullable().optional(),
	clinicInn: z.string().trim().max(16).nullable().optional(),
	clinicLicenseNumber: z.string().trim().max(64).nullable().optional(),
	clinicLicenseDate: z.string().trim().max(32).nullable().optional(),
	clinicLicenseIssuer: z.string().trim().max(240).nullable().optional(),
	// Данные пациента
	medicalCardNumber: z.string().trim().max(64).default(""),
	cardOpenedDate: z.string().trim().min(10).max(32),
	patientFullName: z.string().trim().min(1).max(160),
	patientBirthDate: z.string().trim().max(32).default(""),
	patientSex: z.enum(["male", "female"]).nullable().default(null),
	patientPhone: z.string().trim().max(64).nullable().optional(),
	patientAddress: z.string().trim().max(240).nullable().optional(),
	legalRepresentativeFullName: z.string().trim().max(160).nullable().optional(),
	// Врач-ортодонт
	orthodontistFullName: z.string().trim().min(1).max(160),
	// Клинический диагноз
	orthodonticDiagnosis: z.string().trim().max(2000).default(""),
	icd10DiagnosisCode: z.string().trim().max(32).default(""),
	angleMolarClassRight: z.enum(["class_1", "class_2_sub_1", "class_2_sub_2", "class_3"]).nullable().default(null),
	angleMolarClassLeft: z.enum(["class_1", "class_2_sub_1", "class_2_sub_2", "class_3"]).nullable().default(null),
	angleCanineClassRight: z.enum(["class_1", "class_2", "class_3"]).nullable().default(null),
	angleCanineClassLeft: z.enum(["class_1", "class_2", "class_3"]).nullable().default(null),
	// Антропометрия и фотометрия лица
	anthropometry: facialAnthropometrySchema.default(EMPTY_FACIAL_ANTHROPOMETRY),
	// Цефалометрия ТРГ
	cephalometry: cephalometricTrgAnalysisSchema.default(EMPTY_CEPHALOMETRIC_TRG_ANALYSIS),
	// Расчет ортодонтических индексов
	tonnIndexNotes: z.string().trim().max(1000).default(""),
	pontIndexNotes: z.string().trim().max(1000).default(""),
	boltonIndexNotes: z.string().trim().max(1000).default(""),
	korkhausIndexNotes: z.string().trim().max(1000).default(""),
	// План аппаратурного лечения
	appliancePlan: orthodonticAppliancePlanSchema.default(EMPTY_ORTHODONTIC_APPLIANCE_PLAN),
}).strict();
export type OrthodonticCard043_1uPayload = z.infer<typeof orthodonticCard043_1uPayloadSchema>;
export type OrthodonticCard043_1uPayloadInput = z.input<typeof orthodonticCard043_1uPayloadSchema>;
