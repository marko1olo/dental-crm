/**
 * apps/web/src/components/shift/cashShiftService.ts
 *
 * Canonical SSOT for Cash Shift Database Transactions (54-FZ).
 * Calls KKT / cashbox endpoints with persistence and staff audit logging.
 */

import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { StaffActionAuditService } from "../../services/audit/staffActionAuditService.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders.js";
import {
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import { clientLogger } from "../../services/logging/clientLogger.js";

export interface CloseShiftPayload {
	readonly shiftNumber: number;
	readonly cashierName?: string | undefined;
	readonly cashierInn?: string | undefined;
	readonly cashInDrawerRub?: number | undefined;
	readonly countedCashRub?: number | undefined;
	readonly netRevenueRub?: number | undefined;
	readonly clinicInn?: string | undefined;
}

export interface OpenShiftPayload {
	readonly cashierName?: string | undefined;
	readonly startingBalanceRub?: number | undefined;
}

function buildShiftMutationHeaders(): Record<string, string> {
	return denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		"Idempotency-Key": generateUuidV7(),
	});
}

export async function executeCloseShiftDbTransaction(payload: CloseShiftPayload): Promise<boolean> {
	const canonicalEndpoint = "/api/cashbox/shift/close";

	const body = JSON.stringify({
		shiftNumber: payload.shiftNumber,
		cashierFullName: payload.cashierName || "Дежурный администратор",
		countedCashRub: payload.countedCashRub ?? payload.cashInDrawerRub ?? 0,
		netRevenueRub: payload.netRevenueRub ?? 0,
		force: true,
		closedAt: new Date().toISOString(),
	});

	let succeeded = false;
	let errorReason = "";
	try {
		const res = await fetch(canonicalEndpoint, { method: "POST", headers: buildShiftMutationHeaders(), body });
		if (res.ok) {
			succeeded = true;
		} else {
			errorReason = await readApiErrorMessage(res, "Ошибка закрытия смены");
		}
	} catch (endpointErr: unknown) {
		clientLogger.warn(`[executeCloseShiftDbTransaction] Сбой при вызове ${canonicalEndpoint}`, endpointErr, { module: "Shift" });
		errorReason = endpointErr instanceof Error ? endpointErr.message : "Сетевой сбой при закрытии смены";
	}

	if (!succeeded) {
		StaffActionAuditService.logAction({
			actionType: "shift_close",
			entityType: "cash_register_shift",
			entityId: `shift:kkt_main:${payload.shiftNumber}`,
			reason: `Ошибка закрытия смены: ${errorReason}`,
			details: {
				status: "failure",
				error: errorReason,
				shiftNumber: payload.shiftNumber,
			},
		});
		throw new Error(errorReason || "Не удалось закрыть кассовую смену");
	}

	StaffActionAuditService.logShiftClose({
		cashRegisterId: "kkt_main",
		shiftNumber: payload.shiftNumber,
		totalRevenueKopecks: rublesToKopecks(payload.netRevenueRub || 0),
		closingCashKopecks: rublesToKopecks(payload.cashInDrawerRub || 0),
	});

	return succeeded;
}

export async function executeOpenShiftDbTransaction(payload: OpenShiftPayload): Promise<boolean> {
	const canonicalEndpoint = "/api/cashbox/shift/open";
	const body = JSON.stringify({
		cashierFullName: payload.cashierName || "Дежурный администратор",
		openedAt: new Date().toISOString(),
	});

	try {
		const res = await fetch(canonicalEndpoint, { method: "POST", headers: buildShiftMutationHeaders(), body });
		if (res.ok) return true;
		const errorMessage = await readApiErrorMessage(res, "Ошибка открытия смены");
		clientLogger.warn(
			`[executeOpenShiftDbTransaction] Ошибка ответа ${canonicalEndpoint}`,
			{ status: res.status, message: errorMessage },
			{ module: "Shift" },
		);
	} catch (endpointErr: unknown) {
		clientLogger.warn(`[executeOpenShiftDbTransaction] Сбой при вызове ${canonicalEndpoint}`, endpointErr, { module: "Shift" });
	}
	return false;
}

export async function fetchCashboxShiftsRaw(): Promise<Response> {
	return fetch("/api/cashbox/shifts", {
		headers: denteClinicalReadHeaders(),
	});
}

async function readCashboxDrawerTransferResponse(
	res: Response,
	fallbackErrorPrefix: string,
): Promise<unknown> {
	if (!res.ok) {
		const message = await readApiErrorMessage(res, fallbackErrorPrefix);
		throw new Error(message);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (parseErr: unknown) {
		clientLogger.warn(`${fallbackErrorPrefix} success JSON parse failed`, parseErr, { module: "Shift" });
		throw new Error(`${fallbackErrorPrefix}: сервер вернул некорректный ответ (HTTP ${res.status})`);
	}
	return unwrapApiEnvelope(raw);
}

export interface CashIntroductionRequest {
	readonly amountRub: number;
	readonly reasonText: string;
	readonly typeAlias?: string | undefined;
	readonly cashierFullName?: string | undefined;
}

export async function introduceCashToCashboxApi(payload: CashIntroductionRequest): Promise<unknown> {
	const res = await fetch("/api/cash/cash-introduction", {
		method: "POST",
		headers: buildShiftMutationHeaders(),
		body: JSON.stringify({
			amountRub: payload.amountRub,
			reasonText: payload.reasonText,
			...(payload.typeAlias !== undefined ? { typeAlias: payload.typeAlias } : {}),
			...(payload.cashierFullName !== undefined ? { cashierFullName: payload.cashierFullName } : {}),
		}),
	});
	return readCashboxDrawerTransferResponse(res, "Ошибка внесения");
}

export interface CashWithdrawalRequest {
	readonly amountRub: number;
	readonly reasonText: string;
	readonly recipientFio?: string | undefined;
	readonly typeAlias?: string | undefined;
	readonly cashierFullName?: string | undefined;
}

export async function withdrawCashFromCashboxApi(payload: CashWithdrawalRequest): Promise<unknown> {
	const res = await fetch("/api/cash/cash-withdrawal", {
		method: "POST",
		headers: buildShiftMutationHeaders(),
		body: JSON.stringify({
			amountRub: payload.amountRub,
			reasonText: payload.reasonText,
			...(payload.recipientFio !== undefined ? { recipientFio: payload.recipientFio } : {}),
			...(payload.typeAlias !== undefined ? { typeAlias: payload.typeAlias } : {}),
			...(payload.cashierFullName !== undefined ? { cashierFullName: payload.cashierFullName } : {}),
		}),
	});
	return readCashboxDrawerTransferResponse(res, "Ошибка инкассации");
}
