import type { cashBoxes, patientAbonements, patientAbonementUsages } from "../../../db/schema.js";

export type AbonementRow = typeof patientAbonements.$inferSelect;
export type AbonementUsageRow = typeof patientAbonementUsages.$inferSelect;
export type CashBoxRow = typeof cashBoxes.$inferSelect;

export type DbPaymentMethod = "cash" | "card" | "bank_transfer" | "online";
export type AbonementStatusFilter = "active" | "exhausted" | "expired" | "refunded";

export interface AbonementUsageReversalParams {
	appointmentId?: string | null | undefined;
	visitId?: string | null | undefined;
	reason?: string | undefined;
}

export interface ListPatientAbonementsFilters {
	patientId?: string | undefined;
	status?: string | undefined;
	limit?: number | undefined;
}

export interface RedeemPatientAbonementResult {
	usage: AbonementUsageRow | undefined;
	abonementId: string;
	remainingUnits: number;
	status: "active" | "exhausted";
	allocatedRevenueKopecks: number;
	clearingEntryId: string | null;
}

export interface RefundPatientAbonementResult {
	abonementId: string;
	status: "refunded";
	cashBoxId: string;
	cashBoxType: string;
	refundPaymentId: string | null;
	usedUnits: number;
	consumedValueKopecks: number;
	grossRefundKopecks: number;
	bonusPointsToClawback: number;
	unearnedSpentBonusPoints: number;
	bonusDeductedFromRefundKopecks: number;
	bonusDebtKopecks: number;
	netCashRefundKopecks: number;
}

export class AbonementDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly details?: Record<string, unknown> | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: Record<string, unknown> | undefined,
	) {
		super(message);
		this.name = "AbonementDomainError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}
