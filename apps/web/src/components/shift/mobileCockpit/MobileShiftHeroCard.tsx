import React from "react";
import { Banknote, CreditCard, QrCode, Wallet, Zap } from "lucide-react";
import { money } from "../../../AppHelpers";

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
	userRole,
	hideRevenueSummary = false,
}) => {
	const isSoloDoctor = userRole === "solo_doctor";
	const isCashShiftOperator =
		userRole === "administrator" ||
		userRole === "cashier" ||
		userRole === "senior_admin" ||
		userRole === "admin";

	return (
	<section
		className="mobile-shift-hero-card"
		aria-label="Карточка дежурной смены"
		style={{ padding: "14px 16px", gap: "12px" }}
	>
		<div className="mobile-shift-doctor-row" style={{ marginBottom: 0 }}>
			<div className="mobile-shift-doctor-info">
				<div className="mobile-shift-doctor-avatar">
					{doctorName.split(" ").map((n) => n[0]).slice(0, 2).join("")}
				</div>
				<div className="mobile-shift-doctor-meta">
					<h2 className="mobile-shift-doctor-name">{doctorName}</h2>
					<p className="mobile-shift-doctor-spec">{doctorSpecialty}</p>
				</div>
			</div>
			<span className="mobile-shift-cabinet-chip">{cabinetName}</span>
		</div>

		{!hideRevenueSummary && (
			<div className="mobile-shift-revenue-block" data-testid="mobile-shift-revenue-block">
			<div className="mobile-shift-revenue-header">
				<span className="mobile-shift-revenue-label">Выручка за день</span>
				<span className="mobile-shift-revenue-total dente-money font-mono tabular-nums" data-testid="mobile-shift-total-revenue">
					{money(totalRevenueRub)}
				</span>
			</div>

			{isCashShiftOperator && (
				<div className="mobile-shift-channels-grid">
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<Banknote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>Наличные</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-mono tabular-nums">
							{typeof cashInDrawerRub === "number" && Number.isFinite(cashInDrawerRub) ? money(cashInDrawerRub) : "—"}
						</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>POS карты</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-mono tabular-nums">
							{typeof cardSumRub === "number" && Number.isFinite(cardSumRub) ? money(cardSumRub) : "—"}
						</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>СБП QR</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-mono tabular-nums">
							{typeof sbpSumRub === "number" && Number.isFinite(sbpSumRub) ? money(sbpSumRub) : "—"}
						</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>Депозиты</span>
						</span>
						<span className="mobile-shift-channel-sum dente-money font-mono tabular-nums">{money(depositSumRub)}</span>
					</div>
				</div>
			)}

			<div className="mobile-shift-payout-strip">
				<span className="mobile-shift-payout-label">
					<Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					{isSoloDoctor
						? "Личный доход:"
						: doctorCommissionPct !== null && doctorCommissionPct > 0
							? `Начислено врачу (${doctorCommissionPct}%):`
							: "Начислено врачу:"}
				</span>
				<span className="mobile-shift-payout-amount dente-money font-mono tabular-nums">{money(isSoloDoctor ? totalRevenueRub : estimatedDoctorPayoutRub)}</span>
			</div>
		</div>
		)}
	</section>
	);
};
