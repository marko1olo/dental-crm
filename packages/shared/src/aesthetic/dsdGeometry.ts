/**
 * packages/shared/src/aesthetic/dsdGeometry.ts
 *
 * Digital Smile Design (DSD 2.0) Image-Space [0..1] geometry, golden proportions,
 * 4 clinical tooth forms, full VITA shades & enamel translucency metadata.
 */

import { z } from "zod";

export const dsdProportionTemplateSchema = z.enum([
	"natural",
	"hollywood",
	"soft_oval",
	"dominant_rect",
]);
export type DsdProportionTemplate = z.infer<typeof dsdProportionTemplateSchema>;

export const dsdVitaShadeSchema = z.enum([
	"BL1",
	"BL2",
	"BL3",
	"BL4",
	"A1",
	"A2",
	"B1",
	"B2",
]);
export type DsdVitaShade = z.infer<typeof dsdVitaShadeSchema>;

export const dsdEnamelTranslucencySchema = z.enum(["HT", "LT", "MO", "HO"]);
export type DsdEnamelTranslucency = z.infer<typeof dsdEnamelTranslucencySchema>;

export const dsdComparisonModeSchema = z.enum(["split", "side_by_side", "overlay"]);
export type DsdComparisonMode = z.infer<typeof dsdComparisonModeSchema>;

export interface DsdPointNormalized {
	readonly xRatio: number;
	readonly yRatio: number;
}

export const dsdPointNormalizedSchema = z.object({
	xRatio: z.number().min(0).max(1),
	yRatio: z.number().min(0).max(1),
});

export interface DsdAnteriorToothFrame {
	readonly fdiTooth: 13 | 12 | 11 | 21 | 22 | 23;
	readonly centerXRatio: number;
	readonly topYRatio: number;
	readonly widthRatio: number;
	readonly heightRatio: number;
	readonly cornerRoundness: number;
	readonly rotationDeg: number;
}

export const dsdCurveDataSchema = z.object({
	midlineXRatio: z.number().min(0.1).max(0.9).default(0.5),
	cervicalLineYRatio: z.number().min(0.1).max(0.9).default(0.43),
	smileArcSagRatio: z.number().min(-0.08).max(0.12).default(0.032),
	anteriorArchWidthRatio: z.number().min(0.12).max(0.75).default(0.38),
	widthToHeightRatio: z.number().min(0.65).max(0.95).default(0.8),
	calibrationPointA: dsdPointNormalizedSchema.optional(),
	calibrationPointB: dsdPointNormalizedSchema.optional(),
	calibrationKnownMm: z.number().min(2).max(120).default(11),
});
export type DsdCurveData = z.infer<typeof dsdCurveDataSchema>;

export interface DsdVitaPaletteSpec {
	readonly shade: DsdVitaShade;
	readonly labelRu: string;
	readonly fillHex: string;
	readonly cervicalTintHex: string;
	readonly incisalHaloHex: string;
}

export const DSD_VITA_SHADE_PALETTE: Readonly<Record<DsdVitaShade, DsdVitaPaletteSpec>> = {
	BL1: {
		shade: "BL1",
		labelRu: "BL1 Ультра-белый",
		fillHex: "#f9faf8",
		cervicalTintHex: "#edece4",
		incisalHaloHex: "#ffffff",
	},
	BL2: {
		shade: "BL2",
		labelRu: "BL2 Естественный белый",
		fillHex: "#f6f5ee",
		cervicalTintHex: "#e8e4d4",
		incisalHaloHex: "#fcfcfa",
	},
	BL3: {
		shade: "BL3",
		labelRu: "BL3 Мягкий белый",
		fillHex: "#f3efe2",
		cervicalTintHex: "#e3dbc4",
		incisalHaloHex: "#f8f6ee",
	},
	BL4: {
		shade: "BL4",
		labelRu: "BL4 Тёплый белый",
		fillHex: "#efe9d6",
		cervicalTintHex: "#dcd1b3",
		incisalHaloHex: "#f4efe2",
	},
	A1: {
		shade: "A1",
		labelRu: "A1 Светло-тёплый",
		fillHex: "#f2ebd8",
		cervicalTintHex: "#dfd2b4",
		incisalHaloHex: "#f7f3e6",
	},
	A2: {
		shade: "A2",
		labelRu: "A2 Натуральный",
		fillHex: "#ebe0c6",
		cervicalTintHex: "#d5c199",
		incisalHaloHex: "#f1ead8",
	},
	B1: {
		shade: "B1",
		labelRu: "B1 Жемчужный",
		fillHex: "#f5f1e4",
		cervicalTintHex: "#e4dcc6",
		incisalHaloHex: "#faf8f1",
	},
	B2: {
		shade: "B2",
		labelRu: "B2 Светло-слоновый",
		fillHex: "#efe8d2",
		cervicalTintHex: "#dbd0ae",
		incisalHaloHex: "#f5f1e2",
	},
};

