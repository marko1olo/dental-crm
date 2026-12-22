/**
 * packages/shared/src/finance/loyaltySchemas.ts
 *
 * Canonical Loyalty Program Zod Validation Schemas (SSOT).
 * Governed by Mandate 8b (Integer Math), Mandate 8e, and [LOY-01] Strict Coverage Ceiling.
 */

import { z } from "zod";

export const redeemPointsBodySchema = z.object({
	patientId: z.string().uuid(),
	invoiceId: z.string().uuid().optional().nullable(),
	invoiceAmountRub: z.number().positive().finite().multipleOf(0.01),
	invoiceAmountKopecks: z.number().int().positive().optional(),
	amountKopecks: z.number().int().positive().optional(),
	pointsToRedeem: z.number().positive().finite().multipleOf(0.01),
	/**
	 * [LOY-01] allowFullCoverage: Doctor Autonomy (Mandate 8e).
	 * Defaults to TRUE so doctor/clinic is never blocked from 100% coverage,
	 * while still allowing false when strict tier limit is requested.
	 */
	allowFullCoverage: z.boolean().optional().default(true),
	clientMutationId: z.string().optional(),
	description: z.string().default("Списание баллов в счет оплаты лечения"),
}).strict();

export type RedeemPointsBody = z.infer<typeof redeemPointsBodySchema>;

export const manualAccrueBodySchema = z.object({
	patientId: z.string().uuid(),
	amountPoints: z.number().positive().finite().multipleOf(0.01),
	description: z.string().min(1),
	expiresInDays: z.number().int().positive().optional().default(180),
}).strict();

export type ManualAccrueBody = z.infer<typeof manualAccrueBodySchema>;

export const accrueCashbackBodySchema = z.object({
	patientId: z.string().uuid(),
	paidAmountRub: z.number().positive().finite().multipleOf(0.01),
	invoiceId: z.string().uuid().optional().nullable(),
	paymentId: z.string().uuid().optional().nullable(),
	cashbackPercent: z.number().nonnegative().finite().max(100).optional().default(3.0),
	pointRateRub: z.number().positive().finite().multipleOf(0.01).optional().default(1.0),
	description: z.string().optional().default("Кэшбэк за оплату стоматологических услуг"),
	expiresInDays: z.number().int().positive().optional().default(180),
}).strict();

export type AccrueCashbackBody = z.infer<typeof accrueCashbackBodySchema>;

export const familyDebitBodySchema = z.object({
	sponsorPatientId: z.string().uuid(),
	targetPatientId: z.string().uuid(),
	pointsToDebit: z.number().positive().finite().multipleOf(0.01),
	description: z.string().default("Списание из семейного кошелька"),
}).strict();

export type FamilyDebitBody = z.infer<typeof familyDebitBodySchema>;

export const referralRegisterBodySchema = z.object({
	referrerPatientId: z.string().uuid(),
	invitedPatientName: z.string().min(2),
	invitedPatientPhone: z.string().optional(),
	rewardRub: z.number().positive().finite().multipleOf(0.01).default(1000),
	note: z.string().optional(),
}).strict();

export type ReferralRegisterBody = z.infer<typeof referralRegisterBodySchema>;

export const holdPointsBodySchema = z.object({
	patientId: z.string().uuid(),
	invoiceId: z.string().uuid().optional().nullable(),
	invoiceAmountRub: z.number().positive().finite().multipleOf(0.01),
	pointsToHold: z.number().positive().finite().multipleOf(0.01),
	allowFullCoverage: z.boolean().optional().default(true),
	clientMutationId: z.string().optional(),
	description: z.string().default("Холдирование баллов для кассового чека"),
}).strict();

export type HoldPointsBody = z.infer<typeof holdPointsBodySchema>;

export const confirmHoldBodySchema = z.object({
	holdId: z.string().uuid(),
	paymentId: z.string().uuid().optional().nullable(),
	clientMutationId: z.string().optional(),
}).strict();

export type ConfirmHoldBody = z.infer<typeof confirmHoldBodySchema>;

export const releaseHoldBodySchema = z.object({
	holdId: z.string().uuid(),
	reason: z.string().default("Отмена фискализации чека"),
}).strict();

export type ReleaseHoldBody = z.infer<typeof releaseHoldBodySchema>;

export const processExpiredBodySchema = z.object({
	asOfDate: z.string().datetime().optional(),
}).strict();

export type ProcessExpiredBody = z.infer<typeof processExpiredBodySchema>;

export const issueCertificateSchema = z.object({
	purchaserPatientId: z.string().uuid().optional().nullable(),
	purchaserName: z.string().optional().nullable(),
	recipientPatientId: z.string().uuid().optional().nullable(),
	recipientName: z.string().optional().nullable(),
	recipientPhone: z.string().optional().nullable(),
	nominalRub: z.number().positive(),
	nominalKopecks: z.number().int().positive().optional(),
	expiresInDays: z.number().int().positive().optional().default(365),
	paymentMethod: z.enum(["cash", "card", "sbp"]).optional().default("card"),
	notes: z.string().optional().nullable(),
}).strict();

export const issueCertificateBodySchema = issueCertificateSchema;
export type IssueCertificateBody = z.infer<typeof issueCertificateSchema>;

export const redeemCertificateSchema = z.object({
	serialNumber: z.string().min(16),
	invoiceId: z.string().uuid().optional().nullable(),
	invoiceAmountRub: z.number().positive(),
	amountToRedeemRub: z.number().positive().optional(),
	amountKopecks: z.number().int().positive().optional(),
	patientId: z.string().uuid().optional().nullable(),
	description: z.string().optional(),
}).strict();

export const redeemCertificateBodySchema = redeemCertificateSchema;
export type RedeemCertificateBody = z.infer<typeof redeemCertificateSchema>;

