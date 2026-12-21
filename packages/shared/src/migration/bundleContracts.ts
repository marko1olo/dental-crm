import { z } from "zod";
import {
	migrationEntityKindSchema,
	migrationQuarantineReasonSchema,
	migrationQuarantineResolutionSchema,
	migrationReconciliationReportSchema,
	migrationRunStatusSchema,
	migrationSourceKindSchema,
	migrationTargetFieldSchema,
} from "../migration.js";
import {
	clarificationAnswerSubmissionSchema,
	clarificationSessionStateSchema,
} from "./humanClarification.js";

export const migrationConnectorKindSchema = z.enum([
	"file_bundle",
	"mssql_ro",
	"firebird_ro",
	"postgres_ro",
	"mysql_ro",
	"odata_1c",
	"cloud_api",
]);
export type MigrationConnectorKind = z.infer<
	typeof migrationConnectorKindSchema
>;

export const migrationSyncModeSchema = z.enum(["initial", "delta_cutover"]);
export type MigrationSyncMode = z.infer<typeof migrationSyncModeSchema>;

export const migrationConfidenceRouteSchema = z.enum([
	"autopilot",
	"human_quiz",
	"expert_table",
]);
export type MigrationConfidenceRoute = z.infer<
	typeof migrationConfidenceRouteSchema
>;

export const migrationBundleStatusSchema = z.enum([
	"draft",
	"analyzing",
	"needs_clarification",
	"ready_for_commit",
	"running",
	"completed",
	"completed_with_quarantine",
	"failed",
	"rolled_back",
]);
export type MigrationBundleStatus = z.infer<typeof migrationBundleStatusSchema>;

export const migrationBundleSourceKindSchema = z.enum([
	"table",
	"imaging_study",
	"document_blob",
]);
export type MigrationBundleSourceKind = z.infer<
	typeof migrationBundleSourceKindSchema
>;

export const migrationBundleEntityKindSchema = z.enum([
	"clinics",
	"branches",
	"doctors",
	"services",
	"family_groups",
	"patients",
	"appointments",
	"visits",
	"tooth_states",
	"treatment_plans",
	"invoices",
	"payments",
	"inventory_items",
	"patient_documents",
	"dicom_studies",
	"unknown",
]);
export type MigrationBundleEntityKind = z.infer<
	typeof migrationBundleEntityKindSchema
>;

export const fkGraphEdgeSchema: z.ZodType<FkGraphEdge> = z
	.object({
		fromSourceKey: z.string().min(1),
		fromColumn: z.string().min(1),
		toSourceKey: z.string().min(1),
		toColumn: z.string().min(1),
		toEntityKind: migrationBundleEntityKindSchema.optional(),
		confidence: z.number().min(0).max(1),
		evidence: z.enum([
			"explicit_fk",
			"column_naming",
			"value_overlap",
			"vendor_profile",
		]),
	})
	.strict();
export type FkGraphEdge = {
	fromSourceKey: string;
	fromColumn: string;
	toSourceKey: string;
	toColumn: string;
	confidence: number;
	evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
	toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
		| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
};

export const fkGraphSnapshotSchema: z.ZodType<FkGraphSnapshot> = z
	.object({
		edges: z.array(fkGraphEdgeSchema),
		topologicalOrder: z.array(z.string()),
		unresolvedCycles: z.array(z.array(z.string())),
	})
	.strict();
export type FkGraphSnapshot = {
	edges: {
		fromSourceKey: string;
		fromColumn: string;
		toSourceKey: string;
		toColumn: string;
		confidence: number;
		evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
		toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
			| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
	}[];
	topologicalOrder: string[];
	unresolvedCycles: string[][];
};

export const anonymizedColumnProfileSchema: z.ZodType<AnonymizedColumnProfile> = z
	.object({
		columnName: z.string().min(1),
		dataType: z.enum([
			"string",
			"integer",
			"decimal",
			"date",
			"datetime",
			"boolean",
			"uuid",
			"phone",
			"money",
			"unknown",
		]),
		nonNullCount: z.number().int().nonnegative(),
		uniqueCount: z.number().int().nonnegative(),
		minLength: z.number().int().nonnegative().nullable(),
		maxLength: z.number().int().nonnegative().nullable(),
		piiRedacted: z.boolean(),
		detectedRoleHint: z.string().nullable(),
	})
	.strict();
export type AnonymizedColumnProfile = {
	columnName: string;
	dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
	nonNullCount: number;
	uniqueCount: number;
	minLength: number | null;
	maxLength: number | null;
	piiRedacted: boolean;
	detectedRoleHint: string | null;
};

export const anonymizedTableProfileSchema: z.ZodType<AnonymizedTableProfile> = z
	.object({
		sourceKey: z.string().min(1),
		rowCount: z.number().int().nonnegative(),
		columns: z.array(anonymizedColumnProfileSchema),
		moneyColumnsDetected: z.array(z.string()),
		inferredEntityKind: migrationBundleEntityKindSchema,
		inferredLoadOrder: z.number().int().min(0),
	})
	.strict();
export type AnonymizedTableProfile = {
	sourceKey: string;
	rowCount: number;
	columns: {
		columnName: string;
		dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
		nonNullCount: number;
		uniqueCount: number;
		minLength: number | null;
		maxLength: number | null;
		piiRedacted: boolean;
		detectedRoleHint: string | null;
	}[];
	moneyColumnsDetected: string[];
	inferredEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
		| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
	inferredLoadOrder: number;
};

export const bundleColumnOverrideSchema: z.ZodType<BundleColumnOverride> = z
	.object({
		sourceColumn: z.string().min(1).max(200),
		targetField: migrationTargetFieldSchema,
	})
	.strict();
export type BundleColumnOverride = {
	sourceColumn: string;
	targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
		| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
		| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
		| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
		| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
		| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
		| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email" | "doctor.isActive"
		| "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category" | "service.specialty"
		| "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks" | "service.salaryPriceKopecks"
		| "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef" | "appointment.chairName"
		| "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes" | "appointment.status"
		| "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef" | "visit.doctorRef"
		| "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis" | "visit.icd10Code"
		| "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId" | "treatmentPlan.patientRef"
		| "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status" | "treatmentPlan.diagnosisIcd10"
		| "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle" | "treatmentPlan.serviceRef"
		| "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks" | "treatmentPlan.discountKopecks"
		| "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId" | "invoice.patientRef" | "invoice.visitRef"
		| "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt" | "invoice.status" | "invoice.totalPriceKopecks"
		| "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity" | "invoice.unitPriceKopecks"
		| "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef" | "payment.visitRef"
		| "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId" | "payment.parentPaymentExternalId"
		| "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId" | "toothState.patientRef"
		| "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode" | "toothState.condition"
		| "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note" | "inventoryItem.externalId"
		| "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category" | "inventoryItem.unit"
		| "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
		| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
		| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
		| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
		| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
		| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
		| "imagingStudy.sha256" | "ignore";
};

export const bundleTableMappingOverrideSchema: z.ZodType<BundleTableMappingOverride> = z
	.object({
		sourceKey: z.string().min(1).max(500),
		entityKind: migrationBundleEntityKindSchema.optional(),
		columns: z.array(bundleColumnOverrideSchema).max(250),
	})
	.strict();
export type BundleTableMappingOverride = {
	sourceKey: string;
	columns: {
		sourceColumn: string;
		targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
			| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
			| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
			| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
			| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
			| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
			| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
			| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
			| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
			| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
			| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
			| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
			| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
			| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
			| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
			| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
			| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
			| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
			| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
			| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
			| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
			| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
			| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
			| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
			| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
			| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
			| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
			| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
			| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
			| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
			| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
			| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
			| "imagingStudy.sha256" | "ignore";
	}[];
	entityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
		| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
};

export const migrationOpeningBalancesPolicySchema = z.enum([
	"import_as_deposit_and_debt",
	"skip_balances",
	"notes_only",
]);
export type MigrationOpeningBalancesPolicy = z.infer<
	typeof migrationOpeningBalancesPolicySchema
>;

export const migrationBundleSpecSchema: z.ZodType<MigrationBundleSpec, z.ZodTypeDef, MigrationBundleSpecInput> = z
	.object({
		version: z.literal(2),
		vendorCode: z.string().nullable(),
		sourceOrder: z.array(z.string()).default([]),
		notes: z.string().nullable().optional(),
		allowLlm: z.boolean().optional(),
		openingBalancesPolicy: migrationOpeningBalancesPolicySchema.optional(),
		tableOverrides: z.array(bundleTableMappingOverrideSchema).optional(),
		clarificationSession: clarificationSessionStateSchema.optional(),
	})
	.strict();
