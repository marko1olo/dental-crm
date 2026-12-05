import { z } from "zod";
import { fdiToothNumberSchema } from "../schemas/installmentAndLabOrderSchemas.js";

export const implantBoneDensitySchema = z.enum(["D1", "D2", "D3", "D4"]);
export const implantPassportStatusSchema = z.enum([
	"osseointegrating",
	"ready_for_loading",
	"loaded",
	"explanted",
]);
export const osseointegrationMilestoneTypeSchema = z.enum([
	"suture_removal",
	"control_xray_1m",
	"isq_healing_abutment",
	"prosthetic_handoff",
]);
export const osseointegrationCheckpointStatusSchema = z.enum([
	"pending",
	"completed",
	"skipped",
	"failed",
]);

export const scanInstallImplantBodySchema = z
	.object({
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		toothNumber: fdiToothNumberSchema,
		rawGs1Datamatrix: z.string().trim().min(14).max(512).optional(),
		gtin: z.string().regex(/^\d{14}$/).optional(),
		lotNumber: z.string().trim().min(1).max(64).optional(),
		serialNumber: z.string().trim().min(1).max(64).nullable().optional(),
		catalogArticle: z.string().trim().min(1).max(64).nullable().optional(),
		expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
		stockItemId: z.string().uuid().nullable().optional(),
		stockBatchId: z.string().uuid().nullable().optional(),
		warehouseId: z.string().uuid().nullable().optional(),
		manufacturerName: z.string().trim().max(120).nullable().optional(),
		systemName: z.string().trim().max(120).nullable().optional(),
		diameterMm: z.number().positive().max(20).nullable().optional(),
		lengthMm: z.number().positive().max(30).nullable().optional(),
		boneDensityType: implantBoneDensitySchema.nullable().optional(),
		sinusLiftPerformed: z.boolean().optional(),
		primaryTorqueNcm: z.number().min(0).max(120).nullable().optional(),
		primaryIsq: z.number().min(1).max(100).nullable().optional(),
		expectedLoadingDate: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.nullable()
			.optional(),
		deductFromStock: z.boolean().optional(),
		enqueueMdlpMarking: z.boolean().optional(),
		updateOdontogram: z.boolean().optional(),
		warrantyMonths: z.number().int().min(0).max(600).nullable().optional(),
	})
	.strict();

export const updateImplantCheckpointBodySchema = z
	.object({
		status: osseointegrationCheckpointStatusSchema,
		isqValue: z.number().min(1).max(100).nullable().optional(),
		torqueNcm: z.number().min(0).max(120).nullable().optional(),
		clinicalNotes: z.string().trim().max(2000).nullable().optional(),
		markPassportLoaded: z.boolean().optional(),
	})
	.strict();

export const manufacturerClaimBodySchema = z
	.object({
		explantationReason: z.string().trim().min(3).max(2000),
		clinicalFindings: z.string().trim().max(4000).nullable().optional(),
		replacementStockBatchId: z.string().uuid().nullable().optional(),
	})
	.strict();

export interface PublicImplantPassportDto {
	passportId: string;
	toothNumber: number;
	gtin: string;
	lotNumber: string;
	serialNumber: string | null;
	catalogArticle: string | null;
	expiryDate: string | null;
	manufacturerName: string | null;
	systemName: string | null;
	diameterMm: number | null;
	lengthMm: number | null;
	installedAt: string;
	expectedLoadingDate: string | null;
	loadedAt: string | null;
	explantedAt: string | null;
	status: z.infer<typeof implantPassportStatusSchema>;
	clinicDisplayName: string;
	checkpoints: Array<{
		milestoneType: z.infer<typeof osseointegrationMilestoneTypeSchema>;
		dueDate: string;
		completedAt: string | null;
		status: z.infer<typeof osseointegrationCheckpointStatusSchema>;
	}>;
}

export const orthoCourseTypeSchema = z.enum([
	"aligners",
	"self_ligating_braces",
	"metal_braces",
	"ceramic_braces",
	"retention_only",
]);

