import {
	generateUuidV7,
	paymentSagaChannelSchema,
	paymentSagaOperationKindSchema,
	paymentSagaStateSchema,
	type ConfirmPaymentSagaTerminalInput,
	type CrptMarkingValidationResponse,
	type InitiatePaymentSagaInput,
	type PaymentExecutionSagaDto,
} from "@dental/shared";
import { z } from "zod";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import { searchPatientsList } from "../../../services/patientsApi";
import {
	closeCashboxShiftRequest,
	fetchCashboxShiftRawRequest,
} from "../../../services/cashboxApi";
import { clientLogger } from "../../../services/logging/clientLogger";

export interface ZReportData {
	readonly shiftNumber: number;
	readonly cashierFullName: string;
	readonly countedCashRub: number;
	readonly expectedCashInDrawerRub: number;
	readonly incomeCashRub: number;
	readonly incomeElectronicRub: number;
	readonly incomeSbpRub: number;
	readonly advanceOffsetRub: number;
	readonly netRevenueRub: number;
	readonly differenceRub: number;
	readonly isBalanced: boolean;
	readonly encashmentAmountRub: number;
	readonly force: boolean;
	readonly allowUnfinishedVisits: boolean;
	readonly idempotencyKey: string;
	readonly fiscalDocNumber?: string | number | null | undefined;
	readonly fiscalSign?: string | null | undefined;
	readonly qrString?: string | null | undefined;
	readonly [key: string]: unknown;
}

export interface CashShiftAutoFetchedData {
	readonly hasOpenShift?: boolean | undefined;
	readonly incomeCashRub?: number | undefined;
	readonly incomeElectronicRub?: number | undefined;
	readonly incomeSbpRub?: number | undefined;
	readonly advanceOffsetRub?: number | undefined;
	readonly returnTotalRub?: number | undefined;
	readonly insuranceTotalRub?: number | undefined;
	readonly netRevenueRub?: number | undefined;
	readonly initialChangeFundRub?: number | undefined;
	readonly cashInDrawerRub?: number | undefined;
	readonly shiftNumber?: number | undefined;
}

export interface SagaPatientOption {
	readonly id: string;
	readonly fullName: string;
}

const paymentExecutionSagaDtoSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	workstationId: z.string().nullable(),
	patientId: z.string(),
	invoiceId: z.string().nullable(),
	visitId: z.string().nullable(),
	clientMutationId: z.string(),
	operationKind: paymentSagaOperationKindSchema,
	paymentChannel: z.string(),
	amountKopecks: z.number(),
	state: paymentSagaStateSchema,
	providerOrderId: z.string().nullable(),
	qrcId: z.string().nullable(),
	providerTrxId: z.string().nullable(),
	rrn: z.string().nullable(),
	authCode: z.string().nullable(),
	cardMask: z.string().nullable(),
	slipText: z.string().nullable(),
	paymentId: z.string().nullable(),
	fiscalQueueId: z.string().nullable(),
	lastError: z.string().nullable(),
	expiresAt: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
});

const crptResultSchema = z.object({
	code: z.string(),
	kizSha256: z.string(),
	reqId: z.string(),
	reqTimestamp: z.number(),
	checkMode: z.enum(["online_cdn", "local_module"]),
	isAllowed: z.boolean(),
	blockReason: z.string().nullable(),
	inst: z.string().optional(),
	ver: z.string().optional(),
	tag1260: z.object({
		fois: z.literal("030"),
		date: z.string(),
		number: z.literal("1944"),
		industryAttribute: z.string(),
	}),
});

const crptValidationResponseSchema = z.object({
	allAllowed: z.boolean(),
	results: z.array(crptResultSchema),
});

const SAGAS_STORAGE_KEY = "dente_shift_payment_sagas_v1";

export interface PaymentSagasStorageScope {
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
}

function readActiveStaffUserId(): string {
	if (typeof window === "undefined" || !window.localStorage) return "anon";
	for (const key of ["dente_cached_active_staff_user", "dental-crm:active-user:v1"]) {
		try {
			const raw = window.localStorage.getItem(key);
			if (!raw) continue;
			const parsed: unknown = JSON.parse(raw);
			if (isPlainRecord(parsed) && typeof parsed.id === "string" && parsed.id.trim().length > 0) {
				return parsed.id.trim();
			}
		} catch (err: unknown) {
			clientLogger.warn("[shiftClosingApi] Failed to read active staff user id", err, {
				module: "Shift",
			});
		}
	}
	return "anon";
}

export function resolvePaymentSagasStorageKey(scope?: PaymentSagasStorageScope): string {
	const orgScope = resolveActiveOfflineOrgScope(scope?.organizationId);
	const explicitUserId = typeof scope?.userId === "string" ? scope.userId.trim() : "";
	const userScope = explicitUserId || readActiveStaffUserId();
	return `${SAGAS_STORAGE_KEY}:${orgScope}:${userScope}`;
}

