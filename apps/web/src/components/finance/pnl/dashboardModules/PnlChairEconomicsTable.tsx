import type React from "react";
import { rublesToKopecks, type ChairEconomicsSummary } from "@dental/shared";
import { DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";

export interface PnlChairEconomicsTableProps {
	readonly chairEconomics: ChairEconomicsSummary;
}

type ChairItem = ChairEconomicsSummary["chairs"][number];

const CHAIR_COLUMNS: readonly DenteVirtualColumn<ChairItem>[] = [
	{
		key: "chair",
		header: "Установка и кабинет",
		widthClass: "min-w-[180px]",
		render: (chair) => (
			<span className="font-semibold text-[var(--ink)]">
				{chair.chairName} {chair.roomName ? `(${chair.roomName})` : ""}
			</span>
		),
	},
	{
		key: "operatingHours",
		header: "Часы фонда",
		align: "center",
		render: (chair) => <span className="font-mono">{chair.operatingHours} ч</span>,
	},
	{
		key: "occupiedHours",
		header: "Часы приёма",
		align: "center",
		render: (chair) => <span className="font-mono">{chair.occupiedHours} ч</span>,
	},
	{
		key: "occupancyRatePct",
		header: "Загрузка (%)",
		align: "center",
		render: (chair) => <span className="font-mono font-semibold">{chair.occupancyRatePct}%</span>,
	},
	{
		key: "revenueRub",
		header: "Выручка",
		align: "right",
		render: (chair) => <DenteMoney kopecks={rublesToKopecks(chair.revenueRub)} size="xs" />,
	},
	{
		key: "costRub",
		header: "Расход",
		align: "right",
		render: (chair) => <DenteMoney kopecks={rublesToKopecks(chair.costRub)} size="xs" emphasize="muted" />,
	},
	{
		key: "profitRub",
		header: "Прибыль",
		align: "right",
		render: (chair) => (
			<DenteMoney
				kopecks={rublesToKopecks(chair.profitRub)}
				size="xs"
				emphasize={chair.profitRub >= 0 ? "positive" : "debt"}
			/>
		),
	},
];

export const PnlChairEconomicsTable: React.FC<PnlChairEconomicsTableProps> = ({ chairEconomics }) => {
	if (chairEconomics.chairs.length === 0) return null;

	return (
		<div className="pnl-table-wrapper">
			<DenteVirtualTable
				rows={chairEconomics.chairs}
				columns={CHAIR_COLUMNS}
				getRowKey={(chair) => chair.chairId}
				rowHeightPx={46}
				containerHeightPx={320}
				ariaLabel="Экономика установок и кабинетов"
				renderMobileCard={(chair) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs">
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold text-[var(--ink)]">{chair.chairName}</span>
							<DenteMoney
								kopecks={rublesToKopecks(chair.profitRub)}
								size="sm"
								emphasize={chair.profitRub >= 0 ? "positive" : "debt"}
							/>
						</div>
						<div className="flex items-center justify-between text-[var(--muted)]">
							<span>Загрузка: {chair.occupancyRatePct}% ({chair.occupiedHours}/{chair.operatingHours} ч)</span>
							<DenteMoney kopecks={rublesToKopecks(chair.revenueRub)} size="xs" />
						</div>
					</div>
				)}
			/>
		</div>
	);
};
