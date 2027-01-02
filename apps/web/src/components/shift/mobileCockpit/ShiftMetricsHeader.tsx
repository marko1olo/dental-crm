import React from "react";
import { Clock } from "lucide-react";
import { useTranslation } from "../../../i18n";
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
	doctorName,
	doctorSpecialty,
	cabinetName,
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
	const { t } = useTranslation("nav");
	const fallbackOpen = t("nav.shiftMobileShiftOpenFallback");
	const fallbackClosed = t("nav.shiftMobileShiftClosedFallback");
	const hasLiveTimer =
		isShiftOpen &&
		Boolean(elapsedTimeDisplay) &&
		elapsedTimeDisplay !== fallbackOpen &&
		elapsedTimeDisplay !== fallbackClosed &&
		elapsedTimeDisplay !== "Смена открыта" &&
		elapsedTimeDisplay !== "Смена закрыта";

	const topbarTitle =
		userRole === "assistant"
			? t("nav.shiftMobileTitleAssistant")
			: userRole === "senior_nurse"
				? t("nav.shiftMobileTitleNurse")
				: userRole === "registrar" || userRole === "administrator" || userRole === "senior_admin"
					? t("nav.shiftMobileTitleReception")
					: userRole === "curator"
						? t("nav.shiftMobileTitleCurator")
						: t("nav.shiftMobileTitleDoctor");

	const renderTopbar = () => (
		<div className="mobile-shift-topbar" role="region" aria-label={topbarTitle}>
			<div className="mobile-shift-topbar-left">
				<h1 className="mobile-shift-topbar-title">{topbarTitle}</h1>
			</div>
			<span
				className={`mobile-shift-status-pill ${isShiftOpen ? "open" : "closed"}`}
				data-testid="shift-status-pill"
				title={hasLiveTimer ? t("nav.shiftMobileStatusTimerTitle") : t("nav.shiftMobileStatusTitle")}
			>
				<span
					className={`w-2 h-2 rounded-full shrink-0 ${isShiftOpen ? "bg-[var(--ok-fg)]" : "bg-[var(--ink-muted)]"}`}
					aria-hidden="true"
				/>
				<span>{isShiftOpen ? t("nav.shiftMobileStatusOpen") : t("nav.shiftMobileStatusClosed")}</span>
				{hasLiveTimer ? (
					<>
						<span className="opacity-45" aria-hidden="true">·</span>
						<span
							dir="ltr"
							className="inline-flex items-center gap-1 font-sans tabular-nums"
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
