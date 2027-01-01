/**
 * WalletKpiLedger.tsx — 4-карточная сводка KPI сдельной оплаты и прозрачная формула.
 */

import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { Banknote, HelpCircle, Layers, Percent, Sparkles } from "lucide-react";
import { DenteMoney } from "../../ui";
import { pluralizeRu, type EarningsDataState } from "./types.js";

export interface WalletKpiLedgerProps {
	readonly data: EarningsDataState;
	readonly isReconciledConfirmed: boolean;
	readonly isSoloDoctor?: boolean | undefined;
}

export const WalletKpiLedger: React.FC<WalletKpiLedgerProps> = ({
	data,
	isReconciledConfirmed,
	isSoloDoctor = false,
}) => {
	const { summary, formulaExplanationRu } = data;
	const grossKop =
		summary.totalGrossRevenueKop ?? rublesToKopecks(summary.totalGrossRevenueRub);
	const labKop =
		summary.totalLabDeductionsKop ??
		rublesToKopecks(summary.totalLabDeductionsRub);
	const netBaseKop =
		summary.netBaseRevenueKop ?? rublesToKopecks(summary.netBaseRevenueRub);
	const earnedKop =
		summary.totalDoctorEarnedKop ?? rublesToKopecks(summary.totalDoctorEarnedRub);
	const unpaidOrdersCount = summary.unpaidOrdersCount ?? 0;
	const unpaidAmountKop =
		summary.unpaidAmountKop ?? rublesToKopecks(summary.unpaidAmountRub);
	const chairRentalKop = summary.chairRentalKop ?? 0;
	const priorDebtDeductedKop = summary.priorDebtDeductedKop ?? 0;
	const negativeCarryOverKop = summary.negativeCarryOverKop ?? 0;
	const netPayoutKop = summary.netPayoutToDoctorKop;
	const hasNetPayoutDiff =
		!isSoloDoctor &&
		typeof netPayoutKop === "number" &&
		Number.isFinite(netPayoutKop) &&
		netPayoutKop !== earnedKop;

	return (
		<>
			<div className="dpr-kpi-grid">
				<div className="dpr-kpi-card" data-testid="kpi-gross-card">
					<div className="dpr-kpi-label">
						<span>Выработка по прайсу</span>
						<Banknote size={14} className="dpr-kpi-icon-muted" />
					</div>
					<div className="dpr-kpi-value" data-testid="kpi-gross-value">
						<DenteMoney kopecks={grossKop} size="hero" align="left" />
					</div>
					<div className="dpr-kpi-hint">
						{summary.completedAppointmentsCount}{" "}
						{pluralizeRu(summary.completedAppointmentsCount, [
							"приём",
							"приёма",
							"приёмов",
						])}{" "}
						· {summary.totalServicesCount}{" "}
						{pluralizeRu(summary.totalServicesCount, [
							"услуга",
							"услуги",
							"услуг",
						])}
					</div>
				</div>

				<div className="dpr-kpi-card" data-testid="kpi-lab-card">
					<div className="dpr-kpi-label">
						<span>Вычет ЗТЛ лаборатории</span>
						<Layers size={14} className="dpr-kpi-icon-muted" />
					</div>
					<div className="dpr-kpi-value" data-testid="kpi-lab-value">
						<DenteMoney
							kopecks={-labKop}
							size="hero"
							align="left"
							emphasize={labKop > 0 ? "debt" : "default"}
						/>
					</div>
					<div className="dpr-kpi-hint">Прямые наряды лаборатории</div>
				</div>

				<div className="dpr-kpi-card" data-testid="kpi-netbase-card">
					<div className="dpr-kpi-label">
						<span>
							{isSoloDoctor ? "Выручка после ЗТЛ" : "Чистая база сделки"}
						</span>
						<Percent size={14} className="dpr-kpi-icon-muted" />
					</div>
					<div className="dpr-kpi-value" data-testid="kpi-netbase-value">
						<DenteMoney kopecks={netBaseKop} size="hero" align="left" />
					</div>
					{!isSoloDoctor ? (
						<div className="dpr-kpi-hint">
							{summary.totalServicesCount > 0
								? `Средняя ставка: ${summary.averageCommissionPercent}%`
								: summary.averageCommissionPercent > 0
									? `Ставка по профилю: ${summary.averageCommissionPercent}%`
									: "Ставка не назначена"}
						</div>
					) : (
						<div className="dpr-kpi-hint">После вычета нарядов и материалов</div>
					)}
				</div>

				<div className="dpr-kpi-card highlight" data-testid="kpi-earned-card">
					<div className="dpr-kpi-label">
						<span>
							{isSoloDoctor ? "Итог смены" : "Начислено к выплате"}
						</span>
						<Sparkles size={14} className="dpr-kpi-icon-accent" />
					</div>
					<div className="dpr-kpi-value" data-testid="kpi-earned-value">
						<DenteMoney
							kopecks={isSoloDoctor ? netBaseKop : earnedKop}
							size="hero"
							align="left"
							emphasize="positive"
						/>
					</div>
					<div className="dpr-kpi-hint flex items-center gap-1.5">
						<span className="dpr-status-dot-teal" />
						<span>
							{isSoloDoctor
								? summary.paymentReconciliationStatus === "fully_reconciled"
									? "Все визиты оплачены"
									: "Ожидает оплаты по кассе"
								: isReconciledConfirmed
									? "Сверено с кассой"
									: summary.paymentReconciliationStatus === "fully_reconciled"
										? "Все визиты оплачены"
										: "Ожидает закрытия смены"}
						</span>
					</div>
					{unpaidOrdersCount > 0 ? (
						<div
							className="dpr-kpi-hint text-[var(--warn-fg)] inline-flex items-center gap-1 flex-wrap"
							data-testid="kpi-unpaid-orders-hint"
						>
							<span>
								Не оплачено в кассе: {unpaidOrdersCount}{" "}
								{pluralizeRu(unpaidOrdersCount, ["услуга", "услуги", "услуг"])}
							</span>
							{unpaidAmountKop > 0 ? (
								<>
									<span aria-hidden="true">·</span>
									<DenteMoney
										kopecks={unpaidAmountKop}
										size="xs"
										align="left"
										emphasize="muted"
										className="text-[var(--warn-fg)]"
									/>
								</>
							) : null}
						</div>
					) : null}
					{!isSoloDoctor &&
					summary.payoutModel === "chair_rental" &&
					chairRentalKop > 0 ? (
						<div
							className="dpr-kpi-hint inline-flex items-center gap-1 flex-wrap"
							data-testid="kpi-chair-rental-hint"
						>
							<span>Аренда кресла:</span>
							<DenteMoney
								kopecks={-chairRentalKop}
								size="xs"
								align="left"
								emphasize="muted"
							/>
						</div>
					) : null}
					{!isSoloDoctor && priorDebtDeductedKop > 0 ? (
						<div className="dpr-kpi-hint text-[var(--bad-fg)] inline-flex items-center gap-1 flex-wrap">
							<span>Удержан долг прошлых смен:</span>
							<DenteMoney
								kopecks={-priorDebtDeductedKop}
								size="xs"
								align="left"
								emphasize="debt"
							/>
						</div>
					) : null}
					{!isSoloDoctor && negativeCarryOverKop > 0 ? (
						<div className="dpr-kpi-hint text-[var(--warn-fg)] inline-flex items-center gap-1 flex-wrap">
							<span>Перенос долга:</span>
							<DenteMoney
								kopecks={negativeCarryOverKop}
								size="xs"
								align="left"
								emphasize="muted"
								className="text-[var(--warn-fg)]"
							/>
						</div>
					) : null}
					{hasNetPayoutDiff ? (
						<div
							className="dpr-kpi-hint inline-flex items-center gap-1 flex-wrap font-semibold text-[var(--ink)]"
							data-testid="kpi-net-payout-hint"
						>
							<span>На руки:</span>
							<DenteMoney
								kopecks={netPayoutKop}
								size="xs"
								align="left"
								emphasize="positive"
							/>
						</div>
					) : null}
				</div>
			</div>

			{!isSoloDoctor && formulaExplanationRu ? (
				<div className="dpr-formula-strip" data-testid="dpr-formula-strip">
					<HelpCircle size={16} />
					<span>{formulaExplanationRu}</span>
				</div>
			) : null}
		</>
	);
};
