import React from "react";
import { Calendar, CreditCard, FileCheck, ShieldCheck } from "lucide-react";
import type { PatientCabinetSummary } from "../../patientCabinetEngine";
import { formatRubles } from "../../patientCabinetEngine";

export interface OverviewSummaryGridProps {
	readonly summary: PatientCabinetSummary;
}

function formatRuPlural(count: number, one: string, few: string, many: string): string {
	const abs = Math.abs(count);
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	if (mod10 === 1 && mod100 !== 11) return `${count} ${one}`;
	if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${few}`;
	return `${count} ${many}`;
}

export const OverviewSummaryGrid: React.FC<OverviewSummaryGridProps> = ({ summary }) => {
	const hasUnpaidAlert = (summary.unpaidInvoicesCount ?? 0) > 0;
	const hasConsentAlert = summary.pendingConsentsCount > 0;

	return (
		<div className="pc-card pc-summary-panel">
			<div className="pc-summary-grid">
				{!hasUnpaidAlert && (
					<div className="pc-metric-card">
						<div className="pc-metric-icon primary">
							<CreditCard size={18} />
						</div>
						<div className="pc-metric-content">
							<span className="pc-metric-label">К оплате</span>
							<span className="pc-metric-value dente-money">{formatRubles(summary.totalUnpaidAmountRub)}</span>
						</div>
					</div>
				)}

				<div className="pc-metric-card">
					<div className="pc-metric-icon primary">
						<Calendar size={18} />
					</div>
					<div className="pc-metric-content">
						<span className="pc-metric-label">Запланировано</span>
						<span className="pc-metric-value">
							{formatRuPlural(summary.upcomingAppointmentsCount ?? 0, "визит", "визита", "визитов")}
						</span>
					</div>
				</div>

				<div className="pc-metric-card">
					<div className="pc-metric-icon success">
						<ShieldCheck size={18} />
					</div>
					<div className="pc-metric-content">
						<span className="pc-metric-label">Гарантии</span>
						<span className="pc-metric-value">
							{formatRuPlural(summary.activeWarrantiesCount, "активная", "активных", "активных")}
						</span>
					</div>
				</div>

				{!hasConsentAlert && (
					<div className="pc-metric-card">
						<div className="pc-metric-icon warning">
							<FileCheck size={18} />
						</div>
						<div className="pc-metric-content">
							<span className="pc-metric-label">Согласия</span>
							<span className="pc-metric-value">Подписаны</span>
						</div>
					</div>
				)}
			</div>
		</div>
	);
};