export type MigrationBundleSpec = {
	version: 2;
	vendorCode: string | null;
	sourceOrder: string[];
	notes?: string | null | undefined;
	allowLlm?: boolean | undefined;
	openingBalancesPolicy?: "import_as_deposit_and_debt" | "skip_balances" | "notes_only" | undefined;
	tableOverrides?: {
		sourceKey: string;
		columns: {
			sourceColumn: string;
			targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
				| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
				| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
				| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
				| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
				| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
				| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
				| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
				| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
				| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
				| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
				| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
				| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
				| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
				| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
				| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
				| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
				| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
				| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
				| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
				| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
				| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
				| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
				| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
				| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
				| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
				| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
				| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
				| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
				| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
				| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
				| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
				| "imagingStudy.sha256" | "ignore";
		}[];
		entityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
			| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
	}[] | undefined;
	clarificationSession?: {
		policy: {
			autoApproveThreshold: number;
			criticalFieldThreshold: number;
			maxQuestionsPerSession: number;
			zeroLossFallback: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally";
		};
		totalDetectedItems: number;
		autoApprovedCount: number;
		pendingQuestions: {
			options: {
				optionId: string;
				labelRu: string;
				isRecommended: boolean;
				isSafeDontKnow: boolean;
				effect: {
					targetField?: string | undefined;
					moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
					negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
					toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
					unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
					dictionaryTargetCode?: string | undefined;
					entityRole?: string | undefined;
					deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
					deducesColumnsPattern?: string | undefined;
				};
				hintRu?: string | undefined;
			}[];
			questionId: string;
			kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
			sourceTable: string;
			priorityScore: number;
			impactRowsCount: number;
			modelConfidence: number;
			isCriticalTrigger: boolean;
			titleTemplateRu: string;
			titleRu: string;
			explanationRu: string;
			inlineExamples: string[];
			dependsOnQuestionIds: string[];
			llmFormatted: boolean;
			sourceColumn?: string | undefined;
			fullRowPeek?: {
				tableName: string;
				rowNumber: number;
				cells: Record<string, string>;
			} | undefined;
		}[];
		resolvedQuestions: {
			questionId: string;
			selectedOptionId: string;
			deduced: boolean;
			archivedToLegacyMetadata: boolean;
			legacyKey?: string | undefined;
		}[];
		deductionLog: {
			autoResolvedQuestionId: string;
			resolvedByQuestionId: string;
			inferredOptionId: string;
			reasonRu: string;
		}[];
		legacyMetadataColumns: string[];
	} | undefined;
};
export type MigrationBundleSpecInput = {
	version: 2;
	vendorCode: string | null;
	sourceOrder?: string[] | undefined;
	notes?: string | null | undefined;
	allowLlm?: boolean | undefined;
	openingBalancesPolicy?: "import_as_deposit_and_debt" | "skip_balances" | "notes_only" | undefined;
	tableOverrides?: {
		sourceKey: string;
		columns: {
			sourceColumn: string;
			targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
				| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
				| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
				| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
				| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
				| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
				| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
				| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
				| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
				| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
				| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
				| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
				| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
				| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
				| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
				| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
				| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
				| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
				| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
				| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
				| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
				| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
				| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
				| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
				| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
				| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
				| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
				| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
				| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
				| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
				| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
				| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
				| "imagingStudy.sha256" | "ignore";
		}[];
		entityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
			| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
	}[] | undefined;
	clarificationSession?: {
		policy: {
			autoApproveThreshold?: number | undefined;
			criticalFieldThreshold?: number | undefined;
			maxQuestionsPerSession?: number | undefined;
			zeroLossFallback?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
		};
		totalDetectedItems: number;
		autoApprovedCount: number;
		pendingQuestions: {
			options: {
				optionId: string;
				labelRu: string;
				effect: {
					targetField?: string | undefined;
					moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
					negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
					toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
					unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
					dictionaryTargetCode?: string | undefined;
					entityRole?: string | undefined;
					deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
					deducesColumnsPattern?: string | undefined;
				};
				hintRu?: string | undefined;
				isRecommended?: boolean | undefined;
				isSafeDontKnow?: boolean | undefined;
			}[];
			questionId: string;
			kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
			sourceTable: string;
			priorityScore: number;
			impactRowsCount: number;
			modelConfidence: number;
			titleTemplateRu: string;
			titleRu: string;
			explanationRu: string;
			sourceColumn?: string | undefined;
			isCriticalTrigger?: boolean | undefined;
			inlineExamples?: string[] | undefined;
			fullRowPeek?: {
				tableName: string;
				rowNumber: number;
				cells: Record<string, string>;
			} | undefined;
			dependsOnQuestionIds?: string[] | undefined;
			llmFormatted?: boolean | undefined;
		}[];
		resolvedQuestions: {
			questionId: string;
			selectedOptionId: string;
			deduced?: boolean | undefined;
			archivedToLegacyMetadata?: boolean | undefined;
			legacyKey?: string | undefined;
		}[];
		deductionLog?: {
			autoResolvedQuestionId: string;
			resolvedByQuestionId: string;
			inferredOptionId: string;
			reasonRu: string;
		}[] | undefined;
		legacyMetadataColumns?: string[] | undefined;
	} | undefined;
};

export const migrationBundleLlmTelemetrySchema: z.ZodType<MigrationBundleLlmTelemetry> = z
	.object({
		model: z.string().nullable(),
		levelsUsed: z.array(z.enum(["L1_schema", "L2_dictionary", "L3_quiz"])),
		totalTokens: z.number().int().nonnegative(),
		rejectedHypotheses: z.number().int().nonnegative(),
	})
	.strict();
export type MigrationBundleLlmTelemetry = {
	model: string | null;
	levelsUsed: ("L1_schema" | "L2_dictionary" | "L3_quiz")[];
	totalTokens: number;
	rejectedHypotheses: number;
};

