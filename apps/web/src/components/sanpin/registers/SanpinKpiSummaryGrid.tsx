import React from "react";
import type { SanpinRegisterTab } from "../sanpinNavigationConfig";
import type { SanpinRegisterSummary } from "../sanpinConsolidatedExportHelpers";

export interface SanpinKpiSummaryGridProps {
	readonly summary: SanpinRegisterSummary | null;
	readonly activeTab: SanpinRegisterTab;
	readonly onSelectTab: (tabId: SanpinRegisterTab) => void;
}

export const SanpinKpiSummaryGrid: React.FC<SanpinKpiSummaryGridProps> = ({
	summary,
	activeTab,
	onSelectTab,
}) => {
	if (!summary) return null;

	return (
		<div className="sanpin-kpi-grid">
			<div
				className={`sanpin-kpi-card sanpin-kpi-card--interactive ${activeTab === "autoclave" ? "active-kpi" : ""}`}
				onClick={() => onSelectTab("autoclave")}
			>
				<span className="sanpin-kpi-label">Журнал автоклавирования</span>
				<span className="sanpin-kpi-value">{summary.sterilization?.totalCyclesToday ?? 0} циклов</span>
				<span className="sanpin-kpi-subtext sanpin-kpi-subtext--ok">
					Успешно: {summary.sterilization?.passedToday ?? 0} из {summary.sterilization?.totalCyclesToday ?? 0}
				</span>
			</div>

			<div
				className={`sanpin-kpi-card sanpin-kpi-card--interactive ${activeTab === "sterilizers" ? "active-kpi" : ""}`}
				onClick={() => onSelectTab("sterilizers")}
			>
				<span className="sanpin-kpi-label">Оборудование</span>
				<span className="sanpin-kpi-value">{summary.sterilization?.fleet?.activeEquipments ?? summary.sterilization?.activeDevices ?? 0} аппаратов</span>
				<span className="sanpin-kpi-subtext sanpin-kpi-subtext--ok">
					Автоклавы клиники
				</span>
			</div>
		</div>
	);
};

export default SanpinKpiSummaryGrid;
