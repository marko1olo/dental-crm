/**
 * cashRegisterApi.ts — Сетевые вызовы и офлайн-фолбэк кассы (DENTE CRM).
 * Распаковка DTO-конверта Fastify { success, data } (Мандат 8bm) и Idempotency-Key (Мандат 8bo).
 */

import { generateUuidV7, kopecksToRubles } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { requireSafeKopecksNumber } from "../../../utils/strictNumberParsing.js";
import {
	closeCashboxShiftRequest,
	createCashboxPaymentRawRequest,
	createInstallmentContractRawRequest,
	openCashboxShiftRequest,
	printFiscalXReportRequest,
} from "../../../services/cashboxApi.js";
import {
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders.js";
import {
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler.js";
import {
	enqueueOfflinePayment,
	type PaymentMethodKind,
} from "../../../offline/offlinePaymentQueue.js";
import {
	OFD_UNCONFIGURED_LABEL,
	KKT_UNCONFIGURED_LABEL,
	resolveOfdDisplayName,
	type CashboxTenderType,
	type ClientPayerType,
	type FiscalTapeOperationItem,
} from "../cashRegisterCatalogData.js";

export class CashRegisterNetworkError extends Error {
	readonly status: number;
	constructor(message: string, status: number) {
		super(message);
		this.name = "CashRegisterNetworkError";
		this.status = status;
	}
}

export function resolveOfflinePaymentType(
	tender: CashboxTenderType,
	isWarranty: boolean,
): PaymentMethodKind {
	if (isWarranty || tender === "warranty") return "cash";
	if (tender === "split" || tender === "installment" || tender === "insurance") return "mixed";
	if (tender === "card" || tender === "sbp" || tender === "deposit" || tender === "cash") {
		return tender;
	}
	return "cash";
}

export function isCashRegisterNetworkFailure(err: unknown, status?: number): boolean {
	if (status && [502, 503, 504].includes(status)) return true;
	if (typeof navigator !== "undefined" && !navigator.onLine) return true;
	if (err instanceof TypeError && err.message.toLowerCase().includes("fetch")) return true;
	if (err instanceof Error) {
		const msg = err.message.toLowerCase();
		return (
			msg.includes("network")
			|| msg.includes("failed to fetch")
			|| msg.includes("abort")
			|| msg.includes("timeout")
			|| msg.includes("offline")
			|| msg.includes("econnrefused")
			|| msg.includes("connection")
		);
	}
	return false;
}

async function parseJsonUnknownLogged(res: Response, context: string): Promise<unknown> {
	try {
		const parsed: unknown = await res.json();
		return parsed;
	} catch (err) {
		clientLogger.warn(`[cashRegisterApi] Не удалось разобрать JSON (${context})`, err, { module: "Cashbox" });
		return null;
	}
}

function readStringField(rec: Record<string, unknown>, key: string): string | undefined {
	const val = rec[key];
	return typeof val === "string" ? val : undefined;
}

function extractApiErrorMessage(raw: unknown): string | undefined {
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped)) {
		const msg = readStringField(unwrapped, "message") || readStringField(unwrapped, "error");
		if (msg) return msg;
	}
	if (isPlainRecord(raw)) {
		return readStringField(raw, "message") || readStringField(raw, "error");
	}
	return undefined;
}

function parseFiscalTapeOperation(rawItem: unknown): FiscalTapeOperationItem | null {
	if (!isPlainRecord(rawItem)) return null;
	const id = readStringField(rawItem, "id");
	const sbpOperationId = readStringField(rawItem, "sbpOperationId");
	const operationType = readStringField(rawItem, "operationType");
	const rawAmountKop = rawItem["amountKopecks"];
	const amountKopecks =
		typeof rawAmountKop === "bigint" ||
		typeof rawAmountKop === "number" ||
		typeof rawAmountKop === "string"
			? rawAmountKop
			: undefined;
	const rawAmountRub = rawItem["amountRub"];
	const amountRub = typeof rawAmountRub === "number" ? rawAmountRub : undefined;
	const rawReason = rawItem["reasonText"];
	const reasonText = rawReason === null || typeof rawReason === "string" ? rawReason : undefined;
	const createdAt = readStringField(rawItem, "createdAt");
	return {
		...(id !== undefined ? { id } : {}),
		...(sbpOperationId !== undefined ? { sbpOperationId } : {}),
		...(operationType !== undefined ? { operationType } : {}),
		...(amountKopecks !== undefined ? { amountKopecks } : {}),
		...(amountRub !== undefined ? { amountRub } : {}),
		...(reasonText !== undefined ? { reasonText } : {}),
		...(createdAt !== undefined ? { createdAt } : {}),
	};
}

