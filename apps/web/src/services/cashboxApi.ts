/**
 * cashboxApi.ts — Typed HTTP client for patient balance and personal advance credit operations.
 *
 * Canonical routes:
 * - GET  /api/cashbox/patients/:patientId/balance
 * - POST /api/cashbox/patients/:patientId/advance/credit
 *
 * Invariants:
 * - Auth strictly uses `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Forbidden `x-dente-admin-secret` header is always stripped.
 * - Mutations send RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Inline template literals inside `fetch(...)` keep route-caller topology accurate.
 * - PostgreSQL BIGINT `*kopecks` fields accept safe JS integers or exact base-10 integer strings (no float math).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	extractCleanServerErrorMessage,
	readApiErrorPayload,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export const patientBalanceFamilyWalletSchema = z
	.object({
		hasFamily: z.boolean(),
		familyGroupId: z.string().nullable(),
		familyName: z.string().nullable(),
		familyBalanceKopecks: bigintKopecksJsonSchema,
		familyBalanceRub: z.number(),
		canSpend: z.boolean(),
		spendLimitKopecks: bigintKopecksJsonSchema.nullable(),
		availableToPatientKopecks: bigintKopecksJsonSchema,
		availableToPatientRub: z.number(),
	})
	.passthrough();

export const patientDetailedBalanceSchema = z
	.object({
		patientId: z.string(),
		patientFullName: z.string(),
		personalAdvanceKopecks: bigintKopecksJsonSchema,
		personalAdvanceRub: z.number(),
		familyWallet: patientBalanceFamilyWalletSchema,
		loyaltyBonusPoints: z.number(),
		totalAvailableForTreatmentKopecks: bigintKopecksJsonSchema,
		totalAvailableForTreatmentRub: z.number(),
	})
	.passthrough();

export const patientBalanceResponseSchema = z
	.object({
		success: z.literal(true),
		balance: patientDetailedBalanceSchema,
	})
	.passthrough();

export const creditAdvancePaymentMethodSchema = z.enum([
	"cash",
	"card",
	"sbp",
	"bank_transfer",
]);

export const creditAdvanceRequestSchema = z
	.object({
		amountKopecks: z.number().int().positive(),
		method: creditAdvancePaymentMethodSchema,
		cashBoxId: z.string().uuid().optional(),
		operatorId: z.string().uuid().optional(),
		notes: z.string().trim().max(1000).optional(),
	})
	.strict();

export const creditAdvancePaymentRecordSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		patientId: z.string(),
		amountKopecks: bigintKopecksJsonSchema,
		method: z.string(),
		status: z.string(),
		clientMutationId: z.string().nullable().optional(),
		note: z.string().nullable().optional(),
		paidAt: z.string().optional(),
	})
	.passthrough();

export const creditAdvanceDepositTagSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		patientId: z.string().nullable().optional(),
		patientName: z.string(),
		depositAmountKopecks: bigintKopecksJsonSchema,
		taggedTargetType: z.string(),
		taggedTargetName: z.string(),
		allocationStatus: z.string(),
	})
	.passthrough();

export const creditAdvanceCashOperationSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		cashBoxId: z.string(),
		shiftId: z.string().nullable().optional(),
		operationType: z.string(),
		amountKopecks: bigintKopecksJsonSchema,
		balanceBeforeKopecks: bigintKopecksJsonSchema,
		balanceAfterKopecks: bigintKopecksJsonSchema,
		reasonText: z.string().nullable().optional(),
	})
	.passthrough();

export const creditAdvanceResponseSchema = z
	.object({
		success: z.literal(true),
		payment: creditAdvancePaymentRecordSchema,
		depositTag: creditAdvanceDepositTagSchema.optional(),
		cashOperation: creditAdvanceCashOperationSchema.optional(),
		isDuplicate: z.boolean(),
	})
	.passthrough();

export type PatientDetailedBalance = z.infer<typeof patientDetailedBalanceSchema>;
export type CreditAdvancePaymentMethod = z.infer<typeof creditAdvancePaymentMethodSchema>;
export type CreditAdvanceInput = z.infer<typeof creditAdvanceRequestSchema>;
export type CreditAdvanceResponse = z.infer<typeof creditAdvanceResponseSchema>;

export interface CashboxRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function defaultBalanceErrorMessage(status: number): string {
	switch (status) {
		case 400:
			return "Проверьте корректность выбранного пациента перед загрузкой баланса.";
		case 401:
			return "Требуется вход в систему для просмотра баланса пациента.";
		case 403:
			return "Недостаточно прав для просмотра баланса пациента.";
		case 404:
			return "Пациент не найден.";
		case 409:
			return "Не удалось загрузить баланс из-за конфликта данных. Обновите карточку.";
		case 422:
			return "Сервер отклонил запрос баланса. Проверьте карточку пациента.";
		case 429:
			return "Слишком много запросов. Подождите немного и повторите попытку.";
		default:
			if (status >= 500) {
				return "Не удалось загрузить баланс пациента из-за сбоя сервера. Повторите попытку позже.";
			}
			return "Не удалось загрузить баланс пациента. Повторите попытку.";
	}
}

function defaultAdvanceCreditErrorMessage(status: number): string {
	switch (status) {
		case 400:
			return "Проверьте сумму и способ пополнения аванса.";
		case 401:
			return "Требуется авторизация сотрудника для пополнения аванса.";
		case 403:
			return "Недостаточно прав для пополнения аванса.";
		case 404:
			return "Пациент или кассовый счёт не найден.";
		case 409:
			return "Операция конфликтует с ранее отправленным запросом. Проверьте баланс и повторите попытку.";
		case 422:
			return "Не удалось провести аванс: выбранный расчётный период закрыт или данные не прошли проверку.";
		case 429:
			return "Слишком много запросов. Подождите немного и повторите попытку.";
		default:
			if (status >= 500) {
				return "Не удалось пополнить аванс из-за сбоя сервера. Баланс не изменился — повторите попытку позже.";
			}
			return "Не удалось пополнить аванс. Баланс не изменился — повторите попытку.";
	}
}

async function buildCleanCashboxError(
	res: Response,
	fallbackFactory: (status: number) => string,
): Promise<HttpResponseError> {
	const payload = await readApiErrorPayload(res);
	const fallback = fallbackFactory(res.status);
	return new HttpResponseError(
		extractCleanServerErrorMessage(payload, fallback),
		res.status,
	);
}

function readExplicitIdempotencyKey(
	cleanedHeaders: Readonly<Record<string, string>>,
	optionKey: string | undefined,
): string {
	const fromOption = optionKey?.trim();
	if (fromOption) return fromOption;
	for (const [key, value] of Object.entries(cleanedHeaders)) {
		if (key.toLowerCase() === "idempotency-key" && value.trim().length > 0) {
			return value.trim();
		}
	}
	return generateUuidV7();
}

export async function fetchPatientBalanceApi(
	patientId: string,
	options?: CashboxRequestOptions,
): Promise<PatientDetailedBalance> {
	const res = await fetch(
		`/api/cashbox/patients/${encodeURIComponent(patientId)}/balance`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({
				Accept: "application/json",
				...stripForbiddenAdminSecret(options?.headers),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	if (!res.ok) {
		throw await buildCleanCashboxError(res, defaultBalanceErrorMessage);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[cashboxApi] Сервер вернул некорректный JSON для баланса пациента",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать баланс пациента: некорректный ответ сервера.",
			res.status,
		);
	}

	const parsed = patientBalanceResponseSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn(
			"[cashboxApi] Ответ баланса пациента не прошёл проверку структуры",
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось прочитать баланс пациента: неожиданный формат ответа сервера.",
			res.status,
		);
	}

	return parsed.data.balance;
}

export async function creditPatientAdvanceApi(
	patientId: string,
	payload: CreditAdvanceInput,
	options?: CashboxRequestOptions,
): Promise<CreditAdvanceResponse> {
	const normalizedBody: Record<string, unknown> = {
		amountKopecks: payload.amountKopecks,
		method: payload.method,
		...(payload.cashBoxId !== undefined ? { cashBoxId: payload.cashBoxId } : {}),
		...(payload.operatorId !== undefined ? { operatorId: payload.operatorId } : {}),
		...(payload.notes !== undefined ? { notes: payload.notes } : {}),
	};
	const extraKeys = Object.keys(payload).filter(
		(key) =>
			key !== "amountKopecks" &&
			key !== "method" &&
			key !== "cashBoxId" &&
			key !== "operatorId" &&
			key !== "notes",
	);
	if (extraKeys.length > 0) {
		throw new HttpResponseError(
			"Проверьте поля пополнения аванса: переданы лишние параметры.",
			400,
		);
	}
	const validatedInput = creditAdvanceRequestSchema.safeParse(normalizedBody);
	if (!validatedInput.success) {
		throw new HttpResponseError(
			"Проверьте сумму и способ пополнения аванса.",
			400,
		);
	}

	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const idempotencyKey = readExplicitIdempotencyKey(
		cleanedHeaders,
		options?.idempotencyKey,
	);

	const res = await fetch(
		`/api/cashbox/patients/${encodeURIComponent(patientId)}/advance/credit`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...cleanedHeaders,
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify(validatedInput.data),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	if (!res.ok) {
		throw await buildCleanCashboxError(res, defaultAdvanceCreditErrorMessage);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			"[cashboxApi] Сервер вернул некорректный JSON после пополнения аванса",
			err,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось подтвердить пополнение аванса: некорректный ответ сервера. Проверьте баланс перед повтором.",
			res.status,
		);
	}

	const parsed = creditAdvanceResponseSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn(
			"[cashboxApi] Ответ пополнения аванса не прошёл проверку структуры",
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			"Не удалось подтвердить пополнение аванса: неожиданный формат ответа сервера. Проверьте баланс перед повтором.",
			res.status,
		);
	}

	return parsed.data;
}

export interface FiscalXReportQuery {
	readonly cashierFullName?: string | undefined;
	readonly shiftNumber?: number | undefined;
	readonly print?: boolean | undefined;
}

export const fiscalXReportResponseSchema = z
	.object({
		success: z.literal(true),
		reportType: z.literal("x_report"),
		shiftNumber: z.number().int(),
		status: z.enum(["open", "closed"]),
		openedAt: z.string(),
		printedAt: z.string(),
		cashierFullName: z.string(),
		totalCashInDrawerRub: z.number(),
		totalCashInDrawerKopecks: bigintKopecksJsonSchema,
		totalIncomeRub: z.number(),
		totalIncomeKopecks: bigintKopecksJsonSchema,
		totalExpenseRub: z.number(),
		totalExpenseKopecks: bigintKopecksJsonSchema,
		openShiftsCount: z.number().int().nonnegative(),
		boxesCount: z.number().int().nonnegative(),
		kktResult: z.unknown().optional(),
	})
	.passthrough();

export type FiscalXReportResponse = z.infer<typeof fiscalXReportResponseSchema>;

function fallbackXReportError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"сводки текущей кассовой смены",
		"Открытая кассовая смена не найдена.",
	);
}

export async function fetchFiscalXReportApi(
	query?: FiscalXReportQuery,
	options?: ReadApiRequestOptions,
): Promise<FiscalXReportResponse> {
	const params = new URLSearchParams();
	if (query?.cashierFullName?.trim()) {
		params.set("cashierFullName", query.cashierFullName.trim());
	}
	if (query?.shiftNumber !== undefined) {
		if (!Number.isInteger(query.shiftNumber)) {
			throw new HttpResponseError("Номер смены должен быть целым числом.", 400);
		}
		params.set("shiftNumber", String(query.shiftNumber));
	}
	if (query?.print !== undefined) {
		params.set("print", String(query.print));
	}
	const suffix = buildOptionalQuerySuffix(params);

	const res = await fetch(`/api/fiscal/x-report${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		fiscalXReportResponseSchema,
		"cashboxApi",
		"сводки текущей кассовой смены",
		fallbackXReportError,
	);
}

export async function printFiscalXReportRequest(
	payload?: {
		readonly cashierFullName?: string | undefined;
		readonly shiftNumber?: number | undefined;
	},
	options?: CashboxRequestOptions,
): Promise<Response> {
	return fetch("/api/fiscal/x-report", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify({
			...(payload?.cashierFullName?.trim()
				? { cashierFullName: payload.cashierFullName.trim() }
				: {}),
			...(payload?.shiftNumber !== undefined
				? { shiftNumber: payload.shiftNumber }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export const debitAdvanceRequestSchema = z
	.object({
		amountKopecks: z.number().int().positive(),
		visitId: z.string().uuid().optional(),
		invoiceId: z.string().uuid().optional(),
		allowFamilyFallback: z.boolean().optional(),
		notes: z.string().trim().max(1000).optional(),
	})
	.strict();

export const debitAdvanceResponseSchema = z
	.object({
		success: z.literal(true),
		isDuplicate: z.boolean().optional(),
	})
	.passthrough();

export type DebitAdvanceInput = z.infer<typeof debitAdvanceRequestSchema>;
export type DebitAdvanceResponse = z.infer<typeof debitAdvanceResponseSchema>;

function fallbackAdvanceDebitError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"списания аванса пациента",
		"Пациент или счёт на оплату не найден.",
	);
}

export async function debitPatientAdvanceApi(
	patientId: string,
	payload: DebitAdvanceInput,
	options?: CashboxRequestOptions,
): Promise<DebitAdvanceResponse> {
	const trimmedPatientId = patientId.trim();
	if (!trimmedPatientId) {
		throw new HttpResponseError("Укажите идентификатор пациента.", 400);
	}
	const validated = debitAdvanceRequestSchema.safeParse(payload);
	if (!validated.success) {
		throw new HttpResponseError("Проверьте сумму и параметры списания аванса.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const idempotencyKey = readExplicitIdempotencyKey(
		cleanedHeaders,
		options?.idempotencyKey,
	);
	const res = await fetch(
		`/api/cashbox/patients/${encodeURIComponent(trimmedPatientId)}/advance/debit`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...cleanedHeaders,
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify(validated.data),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		debitAdvanceResponseSchema,
		"cashboxApi",
		"списания аванса пациента",
		fallbackAdvanceDebitError,
	);
}

const cashBoxPatchRequestSchema = z
	.object({
		name: z.string().trim().min(1).max(200).optional(),
		kkmModel: z.string().trim().max(200).nullable().optional(),
		kkmSerialNumber: z.string().trim().max(200).nullable().optional(),
		branchId: z.string().trim().max(200).nullable().optional(),
		kkmActive: z.boolean().optional(),
	})
	.strict();

const cashBoxPatchResponseSchema = z
	.object({
		data: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export type PatchCashBoxInput = z.infer<typeof cashBoxPatchRequestSchema>;

export async function updateCashBoxApi(
	cashBoxId: string,
	payload: PatchCashBoxInput,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = cashBoxId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор кассового счёта.", 400);
	}
	const validated = cashBoxPatchRequestSchema.safeParse(payload);
	if (!validated.success) {
		throw new HttpResponseError("Проверьте параметры кассового аппарата.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const idempotencyKey = readExplicitIdempotencyKey(
		cleanedHeaders,
		options?.idempotencyKey,
	);
	const res = await fetch(
		`/api/cash/cash-box/${encodeURIComponent(trimmedId)}`,
		{
			method: "PATCH",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...cleanedHeaders,
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify(validated.data),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		cashBoxPatchResponseSchema,
		"cashboxApi",
		"обновления кассового аппарата",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления кассового аппарата",
				"Кассовый аппарат не найден.",
			),
	);
	return parsed.data;
}

const retryFiscalizeResponseSchema = z.record(z.string(), z.unknown());

export async function retryTransactionFiscalizeApi(
	transactionId: string,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = transactionId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор платежа.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const idempotencyKey = readExplicitIdempotencyKey(
		cleanedHeaders,
		options?.idempotencyKey,
	);
	const res = await fetch(
		`/api/cashbox/transactions/${encodeURIComponent(trimmedId)}/retry-fiscalize`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				...cleanedHeaders,
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		retryFiscalizeResponseSchema,
		"cashboxApi",
		"повторной печати кассового чека",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"повторной печати кассового чека",
				"Платёж для повторной печати чека не найден.",
			),
	);
}

const genericCashboxObjectSchema = z.record(z.string(), z.unknown());

function buildCashboxMutHeaders(options?: CashboxRequestOptions): Record<string, string> {
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const idempotencyKey = readExplicitIdempotencyKey(
		cleanedHeaders,
		options?.idempotencyKey,
	);
	const dedupedHeaders: Record<string, string> = {};
	for (const [key, value] of Object.entries(cleanedHeaders)) {
		if (key.toLowerCase() !== "idempotency-key") {
			dedupedHeaders[key] = value;
		}
	}
	return denteClinicalMutationHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
		...dedupedHeaders,
		"Idempotency-Key": idempotencyKey,
	});
}

export async function fetchFamilyGroupByIdApi(
	familyGroupId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = familyGroupId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор семейной группы.", 400);
	}
	const res = await fetch(`/api/finance/family/${encodeURIComponent(trimmedId)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"семейного счёта",
		(status) =>
			buildStandardReadErrorMessage(status, "семейного счёта", "Семейная группа не найдена."),
	);
}

export async function validateInvoicePlanApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/invoices/validate-plan", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"проверки сметы плана лечения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки сметы плана лечения",
				"План лечения не найден.",
			),
	);
}

export async function createFiscalCorrectionReceiptApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/fiscal/correction", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"формирования чека коррекции",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"формирования чека коррекции",
				"Операция коррекции недоступна.",
			),
	);
}

export async function createFiscalSelfCorrectionReceiptApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/fiscal/correction/self-calculation", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"формирования чека самостоятельной коррекции",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"формирования чека самостоятельной коррекции",
				"Операция коррекции недоступна.",
			),
	);
}

export async function createFiscalPrescriptionCorrectionReceiptApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/fiscal/correction/prescription", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"формирования чека коррекции по предписанию",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"формирования чека коррекции по предписанию",
				"Операция коррекции недоступна.",
			),
	);
}

export async function fetchAccountingAdjustmentNotesApi(
	params?: { readonly limit?: number | undefined; readonly cashShiftId?: string | undefined },
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const search = new URLSearchParams();
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	if (params?.cashShiftId?.trim()) search.set("cashShiftId", params.cashShiftId.trim());
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/accounting/adjustment-notes${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"корректировочных записок",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"корректировочных записок",
				"Корректировочные записки не найдены.",
			),
	);
}

export async function createAccountingAdjustmentNoteApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/accounting/adjustment-notes", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"создания корректировочной записки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"создания корректировочной записки",
				"Связанная кассовая операция не найдена.",
			),
	);
}

export async function recordShiftHandoverDiscrepancyApi(
	shiftId: string,
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = shiftId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор кассовой смены.", 400);
	}
	const res = await fetch(
		`/api/cashbox/shifts/${encodeURIComponent(trimmedId)}/handover-discrepancy`,
		{
			method: "POST",
			headers: buildCashboxMutHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"фиксации расхождения кассовой смены",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"фиксации расхождения кассовой смены",
				"Кассовая смена не найдена.",
			),
	);
}

export async function reconcileShiftAcquiringApi(
	shiftId: string,
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = shiftId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор кассовой смены.", 400);
	}
	const res = await fetch(
		`/api/cashbox/shifts/${encodeURIComponent(trimmedId)}/acquiring-reconcile`,
		{
			method: "POST",
			headers: buildCashboxMutHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"сверки терминала оплаты",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"выполнить сверку терминала",
				"Кассовая смена не найдена.",
			),
	);
}

export async function fetchShiftAcquiringReconciliationsApi(
	shiftId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = shiftId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор кассовой смены.", 400);
	}
	const res = await fetch(
		`/api/cashbox/shifts/${encodeURIComponent(trimmedId)}/acquiring-reconciliations`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"сверок терминала оплаты",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сверок терминала оплаты",
				"Сверки для смены не найдены.",
			),
	);
}

export async function resolveAcquiringReconciliationItemApi(
	reconciliationId: string,
	itemId: string,
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedReconId = reconciliationId.trim();
	const trimmedItemId = itemId.trim();
	if (!trimmedReconId || !trimmedItemId) {
		throw new HttpResponseError("Укажите идентификаторы сверки и позиции.", 400);
	}
	const res = await fetch(
		`/api/cashbox/acquiring-reconciliations/${encodeURIComponent(trimmedReconId)}/items/${encodeURIComponent(trimmedItemId)}/resolve`,
		{
			method: "PATCH",
			headers: buildCashboxMutHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"урегулирования расхождения сверки",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"закрыть расхождение сверки",
				"Позиция сверки не найдена.",
			),
	);
}

function buildStandardMutationErrorMessage(
	status: number,
	actionInfinitiveRu: string,
	notFoundMessage: string,
): string {
	switch (status) {
		case 400:
			return `Проверьте данные перед тем, как ${actionInfinitiveRu}.`;
		case 401:
			return `Войдите в систему, чтобы ${actionInfinitiveRu}.`;
		case 403:
			return `Недостаточно прав, чтобы ${actionInfinitiveRu}.`;
		case 404:
			return notFoundMessage;
		case 409:
			return `Данные уже изменились — обновите экран и повторите попытку (${actionInfinitiveRu}).`;
		case 422:
			return `Банк или сервер отклонил запрос (${actionInfinitiveRu}). Проверьте параметры.`;
		case 429:
			return "Слишком много запросов. Подождите немного и попробуйте снова.";
		case 501:
			return "Автоматический обмен с банком не настроен. Подтвердите операцию вручную по выписке.";
		default:
			if (status >= 500) {
				return `Не удалось ${actionInfinitiveRu} из-за сбоя сервера. Повторите попытку позже.`;
			}
			return `Не удалось ${actionInfinitiveRu}. Повторите попытку.`;
	}
}

export async function verifySbpPayloadApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sbp/verify-payload", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"проверки данных СБП",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"проверить ссылку СБП",
				"Платёж СБП не найден.",
			),
	);
}

export async function refundSbpQrPaymentApi(
	qrId: string,
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = qrId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор оплаты СБП.", 400);
	}
	const res = await fetch(`/api/sbp/qr/${encodeURIComponent(trimmedId)}/refund`, {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"возврата оплаты СБП",
		(status) =>
			status === 501
				? "Шлюз возвратов СБП не настроен. Если деньги уже вернули по банковской выписке, отметьте ручное подтверждение и укажите номер документа."
				: buildStandardMutationErrorMessage(
						status,
						"оформить возврат оплаты СБП",
						"Платёж СБП не найден.",
					),
	);
}

export async function fetchSberbankOrderStatusApi(
	orderId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = orderId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор заказа эквайринга.", 400);
	}
	const res = await fetch(`/api/sberbank/status/${encodeURIComponent(trimmedId)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"статуса оплаты картой",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статуса оплаты картой",
				"Транзакция оплаты картой не найдена.",
			),
	);
}

export async function createSberbankPaymentApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sberbank/pay", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"инициализации оплаты картой",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"начать оплату картой",
				"Платёжный шлюз недоступен.",
			),
	);
}

export async function cancelOrReconcileSberbankPaymentApi(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sberbank/cancel-or-reconcile", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericCashboxObjectSchema,
		"cashboxApi",
		"отмены или сверки оплаты картой",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"отменить или сверить оплату картой",
				"Транзакция оплаты картой не найдена.",
			),
	);
}

// ---------------------------------------------------------------------------
// Unified Acquiring Bus (W49A) & Tier-2 Cloud KKT (W51)
// ---------------------------------------------------------------------------

export const acquiringProviderCodeClientSchema = z.enum([
	"tbank",
	"yookassa",
	"alfa",
	"tochka",
	"sberbank",
	"stripe",
	"kaspi",
	"payme",
	"click",
]);
export type AcquiringProviderCodeClient = z.infer<
	typeof acquiringProviderCodeClientSchema
>;

export const acquiringPaymentStatusResponseSchema = z
	.object({
		success: z.boolean().optional(),
		provider: z.string(),
		providerPaymentId: z.string(),
		status: z.string(),
		paidKopecks: bigintKopecksJsonSchema,
		paidRubString: z.string().optional(),
		refundedKopecks: bigintKopecksJsonSchema.optional(),
		rrn: z.string().nullable().optional(),
		authCode: z.string().nullable().optional(),
		paidAtIso: z.string().nullable().optional(),
		rawStatus: z.string().optional(),
	})
	.passthrough();
export type AcquiringPaymentStatusResponse = z.infer<
	typeof acquiringPaymentStatusResponseSchema
>;

export const acquiringRefundResponseSchema = z
	.object({
		success: z.boolean().optional(),
		provider: z.string(),
		providerPaymentId: z.string(),
		providerRefundId: z.string(),
		status: z.string(),
		refundKopecks: bigintKopecksJsonSchema,
		refundRubString: z.string().optional(),
		isFullRefund: z.boolean().optional(),
		fiscalizationOwner: z.string().optional(),
		fiscalReceiptTransmittedToProvider: z.boolean().optional(),
	})
	.passthrough();
export type AcquiringRefundResponse = z.infer<
	typeof acquiringRefundResponseSchema
>;

export const acquiringProbeResponseSchema = z
	.object({
		ok: z.boolean(),
		latencyMs: z.number().nonnegative().optional(),
		humanMessageRu: z.string().optional(),
		errorCode: z.string().nullable().optional(),
	})
	.passthrough();
export type AcquiringProbeResponse = z.infer<
	typeof acquiringProbeResponseSchema
>;

export interface RefundAcquiringPaymentInput {
	readonly refundKopecks: number;
	readonly reason: string;
	readonly fiscalizationOwner?: "local_kkt" | "acquirer_cloud_kkt" | undefined;
}

export async function fetchAcquiringPaymentStatusApi(
	provider: AcquiringProviderCodeClient,
	providerPaymentId: string,
	options?: ReadApiRequestOptions,
): Promise<AcquiringPaymentStatusResponse> {
	const trimmedId = providerPaymentId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите номер банковской операции.", 400);
	}
	const res = await fetch(
		`/api/acquiring/payments/${encodeURIComponent(provider)}/${encodeURIComponent(trimmedId)}/status`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		acquiringPaymentStatusResponseSchema,
		"cashboxApi",
		"статуса платежа эквайринга",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статуса платежа эквайринга",
				"Банковская операция не найдена.",
			),
	);
}

export async function refundAcquiringPaymentApi(
	provider: AcquiringProviderCodeClient,
	providerPaymentId: string,
	input: RefundAcquiringPaymentInput,
	options?: CashboxRequestOptions,
): Promise<AcquiringRefundResponse> {
	const trimmedId = providerPaymentId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите номер банковской операции для возврата.", 400);
	}
	if (!Number.isInteger(input.refundKopecks) || input.refundKopecks <= 0) {
		throw new HttpResponseError("Сумма возврата должна быть больше нуля.", 400);
	}
	const reason = input.reason.trim();
	if (!reason) {
		throw new HttpResponseError("Укажите причину возврата оплаты.", 400);
	}
	const res = await fetch(
		`/api/acquiring/payments/${encodeURIComponent(provider)}/${encodeURIComponent(trimmedId)}/refund`,
		{
			method: "POST",
			headers: buildCashboxMutHeaders(options),
			body: JSON.stringify({
				refundKopecks: input.refundKopecks,
				reason,
				...(input.fiscalizationOwner !== undefined
					? { fiscalizationOwner: input.fiscalizationOwner }
					: {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		acquiringRefundResponseSchema,
		"cashboxApi",
		"возврата оплаты эквайринга",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"оформить возврат через банк",
				"Банковская операция не найдена.",
			),
	);
}

export async function probeAcquiringProviderApi(
	provider: AcquiringProviderCodeClient,
	options?: CashboxRequestOptions,
): Promise<AcquiringProbeResponse> {
	const res = await fetch(`/api/acquiring/probe/${encodeURIComponent(provider)}`, {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		acquiringProbeResponseSchema,
		"cashboxApi",
		"проверки связи с банком-эквайером",
		(status) =>
			buildStandardMutationErrorMessage(
				status,
				"проверить связь с банком",
				"Настройки подключения для этого банка ещё не заданы.",
			),
	);
}

export const cloudKktProviderCodeClientSchema = z.enum([
	"cloud_kassir",
	"komtet_kassa",
	"modul_kassa",
	"life_pay",
	"ofd_ru_ferma",
	"orange_data",
	"evotor_cloud",
]);
export type CloudKktProviderCodeClient = z.infer<
	typeof cloudKktProviderCodeClientSchema
>;

export interface CloudKktReceiptLineInput {
	readonly lineId?: string | undefined;
	readonly name: string;
	readonly unitPriceKopecks: number;
	readonly quantity: number;
	readonly vatRate:
		| "vat_none"
		| "vat_0"
		| "vat_5"
		| "vat_7"
		| "vat_10"
		| "vat_20"
		| "vat_22";
	readonly isMedicalArt149?: boolean | undefined;
}

export interface DispatchCloudKktReceiptInput {
	readonly provider: CloudKktProviderCodeClient;
	readonly operationType?: "income" | "income_return" | "expense" | "expense_return" | undefined;
	readonly cashierName?: string | undefined;
	readonly customerContact: string;
	readonly customerName?: string | undefined;
	readonly visitId?: string | null | undefined;
	readonly paymentId?: string | null | undefined;
	readonly tenders: {
		readonly cashKopecks?: number | undefined;
		readonly cardKopecks?: number | undefined;
		readonly sbpKopecks?: number | undefined;
		readonly advanceKopecks?: number | undefined;
		readonly creditKopecks?: number | undefined;
	};
	readonly items: readonly CloudKktReceiptLineInput[];
}

export const cloudKktDispatchResponseSchema = z
	.object({
		success: z.boolean(),
		deduplicated: z.boolean().optional(),
		queueId: z.string().optional(),
		providerCode: z.string(),
		status: z.string(),
		externalRequestId: z.string().optional(),
		providerReceiptId: z.string().nullable().optional(),
		fnSerial: z.string().nullable().optional(),
		fiscalDocumentNumber: z.string().nullable().optional(),
		fiscalSign: z.string().nullable().optional(),
		receiptIssuedAt: z.string().optional(),
		totalNetKopecks: bigintKopecksJsonSchema.optional(),
		totalNetRubString: z.string().optional(),
		errorCode: z.string().nullable().optional(),
		errorMessage: z.string().nullable().optional(),
	})
	.passthrough();
export type CloudKktDispatchResponse = z.infer<
	typeof cloudKktDispatchResponseSchema
>;

export const cloudKktStatusResponseSchema = z
	.object({
		success: z.boolean().optional(),
		providerCode: z.string().optional(),
		providerReceiptId: z.string().optional(),
		status: z.string(),
		fnSerial: z.string().nullable().optional(),
		fiscalDocumentNumber: z.string().nullable().optional(),
		fiscalSign: z.string().nullable().optional(),
		errorMessage: z.string().nullable().optional(),
	})
	.passthrough();
export type CloudKktStatusResponse = z.infer<
	typeof cloudKktStatusResponseSchema
>;

export const cloudKktProbeResponseSchema = z
	.object({
		providerCode: z.string().optional(),
		ok: z.boolean(),
		latencyMs: z.number().nonnegative().optional(),
		humanMessageRu: z.string().optional(),
		errorCode: z.string().nullable().optional(),
	})
	.passthrough();
export type CloudKktProbeResponse = z.infer<typeof cloudKktProbeResponseSchema>;

export async function dispatchCloudKktReceiptApi(
	input: DispatchCloudKktReceiptInput,
	options?: CashboxRequestOptions,
): Promise<CloudKktDispatchResponse> {
	const contact = input.customerContact.trim();
	if (contact.length < 3) {
		throw new HttpResponseError(
			"Укажите телефон или почту пациента для отправки чека.",
			400,
		);
	}
	if (input.items.length === 0) {
		throw new HttpResponseError("Добавьте хотя бы одну позицию в кассовый чек.", 400);
	}
	const res = await fetch("/api/fiscal/cloud/receipts", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify({
			provider: input.provider,
			operationType: input.operationType ?? "income",
			...(input.cashierName?.trim()
				? { cashierName: input.cashierName.trim() }
				: {}),
			customerContact: contact,
			...(input.customerName?.trim()
				? { customerName: input.customerName.trim() }
				: {}),
			...(input.visitId !== undefined ? { visitId: input.visitId } : {}),
			...(input.paymentId !== undefined ? { paymentId: input.paymentId } : {}),
			tenders: {
				cashKopecks: input.tenders.cashKopecks ?? 0,
				cardKopecks: input.tenders.cardKopecks ?? 0,
				sbpKopecks: input.tenders.sbpKopecks ?? 0,
				advanceKopecks: input.tenders.advanceKopecks ?? 0,
				creditKopecks: input.tenders.creditKopecks ?? 0,
			},
			items: input.items.map((item) => ({
				...(item.lineId ? { lineId: item.lineId } : {}),
				name: item.name,
				unitPriceKopecks: item.unitPriceKopecks,
				quantity: item.quantity,
				vatRate: item.vatRate,
				...(item.isMedicalArt149 !== undefined
					? { isMedicalArt149: item.isMedicalArt149 }
					: {}),
			})),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		cloudKktDispatchResponseSchema,
		"cashboxApi",
		"отправки чека в облачную кассу",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отправки чека в облачную кассу",
				"Настройки облачной кассы не найдены.",
			),
	);
}

export async function fetchCloudKktReceiptStatusApi(
	provider: CloudKktProviderCodeClient,
	providerReceiptId: string,
	options?: ReadApiRequestOptions,
): Promise<CloudKktStatusResponse> {
	const trimmedId = providerReceiptId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите номер чека в облачной кассе.", 400);
	}
	const res = await fetch(
		`/api/fiscal/cloud/${encodeURIComponent(provider)}/status/${encodeURIComponent(trimmedId)}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		cloudKktStatusResponseSchema,
		"cashboxApi",
		"статуса чека в облачной кассе",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статуса чека в облачной кассе",
				"Чек с таким номером в облачной кассе не найден.",
			),
	);
}

export async function probeCloudKktProviderApi(
	provider: CloudKktProviderCodeClient,
	options?: CashboxRequestOptions,
): Promise<CloudKktProbeResponse> {
	const res = await fetch(
		`/api/fiscal/cloud/${encodeURIComponent(provider)}/probe`,
		{
			method: "POST",
			headers: buildCashboxMutHeaders(options),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		cloudKktProbeResponseSchema,
		"cashboxApi",
		"проверки связи с облачной кассой",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки связи с облачной кассой",
				"Подключение к выбранной облачной кассе не настроено.",
			),
	);
}

export async function openCashboxShiftRequest(
	payload: Record<string, unknown> = {},
	options?: CashboxRequestOptions,
): Promise<Response> {
	return fetch("/api/cashbox/shift/open", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function closeCashboxShiftRequest(
	payload: Record<string, unknown> = {},
	options?: CashboxRequestOptions,
): Promise<Response> {
	return fetch("/api/cashbox/shift/close", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

function buildOptionalBranchQuerySuffix(clinicId: string | undefined): string {
	const trimmedClinicId = clinicId?.trim();
	return trimmedClinicId && trimmedClinicId !== "default" && trimmedClinicId !== "all"
		? `?clinicId=${encodeURIComponent(trimmedClinicId)}`
		: "";
}

/**
 * Канонический GET /api/cash/cash-box (SSOT для кассовых ящиков, рассрочек и смены).
 */
