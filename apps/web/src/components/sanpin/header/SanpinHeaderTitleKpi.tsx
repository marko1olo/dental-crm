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
	const tempChecksToday = summary?.temperature?.totalChecksToday ?? 0;
	const hasTempDeviations = (summary?.temperature?.deviationsToday ?? 0) > 0;
	const psoToday = summary?.pso?.approvedToday ?? 0;
	const akToday = summary?.sterilization?.passedToday ?? 0;
	// Честный статус: при нулевых записях за сегодня нет оснований писать «Норма 100%» или «T° Норма».
	const complianceLabel = psoToday === 0 && akToday === 0 ? "Журналы за сегодня не заполнялись" : "Норма 100%";
	const tempStatusClass = hasTempDeviations
		? "sanpin-kpi-status-bad"
		: tempChecksToday > 0
			? "sanpin-kpi-status-ok"
			: "text-[var(--ink-muted)]";
	const tempStatusLabel = hasTempDeviations
		? `${summary?.temperature?.deviationsToday ?? 0} откл.`
		: tempChecksToday > 0
			? "Норма"
			: "Нет замеров";

	return (
		<div className="sanpin-title-block">
			<h1 className="sanpin-main-title">
				<ShieldCheck size={18} className="text-[var(--primary)] shrink-0" />
				<span className="hidden sm:inline">Журнал стерилизации и автоклава</span>
				<span className="sm:hidden">Стерилизация</span>
			</h1>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggleExpandedKpi}
				leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)]" />}
				className="sanpin-kpi-summary-chip max-md:min-h-[44px]"
				title="Сводка контроля стерильности за смену (нажмите для деталей)"
				data-testid="sanpin-kpi-consolidated-chip"
			>
				<span className={psoToday === 0 && akToday === 0 ? "" : "sanpin-kpi-status-ok"}>
					<span className="hidden sm:inline">{complianceLabel}</span>
					<span className="inline sm:hidden">{psoToday === 0 && akToday === 0 ? "Нет записей" : "Норма"}</span>
				</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-sep">{" · "}</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-metric">
					Очистка {psoToday}
				</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-sep">{" · "}</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-metric">
					АК {akToday}
				</span>
				<span className="sanpin-kpi-desktop-detail sanpin-kpi-sep">{" · "}</span>
				<span className={`sanpin-kpi-desktop-detail ${tempStatusClass}`}>
					T° {tempStatusLabel}
				</span>
			</DenteButton>
		</div>
	);
};
