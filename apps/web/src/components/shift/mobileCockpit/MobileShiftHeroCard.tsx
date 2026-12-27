import React from "react";
import { Banknote, CreditCard, QrCode, Wallet, Zap } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";

export interface MobileShiftHeroCardProps {
	readonly doctorName?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly cabinetName?: string | undefined;
	readonly totalRevenueRub?: number | undefined;
	readonly cashInDrawerRub?: number | null | undefined;
	readonly cardSumRub?: number | null | undefined;
	readonly sbpSumRub?: number | null | undefined;
	readonly depositSumRub?: number | undefined;
	readonly doctorCommissionPct?: number | null | undefined;
	readonly estimatedDoctorPayoutRub?: number | undefined;
	readonly userRole?: string | undefined;
	readonly hideRevenueSummary?: boolean | undefined;
}

export const MobileShiftHeroCard: React.FC<MobileShiftHeroCardProps> = ({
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
	userRole,
	hideRevenueSummary = false,
}) => {
	const { t, formatMoney } = useClinicLocale();
	const fmtRub = (rub: number) => formatMoney(rublesToKopecks(rub));
	const resolvedDoctorName = doctorName ?? t("nav.shiftMobileNoDoctor");
	const resolvedSpecialty = doctorSpecialty ?? t("nav.shiftMobileDentistSpec");
	const resolvedCabinet = cabinetName ?? t("nav.shiftDefaultCabinet");
	const isSoloDoctor = userRole === "solo_doctor";
	const isCashShiftOperator =
		userRole === "administrator" ||
		userRole === "cashier" ||
		userRole === "senior_admin" ||
		userRole === "admin";

	return (
	<section
		className="mobile-shift-hero-card"
		aria-label={t("nav.shiftMobileHeroCardAria")}
		style={{ padding: "14px 16px", gap: "12px" }}
	>
		<div className="mobile-shift-doctor-row" style={{ marginBottom: 0 }}>
			<div className="mobile-shift-doctor-info">
				<div className="mobile-shift-doctor-avatar">
					{resolvedDoctorName.split(" ").map((n) => n[0]).slice(0, 2).join("")}
				</div>
				<div className="mobile-shift-doctor-meta">
					<h2 className="mobile-shift-doctor-name">{resolvedDoctorName}</h2>
					<p className="mobile-shift-doctor-spec">{resolvedSpecialty}</p>
				</div>
			</div>
			<span className="mobile-shift-cabinet-chip">{resolvedCabinet}</span>
		</div>

		{!hideRevenueSummary && (
			<div className="mobile-shift-revenue-block" data-testid="mobile-shift-revenue-block">
			<div className="mobile-shift-revenue-header">
				<span className="mobile-shift-revenue-label">{t("nav.shiftMobileRevenueToday")}</span>
				<span className="mobile-shift-revenue-total dente-money font-sans tabular-nums" data-testid="mobile-shift-total-revenue">
					<bdi dir="ltr">{fmtRub(totalRevenueRub)}</bdi>
				</span>
			</div>

			{isCashShiftOperator && (
				<div className="mobile-shift-channels-grid">
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<Banknote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>{t("nav.shiftMobileChannelCash")}</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-sans tabular-nums">
							<bdi dir="ltr">{typeof cashInDrawerRub === "number" && Number.isFinite(cashInDrawerRub) ? fmtRub(cashInDrawerRub) : "—"}</bdi>
						</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>{t("nav.shiftMobileChannelCard")}</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-sans tabular-nums">
							<bdi dir="ltr">{typeof cardSumRub === "number" && Number.isFinite(cardSumRub) ? fmtRub(cardSumRub) : "—"}</bdi>
						</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>{t("nav.shiftMobileChannelSbp")}</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-sans tabular-nums">
							<bdi dir="ltr">{typeof sbpSumRub === "number" && Number.isFinite(sbpSumRub) ? fmtRub(sbpSumRub) : "—"}</bdi>
						</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>{t("nav.shiftMobileChannelDeposit")}</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-sans tabular-nums"><bdi dir="ltr">{fmtRub(depositSumRub)}</bdi></span>
					</div>
				</div>
			)}

			<div className="mobile-shift-payout-strip">
				<span className="mobile-shift-payout-label">
					<Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					{isSoloDoctor
						? t("nav.shiftMobileSoloIncomeColon")
						: doctorCommissionPct !== null && doctorCommissionPct > 0
							? t("nav.shiftMobileAccruedPctColon", { pct: doctorCommissionPct })
							: t("nav.shiftMobileAccruedColon")}
				</span>
				<span className="mobile-shift-payout-amount dente-money font-sans tabular-nums">
					<bdi dir="ltr">{fmtRub(isSoloDoctor ? totalRevenueRub : estimatedDoctorPayoutRub)}</bdi>
				</span>
			</div>
		</div>
		)}
	</section>
	);
};
