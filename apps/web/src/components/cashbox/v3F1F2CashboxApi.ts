/**
 * apps/web/src/components/cashbox/v3F1F2CashboxApi.ts
 *
 * Typed HTTP client for V3-F1/F2 Mixed VAT (5%/7%/22%), PaymentFiscalSaga recovery/correction,
 * Item-level Refund Preview, and Branch Offline Deposit Escrow Lease APIs.
 *
 * Strictly uses denteClinicalReadHeaders / denteClinicalMutationHeaders, UUIDv7 Idempotency-Key,
 * parseJsonEnvelope + Zod .safeParse() without blind `as T` casts or swallowed network errors.
 */

import { z } from "zod";
import {
	clinicTaxProfileSchema,
	ffd12PaymentSubjectSchema,
	ffd12VatRateSchema,
	fiscalCategorySchema,
	fiscalSagaOperationTypeSchema,
	fiscalSagaStateSchema,
	generateUuidV7,
	type BranchOfflineLeaseRefreshRequest,
	type BranchOfflineLeaseRevokeRequest,
	type BranchOfflineLeaseSettleRequest,
	type Ffd12VatRate,
	type FiscalCategory,
	type FiscalSagaState,
	type IssueCorrectionReceiptRequest,
	type MixedReceiptPreviewRequest,
	type MixedVatTaxSystem,
	type ProbeFnRequest,
	type RefundByItemsPreviewRequest,
	type UpsertClinicTaxProfileInput,
	type UsnVatRegime,
} from "@dental/shared";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders.js";

const tenderBreakdownResponseSchema = z.object({
	cashKopecks: z.number(),
	cardKopecks: z.number(),
	sbpKopecks: z.number(),
	advanceKopecks: z.number(),
	creditKopecks: z.number(),
});

export const mixedReceiptAllocatedLineSchema = z.object({
	sourceLineId: z.string(),
	invoiceItemId: z.string().optional(),
	serviceCatalogItemId: z.string().optional(),
	name: z.string(),
	fiscalCategory: fiscalCategorySchema,
	paymentSubject: ffd12PaymentSubjectSchema,
	tag1212: z.number(),
	vatRate: ffd12VatRateSchema,
	tag1199: z.number(),
	quantity: z.number(),
	quantityMilli: z.number(),
	unitPriceKopecks: z.number(),
	lineGrossKopecks: z.number(),
	lineDiscountKopecks: z.number(),
	lineBonusKopecks: z.number(),
	lineNetKopecks: z.number(),
	vatAmountKopecks: z.number(),
	tenders: tenderBreakdownResponseSchema,
	isMedicalTaxDeductible: z.boolean(),
	taxDeductionCode: z.enum(["01", "02"]).nullable(),
	markingCode: z.string().nullable(),
});
export type MixedReceiptAllocatedLineDto = z.infer<typeof mixedReceiptAllocatedLineSchema>;

export const mixedReceiptPreviewResponseSchema = z.object({
	ok: z.literal(true),
	profile: clinicTaxProfileSchema,
	lines: z.array(mixedReceiptAllocatedLineSchema),
	totals: z.object({
		totalGrossKopecks: z.number(),
		totalDiscountKopecks: z.number(),
		totalBonusKopecks: z.number(),
		totalNetKopecks: z.number(),
		totalVatKopecks: z.number(),
		knd1151156MedicalBaseKopecks: z.number(),
		tenders: tenderBreakdownResponseSchema,
	}),
});
export type MixedReceiptPreviewResponse = z.infer<typeof mixedReceiptPreviewResponseSchema>;

export const refundByItemsPreviewLineSchema = z.object({
	allocationId: z.string(),
	itemName: z.string(),
	fiscalCategory: fiscalCategorySchema,
	vatRate: ffd12VatRateSchema,
	isMedicalTaxDeductible: z.boolean(),
	refundTotalKopecks: z.number(),
	refundVatKopecks: z.number(),
	refundTenders: tenderBreakdownResponseSchema,
});
export type RefundByItemsPreviewLineDto = z.infer<typeof refundByItemsPreviewLineSchema>;