export function loadStoredPaymentSagas(scope?: PaymentSagasStorageScope): PaymentExecutionSagaDto[] {
	if (typeof window === "undefined") return [];
	try {
		const rawText = window.localStorage.getItem(resolvePaymentSagasStorageKey(scope));
		if (!rawText) return [];
		const parsedJson: unknown = JSON.parse(rawText);
		const arrSchema = z.array(paymentExecutionSagaDtoSchema);
		const parsed = arrSchema.safeParse(parsedJson);
		return parsed.success ? parsed.data.slice(0, 20) : [];
	} catch (err: unknown) {
		clientLogger.warn("[shiftClosingApi] Failed to read stored payment sagas", err, {
			module: "Shift",
		});
		return [];
	}
}

export function saveStoredPaymentSagas(
	sagas: readonly PaymentExecutionSagaDto[],
	scope?: PaymentSagasStorageScope,
): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(
			resolvePaymentSagasStorageKey(scope),
			JSON.stringify(sagas.slice(0, 20)),
		);
	} catch (err: unknown) {
		clientLogger.warn("[shiftClosingApi] Failed to persist payment sagas", err, {
			module: "Shift",
		});
	}
}

function readNum(obj: Record<string, unknown>, key: string): number | undefined {
	const v = obj[key];
	return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export async function fetchCurrentCashShift(): Promise<CashShiftAutoFetchedData> {
	const res = await fetchCashboxShiftRawRequest();
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			`Не удалось загрузить данные кассовой смены (HTTP ${res.status})`,
		);
		clientLogger.warn(
			"[CashShiftClosingModal] Ошибка ответа сервера при загрузке смены",
			{ status: res.status, message: msg },
			{ module: "Shift" },
		);
		throw new Error(msg);
	}
	const rawJson: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawJson);
	const data = isPlainRecord(unwrapped)
		? unwrapped
		: isPlainRecord(rawJson)
			? rawJson
			: null;
	if (!data) {
		throw new Error("Сервер вернул некорректный ответ при загрузке кассовой смены");
	}

	const hasOpenShift = data.hasOpenShift !== false;
	const shiftNumber = readNum(data, "shiftNumber");
	if (!hasOpenShift) {
		return {
			hasOpenShift: false,
			incomeCashRub: 0,
			incomeElectronicRub: 0,
			incomeSbpRub: 0,
			advanceOffsetRub: 0,
			returnTotalRub: 0,
			insuranceTotalRub: 0,
			netRevenueRub: 0,
			initialChangeFundRub: 0,
			cashInDrawerRub: 0,
			shiftNumber,
		};
	}

	return {
		hasOpenShift: true,
		incomeCashRub: readNum(data, "incomeCashRub") ?? 0,
		incomeElectronicRub: readNum(data, "incomeElectronicRub") ?? 0,
		incomeSbpRub: readNum(data, "incomeSbpRub") ?? 0,
		advanceOffsetRub: readNum(data, "advanceOffsetRub") ?? 0,
		returnTotalRub: readNum(data, "returnTotalRub") ?? 0,
		insuranceTotalRub: readNum(data, "insuranceTotalRub") ?? 0,
		netRevenueRub: readNum(data, "netRevenueRub"),
		initialChangeFundRub: readNum(data, "startingBalanceRub") ?? 0,
		cashInDrawerRub: readNum(data, "expectedCashInDrawerRub"),
		shiftNumber,
	};
}

export interface CloseShiftPayload {
	readonly shiftNumber: number;
	readonly cashierFullName: string;
	readonly countedCashRub: number;
	readonly incomeCashRub: number;
	readonly incomeElectronicRub: number;
	readonly incomeSbpRub: number;
	readonly advanceOffsetRub: number;
	readonly netRevenueRub: number;
	readonly differenceRub: number;
	readonly isBalanced: boolean;
	readonly force: boolean;
	readonly allowUnfinishedVisits: boolean;
	readonly idempotencyKey: string;
}

function readFiscalFields(obj: Record<string, unknown> | null): {
	fiscalDocNumber?: string | number | null | undefined;
	fiscalSign?: string | null | undefined;
	qrString?: string | null | undefined;
} {
	if (!obj) return {};
	const fiscalDocNumber =
		typeof obj.fiscalDocNumber === "string" || typeof obj.fiscalDocNumber === "number"
			? obj.fiscalDocNumber
			: undefined;
	const fiscalSign = typeof obj.fiscalSign === "string" ? obj.fiscalSign : undefined;
	const qrString = typeof obj.qrString === "string" ? obj.qrString : undefined;
	return { fiscalDocNumber, fiscalSign, qrString };
}

