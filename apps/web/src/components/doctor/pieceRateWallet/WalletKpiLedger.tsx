/**
 * WalletKpiLedger.tsx — 4-карточная сводка KPI сдельной оплаты и прозрачная формула.
 */

import React from "react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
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
					{!isSoloDoctor && (summary.priorDebtDeductedKop ?? 0) > 0 ? (
						<div className="dpr-kpi-hint text-[var(--bad-fg)]">
							Удержан долг прошлых смен: −
							{formatKopecksToRub(summary.priorDebtDeductedKop ?? 0)}
						</div>
					) : null}
					{!isSoloDoctor && (summary.negativeCarryOverKop ?? 0) > 0 ? (
						<div className="dpr-kpi-hint text-[var(--warn-fg)]">
							Перенос долга:{" "}
							{formatKopecksToRub(summary.negativeCarryOverKop ?? 0)}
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