export interface DsdFormPresetMeta {
	readonly id: DsdProportionTemplate;
	readonly labelRu: string;
	readonly cornerRoundness: number;
	readonly defaultWhRatio: number;
	readonly incisalStepMm: number;
}

export const DSD_FORM_PRESETS: Readonly<Record<DsdProportionTemplate, DsdFormPresetMeta>> = {
	natural: {
		id: "natural",
		labelRu: "Натуральная",
		cornerRoundness: 0.24,
		defaultWhRatio: 0.78,
		incisalStepMm: 1.0,
	},
	hollywood: {
		id: "hollywood",
		labelRu: "Голливуд",
		cornerRoundness: 0.16,
		defaultWhRatio: 0.82,
		incisalStepMm: 0.4,
	},
	soft_oval: {
		id: "soft_oval",
		labelRu: "Мягкий овал",
		cornerRoundness: 0.36,
		defaultWhRatio: 0.76,
		incisalStepMm: 1.2,
	},
	dominant_rect: {
		id: "dominant_rect",
		labelRu: "Доминантная",
		cornerRoundness: 0.12,
		defaultWhRatio: 0.84,
		incisalStepMm: 0.8,
	},
};

export const DSD_TRANSLUCENCY_OPTIONS: ReadonlyArray<{
	readonly code: DsdEnamelTranslucency;
	readonly labelRu: string;
	readonly opacity: number;
}> = [
	{ code: "HT", labelRu: "HT Высокая прозрачность", opacity: 0.72 },
	{ code: "LT", labelRu: "LT Умеренная прозрачность", opacity: 0.84 },
	{ code: "MO", labelRu: "MO Маскирующая", opacity: 0.92 },
	{ code: "HO", labelRu: "HO Высокий опак", opacity: 0.96 },
];

export function computeCalibrationMmPerPx(
	pointA: DsdPointNormalized,
	pointB: DsdPointNormalized,
	imageWidthPx: number,
	imageHeightPx: number,
	knownDistanceMm: number,
): number {
	const dxPx = (pointB.xRatio - pointA.xRatio) * Math.max(1, imageWidthPx);
	const dyPx = (pointB.yRatio - pointA.yRatio) * Math.max(1, imageHeightPx);
	const distPx = Math.hypot(dxPx, dyPx);
	if (distPx <= 1 || knownDistanceMm <= 0) return 0.085;
	return Number((knownDistanceMm / distPx).toFixed(6));
}

/**
 * Generates normalized Image-Space `[0..1]` anterior tooth frames (13..23)
 * using golden-proportion frontal projection weights (`1.618 : 1.0 : 0.618`)
 * so overlays never distort across viewport resizes or aspect ratios.
 */
