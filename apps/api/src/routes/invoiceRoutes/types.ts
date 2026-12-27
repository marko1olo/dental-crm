/**
 * DENTE Dental CRM — Invoices & Work Order Billing Schemas and Types (Feature #41).
 */

import { z } from "zod";
import { priceLockResolutionPolicySchema } from "@dental/shared";
import type { getActivePriceFreezeToken } from "../../db/priceFreezeTokensQuery.js";
import type { getServiceCatalogForOrganization } from "../../db/pricelistQuery.js";
import type {
	treatmentPlanItemsNew,
	treatmentPlans,
} from "../../db/schema/clinical.js";
import type { patients } from "../../db/schema/patients.js";

export const validatePlanBodySchema = z.object({
	planId: z.string().min(1),
	planNumber: z.string().optional(),
	planTitle: z.string().optional(),
	patientId: z.string().min(1),
	patientName: z.string().optional(),
	doctorId: z.string().optional(),
	doctorFullName: z.string().optional(),
	planCreatedAtIso: z.string(),
	approvedAtIso: z.string().nullable().optional(),
	isSignedWithPatient: z.boolean().optional(),
	validityDaysLimit: z.number().int().positive().optional(),
	inflationThresholdPercent: z.number().int().positive().optional(),
	isDoctorAutonomy: z.boolean().optional(),
	items: z.array(
		z.object({
			itemId: z.string().min(1),
			toothNumber: z.union([z.number().int(), z.string()]).nullable().optional(),
			tooth_number: z.union([z.number().int(), z.string()]).nullable().optional(),
			surfaces: z.array(z.string()).optional(),
			code804n: z.string().min(1),
			nameRu: z.string().min(1),
			categoryRu: z.string().optional(),
			quantity: z.number().int().positive().default(1),
			planUnitPriceKopecks: z.number().int().nonnegative(),
			planDiscountKopecks: z.number().int().nonnegative().optional(),
			serviceId: z.string().optional(),
			stageId: z.string().optional(),
			stageTitleRu: z.string().optional(),
			doctorId: z.string().uuid().optional().nullable(),
		}).strict(),
	),
	itemResolutionOverrides: z.record(z.string(), z.string()).optional(),
	itemAnalogueSelections: z.record(z.string(), z.string()).optional(),
	adminOverrideAuthorized: z.boolean().optional(),
	adminOverrideStaffName: z.string().optional(),
	adminOverrideReason: z.string().optional(),
}).strict();

export const generateInvoiceFromPlanSchema = z.object({
	patientId: z.string().uuid(),
	planId: z.string().optional(),
	planNumber: z.string().optional(),
	planTitle: z.string().optional(),
	planCreatedAtIso: z.string().optional(),
	approvedAtIso: z.string().nullable().optional(),
	isSignedWithPatient: z.boolean().optional(),
	doctorUserId: z.string().uuid().optional(),
	documentType: z.enum(["invoice", "work_order", "completed_act"]).default("invoice"),
	items: z
		.array(
			z.object({
				itemId: z.string().optional(),
				toothNumber: z.union([z.number().int(), z.string()]).nullable().optional(),
				tooth_number: z.union([z.number().int(), z.string()]).nullable().optional(),
				surfaces: z.array(z.string()).optional().default([]),
				code804n: z.string().optional(),
				nameRu: z.string().min(1),
				categoryRu: z.string().optional(),
				quantity: z.number().int().positive().default(1),
				planUnitPriceRub: z.number().nonnegative().optional(),
				effectiveUnitPriceRub: z.number().nonnegative().optional(),
				unitPriceRub: z.number().nonnegative().optional(),
				priceRub: z.number().nonnegative().optional(),
				discountRub: z.number().nonnegative().optional(),
				resolutionPolicy: priceLockResolutionPolicySchema.default("LOCK_ORIGINAL_PRICE"),
				serviceId: z.string().optional(),
				analogueServiceId: z.string().optional(),
				doctorId: z.string().uuid().optional().nullable(),
			})
				.strict()
				.transform((item) => {
					if (
						item.priceRub !== undefined &&
						item.unitPriceRub === undefined &&
						item.planUnitPriceRub === undefined
					) {
						return { ...item, unitPriceRub: item.priceRub };
					}
					return item;
				}),
		)
		.min(1),
	adminOverridePin: z.string().optional(),
	adminOverrideReason: z.string().optional(),
	allowUnplannedServices: z.boolean().optional().default(true),
	notes: z.string().optional(),
	clientMutationId: z.string().optional(),
}).strict();

