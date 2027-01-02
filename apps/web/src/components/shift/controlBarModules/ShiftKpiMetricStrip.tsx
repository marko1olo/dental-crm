import React from "react";
import { ChevronRight } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
import { DenteButton } from "../../ui";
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
}) => {
	const { t, formatMoney, direction } = useClinicLocale();
	const isRtl = direction === "rtl";
	const fmtRub = (rub: number) => formatMoney(rublesToKopecks(rub));
	const shiftKpiVal = isChairRental ? chairRentalNetIncomeRub : hidePayrollControls ? shiftStats.totalRevenueRub : shiftStats.estimatedDoctorPayoutRub;
	const shiftKpiIsZero = shiftKpiVal === 0;
	return (
	<div
		className={`grid grid-cols-1 ${hideDoctorIncomeMetrics ? "" : "sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line-subtle,var(--line))]"} pt-2 border-t border-[var(--line-subtle,var(--line))] gap-y-1.5 sm:gap-y-0`}
		data-testid="shift-kpi-metric-strip"
	>
		<ShiftKpiItem label={t("nav.shiftKpiPatients")}>
			<div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
				<span dir={isRtl ? "rtl" : "ltr"} className="inline-flex items-baseline gap-1">
					<strong style={{ fontSize: "14px", fontWeight: 800, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
						<bdi dir="ltr">{shiftStats.completedCount}</bdi>
					</strong>
					<span className="text-[11px] font-medium text-[var(--ink-2)]">
						{t("nav.shiftKpiOfTotal", { total: shiftStats.totalAppointments })}
					</span>
				</span>
			</div>
		</ShiftKpiItem>

		{!hideDoctorIncomeMetrics ? (
			<>
				<ShiftKpiItem label={isChairRental ? t("nav.shiftKpiRevenue") : t("nav.shiftKpiServicesDone")}>
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<strong className="dente-money font-sans tabular-nums" style={{ fontSize: "14px", fontWeight: 800, color: "var(--ink)", textAlign: "start" }}>
							<bdi dir="ltr">{fmtRub(shiftStats.totalRevenueRub)}</bdi>
						</strong>
						{isChairRental && (
							<span className="dente-money font-sans tabular-nums" style={{ fontSize: "11px", fontWeight: 600, color: "var(--danger, #e11d48)", whiteSpace: "nowrap" }}>
								{t("nav.shiftKpiRentDeduction", { amount: fmtRub(chairRentalRentExpenseRub) })}
							</span>
						)}
					</div>
				</ShiftKpiItem>

				<ShiftKpiItem
					label={
						isChairRental
							? t("nav.shiftKpiNetSublease")
							: hidePayrollControls
								? t("nav.shiftKpiPersonalIncome")
								: t("nav.shiftKpiAccruedDoctor")
					}
					isHighlight
				>
					<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
						<strong
							className="dente-money font-sans tabular-nums"
							style={{
								fontSize: "14px",
								fontWeight: 800,
								color: shiftKpiIsZero ? "var(--ink)" : "var(--primary-text, var(--accent-text, #0f766e))",
								textAlign: "start",
							}}
							data-testid="topbar-doctor-net-income"
						>
							<bdi dir="ltr">{fmtRub(isChairRental ? chairRentalNetIncomeRub : hidePayrollControls ? shiftStats.totalRevenueRub : shiftStats.estimatedDoctorPayoutRub)}</bdi>
						</strong>
						{(isChairRental || !hidePayrollControls) && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={isChairRental ? onOpenChairRentalAct : onOpenPayrollModal}
								className={`w-8 h-8 min-w-[32px] min-h-[32px] p-0 ${shiftKpiIsZero ? "text-[var(--ink-muted)]" : "text-[var(--primary-text,var(--accent-text))]"}`}
								title={isChairRental ? t("nav.shiftKpiOpenSubleaseAct") : t("nav.shiftKpiOpenPayrollSheet")}
								aria-label={isChairRental ? t("nav.shiftKpiOpenSubleaseAct") : t("nav.shiftKpiOpenPayrollSheet")}
								leftIcon={<ChevronRight className="w-4 h-4 shrink-0 text-current dente-rtl-mirror-icon" aria-hidden="true" />}
							/>
						)}
					</div>
				</ShiftKpiItem>
			</>
		) : null}
	</div>
	);
});

ShiftKpiMetricStrip.displayName = "ShiftKpiMetricStrip";