export async function closeCashShift(
	payload: CloseShiftPayload,
	expectedCashInDrawer: number,
	encashmentAmountRub: number,
): Promise<ZReportData> {
	const res = await closeCashboxShiftRequest(
		{ ...payload },
		{ idempotencyKey: payload.idempotencyKey },
	);

	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка закрытия смены (HTTP ${res.status})`);
		throw new Error(msg);
	}

	let json: unknown;
	try {
		json = await res.json();
	} catch (parseErr: unknown) {
		clientLogger.warn("Failed to parse shift close response JSON", parseErr, { module: "Shift" });
		throw new Error("Сервер вернул некорректный JSON-ответ при закрытии смены");
	}

	const topObj = isPlainRecord(json) ? json : null;
	const dataObj = topObj && isPlainRecord(topObj.data) ? topObj.data : null;
	const zReportObj =
		(dataObj && isPlainRecord(dataObj.zReportData) ? dataObj.zReportData : null) ??
		(topObj && isPlainRecord(topObj.zReportData) ? topObj.zReportData : null);
	const reconObj =
		(dataObj && isPlainRecord(dataObj.reconciliation) ? dataObj.reconciliation : null) ??
		(topObj && isPlainRecord(topObj.reconciliation) ? topObj.reconciliation : null);

	const baseFields = zReportObj ?? reconObj ?? dataObj ?? {};
	const fiscalFromReport = readFiscalFields(baseFields);
	const fiscalFromRecon = readFiscalFields(reconObj);
	const fiscalFromZ = readFiscalFields(zReportObj);

	return {
		...payload,
		expectedCashInDrawerRub: expectedCashInDrawer,
		encashmentAmountRub,
		...baseFields,
		fiscalDocNumber:
			fiscalFromReport.fiscalDocNumber ??
			fiscalFromRecon.fiscalDocNumber ??
			fiscalFromZ.fiscalDocNumber,
		fiscalSign:
			fiscalFromReport.fiscalSign ??
			fiscalFromRecon.fiscalSign ??
			fiscalFromZ.fiscalSign,
		qrString:
			fiscalFromReport.qrString ??
			fiscalFromRecon.qrString ??
			fiscalFromZ.qrString,
	};
}

export async function fetchPatientsForShiftSaga(): Promise<SagaPatientOption[]> {
	try {
		const arr = await searchPatientsList("", 20);
		return arr.map((item) => ({
			id: item.id,
			fullName: item.fullName.trim(),
		}));
	} catch (err: unknown) {
		clientLogger.warn(
			"[shiftClosingApi] Ошибка загрузки списка пациентов для сверки терминала",
			err,
			{ module: "Shift" },
		);
		throw err;
	}
}

function parseSagaResponse(unwrapped: unknown, raw: unknown): PaymentExecutionSagaDto {
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const candidate = obj && isPlainRecord(obj.saga) ? obj.saga : obj;
	const parsed = paymentExecutionSagaDtoSchema.safeParse(candidate);
	if (!parsed.success) {
		throw new Error("Сервер вернул некорректный статус платёжной операции");
	}
	return parsed.data;
}

export async function initiatePaymentSagaRequest(
	input: InitiatePaymentSagaInput,
): Promise<{ saga: PaymentExecutionSagaDto; deduplicated: boolean }> {
	const res = await fetch("/api/payments/sagas/initiate", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders(),
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось инициировать платёж на терминале");
		throw new Error(msg);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return {
		saga: parseSagaResponse(unwrapped, raw),
		deduplicated: Boolean(obj && obj.deduplicated === true),
	};
}

export async function confirmPaymentSagaTerminalRequest(
	sagaId: string,
	input: ConfirmPaymentSagaTerminalInput,
): Promise<PaymentExecutionSagaDto> {
	const res = await fetch(`/api/payments/sagas/${encodeURIComponent(sagaId)}/confirm-terminal`, {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders(),
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось подтвердить результат терминала");
		throw new Error(msg);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	return parseSagaResponse(unwrapped, raw);
}

export async function reconcilePaymentSagaRequest(
	sagaId: string,
): Promise<PaymentExecutionSagaDto> {
	const res = await fetch(`/api/payments/sagas/${encodeURIComponent(sagaId)}/reconcile`, {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders(),
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify({}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось выполнить сверку операции терминала");
		throw new Error(msg);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	return parseSagaResponse(unwrapped, raw);
}

export async function validateFiscalMarkingCodes(
	codes: readonly string[],
): Promise<CrptMarkingValidationResponse> {
	const res = await fetch("/api/fiscal/marking/validate", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders(),
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify({
			codes: [...codes],
			timeoutMs: 1500,
		}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось проверить коды маркировки");
		throw new Error(msg);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped) ? unwrapped : raw;
	const parsed = crptValidationResponseSchema.safeParse(candidate);
	if (!parsed.success) {
		throw new Error("Сервер вернул некорректный отчёт проверки маркировки");
	}
	return parsed.data;
}

export const PAYMENT_SAGA_CHANNELS: ReadonlyArray<{
	readonly value: z.infer<typeof paymentSagaChannelSchema>;
	readonly label: string;
}> = [
	{ value: "pos_sb_pilot", label: "Терминал Сбера" },
	{ value: "pos_inpas", label: "Терминал Inpas" },
	{ value: "pos_tbank_smartpos", label: "SmartPOS Т-Банк" },
	{ value: "sbp_qr", label: "СБП по QR" },
];
