import { z } from "zod";
import { dentalSpecialtySchema } from "../schemas/aiAndEgiszSchemas.js";

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const networkPeriodBoundarySchema = z.union([
	z.string().regex(CALENDAR_DATE_PATTERN, "Ожидается дата в формате YYYY-MM-DD"),
	z.string().datetime({ offset: true }),
]);

export const networkClinicIdParamSchema = z
	.object({
		clinicId: z.string().uuid("Некорректный UUID филиала"),
	})
	.strict();

export const networkConsolidatedPnlQuerySchema = z
	.object({
		from: networkPeriodBoundarySchema.optional(),
		to: networkPeriodBoundarySchema.optional(),
		clinicIds: z
			.string()
			.trim()
			.max(2000)
			.optional(),
		hqTimezone: z.string().trim().min(3).max(80).optional(),
	})
	.strict();

export type NetworkConsolidatedPnlQuery = z.infer<
	typeof networkConsolidatedPnlQuerySchema
>;

export const networkBranchPnlBreakdownSchema = z
	.object({
		clinicId: z.string().uuid(),
		clinicName: z.string(),
		timezone: z.string(),
		legalInn: z.string().nullable(),
		periodStartDate: z.string(),
		periodEndDate: z.string(),
		grossInflowKopecks: z.number().int(),
		refundTotalKopecks: z.number().int(),
		netRevenueKopecks: z.number().int(),
		operatingExpensesKopecks: z.number().int(),
		materialsCostKopecks: z.number().int(),
		labCostKopecks: z.number().int(),
		clearingInflowKopecks: z.number().int(),
		clearingOutflowKopecks: z.number().int(),
		netClearingKopecks: z.number().int(),
		ebitdaKopecks: z.number().int(),
		revenueShareBps: z.number().int().min(0).max(10000),
		activeChairsCount: z.number().int().min(0),
		occupiedMinutes: z.number().int().min(0),
		utilizationBps: z.number().int().min(0).max(10000).nullable(),
	})
	.strict();

export type NetworkBranchPnlBreakdown = z.infer<
	typeof networkBranchPnlBreakdownSchema
>;

export const networkConsolidatedPnlResponseSchema = z
	.object({
		ok: z.literal(true),
		organizationId: z.string().uuid(),
		hqTimezone: z.string(),
		from: z.string(),
		to: z.string(),
		totals: z
			.object({
				branchCount: z.number().int().min(0),
				grossInflowKopecks: z.number().int(),
				refundTotalKopecks: z.number().int(),
				netRevenueKopecks: z.number().int(),
				operatingExpensesKopecks: z.number().int(),
				materialsCostKopecks: z.number().int(),
				labCostKopecks: z.number().int(),
				ebitdaKopecks: z.number().int(),
				netInterBranchClearingKopecks: z.number().int(),
				royaltyAccrualKopecks: z.number().int(),
			})
			.strict(),
		branches: z.array(networkBranchPnlBreakdownSchema),
	})
	.strict();

export type NetworkConsolidatedPnlResponse = z.infer<
	typeof networkConsolidatedPnlResponseSchema
>;

export const networkPriceOverridesQuerySchema = z
	.object({
		afterId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(500).default(200),
		activeOnly: z
			.union([z.literal("true"), z.literal("false"), z.boolean()])
			.optional(),
	})
	.strict();

export const networkPriceOverrideItemInputSchema = z
	.object({
		serviceId: z.string().uuid("Некорректный UUID услуги"),
		priceKopecks: z.number().int().min(0).nullable(),
		salaryPriceKopecks: z.number().int().min(0).nullable().optional(),
		isActive: z.boolean().optional(),
		effectiveFrom: z.string().datetime({ offset: true }).optional(),
	})
	.strict();

export type NetworkPriceOverrideItemInput = z.infer<
	typeof networkPriceOverrideItemInputSchema
>;

export const upsertBranchPriceOverridesBodySchema = z
	.object({
		items: z
			.array(networkPriceOverrideItemInputSchema)
			.min(1, "Необходимо передать хотя бы одну позицию прайс-листа")
			.max(500),
	})
	.strict();

export type UpsertBranchPriceOverridesBody = z.infer<
	typeof upsertBranchPriceOverridesBodySchema
>;

export const clearingEntryKindSchema = z.enum([
	"advance_transfer",
	"central_supply_charge",
	"royalty_accrual",
	"warranty_remake_recharge",
]);

export type ClearingEntryKind = z.infer<typeof clearingEntryKindSchema>;

export const clearingEntryStatusSchema = z.enum(["posted", "reversed"]);

export const advanceTransferBodySchema = z
	.object({
		fromClinicId: z.string().uuid("Некорректный UUID исходного филиала"),
		toClinicId: z.string().uuid("Некорректный UUID целевого филиала"),
		patientId: z.string().uuid("Некорректный UUID пациента"),
		amountKopecks: z
			.number()
			.int("Сумма переноса должна быть целым числом копеек")
			.positive("Сумма переноса должна быть строго больше 0"),
		notes: z.string().trim().max(500).optional(),
	})
	.strict();