export const migrationBundleClarificationAnswersSchema: z.ZodType<MigrationBundleClarificationAnswers> = z.record(
	z.string(),
	z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
export type MigrationBundleClarificationAnswers = { [x: string]: string | number | boolean | null; };

export const createMigrationBundleBodySchema: z.ZodType<CreateMigrationBundleBody, z.ZodTypeDef, CreateMigrationBundleBodyInput> = z
	.object({
		title: z.string().trim().min(1, "Укажите название пакета переноса").max(200),
		connectorKind: migrationConnectorKindSchema.default("file_bundle"),
		detectedVendorCode: z.string().trim().min(1).max(80).nullable().optional(),
		syncMode: migrationSyncModeSchema.default("initial"),
		parentBundleId: z.string().uuid().nullable().optional(),
	})
	.strict();
export type CreateMigrationBundleBody = {
	title: string;
	connectorKind: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api";
	syncMode: "initial" | "delta_cutover";
	detectedVendorCode?: string | null | undefined;
	parentBundleId?: string | null | undefined;
};
export type CreateMigrationBundleBodyInput = {
	title: string;
	connectorKind?: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api" | undefined;
	detectedVendorCode?: string | null | undefined;
	syncMode?: "initial" | "delta_cutover" | undefined;
	parentBundleId?: string | null | undefined;
};

export const bundleSourceForeignKeyHintSchema: z.ZodType<BundleSourceForeignKeyHint> = z
	.object({
		fromColumn: z.string().min(1),
		toSourceKey: z.string().min(1),
		toColumn: z.string().min(1),
		confidence: z.number().min(0).max(1).optional(),
	})
	.strict();
export type BundleSourceForeignKeyHint = { fromColumn: string; toSourceKey: string; toColumn: string; confidence?: number | undefined; };

const kopecksStringSchema = z.string().regex(/^-?\d+$/, {
	message: "Сумма в копейках должна передаваться целым строковым значением",
});

export const registerBundleSourceInputSchema: z.ZodType<RegisterBundleSourceInput, z.ZodTypeDef, RegisterBundleSourceInputInput> = z
	.object({
		sourceKey: z.string().trim().min(1).max(500),
		sourceKind: migrationBundleSourceKindSchema.default("table"),
		detectedEntityKind: migrationBundleEntityKindSchema.default("unknown"),
		estimatedRows: z.number().int().nonnegative().default(0),
		columns: z.array(z.string()).default([]),
		foreignKeyHints: z.array(bundleSourceForeignKeyHintSchema).optional(),
		profile: anonymizedTableProfileSchema.optional(),
		uploadPath: z.string().nullable().optional(),
		sha256: z.string().nullable().optional(),
		legacySourceKind: migrationSourceKindSchema.optional(),
		sourceMoneyTotalKopecks: kopecksStringSchema.nullable().optional(),
		sourceAdvancesKopecks: kopecksStringSchema.nullable().optional(),
		sourceDebtsKopecks: kopecksStringSchema.nullable().optional(),
	})
	.strict();
export type RegisterBundleSourceInput = {
	sourceKey: string;
	columns: string[];
	sourceKind: "table" | "imaging_study" | "document_blob";
	detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
		| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
	estimatedRows: number;
	foreignKeyHints?: {
		fromColumn: string;
		toSourceKey: string;
		toColumn: string;
		confidence?: number | undefined;
	}[] | undefined;
	profile?: {
		sourceKey: string;
		rowCount: number;
		columns: {
			columnName: string;
			dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
			nonNullCount: number;
			uniqueCount: number;
			minLength: number | null;
			maxLength: number | null;
			piiRedacted: boolean;
			detectedRoleHint: string | null;
		}[];
		moneyColumnsDetected: string[];
		inferredEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
		inferredLoadOrder: number;
	} | undefined;
	uploadPath?: string | null | undefined;
	sha256?: string | null | undefined;
	legacySourceKind?: "delimited" | "spreadsheet" | "json" | "xml" | "dbf" | "sql_dump" | "clipboard" | "free_text" | "api" | undefined;
	sourceMoneyTotalKopecks?: string | null | undefined;
	sourceAdvancesKopecks?: string | null | undefined;
	sourceDebtsKopecks?: string | null | undefined;
};
export type RegisterBundleSourceInputInput = {
	sourceKey: string;
	columns?: string[] | undefined;
	sourceKind?: "table" | "imaging_study" | "document_blob" | undefined;
	detectedEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
		| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
		| undefined;
	estimatedRows?: number | undefined;
	foreignKeyHints?: {
		fromColumn: string;
		toSourceKey: string;
		toColumn: string;
		confidence?: number | undefined;
	}[] | undefined;
	profile?: {
		sourceKey: string;
		rowCount: number;
		columns: {
			columnName: string;
			dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
			nonNullCount: number;
			uniqueCount: number;
			minLength: number | null;
			maxLength: number | null;
			piiRedacted: boolean;
			detectedRoleHint: string | null;
		}[];
		moneyColumnsDetected: string[];
		inferredEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
		inferredLoadOrder: number;
	} | undefined;
	uploadPath?: string | null | undefined;
	sha256?: string | null | undefined;
	legacySourceKind?: "delimited" | "spreadsheet" | "json" | "xml" | "dbf" | "sql_dump" | "clipboard" | "free_text" | "api" | undefined;
	sourceMoneyTotalKopecks?: string | null | undefined;
	sourceAdvancesKopecks?: string | null | undefined;
	sourceDebtsKopecks?: string | null | undefined;
};

export const registerBundleSourcesBodySchema: z.ZodType<RegisterBundleSourcesBody, z.ZodTypeDef, RegisterBundleSourcesBodyInput> = z
	.object({
		sources: z.array(registerBundleSourceInputSchema).min(1).max(200),
		createRuns: z.boolean().default(true),
	})
	.strict();
export type RegisterBundleSourcesBody = {
	sources: {
		sourceKey: string;
		columns: string[];
		sourceKind: "table" | "imaging_study" | "document_blob";
		detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
		estimatedRows: number;
		foreignKeyHints?: {
			fromColumn: string;
			toSourceKey: string;
			toColumn: string;
			confidence?: number | undefined;
		}[] | undefined;
		profile?: {
			sourceKey: string;
			rowCount: number;
			columns: {
				columnName: string;
				dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
				nonNullCount: number;
				uniqueCount: number;
				minLength: number | null;
				maxLength: number | null;
				piiRedacted: boolean;
				detectedRoleHint: string | null;
			}[];
			moneyColumnsDetected: string[];
			inferredEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
				| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
			inferredLoadOrder: number;
		} | undefined;
		uploadPath?: string | null | undefined;
		sha256?: string | null | undefined;
		legacySourceKind?: "delimited" | "spreadsheet" | "json" | "xml" | "dbf" | "sql_dump" | "clipboard" | "free_text" | "api" | undefined;
		sourceMoneyTotalKopecks?: string | null | undefined;
		sourceAdvancesKopecks?: string | null | undefined;
		sourceDebtsKopecks?: string | null | undefined;
	}[];
	createRuns: boolean;
};
export type RegisterBundleSourcesBodyInput = {
	sources: {
		sourceKey: string;
		columns?: string[] | undefined;
		sourceKind?: "table" | "imaging_study" | "document_blob" | undefined;
		detectedEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
			| undefined;
		estimatedRows?: number | undefined;
		foreignKeyHints?: {
			fromColumn: string;
			toSourceKey: string;
			toColumn: string;
			confidence?: number | undefined;
		}[] | undefined;
		profile?: {
			sourceKey: string;
			rowCount: number;
			columns: {
				columnName: string;
				dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
				nonNullCount: number;
				uniqueCount: number;
				minLength: number | null;
				maxLength: number | null;
				piiRedacted: boolean;
				detectedRoleHint: string | null;
			}[];
			moneyColumnsDetected: string[];
			inferredEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
				| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
			inferredLoadOrder: number;
		} | undefined;
		uploadPath?: string | null | undefined;
		sha256?: string | null | undefined;
		legacySourceKind?: "delimited" | "spreadsheet" | "json" | "xml" | "dbf" | "sql_dump" | "clipboard" | "free_text" | "api" | undefined;
		sourceMoneyTotalKopecks?: string | null | undefined;
		sourceAdvancesKopecks?: string | null | undefined;
		sourceDebtsKopecks?: string | null | undefined;
	}[];
	createRuns?: boolean | undefined;
};

export const executeBundleBodySchema: z.ZodType<ExecuteBundleBody, z.ZodTypeDef, ExecuteBundleBodyInput> = z
	.object({
		dryRun: z.boolean().default(false),
		syncMode: migrationSyncModeSchema.optional(),
		clarificationAnswers: migrationBundleClarificationAnswersSchema.optional(),
	})
	.strict();
export type ExecuteBundleBody = {
	dryRun: boolean;
	syncMode?: "initial" | "delta_cutover" | undefined;
	clarificationAnswers?: Record<string, string | number | boolean | null> | undefined;
};
export type ExecuteBundleBodyInput = {
	syncMode?: "initial" | "delta_cutover" | undefined;
	dryRun?: boolean | undefined;
	clarificationAnswers?: Record<string, string | number | boolean | null> | undefined;
};

export const rollbackBundleBodySchema: z.ZodType<RollbackBundleBody> = z
	.object({
		confirm: z.literal(true),
	})
	.strict();
export type RollbackBundleBody = { confirm: true; };

export const migrationBundleIdParamsSchema: z.ZodType<MigrationBundleIdParams> = z
	.object({
		bundleId: z.string().uuid(),
	})
	.strict();
export type MigrationBundleIdParams = { bundleId: string; };

export const migrationDeltaWatermarkSummarySchema: z.ZodType<MigrationDeltaWatermarkSummary> = z
	.object({
		id: z.string().uuid(),
		sourceSystem: z.string(),
		sourceTable: z.string(),
		entityKind: z.string(),
		lastBundleId: z.string().uuid().nullable(),
		highWatermarkTs: z.string().nullable(),
		highWatermarkId: z.string().nullable(),
		syncedRowCount: z.number().int().nonnegative(),
		updatedAt: z.string(),
	})
	.strict();
export type MigrationDeltaWatermarkSummary = {
	entityKind: string;
	sourceTable: string;
	id: string;
	sourceSystem: string;
	lastBundleId: string | null;
	highWatermarkTs: string | null;
	highWatermarkId: string | null;
	syncedRowCount: number;
	updatedAt: string;
};

export const migrationBundleSourceSummarySchema: z.ZodType<MigrationBundleSourceSummary> = z
	.object({
		id: z.string().uuid(),
		bundleId: z.string().uuid(),
		runId: z.string().uuid().nullable(),
		runStatus: migrationRunStatusSchema.nullable(),
		sourceKey: z.string(),
		sourceKind: migrationBundleSourceKindSchema,
		detectedEntityKind: migrationBundleEntityKindSchema,
		loadOrder: z.number().int(),
		estimatedRows: z.number().int(),
		profile: anonymizedTableProfileSchema.nullable(),
		sha256: z.string().nullable(),
		sourceMoneyTotalKopecks: kopecksStringSchema.nullable(),
		sourceAdvancesKopecks: kopecksStringSchema.nullable(),
		sourceDebtsKopecks: kopecksStringSchema.nullable(),
		createdAt: z.string(),
	})
	.strict();
export type MigrationBundleSourceSummary = {
	sourceKey: string;
	sourceKind: "table" | "imaging_study" | "document_blob";
	detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
		| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
	estimatedRows: number;
	profile: {
		sourceKey: string;
		rowCount: number;
		columns: {
			columnName: string;
			dataType: "string" | "boolean" | "unknown" | "integer" | "date" | "decimal" | "datetime" | "uuid" | "phone" | "money";
			nonNullCount: number;
			uniqueCount: number;
			minLength: number | null;
			maxLength: number | null;
			piiRedacted: boolean;
			detectedRoleHint: string | null;
		}[];
		moneyColumnsDetected: string[];
		inferredEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
		inferredLoadOrder: number;
	} | null;
	sha256: string | null;
	sourceMoneyTotalKopecks: string | null;
	sourceAdvancesKopecks: string | null;
	sourceDebtsKopecks: string | null;
	bundleId: string;
	id: string;
	runId: string | null;
	runStatus: "draft" | "staging" | "mapping" | "validated" | "queued" | "loading" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | null;
	loadOrder: number;
	createdAt: string;
};

export const migrationBundleSummarySchema: z.ZodType<MigrationBundleSummary> = z
	.object({
		id: z.string().uuid(),
		title: z.string(),
		detectedVendorCode: z.string().nullable(),
		connectorKind: migrationConnectorKindSchema,
		syncMode: migrationSyncModeSchema,
		parentBundleId: z.string().uuid().nullable(),
		confidenceRoute: migrationConfidenceRouteSchema,
		overallConfidence: z.number(),
		status: migrationBundleStatusSchema,
		fkGraph: fkGraphSnapshotSchema.nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.strict();
export type MigrationBundleSummary = {
	status: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
	title: string;
	connectorKind: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api";
	detectedVendorCode: string | null;
	syncMode: "initial" | "delta_cutover";
	parentBundleId: string | null;
	id: string;
	updatedAt: string;
	createdAt: string;
	confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
	overallConfidence: number;
	fkGraph: {
		edges: {
			fromSourceKey: string;
			fromColumn: string;
			toSourceKey: string;
			toColumn: string;
			confidence: number;
			evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
			toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
				| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
				| undefined;
		}[];
		topologicalOrder: string[];
		unresolvedCycles: string[][];
	} | null;
};

export const migrationBundleDetailResponseSchema = z
	.object({
		bundle: migrationBundleSummarySchema,
		sources: z.array(migrationBundleSourceSummarySchema),
		watermarks: z.array(migrationDeltaWatermarkSummarySchema),
	})
	.strict();
export type MigrationBundleDetailResponse = z.infer<
	typeof migrationBundleDetailResponseSchema
>;

export const deltaSyncDecisionSchema = z.enum([
	"insert",
	"update",
	"skip_unchanged",
	"delta_conflict",
]);
export type DeltaSyncDecision = z.infer<typeof deltaSyncDecisionSchema>;

export const deltaSyncCheckItemSchema: z.ZodType<DeltaSyncCheckItem> = z
	.object({
		entityKind: migrationEntityKindSchema,
		sourceSystem: z.string().min(1),
		sourceEntityId: z.string().min(1),
		rawHash: z.string().min(1),
	})
	.strict();
export type DeltaSyncCheckItem = {
	entityKind: "unknown" | "patient" | "doctor" | "service" | "appointment" | "visit" | "payment" | "treatment_plan" | "tooth_state" | "document";
	sourceSystem: string;
	sourceEntityId: string;
	rawHash: string;
};

// ---------------------------------------------------------------------------
// M5 Interactive Bundle Contracts: Probe, Clarify, Spec, SSE, Quarantine, Act
// ---------------------------------------------------------------------------

export const bundleProbeBodySchema: z.ZodType<BundleProbeBody, z.ZodTypeDef, BundleProbeBodyInput> = z
	.object({
		allowLlm: z.boolean().default(true),
		preferredVendorCode: z.string().trim().min(1).max(80).nullable().optional(),
	})
	.strict();
export type BundleProbeBody = { allowLlm: boolean; preferredVendorCode?: string | null | undefined; };
export type BundleProbeBodyInput = { allowLlm?: boolean | undefined; preferredVendorCode?: string | null | undefined; };

export const bundlePreviewColumnMappingSchema: z.ZodType<BundlePreviewColumnMapping, z.ZodTypeDef, BundlePreviewColumnMappingInput> = z
	.object({
		sourceColumn: z.string(),
		targetField: migrationTargetFieldSchema,
		confidence: z.number().min(0).max(1),
		decidedBy: z.enum([
			"vendor_profile",
			"deterministic",
			"inferred",
			"llm",
			"manual",
		]),
		sampleValues: z.array(z.string()).max(5).default([]),
	})
	.strict();
export type BundlePreviewColumnMapping = {
	confidence: number;
	sourceColumn: string;
	targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
		| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
		| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
		| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
		| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
		| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
		| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email" | "doctor.isActive"
		| "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category" | "service.specialty"
		| "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks" | "service.salaryPriceKopecks"
		| "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef" | "appointment.chairName"
		| "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes" | "appointment.status"
		| "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef" | "visit.doctorRef"
		| "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis" | "visit.icd10Code"
		| "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId" | "treatmentPlan.patientRef"
		| "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status" | "treatmentPlan.diagnosisIcd10"
		| "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle" | "treatmentPlan.serviceRef"
		| "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks" | "treatmentPlan.discountKopecks"
		| "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId" | "invoice.patientRef" | "invoice.visitRef"
		| "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt" | "invoice.status" | "invoice.totalPriceKopecks"
		| "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity" | "invoice.unitPriceKopecks"
		| "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef" | "payment.visitRef"
		| "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId" | "payment.parentPaymentExternalId"
		| "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId" | "toothState.patientRef"
		| "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode" | "toothState.condition"
		| "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note" | "inventoryItem.externalId"
		| "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category" | "inventoryItem.unit"
		| "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
		| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
		| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
		| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
		| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
		| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
		| "imagingStudy.sha256" | "ignore";
	decidedBy: "vendor_profile" | "deterministic" | "inferred" | "llm" | "manual";
	sampleValues: string[];
};
export type BundlePreviewColumnMappingInput = {
	confidence: number;
	sourceColumn: string;
	targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
		| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
		| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
		| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
		| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
		| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
		| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email" | "doctor.isActive"
		| "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category" | "service.specialty"
		| "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks" | "service.salaryPriceKopecks"
		| "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef" | "appointment.chairName"
		| "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes" | "appointment.status"
		| "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef" | "visit.doctorRef"
		| "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis" | "visit.icd10Code"
		| "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId" | "treatmentPlan.patientRef"
		| "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status" | "treatmentPlan.diagnosisIcd10"
		| "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle" | "treatmentPlan.serviceRef"
		| "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks" | "treatmentPlan.discountKopecks"
		| "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId" | "invoice.patientRef" | "invoice.visitRef"
		| "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt" | "invoice.status" | "invoice.totalPriceKopecks"
		| "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity" | "invoice.unitPriceKopecks"
		| "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef" | "payment.visitRef"
		| "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId" | "payment.parentPaymentExternalId"
		| "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId" | "toothState.patientRef"
		| "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode" | "toothState.condition"
		| "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note" | "inventoryItem.externalId"
		| "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category" | "inventoryItem.unit"
		| "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
		| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
		| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
		| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
		| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
		| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
		| "imagingStudy.sha256" | "ignore";
	decidedBy: "vendor_profile" | "deterministic" | "inferred" | "llm" | "manual";
	sampleValues?: string[] | undefined;
};

export const bundlePreviewSourceSchema: z.ZodType<BundlePreviewSource, z.ZodTypeDef, BundlePreviewSourceInput> = z
	.object({
		sourceKey: z.string(),
		runId: z.string().uuid().nullable(),
		detectedEntityKind: migrationBundleEntityKindSchema,
		estimatedRows: z.number().int().nonnegative(),
		columns: z.array(bundlePreviewColumnMappingSchema),
		sampleRows: z.array(z.record(z.string(), z.string())).max(10).default([]),
	})
	.strict();
export type BundlePreviewSource = {
	sourceKey: string;
	columns: {
		confidence: number;
		sourceColumn: string;
		targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
			| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
			| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
			| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
			| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
			| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
			| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
			| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
			| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
			| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
			| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
			| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
			| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
			| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
			| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
			| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
			| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
			| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
			| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
			| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
			| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
			| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
			| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
			| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
			| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
			| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
			| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
			| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
			| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
			| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
			| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
			| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
			| "imagingStudy.sha256" | "ignore";
		decidedBy: "vendor_profile" | "deterministic" | "inferred" | "llm" | "manual";
		sampleValues: string[];
	}[];
	detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
		| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
	estimatedRows: number;
	runId: string | null;
	sampleRows: Record<string, string>[];
};
export type BundlePreviewSourceInput = {
	sourceKey: string;
	columns: {
		confidence: number;
		sourceColumn: string;
		targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
			| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
			| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
			| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
			| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
			| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
			| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
			| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
			| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
			| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
			| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
			| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
			| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
			| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
			| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
			| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
			| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
			| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
			| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
			| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
			| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
			| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
			| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
			| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
			| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
			| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
			| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
			| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
			| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
			| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
			| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
			| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
			| "imagingStudy.sha256" | "ignore";
		decidedBy: "vendor_profile" | "deterministic" | "inferred" | "llm" | "manual";
		sampleValues?: string[] | undefined;
	}[];
	detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
		| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
	estimatedRows: number;
	runId: string | null;
	sampleRows?: Record<string, string>[] | undefined;
};

export const bundleProbeDryRunSummarySchema: z.ZodType<BundleProbeDryRunSummary> = z
	.object({
		estimatedPatients: z.number().int().nonnegative(),
		estimatedDoctors: z.number().int().nonnegative(),
		estimatedServices: z.number().int().nonnegative(),
		estimatedVisits: z.number().int().nonnegative(),
		estimatedInvoicesAndPayments: z.number().int().nonnegative(),
		estimatedDocumentsAndImages: z.number().int().nonnegative(),
		sourceMoneyTotalKopecks: kopecksStringSchema,
		sourceAdvancesKopecks: kopecksStringSchema,
		sourceDebtsKopecks: kopecksStringSchema,
	})
	.strict();
export type BundleProbeDryRunSummary = {
	sourceMoneyTotalKopecks: string;
	sourceAdvancesKopecks: string;
	sourceDebtsKopecks: string;
	estimatedPatients: number;
	estimatedDoctors: number;
	estimatedServices: number;
	estimatedVisits: number;
	estimatedInvoicesAndPayments: number;
	estimatedDocumentsAndImages: number;
};

export const bundleProbeResponseSchema: z.ZodType<BundleProbeResponse, z.ZodTypeDef, BundleProbeResponseInput> = z
	.object({
		bundle: migrationBundleSummarySchema,
		detectedVendorName: z.string().nullable(),
		confidenceRoute: migrationConfidenceRouteSchema,
		overallConfidence: z.number().min(0).max(1),
		dryRunPreview: bundleProbeDryRunSummarySchema,
		clarificationSession: clarificationSessionStateSchema,
		sourcesPreview: z.array(bundlePreviewSourceSchema),
		spec: migrationBundleSpecSchema,
	})
	.strict();
export type BundleProbeResponse = {
	clarificationSession: {
		policy: {
			autoApproveThreshold: number;
			criticalFieldThreshold: number;
			maxQuestionsPerSession: number;
			zeroLossFallback: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally";
		};
		totalDetectedItems: number;
		autoApprovedCount: number;
		pendingQuestions: {
			options: {
				optionId: string;
				labelRu: string;
				isRecommended: boolean;
				isSafeDontKnow: boolean;
				effect: {
					targetField?: string | undefined;
					moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
					negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
					toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
					unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
					dictionaryTargetCode?: string | undefined;
					entityRole?: string | undefined;
					deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
					deducesColumnsPattern?: string | undefined;
				};
				hintRu?: string | undefined;
			}[];
			questionId: string;
			kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
			sourceTable: string;
			priorityScore: number;
			impactRowsCount: number;
			modelConfidence: number;
			isCriticalTrigger: boolean;
			titleTemplateRu: string;
			titleRu: string;
			explanationRu: string;
			inlineExamples: string[];
			dependsOnQuestionIds: string[];
			llmFormatted: boolean;
			sourceColumn?: string | undefined;
			fullRowPeek?: {
				tableName: string;
				rowNumber: number;
				cells: Record<string, string>;
			} | undefined;
		}[];
		resolvedQuestions: {
			questionId: string;
			selectedOptionId: string;
			deduced: boolean;
			archivedToLegacyMetadata: boolean;
			legacyKey?: string | undefined;
		}[];
		deductionLog: {
			autoResolvedQuestionId: string;
			resolvedByQuestionId: string;
			inferredOptionId: string;
			reasonRu: string;
		}[];
		legacyMetadataColumns: string[];
	};
	confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
	overallConfidence: number;
	bundle: {
		status: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
		title: string;
		connectorKind: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api";
		detectedVendorCode: string | null;
		syncMode: "initial" | "delta_cutover";
		parentBundleId: string | null;
		id: string;
		updatedAt: string;
		createdAt: string;
		confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
		overallConfidence: number;
		fkGraph: {
			edges: {
				fromSourceKey: string;
				fromColumn: string;
				toSourceKey: string;
				toColumn: string;
				confidence: number;
				evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
				toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
					| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
					| undefined;
			}[];
			topologicalOrder: string[];
			unresolvedCycles: string[][];
		} | null;
	};
	detectedVendorName: string | null;
	dryRunPreview: {
		sourceMoneyTotalKopecks: string;
		sourceAdvancesKopecks: string;
		sourceDebtsKopecks: string;
		estimatedPatients: number;
		estimatedDoctors: number;
		estimatedServices: number;
		estimatedVisits: number;
		estimatedInvoicesAndPayments: number;
		estimatedDocumentsAndImages: number;
	};
	sourcesPreview: {
		sourceKey: string;
		columns: {
			confidence: number;
			sourceColumn: string;
			targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
				| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
				| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
				| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
				| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
				| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
				| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
				| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
				| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
				| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
				| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
				| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
				| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
				| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
				| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
				| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
				| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
				| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
				| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
				| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
				| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
				| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
				| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
				| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
				| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
				| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
				| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
				| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
				| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
				| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
				| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
				| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
				| "imagingStudy.sha256" | "ignore";
			decidedBy: "vendor_profile" | "deterministic" | "inferred" | "llm" | "manual";
			sampleValues: string[];
		}[];
		detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
		estimatedRows: number;
		runId: string | null;
		sampleRows: Record<string, string>[];
	}[];
	spec: {
		version: 2;
		vendorCode: string | null;
		sourceOrder: string[];
		notes?: string | null | undefined;
		allowLlm?: boolean | undefined;
		openingBalancesPolicy?: "import_as_deposit_and_debt" | "skip_balances" | "notes_only" | undefined;
		tableOverrides?: {
			sourceKey: string;
			columns: {
				sourceColumn: string;
				targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
					| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
					| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
					| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
					| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
					| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
					| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
					| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
					| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
					| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
					| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
					| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef"
					| "visit.appointmentRef" | "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus"
					| "visit.diagnosis" | "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary"
					| "treatmentPlan.externalId" | "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
					| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
					| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
					| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
					| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
					| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
					| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId"
					| "payment.patientRef" | "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind"
					| "payment.invoiceExternalId" | "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt"
					| "payment.note" | "toothState.externalId" | "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef"
					| "toothState.recordedAt" | "toothState.toothCode" | "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code"
					| "toothState.formulaBlob" | "toothState.note" | "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode"
					| "inventoryItem.name" | "inventoryItem.category" | "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty"
					| "inventoryItem.costKopecks" | "inventoryItem.priceKopecks" | "inventoryItem.lotNumber" | "inventoryItem.expirationDate"
					| "inventoryItem.notes" | "document.externalId" | "document.patientRef" | "document.visitRef" | "document.title"
					| "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath" | "document.sha256" | "document.mimeType"
					| "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef" | "imagingStudy.doctorRef" | "imagingStudy.modality"
					| "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt" | "imagingStudy.filePath"
					| "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title" | "imagingStudy.sha256" | "ignore";
			}[];
			entityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
				| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
		}[] | undefined;
		clarificationSession?: {
			policy: {
				autoApproveThreshold: number;
				criticalFieldThreshold: number;
				maxQuestionsPerSession: number;
				zeroLossFallback: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally";
			};
			totalDetectedItems: number;
			autoApprovedCount: number;
			pendingQuestions: {
				options: {
					optionId: string;
					labelRu: string;
					isRecommended: boolean;
					isSafeDontKnow: boolean;
					effect: {
						targetField?: string | undefined;
						moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
						negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
						toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
						unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
						dictionaryTargetCode?: string | undefined;
						entityRole?: string | undefined;
						deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
						deducesColumnsPattern?: string | undefined;
					};
					hintRu?: string | undefined;
				}[];
				questionId: string;
				kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
				sourceTable: string;
				priorityScore: number;
				impactRowsCount: number;
				modelConfidence: number;
				isCriticalTrigger: boolean;
				titleTemplateRu: string;
				titleRu: string;
				explanationRu: string;
				inlineExamples: string[];
				dependsOnQuestionIds: string[];
				llmFormatted: boolean;
				sourceColumn?: string | undefined;
				fullRowPeek?: {
					tableName: string;
					rowNumber: number;
					cells: Record<string, string>;
				} | undefined;
			}[];
			resolvedQuestions: {
				questionId: string;
				selectedOptionId: string;
				deduced: boolean;
				archivedToLegacyMetadata: boolean;
				legacyKey?: string | undefined;
			}[];
			deductionLog: {
				autoResolvedQuestionId: string;
				resolvedByQuestionId: string;
				inferredOptionId: string;
				reasonRu: string;
			}[];
			legacyMetadataColumns: string[];
		} | undefined;
	};
};
export type BundleProbeResponseInput = {
	clarificationSession: {
		policy: {
			autoApproveThreshold?: number | undefined;
			criticalFieldThreshold?: number | undefined;
			maxQuestionsPerSession?: number | undefined;
			zeroLossFallback?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
		};
		totalDetectedItems: number;
		autoApprovedCount: number;
		pendingQuestions: {
			options: {
				optionId: string;
				labelRu: string;
				effect: {
					targetField?: string | undefined;
					moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
					negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
					toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
					unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
					dictionaryTargetCode?: string | undefined;
					entityRole?: string | undefined;
					deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
					deducesColumnsPattern?: string | undefined;
				};
				hintRu?: string | undefined;
				isRecommended?: boolean | undefined;
				isSafeDontKnow?: boolean | undefined;
			}[];
			questionId: string;
			kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
			sourceTable: string;
			priorityScore: number;
			impactRowsCount: number;
			modelConfidence: number;
			titleTemplateRu: string;
			titleRu: string;
			explanationRu: string;
			sourceColumn?: string | undefined;
			isCriticalTrigger?: boolean | undefined;
			inlineExamples?: string[] | undefined;
			fullRowPeek?: {
				tableName: string;
				rowNumber: number;
				cells: Record<string, string>;
			} | undefined;
			dependsOnQuestionIds?: string[] | undefined;
			llmFormatted?: boolean | undefined;
		}[];
		resolvedQuestions: {
			questionId: string;
			selectedOptionId: string;
			deduced?: boolean | undefined;
			archivedToLegacyMetadata?: boolean | undefined;
			legacyKey?: string | undefined;
		}[];
		deductionLog?: {
			autoResolvedQuestionId: string;
			resolvedByQuestionId: string;
			inferredOptionId: string;
			reasonRu: string;
		}[] | undefined;
		legacyMetadataColumns?: string[] | undefined;
	};
	confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
	overallConfidence: number;
	bundle: {
		status: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
		title: string;
		connectorKind: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api";
		detectedVendorCode: string | null;
		syncMode: "initial" | "delta_cutover";
		parentBundleId: string | null;
		id: string;
		updatedAt: string;
		createdAt: string;
		confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
		overallConfidence: number;
		fkGraph: {
			edges: {
				fromSourceKey: string;
				fromColumn: string;
				toSourceKey: string;
				toColumn: string;
				confidence: number;
				evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
				toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
					| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
					| undefined;
			}[];
			topologicalOrder: string[];
			unresolvedCycles: string[][];
		} | null;
	};
	detectedVendorName: string | null;
	dryRunPreview: {
		sourceMoneyTotalKopecks: string;
		sourceAdvancesKopecks: string;
		sourceDebtsKopecks: string;
		estimatedPatients: number;
		estimatedDoctors: number;
		estimatedServices: number;
		estimatedVisits: number;
		estimatedInvoicesAndPayments: number;
		estimatedDocumentsAndImages: number;
	};
	sourcesPreview: {
		sourceKey: string;
		columns: {
			confidence: number;
			sourceColumn: string;
			targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
				| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
				| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
				| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
				| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
				| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
				| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
				| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
				| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
				| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
				| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
				| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
				| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
				| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
				| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
				| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
				| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
				| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
				| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
				| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
				| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
				| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
				| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
				| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
				| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
				| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
				| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
				| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
				| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
				| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
				| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
				| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
				| "imagingStudy.sha256" | "ignore";
			decidedBy: "vendor_profile" | "deterministic" | "inferred" | "llm" | "manual";
			sampleValues?: string[] | undefined;
		}[];
		detectedEntityKind: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
			| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown";
		estimatedRows: number;
		runId: string | null;
		sampleRows?: Record<string, string>[] | undefined;
	}[];
	spec: {
		version: 2;
		vendorCode: string | null;
		sourceOrder?: string[] | undefined;
		notes?: string | null | undefined;
		allowLlm?: boolean | undefined;
		openingBalancesPolicy?: "import_as_deposit_and_debt" | "skip_balances" | "notes_only" | undefined;
		tableOverrides?: {
			sourceKey: string;
			columns: {
				sourceColumn: string;
				targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
					| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
					| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
					| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
					| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
					| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
					| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
					| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
					| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
					| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
					| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
					| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef"
					| "visit.appointmentRef" | "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus"
					| "visit.diagnosis" | "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary"
					| "treatmentPlan.externalId" | "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
					| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
					| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
					| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
					| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
					| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
					| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId"
					| "payment.patientRef" | "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind"
					| "payment.invoiceExternalId" | "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt"
					| "payment.note" | "toothState.externalId" | "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef"
					| "toothState.recordedAt" | "toothState.toothCode" | "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code"
					| "toothState.formulaBlob" | "toothState.note" | "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode"
					| "inventoryItem.name" | "inventoryItem.category" | "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty"
					| "inventoryItem.costKopecks" | "inventoryItem.priceKopecks" | "inventoryItem.lotNumber" | "inventoryItem.expirationDate"
					| "inventoryItem.notes" | "document.externalId" | "document.patientRef" | "document.visitRef" | "document.title"
					| "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath" | "document.sha256" | "document.mimeType"
					| "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef" | "imagingStudy.doctorRef" | "imagingStudy.modality"
					| "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt" | "imagingStudy.filePath"
					| "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title" | "imagingStudy.sha256" | "ignore";
			}[];
			entityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
				| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
		}[] | undefined;
		clarificationSession?: {
			policy: {
				autoApproveThreshold?: number | undefined;
				criticalFieldThreshold?: number | undefined;
				maxQuestionsPerSession?: number | undefined;
				zeroLossFallback?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
			};
			totalDetectedItems: number;
			autoApprovedCount: number;
			pendingQuestions: {
				options: {
					optionId: string;
					labelRu: string;
					effect: {
						targetField?: string | undefined;
						moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
						negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
						toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
						unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
						dictionaryTargetCode?: string | undefined;
						entityRole?: string | undefined;
						deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
						deducesColumnsPattern?: string | undefined;
					};
					hintRu?: string | undefined;
					isRecommended?: boolean | undefined;
					isSafeDontKnow?: boolean | undefined;
				}[];
				questionId: string;
				kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
				sourceTable: string;
				priorityScore: number;
				impactRowsCount: number;
				modelConfidence: number;
				titleTemplateRu: string;
				titleRu: string;
				explanationRu: string;
				sourceColumn?: string | undefined;
				isCriticalTrigger?: boolean | undefined;
				inlineExamples?: string[] | undefined;
				fullRowPeek?: {
					tableName: string;
					rowNumber: number;
					cells: Record<string, string>;
				} | undefined;
				dependsOnQuestionIds?: string[] | undefined;
				llmFormatted?: boolean | undefined;
			}[];
			resolvedQuestions: {
				questionId: string;
				selectedOptionId: string;
				deduced?: boolean | undefined;
				archivedToLegacyMetadata?: boolean | undefined;
				legacyKey?: string | undefined;
			}[];
			deductionLog?: {
				autoResolvedQuestionId: string;
				resolvedByQuestionId: string;
				inferredOptionId: string;
				reasonRu: string;
			}[] | undefined;
			legacyMetadataColumns?: string[] | undefined;
		} | undefined;
	};
};

export const bundleClarifyBodySchema: z.ZodType<BundleClarifyBody> = z
	.object({
		answer: clarificationAnswerSubmissionSchema,
	})
	.strict();
export type BundleClarifyBody = {
	answer: {
		questionId: string;
		selectedOptionId: string;
		customTargetField?: string | undefined;
		answeredAtIso?: string | undefined;
	};
};

export const bundleClarifyResponseSchema: z.ZodType<BundleClarifyResponse, z.ZodTypeDef, BundleClarifyResponseInput> = z
	.object({
		bundle: migrationBundleSummarySchema,
		clarificationSession: clarificationSessionStateSchema,
		deducedCount: z.number().int().nonnegative(),
		readyForAutopilot: z.boolean(),
	})
	.strict();
export type BundleClarifyResponse = {
	clarificationSession: {
		policy: {
			autoApproveThreshold: number;
			criticalFieldThreshold: number;
			maxQuestionsPerSession: number;
			zeroLossFallback: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally";
		};
		totalDetectedItems: number;
		autoApprovedCount: number;
		pendingQuestions: {
			options: {
				optionId: string;
				labelRu: string;
				isRecommended: boolean;
				isSafeDontKnow: boolean;
				effect: {
					targetField?: string | undefined;
					moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
					negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
					toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
					unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
					dictionaryTargetCode?: string | undefined;
					entityRole?: string | undefined;
					deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
					deducesColumnsPattern?: string | undefined;
				};
				hintRu?: string | undefined;
			}[];
			questionId: string;
			kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
			sourceTable: string;
			priorityScore: number;
			impactRowsCount: number;
			modelConfidence: number;
			isCriticalTrigger: boolean;
			titleTemplateRu: string;
			titleRu: string;
			explanationRu: string;
			inlineExamples: string[];
			dependsOnQuestionIds: string[];
			llmFormatted: boolean;
			sourceColumn?: string | undefined;
			fullRowPeek?: {
				tableName: string;
				rowNumber: number;
				cells: Record<string, string>;
			} | undefined;
		}[];
		resolvedQuestions: {
			questionId: string;
			selectedOptionId: string;
			deduced: boolean;
			archivedToLegacyMetadata: boolean;
			legacyKey?: string | undefined;
		}[];
		deductionLog: {
			autoResolvedQuestionId: string;
			resolvedByQuestionId: string;
			inferredOptionId: string;
			reasonRu: string;
		}[];
		legacyMetadataColumns: string[];
	};
	bundle: {
		status: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
		title: string;
		connectorKind: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api";
		detectedVendorCode: string | null;
		syncMode: "initial" | "delta_cutover";
		parentBundleId: string | null;
		id: string;
		updatedAt: string;
		createdAt: string;
		confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
		overallConfidence: number;
		fkGraph: {
			edges: {
				fromSourceKey: string;
				fromColumn: string;
				toSourceKey: string;
				toColumn: string;
				confidence: number;
				evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
				toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
					| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
					| undefined;
			}[];
			topologicalOrder: string[];
			unresolvedCycles: string[][];
		} | null;
	};
	deducedCount: number;
	readyForAutopilot: boolean;
};
export type BundleClarifyResponseInput = {
	clarificationSession: {
		policy: {
			autoApproveThreshold?: number | undefined;
			criticalFieldThreshold?: number | undefined;
			maxQuestionsPerSession?: number | undefined;
			zeroLossFallback?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
		};
		totalDetectedItems: number;
		autoApprovedCount: number;
		pendingQuestions: {
			options: {
				optionId: string;
				labelRu: string;
				effect: {
					targetField?: string | undefined;
					moneyUnit?: "unknown" | "kopecks" | "rubles_decimal" | "rubles_int" | undefined;
					negativeAmountSemantics?: "refund" | "debt" | "advance_writeoff" | "error_blocking" | undefined;
					toothNotation?: "auto" | "fdi" | "universal_1_32" | "palmer" | "dentalpro_fdi_jaws" | "stomx_id_catalog" | "ru_letter_formula" | "free_text_extract" | undefined;
					unmappedHandling?: "archive_to_legacy_metadata" | "append_to_notes" | "skip_intentionally" | undefined;
					dictionaryTargetCode?: string | undefined;
					entityRole?: string | undefined;
					deducesQuestionKinds?: ("table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition")[] | undefined;
					deducesColumnsPattern?: string | undefined;
				};
				hintRu?: string | undefined;
				isRecommended?: boolean | undefined;
				isSafeDontKnow?: boolean | undefined;
			}[];
			questionId: string;
			kind: "table_role" | "column_mapping" | "money_unit" | "negative_amount_semantics" | "tooth_notation" | "dictionary_value" | "fk_relationship" | "unmapped_column_disposition";
			sourceTable: string;
			priorityScore: number;
			impactRowsCount: number;
			modelConfidence: number;
			titleTemplateRu: string;
			titleRu: string;
			explanationRu: string;
			sourceColumn?: string | undefined;
			isCriticalTrigger?: boolean | undefined;
			inlineExamples?: string[] | undefined;
			fullRowPeek?: {
				tableName: string;
				rowNumber: number;
				cells: Record<string, string>;
			} | undefined;
			dependsOnQuestionIds?: string[] | undefined;
			llmFormatted?: boolean | undefined;
		}[];
		resolvedQuestions: {
			questionId: string;
			selectedOptionId: string;
			deduced?: boolean | undefined;
			archivedToLegacyMetadata?: boolean | undefined;
			legacyKey?: string | undefined;
		}[];
		deductionLog?: {
			autoResolvedQuestionId: string;
			resolvedByQuestionId: string;
			inferredOptionId: string;
			reasonRu: string;
		}[] | undefined;
		legacyMetadataColumns?: string[] | undefined;
	};
	bundle: {
		status: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
		title: string;
		connectorKind: "file_bundle" | "mssql_ro" | "firebird_ro" | "postgres_ro" | "mysql_ro" | "odata_1c" | "cloud_api";
		detectedVendorCode: string | null;
		syncMode: "initial" | "delta_cutover";
		parentBundleId: string | null;
		id: string;
		updatedAt: string;
		createdAt: string;
		confidenceRoute: "autopilot" | "human_quiz" | "expert_table";
		overallConfidence: number;
		fkGraph: {
			edges: {
				fromSourceKey: string;
				fromColumn: string;
				toSourceKey: string;
				toColumn: string;
				confidence: number;
				evidence: "explicit_fk" | "column_naming" | "value_overlap" | "vendor_profile";
				toEntityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits"
					| "tooth_states" | "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown"
					| undefined;
			}[];
			topologicalOrder: string[];
			unresolvedCycles: string[][];
		} | null;
	};
	deducedCount: number;
	readyForAutopilot: boolean;
};

export const bundleSpecUpdateBodySchema: z.ZodType<BundleSpecUpdateBody> = z
	.object({
		vendorCode: z.string().trim().min(1).max(80).nullable().optional(),
		allowLlm: z.boolean().optional(),
		openingBalancesPolicy: migrationOpeningBalancesPolicySchema.optional(),
		notes: z.string().max(1000).nullable().optional(),
		tableOverrides: z.array(bundleTableMappingOverrideSchema).max(200),
	})
	.strict();
export type BundleSpecUpdateBody = {
	tableOverrides: {
		sourceKey: string;
		columns: {
			sourceColumn: string;
			targetField: "clinic.externalId" | "clinic.name" | "clinic.address" | "clinic.phone" | "clinic.timezone" | "clinic.chairName"
				| "familyGroup.externalId" | "familyGroup.name" | "familyGroup.headPatientRef" | "familyGroup.balanceKopecks" | "patient.externalId"
				| "patient.fullName" | "patient.lastName" | "patient.firstName" | "patient.middleName" | "patient.birthDate" | "patient.phone"
				| "patient.secondaryPhone" | "patient.email" | "patient.gender" | "patient.address" | "patient.notes" | "patient.cardNumber"
				| "patient.snils" | "patient.inn" | "patient.passport" | "patient.discountPercent" | "patient.referralSource"
				| "patient.familyGroupExternalId" | "patient.advanceBalanceKopecks" | "patient.debtBalanceKopecks" | "patient.status"
				| "patient.createdAt" | "doctor.externalId" | "doctor.fullName" | "doctor.specialty" | "doctor.phone" | "doctor.email"
				| "doctor.isActive" | "doctor.commissionPercent" | "service.externalId" | "service.code" | "service.name" | "service.category"
				| "service.specialty" | "service.durationMinutes" | "service.isActive" | "service.priceRub" | "service.priceKopecks"
				| "service.salaryPriceKopecks" | "service.code804n" | "appointment.externalId" | "appointment.patientRef" | "appointment.doctorRef"
				| "appointment.chairName" | "appointment.toothNumber" | "appointment.startsAt" | "appointment.endsAt" | "appointment.durationMinutes"
				| "appointment.status" | "appointment.reason" | "appointment.comment" | "visit.externalId" | "visit.patientRef" | "visit.appointmentRef"
				| "visit.doctorRef" | "visit.date" | "visit.complaint" | "visit.anamnesis" | "visit.objectiveStatus" | "visit.diagnosis"
				| "visit.icd10Code" | "visit.toothCode" | "visit.treatmentPlan" | "visit.doctorSummary" | "treatmentPlan.externalId"
				| "treatmentPlan.patientRef" | "treatmentPlan.doctorRef" | "treatmentPlan.title" | "treatmentPlan.status"
				| "treatmentPlan.diagnosisIcd10" | "treatmentPlan.totalPriceKopecks" | "treatmentPlan.stageName" | "treatmentPlan.itemTitle"
				| "treatmentPlan.serviceRef" | "treatmentPlan.toothCode" | "treatmentPlan.quantity" | "treatmentPlan.priceKopecks"
				| "treatmentPlan.discountKopecks" | "treatmentPlan.alternativeTier" | "treatmentPlan.planGroupExternalId" | "invoice.externalId"
				| "invoice.patientRef" | "invoice.visitRef" | "invoice.treatmentPlanRef" | "invoice.invoiceNumber" | "invoice.issuedAt"
				| "invoice.status" | "invoice.totalPriceKopecks" | "invoice.itemName" | "invoice.serviceRef" | "invoice.toothCode" | "invoice.quantity"
				| "invoice.unitPriceKopecks" | "invoice.discountPercent" | "invoice.itemTotalPriceKopecks" | "payment.externalId" | "payment.patientRef"
				| "payment.visitRef" | "payment.amountRub" | "payment.amountKopecks" | "payment.paymentKind" | "payment.invoiceExternalId"
				| "payment.parentPaymentExternalId" | "payment.method" | "payment.status" | "payment.paidAt" | "payment.note" | "toothState.externalId"
				| "toothState.patientRef" | "toothState.visitRef" | "toothState.doctorRef" | "toothState.recordedAt" | "toothState.toothCode"
				| "toothState.condition" | "toothState.surfaces" | "toothState.icd10Code" | "toothState.formulaBlob" | "toothState.note"
				| "inventoryItem.externalId" | "inventoryItem.sku" | "inventoryItem.barcode" | "inventoryItem.name" | "inventoryItem.category"
				| "inventoryItem.unit" | "inventoryItem.quantity" | "inventoryItem.minQty" | "inventoryItem.costKopecks" | "inventoryItem.priceKopecks"
				| "inventoryItem.lotNumber" | "inventoryItem.expirationDate" | "inventoryItem.notes" | "document.externalId" | "document.patientRef"
				| "document.visitRef" | "document.title" | "document.documentKind" | "document.status" | "document.signedAt" | "document.filePath"
				| "document.sha256" | "document.mimeType" | "imagingStudy.externalId" | "imagingStudy.patientRef" | "imagingStudy.visitRef"
				| "imagingStudy.doctorRef" | "imagingStudy.modality" | "imagingStudy.kind" | "imagingStudy.toothCode" | "imagingStudy.capturedAt"
				| "imagingStudy.filePath" | "imagingStudy.studyInstanceUid" | "imagingStudy.seriesInstanceUid" | "imagingStudy.title"
				| "imagingStudy.sha256" | "ignore";
		}[];
		entityKind?: "clinics" | "branches" | "doctors" | "services" | "family_groups" | "patients" | "appointments" | "visits" | "tooth_states"
			| "treatment_plans" | "invoices" | "payments" | "inventory_items" | "patient_documents" | "dicom_studies" | "unknown" | undefined;
	}[];
	vendorCode?: string | null | undefined;
	notes?: string | null | undefined;
	allowLlm?: boolean | undefined;
	openingBalancesPolicy?: "import_as_deposit_and_debt" | "skip_balances" | "notes_only" | undefined;
};

export const bundleQuarantineListQuerySchema: z.ZodType<BundleQuarantineListQuery, z.ZodTypeDef, BundleQuarantineListQueryInput> = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).default(50),
		cursor: z.string().max(200).optional(),
		onlyOpen: z.coerce.boolean().default(true),
	})
	.strict();