export async function fetchClinicFiscalMeta(): Promise<{ kktRegNumber: string; ofdName: string }> {
	const res = await fetch("/api/settings/clinic/fiscal", { headers: denteClinicalReadHeaders() });
	if (res.status === 403) {
		clientLogger.info(
			"[cashRegisterApi] Доступ к настройкам ККТ ограничен ролью — используются параметры кассы по умолчанию",
			{ status: res.status },
			{ module: "Cashbox" },
		);
		return {
			kktRegNumber: KKT_UNCONFIGURED_LABEL,
			ofdName: OFD_UNCONFIGURED_LABEL,
		};
	}
	if (!res.ok) {
		const errRaw = await parseJsonUnknownLogged(res, "fetchClinicFiscalMeta:error");
		const message =
			extractApiErrorMessage(errRaw) ||
			`Не удалось загрузить настройки ККТ и ОФД (HTTP ${res.status})`;
		clientLogger.warn("[cashRegisterApi] Ошибка загрузки настроек ККТ/ОФД", { status: res.status, message }, { module: "Cashbox" });
		throw new Error(message);
	}
	const raw = await parseJsonUnknownLogged(res, "fetchClinicFiscalMeta");
	const unwrapped = unwrapApiEnvelope(raw);
	const fiscal = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!fiscal) {
		clientLogger.warn("[cashRegisterApi] Некорректный ответ настроек ККТ/ОФД", { module: "Cashbox" });
		throw new Error("Сервер вернул некорректный ответ настроек ККТ и ОФД");
	}
	const kkmActive = Boolean(fiscal["kkmActive"]);
	const serial = typeof fiscal["kkmSerialNumber"] === "string" ? fiscal["kkmSerialNumber"].trim() : "";
	const model = typeof fiscal["kkmModel"] === "string" ? fiscal["kkmModel"].trim() : "";
	const ofdRaw = typeof fiscal["ofdProvider"] === "string" ? fiscal["ofdProvider"].trim() : "";
	const isConfigured = kkmActive || Boolean(serial);
	return {
		kktRegNumber: serial || (model && kkmActive ? model : KKT_UNCONFIGURED_LABEL),
		ofdName: isConfigured && ofdRaw ? resolveOfdDisplayName(ofdRaw) : OFD_UNCONFIGURED_LABEL,
	};
}

export async function fetchCashRecentOperations(): Promise<FiscalTapeOperationItem[]> {
	const res = await fetch("/api/cash/operation-list", { headers: denteClinicalReadHeaders() });
	if (!res.ok) {
		const errRaw = await parseJsonUnknownLogged(res, "fetchCashRecentOperations:error");
		const message =
			extractApiErrorMessage(errRaw) ||
			`Не удалось загрузить ленту операций кассы (HTTP ${res.status})`;
		clientLogger.warn("[cashRegisterApi] Ошибка загрузки операций кассы", { status: res.status, message }, { module: "Cashbox" });
		throw new Error(message);
	}
	const raw = await parseJsonUnknownLogged(res, "fetchCashRecentOperations");
	const unwrapped = unwrapApiEnvelope(raw);
	if (!Array.isArray(unwrapped)) {
		clientLogger.warn("[cashRegisterApi] Некорректный формат ленты операций кассы", { module: "Cashbox" });
		throw new Error("Сервер вернул некорректный список операций кассы");
	}
	const items: FiscalTapeOperationItem[] = [];
	for (const entry of unwrapped.slice(0, 10)) {
		const parsed = parseFiscalTapeOperation(entry);
		if (parsed) items.push(parsed);
	}
	return items;
}

