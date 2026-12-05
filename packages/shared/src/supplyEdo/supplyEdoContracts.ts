import { z } from "zod";
import { toExactKopecks } from "../money.js";

export const PURCHASE_ORDER_STATUSES = [
	"suggested",
	"draft",
	"sent",
	"partially_received",
	"received",
	"cancelled",
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const UNIT_ECONOMICS_GROUP_BY = [
	"doctor",
	"chair",
	"category",
	"service",
] as const;
export type UnitEconomicsGroupBy = (typeof UNIT_ECONOMICS_GROUP_BY)[number];

export const SNO_TAX_SYSTEMS = [
	"usn_income",
	"usn_income_expense",
	"psn",
	"osn",
] as const;
export type SnoTaxSystem = (typeof SNO_TAX_SYSTEMS)[number];

export const DEFAULT_ACQUIRING_CARD_BPS = 150;
export const DEFAULT_ACQUIRING_SBP_BPS = 40;

export const DEFAULT_SNO_TAX_BPS: Record<SnoTaxSystem, number> = {
	usn_income: 600,
	usn_income_expense: 1500,
	psn: 0,
	osn: 2000,
};

export interface VisitUnitEconomicsInput {
	grossBilledKopecks: number;
	discountKopecks: number;
	netPaidKopecks: number;
	materialsBomKopecks: number;
	implantsLotKopecks: number;
	labCostKopecks: number;
	acquiringFeeKopecks: number;
	estimatedTaxKopecks: number;
	payrollCostKopecks: number;
}

export interface VisitUnitEconomicsComputed extends VisitUnitEconomicsInput {
	netContributionKopecks: number;
	marginBps: number;
}

export function computeVisitUnitEconomicsFormula(
	input: VisitUnitEconomicsInput,
): VisitUnitEconomicsComputed {
	const grossBilledKopecks = toExactKopecks(input.grossBilledKopecks);
	const discountKopecks = toExactKopecks(input.discountKopecks);
	const netPaidKopecks = toExactKopecks(input.netPaidKopecks);
	const materialsBomKopecks = toExactKopecks(input.materialsBomKopecks);
	const implantsLotKopecks = toExactKopecks(input.implantsLotKopecks);
	const labCostKopecks = toExactKopecks(input.labCostKopecks);
	const acquiringFeeKopecks = toExactKopecks(input.acquiringFeeKopecks);
	const estimatedTaxKopecks = toExactKopecks(input.estimatedTaxKopecks);
	const payrollCostKopecks = toExactKopecks(input.payrollCostKopecks);

	const netContributionKopecks =
		netPaidKopecks -
		materialsBomKopecks -
		implantsLotKopecks -
		labCostKopecks -
		acquiringFeeKopecks -
		estimatedTaxKopecks -
		payrollCostKopecks;

	let marginBps = 0;
	if (netPaidKopecks > 0) {
		marginBps = Math.round((netContributionKopecks * 10000) / netPaidKopecks);
	} else if (netContributionKopecks < 0) {
		marginBps = -10000;
	}

	return {
		grossBilledKopecks,
		discountKopecks,
		netPaidKopecks,
		materialsBomKopecks,
		implantsLotKopecks,
		labCostKopecks,
		acquiringFeeKopecks,
		estimatedTaxKopecks,
		payrollCostKopecks,
		netContributionKopecks,
		marginBps,
	};
}

export function computeAcquiringFeeKopecks(
	paymentsByMethod: {
		cardKopecks: number;
		sbpKopecks: number;
		cashKopecks?: number | undefined;
		otherKopecks?: number | undefined;
	},
	rates?: {
		cardBps?: number | undefined;
		sbpBps?: number | undefined;
	},
): number {
	const cardBps = rates?.cardBps ?? DEFAULT_ACQUIRING_CARD_BPS;
	const sbpBps = rates?.sbpBps ?? DEFAULT_ACQUIRING_SBP_BPS;
	const cardKopecks = Math.max(0, toExactKopecks(paymentsByMethod.cardKopecks));
	const sbpKopecks = Math.max(0, toExactKopecks(paymentsByMethod.sbpKopecks));
	const cardFee = Math.round((cardKopecks * cardBps) / 10000);
	const sbpFee = Math.round((sbpKopecks * sbpBps) / 10000);
	return cardFee + sbpFee;
}

export function computeEstimatedSnoTaxKopecks(params: {
	taxSystem: SnoTaxSystem;
	netPaidKopecks: number;
	deductibleCostsKopecks: number;
	taxRateBpsOverride?: number | undefined;
}): number {
	const netPaid = Math.max(0, toExactKopecks(params.netPaidKopecks));
	const deductible = Math.max(0, toExactKopecks(params.deductibleCostsKopecks));
	const bps =
		params.taxRateBpsOverride !== undefined
			? Math.max(0, Math.trunc(params.taxRateBpsOverride))
			: DEFAULT_SNO_TAX_BPS[params.taxSystem];

	if (params.taxSystem === "usn_income_expense" || params.taxSystem === "osn") {
		const taxableBase = Math.max(0, netPaid - deductible);
		return Math.round((taxableBase * bps) / 10000);
	}
	return Math.round((netPaid * bps) / 10000);
}

export interface RopForecastMathInput {
	currentStock: number;
	avgDailyUsage30d: number;
	leadTimeDays: number;
	upcomingBom14d: number;
	safetyStock: number;
	packMultiplier?: number | undefined;
}

export interface RopForecastMathResult {
	reorderPointUnits: number;
	deficitBaseUnits: number;
	suggestedOrderPacks: number;
	suggestedOrderBaseUnits: number;
}

export function computeRopSuggestedOrderQuantity(
	input: RopForecastMathInput,
): RopForecastMathResult {
	const current = Math.trunc(input.currentStock);
	const avgDaily = Math.max(0, input.avgDailyUsage30d);
	const leadTime = Math.max(0, Math.trunc(input.leadTimeDays));
	const upcomingBom = Math.max(0, Math.ceil(input.upcomingBom14d));
	const safety = Math.max(0, Math.ceil(input.safetyStock));
	const packMultiplier =
		input.packMultiplier !== undefined && input.packMultiplier > 0
			? input.packMultiplier
			: 1;

	const reorderPointUnits = Math.ceil(avgDaily * leadTime) + upcomingBom + safety;
	const deficitBaseUnits = Math.max(0, reorderPointUnits - current);
	if (deficitBaseUnits <= 0) {
		return {
			reorderPointUnits,
			deficitBaseUnits: 0,
			suggestedOrderPacks: 0,
			suggestedOrderBaseUnits: 0,
		};
	}

	const suggestedOrderPacks = Math.max(
		1,
		Math.ceil(deficitBaseUnits / packMultiplier),
	);
	const suggestedOrderBaseUnits = Math.ceil(
		suggestedOrderPacks * packMultiplier,
	);
	return {
		reorderPointUnits,
		deficitBaseUnits,
		suggestedOrderPacks,
		suggestedOrderBaseUnits,
	};
}

export const createInventorySupplierSchema = z
	.object({
		name: z.string().trim().min(1).max(200),
		inn: z
			.string()
			.trim()
			.regex(/^\d{10}(\d{2})?$/, "ИНН поставщика должен содержать 10 или 12 цифр.")
			.nullable()
			.optional(),
		kpp: z
			.string()
			.trim()
			.regex(/^\d{9}$/, "КПП поставщика должен содержать 9 цифр.")
			.nullable()
			.optional(),
		edoOperator: z.enum(["diadoc", "sbis", "manual", "other"]).optional(),
		edoBoxId: z.string().trim().max(120).nullable().optional(),
		leadTimeDays: z.number().int().min(0).max(365).optional(),
		paymentTermsDays: z.number().int().min(0).max(365).optional(),
		phone: z.string().trim().max(40).nullable().optional(),
		email: z.string().trim().max(160).nullable().optional(),
		isActive: z.boolean().optional(),
	})
	.strict();

export const updateInventorySupplierSchema = createInventorySupplierSchema
	.partial()
	.strict();

export const supplierIdParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор поставщика."),
	})
	.strict();