export type BundleQuarantineListQuery = { limit: number; onlyOpen: boolean; cursor?: string | undefined; };
export type BundleQuarantineListQueryInput = { limit?: number | undefined; cursor?: string | undefined; onlyOpen?: boolean | undefined; };

export const bundleQuarantineItemSchema: z.ZodType<BundleQuarantineItem> = z
	.object({
		id: z.string().uuid(),
		runId: z.string().uuid(),
		stagingRecordId: z.string().uuid().nullable(),
		entityKind: migrationEntityKindSchema,
		reason: migrationQuarantineReasonSchema,
		blocking: z.boolean(),
		fieldPath: z.string().nullable(),
		message: z.string(),
		suggestedFix: z.string().nullable(),
		resolution: migrationQuarantineResolutionSchema,
		sourceRowNumber: z.number().int().nullable(),
		sourceTable: z.string().nullable(),
		rawPreview: z.record(z.string(), z.string()).nullable(),
	})
	.strict();
export type BundleQuarantineItem = {
	message: string;
	entityKind: "unknown" | "patient" | "doctor" | "service" | "appointment" | "visit" | "payment" | "treatment_plan" | "tooth_state" | "document";
	sourceTable: string | null;
	id: string;
	runId: string;
	stagingRecordId: string | null;
	reason: "missing_required_field" | "unparsable_value" | "encoding_damage" | "broken_reference" | "duplicate_conflict" | "validation_failed"
		| "ambiguous_mapping" | "low_confidence" | "target_write_failed" | "row_too_large";
	blocking: boolean;
	fieldPath: string | null;
	suggestedFix: string | null;
	resolution: "open" | "resolved_imported" | "resolved_merged" | "discarded";
	sourceRowNumber: number | null;
	rawPreview: Record<string, string> | null;
};