export async function fetchCashBoxesRawRequest(
	options?: ReadApiRequestOptions & { readonly clinicId?: string | undefined },
): Promise<Response> {
	const querySuffix = buildOptionalBranchQuerySuffix(options?.clinicId);
	return fetch(`/api/cash/cash-box${querySuffix}`, {
		method: "GET",
		credentials: "same-origin",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

/**
 * Канонический GET /api/cashbox/shift (SSOT для текущего состояния кассовой смены).
 */
export async function fetchCashboxShiftRawRequest(
	options?: ReadApiRequestOptions & { readonly clinicId?: string | undefined },
): Promise<Response> {
	const querySuffix = buildOptionalBranchQuerySuffix(options?.clinicId);
	return fetch(`/api/cashbox/shift${querySuffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

/**
 * Канонический POST /api/cashbox/payments (SSOT для оплаты счетов и гарантийных проводок).
 * Сохраняет переданный вызывающим UUIDv7 Idempotency-Key без перегенерации на ретраях.
 */
export async function createCashboxPaymentRawRequest(
	payload: Record<string, unknown> | string,
	options?: CashboxRequestOptions,
): Promise<Response> {
	const serializedBody = typeof payload === "string" ? payload : JSON.stringify(payload);
	return fetch("/api/cashbox/payments", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: serializedBody,
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export type InstallmentTranchePaymentMethod = "cash" | "card" | "sbp" | "online";

export interface PayInstallmentTranchePayload {
	readonly cashBoxId?: string | undefined;
	readonly paymentMethod?: InstallmentTranchePaymentMethod | undefined;
	readonly amountPaidKopecks?: number | undefined;
}

/**
 * Канонический GET /api/installments?patientId=... (SSOT для списка договоров рассрочки пациента).
 */
export async function fetchInstallmentContractsRawRequest(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<Response> {
	return fetch(`/api/installments?patientId=${encodeURIComponent(patientId)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

/**
 * Канонический GET /api/installments/:id (SSOT для деталей договора и графика траншей).
 */
export async function fetchInstallmentContractByIdRawRequest(
	contractId: string,
	options?: ReadApiRequestOptions,
): Promise<Response> {
	return fetch(`/api/installments/${encodeURIComponent(contractId)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

/**
 * Канонический POST /api/installments (SSOT для внутренней и банковской рассрочки).
 * Сохраняет переданный вызывающим UUIDv7 Idempotency-Key без перегенерации на ретраях.
 */
export async function createInstallmentContractRawRequest(
	payload: Record<string, unknown>,
	options?: CashboxRequestOptions,
): Promise<Response> {
	return fetch("/api/installments", {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

/**
 * Канонический POST /api/installments/tranches/:id/pay (SSOT для оплаты взноса рассрочки).
 * Сохраняет переданный вызывающим UUIDv7 Idempotency-Key и явно передаёт способ оплаты.
 */
export async function payInstallmentTrancheRawRequest(
	trancheId: string,
	payload: PayInstallmentTranchePayload,
	options?: CashboxRequestOptions,
): Promise<Response> {
	const body: Record<string, unknown> = {
		...(payload.cashBoxId !== undefined ? { cashBoxId: payload.cashBoxId } : {}),
		...(payload.paymentMethod !== undefined ? { paymentMethod: payload.paymentMethod } : {}),
		...(payload.amountPaidKopecks !== undefined
			? { amountPaidKopecks: payload.amountPaidKopecks }
			: {}),
	};
	return fetch(`/api/installments/tranches/${encodeURIComponent(trancheId)}/pay`, {
		method: "POST",
		headers: buildCashboxMutHeaders(options),
		body: JSON.stringify(body),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}