export const upsertSupplierSkuMappingSchema = z
	.object({
		supplierId: z.string().uuid(),
		supplierSku: z.string().trim().min(1).max(160),
		supplierItemName: z.string().trim().min(1).max(400),
		inventoryItemId: z.string().uuid(),
		packMultiplier: z.number().positive().max(100000).default(1),
		lastUnitCostKopecks: z.number().int().nonnegative().optional(),
	})
	.strict();

export const listSkuMappingsQuerySchema = z
	.object({
		supplierId: z.string().uuid().optional(),
		inventoryItemId: z.string().uuid().optional(),
	})
	.strict();

export const parseEdoUpdBodySchema = z
	.object({
		xmlContent: z.string().min(1).max(12 * 1024 * 1024).optional(),
		xmlBase64: z.string().min(1).max(16 * 1024 * 1024).optional(),
		supplierId: z.string().uuid().optional(),
		clinicId: z.string().uuid().optional(),
		useLlmFallback: z.boolean().optional(),
	})
	.strict()
	.refine(
		(val) => Boolean(val.xmlContent || val.xmlBase64),
		"Необходимо передать xmlContent или xmlBase64.",
	);

export const edoCommitLineSchema = z
	.object({
		lineNumber: z.number().int().positive(),
		supplierSku: z.string().trim().min(1).max(160),
		supplierItemName: z.string().trim().min(1).max(400),
		inventoryItemId: z.string().uuid(),
		packMultiplier: z.number().positive().max(100000).default(1),
		docQuantity: z.number().positive().max(1000000),
		lineTotalWithVatKopecks: z.number().int().nonnegative(),
		vatRatePercent: z.number().min(0).max(100).optional(),
		batchNumber: z.string().trim().max(120).nullable().optional(),
		expiryDate: z.string().trim().max(40).nullable().optional(),
		gtin: z.string().trim().max(32).nullable().optional(),
		kizCodes: z.array(z.string().trim().min(1).max(200)).max(5000).optional(),
		saveSkuMapping: z.boolean().optional(),
	})
	.strict();