export function generateAnteriorDsdFrames(
	curve: DsdCurveData,
	template: DsdProportionTemplate,
): readonly DsdAnteriorToothFrame[] {
	const form = DSD_FORM_PRESETS[template];
	// Frontal golden weights from midline outward: central = 1.618, lateral = 1.0, canine = 0.618
	const halfWeightSum = 1.618 + 1.0 + 0.618;
	const halfWidth = curve.anteriorArchWidthRatio / 2;
	const unitWidth = halfWidth / halfWeightSum;

	const wCentral = unitWidth * 1.618;
	const wLateral = unitWidth * 1.0;
	const wCanine = unitWidth * 0.618;

	const wh = curve.widthToHeightRatio || form.defaultWhRatio;
	const hCentral = Math.min(0.32, Math.max(0.05, wCentral / wh));
	const hLateral = hCentral * 0.86;
	const hCanine = hCentral * 0.94;

	const sag = curve.smileArcSagRatio;
	const baseTop = curve.cervicalLineYRatio;
	const mid = curve.midlineXRatio;

	const specs: Array<{
		fdiTooth: 13 | 12 | 11 | 21 | 22 | 23;
		centerXRatio: number;
		topYRatio: number;
		widthRatio: number;
		heightRatio: number;
		rotationDeg: number;
	}> = [
		{
			fdiTooth: 13,
			centerXRatio: mid - wCentral - wLateral - wCanine / 2,
			topYRatio: baseTop - sag * 0.55,
			widthRatio: wCanine,
			heightRatio: hCanine,
			rotationDeg: -4,
		},
		{
			fdiTooth: 12,
			centerXRatio: mid - wCentral - wLateral / 2,
			topYRatio: baseTop + sag * 0.15,
			widthRatio: wLateral,
			heightRatio: hLateral,
			rotationDeg: -2,
		},
		{
			fdiTooth: 11,
			centerXRatio: mid - wCentral / 2,
			topYRatio: baseTop + sag * 0.45,
			widthRatio: wCentral,
			heightRatio: hCentral,
			rotationDeg: 0,
		},
		{
			fdiTooth: 21,
			centerXRatio: mid + wCentral / 2,
			topYRatio: baseTop + sag * 0.45,
			widthRatio: wCentral,
			heightRatio: hCentral,
			rotationDeg: 0,
		},
		{
			fdiTooth: 22,
			centerXRatio: mid + wCentral + wLateral / 2,
			topYRatio: baseTop + sag * 0.15,
			widthRatio: wLateral,
			heightRatio: hLateral,
			rotationDeg: 2,
		},
		{
			fdiTooth: 23,
			centerXRatio: mid + wCentral + wLateral + wCanine / 2,
			topYRatio: baseTop - sag * 0.55,
			widthRatio: wCanine,
			heightRatio: hCanine,
			rotationDeg: 4,
		},
	];

	return specs.map((s) => ({
		...s,
		centerXRatio: Math.max(0.05, Math.min(0.95, s.centerXRatio)),
		topYRatio: Math.max(0.05, Math.min(0.88, s.topYRatio)),
		cornerRoundness: form.cornerRoundness,
	}));
}

export const createOrUpdateDsdDesignSchema = z
	.object({
		id: z.string().uuid().optional(),
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		sourcePhotoProtocolId: z.string().uuid().nullable().optional(),
		sourcePhotoSlot: z.string().trim().min(1).max(64).default("smile_front"),
		title: z.string().trim().min(1).max(160).default("Дизайн улыбки"),
		calibrationScaleMmPerPx: z.number().positive().max(5),
		interpupillaryAxisDeg: z.number().min(-45).max(45).default(0),
		incisalEdgeCurveJson: dsdCurveDataSchema.default({}),
		toothProportionTemplate: dsdProportionTemplateSchema.default("natural"),
		targetVitaShade: dsdVitaShadeSchema.default("BL2"),
		enamelTranslucency: dsdEnamelTranslucencySchema.default("HT"),
		innerLipShadowOpacity: z.number().min(0).max(0.85).default(0.25),
		previewRenderStorageKey: z.string().trim().max(400).nullable().optional(),
		comparisonMode: dsdComparisonModeSchema.default("split"),
		estimatedTotalKopecks: z.number().int().nonnegative().default(0),
		showcasePublished: z.boolean().default(false),
	})
	.strict();
export type CreateOrUpdateDsdDesignInput = z.infer<typeof createOrUpdateDsdDesignSchema>;

export const exportDsdToLabAndPlanSchema = z
	.object({
		designId: z.string().uuid(),
		unitCount: z.number().int().min(1).max(28).default(6),
		unitPriceKopecks: z.number().int().nonnegative().default(3_500_000),
		laboratoryName: z.string().trim().min(1).max(160).default("Цифровая зуботехническая лаборатория"),
		material: z.string().trim().min(1).max(120).default("Керамика (восковое и временное моделирование)"),
		teethRange: z.string().trim().min(1).max(80).default("13-23"),
	})
	.strict();
export type ExportDsdToLabAndPlanInput = z.infer<typeof exportDsdToLabAndPlanSchema>;
