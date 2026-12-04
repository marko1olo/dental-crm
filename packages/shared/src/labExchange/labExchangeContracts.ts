import { z } from "zod";

export const LAB_PARTNER_STATUS_VALUES = [
	"active",
	"paused",
	"archived",
] as const;
export type LabPartnerStatus = (typeof LAB_PARTNER_STATUS_VALUES)[number];

export const LAB_PARTNER_TOKEN_SCOPES = [
	"orders:read",
	"orders:write",
	"cad:read",
	"cad:write",
] as const;
export type LabPartnerTokenScope = (typeof LAB_PARTNER_TOKEN_SCOPES)[number];

export const LAB_REVISION_STAGE_VALUES = [
	"initial",
	"try_in",
	"correction",
	"remake_warranty",
] as const;
export type LabRevisionStage = (typeof LAB_REVISION_STAGE_VALUES)[number];

export const LAB_FAULT_PARTY_VALUES = [
	"none",
	"lab",
	"clinic_doctor",
	"patient",
] as const;
export type LabFaultParty = (typeof LAB_FAULT_PARTY_VALUES)[number];

export const LAB_SETTLEMENT_ACT_STATUS_VALUES = [
	"draft",
	"sent_to_lab",
	"disputed",
	"approved",
	"paid",
] as const;
export type LabSettlementActStatus =
	(typeof LAB_SETTLEMENT_ACT_STATUS_VALUES)[number];

export const LAB_CAD_FORMAT_VALUES = [
	"stl",
	"ply",
	"obj",
	"dcm",
	"zip",
] as const;
export type LabCadFormat = (typeof LAB_CAD_FORMAT_VALUES)[number];

export const PERIOD_YM_REGEX = /^\d{4}-\d{2}$/;

export const labCatalogPriceEntrySchema = z
	.object({
		code: z.string().trim().min(1).max(64),
		title: z.string().trim().min(1).max(200),
		priceKopecks: z.number().int().min(0).max(500_000_000),
		slaDays: z.number().int().min(0).max(365).optional(),
	})
	.strict();
export type LabCatalogPriceEntryDto = z.infer<typeof labCatalogPriceEntrySchema>;

export const createDentalLabPartnerBodySchema = z
	.object({
		name: z.string().trim().min(1).max(200),
		legalName: z.string().trim().max(250).nullable().optional(),
		inn: z.string().trim().max(32).nullable().optional(),
		contactName: z.string().trim().max(150).nullable().optional(),
		contactPhone: z.string().trim().max(64).nullable().optional(),
		contactEmail: z.string().trim().email().max(200).nullable().optional(),
		defaultSlaDays: z.number().int().min(0).max(365).default(5),
		anonymizePatientFio: z.boolean().default(true),
		catalogPricesJson: z.array(labCatalogPriceEntrySchema).max(500).default([]),
		notes: z.string().trim().max(2000).nullable().optional(),
	})
	.strict();
export type CreateDentalLabPartnerBody = z.infer<
	typeof createDentalLabPartnerBodySchema
>;

export const updateDentalLabPartnerBodySchema = z
	.object({
		name: z.string().trim().min(1).max(200).optional(),
		legalName: z.string().trim().max(250).nullable().optional(),
		inn: z.string().trim().max(32).nullable().optional(),
		contactName: z.string().trim().max(150).nullable().optional(),
		contactPhone: z.string().trim().max(64).nullable().optional(),
		contactEmail: z.string().trim().email().max(200).nullable().optional(),
		defaultSlaDays: z.number().int().min(0).max(365).optional(),
		anonymizePatientFio: z.boolean().optional(),
		catalogPricesJson: z.array(labCatalogPriceEntrySchema).max(500).optional(),
		status: z.enum(LAB_PARTNER_STATUS_VALUES).optional(),
		notes: z.string().trim().max(2000).nullable().optional(),
	})
	.strict();
export type UpdateDentalLabPartnerBody = z.infer<
	typeof updateDentalLabPartnerBodySchema
>;

export const createLabPartnerTokenBodySchema = z
	.object({
		label: z.string().trim().min(1).max(120),
		scopes: z
			.array(z.enum(LAB_PARTNER_TOKEN_SCOPES))
			.min(1)
			.max(8)
			.default(["orders:read", "orders:write", "cad:read", "cad:write"]),
		expiresInDays: z.number().int().min(1).max(365).default(90),
	})
	.strict();
export type CreateLabPartnerTokenBody = z.infer<
	typeof createLabPartnerTokenBodySchema
>;

