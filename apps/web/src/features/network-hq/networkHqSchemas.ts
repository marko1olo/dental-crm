/**
 * networkHqSchemas.ts — Контракты и Zod-валидаторы для мультифилиальной сети HQ.
 * Строгая валидация I/O границ без слепых приведений типов.
 */

import { z } from "zod";
import {
	crossOrgEmrConsentScopeSchema,
	franchiseLinkStatusSchema,
	networkAvailableSlotSchema,
	networkConsolidatedPnlResponseSchema,
	type NetworkAvailableSlot,
	type NetworkBranchPnlBreakdown,
	type NetworkConsolidatedPnlResponse,
} from "@dental/shared";

export type {
	NetworkAvailableSlot,
	NetworkBranchPnlBreakdown,
	NetworkConsolidatedPnlResponse,
};

export const networkBranchItemSchema = z.object({
	id: z.string(),
	organizationId: z.string().optional(),
	name: z.string(),
	address: z.string().nullable().optional(),
	phone: z.string().nullable().optional(),
	timezone: z.string().optional(),
	createdAt: z.string().optional(),
	chairCount: z.number().int().min(0).optional(),
	legalInn: z.string().nullable().optional(),
});

export type NetworkBranchItem = z.infer<typeof networkBranchItemSchema>;

export const networkBranchesResponseSchema = z.union([
	z.array(networkBranchItemSchema),
	z
		.object({
			data: z.array(networkBranchItemSchema),
			total: z.number().int().optional(),
		})
		.transform((v) => v.data),
	z
		.object({
			branches: z.array(networkBranchItemSchema),
		})
		.transform((v) => v.branches),
]);

export { networkConsolidatedPnlResponseSchema };

export const branchPriceCatalogEntrySchema = z.object({
	serviceId: z.string(),
	code: z.string(),
	title: z.string(),
	category: z.string(),
	specialty: z.string(),
	basePriceKopecks: z.number().int(),
	overridePriceKopecks: z.number().int().nullable(),
	effectivePriceKopecks: z.number().int(),
	baseSalaryPriceKopecks: z.number().int().nullable(),
	overrideSalaryPriceKopecks: z.number().int().nullable(),
	effectiveSalaryPriceKopecks: z.number().int().nullable(),
	hasOverride: z.boolean(),
	isActive: z.boolean(),
	effectiveFrom: z.string().nullable(),
	updatedAt: z.string().nullable(),
});

export type BranchPriceCatalogEntry = z.infer<typeof branchPriceCatalogEntrySchema>;

export const networkPricelistOverridesResponseSchema = z.object({
	clinicId: z.string(),
	items: z.array(branchPriceCatalogEntrySchema),
	nextAfterId: z.string().nullable().optional(),
});

export const upsertBranchPriceOverridesResponseSchema = z.object({
	clinicId: z.string(),
	upsertedCount: z.number().int(),
	items: z.array(branchPriceCatalogEntrySchema),
});

export const clearingEntryItemSchema = z.object({
	id: z.string(),
	fromClinicId: z.string(),
	toClinicId: z.string(),
	patientId: z.string().nullable(),
	kind: z.string(),
	amountKopecks: z.number().int(),
	sourceLegalInn: z.string().nullable(),
	targetLegalInn: z.string().nullable(),
	status: z.string(),
	notes: z.string().nullable(),
	createdAt: z.string(),
});

export type NetworkClearingEntry = z.infer<typeof clearingEntryItemSchema>;

export const networkClearingListResponseSchema = z.object({
	items: z.array(clearingEntryItemSchema),
	nextCursor: z.string().nullable(),
});

export const advanceTransferResponseSchema = z.object({
	entry: z.object({
		id: z.string(),
		fromClinicId: z.string(),
		toClinicId: z.string(),
		patientId: z.string(),
		amountKopecks: z.number().int(),
		sourceLegalInn: z.string().nullable(),
		targetLegalInn: z.string().nullable(),
		kind: z.string(),
		status: z.string(),
		createdAt: z.string(),
	}),
	transferredFromRows: z.number().int(),
	targetTaggingId: z.string(),
	remainingSourceBalanceKopecks: z.number().int(),
});

export const warrantyRemakeClearingResponseSchema = z.object({
	entry: z.object({
		id: z.string(),
		organizationId: z.string().optional(),
		fromClinicId: z.string(),
		toClinicId: z.string(),
		patientId: z.string().nullable(),
		kind: z.string(),
		amountKopecks: z.number().int(),
		sourceLegalInn: z.string().nullable().optional(),
		targetLegalInn: z.string().nullable().optional(),
		labRevisionId: z.string().nullable().optional(),
		responsibleDoctorUserId: z.string().nullable().optional(),
		status: z.string(),
		notes: z.string().nullable().optional(),
		createdAt: z.string(),
	}),
});

export const stockTransferItemSchema = z.object({
	id: z.string(),
	inventoryItemId: z.string(),
	sourceBatchId: z.string().nullable(),
	targetBatchId: z.string().nullable(),
	lotNumber: z.string().nullable(),
	expiresAt: z.string().nullable(),
	unitCostKopecks: z.number().int(),
	qtyDispatched: z.union([z.string(), z.number()]).transform((v) => String(v)),
	qtyReceived: z
		.union([z.string(), z.number(), z.null()])
		.transform((v) => (v === null ? null : String(v))),
	discrepancyReason: z.string().nullable(),
});

export const networkStockTransferSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	fromClinicId: z.string(),
	toClinicId: z.string(),
	fromWarehouseId: z.string(),
	toWarehouseId: z.string(),
	status: z.enum(["draft", "in_transit", "received", "discrepancy", "cancelled"]),
	dispatchedBy: z.string().nullable(),
	dispatchedAt: z.string().nullable(),
	receivedBy: z.string().nullable(),
	receivedAt: z.string().nullable(),
	notes: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
	items: z.array(stockTransferItemSchema),
});

export type NetworkStockTransfer = z.infer<typeof networkStockTransferSchema>;
export type NetworkStockTransferItem = z.infer<typeof stockTransferItemSchema>;

export const networkStockTransferListResponseSchema = z.object({
	items: z.array(networkStockTransferSchema),
	nextCursor: z.string().nullable(),
});

export const networkAvailableSlotsResponseSchema = z.object({
	slots: z.array(networkAvailableSlotSchema),
	checkedClinicIds: z.array(z.string()),
});

export const franchiseLinkItemSchema = z.object({
	id: z.string(),
	hqOrganizationId: z.string(),
	franchiseeOrganizationId: z.string(),
	royaltyRateBps: z.number().int(),
	allowCrossOrgEmrWithConsent: z.boolean(),
	status: franchiseLinkStatusSchema,
	createdAt: z.string(),
	updatedAt: z.string(),
});

export type NetworkFranchiseLink = z.infer<typeof franchiseLinkItemSchema>;

export const franchiseLinksResponseSchema = z.object({
	items: z.array(franchiseLinkItemSchema),
});

export const crossOrgEmrConsentItemSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	targetOrganizationId: z.string(),
	patientId: z.string(),
	scope: crossOrgEmrConsentScopeSchema,
	status: z.string(),
	grantedAt: z.string(),
	expiresAt: z.string().nullable(),
	revokedAt: z.string().nullable(),
});

export type NetworkEmrConsent = z.infer<typeof crossOrgEmrConsentItemSchema>;

export const crossOrgEmrConsentsResponseSchema = z.object({
	items: z.array(crossOrgEmrConsentItemSchema),
});
