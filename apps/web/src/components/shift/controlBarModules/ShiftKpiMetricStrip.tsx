import React from "react";
import { ChevronRight } from "lucide-react";
import { DenteButton } from "../../ui";
import { money } from "../../../AppHelpers";
import type { DoctorShiftStats } from "./shiftControlBarTypes";
import { ShiftKpiItem } from "./ShiftKpiItem";

export interface ShiftKpiMetricStripProps {
	readonly shiftStats: DoctorShiftStats;
	readonly isChairRental: boolean;
	readonly chairRentalNetIncomeRub: number;
	readonly chairRentalRentExpenseRub: number;
	readonly onOpenPayrollModal: () => void;
	readonly onOpenChairRentalAct?: (() => void) | undefined;
	readonly hidePayrollControls?: boolean | undefined;
	readonly hideDoctorIncomeMetrics?: boolean | undefined;
}

export const ShiftKpiMetricStrip: React.FC<ShiftKpiMetricStripProps> = React.memo(({
	shiftStats,
	isChairRental,
	chairRentalNetIncomeRub,
	chairRentalRentExpenseRub,
	onOpenPayrollModal,
	onOpenChairRentalAct,
	hidePayrollControls = false,
	hideDoctorIncomeMetrics = false,
}) => (
	<div
		className={`grid grid-cols-1 ${hideDoctorIncomeMetrics ? "" : "sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line-subtle,var(--line))]"} pt-2 border-t border-[var(--line-subtle,var(--line))] gap-y-1.5 sm:gap-y-0`}
		data-testid="shift-kpi-metric-strip"
	>
		<ShiftKpiItem label="Пациенты за смену">
			<div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
				<span dir="ltr" className="inline-flex items-baseline gap-1">
					<strong style={{ fontSize: "14px", fontWeight: 800, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
						{shiftStats.completedCount}
					</strong>
					<span style={{ fontSize: "11px", color: "var(--muted)" }}>
						из {shiftStats.totalAppointments}
					</span>
				</span>
			</div>
		</ShiftKpiItem>

		{!hideDoctorIncomeMetrics ? (
			<>
				<ShiftKpiItem label={isChairRental ? "Выручка за смену" : "Оказано услуг"}>
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<strong className="dente-money font-mono tabular-nums" style={{ fontSize: "14px", fontWeight: 800, color: "var(--ink)", textAlign: "left" }}>
							{money(shiftStats.totalRevenueRub)}
						</strong>
						{isChairRental && (
							<span className="dente-money font-mono tabular-nums" style={{ fontSize: "11px", fontWeight: 600, color: "var(--danger, #e11d48)", whiteSpace: "nowrap" }}>
								Аренда: −{money(chairRentalRentExpenseRub)}
							</span>
						)}
					</div>
				</ShiftKpiItem>

				<ShiftKpiItem
					label={
						isChairRental
							? "Чистый доход (субаренда)"
							: hidePayrollControls
								? "Личный доход за смену"
								: shiftStats.doctorCommissionPct !== null && shiftStats.doctorCommissionPct > 0
									? `Гонорар врача (${shiftStats.doctorCommissionPct}%)`
									: "Начислено врачу"
					}
					isHighlight
				>
					<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
						<strong
							className="dente-money font-mono tabular-nums"
							style={{ fontSize: "14px", fontWeight: 800, color: "var(--primary-text, var(--accent-text, #0f766e))", textAlign: "left" }}
							data-testid="topbar-doctor-net-income"
						>
							{money(isChairRental ? chairRentalNetIncomeRub : hidePayrollControls ? shiftStats.totalRevenueRub : shiftStats.estimatedDoctorPayoutRub)}
						</strong>
						{(isChairRental || !hidePayrollControls) && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={isChairRental ? onOpenChairRentalAct : onOpenPayrollModal}
								className="w-8 h-8 min-w-[32px] min-h-[32px] p-0 text-[var(--primary-text,var(--accent-text))]"
								title={isChairRental ? "Акт сверки субаренды" : "Открыть зарплатную ведомость"}
								aria-label={isChairRental ? "Акт сверки субаренды" : "Открыть зарплатную ведомость"}
								leftIcon={<ChevronRight className="w-4 h-4 shrink-0 text-current dente-rtl-mirror-icon" aria-hidden="true" />}
							/>
						)}
					</div>
				</ShiftKpiItem>
			</>
		) : null}
	</div>
));

ShiftKpiMetricStrip.displayName = "ShiftKpiMetricStrip";