export const bundleQuarantineListResponseSchema: z.ZodType<BundleQuarantineListResponse> = z
	.object({
		bundleId: z.string().uuid(),
		items: z.array(bundleQuarantineItemSchema),
		nextCursor: z.string().nullable(),
		openCount: z.number().int().nonnegative(),
	})
	.strict();
export type BundleQuarantineListResponse = {
	bundleId: string;
	items: {
		message: string;
		entityKind: "unknown" | "patient" | "doctor" | "service" | "appointment" | "visit" | "payment" | "treatment_plan" | "tooth_state" | "document";
		sourceTable: string | null;
		id: string;
		runId: string;
		stagingRecordId: string | null;
		reason: "missing_required_field" | "unparsable_value" | "encoding_damage" | "broken_reference" | "duplicate_conflict"
			| "validation_failed" | "ambiguous_mapping" | "low_confidence" | "target_write_failed" | "row_too_large";
		blocking: boolean;
		fieldPath: string | null;
		suggestedFix: string | null;
		resolution: "open" | "resolved_imported" | "resolved_merged" | "discarded";
		sourceRowNumber: number | null;
		rawPreview: Record<string, string> | null;
	}[];
	nextCursor: string | null;
	openCount: number;
};

export const bundleQuarantineResolveActionSchema = z.enum([
	"patch_and_retry",
	"keep_dente",
	"accept_source",
	"discard",
]);
export type BundleQuarantineResolveAction = z.infer<
	typeof bundleQuarantineResolveActionSchema
