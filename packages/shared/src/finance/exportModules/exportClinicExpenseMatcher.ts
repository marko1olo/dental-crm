/**
 * exportClinicExpenseMatcher.ts — Match Clinic Expenses & Supplier Orders with Bank Orders.
 * Wave 130 & Mandate 8b (<= 120 lines). Exact integer kopecks arithmetic.
 */

import { type BankStatementOrder } from "./exportTypes.js";

export interface BankMatcherExpenseItem {
	id: string;
	amountKopecks: number;
	supplierName?: string | null;
	supplierInn?: string | null;
	date?: string | null;
	category?: string | null;
}

export interface MatchedExpenseRecord {
	clinicExpenseId: string;
	bankOrderId: string;
	amountKopecks: number;
	supplierName: string;
	date: string;
	isExactMatch: boolean;
	discrepancyKopecks: number;
}

export interface ExpenseMatchingResult {
	matched: MatchedExpenseRecord[];
	unmatchedBankExpenses: BankStatementOrder[];
	unmatchedClinicExpenses: BankMatcherExpenseItem[];
	totalMatchedKopecks: number;
	totalDiscrepancyKopecks: number;
}

const DAY_MS = 86_400_000;
const DATE_WINDOW_DAYS = 7;

function parseDateOnlyToUtcMs(raw: string | null | undefined): number | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
	if (iso) {
		const y = Number(iso[1]);
		const m = Number(iso[2]);
		const d = Number(iso[3]);
		const dt = new Date(Date.UTC(y, m - 1, d));
		return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
			? dt.getTime()
			: null;
	}
	const ru = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(trimmed);
	if (ru) {
		const d = Number(ru[1]);
		const m = Number(ru[2]);
		const y = Number(ru[3]);
		const dt = new Date(Date.UTC(y, m - 1, d));
		return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
			? dt.getTime()
			: null;
	}
	return null;
}

function normalizeCounterpartyName(raw: string | null | undefined): string {
	if (!raw) return "";
	return raw
		.toLowerCase()
		.replace(/[«»"'„“.,;:()\-_/\\]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function isCounterpartyNameMatch(a: string | null | undefined, b: string | null | undefined): boolean {
	const na = normalizeCounterpartyName(a);
	const nb = normalizeCounterpartyName(b);
	if (na.length < 3 || nb.length < 3) return false;
	return na === nb || na.includes(nb) || nb.includes(na);
}

function isWithinDateWindow(a: string | null | undefined, b: string | null | undefined, days: number): boolean {
	const msA = parseDateOnlyToUtcMs(a);
	const msB = parseDateOnlyToUtcMs(b);
	if (msA === null || msB === null) return false;
	return Math.abs(msA - msB) <= days * DAY_MS;
}

export function matchClinicExpensesWithBankOrders(
	bankOrders: BankStatementOrder[],
	clinicExpenses: BankMatcherExpenseItem[],
): ExpenseMatchingResult {
	const expenseOrders = bankOrders.filter((o) => o.operationType === "expense");
	const usedOrderIds = new Set<string>();
	const matched: MatchedExpenseRecord[] = [];

	for (const ce of clinicExpenses) {
		let match = expenseOrders.find((bo) => {
			if (usedOrderIds.has(bo.id)) return false;
			if (ce.supplierInn && bo.recipientInn === ce.supplierInn && bo.amountKopecks === ce.amountKopecks) {
				return true;
			}
			return false;
		});

		if (!match) {
			match = expenseOrders.find((bo) => {
				if (usedOrderIds.has(bo.id)) return false;
				if (bo.amountKopecks !== ce.amountKopecks) return false;
				return (
					isWithinDateWindow(bo.date, ce.date, DATE_WINDOW_DAYS) ||
					isCounterpartyNameMatch(bo.recipientName, ce.supplierName)
				);
			});
		}

		if (match) {
			usedOrderIds.add(match.id);
			const diff = match.amountKopecks - ce.amountKopecks;
			matched.push({
				clinicExpenseId: ce.id,
				bankOrderId: match.id,
				amountKopecks: match.amountKopecks,
				supplierName: match.recipientName || ce.supplierName || "",
				date: match.date,
				isExactMatch: diff === 0,
				discrepancyKopecks: diff,
			});
		}
	}

	const unmatchedBankExpenses = expenseOrders.filter((bo) => !usedOrderIds.has(bo.id));
	const matchedExpenseIds = new Set(matched.map((m) => m.clinicExpenseId));
	const unmatchedClinicExpenses = clinicExpenses.filter((ce) => !matchedExpenseIds.has(ce.id));

	const totalMatchedKopecks = matched.reduce((s, m) => s + m.amountKopecks, 0);
	const totalDiscrepancyKopecks = matched.reduce((s, m) => s + m.discrepancyKopecks, 0);

	return {
		matched,
		unmatchedBankExpenses,
		unmatchedClinicExpenses,
		totalMatchedKopecks,
		totalDiscrepancyKopecks,
	};
}
