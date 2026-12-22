/**
 * @dental/api/routes/anesthesia/schemas.ts
 * Anesthesia Request & Response Validation Schemas (Mandate 8b, <= 120 lines)
 */

import {
	anesthesiaTechniqueSchema,
	anestheticDrugSchema,
	asaClassificationSchema,
	fdiToothNumberSchema,
	vasoconstrictorRatioSchema,
	vitalSignsMeasurementSchema,
} from "@dental/shared";
import { z } from "zod";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const createAnesthesiaLogBodySchema = z.object({
	patientId: z.string().optional().nullable(),
	visitId: z.string().uuid().optional().nullable(),
	doctorId: z.string().uuid().optional().nullable(),
	technique: anesthesiaTechniqueSchema.default("infiltration"),
	drug: anestheticDrugSchema.default("articaine"),
	drugBrandName: z.string().max(160).default("Ультракаин Д-С"),
	concentrationPct: z.number().positive().default(4.0),
	vasoconstrictor: vasoconstrictorRatioSchema.default("1:200000"),
	carpuleVolumeMl: z.number().positive().default(1.7),
	carpulesAdministered: z.number().positive().default(1.0),
	patientWeightKg: z.number().positive().default(70),
	patientAgeYears: z.number().int().nonnegative().optional().default(35),
	asaClass: asaClassificationSchema.optional().default("ASA_I"),
	hasCardiovascularDisease: z.boolean().optional().default(false),
	aspirationTestPositive: z.boolean().default(false),
	toothNumbers: z.array(fdiToothNumberSchema).max(52).default([]),
	injectionSite: z.string().max(200).optional().nullable(),
	lotNumber: z.string().max(100).optional().nullable(),
	expirationDate: z.string().max(40).optional().nullable(),
	vitalsPre: vitalSignsMeasurementSchema.optional().nullable(),
	vitalsIntra: vitalSignsMeasurementSchema.optional().nullable(),
	vitalsPost: vitalSignsMeasurementSchema.optional().nullable(),
	notes: z.string().max(2000).optional().nullable(),
	complications: z.string().max(2000).optional().nullable(),
	autoDeductInventory: z.boolean().default(true),
	addToVisitEstimate: z.boolean().default(true),
}).strict();