>;

export const bundleQuarantineResolveBodySchema: z.ZodType<BundleQuarantineResolveBody> = z
	.object({
		items: z
			.array(
				z
					.object({
						quarantineId: z.string().uuid(),
						action: bundleQuarantineResolveActionSchema,
						patchedFields: z
							.record(z.string().min(1).max(120), z.string().max(1000))
							.optional(),
					})
					.strict(),
			)
			.min(1)
			.max(100),
	})
	.strict();
export type BundleQuarantineResolveBody = {
	items: {
		quarantineId: string;
		action: "patch_and_retry" | "keep_dente" | "accept_source" | "discard";
		patchedFields?: Record<string, string> | undefined;
	}[];
};

export const bundleQuarantineResolveResponseSchema: z.ZodType<BundleQuarantineResolveResponse> = z
	.object({
		bundleId: z.string().uuid(),
		resolvedCount: z.number().int().nonnegative(),
		importedCount: z.number().int().nonnegative(),
		discardedCount: z.number().int().nonnegative(),
		remainingOpenCount: z.number().int().nonnegative(),
		bundleStatus: migrationBundleStatusSchema,
	})
	.strict();
export type BundleQuarantineResolveResponse = {
	bundleId: string;
	resolvedCount: number;
	importedCount: number;
	discardedCount: number;
	remainingOpenCount: number;
	bundleStatus: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
};

