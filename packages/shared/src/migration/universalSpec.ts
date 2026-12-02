/**
 * packages/shared/src/migration/universalSpec.ts
 *
 * Canonical v2 contracts for Omni-Migrator 2.0:
 * - Zero *Rub fields: all monetary values strictly *Kopecks (integer BIGINT-safe).
 * - Multi-notation dental formula contracts (FDI, Universal 1-32, Palmer, DentalPRO, StomX, RU compact).
 * - Signed money / refund / advance / debt semantics (D-11).
 * - ZeroLossUnmappedPolicy & 152-FZ Zero-PII LLM barrier telemetry.
 */

import { z } from "zod";
import type { CanonicalToothState } from "../clinical/dentalFormulaStates.js";
import type { ToothSurfaceKey } from "../clinical/dentalFormulaSurfaces.js";

export const toothNotationModeSchema = z.enum([
	"auto",
	"fdi",
	"universal_1_32",
	"palmer",
	"dentalpro_fdi_jaws",
	"stomx_id_catalog",
	"ru_letter_formula",
	"free_text_extract",
]);
export type ToothNotationMode = z.infer<typeof toothNotationModeSchema>;

export const toothSurfaceKeySchema = z.enum(["M", "O", "D", "V", "L", "C"]);
export type ToothSurfaceCode = ToothSurfaceKey;

export const toothSurfaceNameSchema = z.enum([
	"mesial",
	"occlusal",
	"distal",
	"vestibular",
	"oral",
	"cervical",
]);
export type ToothSurfaceName = z.infer<typeof toothSurfaceNameSchema>;

export const migrationCanonicalToothStateSchema = z.enum([
	"Healthy",
	"Caries",
	"Pulpitis",
	"Periodontitis",
	"Filled",
	"Crown",
	"Planned_Crown",
	"Implant",
	"Planned_Implant",
	"Missing",
	"Retained",
	"Root",
]);

export const detailedToothConditionSchema = z.enum([
	"implant_crown",
	"bridge",
	"veneer",
	"inlay",
	"sealant",
	"parodontosis",
	"mobility_1",
	"mobility_2",
	"mobility_3",
	"impacted",
	"supernumerary",
	"brace",
	"retainer",
	"temporary_crown",
	"post",
	"stump_inlay",
]);
export type DetailedToothCondition = z.infer<
	typeof detailedToothConditionSchema
>;

export const canonicalToothRecordSchema = z
	.object({
		toothFdi: z.string().regex(/^[1-8][1-8]$/),
		state: migrationCanonicalToothStateSchema,
		detailedCondition: detailedToothConditionSchema.optional(),
		surfaceKeys: z.array(toothSurfaceKeySchema),
		surfaces: z.array(toothSurfaceNameSchema),
		icd10Code: z.string().min(3).max(16).optional(),
		sourceNotation: toothNotationModeSchema,
		rawToken: z.string().max(240),
		confidence: z.number().min(0).max(1),
		notes: z.string().max(500).optional(),
	})
	.strict();
export type CanonicalToothRecord = Omit<
	z.infer<typeof canonicalToothRecordSchema>,
	"state"
> & {
	state: CanonicalToothState;
};

export const moneyUnitSchema = z.enum([
	"kopecks",
	"rubles_decimal",
	"rubles_int",
	"unknown",
]);
export type MoneyUnit = z.infer<typeof moneyUnitSchema>;

export const negativeAmountSemanticsSchema = z.enum([
	"refund",
	"debt",
	"advance_writeoff",
	"error_blocking",
]);
export type NegativeAmountSemantics = z.infer<typeof negativeAmountSemanticsSchema>;

export const moneySignClassificationSchema = z.enum([
	"payment",
	"refund",
	"advance",
	"debt",
	"adjustment",
]);
export type MoneySignClassification = z.infer<typeof moneySignClassificationSchema>;

