/**
 * cashboxPaymentAdapter.ts — Canonical Facade delegating to processCashboxPayment SSOT engine.
 * Eliminates duplicate legacy payment pipelines (Mandate 8bf, Mandate 8e).
 */

import {
	type CreatePaymentInput,
	type FiscalReceiptDetails,
	fiscalReceiptDetailsSchema,
	formatKopecksRu,
	normalizePaymentMethod,
	type Payment,
	paymentMethodSchema,
	paymentStatusSchema,
	rublesToKopecks,
} from "@dental/shared";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { toKopecks } from "../../money/patientDebt.js";
import { processCashboxPayment } from "../../routes/cashbox/cashboxPaymentProcessor.js";
import { narrowTaxDeductionCode } from "./types.js";

export type PaymentWithReplay = Payment & { isReplay?: boolean | undefined };

export class IdempotencyKeyRequiredError extends Error {
	readonly code = "IdempotencyKeyRequired";
	readonly statusCode = 400;

	constructor(
		message = "IdempotencyKeyRequired: Для проведения оплаты требуется идентификатор clientMutationId.",
	) {
		super(message);
		this.name = "IdempotencyKeyRequiredError";
	}
}

const ADAPTER_PASSTHROUGH_KEYS = [
	"patientId",
	"visitId",
	"documentId",
	"serviceId",
	"catalogItemId",
	"orderId",
	"isRetailSale",
	"amountKopecks",
	"amountRub",
	"discountPercent",
	"discountRub",
	"discountKopecks",
	"isWarranty",
	"familyGroupId",
	"payerFullName",
	"payerInn",
	"payerBirthDate",
	"payerIdentityDocument",
	"payerRelationship",
	"guaranteeLetterId",
	"allowOverdraft",
	"isUrgentCare",
	"isEmergency",
	"hasAcutePain",
	"dmsAmountKopecks",
	"dmsAmountRub",
	"certificateNumber",
	"certificateAmountKopecks",
	"certificateAmountRub",
	"cashAmountKopecks",
	"electronicAmountKopecks",
	"sbpAmountKopecks",
	"depositAmountKopecks",
	"familyDepositAmountKopecks",
	"bonusAmountKopecks",
	"cashAmountRub",
	"electronicAmountRub",
	"sbpAmountRub",
	"depositAmountRub",
	"familyDepositAmountRub",
	"bonusAmountRub",
	"carpulesCount",
	"drugName",
	"splitTenders",
	"taxCategory",
	"taxDeductionCode",
	"cashierFullName",
	"cashierUserId",
	"operatorId",
	"note",
	"isElectronicReceiptOnly",
	"customerContact",
	"isAdvanceDeposit",
	"advanceDepositTarget",
	"clientType",
	"buyerInn",
	"fiscalReceiptNumber",
	"fiscalReceiptIssuedAt",
	"printFormat",
] as const;

