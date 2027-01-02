import type { DoctorShiftStats } from "../controlBarModules/shiftControlBarTypes";

export type DoctorShiftCompensationModel = "piece_rate" | "chair_rental" | "salary_plus_bonus";

export interface DoctorShiftCashSummary {
	readonly cashRub: number;
	readonly cardRub: number;
	readonly sbpRub: number;
	readonly depositRub: number;
	readonly totalRevenueRub: number;
}

export interface DoctorShiftEmrSummary {
	readonly signedCount: number;
	readonly pendingSignatureCount: number;
	readonly draftCount: number;
}
