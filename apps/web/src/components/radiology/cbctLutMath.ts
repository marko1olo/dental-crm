import { emitClinicEvent } from "../../lib/clinicEventBus";
import { clientLogger } from "../../services/logging/clientLogger";
/**
 * DENTE CRM — CBCT 16-Bit Look-Up Table (LUT) & HU Windowing Engine
 * Standards: DICOM Part 3 PS 3.3 (C.11.2.1.2 VOI LUT Windowing)
 * Extracted from cbctMprMath.ts according to Mandate 8b.
 */


/**
 * Generates a precomputed 65536-entry Uint8Array Look-Up Table (LUT) mapping signed 16-bit
 * HU values (-32768..+32767) to 8-bit grayscale intensities [0..255].
 *
 * Direct index mapping: `lutIndex = (hu + 32768) & 0xffff`.
 *
 * Supports:
 * - Sub-millisecond window width / window level contrast calculations.
 * - Negative / Inverted X-ray LUT (White Paper mode) via `invert = true`.
 * - Anti-blinding dark background: Air voxels (HU < -600) remain deep dark (#090d16 -> 10) on inversion.
 * - Non-linear gamma VOI transfer curve via `gamma`.
 */
export interface CbctContrastPreset {
	readonly id: string;
	readonly nameRu: string;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly peakEnamel: number;
	readonly airCutoffHU: number;
	readonly description: string;
}

export const CBCT_CONTRAST_PRESETS: readonly CbctContrastPreset[] = [
	{
		id: "preset_1_soft",
		nameRu: "Preset 1 — Мягкий обзорный (Broad/Soft)",
		windowWidth: 3200,
		windowLevel: 600,
		peakEnamel: 195,
		airCutoffHU: -500,
		description: "W: 3200, L: 600, пик эмали ~195 (широкий диапазон, мягкая эмаль, видна вся градация каналов)",
	},
	{
		id: "preset_2_standard",
		nameRu: "Preset 2 — Канонический стандарт",
		windowWidth: 4025,
		windowLevel: 525,
		peakEnamel: 215,
		airCutoffHU: -500,
		description: "W: 4025, L: 525, пик эмали ~215 (канонический стандарт пользователя: W:4025, L:525, Gamma:1.50, Air:-500)",
	},
	{
		id: "preset_3_endo",
		nameRu: "Preset 3 — Трабекулярный / Эндо",
		windowWidth: 2600,
		windowLevel: 850,
		peakEnamel: 185,
		airCutoffHU: -500,
		description: "W: 2600, L: 850, пик эмали ~185 (фокус на губчатой кости и апексах, зубы темнее, каналы как на ладони)",
	},
	{
		id: "preset_4_hard_bone",
		nameRu: "Preset 4 — Высококонтрастный костный",
		windowWidth: 1400,
		windowLevel: 550,
		peakEnamel: 230,
		airCutoffHU: -500,
		description: "W: 1400, L: 550, пик эмали ~230 (резкая кортикальная пластинка, выразительный рельеф)",
	},
	{
		id: "preset_5_wide_dynamic",
		nameRu: "Preset 5 — Плотный динамический",
		windowWidth: 4000,
		windowLevel: 1000,
		peakEnamel: 200,
		airCutoffHU: -500,
		description: "W: 4000, L: 1000, пик эмали ~200 (расширенная динамика под имплантаты и металл, 0 ореолов)",
	},
] as const;

export interface ClinicalRadiologyPreset {
	readonly id: string;
	readonly label: string;
	readonly shortLabel: string;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly slabThicknessMm: number;
	readonly slabMode: "single" | "average" | "mip";
	readonly panoThicknessMm: number;
	readonly panoProjectionMode: "film_opg" | "ray_sum" | "average" | "single" | "mip";
	readonly descriptionRu: string;
	readonly testId: string;
}

