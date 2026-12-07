import { z } from "zod";

/**
 * MINE-02 Zero-PHI Split:
 * Isolated Control-Plane DDL (`dente_control_plane` database — strictly separated from clinical PG18).
 * Never place these SaaS / B2B / Marketing tables inside `apps/api/drizzle/`.
 */
export const CONTROL_PLANE_DDL_SQL = `
CREATE TABLE IF NOT EXISTS "website_checkout_orders" (
	"id" uuid PRIMARY KEY,
	"tenant_id" uuid NOT NULL,
	"clinic_name" text NOT NULL,
	"inn" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"plan_code" text NOT NULL CHECK ("plan_code" IN ('solo', 'clinic', 'network')),
	"chairs_count" integer NOT NULL CHECK ("chairs_count" >= 1),
	"months" integer NOT NULL CHECK ("months" >= 1),
	"payment_method" text NOT NULL CHECK ("payment_method" IN ('sbp', 'yookassa', 'invoice_inn', 'trade_in')),
	"gross_amount_kopecks" bigint NOT NULL CHECK ("gross_amount_kopecks" >= 0),
	"trade_in_discount_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("trade_in_discount_kopecks" >= 0),
	"net_amount_kopecks" bigint NOT NULL CHECK ("net_amount_kopecks" >= 0),
	"partner_reward_kopecks" bigint NOT NULL DEFAULT 0 CHECK ("partner_reward_kopecks" >= 0),
	"referral_code" text,
	"status" text NOT NULL CHECK ("status" IN ('pending_payment', 'paid', 'failed', 'refunded')),
	"payment_url" text,
	"invoice_number" text,
	"license_token" text,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"paid_at" timestamptz
);

CREATE TABLE IF NOT EXISTS "b2b_clinic_referrals" (
	"id" uuid PRIMARY KEY,
	"partner_code" text NOT NULL UNIQUE,
	"partner_name" text NOT NULL,
	"partner_inn" text NOT NULL,
	"commission_bps" integer NOT NULL DEFAULT 2000 CHECK ("commission_bps" BETWEEN 100 AND 5000),
	"total_accrued_kopecks" bigint NOT NULL DEFAULT 0,
	"total_paid_kopecks" bigint NOT NULL DEFAULT 0,
	"referred_tenants_count" integer NOT NULL DEFAULT 0,
	"created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "legal_dpa_acceptances" (
	"id" uuid PRIMARY KEY,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE CASCADE,
	"inn" text NOT NULL,
	"dpa_version" text NOT NULL,
	"legal_basis" text NOT NULL DEFAULT '152-ФЗ ч. 3 ст. 6',
	"accepted_by_email" text NOT NULL,
	"ip_hash" text NOT NULL,
	"accepted_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "trade_in_credits" (
	"id" uuid PRIMARY KEY,
	"order_id" uuid NOT NULL REFERENCES "website_checkout_orders"("id") ON DELETE CASCADE,
	"tenant_id" uuid NOT NULL,
	"source_crm" text NOT NULL,
	"proof_ref" text NOT NULL,
	"discount_kopecks" bigint NOT NULL CHECK ("discount_kopecks" >= 0),
	"status" text NOT NULL CHECK ("status" IN ('applied', 'verified', 'rejected')),
	"created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "partner_payouts" (
	"id" uuid PRIMARY KEY,
	"partner_code" text NOT NULL REFERENCES "b2b_clinic_referrals"("partner_code") ON DELETE CASCADE,
	"amount_kopecks" bigint NOT NULL CHECK ("amount_kopecks" > 0),
	"bank_bik" text NOT NULL,
	"account_masked" text NOT NULL,
	"status" text NOT NULL CHECK ("status" IN ('requested', 'paid', 'rejected')),
	"created_at" timestamptz NOT NULL DEFAULT now(),
	"paid_at" timestamptz
);
`;

export const SaasPlanCodeSchema = z.enum(["solo", "clinic", "network"]);
export type SaasPlanCode = z.infer<typeof SaasPlanCodeSchema>;

