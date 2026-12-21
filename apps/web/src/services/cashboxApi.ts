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
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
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

function stripForbiddenAdminSecret(
	headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	if (!headers) return {};
	const clean: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[key] = value;
	}
	return clean;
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
