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
	doctorName = "Врач не выбран",
	doctorSpecialty = "Врач-стоматолог",
	cabinetName = "Кабинет №1",
	totalRevenueRub = 0,
	cashInDrawerRub = null,
	cardSumRub = null,
	sbpSumRub = null,
	depositSumRub = 0,
	doctorCommissionPct = null,
	estimatedDoctorPayoutRub = 0,
	elapsedTimeDisplay,
	topbarOnly,
	heroOnly,
	userRole,
	hideRevenueSummary = false,
}) => {
	const hasLiveTimer =
		isShiftOpen &&
		Boolean(elapsedTimeDisplay) &&
		elapsedTimeDisplay !== "Смена открыта" &&
		elapsedTimeDisplay !== "Смена закрыта";

	const topbarTitle =
		userRole === "assistant"
			? "Смена ассистента"
			: userRole === "senior_nurse"
				? "Смена медсестры"
				: userRole === "registrar" || userRole === "administrator" || userRole === "senior_admin"
					? "Смена регистратуры"
					: userRole === "curator"
						? "Смена куратора"
						: "Смена врача";

	const renderTopbar = () => (
		<div className="mobile-shift-topbar" role="region" aria-label={topbarTitle}>
			<div className="mobile-shift-topbar-left">
				<h1 className="mobile-shift-topbar-title">{topbarTitle}</h1>
			</div>
			<span
				className={`mobile-shift-status-pill ${isShiftOpen ? "open" : "closed"}`}
				data-testid="shift-status-pill"
				title={hasLiveTimer ? "Статус и время текущей рабочей смены" : "Статус рабочей смены"}
			>
				<span
					className={`w-2 h-2 rounded-full shrink-0 ${isShiftOpen ? "bg-[var(--ok-fg)]" : "bg-[var(--warn-fg)]"}`}
					aria-hidden="true"
				/>
				<span>{isShiftOpen ? "Открыта" : "Закрыта"}</span>
				{hasLiveTimer ? (
					<>
						<span className="opacity-45" aria-hidden="true">·</span>
						<span
							className="inline-flex items-center gap-1 font-mono tabular-nums"
							data-testid="shift-duration-timer"
						>
							<Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
							<span>{elapsedTimeDisplay}</span>
						</span>
					</>
				) : null}
			</span>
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
