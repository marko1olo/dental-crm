import { z } from "zod";
import {
	VALID_FDI_TOOTH_NUMBERS,
	restorationTypeSchema,
	restorationMaterialSchema,
	stumpPreparationShadeSchema,
	nonNegativeMoneyRubSchema,
} from "@dental/shared";
import {
	normalizeRestorationType,
	normalizeRestorationMaterial,
	normalizeShadeSystem,
	normalizeStumpShade,
} from "./labRestorationNormalizers.js";

const labItemPriceSchema = nonNegativeMoneyRubSchema
	.refine((value) => value <= 100_000_000, {
		message: "Цена заказа лаборатории не помещается в допустимый лимит (100 млн ₽).",
	})
	.optional()
	.nullable();

export const createLabItemSchema = z.object({
	toothFdi: z
		.number()
		.int()
		.refine((val) => VALID_FDI_TOOTH_NUMBERS.has(val), {
			message:
				"Недопустимый биологический номер зуба по стандарту FDI (разрешены только 11–18, 21–28, 31–38, 41–48, 51–55, 61–65, 71–75, 81–85).",
		}),
	restorationType: z
		.preprocess(normalizeRestorationType, restorationTypeSchema)
		.default("crown_monolithic"),
	material: z
		.preprocess(normalizeRestorationMaterial, restorationMaterialSchema)
		.default("zirconia_multilayer_gradient"),
	shadeSystem: z
		.preprocess(normalizeShadeSystem, z.enum(["VITA_CLASSICAL", "VITA_3D_MASTER", "BLEACH"]))
		.default("VITA_CLASSICAL"),
	shadeFinal: z.string().trim().optional().nullable(),
	shadeStump: z.preprocess(normalizeStumpShade, stumpPreparationShadeSchema.optional().nullable()),
	shadeGingiva: z.string().trim().optional().nullable(),
	translucencyLevel: z.enum(["HT", "ST", "UT", "MO", "LT"]).optional().nullable(),
	cementGapMicrons: z.number().int().min(0).max(200).optional().nullable(),
	extraMarginGapMicrons: z.number().int().min(0).max(100).optional().nullable(),
	minimalThicknessMm: z
		.union([z.number(), z.string()])
		.transform(String)
		.optional()
		.nullable(),
	implantSystem: z.string().trim().optional().nullable(),
	implantPlatformDiameterMm: z
		.union([z.number(), z.string()])
		.transform(String)
		.optional()
		.nullable(),
	tiBaseHeightMm: z
		.union([z.number(), z.string()])
		.transform(String)
		.optional()
		.nullable(),
	priceRub: labItemPriceSchema,
	priceKopecks: z.union([z.number(), z.string(), z.bigint()]).optional().nullable(),
	labCostRub: labItemPriceSchema,
	labCostKopecks: z.union([z.number(), z.string(), z.bigint()]).optional().nullable(),
}).strict();

export const updateLabItemSchema = createLabItemSchema.partial();
