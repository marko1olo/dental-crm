import React from "react";
import { Banknote, CreditCard, QrCode, Wallet, Zap } from "lucide-react";
import { money } from "../../../AppHelpers";

export interface MobileShiftHeroCardProps {
	readonly doctorName?: string;
	readonly doctorSpecialty?: string;
	readonly cabinetName?: string;
	readonly totalRevenueRub?: number;
	readonly cashInDrawerRub?: number;
	readonly cardSumRub?: number;
	readonly sbpSumRub?: number;
	readonly depositSumRub?: number;
	readonly doctorCommissionPct?: number;
	readonly estimatedDoctorPayoutRub?: number;
	readonly userRole?: string | undefined;
}

export const MobileShiftHeroCard: React.FC<MobileShiftHeroCardProps> = ({
	doctorName = "Д-р Смирнова Е.В.",
	doctorSpecialty = "Врач-стоматолог терапевт-ортопед",
	cabinetName = "Кабинет 1 (Основной)",
	totalRevenueRub = 42500,
	cashInDrawerRub = 15000,
	cardSumRub = 22500,
	sbpSumRub = 5000,
	depositSumRub = 0,
	doctorCommissionPct = 30,
	estimatedDoctorPayoutRub = 12750,
	userRole,
}) => {
	const isDoctor = userRole === "doctor";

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

		<div className="mobile-shift-revenue-block" data-testid="mobile-shift-revenue-block">
			<div className="mobile-shift-revenue-header">
				<span className="mobile-shift-revenue-label">Выручка за день</span>
				<span className="mobile-shift-revenue-total" data-testid="mobile-shift-total-revenue">
					{money(totalRevenueRub)}
				</span>
			</div>

			{!isDoctor && (
				<div className="mobile-shift-channels-grid">
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<Banknote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>Наличные</span>
						</span>
						<span className="mobile-shift-channel-sum">{money(cashInDrawerRub)}</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>POS карты</span>
						</span>
						<span className="mobile-shift-channel-sum">{money(cardSumRub)}</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>СБП QR</span>
						</span>
						<span className="mobile-shift-channel-sum">{money(sbpSumRub)}</span>
					</div>
					<div className="mobile-shift-channel-item">
						<span className="mobile-shift-channel-title">
							<Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							<span>Депозиты</span>
						</span>
						<span className="mobile-shift-channel-sum">{money(depositSumRub)}</span>
					</div>
				</div>
			)}

			<div className="mobile-shift-payout-strip">
				<span className="mobile-shift-payout-label">
					<Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					Начислено врачу ({doctorCommissionPct}%):
				</span>
				<span className="mobile-shift-payout-amount">{money(estimatedDoctorPayoutRub)}</span>
			</div>
		</div>
	</section>
	);
};
