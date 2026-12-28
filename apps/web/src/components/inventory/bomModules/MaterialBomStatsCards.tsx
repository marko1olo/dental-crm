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
			? "нужно пополнить запасы"
			: warehouseDeficit > 0
				? "не хватает материалов на складе"
				: hasNoRules
					? "добавьте нормы расхода для контроля"
					: "все материалы в наличии";

	const deficitToneClass = hasDeficit
		? "text-[var(--bad-fg)]"
		: hasNoRules
			? "text-[var(--ink-muted)]"
			: "text-[var(--ok-fg)]";

	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3 flex flex-col gap-1 min-w-0">
				<span className="text-xs font-medium text-[var(--ink-muted)]">Охвачено услуг</span>
				<span className="dente-money text-xl font-bold font-sans tabular-nums text-[var(--ink)] text-start">
					{stats.totalServices}
				</span>
				<span className="text-xs text-[var(--ink-muted)] leading-snug">
					с настроенными нормами расхода
				</span>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3 flex flex-col gap-1 min-w-0">
				<span className="text-xs font-medium text-[var(--ink-muted)]">Всего активных норм</span>
				<span className="dente-money text-xl font-bold font-sans tabular-nums text-[var(--ink)] text-start">
					{stats.totalRules}
				</span>
				<span className="text-xs text-[var(--ink-muted)] leading-snug">
					привязок материалов
				</span>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3 flex flex-col gap-1 min-w-0">
				<span className="text-xs font-medium text-[var(--ink-muted)]">Средняя себестоимость</span>
				<span className="dente-money text-xl font-bold font-sans tabular-nums text-[var(--ink)] text-start">
					{stats.avgCostFormatted}
				</span>
				<span className="text-xs text-[var(--ink-muted)] leading-snug">
					расходников на процедуру
				</span>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3 flex flex-col gap-1 min-w-0">
				<span className="text-xs font-medium text-[var(--ink-muted)]">Дефицит на складе</span>
				<span
					className={`dente-money text-xl font-bold font-sans tabular-nums text-start ${deficitToneClass}`}
				>
					{deficitValue}
				</span>
				<span className="text-xs text-[var(--ink-muted)] leading-snug">
					{deficitDesc}
				</span>
			</div>
		</div>
	);
}
