/**
 * DoctorPayoutMobileWallet.tsx — Мобильный Apple Wallet кошелек сдельной оплаты врача.
 */

import React, { useId } from "react";
import { Calendar, FileSpreadsheet, RefreshCw, Wallet } from "lucide-react";
import "../../../styles/modules/mobile-doctor-payout.css";
import { DenteButton, DenteInput } from "../../ui";
import { formatMonthLabel } from "./dateUtils.js";
import { DoctorEarningsBreakdownCard } from "./DoctorEarningsBreakdownCard.js";
import { DoctorPayoutHistoryList } from "./DoctorPayoutHistoryList.js";
import { DoctorWalletBalanceHeader } from "./DoctorWalletBalanceHeader.js";
import type { DoctorPayoutMobileWalletProps } from "./types.js";
import { useDoctorPayoutWallet } from "./useDoctorPayoutWallet.js";

export function DoctorPayoutMobileWallet({
	report,
	month,
	onMonthChange,
	onRefresh,
	onOpenPayrollModal,
	isLoading,
	onRequestPayout,
}: DoctorPayoutMobileWalletProps) {
	const monthInputId = useId();
	const monthLabel = formatMonthLabel(month);
	const wallet = useDoctorPayoutWallet(report);

	if (!wallet.currentDoctor) {
		return (
			<div className="doctor-wallet-container">
				<header className="doctor-wallet-header">
					<div className="doctor-wallet-title-wrap">
						<h2 className="doctor-wallet-title">Выплаты врачам</h2>
						<span className="doctor-wallet-subtitle">Расчётный кошелёк сотрудника</span>
					</div>
					<label htmlFor={monthInputId} className="doctor-wallet-month-badge">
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

				<div className="doctor-wallet-empty">
					<div className="doctor-wallet-empty-icon">
						<Wallet size={24} />
					</div>
					<h3 className="doctor-wallet-empty-title">Нет начислений за выбранный месяц</h3>
					<p className="doctor-wallet-empty-sub">
						В периоде {monthLabel} отсутствуют закрытые приёмы или наряды лаборатории.
					</p>
					<DenteButton
						variant="primary"
						size="md"
						data-testid="doctor-wallet-primary-cta"
						onClick={onRefresh}
						clinicalAutonomy
						leftIcon={<RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />}
					>
						{isLoading ? "Обновление..." : "Обновить данные"}
					</DenteButton>
				</div>
			</div>
		);
	}

	return (
		<div className="doctor-wallet-container">
			<DoctorWalletBalanceHeader
				monthLabel={monthLabel}
				month={month}
				monthInputId={monthInputId}
				onMonthChange={onMonthChange}
				availableDoctors={wallet.availableDoctors}
				currentDoctor={wallet.currentDoctor}
				onSelectDoctor={wallet.setSelectedDoctorId}
				totalWithheld={wallet.totalWithheld}
				onRequestPayout={onRequestPayout}
			/>

			<DoctorEarningsBreakdownCard categoryCards={wallet.categoryCards} />

			<DoctorPayoutHistoryList
				shifts={wallet.shifts}
				activeShift={wallet.activeShift}
				onSelectShiftDate={wallet.setActiveShiftDate}
				currentDoctor={wallet.currentDoctor}
			/>

			<div className="doctor-wallet-bottom-bar">
				<DenteButton
					variant="primary"
					size="lg"
					onClick={() => wallet.currentDoctor && onOpenPayrollModal(wallet.currentDoctor)}
					clinicalAutonomy
					className="flex-1 whitespace-nowrap"
					aria-label="Открыть расчётную ведомость"
					leftIcon={<FileSpreadsheet className="w-4 h-4" />}
				>
					Расчёт выплат врачу
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="lg"
					onClick={onRefresh}
					clinicalAutonomy
					className="w-11 px-0 shrink-0"
					aria-label="Обновить расчёт выплат"
					title="Обновить"
					leftIcon={<RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />}
				/>
			</div>
		</div>
	);
}
