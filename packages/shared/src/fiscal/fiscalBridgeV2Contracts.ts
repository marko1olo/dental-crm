/**
 * @dental/shared/fiscal — Horizon H3 & H4 Fiscal Transport, Cloud KKT, CRPT 1260,
 * POS Terminals, Real SBP Bank Adapters & Crash-Safe Payment Saga Contracts.
 */

import { z } from "zod";

// ============================================================================
// 1. FISCAL TRANSPORT ROUTER & PROVIDERS (H3 / GAP-01)
// ============================================================================

export const fiscalTransportModeSchema = z.enum([
	"local_workstation",
	"lan_kkt",
	"cloud_kkt",
]);
export type FiscalTransportMode = z.infer<typeof fiscalTransportModeSchema>;

export const localKktProviderIdSchema = z.enum([
	"atol_dto10",
	"shtrikh_m",
	"kkm_server",
	"evotor",
]);
export type LocalKktProviderId = z.infer<typeof localKktProviderIdSchema>;

export const cloudFiscalProviderIdSchema = z.enum([
	"atol_online_v5",
	"ofd_ferma",
	"orange_data",
	"cloud_kassir",
]);
export type CloudFiscalProviderId = z.infer<typeof cloudFiscalProviderIdSchema>;

export const fiscalProviderIdSchema = z.union([
	localKktProviderIdSchema,
	cloudFiscalProviderIdSchema,
]);
export type FiscalProviderId = z.infer<typeof fiscalProviderIdSchema>;

export const fiscalTransportRouteDecisionSchema = z
	.object({
		mode: fiscalTransportModeSchema,
		provider: fiscalProviderIdSchema,
		workstationId: z.string().uuid().nullable(),
		externalRequestId: z.string().min(1),
	})
	.strict();
export type FiscalTransportRouteDecision = z.infer<
	typeof fiscalTransportRouteDecisionSchema
>;

export const ofdAlertTierSchema = z.enum([
	"ok",
	"warn_ofd_lag",
	"urgent_ofd_backlog",
	"critical_fn_lock_imminent",
]);
export type OfdAlertTier = z.infer<typeof ofdAlertTierSchema>;

// ============================================================================
// 2. CRPT CHESTNY ZNAK PERMISSIVE MODE (PP RF 1944, TAG 1260) (H3)
// ============================================================================

export const crptCheckModeSchema = z.enum(["online_cdn", "local_module"]);
export type CrptCheckMode = z.infer<typeof crptCheckModeSchema>;

export const crptMarkingValidationRequestSchema = z
	.object({
		codes: z.array(z.string().min(4)).min(1).max(100),
		fiscalQueueId: z.string().uuid().optional(),
		timeoutMs: z.number().int().min(200).max(5000).optional(),
	})
	.strict();
export type CrptMarkingValidationRequest = z.infer<
	typeof crptMarkingValidationRequestSchema
>;

export interface CrptTag1260IndustryInfo {
	readonly fois: "030";
	readonly date: string;
	readonly number: "1944";
	readonly industryAttribute: string;
}

export interface CrptSingleCodeValidationResult {
	readonly code: string;
	readonly kizSha256: string;
	readonly reqId: string;
	readonly reqTimestamp: number;
	readonly checkMode: CrptCheckMode;
	readonly isAllowed: boolean;
	readonly blockReason: string | null;
	readonly inst?: string | undefined;
	readonly ver?: string | undefined;
	readonly tag1260: CrptTag1260IndustryInfo;
}

export interface CrptMarkingValidationResponse {
	readonly allAllowed: boolean;
	readonly results: readonly CrptSingleCodeValidationResult[];
}

// ============================================================================
// 3. BANKING POS TERMINALS (sb_pilot.exe / Inpas DCService / SmartPOS) (H4)
// ============================================================================

export const posCommandOperationSchema = z.enum([
	"sale",
	"refund",
	"void",
	"settlement",
]);
export type PosCommandOperation = z.infer<typeof posCommandOperationSchema>;

export const posTerminalCommandSchema = z
	.object({
		sagaId: z.string().uuid(),
		operation: posCommandOperationSchema,
		amountKopecks: z.number().int().nonnegative(),
		rrn: z.string().max(64).optional(),
		timeoutMs: z.number().int().min(1000).max(180000),
	})
	.strict();
export type PosTerminalCommand = z.infer<typeof posTerminalCommandSchema>;

export interface PosTerminalResult {
	readonly approved: boolean;
	readonly rrn?: string | undefined;
	readonly authCode?: string | undefined;
	readonly cardMask?: string | undefined;
	readonly slipText?: string | undefined;
	readonly hostCode?: string | undefined;
	readonly humanMessage: string;
}

// ============================================================================
// 4. REAL SBP NSPC BANK ADAPTER CONTRACT (H4)
// ============================================================================

export const sbpBankProviderSchema = z.enum([
	"tbank",
	"sber",
	"tochka",
	"stub_manual",
]);
export type SbpBankProvider = z.infer<typeof sbpBankProviderSchema>;

export interface SbpCreateQrRequest {
	readonly organizationId: string;
	readonly orderId: string;
	readonly amountKopecks: number;
	readonly purpose: string;
	readonly ttlSeconds?: number | undefined;
	readonly redirectUrl?: string | undefined;
	readonly idempotencyKey: string;
}