export type AdvanceTransferBody = z.infer<typeof advanceTransferBodySchema>;

export const networkClearingListQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		patientId: z.string().uuid().optional(),
		kind: clearingEntryKindSchema.optional(),
		afterCursor: z.string().trim().max(120).optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

export const stockTransferStatusSchema = z.enum([
	"draft",
	"in_transit",
	"received",
	"discrepancy",
	"cancelled",
]);

export const stockTransferItemInputSchema = z
	.object({
		inventoryItemId: z.string().uuid("Некорректный UUID позиции склада"),
		qtyDispatched: z
			.number()
			.positive("Количество для перемещения должно быть больше 0")
			.max(100000),
		lotNumber: z.string().trim().max(120).optional(),
		expiresAt: z.string().regex(CALENDAR_DATE_PATTERN).optional(),
	})
	.strict();

export const createStockTransferBodySchema = z
	.object({
		fromClinicId: z.string().uuid("Некорректный UUID филиала-отправителя"),
		toClinicId: z.string().uuid("Некорректный UUID филиала-получателя"),
		fromWarehouseId: z.string().uuid().optional(),
		toWarehouseId: z.string().uuid().optional(),
		notes: z.string().trim().max(1000).optional(),
		items: z
			.array(stockTransferItemInputSchema)
			.min(1, "В перемещении должна быть хотя бы одна позиция")
			.max(200),
	})
	.strict();

export type CreateStockTransferBody = z.infer<
	typeof createStockTransferBodySchema
>;

export const stockTransferIdParamSchema = z
	.object({
		id: z.string().uuid("Некорректный UUID перемещения"),
	})
	.strict();

export const dispatchStockTransferBodySchema = z
	.object({
		notes: z.string().trim().max(500).optional(),
	})
	.strict();

export const receiveStockTransferItemInputSchema = z
	.object({
		itemId: z.string().uuid("Некорректный UUID позиции перемещения"),
		qtyReceived: z
			.number()
			.min(0, "Принятое количество не может быть отрицательным")
			.max(100000),
		discrepancyReason: z.string().trim().max(500).optional(),
	})
	.strict();

export const receiveStockTransferBodySchema = z
	.object({
		items: z.array(receiveStockTransferItemInputSchema).min(1).max(500),
		createClearingCharge: z.boolean().optional(),
		notes: z.string().trim().max(1000).optional(),
	})
	.strict();

export type ReceiveStockTransferBody = z.infer<
	typeof receiveStockTransferBodySchema
>;

export const listStockTransfersQuerySchema = z
	.object({
		status: stockTransferStatusSchema.optional(),
		clinicId: z.string().uuid().optional(),
		afterCursor: z.string().trim().max(120).optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

export const networkAvailableSlotsQuerySchema = z
	.object({
		specialty: dentalSpecialtySchema.optional(),
		clinicIds: z.string().trim().max(2000).optional(),
		from: networkPeriodBoundarySchema.optional(),
		to: networkPeriodBoundarySchema.optional(),
		durationMinutes: z.coerce.number().int().min(10).max(480).default(30),
		limit: z.coerce.number().int().min(1).max(100).default(30),
	})
	.strict();

export type NetworkAvailableSlotsQuery = z.infer<
	typeof networkAvailableSlotsQuerySchema
>;

export const networkAvailableSlotSchema = z
	.object({
		clinicId: z.string().uuid(),
		clinicName: z.string(),
		clinicTimezone: z.string(),
		chairId: z.string().uuid().nullable(),
		chairName: z.string().nullable(),
		doctorId: z.string().uuid(),
		doctorName: z.string(),
		specialty: z.string(),
		startsAt: z.string(),
		endsAt: z.string(),
		localDate: z.string(),
		localTime: z.string(),
		durationMinutes: z.number().int(),
	})
	.strict();

export type NetworkAvailableSlot = z.infer<typeof networkAvailableSlotSchema>;

export const franchiseLinkStatusSchema = z.enum([
	"active",
	"suspended",
	"terminated",
]);

export const upsertFranchiseLinkBodySchema = z
	.object({
		franchiseeOrganizationId: z.string().uuid(),
		royaltyRateBps: z.number().int().min(0).max(10000).default(0),
		allowCrossOrgEmrWithConsent: z.boolean().default(false),
		status: franchiseLinkStatusSchema.default("active"),
	})
	.strict();

export const crossOrgEmrConsentScopeSchema = z.enum([
	"full_emr",
	"imaging_only",
	"allergies_and_formula",
]);

export const createCrossOrgEmrConsentBodySchema = z
	.object({
		targetOrganizationId: z.string().uuid(),
		patientId: z.string().uuid(),
		scope: crossOrgEmrConsentScopeSchema.default("full_emr"),
		expiresAt: z.string().datetime({ offset: true }).optional(),
	})
	.strict();

export const crossOrgConsentIdParamSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();