export const orthoPaymentModelSchema = z.enum([
	"lump_sum_advance",
	"installment_monthly",
	"milestone_based",
]);

export const orthoMilestoneKindSchema = z.enum([
	"diagnostics",
	"hardware_fabrication",
	"installation",
	"activation",
	"retention_delivery",
]);

export const createOrthoMilestoneInputSchema = z
	.object({
		milestoneNo: z.number().int().min(1),
		title: z.string().trim().min(1).max(200),
		milestoneKind: orthoMilestoneKindSchema,
		milestonePriceKopecks: z.number().int().min(0),
		labOrderId: z.string().uuid().nullable().optional(),
		dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
	})
	.strict();

export const createOrthoCourseBodySchema = z
	.object({
		patientId: z.string().uuid(),
		treatmentPlanId: z.string().uuid().nullable().optional(),
		doctorUserId: z.string().uuid().nullable().optional(),
		courseType: orthoCourseTypeSchema,
		paymentModel: orthoPaymentModelSchema,
		totalCoursePriceKopecks: z.number().int().min(0),
		totalPaidKopecks: z.number().int().min(0).optional(),
		diagnosticsCostKopecks: z.number().int().min(0).optional(),
		manufacturedHardwareCostKopecks: z.number().int().min(0).optional(),
		activationUnitPriceKopecks: z.number().int().min(0).optional(),
		retentionDeliveredKopecks: z.number().int().min(0).optional(),
		plannedStepsCount: z.number().int().min(1).max(200),
		orthodontistAdvancePaidKopecks: z.number().int().min(0).optional(),
		milestones: z.array(createOrthoMilestoneInputSchema).max(120).optional(),
	})
	.strict();

export const completeOrthoMilestoneBodySchema = z
	.object({
		visitId: z.string().uuid().nullable().optional(),
		labOrderId: z.string().uuid().nullable().optional(),
		issueFiscalAdvanceOffsetReceipt: z.boolean().optional(),
		orthodontistEarnedIncrementKopecks: z.number().int().min(0).optional(),
		cashBoxId: z.string().uuid().nullable().optional(),
	})
	.strict();

export const orthoZozppRefundMethodSchema = z.enum([
	"cash",
	"card",
	"sbp",
	"advance_deposit",
	"bank_transfer",
]);

export const terminateOrthoZozppPreviewBodySchema = z
	.object({
		reason: z.string().trim().min(1).max(2000).optional(),
		diagnosticsCostKopecks: z.number().int().min(0).optional(),
		manufacturedHardwareCostKopecks: z.number().int().min(0).optional(),
		retentionDeliveredKopecks: z.number().int().min(0).optional(),
		includeLabActsFrom0318: z.boolean().optional(),
	})
	.strict();

export const terminateOrthoZozppExecuteBodySchema = z
	.object({
		reason: z.string().trim().min(3).max(2000),
		diagnosticsCostKopecks: z.number().int().min(0).optional(),
		manufacturedHardwareCostKopecks: z.number().int().min(0).optional(),
		retentionDeliveredKopecks: z.number().int().min(0).optional(),
		includeLabActsFrom0318: z.boolean().optional(),
		refundMethod: orthoZozppRefundMethodSchema.optional(),
		cashBoxId: z.string().uuid().nullable().optional(),
		originalPaymentId: z.string().uuid().nullable().optional(),
	})
	.strict();

export type ScanInstallImplantBody = z.infer<typeof scanInstallImplantBodySchema>;
export type UpdateImplantCheckpointBody = z.infer<
	typeof updateImplantCheckpointBodySchema
>;
export type ManufacturerClaimBody = z.infer<typeof manufacturerClaimBodySchema>;
export type CreateOrthoCourseBody = z.infer<typeof createOrthoCourseBodySchema>;
export type CompleteOrthoMilestoneBody = z.infer<
	typeof completeOrthoMilestoneBodySchema
>;
export type TerminateOrthoZozppPreviewBody = z.infer<
	typeof terminateOrthoZozppPreviewBodySchema
>;
export type TerminateOrthoZozppExecuteBody = z.infer<
	typeof terminateOrthoZozppExecuteBodySchema
>;
