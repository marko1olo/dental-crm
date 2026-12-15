import {
	ACQUIRING_UNRESOLVED_ALERT_MS,
	ACQUIRING_WINDOW_MS,
	type BuiltAcquiringItem,
	type CrmAcquiringCandidate,
	type NormalizedTerminalTransaction,
} from "./financialArmorTypes.js";

export function formatYmdInTimeZone(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
	const [yStr, mStr, dStr] = ymd.split("-");
	const y = Number.parseInt(yStr ?? "1970", 10);
	const m = Number.parseInt(mStr ?? "1", 10);
	const d = Number.parseInt(dStr ?? "1", 10);
	const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
	const yy = String(dt.getUTCFullYear()).padStart(4, "0");
	const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(dt.getUTCDate()).padStart(2, "0");
	return `${yy}-${mm}-${dd}`;
}

export interface AcquiringMatchSummary {
	readonly builtItems: readonly BuiltAcquiringItem[];
	readonly matchedCount: number;
	readonly unmatchedTerminalCount: number;
	readonly unmatchedCrmCount: number;
	readonly mismatchCount: number;
	readonly deltaKopecks: number;
	readonly hasDiscrepancy: boolean;
}

export function matchAcquiringTransactions(
	parsedItems: readonly NormalizedTerminalTransaction[],
	crmCandidates: readonly CrmAcquiringCandidate[],
	crmCardTotalKopecks: number,
	terminalTotalKopecks: number,
): AcquiringMatchSummary {
	const matchedCrmIds = new Set<string>();
	const matchedTermIndices = new Set<number>();
	const builtItems: BuiltAcquiringItem[] = [];

	// Level 1: Exact identifier match (RRN / sbpOperationId / externalTransactionId)
	for (const term of parsedItems) {
		const match = crmCandidates.find((crm) => {
			if (matchedCrmIds.has(crm.id)) return false;
			if (term.rrn && crm.rrn && term.rrn === crm.rrn) return true;
			if (
				term.sbpOperationId &&
				crm.sbpOperationId &&
				term.sbpOperationId === crm.sbpOperationId
			) {
				return true;
			}
			if (
				term.externalTransactionId &&
				crm.externalTransactionId &&
				term.externalTransactionId === crm.externalTransactionId
			) {
				return true;
			}
			return false;
		});

		if (match) {
			matchedCrmIds.add(match.id);
			matchedTermIndices.add(term.index);
			const isSameAmount = term.grossAmountKopecks === match.amountKopecks;
			builtItems.push({
				matchStatus: isSameAmount ? "matched" : "amount_mismatch",
				paymentId: match.id,
				externalRrn: term.rrn ?? match.rrn,
				externalTransactionId:
					term.externalTransactionId ?? match.externalTransactionId,
				sbpOperationId: term.sbpOperationId ?? match.sbpOperationId,
				crmAmountKopecks: match.amountKopecks,
				terminalAmountKopecks: term.grossAmountKopecks,
				transactedAt: term.transactedAt,
			});
		}
	}

	// Level 2: Exact gross_amount_kopecks AND |transacted_at - paid_at| <= 180s
	for (const term of parsedItems) {
		if (matchedTermIndices.has(term.index)) continue;
		let bestCandidate: CrmAcquiringCandidate | null = null;
		let bestDiffMs = ACQUIRING_WINDOW_MS + 1;

		for (const crm of crmCandidates) {
			if (matchedCrmIds.has(crm.id)) continue;
			if (crm.amountKopecks !== term.grossAmountKopecks) continue;
			const diffMs = Math.abs(
				term.transactedAt.getTime() - crm.paidAt.getTime(),
			);
			if (diffMs <= ACQUIRING_WINDOW_MS && diffMs < bestDiffMs) {
				bestDiffMs = diffMs;
				bestCandidate = crm;
			}
		}

		if (bestCandidate) {
			matchedCrmIds.add(bestCandidate.id);
			matchedTermIndices.add(term.index);
			builtItems.push({
				matchStatus: "matched",
				paymentId: bestCandidate.id,
				externalRrn: term.rrn ?? bestCandidate.rrn,
				externalTransactionId:
					term.externalTransactionId ?? bestCandidate.externalTransactionId,
				sbpOperationId: term.sbpOperationId ?? bestCandidate.sbpOperationId,
				crmAmountKopecks: bestCandidate.amountKopecks,
				terminalAmountKopecks: term.grossAmountKopecks,
				transactedAt: term.transactedAt,
			});
		}
	}

	// Level 3: Remaining unmatched terminal-only & CRM-only items
	for (const term of parsedItems) {
		if (matchedTermIndices.has(term.index)) continue;
		builtItems.push({
			matchStatus: "terminal_only_unrecorded_in_crm",
			paymentId: null,
			externalRrn: term.rrn,
			externalTransactionId: term.externalTransactionId,
			sbpOperationId: term.sbpOperationId,
			crmAmountKopecks: null,
			terminalAmountKopecks: term.grossAmountKopecks,
			transactedAt: term.transactedAt,
		});
	}

	for (const crm of crmCandidates) {
		if (matchedCrmIds.has(crm.id)) continue;
		builtItems.push({
			matchStatus: "crm_only_missing_on_terminal",
			paymentId: crm.id,
			externalRrn: crm.rrn,
			externalTransactionId: crm.externalTransactionId,
			sbpOperationId: crm.sbpOperationId,
			crmAmountKopecks: crm.amountKopecks,
			terminalAmountKopecks: null,
			transactedAt: crm.paidAt,
		});
	}

	const matchedCount = builtItems.filter(
		(i) => i.matchStatus === "matched",
	).length;
	const unmatchedTerminalCount = builtItems.filter(
		(i) => i.matchStatus === "terminal_only_unrecorded_in_crm",
	).length;
	const unmatchedCrmCount = builtItems.filter(
		(i) => i.matchStatus === "crm_only_missing_on_terminal",
	).length;
	const mismatchCount = builtItems.filter(
		(i) => i.matchStatus === "amount_mismatch",
	).length;

	const deltaKopecks = terminalTotalKopecks - crmCardTotalKopecks;
	const hasDiscrepancy =
		unmatchedTerminalCount > 0 ||
		unmatchedCrmCount > 0 ||
		mismatchCount > 0 ||
		deltaKopecks !== 0;

	return {
		builtItems,
		matchedCount,
		unmatchedTerminalCount,
		unmatchedCrmCount,
		mismatchCount,
		deltaKopecks,
		hasDiscrepancy,
	};
}

export function isAcquiringDiscrepancyOlderThan24h(
	reconciliationDate: string,
	parsedItems: readonly NormalizedTerminalTransaction[],
	timezone: string,
	now: Date = new Date(),
): boolean {
	const todayYmd = formatYmdInTimeZone(now, timezone);
	const yesterdayYmd = addDaysToYmd(todayYmd, -1);
	const oldestTransacted = parsedItems.reduce<Date | null>((minDt, it) => {
		if (!minDt || it.transactedAt.getTime() < minDt.getTime()) {
			return it.transactedAt;
		}
		return minDt;
	}, null);
	return (
		reconciliationDate < yesterdayYmd ||
		(oldestTransacted !== null &&
			now.getTime() - oldestTransacted.getTime() >= ACQUIRING_UNRESOLVED_ALERT_MS)
	);
}