export const bundleReconciliationResponseSchema: z.ZodType<BundleReconciliationResponse> = z
	.object({
		bundleId: z.string().uuid(),
		balanced: z.boolean(),
		sourceMoneyTotalKopecks: kopecksStringSchema,
		loadedMoneyTotalKopecks: kopecksStringSchema,
		quarantinedMoneyTotalKopecks: kopecksStringSchema,
		sourceAdvancesKopecks: kopecksStringSchema,
		sourceDebtsKopecks: kopecksStringSchema,
		loadedAdvancesKopecks: kopecksStringSchema,
		loadedDebtsKopecks: kopecksStringSchema,
		runReports: z.array(migrationReconciliationReportSchema),
	})
	.strict();
export type BundleReconciliationResponse = {
	sourceMoneyTotalKopecks: string;
	sourceAdvancesKopecks: string;
	sourceDebtsKopecks: string;
	bundleId: string;
	balanced: boolean;
	loadedMoneyTotalKopecks: string;
	quarantinedMoneyTotalKopecks: string;
	loadedAdvancesKopecks: string;
	loadedDebtsKopecks: string;
	runReports: {
		runId: string;
		balanced: boolean;
		generatedAt: string;
		checks: {
			code: string;
			expected: number;
			title: string;
			actual: number;
			passed: boolean;
			detail: string;
		}[];
		entityBreakdown: {
			entityKind: "unknown" | "patient" | "doctor" | "service" | "appointment" | "visit" | "payment" | "treatment_plan" | "tooth_state" | "document";
			sourceRows: number;
			created: number;
			updated: number;
			duplicates: number;
			quarantined: number;
			skipped: number;
		}[];
		sourceMoneyTotalRub: number | null;
		loadedMoneyTotalRub: number | null;
		quarantinedMoneyTotalRub: number | null;
		sourceMoneyTotalKopecks?: string | undefined;
		sourceAdvancesKopecks?: string | undefined;
		sourceDebtsKopecks?: string | undefined;
		loadedMoneyTotalKopecks?: string | undefined;
		quarantinedMoneyTotalKopecks?: string | undefined;
		loadedAdvancesKopecks?: string | undefined;
		loadedDebtsKopecks?: string | undefined;
		sourceRefundsKopecks?: string | undefined;
		loadedRefundsKopecks?: string | undefined;
		actualDbPaymentsSumKopecks?: string | undefined;
		discoveredStudiesCount?: number | undefined;
		linkedStudiesCount?: number | undefined;
		unassignedStudiesCount?: number | undefined;
	}[];
};

