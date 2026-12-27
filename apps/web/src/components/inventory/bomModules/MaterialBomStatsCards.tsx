import React from "react";
import type { MaterialBomStats } from "./materialBomTypes.js";

export interface MaterialBomStatsCardsProps {
	readonly stats: MaterialBomStats;
}

function formatPositionsLabel(count: number): string {
	const mod100 = Math.abs(count) % 100;
	const mod10 = mod100 % 10;
	if (mod100 >= 11 && mod100 <= 14) return `${count} позиций`;
	if (mod10 === 1) return `${count} позиция`;
	if (mod10 >= 2 && mod10 <= 4) return `${count} позиции`;
	return `${count} позиций`;
}

export function MaterialBomStatsCards({ stats }: MaterialBomStatsCardsProps) {
	const warehouseDeficit = stats.warehouseDeficitItemsCount ?? 0;
	const hasDeficit = stats.totalDeficitServices > 0 || warehouseDeficit > 0;
	const hasNoRules = stats.totalRules === 0;
	const deficitValue =
		stats.totalDeficitServices > 0
			? `${stats.totalDeficitServices} услуг`
			: warehouseDeficit > 0
				? formatPositionsLabel(warehouseDeficit)
				: hasNoRules
					? "Техкарты не настроены"
					: "В норме";
	const deficitDesc =
		stats.totalDeficitServices > 0
			? "Требуется пополнение запасов"
			: warehouseDeficit > 0
				? "На складе есть нехватка материалов"
				: hasNoRules
					? "Добавьте нормы расхода для контроля"
					: "Все материалы в наличии";

	return (
		<div className="material-boms-stats-row">
			<div className="material-boms-stat-card">
				<span className="material-boms-stat-label">Охвачено услуг</span>
				<span className="material-boms-stat-value">{stats.totalServices}</span>
				<span className="material-boms-stat-desc">с настроенными нормами расхода</span>
			</div>

			<div className="material-boms-stat-card">
				<span className="material-boms-stat-label">Всего активных норм</span>
				<span className="material-boms-stat-value">{stats.totalRules}</span>
				<span className="material-boms-stat-desc">привязок материалов</span>
			</div>

			<div className="material-boms-stat-card">
				<span className="material-boms-stat-label">Средняя себестоимость</span>
				<span className="material-boms-stat-value">{stats.avgCostFormatted}</span>
				<span className="material-boms-stat-desc">расходников на процедуру</span>
			</div>

			<div className="material-boms-stat-card">
				<span className="material-boms-stat-label">Дефицит на складе</span>
				<span
					className="material-boms-stat-value"
					style={{
						color: hasDeficit
							? "var(--bad-fg, #dc2626)"
							: hasNoRules
								? "var(--ink-muted, #64748b)"
								: "var(--ok-fg, #059669)",
					}}
				>
					{deficitValue}
				</span>
				<span className="material-boms-stat-desc">
					{deficitDesc}
				</span>
			</div>
		</div>
	);
}
