import React from "react";
import { ShieldCheck, CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { SanpinRegisterSummary } from "../sanpinConsolidatedExportHelpers";

export interface SanpinHeaderTitleKpiProps {
	readonly summary: SanpinRegisterSummary | null;
	readonly onToggleExpandedKpi: () => void;
}

export const SanpinHeaderTitleKpi: React.FC<SanpinHeaderTitleKpiProps> = ({
	summary,
	onToggleExpandedKpi,
}) => {
	const akToday = summary?.sterilization?.passedToday ?? 0;
	const totalCyclesToday = summary?.sterilization?.totalCyclesToday ?? 0;
	const activeAutoclaves = summary?.sterilization?.fleet?.activeEquipments ?? summary?.sterilization?.activeDevices ?? 0;
	// Честный статус: при нулевых записях не пишем «Норма»; не заявляем «100%» без фактических замеров.
	const complianceLabel = totalCyclesToday === 0 ? "Журналы за сегодня не заполнялись" : `Циклов сегодня: ${akToday} из ${totalCyclesToday}`;

	return (
		<div className="sanpin-title-block">
			<h1 className="sanpin-main-title">
				<ShieldCheck size={18} className="text-[var(--primary-text)] shrink-0" />
				<span className="hidden sm:inline">Журнал автоклавирования</span>
				<span className="sm:hidden">Автоклав</span>
			</h1>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggleExpandedKpi}
				leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				className="sanpin-kpi-summary-chip max-md:min-h-[44px]"
				title="Сводка контроля стерильности за смену (нажмите для деталей)"
				data-testid="sanpin-kpi-consolidated-chip"
			>
				<span className={totalCyclesToday === 0 ? "" : "sanpin-kpi-status-ok"}>
					<span className="hidden sm:inline">{complianceLabel}</span>
					<span className="inline sm:hidden">{totalCyclesToday === 0 ? "Нет записей" : `Циклов: ${akToday}`}</span>
				</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-sep">{" · "}</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-metric">
					Автоклавов {activeAutoclaves}
				</span>
			</DenteButton>
		</div>
	);
};
