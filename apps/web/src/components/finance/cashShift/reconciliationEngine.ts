/**
 * reconciliationEngine.ts — Cash Shift Balances & Reconciliation Engine.
 * Mandate 8b: <= 120 lines. Integer kopeck math. Zero float errors.
 */
import { type Kopecks, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import {
	type CashDenominations,
	type CashDiscrepancyReason,
	CASH_DISCREPANCY_REASON_LABELS,
	type CashShiftOperationRecord,
	type CashShiftTendersBreakdown,
} from "./types";
import type { CashShiftReconciliationResult } from "./reconciliationTypes";

export function calculateDenominationsTotalKopecks(d: CashDenominations): Kopecks {
	const b5000 = (d.b5000 || 0) * 500000;
	const b2000 = (d.b2000 || 0) * 200000;
	const b1000 = (d.b1000 || 0) * 100000;
	const b500 = (d.b500 || 0) * 50000;
	const b200 = (d.b200 || 0) * 20000;
	const b100 = (d.b100 || 0) * 10000;
	const b50 = (d.b50 || 0) * 5000;
	const c10 = (d.c10 || 0) * 1000;
	const c5 = (d.c5 || 0) * 500;
	const c2 = (d.c2 || 0) * 200;
	const c1 = (d.c1 || 0) * 100;
	const coins = Math.max(0, rublesToKopecks(d.coinsFractionalRub || 0));
	return b5000 + b2000 + b1000 + b500 + b200 + b100 + b50 + c10 + c5 + c2 + c1 + coins;
}

export function calculateDenominationsTotalRub(d: CashDenominations): number {
	return kopecksToRubles(calculateDenominationsTotalKopecks(d));
}

export interface CalculateCashShiftBalancesParams {
	readonly shiftNumber: number;
	readonly openedAtIso: string;
	readonly closedAtIso?: string | undefined;
	readonly cashierFullName: string;
	readonly cashierInn?: string | undefined;
	readonly initialChangeFundRub?: number | undefined;
	readonly operations: readonly CashShiftOperationRecord[];
	readonly countedCashRub?: number | undefined;
	readonly denominations?: CashDenominations | undefined;
	readonly retainedChangeFundRub?: number | undefined;
	readonly discrepancyReason?: CashDiscrepancyReason | undefined;
	readonly cashierExplanation?: string | undefined;
}

export function calculateCashShiftBalances(p: CalculateCashShiftBalancesParams): CashShiftReconciliationResult {
	const initialKop = Math.max(0, rublesToKopecks(p.initialChangeFundRub || 0));
	let [cashInKop, cardInKop, sbpInKop, advInKop] = [0, 0, 0, 0];
	let [cashRetKop, cardRetKop, sbpRetKop, advRetKop] = [0, 0, 0, 0];
	let [manualInKop, manualOutKop, receiptsCount, returnsCount] = [0, 0, 0, 0];

	for (const op of p.operations) {
		const kop = op.amountKopecks !== undefined ? op.amountKopecks : rublesToKopecks(op.amountRub);
		if (op.type === "patient_payment") {
			receiptsCount++;
			if (op.tenderType === "card") cardInKop = cardInKop + kop;
			else if (op.tenderType === "sbp") sbpInKop = sbpInKop + kop;
			else if (op.tenderType === "advance_offset") advInKop = advInKop + kop;
			else cashInKop = cashInKop + kop;
		} else if (op.type === "patient_refund") {
			returnsCount++;
			if (op.tenderType === "card") cardRetKop = cardRetKop + kop;
			else if (op.tenderType === "sbp") sbpRetKop = sbpRetKop + kop;
			else if (op.tenderType === "advance_offset") advRetKop = advRetKop + kop;
			else cashRetKop = cashRetKop + kop;
		} else if (op.type === "cash_in") manualInKop = manualInKop + kop;
		else if (op.type === "cash_out" || op.type === "encashment") manualOutKop = manualOutKop + kop;
	}

	const totalGrossKop = cashInKop + cardInKop + sbpInKop + advInKop;
	const totalRetKop = cashRetKop + cardRetKop + sbpRetKop + advRetKop;
	const netRevKop = Math.max(0, totalGrossKop - totalRetKop);
	const totalInflowKop = initialKop + cashInKop + manualInKop;
	const totalOutflowKop = cashRetKop + manualOutKop;
	const calcCashInDrawerKop = Math.max(0, totalInflowKop - totalOutflowKop);

	const countedKop: Kopecks = p.denominations ? calculateDenominationsTotalKopecks(p.denominations)
		: p.countedCashRub !== undefined ? Math.max(0, rublesToKopecks(p.countedCashRub))
		: calcCashInDrawerKop;

	const diffKop = countedKop - calcCashInDrawerKop;
	const status: "balanced" | "surplus" | "shortage" = diffKop > 0 ? "surplus" : diffKop < 0 ? "shortage" : "balanced";
	const resolvedReason: CashDiscrepancyReason = status === "balanced" ? "exact_match" : (p.discrepancyReason || "other");
	const retainedKop = Math.min(countedKop, Math.max(0, rublesToKopecks(p.retainedChangeFundRub || 0)));
	const encashmentKop = Math.max(0, countedKop - retainedKop);

	const closedAtIso = p.closedAtIso || new Date().toISOString();
	const durationMs = Math.max(0, new Date(closedAtIso).getTime() - new Date(p.openedAtIso).getTime());
	const durationMin = Math.floor(durationMs / 60000);
	const shiftDurationFormatted = `${Math.floor(durationMin / 60)} ч ${String(durationMin % 60).padStart(2, "0")} мин`;
	const isShiftDurationExceeded24h = durationMs > 86400000;
	const isShiftDurationWarning20h = durationMs >= 72000000 && !isShiftDurationExceeded24h;
	const hoursRemainingUntil24h = Math.round(Math.max(0, 86400000 - durationMs) / 360000) / 10;

	const tenders: CashShiftTendersBreakdown = {
		cashIncomeRub: kopecksToRubles(cashInKop), cashIncomeKopecks: cashInKop,
		cardIncomeRub: kopecksToRubles(cardInKop), cardIncomeKopecks: cardInKop,
		sbpIncomeRub: kopecksToRubles(sbpInKop), sbpIncomeKopecks: sbpInKop,
		advanceOffsetIncomeRub: kopecksToRubles(advInKop), advanceOffsetIncomeKopecks: advInKop,
		totalGrossIncomeRub: kopecksToRubles(totalGrossKop), totalGrossIncomeKopecks: totalGrossKop,
		cashReturnRub: kopecksToRubles(cashRetKop), cashReturnKopecks: cashRetKop,
		cardReturnRub: kopecksToRubles(cardRetKop), cardReturnKopecks: cardRetKop,
		sbpReturnRub: kopecksToRubles(sbpRetKop), sbpReturnKopecks: sbpRetKop,
		advanceOffsetReturnRub: kopecksToRubles(advRetKop), advanceOffsetReturnKopecks: advRetKop,
		totalReturnsRub: kopecksToRubles(totalRetKop), totalReturnsKopecks: totalRetKop,
		netRevenueRub: kopecksToRubles(netRevKop), netRevenueKopecks: netRevKop,
	};

	let ftsWarningMessage: string | undefined;
	if (isShiftDurationExceeded24h) {
		ftsWarningMessage = "Смена длится больше 24 часов — печать новых чеков заблокирована до закрытия смены.";
	} else if (isShiftDurationWarning20h) {
		ftsWarningMessage = `Смена длится ${shiftDurationFormatted}. До блокировки ККТ по лимиту 24 ч осталось ${hoursRemainingUntil24h} ч.`;
	}

	return {
		shiftNumber: p.shiftNumber, openedAtIso: p.openedAtIso, closedAtIso,
		cashierFullName: p.cashierFullName, cashierInn: p.cashierInn,
		initialChangeFundRub: kopecksToRubles(initialKop), initialChangeFundKopecks: initialKop,
		totalCashInflowRub: kopecksToRubles(totalInflowKop), totalCashInflowKopecks: totalInflowKop,
		totalCashOutflowRub: kopecksToRubles(totalOutflowKop), totalCashOutflowKopecks: totalOutflowKop,
		calculatedCashInDrawerRub: kopecksToRubles(calcCashInDrawerKop), calculatedCashInDrawerKopecks: calcCashInDrawerKop,
		countedCashInDrawerRub: kopecksToRubles(countedKop), countedCashInDrawerKopecks: countedKop,
		differenceRub: kopecksToRubles(diffKop), differenceKopecks: diffKop,
		status, discrepancyReason: resolvedReason,
		discrepancyReasonLabel: CASH_DISCREPANCY_REASON_LABELS[resolvedReason] || "Расхождение",
		cashierExplanation: p.cashierExplanation, isExplanationRequired: status !== "balanced",
		retainedNextShiftChangeFundRub: kopecksToRubles(retainedKop), retainedNextShiftChangeFundKopecks: retainedKop,
		encashmentAmountRub: kopecksToRubles(encashmentKop), encashmentAmountKopecks: encashmentKop,
		tenders, totalOperationsCount: p.operations.length, receiptsCount, returnsCount,
		isShiftDurationExceeded24h, isShiftDurationWarning20h,
		shiftDurationHours: Math.round(durationMs / 360000) / 10, shiftDurationFormatted, hoursRemainingUntil24h,
		ftsWarningMessage,
	};
}
