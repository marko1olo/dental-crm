import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { Calendar, Sparkles, User } from "lucide-react";
import { DenteButton, DenteInput, DenteMoney } from "../../ui";
import type { DoctorPayoutRow } from "./types.js";

export interface DoctorWalletBalanceHeaderProps {
	readonly monthLabel: string;
	readonly month: string;
	readonly monthInputId: string;
	readonly onMonthChange: (newMonth: string) => void;
	readonly availableDoctors: readonly DoctorPayoutRow[];
	readonly currentDoctor: DoctorPayoutRow;
	readonly onSelectDoctor: (doctorUserId: string) => void;
	readonly totalWithheld: number;
	readonly onRequestPayout?: ((doctor: DoctorPayoutRow, amountKopecks: number) => void) | undefined;
}

export function DoctorWalletBalanceHeader({
	monthLabel,
	month,
	monthInputId,
	onMonthChange,
	availableDoctors,
	currentDoctor,
	onSelectDoctor,
	totalWithheld,
	onRequestPayout,
}: DoctorWalletBalanceHeaderProps) {
	const payoutAmountRub = currentDoctor.payoutRub ?? currentDoctor.accruedRub ?? 0;

	return (
		<>
			<header className="doctor-wallet-header">
				<div className="doctor-wallet-title-wrap">
					<h2 className="doctor-wallet-title">Выплаты врачам</h2>
					<span className="doctor-wallet-subtitle">Отчет о доходах врача</span>
				</div>

				<label htmlFor={monthInputId} className="doctor-wallet-month-badge" title="Сменить зарплатный месяц">
					<Calendar size={16} />
					<span>{monthLabel}</span>
					<DenteInput
						id={monthInputId}
						type="month"
						className="doctor-wallet-month-input"
						value={month}
						onChange={(e) => onMonthChange(e.target.value)}
					/>
				</label>
			</header>

			{availableDoctors.length > 1 && (
				<nav className="doctor-wallet-chips-scroller" aria-label="Выбор врача">
					{availableDoctors.map((doc) => {
						const isSelected = doc.doctorUserId === currentDoctor.doctorUserId;
						return (
							<DenteButton
								key={doc.doctorUserId}
								variant={isSelected ? "primary" : "secondary"}
								size="sm"
								onClick={() => onSelectDoctor(doc.doctorUserId)}
								clinicalAutonomy
								leftIcon={<User className="w-3.5 h-3.5" />}
							>
								{doc.doctorName}
							</DenteButton>
						);
					})}
				</nav>
			)}

			<article className="doctor-wallet-card" aria-label="Карточка начислений врача">
				<div className="doctor-wallet-card-top">
					<span className="doctor-wallet-card-brand">Начисления врача</span>
					<span className="doctor-wallet-card-status">
						<Sparkles size={12} />
						<span>К выплате</span>
					</span>
				</div>

				<h3 className="doctor-wallet-card-doctor">{currentDoctor.doctorName}</h3>
				<p className="doctor-wallet-card-role">{currentDoctor.role}</p>

				<div className="doctor-wallet-card-center">
					<div className="doctor-wallet-card-amount">
						<DenteMoney kopecks={rublesToKopecks(payoutAmountRub)} size="hero" align="left" />
					</div>
					<div className="doctor-wallet-card-amount-sub">Начислено за {monthLabel}</div>
				</div>

				<div className="doctor-wallet-card-stats">
					<div className="doctor-wallet-card-stat">
						<span className="doctor-wallet-card-stat-label">Касса</span>
						<span className="doctor-wallet-card-stat-val">
							<DenteMoney kopecks={rublesToKopecks(currentDoctor.revenueRub)} size="sm" align="left" />
						</span>
					</div>

					<div className="doctor-wallet-card-stat">
						<span className="doctor-wallet-card-stat-label">Удержано</span>
						<span
							className={`doctor-wallet-card-stat-val ${
								totalWithheld > 0 ? "doctor-wallet-card-stat-val--danger" : ""
							}`}
						>
							{totalWithheld > 0 ? (
								<span className="inline-flex items-center gap-0.5">
									<span>−</span>
									<DenteMoney kopecks={rublesToKopecks(totalWithheld)} size="sm" emphasize="debt" align="left" />
								</span>
							) : (
								<DenteMoney kopecks={0} size="sm" align="left" />
							)}
						</span>
					</div>

					<div className="doctor-wallet-card-stat">
						<span className="doctor-wallet-card-stat-label">Ставка</span>
						<span className="doctor-wallet-card-stat-val">
							{currentDoctor.state === "rate_missing"
								? "Не задана"
								: currentDoctor.commissionPct !== null
									? `${currentDoctor.commissionPct}%`
									: "Аренда"}
						</span>
					</div>
				</div>

				{currentDoctor.state === "rate_missing" && (
					<div
						className="mt-2.5 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-xs text-[var(--ink)]"
						role="status"
					>
						Ставка процента не задана — укажите её в разделе «Настройки → Персонал», чтобы рассчитать выплату.
					</div>
				)}

				<div className="doctor-wallet-card-action pt-3 mt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
					<span className="text-xs text-[var(--ink-muted)] shrink-0">К выдаче через РКО</span>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => {
							if (onRequestPayout) {
								onRequestPayout(currentDoctor, rublesToKopecks(payoutAmountRub));
							}
						}}
						clinicalAutonomy
						data-testid="doctor-wallet-request-payout-btn"
						className="whitespace-nowrap shrink-0"
						leftIcon={<Sparkles className="w-4 h-4" />}
					>
						Запросить выплату
					</DenteButton>
				</div>
			</article>
		</>
	);
}