export const commitEdoUpdBodySchema = z
	.object({
		supplierId: z.string().uuid().optional(),
		supplierName: z.string().trim().min(1).max(200).optional(),
		supplierInn: z.string().trim().max(12).nullable().optional(),
		supplierKpp: z.string().trim().max(9).nullable().optional(),
		clinicId: z.string().uuid().nullable().optional(),
		purchaseOrderId: z.string().uuid().nullable().optional(),
		edoUpdNumber: z.string().trim().min(1).max(120),
		edoUpdDate: z.string().trim().min(4).max(40),
		edoXmlSha256: z.string().trim().regex(/^[a-f0-9]{64}$/i, "Некорректный SHA-256 файла УПД."),
		notes: z.string().trim().max(500).nullable().optional(),
		lines: z.array(edoCommitLineSchema).min(1).max(1000),
	})
	.strict();

export const procurementForecastQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		supplierId: z.string().uuid().optional(),
		onlyDeficit: z
			.enum(["true", "false"])
			.optional()
			.transform((v) => v === "true"),
		limit: z.coerce.number().int().min(1).max(500).optional(),
	})
	.strict();

export const generateSuggestedPurchaseOrdersBodySchema = z
	.object({
		clinicId: z.string().uuid().nullable().optional(),
		supplierId: z.string().uuid().optional(),
		itemIds: z.array(z.string().uuid()).max(500).optional(),
		notes: z.string().trim().max(500).optional(),
	})
	.strict();

export const listPurchaseOrdersQuerySchema = z
	.object({
		status: z.enum(PURCHASE_ORDER_STATUSES).optional(),
		clinicId: z.string().uuid().optional(),
		supplierId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(200).optional(),
	})
	.strict();

export const implantScanMarginBodySchema = z
	.object({
		visitId: z.string().uuid(),
		patientId: z.string().uuid().optional(),
		toothNumberFdi: z.number().int().min(11).max(85).optional(),
		rawDataMatrix: z.string().trim().min(1).max(400).optional(),
		gtin: z.string().trim().min(8).max(32).optional(),
		serialNumber: z.string().trim().min(1).max(120).optional(),
		batchNumber: z.string().trim().min(1).max(120).optional(),
		inventoryItemId: z.string().uuid().optional(),
		costKopecks: z.number().int().nonnegative().optional(),
		isImmediateLoading: z.boolean().optional(),
		notes: z.string().trim().max(500).optional(),
	})
	.strict();

export const unitEconomicsQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		doctorUserId: z.string().uuid().optional(),
		chairId: z.string().uuid().optional(),
		dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		groupBy: z.enum(UNIT_ECONOMICS_GROUP_BY).optional(),
		limit: z.coerce.number().int().min(1).max(500).optional(),
	})
	.strict();

export type CreateInventorySupplierInput = z.infer<typeof createInventorySupplierSchema>;
export type UpdateInventorySupplierInput = z.infer<typeof updateInventorySupplierSchema>;
export type UpsertSupplierSkuMappingInput = z.infer<typeof upsertSupplierSkuMappingSchema>;
export type EdoCommitLineInput = z.infer<typeof edoCommitLineSchema>;
export type CommitEdoUpdBodyInput = z.infer<typeof commitEdoUpdBodySchema>;
export type GenerateSuggestedPurchaseOrdersInput = z.infer<typeof generateSuggestedPurchaseOrdersBodySchema>;
export type ImplantScanMarginInput = z.infer<typeof implantScanMarginBodySchema>;
export type UnitEconomicsQueryInput = z.infer<typeof unitEconomicsQuerySchema>;

export interface ParsedEdoUpdLine {
	lineNumber: number;
	supplierSku: string;
	supplierItemName: string;
	unitCode: string | null;
	unitName: string | null;
	docQuantity: number;
	unitPriceExclVatKopecks: number;
	vatRatePercent: number;
	vatAmountKopecks: number;
	lineTotalWithVatKopecks: number;
	batchNumber: string | null;
	expiryDate: string | null;
	gtin: string | null;
	kizCodes: string[];
	match: {
		strategy: "exact_sku" | "pg_trgm" | "llm_zero_pii" | "unmatched";
		confidence: number;
		inventoryItemId: string | null;
		inventoryItemName: string | null;
		packMultiplier: number;
		computedBaseUnits: number;
		unitBaseCostKopecks: number;
		candidates: Array<{
			inventoryItemId: string;
			inventoryItemName: string;
			sku: string | null;
			score: number;
		}>;
	};
}

export interface ParsedEdoUpdResult {
	formatVersion: string;
	fileId: string | null;
	updNumber: string;
	updDate: string;
	edoXmlSha256: string;
	supplier: {
		matchedSupplierId: string | null;
		matchedSupplierName: string | null;
		name: string;
		inn: string | null;
		kpp: string | null;
	};
	totalWithVatKopecks: number;
	totalVatKopecks: number;
	lines: ParsedEdoUpdLine[];
	unmatchedCount: number;
}
