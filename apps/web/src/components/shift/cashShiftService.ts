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
			let parsedMessage = "";
			try {
				const errRaw: unknown = await res.json();
				if (errRaw && typeof errRaw === "object") {
					const msg = Reflect.get(errRaw, "message");
					if (typeof msg === "string") {
						parsedMessage = msg;
					}
				}
			} catch (parseErr: unknown) {
				clientLogger.warn(`[executeCloseShiftDbTransaction] Ошибка разбора JSON ответа ${canonicalEndpoint}`, parseErr, { module: "Shift" });
			}
			errorReason = parsedMessage || `Ошибка сервера (${res.status})`;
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
		clientLogger.warn(`[executeOpenShiftDbTransaction] Ошибка ответа ${canonicalEndpoint}`, { status: res.status }, { module: "Shift" });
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
		let message = "";
		try {
			const errRaw: unknown = await res.json();
			if (errRaw && typeof errRaw === "object") {
				const directMsg = Reflect.get(errRaw, "message");
				if (typeof directMsg === "string" && directMsg.length > 0) {
					message = directMsg;
				} else {
					const dataField = Reflect.get(errRaw, "data");
					if (dataField && typeof dataField === "object") {
						const nestedMsg = Reflect.get(dataField, "message");
						if (typeof nestedMsg === "string" && nestedMsg.length > 0) {
							message = nestedMsg;
						}
					}
				}
			}
		} catch (parseErr: unknown) {
			clientLogger.warn(`${fallbackErrorPrefix} (${res.status}) JSON parse failed`, parseErr, { module: "Shift" });
			throw new Error(
				parseErr instanceof Error
					? `Ошибка чтения ответа (${res.status})`
					: `${fallbackErrorPrefix} (${res.status})`,
			);
		}
		throw new Error(message || `${fallbackErrorPrefix} (${res.status})`);
	}
	try {
		return await res.json();
	} catch (parseErr: unknown) {
		clientLogger.warn(`${fallbackErrorPrefix} success JSON parse failed`, parseErr, { module: "Shift" });
		return null;
	}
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