export const unmappedFieldHandlingSchema = z.enum([
	"archive_to_legacy_metadata",
	"append_to_notes",
	"skip_intentionally",
]);
export type UnmappedFieldHandling = z.infer<typeof unmappedFieldHandlingSchema>;

export const zeroLossColumnDispositionSchema = z
	.object({
		sourceTable: z.string().min(1).max(200),
		sourceColumn: z.string().min(1).max(200),
		handling: unmappedFieldHandlingSchema,
		legacyKey: z.string().min(1).max(240),
		reason: z.string().max(300).optional(),
	})
	.strict();
export type ZeroLossColumnDisposition = z.infer<
	typeof zeroLossColumnDispositionSchema
>;

export const zeroLossUnmappedPolicySchema = z
	.object({
		defaultHandling: unmappedFieldHandlingSchema.default(
			"archive_to_legacy_metadata",
		),
		dispositions: z.array(zeroLossColumnDispositionSchema).default([]),
		preserveRawRowFallback: z.boolean().default(true),
	})
	.strict();
export type ZeroLossUnmappedPolicy = z.infer<typeof zeroLossUnmappedPolicySchema>;

export const migrationTargetFieldV2Schema = z.enum([
	// Patient + Family + Balances (all money strictly *Kopecks)
	"patient.externalId",
	"patient.fullName",
	"patient.lastName",
	"patient.firstName",
	"patient.middleName",
	"patient.phone",
	"patient.email",
	"patient.birthDate",
	"patient.gender",
	"patient.cardNumber",
	"patient.snils",
	"patient.inn",
	"patient.passport",
	"patient.address",
	"patient.allergies",
	"patient.chronicConditions",
	"patient.notes",
	"patient.discountPercent",
	"patient.referralSource",
	"patient.familyGroupExternalId",
	"patient.advanceBalanceKopecks",
	"patient.debtBalanceKopecks",
	"patient.createdAt",
	// Doctor / Staff
	"doctor.externalId",
	"doctor.fullName",
	"doctor.lastName",
	"doctor.firstName",
	"doctor.middleName",
	"doctor.specialty",
	"doctor.phone",
	"doctor.email",
	"doctor.isActive",
	// Service / Pricelist (804n + IDENT SalaryPrice)
	"service.externalId",
	"service.code",
	"service.code804n",
	"service.name",
	"service.category",
	"service.specialty",
	"service.priceKopecks",
	"service.salaryPriceKopecks",
	"service.durationMinutes",
	"service.isActive",
	// Appointment
	"appointment.externalId",
	"appointment.patientExternalId",
	"appointment.patientName",
	"appointment.patientPhone",
	"appointment.doctorExternalId",
	"doctorName",
	"appointment.doctorName",
	"appointment.chairName",
	"appointment.startAt",
	"appointment.endAt",
	"appointment.durationMinutes",
	"appointment.status",
	"appointment.notes",
	// Visit + EMR Diary
	"visit.externalId",
	"visit.patientExternalId",
	"visit.doctorExternalId",
	"visit.appointmentExternalId",
	"visit.startedAt",
	"visit.status",
	"visit.chiefComplaint",
	"visit.anamnesis",
	"visit.objectiveStatus",
	"visit.diagnosis",
	"visit.icd10Code",
	"visit.treatmentPerformed",
	"visit.recommendations",
	"visit.notes",
	// Tooth State / Odontogram
	"toothState.externalId",
	"toothState.patientExternalId",
	"toothState.visitExternalId",
	"toothState.toothCode",
	"toothState.state",
	"toothState.surfaces",
	"toothState.icd10Code",
	"toothState.formulaBlob",
	"toothState.notes",
	"toothState.recordedAt",
	// Treatment Plan
	"treatmentPlan.externalId",
	"treatmentPlan.patientExternalId",
	"treatmentPlan.doctorExternalId",
	"treatmentPlan.title",
	"treatmentPlan.status",
	"treatmentPlan.totalAmountKopecks",
	"treatmentPlan.itemTitle",
	"treatmentPlan.toothCode",
	"treatmentPlan.quantity",
	"treatmentPlan.priceKopecks",
	// Invoice
	"invoice.externalId",
	"invoice.patientExternalId",
	"invoice.visitExternalId",
	"invoice.invoiceNumber",
	"invoice.issuedAt",
	"invoice.status",
	"invoice.totalPriceKopecks",
	"invoice.discountKopecks",
	"invoice.paidAmountKopecks",
	"invoice.notes",
	// Payment / Refund / Advance / Debt
	"payment.externalId",
	"payment.patientExternalId",
	"payment.visitExternalId",
	"payment.invoiceExternalId",
	"payment.parentPaymentExternalId",
	"payment.amountKopecks",
	"payment.method",
	"payment.status",
	"payment.paymentKind",
	"payment.paidAt",
	"payment.notes",
	// Inventory / Documents / Imaging
	"inventoryItem.externalId",
	"inventoryItem.sku",
	"inventoryItem.name",
	"inventoryItem.unit",
	"inventoryItem.quantity",
	"inventoryItem.costKopecks",
	"document.externalId",
	"document.patientExternalId",
	"document.title",
	"document.documentKind",
	"document.signedAt",
	"document.filePath",
	"imagingStudy.externalId",
	"imagingStudy.patientExternalId",
	"imagingStudy.modality",
	"imagingStudy.toothCode",
	"imagingStudy.capturedAt",
	"imagingStudy.filePath",
]);
export type MigrationTargetFieldV2 = z.infer<typeof migrationTargetFieldV2Schema>;

