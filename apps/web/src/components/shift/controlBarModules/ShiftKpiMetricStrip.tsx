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
}

export const ShiftKpiMetricStrip: React.FC<ShiftKpiMetricStripProps> = React.memo(({
	shiftStats,
	isChairRental,
	chairRentalNetIncomeRub,
	chairRentalRentExpenseRub,
	onOpenPayrollModal,
	onOpenChairRentalAct,
	hidePayrollControls = false,
}) => (
	<div
		style={{
			display: "grid",
			gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))",
			gap: "8px",
		}}
		data-testid="shift-kpi-metric-strip"
	>
		<ShiftKpiItem label="Пациенты за смену">
			<div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
				<strong style={{ fontSize: "14px", fontWeight: 800, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
					{shiftStats.completedCount}
				</strong>
				<span style={{ fontSize: "11px", color: "var(--muted)" }}>
					из {shiftStats.totalAppointments}
				</span>
			</div>
		</ShiftKpiItem>

		<ShiftKpiItem label={isChairRental ? "Выручка за смену" : "Оказано услуг"}>
			<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
				<strong style={{ fontSize: "14px", fontWeight: 800, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
					{money(shiftStats.totalRevenueRub)}
				</strong>
				{isChairRental && (
					<span style={{ fontSize: "11px", fontWeight: 600, color: "var(--danger, #e11d48)", whiteSpace: "nowrap" }}>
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
					style={{ fontSize: "14px", fontWeight: 800, color: "var(--primary-text, var(--accent-text, #0f766e))", fontVariantNumeric: "tabular-nums" }}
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
						className="!w-8 !h-8 !min-w-[32px] !min-h-[32px] !p-0 text-[var(--primary-text,var(--accent-text))]"
						title={isChairRental ? "Акт сверки субаренды" : "Открыть зарплатную ведомость"}
						aria-label={isChairRental ? "Акт сверки субаренды" : "Открыть зарплатную ведомость"}
					>
						<ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
					</DenteButton>
				)}
			</div>
		</ShiftKpiItem>
	</div>
));

ShiftKpiMetricStrip.displayName = "ShiftKpiMetricStrip";