function readStringOrNull(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function readNullableStringField(value: unknown, fallback: string | null): string | null {
	if (typeof value === "string") return value;
	return fallback;
}

function resolvePaymentMethodFromOutcome(
	inputMethod: CreatePaymentInput["method"],
	outcomeMethod: unknown,
): Payment["method"] {
	if (inputMethod === "split" || outcomeMethod === "split") return "split";
	const parsed = paymentMethodSchema.safeParse(outcomeMethod);
	if (parsed.success) return parsed.data;
	return normalizePaymentMethod(typeof outcomeMethod === "string" ? outcomeMethod : inputMethod);
}

function resolvePaymentStatusFromOutcome(outcomeStatus: unknown): Payment["status"] {
	const parsed = paymentStatusSchema.safeParse(outcomeStatus);
	return parsed.success ? parsed.data : "paid";
}

function resolveFiscalReceiptFromOutcome(value: unknown): FiscalReceiptDetails | null {
	if (!isPlainRecord(value)) return null;
	const parsed = fiscalReceiptDetailsSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

export async function createPaymentInDb(
	organizationId: string,
	input: CreatePaymentInput,
): Promise<PaymentWithReplay> {
	validateAndResolvePaymentSplit(input);
	const effectiveMutationId = input.clientMutationId?.trim();
	if (!effectiveMutationId) {
		throw new IdempotencyKeyRequiredError();
	}

	const mappedPayload: Record<string, unknown> = {
		clientMutationId: effectiveMutationId,
		method: input.method,
	};
	for (const key of ADAPTER_PASSTHROUGH_KEYS) {
		const val: unknown = Reflect.get(input, key);
		if (val !== undefined) {
			mappedPayload[key] = val;
		}
	}
	const inputInvoiceId: unknown = Reflect.get(input, "invoiceId");
	const resolvedInvoiceId = input.documentId ?? inputInvoiceId;
	if (resolvedInvoiceId !== undefined) {
		mappedPayload.invoiceId = resolvedInvoiceId;
	}

	const outcome = await processCashboxPayment(
		organizationId,
		mappedPayload,
		effectiveMutationId,
	);

	if (outcome.statusCode !== 200) {
		throw new Error(
			outcome.body.message || outcome.body.error || "Ошибка проведения платежа в кассе",
		);
	}

	const responseData = outcome.body.data;
	if (!isPlainRecord(responseData)) {
		throw new Error("Некорректный ответ кассового процессора: отсутствует тело платежа");
	}
	const paymentId = typeof responseData.id === "string" ? responseData.id : "";
	const isReplay = typeof responseData.isReplay === "boolean" ? responseData.isReplay : undefined;
	const rawAmountRub = responseData.amountRub;
	const parsedAmountRub =
		typeof rawAmountRub === "number" && Number.isFinite(rawAmountRub)
			? rawAmountRub
			: rawAmountRub !== undefined && rawAmountRub !== null && Number.isFinite(Number(rawAmountRub))
				? Number(rawAmountRub)
				: (input.amountRub ?? 0);

	const fallbackInvoiceId = typeof inputInvoiceId === "string" ? inputInvoiceId : null;

	return {
		id: paymentId,
		organizationId: readStringOrNull(responseData.organizationId) ?? organizationId,
		patientId: readStringOrNull(responseData.patientId) ?? (input.patientId ?? ""),
		visitId: readNullableStringField(responseData.visitId, input.visitId ?? null),
		documentId: readNullableStringField(
			responseData.documentId,
			input.documentId ?? fallbackInvoiceId,
		),
		amountRub: parsedAmountRub,
		method: resolvePaymentMethodFromOutcome(input.method, responseData.method),
		clientMutationId: readStringOrNull(responseData.clientMutationId) ?? (effectiveMutationId || null),
		fiscalReceiptNumber: readStringOrNull(responseData.fiscalReceiptNumber),
		fiscalReceiptIssuedAt: readStringOrNull(responseData.fiscalReceiptIssuedAt),
		fiscalReceiptUrl: readStringOrNull(responseData.fiscalReceiptUrl),
		fiscalReceipt: resolveFiscalReceiptFromOutcome(responseData.fiscalReceipt),
		payerFullName: readStringOrNull(responseData.payerFullName) ?? input.payerFullName ?? null,
		payerInn: readStringOrNull(responseData.payerInn) ?? input.payerInn ?? null,
		payerBirthDate: readStringOrNull(responseData.payerBirthDate) ?? input.payerBirthDate ?? null,
		payerIdentityDocument:
			readStringOrNull(responseData.payerIdentityDocument) ?? input.payerIdentityDocument ?? null,
		payerRelationship:
			readStringOrNull(responseData.payerRelationship) ?? input.payerRelationship ?? null,
		taxDeductionCode:
			narrowTaxDeductionCode(
				typeof responseData.taxDeductionCode === "string" ? responseData.taxDeductionCode : null,
			) ??
			narrowTaxDeductionCode(
				typeof input.taxDeductionCode === "string" ? input.taxDeductionCode : null,
			),
		note: readStringOrNull(responseData.note) ?? input.note ?? null,
		createdAt: readStringOrNull(responseData.createdAt) ?? new Date().toISOString(),
		paidAt: readStringOrNull(responseData.paidAt) ?? new Date().toISOString(),
		status: resolvePaymentStatusFromOutcome(responseData.status),
		isReplay,
	};
}

export interface ResolvedPaymentSplit {
	readonly incomingPaymentKopecks: number;
	readonly rawCashKop: number;
	readonly rawElectronicKop: number;
	readonly rawDmsKop: number;
	readonly rawDepositKop: number;
	readonly rawBonusKop: number;
	readonly isSplit: boolean;
	readonly resolvedCashKop: number;
	readonly resolvedElectronicKop: number;
	readonly resolvedDmsKop: number;
	readonly resolvedDepositKop: number;
	readonly resolvedBonusKop: number;
	readonly isWarrantyOrFullDiscount: boolean;
}

export function validateAndResolvePaymentSplit(
	input: CreatePaymentInput,
): ResolvedPaymentSplit {
	const incomingPaymentKopecks =
		input.amountKopecks !== undefined && input.amountKopecks !== null
			? toSafeKopecksNumber(input.amountKopecks)
			: toKopecks(input.amountRub, "сумма оплаты");
	if (incomingPaymentKopecks < 0) {
		throw new Error("Сумма оплаты не может быть отрицательной.");
	}

	const rawCashKop =
		input.cashAmountKopecks ??
		(input.cashAmountRub != null ? rublesToKopecks(input.cashAmountRub) : 0);
	const rawElectronicKop =
		(input.electronicAmountKopecks ??
			(input.electronicAmountRub != null ? rublesToKopecks(input.electronicAmountRub) : 0)) +
		(input.sbpAmountKopecks ??
			(input.sbpAmountRub != null ? rublesToKopecks(input.sbpAmountRub) : 0));
	const rawDmsKop =
		input.dmsAmountKopecks ??
		(input.dmsAmountRub != null ? rublesToKopecks(input.dmsAmountRub) : 0);
	const rawDepositKop =
		input.depositAmountKopecks ??
		input.familyDepositAmountKopecks ??
		(input.depositAmountRub != null
			? rublesToKopecks(input.depositAmountRub)
			: input.familyDepositAmountRub != null
				? rublesToKopecks(input.familyDepositAmountRub)
				: 0);
	const rawBonusKop =
		input.bonusAmountKopecks ??
		(input.bonusAmountRub != null
			? rublesToKopecks(input.bonusAmountRub)
			: input.pointsToRedeem != null
				? rublesToKopecks(input.pointsToRedeem)
				: 0);
	const rawCertificateKop =
		(input.certificateAmountKopecks ??
			(input.certificateAmountRub != null ? rublesToKopecks(input.certificateAmountRub) : 0)) +
		(input.installmentAmountKopecks ??
			(input.installmentAmountRub != null ? rublesToKopecks(input.installmentAmountRub) : 0));

	const isSplit =
		(rawCashKop > 0 && rawElectronicKop > 0) ||
		(rawDmsKop > 0 && (rawCashKop > 0 || rawElectronicKop > 0 || rawDepositKop > 0 || rawBonusKop > 0)) ||
		(rawDepositKop > 0 && (rawCashKop > 0 || rawElectronicKop > 0 || rawDmsKop > 0 || rawBonusKop > 0)) ||
		(rawBonusKop > 0 && (rawCashKop > 0 || rawElectronicKop > 0 || rawDmsKop > 0 || rawDepositKop > 0)) ||
		rawCertificateKop > 0 ||
		input.method === "split" ||
		input.method === "mixed";

	let resolvedCashKop = rawCashKop;
	let resolvedElectronicKop = rawElectronicKop;
	let resolvedDmsKop = rawDmsKop;
	let resolvedDepositKop = rawDepositKop;
	let resolvedBonusKop = rawBonusKop;

	if (isSplit) {
		const nonCashElectronicKop = resolvedDmsKop + resolvedDepositKop + resolvedBonusKop + rawCertificateKop;
		const netIncomingKop = incomingPaymentKopecks - nonCashElectronicKop;

		if (resolvedCashKop === 0 && resolvedElectronicKop > 0 && resolvedElectronicKop < netIncomingKop) {
			resolvedCashKop = netIncomingKop - resolvedElectronicKop;
		} else if (resolvedElectronicKop === 0 && resolvedCashKop > 0 && resolvedCashKop < netIncomingKop) {
			resolvedElectronicKop = netIncomingKop - resolvedCashKop;
		}

		const totalAllocatedKop = resolvedCashKop + resolvedElectronicKop + resolvedDmsKop + resolvedDepositKop + resolvedBonusKop + rawCertificateKop;
		if (totalAllocatedKop !== incomingPaymentKopecks) {
			throw new Error(
				`Сумма частей смешанной оплаты (${formatKopecksRu(totalAllocatedKop)}) не совпадает с общей суммой (${formatKopecksRu(incomingPaymentKopecks)}).`,
			);
		}
		if (resolvedCashKop < 0 || resolvedElectronicKop < 0 || resolvedDmsKop < 0 || resolvedDepositKop < 0 || resolvedBonusKop < 0) {
			throw new Error("Части смешанной оплаты не могут быть отрицательными.");
		}
	}

	const isWarrantyOrFullDiscount =
		incomingPaymentKopecks === 0 &&
		(input.discountPercent === 100 ||
			input.amountRub === 0 ||
			Boolean(
				input.note &&
					/(гаранти|передел|скидк.*100|100%|безвозмездн|warranty|персонал|бесплатн)/i.test(
						input.note,
					),
			));

	if (incomingPaymentKopecks === 0 && !isWarrantyOrFullDiscount) {
		throw new Error("Сумма оплаты должна быть строго больше нуля.");
	}

	return {
		incomingPaymentKopecks,
		rawCashKop,
		rawElectronicKop,
		rawDmsKop,
		rawDepositKop,
		rawBonusKop,
		isSplit,
		resolvedCashKop,
		resolvedElectronicKop,
		resolvedDmsKop,
		resolvedDepositKop,
		resolvedBonusKop,
		isWarrantyOrFullDiscount,
	};
}