export const CLINICAL_RADIOLOGY_PRESETS: readonly ClinicalRadiologyPreset[] = [
	{
		id: "full_range",
		label: "Весь диапазон",
		shortLabel: "Полный",
		windowWidth: 4000,
		windowLevel: 1000,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 6.5,
		panoProjectionMode: "film_opg",
		descriptionRu: "Полный диапазон плотностей от воздуха до плотной эмали (-1000..+3000 HU)",
		testId: "cbct-preset-full-range",
	},
	{
		id: "teeth",
		label: "Зубы",
		shortLabel: "Зубы",
		windowWidth: 2600,
		windowLevel: 720,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 6.5,
		panoProjectionMode: "film_opg",
		descriptionRu: "Сбалансированный контраст эмали, дентина, пульпы и корней зубов",
		testId: "cbct-preset-teeth",
	},
	{
		id: "bone",
		label: "Кость",
		shortLabel: "Кость",
		windowWidth: 2000,
		windowLevel: 550,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 6.5,
		panoProjectionMode: "film_opg",
		descriptionRu: "Резкая кортикальная пластинка и трабекулы губчатой кости альвеолярного гребня",
		testId: "cbct-preset-bone",
	},
	{
		id: "endo",
		label: "Эндо",
		shortLabel: "Эндо",
		windowWidth: 1600,
		windowLevel: 650,
		slabThicknessMm: 0.0,
		slabMode: "single",
		panoThicknessMm: 4.0,
		panoProjectionMode: "film_opg",
		descriptionRu: "Высококонтрастная детализация корневых каналов, щели периодонта и апексов",
		testId: "cbct-preset-endo",
	},
	{
		id: "sinus",
		label: "Пазухи",
		shortLabel: "Пазухи",
		windowWidth: 1400,
		windowLevel: -200,
		slabThicknessMm: 1.0,
		slabMode: "average",
		panoThicknessMm: 6.5,
		panoProjectionMode: "average",
		descriptionRu: "Воздушность гайморовых пазух, утолщение слизистой и проходимость соустий",
		testId: "cbct-preset-sinus",
	},
	{
		id: "soft",
		label: "Мягкие",
		shortLabel: "Мягкие",
		windowWidth: 550,
		windowLevel: 60,
		slabThicknessMm: 2.0,
		slabMode: "average",
		panoThicknessMm: 6.5,
		panoProjectionMode: "average",
		descriptionRu: "Мягкие ткани и профиль слизистой",
		testId: "cbct-preset-soft",
	},
	{
		id: "metal",
		label: "Металл",
		shortLabel: "Металл",
		windowWidth: 2500,
		windowLevel: 2750,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 6.5,
		panoProjectionMode: "film_opg",
		descriptionRu: "Имплантаты, коронки и штифты без засвета (+1500..+4000 HU)",
		testId: "cbct-preset-metal",
	},
	{
		id: "mip",
		label: "MIP",
		shortLabel: "MIP",
		windowWidth: 2400,
		windowLevel: 700,
		slabThicknessMm: 6.0,
		slabMode: "mip",
		panoThicknessMm: 16.0,
		panoProjectionMode: "mip",
		descriptionRu: "Проекция максимальной интенсивности по толщине слоя",
		testId: "cbct-preset-mip",
	},
	{
		id: "standard",
		label: "Стандарт",
		shortLabel: "Стандарт",
		windowWidth: 3200,
		windowLevel: 650,
		slabThicknessMm: 1.0,
		slabMode: "single",
		panoThicknessMm: 6.5,
		panoProjectionMode: "average",
		descriptionRu: "Сбалансированный дентальный срез (1.0 мм) без потери трабекул и эмали",
		testId: "cbct-preset-standard",
	},
	{
		id: "ez3d_bone",
		label: "Плотная кость",
		shortLabel: "Плотная кость",
		windowWidth: 2800,
		windowLevel: 720,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 6.5,
		panoProjectionMode: "average",
		descriptionRu: "Клинический костно-зубной стандарт с чёткой градацией кортикального слоя",
		testId: "cbct-preset-ez3d-bone",
	},
	{
		id: "implant_soft",
		label: "Имплант и ткани",
		shortLabel: "Имплант и ткани",
		windowWidth: 3000,
		windowLevel: 600,
		slabThicknessMm: 2.0,
		slabMode: "average",
		panoThicknessMm: 6.5,
		panoProjectionMode: "average",
		descriptionRu: "Интеграл для оценки гребня, слизистой и гайморовых пазух",
		testId: "cbct-preset-implant-soft",
	},
] as const;

export const PRIMARY_RADIOLOGY_PRESET_IDS = [
	"full_range",
	"bone",
	"teeth",
	"soft",
	"metal",
	"sinus",
	"endo",
	"mip",
] as const;

export const PRIMARY_CLINICAL_RADIOLOGY_PRESETS: readonly ClinicalRadiologyPreset[] =
	PRIMARY_RADIOLOGY_PRESET_IDS.map((id) =>
		CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === id),
	).filter((p): p is ClinicalRadiologyPreset => Boolean(p));