export async function queuePaymentOfflineFallback(params: {
	patientId?: string | undefined;
	patientName?: string | undefined;
	visitId?: string | undefined;
	invoiceId?: string | undefined;
	effectiveTotalKopecks: bigint;
	isWarrantyCaseFinal: boolean;
	method: CashboxTenderType;
	splitCashKopecks: bigint;
	splitCardKopecks: bigint;
	splitSbpKopecks: bigint;
	splitDepositKopecks: bigint;
	splitBonusKopecks: bigint;
	splitCertKopecks: bigint;
	certificateNumber: string;
	serviceTitle?: string | undefined;
	cashierFullName: string;
	doctorFullName?: string | undefined;
	patientPhone?: string | undefined;
	fiscalize: boolean;
	clientMutationId: string;
}) {
	const safeEffectiveTotalKop = params.isWarrantyCaseFinal
		? 0
		: requireSafeKopecksNumber(params.effectiveTotalKopecks, "effectiveTotalKopecks");
	const queuedItem = await enqueueOfflinePayment({
		patientId: params.patientId && params.patientId !== "pat-walkin" ? params.patientId : "pat-walkin",
		patientName: params.patientName || "Пациент клиники",
		visitId: params.visitId,
		invoiceId: params.invoiceId || undefined,
		totalKopecks: safeEffectiveTotalKop,
		paymentType: resolveOfflinePaymentType(params.method, params.isWarrantyCaseFinal),
		splitDetails: params.method === "split" && !params.isWarrantyCaseFinal
			? {
				cashKopecks: requireSafeKopecksNumber(params.splitCashKopecks, "splitCashKopecks"),
				cardKopecks: requireSafeKopecksNumber(params.splitCardKopecks, "splitCardKopecks"),
				sbpKopecks: requireSafeKopecksNumber(params.splitSbpKopecks, "splitSbpKopecks"),
				depositKopecks: requireSafeKopecksNumber(params.splitDepositKopecks, "splitDepositKopecks"),
				bonusKopecks: requireSafeKopecksNumber(params.splitBonusKopecks, "splitBonusKopecks"),
				certificateKopecks: requireSafeKopecksNumber(params.splitCertKopecks, "splitCertKopecks"),
				certificateNumber: params.certificateNumber.trim() || undefined,
			}
			: undefined,
		items: [{
			name: params.serviceTitle || "Стоматологические услуги",
			priceKopecks: safeEffectiveTotalKop,
			quantity: 1,
		}],
		cashierName: params.cashierFullName,
		doctorName: params.doctorFullName,
		patientPhoneOrEmail: params.patientPhone,
		printFiscalReceipt: params.fiscalize,
		idempotencyKey: params.clientMutationId,
	});
	return {
		success: true,
		amountKopecks: safeEffectiveTotalKop,
		effectiveTotalRub: params.isWarrantyCaseFinal ? 0 : kopecksToRubles(safeEffectiveTotalKop),
		method: params.method,
		clientMutationId: params.clientMutationId,
		visitId: params.visitId,
		isOfflineQueued: true,
		queueId: queuedItem.id,
		fiscalStatus: queuedItem.fiscalStatus,
		...(queuedItem.fiscalError ? { fiscalError: queuedItem.fiscalError } : {}),
	};
}

export async function submitInstallmentContractApi(params: {
	patientId: string;
	invoiceId?: string | undefined;
	visitId?: string | undefined;
	effectiveTotalKopecks: bigint;
	installmentMonths: 3 | 6 | 12;
	clientMutationId: string;
}): Promise<{ contract?: { contractNumber?: string } | undefined }> {
	const safeEffectiveTotalKop = requireSafeKopecksNumber(
		params.effectiveTotalKopecks,
		"effectiveTotalKopecks",
	);
	const res = await createInstallmentContractRawRequest(
		{
			patientId: params.patientId,
			invoiceId: params.invoiceId || undefined,
			visitId: params.visitId,
			totalAmountRub: kopecksToRubles(safeEffectiveTotalKop),
			downPaymentRub: 0,
			monthsCount: params.installmentMonths,
			notes: `Внутренняя рассрочка клиники 0% на ${params.installmentMonths} мес. (счёт ${params.invoiceId || "б/н"})`,
		},
		{ idempotencyKey: params.clientMutationId },
	);
	if (!res.ok) {
		const errRaw = await parseJsonUnknownLogged(res, "installments:error");
		throw new Error(extractApiErrorMessage(errRaw) || `Ошибка оформления рассрочки (код ${res.status})`);
	}
	const rawJson = await parseJsonUnknownLogged(res, "installments:ok");
	const unwrapped = unwrapApiEnvelope(rawJson);
	const rawContract =
		isPlainRecord(unwrapped) && isPlainRecord(unwrapped["contract"])
			? unwrapped["contract"]
			: isPlainRecord(rawJson) && isPlainRecord(rawJson["contract"])
				? rawJson["contract"]
				: null;
	const contractNumber = rawContract ? readStringField(rawContract, "contractNumber") : undefined;
	return { contract: rawContract ? { ...(contractNumber !== undefined ? { contractNumber } : {}) } : undefined };
}

