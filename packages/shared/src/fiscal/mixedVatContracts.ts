import { z } from "zod";
import {
	ffd12PaymentMethodSchema,
	ffd12PaymentSubjectSchema,
	ffd12QuantityMeasureSchema,
	ffd12VatRateSchema,
	type Ffd12PaymentSubject,
	type Ffd12VatRate,
} from "./ffd12Types.js";

export const mixedVatTaxSystemSchema = z.enum([
	"osn",
	"usn_income",
	"usn_income_expense",
	"eshn",
	"patent",
]);
export type MixedVatTaxSystem = z.infer<typeof mixedVatTaxSystemSchema>;

export const usnVatRegimeSchema = z.enum([
	"exempt",
	"usn_5",
	"usn_7",
	"standard_10_22",
	"standard_10_20",
]);
export type UsnVatRegime = z.infer<typeof usnVatRegimeSchema>;

export const fiscalCategorySchema = z.enum([
	"medical_service",
	"retail_goods",
	"marked_goods",
	"advance_deposit",
	"lab_work",
]);
export type FiscalCategory = z.infer<typeof fiscalCategorySchema>;

export const clinicTaxProfileSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	clinicId: z.string().uuid().nullable(),
	taxSystem: mixedVatTaxSystemSchema,
	usnVatRegime: usnVatRegimeSchema,
	medicalVatExempt: z.boolean(),
	retailDefaultVatRate: ffd12VatRateSchema,
	roundingPolicy: z.string().min(1),
	effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
}).strict();
export type ClinicTaxProfile = z.infer<typeof clinicTaxProfileSchema>;

