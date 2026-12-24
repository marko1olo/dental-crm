/**
 * corporateContractsApi.ts — Единый типизированный HTTP-клиент корпоративных договоров B2B и сооплаты (W49/B4 SSOT).
 *
 * Инварианты:
 * - Авторизация через `buildCleanReadHeaders` / `buildClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Все мутации (`POST`) передают RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, `unwrapApiEnvelope` и Zod-валидация ответов (0 тихих `catch`, 0 `as T`).
 */

import type {
	AddCorporateContractMemberInput,
	CreateCorporateContractInput,
	GenerateCorporateMonthlyActInput,
	SettleCorporateCopayInput,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import {
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildStandardReadErrorMessage,
	readClinicalJsonStrict,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";

const kopecksNumberOrStringSchema = z.union([
	z.number().int(),
	z.string().regex(/^-?\d+$/),
]);

export const corporateContractMemberSchema = z
	.object({
		id: z.string(),
		contractId: z.string(),
		patientId: z.string(),
		patientFullName: z.string().nullable().optional(),
		personalLimitKopecks: kopecksNumberOrStringSchema.nullable().optional(),
		spentKopecks: kopecksNumberOrStringSchema.optional(),
		isActive: z.boolean(),
	})
	.passthrough();

export type CorporateContractMemberDto = z.infer<
	typeof corporateContractMemberSchema
>;

export const corporateContractSchema = z
	.object({
		id: z.string(),
		organizationId: z.string().optional(),
		companyName: z.string(),
		companyInn: z.string().nullable().optional(),
		depositBalanceKopecks: kopecksNumberOrStringSchema,
		defaultEmployeeLimitKopecks: kopecksNumberOrStringSchema.nullable().optional(),
		defaultCopayCompanyBps: z.number().int().min(0).max(10000),
		validFrom: z.string(),
		validTo: z.string(),
		isActive: z.boolean(),
		createdAt: z.string().optional(),
		updatedAt: z.string().optional(),
		members: z.array(corporateContractMemberSchema).optional(),
	})
	.passthrough();

export type CorporateContractDto = z.infer<typeof corporateContractSchema>;

const listCorporateContractsResponseSchema = z
	.object({
		contracts: z.array(corporateContractSchema),
	})
	.passthrough();

export const createCorporateContractResponseSchema = z
	.object({
		contract: corporateContractSchema,
		members: z.array(corporateContractMemberSchema),
	})
	.passthrough();

export type CreateCorporateContractResponse = z.infer<
	typeof createCorporateContractResponseSchema
>;

const addCorporateContractMemberResponseSchema = z
	.object({
		member: corporateContractMemberSchema,
	})
	.passthrough();

export const settleCorporateCopayResponseSchema = z
	.object({
		contractId: z.string(),
		patientId: z.string(),
		totalAmountKopecks: z.number().int().nonnegative(),
		companyCopayBps: z.number().int().min(0).max(10000),
		companyShareKopecks: z.number().int().nonnegative(),
		employeeShareKopecks: z.number().int().nonnegative(),
		remainingDepositKopecks: z.number().int().nonnegative(),
		memberSpentKopecks: z.number().int().nonnegative(),
		companyPaymentId: z.string().nullable(),
		employeePaymentId: z.string().nullable(),
		fiscalReceiptQueueId: z.string().nullable(),
		fiscalizedAmountKopecks: z.number().int().nonnegative(),
	})
	.passthrough();

export type SettleCorporateCopayResponse = z.infer<
	typeof settleCorporateCopayResponseSchema
>;

export const corporateMonthlyActLineItemSchema = z
	.object({
		paymentId: z.string(),
		patientId: z.string(),
		patientFullName: z.string(),
		visitId: z.string().nullable(),
		amountKopecks: z.number().int().nonnegative(),
		paidAt: z.string(),
	})
	.passthrough();

export const corporateMonthlyActResponseSchema = z
	.object({
		actNumber: z.string(),
		contractId: z.string(),
		companyName: z.string(),
		companyInn: z.string().nullable(),
		periodStart: z.string(),
		periodEnd: z.string(),
		settlementChannel: z.literal("cashless_b2b_act"),
		excludedFromCashDrawerMain: z.boolean(),
		excludedFrom54Fz: z.boolean(),
		operationsCount: z.number().int().nonnegative(),
		totalB2bCoveredKopecks: z.number().int().nonnegative(),
		depositRemainingKopecks: z.number().int().nonnegative(),
		lineItems: z.array(corporateMonthlyActLineItemSchema),
	})
	.passthrough();

export type CorporateMonthlyActResponse = z.infer<
	typeof corporateMonthlyActResponseSchema
>;

function requireContractId(contractId: string): string {
	const trimmed = contractId.trim();
	if (!trimmed) {
		throw new HttpResponseError("Укажите корпоративный договор.", 400);
	}
	return trimmed;
}

async function parseUnwrappedResponse<T>(
	res: Response,
	schema: z.ZodType<T>,
	entityGenitiveRu: string,
	notFoundMessage: string,
): Promise<T> {
	const raw = await readClinicalJsonStrict(
		res,
		buildStandardReadErrorMessage(res.status, entityGenitiveRu, notFoundMessage),
		"corporateContractsApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = schema.safeParse(unwrapped);
	if (parsed.success) {
		return parsed.data;
	}
	const fallbackParsed = schema.safeParse(raw);
	if (fallbackParsed.success) {
		return fallbackParsed.data;
	}
	throw new HttpResponseError(
		`Не удалось прочитать ${entityGenitiveRu}: неожиданный формат ответа сервера.`,
		res.status,
	);
}

export async function fetchCorporateContractsApi(
	options?: ReadApiRequestOptions,
): Promise<CorporateContractDto[]> {
	const res = await fetch("/api/corporate-contracts", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await parseUnwrappedResponse(
		res,
		listCorporateContractsResponseSchema,
		"списка корпоративных договоров",
		"Корпоративные договоры не найдены.",
	);
	return parsed.contracts;
}

export async function createCorporateContractApi(
	payload: CreateCorporateContractInput,
	options?: ClinicalRequestOptions,
): Promise<CreateCorporateContractResponse> {
	const res = await fetch("/api/corporate-contracts", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseUnwrappedResponse(
		res,
		createCorporateContractResponseSchema,
		"создания корпоративного договора",
		"Не удалось сохранить корпоративный договор.",
	);
}

export async function addCorporateContractMemberApi(
	contractId: string,
	payload: AddCorporateContractMemberInput,
	options?: ClinicalRequestOptions,
): Promise<CorporateContractMemberDto> {
	const id = requireContractId(contractId);
	const res = await fetch(`/api/corporate-contracts/${encodeURIComponent(id)}/members`, {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await parseUnwrappedResponse(
		res,
		addCorporateContractMemberResponseSchema,
		"добавления сотрудника в договор",
		"Корпоративный договор или пациент не найден.",
	);
	return parsed.member;
}

export async function settleCorporateCopayApi(
	contractId: string,
	payload: SettleCorporateCopayInput,
	options?: ClinicalRequestOptions,
): Promise<SettleCorporateCopayResponse> {
	const id = requireContractId(contractId);
	const res = await fetch(
		`/api/corporate-contracts/${encodeURIComponent(id)}/settle-copay`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseUnwrappedResponse(
		res,
		settleCorporateCopayResponseSchema,
		"проведения корпоративной сооплаты",
		"Корпоративный договор или сотрудник не найден.",
	);
}

export async function generateCorporateMonthlyActApi(
	contractId: string,
	payload: GenerateCorporateMonthlyActInput,
	options?: ClinicalRequestOptions,
): Promise<CorporateMonthlyActResponse> {
	const id = requireContractId(contractId);
	const res = await fetch(
		`/api/corporate-contracts/${encodeURIComponent(id)}/monthly-act`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseUnwrappedResponse(
		res,
		corporateMonthlyActResponseSchema,
		"формирования акта по корпоративному договору",
		"Корпоративный договор не найден.",
	);
}