export interface SoftKneeConfig {
	readonly peakEnamel?: number;
	readonly airCutoffHU?: number;
	readonly enabled?: boolean;
}

/**
 * Smoothly blends ambient air below -600 HU down to anti-blinding charcoal (10/255)
 * across [-950 .. -600 HU] so inverted views keep deep dark vacuum without creating
 * jagged #000 holes next to #FFF sinus mucosa. Preserves exact inversion for HU >= -600
 * and keeps <= -950 HU vacuum at 10.
 */
export function applyInvertedDarkAirRamp(lut: Uint8Array): void {
	const rampStartHu = -950;
	const rampEndHu = -600;
	const startIdx = Math.max(0, Math.min(65536, Math.floor(rampStartHu + 32768)));
	const endIdx = Math.max(startIdx + 1, Math.min(65536, Math.floor(rampEndHu + 32768)));
	const darkAir = 10;
	const targetEdgeVal = lut[endIdx] ?? 255;
	for (let i = 0; i <= startIdx; i++) {
		lut[i] = darkAir;
	}
	const span = endIdx - startIdx;
	for (let i = startIdx + 1; i < endIdx; i++) {
		const t = (i - startIdx) / span;
		const smooth = t * t * (3 - 2 * t);
		lut[i] = Math.round(darkAir + (targetEdgeVal - darkAir) * smooth);
	}
}

export function generate16BitLut(
	windowWidth: number,
	windowLevel: number,
	invert = false,
	gamma = 1.0,
	softKnee: boolean | SoftKneeConfig = false,
): Uint8Array {
	const lut = new Uint8Array(65536);
	const safeWW = Math.max(1, windowWidth);
	const low = windowLevel - safeWW / 2.0;
	const high = windowLevel + safeWW / 2.0;
	const invWW = 1.0 / safeWW;

	const lowIdx = Math.max(0, Math.min(65536, Math.floor(low + 32768)));
	const highIdx = Math.max(0, Math.min(65536, Math.ceil(high + 32768)));

	// Air threshold for pitch black air background (-500 HU canonical standard)
	const airCutoffOption = typeof softKnee === "object" ? softKnee.airCutoffHU : undefined;
	const hasAirCutoff =
		typeof airCutoffOption === "number" ||
		(windowWidth === 4025 && windowLevel === 525);
	const airCutoff = typeof airCutoffOption === "number" ? airCutoffOption : -500;
	const airThresholdIdx = Math.max(0, Math.min(65536, Math.floor(airCutoff + 32768)));

	// Clinical soft-knee compression: prevents blinding 255/255/255 whiteout for dense enamel/metal when requested
	const useSoftKnee = typeof softKnee === "object"
		? Boolean(softKnee.enabled ?? (softKnee.peakEnamel !== undefined))
		: Boolean(softKnee);
	const peakEnamel = typeof softKnee === "object" && typeof softKnee?.peakEnamel === "number"
		? softKnee.peakEnamel
		: 185;

	const bottomVal = invert ? 255 : 0;
	const topVal = invert ? (useSoftKnee ? Math.max(0, 255 - peakEnamel) : 0) : (useSoftKnee ? peakEnamel : 255);

	if (useSoftKnee) {
		// Calibrated clinical dental radiology soft-knee curve:
		// 1. Air background (HU <= airCutoff, default -100): pitch black (0,0,0), zero halo fog
		// 2. Bone range (HU 600..1200): strictly 90..115 (trabecular 90..96, cortical 105..115)
		// 3. Dentin range (HU 1300..2000): 115..155
		// 4. Enamel range (HU 2200..3500): smooth rational shoulder approaching peakEnamel (170..190)
		const trabecularBoneHU = 600;
		const trabecularIntensity = 92;
		const corticalBoneHU = 1200;
		const corticalIntensity = 114;
		const maxDelta = Math.max(1, peakEnamel - corticalIntensity);
		const k = 240; // Rational shoulder curvature

		const isGamma = gamma !== 1.0 && gamma > 0;
		const gammaPow = isGamma ? gamma * 1.15 : 1.2;

		for (let i = 0; i < 65536; i++) {
			const hu = i - 32768;
			if (hu <= airCutoff) {
				lut[i] = bottomVal;
				continue;
			}

			let val: number;
			if (hu <= trabecularBoneHU) {
				const t = Math.max(0, (hu - airCutoff) / (trabecularBoneHU - airCutoff));
				val = Math.round(Math.pow(t, gammaPow) * trabecularIntensity);
			} else if (hu <= corticalBoneHU) {
				const t = (hu - trabecularBoneHU) / (corticalBoneHU - trabecularBoneHU);
				val = Math.round(trabecularIntensity + t * (corticalIntensity - trabecularIntensity));
			} else {
				const deltaHU = hu - corticalBoneHU;
				const comp = maxDelta * (deltaHU / (deltaHU + k));
				val = Math.min(peakEnamel, Math.round(corticalIntensity + comp));
			}

			lut[i] = invert ? (255 - val) : val;
		}

		if (invert) {
			applyInvertedDarkAirRamp(lut);
		}

		return lut;
	}

	// Standard linear DICOM Part 3 PS 3.3 VOI LUT Windowing (when softKnee === false)
	if (lowIdx > 0) {
		lut.fill(bottomVal, 0, lowIdx);
	}
	if (highIdx < 65536) {
		lut.fill(topVal, highIdx, 65536);
	}

	const isGamma = gamma !== 1.0 && gamma > 0;
	for (let i = lowIdx; i < highIdx; i++) {
		const hu = i - 32768;
		if (hasAirCutoff && hu <= airCutoff) {
			lut[i] = bottomVal;
			continue;
		}
		if (hu <= low) {
			lut[i] = bottomVal;
		} else if (hu >= high) {
			lut[i] = topVal;
		} else {
			const t = Math.max(0, Math.min(1.0, (hu - low) * invWW));
			const correctedT = isGamma ? Math.pow(t, gamma) : t;
			const val = Math.round(correctedT * 255);
			lut[i] = invert ? 255 - val : val;
		}
	}

	// Invert LUT: smoothly fade extreme vacuum (<= -950 HU) to dark charcoal (10) with zero cliff at -600 HU
	if (invert) {
		applyInvertedDarkAirRamp(lut);
	}

	return lut;
}

