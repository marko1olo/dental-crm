import type { V3B6AcquiringMatchStatus } from "@dental/shared";
import type {
	accountingAdjustmentNotes,
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
	cashOperations,
	cashShiftHandoverDiscrepancies,
} from "../../../db/schema.js";

export const SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS = 10_000; // 100 ₽
export const ACQUIRING_WINDOW_MS = 180_000; // +-180 seconds
export const ACQUIRING_UNRESOLVED_ALERT_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface NormalizedTerminalTransaction {
	readonly index: number;
	readonly externalTransactionId: string | null;
	readonly rrn: string | null;
	readonly sbpOperationId: string | null;
	readonly grossAmountKopecks: number;
	readonly transactedAt: Date;
	readonly rawPayload: Record<string, unknown>;
}

export interface CrmAcquiringCandidate {
	readonly id: string;
	readonly amountKopecks: number;
	readonly paidAt: Date;
	readonly method: string;
	readonly rrn: string | null;
	readonly sbpOperationId: string | null;
	readonly externalTransactionId: string | null;
}

export interface BuiltAcquiringItem {
	readonly matchStatus: V3B6AcquiringMatchStatus;
	readonly paymentId: string | null;
	readonly externalRrn: string | null;
	readonly externalTransactionId: string | null;
	readonly sbpOperationId: string | null;
	readonly crmAmountKopecks: number | null;
	readonly terminalAmountKopecks: number | null;
	readonly transactedAt: Date | null;
}

export interface FinancialArmorFailure {
	readonly ok: false;
	readonly statusCode: number;
	readonly error: string;
	readonly message: string;
}

export type CreateAccountingAdjustmentNoteResult =
	| {
			readonly ok: true;
			readonly note: typeof accountingAdjustmentNotes.$inferSelect;
			readonly cashOperation: typeof cashOperations.$inferSelect | null;
	  }
	| FinancialArmorFailure;

export type RecordShiftHandoverDiscrepancyResult =
	| {
			readonly ok: true;
			readonly discrepancy: typeof cashShiftHandoverDiscrepancies.$inferSelect;
			readonly adjustingOperation: typeof cashOperations.$inferSelect;
			readonly alertCreated: boolean;
	  }
	| FinancialArmorFailure;

export type PersistAcquiringReconciliationResult =
	| {
			readonly ok: true;
			readonly reconciliation: typeof acquiringShiftReconciliations.$inferSelect;
			readonly items: Array<typeof acquiringReconciliationItems.$inferSelect>;
			readonly alertCreated: boolean;
	  }
	| FinancialArmorFailure;

export type ResolveAcquiringReconciliationItemResult =
	| {
			readonly ok: true;
			readonly item: typeof acquiringReconciliationItems.$inferSelect;
			readonly reconciliationStatus: string;
	  }
	| FinancialArmorFailure;
