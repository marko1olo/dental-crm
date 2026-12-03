import { z } from "zod";
import { kopecksAdd, kopecksSub } from "../money.js";

export const DMS_BILLING_REGISTRY_STATUSES = [
	"draft",
	"submitted",
	"under_review",
	"reconciled",
	"disputed",
	"paid",
] as const;

export type DmsBillingRegistryStatus =
	(typeof DMS_BILLING_REGISTRY_STATUSES)[number];

export const DMS_REGISTRY_ITEM_STATUSES = [
	"included",
	"accepted",
	"mee_rejected",
	"mee_partial",
	"disputed",
	"paid",
] as const;

export type DmsRegistryItemStatus =
	(typeof DMS_REGISTRY_ITEM_STATUSES)[number];

export const DMS_MEE_DEFECT_CODES = [
	"NONE",
	"NO_GUARANTEE_LETTER",
	"EXPIRED_POLICY",
	"EXCLUDED_SERVICE",
	"OUT_OF_LIMIT",
	"DUPLICATE_CLAIM",
	"MISSING_DIAGNOSIS_MKB10",
	"PRICE_MISMATCH",
	"NO_CLINICAL_JUSTIFICATION",
	"OTHER",
] as const;

export type DmsMeeDefectCode = (typeof DMS_MEE_DEFECT_CODES)[number];

export const DMS_MEE_DEFECT_LABELS_RU: Record<DmsMeeDefectCode, string> = {
	NONE: "Дефектов МЭЭ нет",
	NO_GUARANTEE_LETTER: "Отсутствует гарантийное письмо",
	EXPIRED_POLICY: "Истёк срок действия полиса ДМС",
	EXCLUDED_SERVICE: "Услуга не входит в программу страхования",
	OUT_OF_LIMIT: "Превышен лимит гарантийного письма",
	DUPLICATE_CLAIM: "Дублирующее предъявление услуги",
	MISSING_DIAGNOSIS_MKB10: "Не указан или некорректен код диагноза МКБ-10",
	PRICE_MISMATCH: "Расхождение тарифа с договором ДМС",
	NO_CLINICAL_JUSTIFICATION: "Недостаточно клинического обоснования в медкарте",
	OTHER: "Иное замечание экспертизы (МЭЭ)",
};

const isoDateStringSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате YYYY-MM-DD");

export const createDmsBillingRegistryBodySchema = z
	.object({
		clinicId: z.string().uuid().nullable().optional(),
		contractId: z.string().uuid().nullable().optional(),
		insurerKey: z.string().trim().min(1).max(64).default("custom"),
		insurerName: z.string().trim().min(1).max(255),
		insurerInn: z.string().trim().max(12).default(""),
		registryNumber: z.string().trim().min(1).max(128).optional(),
		periodStart: isoDateStringSchema,
		periodEnd: isoDateStringSchema,
		reconciliationNotes: z.string().max(4000).optional(),
	})
	.strict();

export type CreateDmsBillingRegistryBody = z.infer<
	typeof createDmsBillingRegistryBodySchema
>;

export const manualDmsRegistryItemInputSchema = z
	.object({
		sourceKey: z.string().trim().min(1).max(160),
		patientId: z.string().uuid().nullable().optional(),
		treatmentItemId: z.string().uuid().nullable().optional(),
		invoiceId: z.string().uuid().nullable().optional(),
		guaranteeLetterId: z.string().uuid().nullable().optional(),
		doctorUserId: z.string().uuid().nullable().optional(),
		serviceDate: isoDateStringSchema,
		patientFullName: z.string().trim().min(1).max(255),
		policyNumber: z.string().trim().max(128).default(""),
		letterNumber: z.string().trim().max(128).default(""),
		serviceCode804n: z.string().trim().max(64).default(""),
		serviceName: z.string().trim().min(1).max(500),
		diagnosisMkb10: z.string().trim().max(32).default(""),
		toothCode: z.string().trim().max(16).nullable().optional(),
		quantity: z.number().int().positive().max(1000).default(1),
		unitPriceKopecks: z.number().int().nonnegative(),
		totalGrossKopecks: z.number().int().nonnegative(),
		patientPaidKopecks: z.number().int().nonnegative().default(0),
		insurerClaimedKopecks: z.number().int().nonnegative(),
	})
	.strict()
	.refine(
		(item) =>
			item.patientPaidKopecks + item.insurerClaimedKopecks ===
			item.totalGrossKopecks,
		{
			message:
				"Сумма сооплаты пациента и требования к СМО должна в точности равняться общей стоимости в копейках.",
		},
	);

export type ManualDmsRegistryItemInput = z.infer<
	typeof manualDmsRegistryItemInputSchema
>;

export const addDmsRegistryItemsBodySchema = z
	.object({
		treatmentItemIds: z.array(z.string().uuid()).max(500).optional(),
		invoiceIds: z.array(z.string().uuid()).max(200).optional(),
		guaranteeLetterId: z.string().uuid().nullable().optional(),
		items: z.array(manualDmsRegistryItemInputSchema).max(500).optional(),
	})
	.strict()
	.refine(
		(body) =>
			(body.treatmentItemIds?.length ?? 0) > 0 ||
			(body.invoiceIds?.length ?? 0) > 0 ||
			(body.items?.length ?? 0) > 0,
		{
			message:
				"Передайте treatmentItemIds, invoiceIds или items для включения в реестр ДМС.",
		},
	);

