/**
 * w18FiscalClearingSchemas.ts — Shared Zod contracts for Wave W18 (DDL 0344):
 * - Two-phase PaymentFiscalSaga + MINE-27 24h FN guard + ordered FFD 1.2 TLV tags
 * - 3-branch A->B->C interbranch clearing & monthly mutual settlement acts
 * - Streaming bank acquiring reconciliation (CSV/XLSX/JSON)
 */

import { z } from "zod";
import {
	ffd12TaxationSystemSchema,
} from "../fiscal/ffd12Types.js";
import {
	mixedReceiptLineInputSchema,
	mixedReceiptTenderBreakdownSchema,
} from "../fiscal/mixedVatContracts.js";

const KOP_INPUT_SCHEMA = z.union([
	z.number().int().nonnegative(),
	z.string().regex(/^(?:0|[1-9][0-9]*)$/),
]);

const POSITIVE_KOP_INPUT_SCHEMA = z.union([
	z.number().int().positive(),
	z.string().regex(/^[1-9][0-9]*$/),
]);

export const w18SagaOperationTypeSchema = z.enum([
	"income",
	"income_return",
	"income_correction",
	"income_return_correction",
]);
export type W18SagaOperationType = z.infer<typeof w18SagaOperationTypeSchema>;

export const w18SagaJobStateSchema = z.enum([
	"LOCAL_RESERVED",
	"KKT_DISPATCHING",
	"KKT_UNKNOWN_TIMEOUT",
	"FISCAL_CONFIRMED",
	"SHIFT_ROTATION_REQUIRED",
	"FAILED_REVERSIBLE",
	"DEAD_LETTER",
]);
export type W18SagaJobState = z.infer<typeof w18SagaJobStateSchema>;

export const w18ExecuteFiscalSagaRequestSchema = z
	.object({
		clinicId: z.string().uuid(),
		paymentId: z.string().uuid().optional(),
		invoiceId: z.string().uuid().optional(),
		idempotencyKey: z.string().min(8).max(128).optional(),
		operationType: w18SagaOperationTypeSchema.default("income"),
		taxationSystem: ffd12TaxationSystemSchema.optional(),
		cashierFullName: z.string().min(1).max(160).optional(),
		customerContact: z.string().max(160).optional(),
		shiftOpenedAt: z.string().datetime({ offset: true }).nullable().optional(),
		autoRotateShift: z.boolean().default(true),
		globalDiscountKopecks: KOP_INPUT_SCHEMA.default(0),
		loyaltyBonusKopecks: KOP_INPUT_SCHEMA.default(0),
		tenders: mixedReceiptTenderBreakdownSchema,
		items: z.array(mixedReceiptLineInputSchema).min(1).max(200),
		kktRegNumber: z.string().max(64).optional(),
		fnSerial: z.string().max(64).optional(),
	})
	.strict();
export type W18ExecuteFiscalSagaRequest = z.infer<typeof w18ExecuteFiscalSagaRequestSchema>;

export const w18RetryFiscalSagaParamsSchema = z
	.object({
		jobId: z.string().uuid(),
	})
	.strict();

export const w18RetryFiscalSagaBodySchema = z
	.object({
		shiftOpenedAt: z.string().datetime({ offset: true }).nullable().optional(),
		autoRotateShift: z.boolean().default(true),
	})
	.strict();

export const w18FiscalJobDtoSchema = z
	.object({
		id: z.string().uuid(),
		clinicId: z.string().uuid(),
		paymentId: z.string().uuid().nullable(),
		invoiceId: z.string().uuid().nullable(),
		idempotencyKey: z.string(),
		operationType: w18SagaOperationTypeSchema,
		state: w18SagaJobStateSchema,
		attempts: z.number().int().nonnegative(),
		lastKktError: z.string().nullable(),
		fdNumber: z.string().nullable(),
		fpd: z.string().nullable(),
		fnSerial: z.string().nullable(),
		kktRegNumber: z.string().nullable(),
		fiscalReceiptNumber: z.string().nullable(),
		receiptTotalKopecks: z.string(),
		tlvTagsOrder: z.array(z.number().int()),
		shiftAutoRotated: z.boolean(),
		fiscalizedAt: z.string().nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.strict();
export type W18FiscalJobDto = z.infer<typeof w18FiscalJobDtoSchema>;

export const w18ClearingKindSchema = z.enum([
	"cross_branch_advance",
	"cross_branch_treatment",
	"chain_clearing_hop",
	"mutual_offset",
]);
export type W18ClearingKind = z.infer<typeof w18ClearingKindSchema>;

export const w18CreateClearingChainRequestSchema = z
	.object({
		fromClinicId: z.string().uuid(),
		viaClinicId: z.string().uuid().nullable().optional(),
		toClinicId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		paymentId: z.string().uuid().nullable().optional(),
		amountKopecks: POSITIVE_KOP_INPUT_SCHEMA,
		kind: w18ClearingKindSchema.default("cross_branch_treatment"),
		businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		memo: z.string().max(400).optional(),
	})
	.strict();
export type W18CreateClearingChainRequest = z.infer<typeof w18CreateClearingChainRequestSchema>;

export const w18SettleClearingBatchRequestSchema = z
	.object({
		clinicId: z.string().uuid(),
		fromClinicId: z.string().uuid(),
		toClinicId: z.string().uuid(),
		periodYm: z.string().regex(/^\d{4}-\d{2}$/),
		actNumber: z.string().min(1).max(64).optional(),
		notes: z.string().max(500).optional(),
	})
	.strict();
export type W18SettleClearingBatchRequest = z.infer<typeof w18SettleClearingBatchRequestSchema>;

export const w18AcquiringFormatSchema = z.enum(["csv", "xlsx", "json"]);
export type W18AcquiringFormat = z.infer<typeof w18AcquiringFormatSchema>;

export const w18AcquiringDiscrepancyStatusSchema = z.enum([
	"matched",
	"missing_in_crm_bank_has_money",
	"missing_in_bank_crm_fake_paid",
	"amount_mismatch",
]);
export type W18AcquiringDiscrepancyStatus = z.infer<typeof w18AcquiringDiscrepancyStatusSchema>;

export const w18AcquiringUploadRequestSchema = z
	.object({
		clinicId: z.string().uuid(),
		bankProvider: z.string().min(2).max(64).default("sberbank"),
		sourceFormat: w18AcquiringFormatSchema,
		sourceFilename: z.string().min(1).max(255),
		reconciliationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		contentBase64: z.string().min(1),
	})
	.strict();
export type W18AcquiringUploadRequest = z.infer<typeof w18AcquiringUploadRequestSchema>;