export const SaasPaymentMethodSchema = z.enum(["sbp", "yookassa", "invoice_inn", "trade_in"]);
export type SaasPaymentMethod = z.infer<typeof SaasPaymentMethodSchema>;

export const SaasCheckoutInputSchema = z.object({
	clinicName: z.string().min(2).max(160),
	inn: z.string().regex(/^\d{10}(\d{2})?$/),
	contactEmail: z.string().email().max(160),
	contactPhone: z.string().min(7).max(32),
	planCode: SaasPlanCodeSchema,
	chairsCount: z.number().int().min(1).max(200),
	months: z.number().int().min(1).max(36).default(12),
	paymentMethod: SaasPaymentMethodSchema,
	referralCode: z.string().regex(/^[A-Z0-9_-]{3,32}$/).optional(),
	tradeInSourceCrm: z.string().min(2).max(80).optional(),
	tradeInProofRef: z.string().min(4).max(256).optional(),
	dpaAccepted: z.literal(true),
	dpaVersion: z.string().min(1).max(32).default("152fz-art6-2026.1"),
}).strict();
export type SaasCheckoutInput = z.infer<typeof SaasCheckoutInputSchema>;

export const PartnerRegisterInputSchema = z.object({
	partnerCode: z.string().regex(/^[A-Z0-9_-]{3,32}$/),
	partnerName: z.string().min(2).max(160),
	partnerInn: z.string().regex(/^\d{10}(\d{2})?$/),
}).strict();
export type PartnerRegisterInput = z.infer<typeof PartnerRegisterInputSchema>;

export const PartnerPayoutInputSchema = z.object({
	amountKopecks: z.number().int().positive(),
	bankBik: z.string().regex(/^\d{9}$/),
	accountLast4: z.string().regex(/^\d{4}$/),
}).strict();
export type PartnerPayoutInput = z.infer<typeof PartnerPayoutInputSchema>;

export interface WebsiteCheckoutOrderRecord {
	id: string;
	tenantId: string;
	clinicName: string;
	inn: string;
	contactEmail: string;
	contactPhone: string;
	planCode: SaasPlanCode;
	chairsCount: number;
	months: number;
	paymentMethod: SaasPaymentMethod;
	grossAmountKopecks: number;
	tradeInDiscountKopecks: number;
	netAmountKopecks: number;
	partnerRewardKopecks: number;
	referralCode: string | null;
	status: "pending_payment" | "paid" | "failed" | "refunded";
	paymentUrl: string | null;
	invoiceNumber: string | null;
	licenseToken: string | null;
	createdAt: string;
	paidAt: string | null;
}

export interface B2BPartnerRecord {
	id: string;
	partnerCode: string;
	partnerName: string;
	partnerInn: string;
	commissionBps: number;
	totalAccruedKopecks: number;
	totalPaidKopecks: number;
	referredTenantsCount: number;
	createdAt: string;
}

export interface LegalDpaAcceptanceRecord {
	id: string;
	tenantId: string;
	orderId: string;
	inn: string;
	dpaVersion: string;
	legalBasis: "152-ФЗ ч. 3 ст. 6";
	acceptedByEmail: string;
	ipHash: string;
	acceptedAt: string;
}

export interface TradeInCreditRecord {
	id: string;
	orderId: string;
	tenantId: string;
	sourceCrm: string;
	proofRef: string;
	discountKopecks: number;
	status: "applied" | "verified" | "rejected";
	createdAt: string;
}

export interface PartnerPayoutRecord {
	id: string;
	partnerCode: string;
	amountKopecks: number;
	bankBik: string;
	accountMasked: string;
	status: "requested" | "paid" | "rejected";
	createdAt: string;
	paidAt: string | null;
}

export interface Ed25519SaasLicenseClaims {
	tenantId: string;
	orderId: string;
	clinicName: string;
	inn: string;
	planCode: SaasPlanCode;
	chairsLimit: number;
	issuedAt: string;
	expiresAt: string;
}
