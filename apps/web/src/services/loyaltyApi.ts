/**
 * loyaltyApi.ts — Единый типизированный HTTP-клиент Абонементов, Бонусных операций и Рефералов (SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST`) несёт RFC 9562 UUIDv7 `Idempotency-Key` (обязательно для абонементов).
 * - Целочисленные копейки (`*Kopecks`) и строгая Zod-валидация ответов (0 немых `.catch`, 0 слепых `as T`).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface LoyaltyMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildLoyaltyMutHeaders(
	options?: LoyaltyMutationOptions,
): Record<string, string> {
	const merged: Record<string, string> = {
		Accept: "application/json",
		"Content-Type": "application/json",
		...stripForbiddenAdminSecret(options?.headers),
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	};
	return denteClinicalMutationHeaders(merged);
}

export function toSafeKopecksInt(value: number | string | undefined | null): number {
	if (typeof value === "number" && Number.isFinite(value)) {
		return Math.trunc(value);
	}
	if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
		const parsed = Number.parseInt(value.trim(), 10);
		return Number.isSafeInteger(parsed) ? parsed : 0;
	}
	return 0;
}

export const abonementPaymentMethodSchema = z.enum([
	"cash",
	"card",
	"sbp",
	"online",
	"bank_transfer",
]);
export type AbonementPaymentMethod = z.infer<typeof abonementPaymentMethodSchema>;

export const patientAbonementDtoSchema = z
	.object({
		id: z.string(),
		patientId: z.string(),
		sellingClinicId: z.string().optional(),
		title: z.string(),
		totalUnits: z.number().int(),
		remainingUnits: z.number().int(),
		purchasePriceKopecks: bigintKopecksJsonSchema,
		unitAllocatedKopecks: bigintKopecksJsonSchema.optional(),
		listPricePerUnitKopecks: bigintKopecksJsonSchema.optional(),
		paymentMethod: z.string().optional(),
		allowFamilyMembers: z.boolean().optional(),
		status: z.enum(["active", "exhausted", "expired", "refunded"]).or(z.string()),
		expiresAt: z.string().nullable().optional(),
		createdAt: z.string().optional(),
	})
	.passthrough();
export type PatientAbonementDto = z.infer<typeof patientAbonementDtoSchema>;

const abonementListResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		items: z.array(patientAbonementDtoSchema),
	})
	.passthrough();

const createAbonementResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		abonement: patientAbonementDtoSchema,
	})
	.passthrough();

const redeemAbonementResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		abonementId: z.string(),
		remainingUnits: z.number().int(),
		status: z.string(),
		allocatedRevenueKopecks: bigintKopecksJsonSchema.optional(),
		clearingEntryId: z.string().nullable().optional(),
	})
	.passthrough();
export type RedeemAbonementResponse = z.infer<typeof redeemAbonementResponseSchema>;

const refundAbonementResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		abonementId: z.string(),
		status: z.string(),
		netCashRefundKopecks: bigintKopecksJsonSchema.optional(),
		grossRefundKopecks: bigintKopecksJsonSchema.optional(),
		bonusPointsToClawback: z.number().optional(),
	})
	.passthrough();
export type RefundAbonementResponse = z.infer<typeof refundAbonementResponseSchema>;

const bonusAccrualResponseSchema = z
	.object({
		success: z.boolean().optional(),
		activePoints: z.number().optional(),
		accruedPoints: z.number().optional(),
		message: z.string().optional(),
	})
	.passthrough();
export type BonusAccrualResponse = z.infer<typeof bonusAccrualResponseSchema>;

const bonusHoldResponseSchema = z
	.object({
		holdId: z.string().optional(),
		id: z.string().optional(),
		heldPoints: z.number().optional(),
		activePoints: z.number().optional(),
		status: z.string().optional(),
		message: z.string().optional(),
	})
	.passthrough();
export type BonusHoldResponse = z.infer<typeof bonusHoldResponseSchema>;

const bonusConfirmReleaseResponseSchema = z
	.object({
		success: z.boolean().optional(),
		activePoints: z.number().optional(),
		status: z.string().optional(),
		message: z.string().optional(),
	})
	.passthrough();
export type BonusConfirmReleaseResponse = z.infer<
	typeof bonusConfirmReleaseResponseSchema
>;

const processExpiredResponseSchema = z
	.object({
		success: z.boolean().optional(),
		expiredTransactionsCount: z.number().optional(),
		totalExpiredPoints: z.number().optional(),
		affectedPatientsCount: z.number().optional(),
	})
	.passthrough();
export type ProcessExpiredResponse = z.infer<typeof processExpiredResponseSchema>;

const referralAttributeResponseSchema = z
	.object({
		success: z.boolean().optional(),
		referralId: z.string().optional(),
		referrerPatientId: z.string().optional(),
	})
	.passthrough();
export type ReferralAttributeResponse = z.infer<
	typeof referralAttributeResponseSchema
>;

const referralRewardFirstVisitResponseSchema = z
	.object({
		success: z.boolean().optional(),
		rewarded: z.boolean(),
		message: z.string().optional(),
		referrerTier1RewardedPoints: z.number().optional(),
		referrerTier1RewardedKopecks: bigintKopecksJsonSchema.optional(),
		referrerTier2RewardedPoints: z.number().optional(),
		referrerTier2RewardedKopecks: bigintKopecksJsonSchema.optional(),
	})
	.passthrough();
export type ReferralRewardFirstVisitResponse = z.infer<
	typeof referralRewardFirstVisitResponseSchema
>;

export const loyaltyPaidPaymentOptionSchema = z.object({
	id: z.string(),
	amountKopecks: z.number().int(),
	status: z.string(),
	method: z.string(),
	paidAt: z.string().optional(),
	createdAt: z.string().optional(),
});

const loyaltyPaymentsResponseSchema = z
	.object({
		data: z.array(loyaltyPaidPaymentOptionSchema),
	})
	.passthrough();

export type LoyaltyPaidPaymentOption = z.infer<typeof loyaltyPaidPaymentOptionSchema>;

/**
 * GET /api/payments?patientId=... — оплаченные платежи пациента для выбора в <DenteSelect>
 */
export async function fetchPatientPaidPaymentsApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<LoyaltyPaidPaymentOption[]> {
	const trimmed = patientId.trim();
	if (!trimmed) return [];
	const res = await fetch(`/api/payments?patientId=${encodeURIComponent(trimmed)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		loyaltyPaymentsResponseSchema,
		"loyaltyApi",
		"оплаченных платежей пациента",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"оплаченных платежей пациента",
				"Оплаченных платежей у пациента пока нет.",
			),
	);
	return parsed.data.filter((p) => p.status === "paid" && p.amountKopecks > 0);
}

/**
 * GET /api/loyalty/abonements
 */
export async function fetchPatientAbonementsApi(
	params?: {
		readonly patientId?: string | undefined;
		readonly status?: "active" | "exhausted" | "expired" | "refunded" | undefined;
		readonly limit?: number | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<PatientAbonementDto[]> {
	const search = new URLSearchParams();
	if (params?.patientId?.trim()) search.set("patientId", params.patientId.trim());
	if (params?.status) search.set("status", params.status);
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	const query = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/loyalty/abonements${query}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		abonementListResponseSchema,
		"loyaltyApi",
		"списка абонементов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списка абонементов",
				"Абонементов у пациента пока нет.",
			),
	);
	return parsed.items;
}

export interface CreatePatientAbonementPayload {
	readonly patientId: string;
	readonly sellingClinicId: string;
	readonly title: string;
	readonly totalUnits: number;
	readonly purchasePriceKopecks: number;
	readonly listPricePerUnitKopecks: number;
	readonly paymentMethod?: AbonementPaymentMethod | undefined;
	readonly allowFamilyMembers?: boolean | undefined;
	readonly earnedBonusPoints?: number | undefined;
	readonly expiresAt?: string | undefined;
	readonly cashBoxId?: string | undefined;
	readonly familyGroupId?: string | undefined;
	readonly serviceCatalogItemId?: string | undefined;
}

/**
 * POST /api/loyalty/abonements
 */
export async function createPatientAbonementApi(
	payload: CreatePatientAbonementPayload,
	options?: LoyaltyMutationOptions,
): Promise<PatientAbonementDto> {
	if (!payload.title.trim() || payload.title.trim().length < 2) {
		throw new HttpResponseError("Укажите название абонемента (минимум 2 символа).", 400);
	}
	if (!Number.isInteger(payload.purchasePriceKopecks) || payload.purchasePriceKopecks <= 0) {
		throw new HttpResponseError("Стоимость абонемента должна быть больше нуля.", 400);
	}
	if (!Number.isInteger(payload.totalUnits) || payload.totalUnits < 1) {
		throw new HttpResponseError("Количество процедур должно быть не меньше 1.", 400);
	}
	const body: Record<string, unknown> = {
		patientId: payload.patientId.trim(),
		sellingClinicId: payload.sellingClinicId.trim(),
		title: payload.title.trim(),
		totalUnits: payload.totalUnits,
		purchasePriceKopecks: payload.purchasePriceKopecks,
		listPricePerUnitKopecks: payload.listPricePerUnitKopecks,
		paymentMethod: payload.paymentMethod ?? "card",
		allowFamilyMembers: Boolean(payload.allowFamilyMembers),
		earnedBonusPoints: payload.earnedBonusPoints ?? 0,
		...(payload.expiresAt ? { expiresAt: payload.expiresAt } : {}),
		...(payload.cashBoxId ? { cashBoxId: payload.cashBoxId } : {}),
		...(payload.familyGroupId ? { familyGroupId: payload.familyGroupId } : {}),
		...(payload.serviceCatalogItemId
			? { serviceCatalogItemId: payload.serviceCatalogItemId }
			: {}),
	};
	const res = await fetch("/api/loyalty/abonements", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify(body),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		createAbonementResponseSchema,
		"loyaltyApi",
		"оформления абонемента",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"оформления абонемента",
				"Проверьте данные клиники и пациента перед оформлением.",
			),
	);
	return parsed.abonement;
}

/**
 * POST /api/loyalty/abonements/:id/redeem
 */
export async function redeemPatientAbonementApi(
	abonementId: string,
	payload: {
		readonly redeemingClinicId: string;
		readonly doctorUserId: string;
		readonly patientId?: string | undefined;
		readonly visitId?: string | undefined;
		readonly appointmentId?: string | undefined;
		readonly unitsToDeduct?: number | undefined;
	},
	options?: LoyaltyMutationOptions,
): Promise<RedeemAbonementResponse> {
	const cleanId = abonementId.trim();
	if (!cleanId) {
		throw new HttpResponseError("Укажите абонемент для списания визита.", 400);
	}
	const units = payload.unitsToDeduct ?? 1;
	if (!Number.isInteger(units) || units < 1) {
		throw new HttpResponseError("Количество списываемых визитов должно быть не меньше 1.", 400);
	}
	const res = await fetch(
		`/api/loyalty/abonements/${encodeURIComponent(cleanId)}/redeem`,
		{
			method: "POST",
			headers: buildLoyaltyMutHeaders(options),
			body: JSON.stringify({
				redeemingClinicId: payload.redeemingClinicId.trim(),
				doctorUserId: payload.doctorUserId.trim(),
				unitsToDeduct: units,
				...(payload.patientId ? { patientId: payload.patientId.trim() } : {}),
				...(payload.visitId ? { visitId: payload.visitId.trim() } : {}),
				...(payload.appointmentId
					? { appointmentId: payload.appointmentId.trim() }
					: {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		redeemAbonementResponseSchema,
		"loyaltyApi",
		"списания визита по абонементу",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списания визита по абонементу",
				"Абонемент не найден или уже исчерпан.",
			),
	);
}

/**
 * POST /api/loyalty/abonements/:id/refund
 */
export async function refundPatientAbonementApi(
	abonementId: string,
	payload: {
		readonly calculationMode?:
			| "pro_rata_package_price"
			| "deduct_full_list_price_capped_at_paid"
			| undefined;
		readonly bonusClawbackPolicy?:
			| "bonus_debt_only"
			| "deduct_from_refund"
			| undefined;
		readonly method?: AbonementPaymentMethod | undefined;
		readonly reasonText?: string | undefined;
		readonly cashBoxId?: string | undefined;
		readonly operatorId?: string | undefined;
	} = {},
	options?: LoyaltyMutationOptions,
): Promise<RefundAbonementResponse> {
	const cleanId = abonementId.trim();
	if (!cleanId) {
		throw new HttpResponseError("Укажите абонемент для оформления возврата.", 400);
	}
	const res = await fetch(
		`/api/loyalty/abonements/${encodeURIComponent(cleanId)}/refund`,
		{
			method: "POST",
			headers: buildLoyaltyMutHeaders(options),
			body: JSON.stringify({
				calculationMode: payload.calculationMode ?? "pro_rata_package_price",
				bonusClawbackPolicy: payload.bonusClawbackPolicy ?? "bonus_debt_only",
				...(payload.method ? { method: payload.method } : {}),
				...(payload.reasonText?.trim()
					? { reasonText: payload.reasonText.trim() }
					: {}),
				...(payload.cashBoxId ? { cashBoxId: payload.cashBoxId } : {}),
				...(payload.operatorId ? { operatorId: payload.operatorId } : {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		refundAbonementResponseSchema,
		"loyaltyApi",
		"возврата по абонементу",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"возврата по абонементу",
				"Абонемент не найден или уже возвращён.",
			),
	);
}

/**
 * POST /api/loyalty/accrue-cashback
 */
export async function accrueLoyaltyCashbackApi(
	payload: {
		readonly patientId: string;
		readonly paidAmountRub: number;
		readonly paymentId?: string | undefined;
		readonly invoiceId?: string | undefined;
		readonly cashbackPercent?: number | undefined;
		readonly description?: string | undefined;
		readonly expiresInDays?: number | undefined;
	},
	options?: LoyaltyMutationOptions,
): Promise<BonusAccrualResponse> {
	if (!payload.paymentId?.trim() && !payload.invoiceId?.trim()) {
		throw new HttpResponseError(
			"Укажите номер подтверждённого платежа или счёта для начисления кэшбэка.",
			400,
		);
	}
	if (!Number.isFinite(payload.paidAmountRub) || payload.paidAmountRub <= 0) {
		throw new HttpResponseError("Сумма оплаты для кэшбэка должна быть больше нуля.", 400);
	}
	const res = await fetch("/api/loyalty/accrue-cashback", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify({
			patientId: payload.patientId.trim(),
			paidAmountRub: payload.paidAmountRub,
			...(payload.paymentId?.trim() ? { paymentId: payload.paymentId.trim() } : {}),
			...(payload.invoiceId?.trim() ? { invoiceId: payload.invoiceId.trim() } : {}),
			...(payload.cashbackPercent !== undefined
				? { cashbackPercent: payload.cashbackPercent }
				: {}),
			...(payload.description?.trim()
				? { description: payload.description.trim() }
				: {}),
			...(payload.expiresInDays !== undefined
				? { expiresInDays: payload.expiresInDays }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		bonusAccrualResponseSchema,
		"loyaltyApi",
		"начисления кэшбэка",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"начисления кэшбэка",
				"Платёж или счёт не найден.",
			),
	);
}

/**
 * POST /api/loyalty/hold
 */
export async function holdLoyaltyPointsApi(
	payload: {
		readonly patientId: string;
		readonly invoiceAmountRub: number;
		readonly pointsToHold: number;
		readonly invoiceId?: string | undefined;
		readonly allowFullCoverage?: boolean | undefined;
		readonly description?: string | undefined;
	},
	options?: LoyaltyMutationOptions,
): Promise<BonusHoldResponse> {
	if (!Number.isFinite(payload.pointsToHold) || payload.pointsToHold <= 0) {
		throw new HttpResponseError("Укажите сумму бонусов для резервирования.", 400);
	}
	if (!Number.isFinite(payload.invoiceAmountRub) || payload.invoiceAmountRub <= 0) {
		throw new HttpResponseError("Укажите сумму счёта больше нуля.", 400);
	}
	const res = await fetch("/api/loyalty/hold", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify({
			patientId: payload.patientId.trim(),
			invoiceAmountRub: payload.invoiceAmountRub,
			pointsToHold: payload.pointsToHold,
			allowFullCoverage: payload.allowFullCoverage ?? true,
			...(payload.invoiceId?.trim() ? { invoiceId: payload.invoiceId.trim() } : {}),
			...(payload.description?.trim()
				? { description: payload.description.trim() }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		bonusHoldResponseSchema,
		"loyaltyApi",
		"резервирования бонусов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"резервирования бонусов",
				"Пациент не найден.",
			),
	);
}

/**
 * POST /api/loyalty/confirm
 */
export async function confirmLoyaltyHoldApi(
	payload: {
		readonly holdId: string;
		readonly paymentId?: string | undefined;
	},
	options?: LoyaltyMutationOptions,
): Promise<BonusConfirmReleaseResponse> {
	const holdId = payload.holdId.trim();
	if (!holdId) {
		throw new HttpResponseError("Укажите номер активного резерва бонусов.", 400);
	}
	const res = await fetch("/api/loyalty/confirm", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify({
			holdId,
			...(payload.paymentId?.trim() ? { paymentId: payload.paymentId.trim() } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		bonusConfirmReleaseResponseSchema,
		"loyaltyApi",
		"подтверждения списания бонусов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"подтверждения списания бонусов",
				"Активный резерв бонусов не найден.",
			),
	);
}

/**
 * POST /api/loyalty/release
 */
export async function releaseLoyaltyHoldApi(
	payload: {
		readonly holdId: string;
		readonly reason?: string | undefined;
	},
	options?: LoyaltyMutationOptions,
): Promise<BonusConfirmReleaseResponse> {
	const holdId = payload.holdId.trim();
	if (!holdId) {
		throw new HttpResponseError("Укажите номер резерва для возврата баллов.", 400);
	}
	const res = await fetch("/api/loyalty/release", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify({
			holdId,
			...(payload.reason?.trim() ? { reason: payload.reason.trim() } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		bonusConfirmReleaseResponseSchema,
		"loyaltyApi",
		"снятия резерва бонусов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"снятия резерва бонусов",
				"Активный резерв бонусов не найден.",
			),
	);
}

/**
 * POST /api/loyalty/process-expired
 */
export async function processExpiredLoyaltyBonusesApi(
	payload: { readonly asOfDate?: string | undefined } = {},
	options?: LoyaltyMutationOptions,
): Promise<ProcessExpiredResponse> {
	const res = await fetch("/api/loyalty/process-expired", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify(
			payload.asOfDate ? { asOfDate: payload.asOfDate } : {},
		),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		processExpiredResponseSchema,
		"loyaltyApi",
		"списания просроченных бонусов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списания просроченных бонусов",
				"Не удалось обновить сроки действия бонусов.",
			),
	);
}

/**
 * POST /api/referrals/attribute
 */
export async function attributeReferralCodeApi(
	payload: {
		readonly refereePatientId: string;
		readonly referralCode: string;
	},
	options?: LoyaltyMutationOptions,
): Promise<ReferralAttributeResponse> {
	const code = payload.referralCode.trim();
	if (code.length < 3) {
		throw new HttpResponseError("Укажите реферальный код (минимум 3 символа).", 400);
	}
	const res = await fetch("/api/referrals/attribute", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify({
			refereePatientId: payload.refereePatientId.trim(),
			referralCode: code,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		referralAttributeResponseSchema,
		"loyaltyApi",
		"привязки реферального кода",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"привязки реферального кода",
				"Реферальный код или пациент не найдены.",
			),
	);
}

/**
 * POST /api/referrals/reward-first-visit
 */
export async function rewardReferralFirstVisitApi(
	payload: {
		readonly refereePatientId: string;
		readonly paymentId: string;
	},
	options?: LoyaltyMutationOptions,
): Promise<ReferralRewardFirstVisitResponse> {
	const paymentId = payload.paymentId.trim();
	if (!paymentId) {
		throw new HttpResponseError("Укажите номер подтверждённого платежа за первый визит.", 400);
	}
	const res = await fetch("/api/referrals/reward-first-visit", {
		method: "POST",
		headers: buildLoyaltyMutHeaders(options),
		body: JSON.stringify({
			refereePatientId: payload.refereePatientId.trim(),
			paymentId,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		referralRewardFirstVisitResponseSchema,
		"loyaltyApi",
		"начисления награды за первый визит",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"начисления награды за первый визит",
				"Реферальная привязка или подтверждённый платёж не найдены.",
			),
	);
}