export interface SbpQrIssued {
	readonly provider: SbpBankProvider;
	readonly providerOrderId: string;
	readonly qrcId: string;
	readonly qrPayload: string;
	readonly qrImageUrl?: string | undefined;
	readonly expiresAt: string;
}

export interface SbpPollStatusRequest {
	readonly organizationId: string;
	readonly qrcId: string;
	readonly providerOrderId: string;
}

export interface SbpPaymentStatus {
	readonly provider: SbpBankProvider;
	readonly qrcId: string;
	readonly providerOrderId: string;
	readonly status: "pending" | "paid" | "expired" | "cancelled" | "failed";
	readonly amountKopecks: number;
	readonly providerTrxId?: string | undefined;
	readonly payerBankName?: string | undefined;
	readonly paidAt?: string | undefined;
}

export interface SbpRefundRequest {
	readonly organizationId: string;
	readonly qrcId: string;
	readonly providerOrderId: string;
	readonly originalTrxId: string;
	readonly refundAmountKopecks: number;
	readonly reason?: string | undefined;
	readonly idempotencyKey: string;
}

export interface SbpRefundResult {
	readonly provider: SbpBankProvider;
	readonly refundId: string;
	readonly status: "accepted" | "completed" | "rejected";
	readonly refundAmountKopecks: number;
	readonly message: string;
}

export interface SbpBankAdapter {
	readonly provider: SbpBankProvider;
	createDynamicQr(req: SbpCreateQrRequest): Promise<SbpQrIssued>;
	pollStatus(req: SbpPollStatusRequest): Promise<SbpPaymentStatus>;
	createRefund(req: SbpRefundRequest): Promise<SbpRefundResult>;
}

// ============================================================================
// 5. CRASH-SAFE PAYMENT EXECUTION SAGA (H4 / GAP-02)
// ============================================================================

export const paymentSagaOperationKindSchema = z.enum([
	"sale",
	"refund",
	"void",
]);
export type PaymentSagaOperationKind = z.infer<
	typeof paymentSagaOperationKindSchema
>;

export const paymentSagaStateSchema = z.enum([
	"INITIATED",
	"TERMINAL_PENDING",
	"TERMINAL_APPROVED",
	"TERMINAL_DECLINED",
	"RECONCILING_CRASH",
	"NEEDS_MANUAL_RECONCILIATION",
	"LEDGER_COMMITTED",
	"FISCAL_PRINTING",
	"FISCAL_DEFERRED",
	"COMPLETED",
]);
export type PaymentSagaState = z.infer<typeof paymentSagaStateSchema>;

export const paymentSagaChannelSchema = z.enum([
	"pos_sb_pilot",
	"pos_inpas",
	"pos_tbank_smartpos",
	"sbp_qr",
	"cash",
]);
export type PaymentSagaChannel = z.infer<typeof paymentSagaChannelSchema>;

export const initiatePaymentSagaInputSchema = z
	.object({
		patientId: z.string().uuid(),
		invoiceId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		workstationId: z.string().uuid().optional(),
		clientMutationId: z.string().min(1).max(128),
		operationKind: paymentSagaOperationKindSchema.default("sale"),
		paymentChannel: paymentSagaChannelSchema,
		amountKopecks: z.number().int().positive(),
		purpose: z.string().max(240).optional(),
		expiresInSeconds: z.number().int().min(30).max(3600).optional(),
	})
	.strict();
export type InitiatePaymentSagaInput = z.infer<
	typeof initiatePaymentSagaInputSchema
>;

export const confirmPaymentSagaTerminalInputSchema = z
	.object({
		approved: z.boolean(),
		providerOrderId: z.string().max(128).optional(),
		qrcId: z.string().max(128).optional(),
		providerTrxId: z.string().max(128).optional(),
		rrn: z.string().max(64).optional(),
		authCode: z.string().max(64).optional(),
		cardMask: z.string().max(32).optional(),
		slipText: z.string().max(4000).optional(),
		errorMessage: z.string().max(500).optional(),
		deferFiscalOnOffline: z.boolean().optional(),
	})
	.strict();
export type ConfirmPaymentSagaTerminalInput = z.infer<
	typeof confirmPaymentSagaTerminalInputSchema
>;

export interface PaymentExecutionSagaDto {
	readonly id: string;
	readonly organizationId: string;
	readonly workstationId: string | null;
	readonly patientId: string;
	readonly invoiceId: string | null;
	readonly visitId: string | null;
	readonly clientMutationId: string;
	readonly operationKind: PaymentSagaOperationKind;
	readonly paymentChannel: string;
	readonly amountKopecks: number;
	readonly state: PaymentSagaState;
	readonly providerOrderId: string | null;
	readonly qrcId: string | null;
	readonly providerTrxId: string | null;
	readonly rrn: string | null;
	readonly authCode: string | null;
	readonly cardMask: string | null;
	readonly slipText: string | null;
	readonly paymentId: string | null;
	readonly fiscalQueueId: string | null;
	readonly lastError: string | null;
	readonly expiresAt: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}