export const upsertClinicTaxProfileSchema = z.object({
	clinicId: z.string().uuid().nullable().optional(),
	taxSystem: mixedVatTaxSystemSchema,
	usnVatRegime: usnVatRegimeSchema,
	medicalVatExempt: z.boolean().default(true),
	retailDefaultVatRate: ffd12VatRateSchema,
	effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).strict();
export type UpsertClinicTaxProfileInput = z.infer<typeof upsertClinicTaxProfileSchema>;

export const mixedReceiptTenderBreakdownSchema = z.object({
	cashKopecks: z.number().int().nonnegative().default(0),
	cardKopecks: z.number().int().nonnegative().default(0),
	sbpKopecks: z.number().int().nonnegative().default(0),
	advanceKopecks: z.number().int().nonnegative().default(0),
	creditKopecks: z.number().int().nonnegative().default(0),
}).strict();
export type MixedReceiptTenderBreakdown = z.infer<typeof mixedReceiptTenderBreakdownSchema>;

export const mixedReceiptLineInputSchema = z.object({
	lineId: z.string().min(1),
	invoiceItemId: z.string().uuid().optional(),
	serviceCatalogItemId: z.string().uuid().optional(),
	name: z.string().min(1).max(240),
	fiscalCategory: fiscalCategorySchema.default("medical_service"),
	paymentSubject: ffd12PaymentSubjectSchema.optional(),
	paymentMethod: ffd12PaymentMethodSchema.optional(),
	measure: ffd12QuantityMeasureSchema.optional(),
	vatRateOverride: ffd12VatRateSchema.nullable().optional(),
	unitPriceKopecks: z.number().int().nonnegative(),
	quantity: z.number().int().positive().default(1),
	lineDiscountKopecks: z.number().int().nonnegative().default(0),
	allowCheckDiscount: z.boolean().default(true),
	isMedicalTaxDeductible: z.boolean().default(true),
	taxDeductionCode: z.enum(["01", "02"]).nullable().optional(),
	markingCode: z.string().max(512).nullable().optional(),
}).strict();
export type MixedReceiptLineInputSchemaType = z.infer<typeof mixedReceiptLineInputSchema>;

export const mixedReceiptPreviewRequestSchema = z.object({
	clinicId: z.string().uuid().nullable().optional(),
	operationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	globalDiscountKopecks: z.number().int().nonnegative().default(0),
	loyaltyBonusKopecks: z.number().int().nonnegative().default(0),
	tenders: mixedReceiptTenderBreakdownSchema,
	items: z.array(mixedReceiptLineInputSchema).min(1),
}).strict();
export type MixedReceiptPreviewRequest = z.infer<typeof mixedReceiptPreviewRequestSchema>;

export const refundItemAllocationRequestSchema = z.object({
	allocationId: z.string().uuid(),
	refundAmountKopecks: z.number().int().positive(),
}).strict();

export const refundByItemsPreviewRequestSchema = z.object({
	paymentId: z.string().uuid(),
	items: z.array(refundItemAllocationRequestSchema).min(1),
}).strict();
export type RefundByItemsPreviewRequest = z.infer<typeof refundByItemsPreviewRequestSchema>;

export const fiscalSagaOperationTypeSchema = z.enum([
	"sell",
	"sell_return",
	"sell_correction",
	"sell_return_correction",
]);
export type FiscalSagaOperationType = z.infer<typeof fiscalSagaOperationTypeSchema>;

export const fiscalSagaStateSchema = z.enum([
	"INITIATED",
	"LOCAL_RESERVED",
	"EXTERNAL_PENDING",
	"KKT_UNKNOWN_TIMEOUT",
	"FN_ARCHIVE_PROBED",
	"FISCAL_CONFIRMED",
	"SELF_CORRECTION_ISSUED",
	"FAILED_REVERSIBLE",
	"DEAD_LETTER_NEEDS_OPERATOR",
]);
export type FiscalSagaState = z.infer<typeof fiscalSagaStateSchema>;

export const probeFnRequestSchema = z.object({
	atolUuidProbeStatus: z
		.enum(["confirmed", "not_found_404", "pending", "error"])
		.optional(),
	fnArchiveMatch: z
		.object({
			fnNumber: z.string().min(1),
			fdNumber: z.number().int().positive(),
			fpd: z.string().min(1),
			fiscalSign: z.string().min(1).optional(),
			totalKopecks: z.number().int().nonnegative(),
			payloadSha256: z.string().min(1),
		})
		.strict()
		.optional(),
}).strict();
export type ProbeFnRequest = z.infer<typeof probeFnRequestSchema>;

export const issueCorrectionReceiptRequestSchema = z.object({
	correctionBasis: z.enum(["self_detected", "fns_prescription"]).default("self_detected"),
	prescriptionDocumentNumber: z.string().max(120).optional(),
	prescriptionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	additionalAttribute1192: z.string().max(16).optional(),
}).strict();
export type IssueCorrectionReceiptRequest = z.infer<typeof issueCorrectionReceiptRequestSchema>;

export const branchLeaseEscrowRequestItemSchema = z.object({
	walletSourceType: z.enum(["family_group", "patient_advance"]),
	walletId: z.string().uuid(),
	requestedReserveKopecks: z.number().int().nonnegative(),
}).strict();
export type BranchLeaseEscrowRequestItem = z.infer<typeof branchLeaseEscrowRequestItemSchema>;

export const branchOfflineLeaseRefreshRequestSchema = z.object({
	clinicId: z.string().uuid(),
	deviceId: z.string().min(1).max(128),
	ttlMinutes: z.number().int().min(15).max(1440).default(240),
	maxOfflineReceipts: z.number().int().min(1).max(5000).default(500),
	escrowRequests: z.array(branchLeaseEscrowRequestItemSchema).default([]),
}).strict();
export type BranchOfflineLeaseRefreshRequest = z.infer<
	typeof branchOfflineLeaseRefreshRequestSchema
>;

export const branchOfflineLeaseSettleItemSchema = z.object({
	mutationId: z.string().min(1).max(128),
	walletSourceType: z.enum(["family_group", "patient_advance"]),
	walletId: z.string().uuid(),
	spentKopecks: z.number().int().nonnegative(),
}).strict();

export const branchOfflineLeaseSettleRequestSchema = z.object({
	leaseId: z.string().uuid(),
	mutations: z.array(branchOfflineLeaseSettleItemSchema),
	releaseUnusedEscrow: z.boolean().default(true),
}).strict();
export type BranchOfflineLeaseSettleRequest = z.infer<
	typeof branchOfflineLeaseSettleRequestSchema
>;

export const branchOfflineLeaseRevokeRequestSchema = z.object({
	leaseId: z.string().uuid(),
	reason: z.string().min(3).max(240),
}).strict();
export type BranchOfflineLeaseRevokeRequest = z.infer<
	typeof branchOfflineLeaseRevokeRequestSchema
>;

export const fleetUpgradeStageSchema = z.enum([
	"preflight_check",
	"shadow_dry_run",
	"canary_applying",
	"boot_verifying",
	"committed",
	"rolled_back",
	"quarantined",
	"blocked_safety_gate",
]);
export type FleetUpgradeStage = z.infer<typeof fleetUpgradeStageSchema>;

export const fleetUpgradeEventInputSchema = z.object({
	clinicId: z.string().uuid().nullable().optional(),
	nodeId: z.string().uuid().nullable().optional(),
	deviceId: z.string().min(1).max(128),
	targetVersion: z.string().min(1).max(64),
	previousVersion: z.string().max(64).nullable().optional(),
	targetSlot: z.enum(["slot_a", "slot_b"]),
	stage: fleetUpgradeStageSchema,
	migrationHead: z.string().max(128).nullable().optional(),
	freeDiskBytes: z.number().int().nonnegative().nullable().optional(),
	pgdataSizeBytes: z.number().int().nonnegative().nullable().optional(),
	backupPath: z.string().max(512).nullable().optional(),
	rollbackReason: z.string().max(512).nullable().optional(),
	details: z
		.object({
			activeSagasBlocked: z.number().int().nonnegative().optional(),
			shadowDryRunDurationMs: z.number().int().nonnegative().optional(),
			healthReadyStatus: z.number().int().nonnegative().optional(),
			quarantinedVersion: z.string().max(64).optional(),
		})
		.strict()
		.optional(),
}).strict();
export type FleetUpgradeEventInput = z.infer<typeof fleetUpgradeEventInputSchema>;

export interface ResolvedPositionTaxation {
	readonly fiscalCategory: FiscalCategory;
	readonly paymentSubject: Ffd12PaymentSubject;
	readonly tag1212: number;
	readonly vatRate: Ffd12VatRate;
	readonly tag1199: number;
	readonly isMedicalTaxDeductible: boolean;
	readonly taxDeductionCode: "01" | "02" | null;
}

export interface MixedReceiptAllocatedLineResult {
	readonly sourceLineId: string;
	readonly invoiceItemId?: string | undefined;
	readonly serviceCatalogItemId?: string | undefined;
	readonly name: string;
	readonly fiscalCategory: FiscalCategory;
	readonly paymentSubject: Ffd12PaymentSubject;
	readonly tag1212: number;
	readonly vatRate: Ffd12VatRate;
	readonly tag1199: number;
	readonly quantity: number;
	readonly quantityMilli: number;
	readonly unitPriceKopecks: number;
	readonly lineGrossKopecks: number;
	readonly lineDiscountKopecks: number;
	readonly lineBonusKopecks: number;
	readonly lineNetKopecks: number;
	readonly vatAmountKopecks: number;
	readonly tenders: MixedReceiptTenderBreakdown;
	readonly isMedicalTaxDeductible: boolean;
	readonly taxDeductionCode: "01" | "02" | null;
	readonly markingCode: string | null;
}
