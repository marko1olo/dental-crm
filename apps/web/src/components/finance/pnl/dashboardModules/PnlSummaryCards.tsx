import type React from "react";
import { type ManagerialPnlReport, rublesToKopecks } from "@dental/shared";
import { countLabel } from "../../../../lib/russianPlural";
import { DenteMoney } from "../../../ui";
import { formatPnlPercentOrDash } from "./pnlRevenueModel";

export interface PnlSummaryCardsProps {
	readonly report: ManagerialPnlReport;
}

export const PnlSummaryCards: React.FC<PnlSummaryCardsProps> = ({ report }) => {
	const totalServicesCount = report.departmentRevenue.reduce(
		(acc, item) => acc + item.servicesCount,
		0,
	);

	return (
		<div className="pnl-kpi-grid">
			<div className="pnl-kpi-card">
				<span className="pnl-kpi-label">Валовая выручка</span>
				<span className="pnl-kpi-val revenue">
					<DenteMoney kopecks={rublesToKopecks(report.grossRevenueRub)} size="md" align="left" className="!text-[19px] !font-extrabold !text-[var(--primary-text)]" />
				</span>
				<span className="pnl-kpi-sub">{countLabel(totalServicesCount, "услуга", "услуги", "услуг")}</span>
			</div>

			<div className="pnl-kpi-card">
				<span className="pnl-kpi-label">Себестоимость лечения</span>
				<span className="pnl-kpi-val cogs">
					<DenteMoney kopecks={rublesToKopecks(report.totalCogsRub)} size="md" align="left" emphasize="debt" className="!text-[19px] !font-extrabold" />
				</span>
				<span className="pnl-kpi-sub inline-flex items-center gap-1">
					<span>ЗТЛ:</span>
					<DenteMoney kopecks={rublesToKopecks(report.directLabCostRub)} size="xs" align="left" emphasize="muted" />
				</span>
			</div>

			<div className="pnl-kpi-card">
				<span className="pnl-kpi-label">Валовая прибыль</span>
				<span className="pnl-kpi-val profit">
					<DenteMoney kopecks={rublesToKopecks(report.grossProfitRub)} size="md" align="left" emphasize="positive" className="!text-[19px] !font-extrabold" />
				</span>
				<span className="pnl-kpi-sub">Маржинальность: {formatPnlPercentOrDash(report.grossMarginPct)}</span>
			</div>

			<div className="pnl-kpi-card">
				<span className="pnl-kpi-label">Операционные расходы</span>
				<span className="pnl-kpi-val">
					<DenteMoney kopecks={rublesToKopecks(report.totalOpexRub)} size="md" align="left" className="!text-[19px] !font-extrabold" />
				</span>
				<span className="pnl-kpi-sub">Аренда, маркетинг, связь</span>
			</div>

			<div className="pnl-kpi-card">
				<span className="pnl-kpi-label">Операционная прибыль</span>
				<span className="pnl-kpi-val ebitda">
					<DenteMoney kopecks={rublesToKopecks(report.ebitdaRub)} size="md" align="left" className="!text-[19px] !font-extrabold !text-[var(--info-fg)]" />
				</span>
				<span className="pnl-kpi-sub">Рентабельность: {formatPnlPercentOrDash(report.ebitdaMarginPct)}</span>
			</div>

			<div className="pnl-kpi-card">
				<span className="pnl-kpi-label">Чистая прибыль</span>
				<span className={`pnl-kpi-val ${report.isProfitable ? "profit" : "loss"}`}>
					<DenteMoney
						kopecks={rublesToKopecks(report.netProfitRub)}
						size="md"
						align="left"
						emphasize={report.isProfitable ? "positive" : "debt"}
						className="!text-[19px] !font-extrabold"
					/>
				</span>
				<span className="pnl-kpi-sub">Рентабельность: {formatPnlPercentOrDash(report.netMarginPct)}</span>
			</div>
		</div>
	);
};