const LUT_CACHE_MAX_SIZE = 64;
const lutCache = new Map<string, Uint8Array>();

/**
 * Retrieves a cached 65536-entry Uint8Array Look-Up Table (LUT) for instantaneous
 * (< 0.05 ms) Window/Level mapping without memory allocation churn.
 */
export function get16BitLut(
	windowWidth: number,
	windowLevel: number,
	invert = false,
	gamma = 1.0,
	softKnee: boolean | SoftKneeConfig = false,
): Uint8Array {
	const skKey = typeof softKnee === "object"
		? `${softKnee.enabled ? "1" : "0"}_${softKnee.peakEnamel ?? ""}_${softKnee.airCutoffHU ?? ""}`
		: (softKnee ? "1" : "0");
	const key = `${windowWidth}|${windowLevel}|${invert ? 1 : 0}|${gamma}|${skKey}`;
	let lut = lutCache.get(key);
	if (!lut) {
		lut = generate16BitLut(windowWidth, windowLevel, invert, gamma, softKnee);
		if (lutCache.size >= LUT_CACHE_MAX_SIZE) {
			const firstKey = lutCache.keys().next().value;
			if (firstKey !== undefined) {
				lutCache.delete(firstKey);
			}
		}
		lutCache.set(key, lut);
	}
	return lut;
}

/**
 * Clears the 16-bit Window/Level LUT cache.
 */
export function clearLutCache(): void {
	lutCache.clear();
}

/**
 * Computes the soft-vacuum floor HU matching the WebGL2 panoramic shader.
 * Prevents air-cutoff values around -1000 HU from dropping `softVacHU` to
 * -1450 HU and rendering -1000 HU vacuum as gray fog (~23/255).
 */
export function resolvePanoramicSoftVacHU(airCutoffHU: number): number {
	return airCutoffHU <= -950 && airCutoffHU >= -1050 ? -1000 : Math.min(-950, airCutoffHU - 450);
}

/**
 * Converts a Hounsfield Unit (HU) or raw 16-bit value into a clamped 16-bit LUT index `[0..65535]`.
 * Prevents `& 0xffff` modulo wraparound (e.g. `32768 -> 0`, `33000 -> 232` black holes on metal/enamel).
 */
export function huToLutIndex(hu: number): number {
	if (!Number.isFinite(hu)) return hu === Number.POSITIVE_INFINITY ? 65535 : 0;
	if (hu <= -32768) return 0;
	if (hu >= 32767) return 65535;
	return Math.round(hu) + 32768;
}

