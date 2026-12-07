/**
 * labExchangeSchemas.ts — Контракты и Zod-валидаторы цифровой биржи ЗТЛ.
 */

import { z } from "zod";
import type { LabSlaAlertDto } from "@dental/shared";

export type { LabSlaAlertDto };

export const labPartnerStatusSchema = z.enum(["active", "paused", "archived"]);
export const labRevisionStageSchema = z.enum([
	"initial",
	"try_in",
	"correction",
	"remake_warranty",
]);
export const labFaultPartySchema = z.enum(["clinic", "lab", "patient", "none"]);
export const labSettlementActStatusSchema = z.enum([
	"draft",
	"approved",
	"paid",
	"disputed",
]);
export const labCadFormatSchema = z.enum(["stl", "ply", "obj", "dcm", "zip"]);

export const labPartnerDtoSchema = z.object({
	id: z.string(),
	organizationId: z.string().optional(),
	name: z.string(),
	legalName: z.string().nullable().optional(),
	inn: z.string().nullable().optional(),
	contactPhone: z.string().nullable().optional(),
	contactEmail: z.string().nullable().optional(),
	contactName: z.string().nullable().optional(),
	status: labPartnerStatusSchema.optional().default("active"),
	anonymizePatientFio: z.boolean().optional().default(true),
	defaultSlaDays: z.number().int().optional().default(5),
	notes: z.string().nullable().optional(),
	createdAt: z.string().optional(),
});

export type LabPartnerDto = z.infer<typeof labPartnerDtoSchema>;

export const labPartnersListResponseSchema = z.object({
	partners: z.array(labPartnerDtoSchema),
});

export const labPartnerSingleResponseSchema = z.object({
	partner: labPartnerDtoSchema,
});

export const labPartnerTokenDtoSchema = z.object({
	id: z.string(),
	labPartnerId: z.string().optional(),
	label: z.string(),
	tokenPrefix: z.string().optional(),
	scope: z.string().optional(),
	scopes: z.array(z.string()).optional(),
	expiresAt: z.string().nullable().optional(),
	revokedAt: z.string().nullable().optional(),
	lastUsedAt: z.string().nullable().optional(),
	createdAt: z.string().optional(),
});

export type LabPartnerTokenDto = z.infer<typeof labPartnerTokenDtoSchema>;

export const labPartnerTokensListResponseSchema = z.object({
	tokens: z.array(labPartnerTokenDtoSchema),
});

export const createLabPartnerTokenResponseSchema = z.object({
	token: labPartnerTokenDtoSchema,
	rawToken: z.string(),
});

export const labOrderRevisionDtoSchema = z.object({
	id: z.string(),
	labOrderId: z.string(),
	revisionNumber: z.number().int().optional(),
	stage: labRevisionStageSchema,
	faultParty: labFaultPartySchema.nullable().optional(),
	comment: z.string().nullable().optional(),
	cadAssetId: z.string().nullable().optional(),
	cadFileName: z.string().nullable().optional(),
	cadFormat: labCadFormatSchema.nullable().optional(),
	createdByRole: z.string().optional(),
	createdAt: z.string(),
});

export type LabOrderRevisionDto = z.infer<typeof labOrderRevisionDtoSchema>;

export const labOrderRevisionsListResponseSchema = z.object({
	revisions: z.array(labOrderRevisionDtoSchema),
});

export const labOrderRevisionSingleResponseSchema = z.object({
	revision: labOrderRevisionDtoSchema,
});

export const labSlaAlertDtoSchema = z.object({
	labOrderId: z.string(),
	orderNumber: z.string().nullable(),
	labPartnerId: z.string().nullable(),
	labPartnerName: z.string().nullable(),
	appointmentId: z.string(),
	appointmentStartsAt: z.string(),
	hoursUntilAppointment: z.number(),
	orderStatus: z.string(),
	toothFdi: z.string().nullable(),
	severity: z.enum(["warning", "critical"]),
	title: z.string(),
	message: z.string(),
});

export const labSlaAlertsResponseSchema = z.object({
	alerts: z.array(labSlaAlertDtoSchema),
});

export const labSettlementActDtoSchema = z.object({
	id: z.string(),
	actNumber: z.string(),
	labPartnerId: z.string(),
	labPartnerName: z.string().optional(),
	periodYm: z.string(),
	ordersCount: z.number().int().optional().default(0),
	grossCostKopecks: z.number().int(),
	warrantyDeductionKopecks: z.number().int(),
	netPayableKopecks: z.number().int(),
	status: labSettlementActStatusSchema,
	approvedAt: z.string().nullable().optional(),
	paidAt: z.string().nullable().optional(),
	paymentReference: z.string().nullable().optional(),
	notes: z.string().nullable().optional(),
	createdAt: z.string().optional(),
});

export type LabSettlementActDto = z.infer<typeof labSettlementActDtoSchema>;

export const labSettlementActsListResponseSchema = z.object({
	acts: z.array(labSettlementActDtoSchema),
});

export const labSettlementActSingleResponseSchema = z.object({
	act: labSettlementActDtoSchema,
});

export const cadStreamUploadResponseSchema = z.object({
	asset: z
		.object({
			id: z.string(),
			fileName: z.string().optional(),
			sha256: z.string().optional(),
			byteLength: z.number().int().optional(),
		})
		.optional(),
	revision: labOrderRevisionDtoSchema.optional(),
});

export const revokeTokenResponseSchema = z.object({
	ok: z.boolean().optional(),
	token: labPartnerTokenDtoSchema.optional(),
});

export const assignOrderPartnerResponseSchema = z.object({
	order: z.record(z.unknown()).optional(),
});