export const refundByItemsPreviewResponseSchema = z.object({
	ok: z.literal(true),
	paymentId: z.string(),
	lines: z.array(refundByItemsPreviewLineSchema),
	totals: z.object({
		totalRefundKopecks: z.number(),
		totalRefundVatKopecks: z.number(),
		medicalRefundDeductionDeltaKopecks: z.number(),
		tenders: tenderBreakdownResponseSchema,
	}),
});
export type RefundByItemsPreviewResponse = z.infer<typeof refundByItemsPreviewResponseSchema>;

export const fiscalSagaAttemptDtoSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	paymentSagaId: z.string().nullable().optional(),
	invoiceId: z.string().nullable().optional(),
	paymentId: z.string().nullable().optional(),
	fiscalReceiptQueueId: z.string().nullable().optional(),
	operationType: fiscalSagaOperationTypeSchema,
	attemptEpoch: z.number(),
	externalRequestId: z.string(),
	idempotencyKey: z.string(),
	state: fiscalSagaStateSchema,
	expectedFnSerial: z.string().nullable().optional(),
	lastKnownFdBeforeSend: z.number().nullable().optional(),
	confirmedFnNumber: z.string().nullable().optional(),
	confirmedFdNumber: z.number().nullable().optional(),
	confirmedFpd: z.string().nullable().optional(),
	confirmedFiscalSign: z.string().nullable().optional(),
	matchedBy: z.string().nullable().optional(),
	receiptTotalKopecks: z.number(),
	payloadSha256: z.string(),
	errorCode: z.string().nullable().optional(),
	errorMessage: z.string().nullable().optional(),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
});
export type FiscalSagaAttemptDto = z.infer<typeof fiscalSagaAttemptDtoSchema>;

export const fiscalSagasListResponseSchema = z.object({
	ok: z.literal(true),
	sagas: z.array(fiscalSagaAttemptDtoSchema),
});

export const fiscalSagaMutationResponseSchema = z.object({
	ok: z.literal(true),
	attempt: fiscalSagaAttemptDtoSchema,
});

export const branchOfflineLeaseDtoSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	clinicId: z.string(),
	deviceId: z.string(),
	legalInn: z.string(),
	leaseEpoch: z.number(),
	status: z.string(),
	maxOfflineReceipts: z.number(),
	issuedAt: z.string(),
	expiresAt: z.string(),
	revokedAt: z.string().nullable().optional(),
	settledAt: z.string().nullable().optional(),
	revocationReason: z.string().nullable().optional(),
});
export type BranchOfflineLeaseDto = z.infer<typeof branchOfflineLeaseDtoSchema>;

export const branchDepositEscrowReserveDtoSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	leaseId: z.string(),
	clinicId: z.string(),
	walletSourceType: z.string(),
	walletId: z.string(),
	sourceLegalInn: z.string(),
	offlineSpendReserveKopecks: z.number(),
	spentOfflineKopecks: z.number(),
	status: z.string(),
});
export type BranchDepositEscrowReserveDto = z.infer<typeof branchDepositEscrowReserveDtoSchema>;

export const activeBranchLeasesResponseSchema = z.object({
	ok: z.literal(true),
	leases: z.array(branchOfflineLeaseDtoSchema),
	reserves: z.array(branchDepositEscrowReserveDtoSchema),
});
export type ActiveBranchLeasesResponse = z.infer<typeof activeBranchLeasesResponseSchema>;

export const refreshBranchLeaseResponseSchema = z.object({
	ok: z.literal(true),
	lease: branchOfflineLeaseDtoSchema,
	reserves: z.array(branchDepositEscrowReserveDtoSchema),
	signingPublicKeyPem: z.string().optional(),
	canonicalPayload: z.string().optional(),
});

export const settleBranchLeaseResponseSchema = z.object({
	ok: z.literal(true),
	lease: branchOfflineLeaseDtoSchema,
	reserves: z.array(branchDepositEscrowReserveDtoSchema),
	idempotentReplay: z.boolean(),
	overdraftDetected: z.boolean(),
});

export const revokeBranchLeaseResponseSchema = z.object({
	ok: z.literal(true),
	lease: branchOfflineLeaseDtoSchema,
	releasedReserves: z.array(branchDepositEscrowReserveDtoSchema),
});

export const clinicTaxProfileDtoSchema = clinicTaxProfileSchema
	.extend({
		createdAt: z.string().optional(),
		updatedAt: z.string().optional(),
	})
	.passthrough();
