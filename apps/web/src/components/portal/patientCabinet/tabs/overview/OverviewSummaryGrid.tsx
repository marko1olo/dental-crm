import React from "react";
import { Calendar, CreditCard, FileCheck, ShieldCheck } from "lucide-react";
import type { PatientCabinetSummary } from "../../patientCabinetEngine";
import { formatRubles } from "../../patientCabinetEngine";

export interface OverviewSummaryGridProps {
	readonly summary: PatientCabinetSummary;
}

export const OverviewSummaryGrid: React.FC<OverviewSummaryGridProps> = ({ summary }) => {
	return (
		<div className="pc-card pc-summary-panel">
			<div className="pc-summary-grid">
				<div className="pc-metric-card">
					<div className="pc-metric-icon primary">
						<CreditCard size={18} />
					</div>
					<div className="pc-metric-content">
						<span className="pc-metric-label">К оплате</span>
						<span className="pc-metric-value dente-money">{formatRubles(summary.totalUnpaidAmountRub)}</span>
					</div>
				</div>

				<div className="pc-metric-card">
					<div className="pc-metric-icon primary">
						<Calendar size={18} />
					</div>
					<div className="pc-metric-content">
						<span className="pc-metric-label">Запланировано</span>
						<span className="pc-metric-value">{summary.upcomingAppointmentsCount ?? 0} визита</span>
					</div>
				</div>

				<div className="pc-metric-card">
					<div className="pc-metric-icon success">
						<ShieldCheck size={18} />
					</div>
					<div className="pc-metric-content">
						<span className="pc-metric-label">Гарантии</span>
						<span className="pc-metric-value">{summary.activeWarrantiesCount} активных</span>
					</div>
				</div>

				<div className="pc-metric-card">
					<div className="pc-metric-icon warning">
						<FileCheck size={18} />
					</div>
					<div className="pc-metric-content">
						<span className="pc-metric-label">Согласия</span>
						<span className="pc-metric-value">
							{summary.pendingConsentsCount > 0 ? `Ожидают: ${summary.pendingConsentsCount}` : "Подписаны"}
						</span>
					</div>
				</div>
			</div>
		</div>
	);
};