export const invoiceListQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		status: z.string().optional(),
		limit: z.coerce.number().int().min(1).max(500).optional().default(100),
		cursorUpdatedAt: z.string().trim().min(1).max(80).optional(),
		cursorId: z.string().uuid().optional(),
		sortBy: z.enum(["createdAt", "updatedAt"]).optional(),
	})
	.strict()
	.superRefine((val, ctx) => {
		const hasTs = val.cursorUpdatedAt !== undefined;
		const hasId = val.cursorId !== undefined;
		if (hasTs !== hasId) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "cursorUpdatedAt и cursorId должны передаваться вместе.",
			});
		}
		if (
			hasTs &&
			val.cursorUpdatedAt &&
			(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/i.test(
				val.cursorUpdatedAt,
			) ||
				Number.isNaN(Date.parse(val.cursorUpdatedAt)))
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["cursorUpdatedAt"],
				message: "Некорректный формат даты cursorUpdatedAt.",
			});
		}
	});

export const updateInvoiceSchema = z
	.object({
		status: z.enum(["draft", "issued", "cancelled", "voided"]).optional(),
		visitId: z.string().uuid().nullable().optional(),
		totalPriceKopecks: z.number().int().nonnegative().optional(),
		expectedUpdatedAt: z.string().trim().min(1).max(80).optional(),
	})
	.strict();

export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>;

export const createInvoiceItemSchema = z.object({
	serviceId: z.string().optional().nullable(),
	serviceCode: z.string().optional().nullable(),
	serviceName: z.string().optional().nullable(),
	code804n: z.string().optional().nullable(),
	title: z.string().optional().nullable(),
	nameRu: z.string().optional().nullable(),
	toothNumber: z.union([z.number().int(), z.string()]).optional().nullable(),
	toothCode: z.string().optional().nullable(),
	priceKopecks: z.number().int().nonnegative().optional().nullable(),
	priceRub: z.number().nonnegative().optional().nullable(),
	unitPriceRub: z.number().nonnegative().optional().nullable(),
	quantity: z.number().positive().default(1),
	discountPercent: z.number().min(0).max(100).optional().default(0),
	discountRub: z.number().min(0).optional().default(0),
	totalRub: z.number().nonnegative().optional().nullable(),
}).strict();

export const createInvoiceSchema = z.object({
	visitId: z.string().uuid().optional().nullable(),
	patientId: z.string().uuid("Некорректный UUID пациента"),
	doctorId: z.string().uuid().optional().nullable(),
	totalAmountRub: z.number().nonnegative().optional(),
	totalAmountKopecks: z.number().int().nonnegative().optional(),
	discountRub: z.number().min(0).optional().default(0),
	discountPercent: z.number().min(0).max(100).optional().default(0),
	status: z.enum(["draft", "issued"]).optional().default("issued"),
	documentType: z.enum(["invoice", "work_order", "completed_act"]).optional().default("invoice"),
	notes: z.string().optional().nullable(),
	clientMutationId: z.string().optional(),
	items: z.array(createInvoiceItemSchema).default([]),
}).strict();

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type CreateInvoiceItemInput = z.infer<typeof createInvoiceItemSchema>;

export type ValidatePlanBody = z.infer<typeof validatePlanBodySchema>;
export type GenerateInvoiceFromPlanBody = z.infer<typeof generateInvoiceFromPlanSchema>;
export type GenerateInvoiceItemInput = GenerateInvoiceFromPlanBody["items"][number];
export type InvoiceListQuery = z.infer<typeof invoiceListQuerySchema>;

export type CatalogRow = Awaited<ReturnType<typeof getServiceCatalogForOrganization>>[number];
export type PriceFreezeTokenResult = Awaited<ReturnType<typeof getActivePriceFreezeToken>>;
export type FrozenPriceItem = NonNullable<PriceFreezeTokenResult>["frozenPrices"][number];
export type TreatmentPlanRow = typeof treatmentPlans.$inferSelect;
export type TreatmentPlanItemRow = typeof treatmentPlanItemsNew.$inferSelect;
export type PatientRow = typeof patients.$inferSelect;
