/**
 * apps/web/src/components/shift/cashShiftService.ts
 *
 * Canonical SSOT for Cash Shift Database Transactions (54-FZ).
 * Calls KKT / cashbox endpoints with persistence and staff audit logging.
 */

import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { StaffActionAuditService } from "../../services/audit/staffActionAuditService.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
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
				if (errRaw && typeof errRaw === "object" && "message" in errRaw && typeof (errRaw as { message?: unknown }).message === "string") {
					parsedMessage = (errRaw as { message: string }).message;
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