/**
 * Applies a precomputed 16-bit LUT to a single Hounsfield Unit (HU) or raw voxel value.
 * Indexing: clamped `[-32768..32767] + 32768 -> [0..65535]` (zero modulo wraparound).
 */
export function applyLutToHU(lut: Uint8Array, hu: number): number {
	return lut[huToLutIndex(hu)] ?? 0;
}

/**
 * Maps Hounsfield Unit (HU) to 8-bit grayscale intensity [0..255] via linear or gamma windowing.
 * Standards: DICOM Part 3 PS 3.3 (C.11.2.1.2 VOI LUT Windowing), Planmeca Romexis, Vatech Ez3D-i.
 * Uses cached 16-bit LUT for instantaneous sub-microsecond evaluation.
 *
 * Tissue HU Reference under WW 4400 / WL 1300:
 * - Air (-1000 HU) -> 0 (Black)
 * - Pulp / Nerve soft tissue (+50..200 HU) -> 55..64 (Dark gray / black)
 * - Trabecular Bone (+600..900 HU) -> 90..104 (Medium gray)
 * - Cortical Bone (+1300..1600 HU) -> 127..145 (Medium gray)
 * - Dentin (+1800..2500 HU) -> 156..197 (Light gray)
 * - Enamel (+3000..4000 HU) -> 226..255 (Bright white)
 */
export function huToGrayscale(
	hu: number,
	windowWidth: number,
	windowLevel: number,
	invert = false,
	gamma = 1.0,
): number {
	const lut = get16BitLut(windowWidth, windowLevel, invert, gamma);
	return lut[huToLutIndex(hu)] ?? 0;
}

// ─── 3. DOCTOR CBCT DEFAULT SETTINGS PERSISTENCE ────────────────────────────

export type CbctInterpolationMethod =
	| "catmull_rom"
	| "b_spline"
	| "bilinear"
	| "nearest";

export interface CbctInterpolationMeta {
	readonly id: CbctInterpolationMethod;
	readonly labelRu: string;
	readonly shortLabel: string;
	readonly descriptionRu: string;
	readonly isHardwareAccelerated: boolean;
	readonly recommendedFor: string;
}

export const CBCT_INTERPOLATION_METHODS: readonly CbctInterpolationMeta[] = [
	{
		id: "catmull_rom",
		labelRu: "Кубический сплайн (Catmull-Rom)",
		shortLabel: "Catmull-Rom (Высокая чёткость)",
		descriptionRu: "Непрерывный сплайн через узлы вокселей: чёткий контур эмали и корней",
		isHardwareAccelerated: true,
		recommendedFor: "Подходит для большинства исследований",
	},
	{
		id: "b_spline",
		labelRu: "Гладкий B-Сплайн (B-Spline)",
		shortLabel: "B-Spline (Антишум)",
		descriptionRu: "Кубический B-сплайн с подавлением шума матрицы томографа и артефактов от металла",
		isHardwareAccelerated: true,
		recommendedFor: "Гайморовы пазухи / мягкие ткани / импланты",
	},
	{
		id: "bilinear",
		labelRu: "Билинейный (Bilinear)",
		shortLabel: "Bilinear (Базовый)",
		descriptionRu: "Аппаратный TMU-рендеринг с мягким сглаживанием для слабых офисных GPU",
		isHardwareAccelerated: true,
		recommendedFor: "Слабые офисные ПК / скоростной черновик",
	},
] as const;

export const VALID_CBCT_INTERPOLATION_METHODS: readonly CbctInterpolationMethod[] = [
	"catmull_rom",
	"b_spline",
	"bilinear",
	"nearest",
];

export function isValidInterpolationMethod(method: unknown): method is CbctInterpolationMethod {
	return typeof method === "string" && VALID_CBCT_INTERPOLATION_METHODS.some((m) => m === method);
}

export type {
	CbctColorMapId,
	CbctSliceQualityOptions,
	HistogramWlCalibration,
} from "./cbctColorizeFilter";
export {
	calibrateWlFromVolumeData,
	normalizeColorMapId,
	getRgbColorMapTable,
	applyColorMapAndSharpenRgba,
} from "./cbctColorizeFilter";

export type CbctSettingsDefaultPresetId =
	| "full_range"
	| "teeth"
	| "bone"
	| "endo"
	| "sinus"
	| "soft"
	| "airway"
	| "metal"
	| "mip"
	| "standard";