export const assignLabOrderPartnerBodySchema = z
	.object({
		labPartnerId: z.string().uuid().nullable().optional(),
		linkedAppointmentId: z.string().uuid().nullable().optional(),
		dueDate: z.string().datetime({ offset: true }).nullable().optional(),
		labCostKopecks: z.number().int().min(0).max(500_000_000).optional(),
	})
	.strict();
export type AssignLabOrderPartnerBody = z.infer<
	typeof assignLabOrderPartnerBodySchema
>;

export const createLabOrderRevisionBodySchema = z
	.object({
		stage: z.enum(LAB_REVISION_STAGE_VALUES),
		faultParty: z.enum(LAB_FAULT_PARTY_VALUES).default("none"),
		deltaCostKopecks: z
			.number()
			.int()
			.min(-500_000_000)
			.max(500_000_000)
			.default(0),
		cadFileAssetId: z.string().uuid().nullable().optional(),
		comment: z.string().trim().max(2000).nullable().optional(),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (
			val.stage === "remake_warranty" &&
			val.faultParty === "lab" &&
			val.deltaCostKopecks !== 0
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["deltaCostKopecks"],
				message:
					"Warranty remake caused by lab fault must have deltaCostKopecks = 0",
			});
		}
	});
export type CreateLabOrderRevisionBody = z.infer<
	typeof createLabOrderRevisionBodySchema
>;

export const partnerUpdateOrderStageBodySchema = z
	.object({
		status: z
			.enum(["in_progress", "shipped", "refitting"])
			.optional(),
		stage: z.string().trim().min(1).max(80).optional(),
		labComments: z.string().trim().max(2000).nullable().optional(),
		estimatedReadyAt: z.string().datetime({ offset: true }).nullable().optional(),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (
			val.status === undefined &&
			val.stage === undefined &&
			val.labComments === undefined &&
			val.estimatedReadyAt === undefined
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "At least one update field must be provided",
			});
		}
	});
export type PartnerUpdateOrderStageBody = z.infer<
	typeof partnerUpdateOrderStageBodySchema
>;

export const generateLabSettlementActBodySchema = z
	.object({
		labPartnerId: z.string().uuid(),
		periodYm: z.string().regex(PERIOD_YM_REGEX),
		/**
		 * Если период periodYm уже закрыт в accounting_periods, разрешает
		 * провести корректировку в указанный открытый период без изменения прошлого P&L.
		 */
		postAdjustmentToOpenPeriodYm: z.string().regex(PERIOD_YM_REGEX).optional(),
		notes: z.string().trim().max(2000).nullable().optional(),
	})
	.strict();
export type GenerateLabSettlementActBody = z.infer<
	typeof generateLabSettlementActBodySchema
>;

export const approveLabSettlementActBodySchema = z
	.object({
		/**
		 * Дата проводки / открытый период, если нужно перенести корректировку
		 * в открытый период при закрытом periodYm акта.
		 */
		postAdjustmentToOpenPeriodYm: z.string().regex(PERIOD_YM_REGEX).optional(),
		notes: z.string().trim().max(2000).nullable().optional(),
	})
	.strict();
export type ApproveLabSettlementActBody = z.infer<
	typeof approveLabSettlementActBodySchema
>;

export const reconcileLabSettlementActBodySchema = z
	.object({
		bankStatementTxId: z.string().uuid(),
		postAdjustmentToOpenPeriodYm: z.string().regex(PERIOD_YM_REGEX).optional(),
		notes: z.string().trim().max(2000).nullable().optional(),
	})
	.strict();
export type ReconcileLabSettlementActBody = z.infer<
	typeof reconcileLabSettlementActBodySchema
>;

export interface AnonymizedPartnerLabOrderDto {
	id: string;
	orderNumber: string | null;
	patientCipher: string;
	patientDisplayLabel: string;
	patientSex: string | null;
	patientBirthYear: number | null;
	doctorName: string | null;
	toothFdi: string | null;
	material: string | null;
	colorVita: string | null;
	status: string;
	stage: string | null;
	dueDate: string | null;
	linkedAppointmentStartsAt: string | null;
	clinicalNotes: string | null;
	labComments: string | null;
	labCostKopecks: number;
	isWarranty: boolean;
	warrantyLiabilityType: string | null;
	createdAt: string;
	updatedAt: string | null;
}

export interface LabSlaAlertDto {
	labOrderId: string;
	orderNumber: string | null;
	labPartnerId: string | null;
	labPartnerName: string | null;
	appointmentId: string;
	appointmentStartsAt: string;
	hoursUntilAppointment: number;
	orderStatus: string;
	toothFdi: string | null;
	severity: "warning" | "critical";
	title: string;
	message: string;
}