export type AddDmsRegistryItemsBody = z.infer<
	typeof addDmsRegistryItemsBodySchema
>;

export const dmsMeeDefectEntrySchema = z
	.object({
		itemId: z.string().uuid(),
		meeDefectCode: z.enum(DMS_MEE_DEFECT_CODES),
		meeDefectReason: z.string().trim().max(2000).default(""),
		meeDeductedKopecks: z.number().int().nonnegative(),
		disputed: z.boolean().optional(),
	})
	.strict();

export type DmsMeeDefectEntry = z.infer<typeof dmsMeeDefectEntrySchema>;

export const recordDmsMeeDefectBodySchema = z
	.object({
		defects: z.array(dmsMeeDefectEntrySchema).min(1).max(500),
	})
	.strict();

export type RecordDmsMeeDefectBody = z.infer<
	typeof recordDmsMeeDefectBodySchema
>;

export const reconcileDmsBankPaymentBodySchema = z
	.object({
		bankStatementTransactionId: z.string().uuid().nullable().optional(),
		paidAmountKopecks: z.number().int().nonnegative().optional(),
		paymentOrderNumber: z.string().trim().max(128).optional(),
		reconciliationActNumber: z.string().trim().max(128).optional(),
		reconciliationActDate: isoDateStringSchema.optional(),
		reconciliationNotes: z.string().max(4000).optional(),
		markDisputedIfUnderpaid: z.boolean().optional(),
	})
	.strict()
	.refine(
		(body) =>
			body.bankStatementTransactionId != null ||
			body.paidAmountKopecks !== undefined,
		{
			message:
				"Укажите bankStatementTransactionId банковской выписки или paidAmountKopecks.",
		},
	);

export type ReconcileDmsBankPaymentBody = z.infer<
	typeof reconcileDmsBankPaymentBodySchema
>;

export const listDmsBillingRegistriesQuerySchema = z
	.object({
		status: z.enum(DMS_BILLING_REGISTRY_STATUSES).optional(),
		contractId: z.string().uuid().optional(),
		insurerKey: z.string().trim().max(64).optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
	})
	.strict();

export type ListDmsBillingRegistriesQuery = z.infer<
	typeof listDmsBillingRegistriesQuerySchema
>;

export interface DmsRegistryItemAmountsInput {
	readonly totalGrossKopecks: number;
	readonly patientPaidKopecks: number;
	readonly insurerClaimedKopecks: number;
	readonly meeDeductedKopecks: number;
}

export interface DmsRegistryReconciliationSummary {
	readonly itemsCount: number;
	readonly totalGrossKopecks: number;
	readonly totalPatientPaidKopecks: number;
	readonly totalInsurerClaimedKopecks: number;
	readonly totalMeeDeductedKopecks: number;
	readonly totalInsurerAcceptedKopecks: number;
	readonly totalPaidKopecks: number;
	readonly outstandingAcceptedKopecks: number;
	readonly isFullyBalanced: boolean;
}

/**
 * Чистый копеечный расчёт акта сверки по позициям реестра ДМС (Zero Float Drift).
 */
export function computeDmsRegistryReconciliationSummary(
	items: readonly DmsRegistryItemAmountsInput[],
	totalPaidKopecks: number,
): DmsRegistryReconciliationSummary {
	let totalGross = 0;
	let totalPatientPaid = 0;
	let totalInsurerClaimed = 0;
	let totalMeeDeducted = 0;
	let totalInsurerAccepted = 0;

	for (const item of items) {
		const gross = Math.max(0, Math.trunc(item.totalGrossKopecks));
		const patPaid = Math.max(0, Math.trunc(item.patientPaidKopecks));
		const claimed = Math.max(0, Math.trunc(item.insurerClaimedKopecks));
		const deducted = Math.min(
			claimed,
			Math.max(0, Math.trunc(item.meeDeductedKopecks)),
		);
		const accepted = kopecksSub(claimed, deducted);

		totalGross = kopecksAdd(totalGross, gross);
		totalPatientPaid = kopecksAdd(totalPatientPaid, patPaid);
		totalInsurerClaimed = kopecksAdd(totalInsurerClaimed, claimed);
		totalMeeDeducted = kopecksAdd(totalMeeDeducted, deducted);
		totalInsurerAccepted = kopecksAdd(totalInsurerAccepted, accepted);
	}

	const paid = Math.max(0, Math.trunc(totalPaidKopecks));
	const outstanding = totalInsurerAccepted - paid;

	return {
		itemsCount: items.length,
		totalGrossKopecks: totalGross,
		totalPatientPaidKopecks: totalPatientPaid,
		totalInsurerClaimedKopecks: totalInsurerClaimed,
		totalMeeDeductedKopecks: totalMeeDeducted,
		totalInsurerAcceptedKopecks: totalInsurerAccepted,
		totalPaidKopecks: paid,
		outstandingAcceptedKopecks: outstanding,
		isFullyBalanced:
			totalGross === kopecksAdd(totalPatientPaid, totalInsurerClaimed) &&
			totalInsurerAccepted ===
				kopecksSub(totalInsurerClaimed, totalMeeDeducted) &&
			outstanding === 0,
	};
}