export type CbctSettingsCrossSectionCount = 4 | 6 | 9 | 12 | 16;
export type CbctSettingsCrossSectionStepMm = 1.0 | 1.5 | 2.0;

export interface DoctorCbctDefaultSettings {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly gamma: number;
	readonly airCutoffHU: number;
	readonly mprThicknessMm: number;
	readonly panoThicknessMm: number;
	readonly interpolationMethod?: CbctInterpolationMethod | undefined;
	readonly defaultPreset?: CbctSettingsDefaultPresetId | undefined;
	readonly colorMap?: string | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly crossSectionCount?: CbctSettingsCrossSectionCount | undefined;
	readonly crossSectionStepMm?: CbctSettingsCrossSectionStepMm | undefined;
	readonly preferredImplantBrand?: string | undefined;
	readonly implantSafetyMarginMm?: number | undefined;
	readonly showOverlays?: boolean | undefined;
	readonly showScaleRulers?: boolean | undefined;
	readonly defaultToothFdi?: number | undefined;
}

export const CANONICAL_CBCT_SETTINGS: DoctorCbctDefaultSettings = {
	windowWidth: 2600,
	windowLevel: 720,
	gamma: 1.05,
	airCutoffHU: -500,
	mprThicknessMm: 0.5,
	panoThicknessMm: 6.5,
	interpolationMethod: "catmull_rom",
	defaultPreset: "teeth",
	colorMap: "grayscale",
	sharpenAmount: 0.25,
	crossSectionCount: 9,
	crossSectionStepMm: 1.5,
	implantSafetyMarginMm: 2.0,
	showOverlays: true,
	showScaleRulers: true,
};

export const DOCTOR_CBCT_SETTINGS_STORAGE_KEY = "dente_doctor_cbct_defaults_v1";

function resolveValidCrossSectionCount(val: unknown): CbctSettingsCrossSectionCount {
	if (val === 4 || val === 6 || val === 9 || val === 12 || val === 16) return val;
	return CANONICAL_CBCT_SETTINGS.crossSectionCount ?? 9;
}

function resolveValidCrossSectionStep(val: unknown): CbctSettingsCrossSectionStepMm {
	if (val === 1 || val === 1.5 || val === 2) return val;
	return CANONICAL_CBCT_SETTINGS.crossSectionStepMm ?? 1.5;
}

function resolveValidPreset(val: unknown): CbctSettingsDefaultPresetId {
	if (
		val === "full_range" ||
		val === "teeth" ||
		val === "bone" ||
		val === "endo" ||
		val === "sinus" ||
		val === "soft" ||
		val === "airway" ||
		val === "metal" ||
		val === "mip" ||
		val === "standard"
	) {
		return val;
	}
	return "teeth";
}

/**
 * Loads persisted doctor CBCT default settings from safeLocalStorage.
 */