export async function submitCashboxPaymentApi(params: {
	payload: Record<string, unknown>;
	clientMutationId: string;
	fallbackResult: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
	const res = await createCashboxPaymentRawRequest(params.payload, {
		idempotencyKey: params.clientMutationId,
	});
	if (!res.ok) {
		if ([502, 503, 504].includes(res.status)) {
			throw new CashRegisterNetworkError(`Сервер кассы временно недоступен (код ${res.status})`, res.status);
		}
		const errRaw = await parseJsonUnknownLogged(res, "cashboxPayments:error");
		throw new Error(extractApiErrorMessage(errRaw) || `Сбой проведения платежа сервером кассы (код ${res.status})`);
	}
	const rawJson = await parseJsonUnknownLogged(res, "cashboxPayments:ok");
	if (isPlainRecord(rawJson) && rawJson["success"] === false) {
		throw new Error(readStringField(rawJson, "message") || "Ошибка проведения платежа через кассовый аппарат");
	}
	const dataPayload = isPlainRecord(rawJson) ? rawJson["data"] : undefined;
	return isPlainRecord(dataPayload) ? dataPayload : params.fallbackResult;
}

export async function toggleCashboxShiftApi(action: "open" | "close", cashierFullName?: string | undefined): Promise<void> {
	const trimmedCashier = cashierFullName?.trim() || "";
	const res =
		action === "close"
			? await closeCashboxShiftRequest({ force: true, ...(trimmedCashier ? { cashierFullName: trimmedCashier } : {}) })
			: await openCashboxShiftRequest({ ...(trimmedCashier ? { cashierFullName: trimmedCashier } : {}), openedByUserId: undefined });
	if (!res.ok) {
		const errRaw = await parseJsonUnknownLogged(res, `shift:${action}:error`);
		throw new Error(
			extractApiErrorMessage(errRaw) || (action === "close" ? `Ошибка закрытия смены (код ${res.status})` : `Ошибка открытия смены (код ${res.status})`),
		);
	}
	const okRaw = await parseJsonUnknownLogged(res, `shift:${action}:ok`);
	void unwrapApiEnvelope(okRaw);
}

export async function printFiscalXReportApi(
	cashierFullName?: string | undefined,
	shiftNumber?: number | undefined,
): Promise<void> {
	const res = await printFiscalXReportRequest({
		cashierFullName,
		shiftNumber,
	});
	if (!res.ok) {
		const errRaw = await parseJsonUnknownLogged(res, "x-report:error");
		throw new Error(extractApiErrorMessage(errRaw) || "Не удалось сформировать X-отчёт кассы.");
	}
}

export function buildPaymentPayload(params: {
	patientId?: string | undefined;
	visitId?: string | undefined;
	invoiceId?: string | undefined;
	isRetailSale: boolean;
	isWarrantyCaseFinal: boolean;
	effectiveTotalKopecks: bigint;
	method: CashboxTenderType;
	cashierFullName: string;
	payerType: ClientPayerType;
	buyerInn: string;
	printFormat: string;
	clientMutationId: string;
	splitCashKopecks: bigint;
	splitCardKopecks: bigint;
	splitSbpKopecks: bigint;
	splitDepositKopecks: bigint;
	splitBonusKopecks: bigint;
	splitCertKopecks: bigint;
	certificateNumber: string;
	dmsKopecks?: bigint | undefined;
	dmsLetterId?: string | undefined;
}): Record<string, unknown> {
	const safeEffectiveTotalKop = params.isWarrantyCaseFinal
		? 0
		: requireSafeKopecksNumber(params.effectiveTotalKopecks, "effectiveTotalKopecks");
	const effectiveTotalRubDisplay = params.isWarrantyCaseFinal ? 0 : kopecksToRubles(safeEffectiveTotalKop);
	const trimmedCashier = params.cashierFullName?.trim() || "";
	const payload: Record<string, unknown> = {
		patientId: !params.isRetailSale ? params.patientId : undefined,
		isRetailSale: params.isRetailSale,
		visitId: params.visitId,
		invoiceId: params.invoiceId || undefined,
		amountKopecks: safeEffectiveTotalKop,
		amountRub: effectiveTotalRubDisplay,
		method: params.isWarrantyCaseFinal ? "warranty" : params.method,
		isWarranty: params.isWarrantyCaseFinal,
		...(trimmedCashier ? { cashierFullName: trimmedCashier } : {}),
		clientType: params.payerType,
		buyerInn: params.payerType !== "physical_person" ? params.buyerInn.trim() || undefined : undefined,
		printFormat: params.printFormat,
		clientMutationId: params.clientMutationId,
		note: params.isWarrantyCaseFinal ? "Гарантийный расчёт (скидка 100%)" : undefined,
	};

	if (params.dmsKopecks && params.dmsKopecks > 0n) {
		const safeDmsKop = requireSafeKopecksNumber(params.dmsKopecks, "dmsKopecks");
		if (params.dmsLetterId) payload.guaranteeLetterId = params.dmsLetterId;
		payload.dmsAmountKopecks = safeDmsKop;
		payload.dmsAmountRub = kopecksToRubles(safeDmsKop);
	}

	if (params.method === "split" && !params.isWarrantyCaseFinal) {
		const safeCashKop = requireSafeKopecksNumber(params.splitCashKopecks, "splitCashKopecks");
		const safeCardKop = requireSafeKopecksNumber(params.splitCardKopecks, "splitCardKopecks");
		const safeSbpKop = requireSafeKopecksNumber(params.splitSbpKopecks, "splitSbpKopecks");
		const safeDepositKop = requireSafeKopecksNumber(params.splitDepositKopecks, "splitDepositKopecks");
		const safeBonusKop = requireSafeKopecksNumber(params.splitBonusKopecks, "splitBonusKopecks");
		const safeCertKop = requireSafeKopecksNumber(params.splitCertKopecks, "splitCertKopecks");
		payload.cashAmountKopecks = safeCashKop;
		payload.electronicAmountKopecks = requireSafeKopecksNumber(
			params.splitCardKopecks + params.splitSbpKopecks,
			"electronicAmountKopecks",
		);
		payload.depositAmountKopecks = safeDepositKop;
		payload.bonusAmountKopecks = safeBonusKop;
		payload.certificateAmountKopecks = safeCertKop;
		if (params.splitCertKopecks > 0n && params.certificateNumber.trim()) {
			payload.certificateNumber = params.certificateNumber.trim();
		}
		const tenders: Array<{ method: string; amountKopecks: number; amountRub?: number | undefined; guaranteeLetterId?: string | undefined; certificateNumber?: string | undefined }> = [];
		const pushTender = (m: string, kop: bigint, extra?: { guaranteeLetterId?: string; certificateNumber?: string }) => {
			if (kop > 0n) {
				const safeKop = requireSafeKopecksNumber(kop, `splitTender.${m}`);
				tenders.push({ method: m, amountKopecks: safeKop, amountRub: kopecksToRubles(safeKop), ...extra });
			}
		};
		pushTender("cash", params.splitCashKopecks);
		pushTender("card", params.splitCardKopecks);
		pushTender("sbp", params.splitSbpKopecks);
		pushTender("family_wallet", params.splitDepositKopecks);
		pushTender("loyalty", params.splitBonusKopecks);
		pushTender("certificate", params.splitCertKopecks, params.certificateNumber.trim() ? { certificateNumber: params.certificateNumber.trim() } : undefined);
		if (params.dmsKopecks && params.dmsKopecks > 0n) {
			pushTender("insurance", params.dmsKopecks, params.dmsLetterId ? { guaranteeLetterId: params.dmsLetterId } : undefined);
		}
		payload.splitTenders = tenders;
	}

	if (params.method === "certificate" && !params.isWarrantyCaseFinal) {
		payload.certificateNumber = params.certificateNumber.trim() || undefined;
		payload.certificateAmountKopecks = safeEffectiveTotalKop;
		payload.certificateAmountRub = effectiveTotalRubDisplay;
	}

	return payload;
}