export const bundleProgressEventSchema: z.ZodType<BundleProgressEvent> = z
	.object({
		bundleId: z.string().uuid(),
		type: z.enum([
			"snapshot",
			"phase",
			"table_progress",
			"reconciliation_ready",
			"completed",
			"error",
		]),
		status: migrationBundleStatusSchema,
		phaseTitle: z.string(),
		completedTables: z.number().int().nonnegative(),
		totalTables: z.number().int().nonnegative(),
		processedRows: z.number().int().nonnegative(),
		totalRows: z.number().int().nonnegative(),
		currentSourceKey: z.string().nullable().optional(),
		percent: z.number().min(0).max(100),
		balanced: z.boolean().nullable().optional(),
		errorMessage: z.string().nullable().optional(),
		emittedAtIso: z.string(),
	})
	.strict();
export type BundleProgressEvent = {
	status: "draft" | "completed" | "completed_with_quarantine" | "failed" | "rolled_back" | "analyzing" | "needs_clarification" | "ready_for_commit" | "running";
	type: "completed" | "snapshot" | "phase" | "table_progress" | "reconciliation_ready" | "error";
	bundleId: string;
	phaseTitle: string;
	completedTables: number;
	totalTables: number;
	processedRows: number;
	totalRows: number;
	percent: number;
	emittedAtIso: string;
	balanced?: boolean | null | undefined;
	currentSourceKey?: string | null | undefined;
	errorMessage?: string | null | undefined;
};