export function loadDoctorCbctSettings(): DoctorCbctDefaultSettings {
	if (typeof window === "undefined") {
		return CANONICAL_CBCT_SETTINGS;
	}
	try {
		const raw = window.localStorage?.getItem(DOCTOR_CBCT_SETTINGS_STORAGE_KEY);
		if (!raw) return CANONICAL_CBCT_SETTINGS;
		const rawParsed: unknown = JSON.parse(raw);
		if (!rawParsed || typeof rawParsed !== "object" || Array.isArray(rawParsed)) {
			return CANONICAL_CBCT_SETTINGS;
		}
		const getNum = (key: string): number | undefined => {
			if (key in rawParsed) {
				const v = Reflect.get(rawParsed, key);
				return typeof v === "number" ? v : undefined;
			}
			return undefined;
		};
		const getBool = (key: string): boolean | undefined => {
			if (key in rawParsed) {
				const v = Reflect.get(rawParsed, key);
				return typeof v === "boolean" ? v : undefined;
			}
			return undefined;
		};
		const getStr = (key: string): string | undefined => {
			if (key in rawParsed) {
				const v = Reflect.get(rawParsed, key);
				return typeof v === "string" ? v : undefined;
			}
			return undefined;
		};
		const ww = getNum("windowWidth");
		const wl = getNum("windowLevel");
		const gm = getNum("gamma");
		const air = getNum("airCutoffHU");
		const mprT = getNum("mprThicknessMm");
		const panoT = getNum("panoThicknessMm");
		const rawInterp = "interpolationMethod" in rawParsed ? Reflect.get(rawParsed, "interpolationMethod") : undefined;
		const rawPreset = "defaultPreset" in rawParsed ? Reflect.get(rawParsed, "defaultPreset") : undefined;
		const rawColorMap = getStr("colorMap");
		const rawSharpen = getNum("sharpenAmount");
		const rawCsCount = "crossSectionCount" in rawParsed ? Reflect.get(rawParsed, "crossSectionCount") : undefined;
		const rawCsStep = "crossSectionStepMm" in rawParsed ? Reflect.get(rawParsed, "crossSectionStepMm") : undefined;
		const rawBrand = getStr("preferredImplantBrand")?.trim();
		const rawMargin = getNum("implantSafetyMarginMm");
		const rawOverlays = getBool("showOverlays");
		const rawRulers = getBool("showScaleRulers");
		const rawTooth = getNum("defaultToothFdi");
		return {
			windowWidth:
				ww !== undefined && ww >= 400 && ww <= 6000
					? ww
					: CANONICAL_CBCT_SETTINGS.windowWidth,
			windowLevel:
				wl !== undefined && wl >= -1000 && wl <= 3000
					? wl
					: CANONICAL_CBCT_SETTINGS.windowLevel,
			gamma:
				gm !== undefined && gm >= 0.2 && gm <= 3.0
					? Number(gm.toFixed(2))
					: CANONICAL_CBCT_SETTINGS.gamma,
			airCutoffHU:
				air !== undefined && air >= -1000 && air <= 0
					? air
					: CANONICAL_CBCT_SETTINGS.airCutoffHU,
			mprThicknessMm:
				mprT !== undefined && mprT >= 0 && mprT <= 20
					? Number(mprT.toFixed(1))
					: CANONICAL_CBCT_SETTINGS.mprThicknessMm,
			panoThicknessMm:
				panoT !== undefined && panoT >= 0.5 && panoT <= 30
					? Number(panoT.toFixed(1))
					: CANONICAL_CBCT_SETTINGS.panoThicknessMm,
			interpolationMethod:
				isValidInterpolationMethod(rawInterp)
					? rawInterp
					: CANONICAL_CBCT_SETTINGS.interpolationMethod,
			defaultPreset: resolveValidPreset(rawPreset),
			colorMap: rawColorMap ?? CANONICAL_CBCT_SETTINGS.colorMap,
			sharpenAmount:
				rawSharpen !== undefined && rawSharpen >= 0 && rawSharpen <= 1
					? Number(rawSharpen.toFixed(2))
					: CANONICAL_CBCT_SETTINGS.sharpenAmount,
			crossSectionCount: resolveValidCrossSectionCount(rawCsCount),
			crossSectionStepMm: resolveValidCrossSectionStep(rawCsStep),
			...(rawBrand && rawBrand.length > 0 ? { preferredImplantBrand: rawBrand } : {}),
			implantSafetyMarginMm:
				rawMargin !== undefined && rawMargin >= 1.0 && rawMargin <= 4.0
					? Number(rawMargin.toFixed(1))
					: CANONICAL_CBCT_SETTINGS.implantSafetyMarginMm,
			showOverlays: rawOverlays ?? true,
			showScaleRulers: rawRulers ?? true,
			...(rawTooth !== undefined && rawTooth >= 11 && rawTooth <= 85
				? { defaultToothFdi: rawTooth }
				: {}),
		};
	} catch (err: unknown) {
		clientLogger.warn("[cbctLutMath] Failed to parse persisted CBCT settings", err, {
			module: "cbctLutMath",
		});
		return CANONICAL_CBCT_SETTINGS;
	}
}

/**
 * Saves doctor CBCT default settings to safeLocalStorage.
 */