export const llmPrivacyBarrierLevelSchema = z.enum([
	"level1_schema",
	"level2_dictionary",
	"level3_clarification_template",
]);
export type LlmPrivacyBarrierLevel = z.infer<
	typeof llmPrivacyBarrierLevelSchema
>;

export const llmPrivacyBarrierAuditSchema = z
	.object({
		level: llmPrivacyBarrierLevelSchema,
		rawPiiScannedTokens: z.number().int().min(0),
		rawPiiLeakedCount: z.number().int().min(0),
		maskedColumnCount: z.number().int().min(0),
		dictionaryBatchSize: z.number().int().min(0).optional(),
		modelUsed: z.string().max(120).optional(),
	})
	.strict();
export type LlmPrivacyBarrierAudit = z.infer<
	typeof llmPrivacyBarrierAuditSchema
>;

export const mappingRuleV2Schema = z
	.object({
		sourceTable: z.string().min(1).max(200),
		sourceColumn: z.string().min(1).max(200),
		targetField: migrationTargetFieldV2Schema.nullable(),
		confidence: z.number().min(0).max(1),
		source: z.enum([
			"vendor_profile",
			"header_synonym",
			"data_signature",
			"fk_graph",
			"llm_level1",
			"llm_level2",
			"human_quiz",
			"legacy_archive",
		]),
		moneyUnit: moneyUnitSchema.optional(),
		toothNotation: toothNotationModeSchema.optional(),
		negativeAmountSemantics: negativeAmountSemanticsSchema.optional(),
		requiresConfirmation: z.boolean().default(false),
	})
	.strict();
export type MappingRuleV2 = z.infer<typeof mappingRuleV2Schema>;

export const universalMappingSpecV2Schema = z
	.object({
		version: z.literal("2.0"),
		vendorId: z.string().min(1).max(80),
		vendorConfidence: z.number().min(0).max(1),
		moneyUnit: moneyUnitSchema,
		negativeAmountSemantics: negativeAmountSemanticsSchema,
		toothNotation: toothNotationModeSchema,
		columnMappings: z.array(mappingRuleV2Schema),
		zeroLossPolicy: zeroLossUnmappedPolicySchema,
		llmBarrierAudits: z.array(llmPrivacyBarrierAuditSchema).default([]),
		totalSourceMoneyKopecks: z.string().regex(/^-?\d+$/).default("0"),
	})
	.strict();
export type UniversalMappingSpecV2 = z.infer<
	typeof universalMappingSpecV2Schema
>;