export type ClinicTaxProfileDto = z.infer<typeof clinicTaxProfileDtoSchema>;

export const fiscalTaxProfilesListResponseSchema = z.object({
	ok: z.literal(true),
	profiles: z.array(clinicTaxProfileDtoSchema),
});

export const fiscalTaxProfileSaveResponseSchema = z.object({
	ok: z.literal(true),
	profile: clinicTaxProfileDtoSchema,
});

export async function fetchFiscalTaxProfilesApi(options?: {
	readonly signal?: AbortSignal | undefined;
}): Promise<readonly ClinicTaxProfileDto[]> {
	const res = await fetch("/api/fiscal/tax-profiles", {
		method: "GET",
		headers: denteClinicalReadHeaders(),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		fiscalTaxProfilesListResponseSchema,
		"Не удалось загрузить профили НДС клиники",
	);
	return parsed.profiles;
}

export async function saveFiscalTaxProfileApi(
	input: UpsertClinicTaxProfileInput,
): Promise<ClinicTaxProfileDto> {
	const res = await fetch("/api/fiscal/tax-profiles", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		fiscalTaxProfileSaveResponseSchema,
		"Не удалось сохранить профиль НДС клиники",
	);
	return parsed.profile;
}

export async function previewMixedReceipt(
	input: MixedReceiptPreviewRequest,
): Promise<MixedReceiptPreviewResponse> {
	const res = await fetch("/api/cashbox/mixed-receipt/preview", {
		method: "POST",
		headers: denteClinicalReadHeaders({
			"Content-Type": "application/json",
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		mixedReceiptPreviewResponseSchema,
		"Не удалось рассчитать ставки НДС в чеке",
	);
}

export async function previewRefundByItems(
	input: RefundByItemsPreviewRequest,
): Promise<RefundByItemsPreviewResponse> {
	const res = await fetch("/api/cashbox/refunds/preview-by-items", {
		method: "POST",
		headers: denteClinicalReadHeaders({
			"Content-Type": "application/json",
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		refundByItemsPreviewResponseSchema,
		"Не удалось рассчитать возврат по позициям чека",
	);
}

export async function fetchFiscalSagas(): Promise<readonly FiscalSagaAttemptDto[]> {
	const res = await fetch("/api/fiscal/sagas", {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	const parsed = await parseJsonEnvelope(
		res,
		fiscalSagasListResponseSchema,
		"Не удалось загрузить статус сверки чеков",
	);
	return parsed.sagas;
}

export async function probeFiscalSagaFn(
	sagaId: string,
	input: ProbeFnRequest = {},
): Promise<FiscalSagaAttemptDto> {
	const res = await fetch(`/api/fiscal/sagas/${encodeURIComponent(sagaId)}/probe-fn`, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		fiscalSagaMutationResponseSchema,
		"Не удалось проверить статус чека в кассе",
	);
	return parsed.attempt;
}

export async function issueFiscalSagaCorrection(
	sagaId: string,
	input: IssueCorrectionReceiptRequest = { correctionBasis: "self_detected" },
): Promise<FiscalSagaAttemptDto> {
	const res = await fetch(
		`/api/fiscal/sagas/${encodeURIComponent(sagaId)}/issue-correction`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(input),
		},
	);
	const parsed = await parseJsonEnvelope(
		res,
		fiscalSagaMutationResponseSchema,
		"Не удалось сформировать чек коррекции",
	);
	return parsed.attempt;
}

export async function fetchActiveBranchLease(query?: {
	readonly clinicId?: string | undefined;
	readonly deviceId?: string | undefined;
}): Promise<ActiveBranchLeasesResponse> {
	const searchParams = new URLSearchParams();
	if (query?.clinicId) searchParams.set("clinicId", query.clinicId);
	if (query?.deviceId) searchParams.set("deviceId", query.deviceId);
	const suffix = searchParams.toString();
	const url = suffix
		? `/api/sync/branch-lease/active?${suffix}`
		: "/api/sync/branch-lease/active";

	const res = await fetch(url, {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	return parseJsonEnvelope(
		res,
		activeBranchLeasesResponseSchema,
		"Не удалось получить состояние резерва автономной кассы",
	);
}

export async function refreshBranchLease(
	input: BranchOfflineLeaseRefreshRequest,
): Promise<z.infer<typeof refreshBranchLeaseResponseSchema>> {
	const res = await fetch("/api/sync/branch-lease/refresh", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		refreshBranchLeaseResponseSchema,
		"Не удалось обновить резерв автономной кассы",
	);
}

export async function settleBranchLease(
	input: BranchOfflineLeaseSettleRequest,
): Promise<z.infer<typeof settleBranchLeaseResponseSchema>> {
	const res = await fetch("/api/sync/branch-lease/settle", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		settleBranchLeaseResponseSchema,
		"Не удалось сверить и закрыть резерв автономной кассы",
	);
}

export async function revokeBranchLease(
	input: BranchOfflineLeaseRevokeRequest,
): Promise<z.infer<typeof revokeBranchLeaseResponseSchema>> {
	const res = await fetch("/api/sync/branch-lease/revoke", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		revokeBranchLeaseResponseSchema,
		"Не удалось отозвать резерв автономной кассы",
	);
}

export function formatTaxSystemHumanLabel(
	taxSystem: MixedVatTaxSystem,
	usnVatRegime: UsnVatRegime,
): string {
	const systemLabel =
		taxSystem === "osn"
			? "ОСНО"
			: taxSystem === "usn_income"
				? "УСН «Доходы»"
				: taxSystem === "usn_income_expense"
					? "УСН «Доходы − Расходы»"
					: taxSystem === "eshn"
						? "ЕСХН"
						: "Патент";

	const regimeLabel =
		usnVatRegime === "usn_5"
			? "НДС 5%"
			: usnVatRegime === "usn_7"
				? "НДС 7%"
				: usnVatRegime === "standard_10_22"
					? "НДС 22% / 10%"
					: usnVatRegime === "standard_10_20"
						? "НДС 20% / 10%"
						: "освобождение от НДС";

	return `${systemLabel} · ${regimeLabel}`;
}

export function formatVatRateHumanLabel(vatRate: Ffd12VatRate): string {
	switch (vatRate) {
		case "vat_none":
			return "Без НДС";
		case "vat_0":
			return "НДС 0%";
		case "vat_5":
		case "vat_5_105":
			return "НДС 5%";
		case "vat_7":
		case "vat_7_107":
			return "НДС 7%";
		case "vat_10":
		case "vat_10_110":
			return "НДС 10%";
		case "vat_20":
		case "vat_20_120":
			return "НДС 20%";
		case "vat_22":
		case "vat_22_122":
			return "НДС 22%";
	}
}

export function formatFiscalCategoryHumanLabel(category: FiscalCategory): string {
	switch (category) {
		case "medical_service":
			return "Медуслуга";
		case "lab_work":
			return "Зуботехническая работа";
		case "retail_goods":
			return "Товар (розница)";
		case "marked_goods":
			return "Маркированный товар";
		case "advance_deposit":
			return "Аванс на депозит";
	}
}

export function formatFiscalSagaStateHuman(state: FiscalSagaState): {
	readonly label: string;
	readonly tone: "neutral" | "success" | "warning" | "danger" | "info";
	readonly needsOperatorAction: boolean;
} {
	switch (state) {
		case "FISCAL_CONFIRMED":
			return { label: "Чек подтверждён", tone: "success", needsOperatorAction: false };
		case "SELF_CORRECTION_ISSUED":
			return { label: "Чек коррекции оформлен", tone: "success", needsOperatorAction: false };
		case "KKT_UNKNOWN_TIMEOUT":
			return { label: "Требует сверки в кассе", tone: "warning", needsOperatorAction: true };
		case "FN_ARCHIVE_PROBED":
			return { label: "Архив кассы опрошен", tone: "info", needsOperatorAction: true };
		case "DEAD_LETTER_NEEDS_OPERATOR":
			return { label: "Нужен чек коррекции", tone: "danger", needsOperatorAction: true };
		case "FAILED_REVERSIBLE":
			return { label: "Не пробит (можно повторить)", tone: "warning", needsOperatorAction: true };
		case "INITIATED":
		case "LOCAL_RESERVED":
		case "EXTERNAL_PENDING":
			return { label: "Отправляется в кассу", tone: "info", needsOperatorAction: false };
	}
}