export function saveDoctorCbctSettings(
	settings: Partial<DoctorCbctDefaultSettings>,
): DoctorCbctDefaultSettings {
	const current = loadDoctorCbctSettings();
	const nextTooth = settings.defaultToothFdi ?? current.defaultToothFdi;
	const rawNextBrand = settings.preferredImplantBrand;
	const nextBrand =
		rawNextBrand === ""
			? undefined
			: typeof rawNextBrand === "string" && rawNextBrand.trim().length > 0
				? rawNextBrand.trim()
				: current.preferredImplantBrand;
	const merged: DoctorCbctDefaultSettings = {
		windowWidth:
			typeof settings.windowWidth === "number" && settings.windowWidth >= 400 && settings.windowWidth <= 6000
				? Math.round(settings.windowWidth)
				: current.windowWidth,
		windowLevel:
			typeof settings.windowLevel === "number" && settings.windowLevel >= -1000 && settings.windowLevel <= 3000
				? Math.round(settings.windowLevel)
				: current.windowLevel,
		gamma:
			typeof settings.gamma === "number" && settings.gamma >= 0.2 && settings.gamma <= 3.0
				? Number(settings.gamma.toFixed(2))
				: current.gamma,
		airCutoffHU:
			typeof settings.airCutoffHU === "number" && settings.airCutoffHU >= -1000 && settings.airCutoffHU <= 0
				? Math.round(settings.airCutoffHU)
				: current.airCutoffHU,
		mprThicknessMm:
			typeof settings.mprThicknessMm === "number" && settings.mprThicknessMm >= 0 && settings.mprThicknessMm <= 20
				? Number(settings.mprThicknessMm.toFixed(1))
				: current.mprThicknessMm,
		panoThicknessMm:
			typeof settings.panoThicknessMm === "number" && settings.panoThicknessMm >= 0.5 && settings.panoThicknessMm <= 30
				? Number(settings.panoThicknessMm.toFixed(1))
				: current.panoThicknessMm,
		interpolationMethod:
			isValidInterpolationMethod(settings.interpolationMethod)
				? settings.interpolationMethod
				: (current.interpolationMethod ?? CANONICAL_CBCT_SETTINGS.interpolationMethod),
		defaultPreset: settings.defaultPreset ? resolveValidPreset(settings.defaultPreset) : (current.defaultPreset ?? "teeth"),
		colorMap: typeof settings.colorMap === "string" ? settings.colorMap : (current.colorMap ?? "grayscale"),
		sharpenAmount:
			typeof settings.sharpenAmount === "number" && settings.sharpenAmount >= 0 && settings.sharpenAmount <= 1
				? Number(settings.sharpenAmount.toFixed(2))
				: (current.sharpenAmount ?? 0.25),
		crossSectionCount: settings.crossSectionCount
			? resolveValidCrossSectionCount(settings.crossSectionCount)
			: (current.crossSectionCount ?? 9),
		crossSectionStepMm: settings.crossSectionStepMm
			? resolveValidCrossSectionStep(settings.crossSectionStepMm)
			: (current.crossSectionStepMm ?? 1.5),
		...(nextBrand ? { preferredImplantBrand: nextBrand } : {}),
		implantSafetyMarginMm:
			typeof settings.implantSafetyMarginMm === "number" &&
			settings.implantSafetyMarginMm >= 1.0 &&
			settings.implantSafetyMarginMm <= 4.0
				? Number(settings.implantSafetyMarginMm.toFixed(1))
				: (current.implantSafetyMarginMm ?? 2.0),
		showOverlays: typeof settings.showOverlays === "boolean" ? settings.showOverlays : (current.showOverlays ?? true),
		showScaleRulers:
			typeof settings.showScaleRulers === "boolean" ? settings.showScaleRulers : (current.showScaleRulers ?? true),
		...(typeof nextTooth === "number" && nextTooth >= 11 && nextTooth <= 85 ? { defaultToothFdi: nextTooth } : {}),
	};

	if (typeof window !== "undefined") {
		try {
			window.localStorage?.setItem(DOCTOR_CBCT_SETTINGS_STORAGE_KEY, JSON.stringify(merged));
			emitClinicEvent("radiology:cbct-defaults-updated", merged);
		} catch (err: unknown) {
			clientLogger.warn("[cbctLutMath] Failed to persist CBCT settings", err, {
				module: "cbctLutMath",
			});
		}
	}
	return merged;
}

/**
 * Resets doctor CBCT default settings back to canonical standard (2600 HU / 720 HU, Catmull-Rom).
 */
export function resetDoctorCbctSettings(): DoctorCbctDefaultSettings {
	if (typeof window !== "undefined") {
		try {
			window.localStorage?.removeItem(DOCTOR_CBCT_SETTINGS_STORAGE_KEY);
			emitClinicEvent("radiology:cbct-defaults-updated", CANONICAL_CBCT_SETTINGS);
		} catch (err: unknown) {
			clientLogger.warn("[cbctLutMath] Failed to reset CBCT settings", err, {
				module: "cbctLutMath",
			});
		}
	}
	return CANONICAL_CBCT_SETTINGS;
}
