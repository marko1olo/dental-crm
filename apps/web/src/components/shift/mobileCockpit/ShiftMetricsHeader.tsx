import React from "react";
import { Clock } from "lucide-react";
import type { MobileShiftCockpitProps } from "./types";
import { MobileShiftHeroCard } from "./MobileShiftHeroCard";

export interface ShiftMetricsHeaderProps extends MobileShiftCockpitProps {
	elapsedTimeDisplay: string;
	topbarOnly?: boolean;
	heroOnly?: boolean;
	hideRevenueSummary?: boolean | undefined;
}

export const ShiftMetricsHeader: React.FC<ShiftMetricsHeaderProps> = ({
	isShiftOpen,
	doctorName = "Д-р Смирнова Е.В.",
	doctorSpecialty = "Врач-стоматолог",
	cabinetName = "Кабинет №1",
	totalRevenueRub = 0,
	cashInDrawerRub = 0,
	cardSumRub = 0,
	sbpSumRub = 0,
	depositSumRub = 0,
	doctorCommissionPct = null,
	estimatedDoctorPayoutRub = 0,
	elapsedTimeDisplay,
	topbarOnly,
	heroOnly,
	userRole,
	hideRevenueSummary = false,
}) => {
	const renderTopbar = () => (
		<div className="mobile-shift-topbar" role="region" aria-label="Статус смены врача">
			<div className="mobile-shift-topbar-left">
				<h1 className="mobile-shift-topbar-title">Смена врача</h1>
				<span className={`mobile-shift-status-pill ${isShiftOpen ? "open" : "closed"}`} data-testid="shift-status-pill">
					<span
						className={`w-2 h-2 rounded-full shrink-0 ${isShiftOpen ? "bg-[var(--ok-fg)]" : "bg-[var(--warn-fg)]"}`}
						aria-hidden="true"
					/>
					{isShiftOpen ? "Открыта" : "Закрыта"}
				</span>
			</div>
			{isShiftOpen && (
				<div className="flex items-center gap-1.5 shrink-0">
					<div className="mobile-shift-duration-badge" title="Время текущей рабочей смены" data-testid="shift-duration-timer">
						<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>{elapsedTimeDisplay}</span>
					</div>
				</div>
			)}
		</div>
	);

	const renderHero = () => (
		<MobileShiftHeroCard
			doctorName={doctorName}
			doctorSpecialty={doctorSpecialty}
			cabinetName={cabinetName}
			totalRevenueRub={totalRevenueRub}
			cashInDrawerRub={cashInDrawerRub}
			cardSumRub={cardSumRub}
			sbpSumRub={sbpSumRub}
			depositSumRub={depositSumRub}
			doctorCommissionPct={doctorCommissionPct}
			estimatedDoctorPayoutRub={estimatedDoctorPayoutRub}
			userRole={userRole}
			hideRevenueSummary={hideRevenueSummary}
		/>
	);

	if (topbarOnly) return renderTopbar();
	if (heroOnly) return renderHero();
	return (
		<>
			{renderTopbar()}
			{renderHero()}
		</>
	);
};
