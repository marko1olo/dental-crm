/**
 * apps/web/src/components/analytics/studio/ExecutiveAnalyticsKpiGrid.tsx
 *
 * Сетка ключевых показателей эффективности клиники (KPI)
 * (Мандат 8n: Малая клиника 1–3 кресла, честная касса, загрузка кресел, Recall >= 70%).
 * (Мандат 8e: Автономия врача, отсутствие искусственных ограничений).
 */

import React from "react";
import type { ClinicAnalyticsSSOT } from "../analyticsCatalogData";

export interface ExecutiveAnalyticsKpiGridProps {
	readonly data: ClinicAnalyticsSSOT;
}

const RU_PCT_FORMATTER = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

export function formatRuPercent(value: number): string {
	return `${RU_PCT_FORMATTER.format(Number.isFinite(value) ? value : 0)}%`;
}

export const ExecutiveAnalyticsKpiGrid: React.FC<ExecutiveAnalyticsKpiGridProps> = ({ data }) => {
	const hasChairOccupancy =
		data.chairOccupancyPercent !== null && data.chairOccupancyStatus !== null;
	const chairBadgeClass =
		!hasChairOccupancy
			? "text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]"
			: data.chairOccupancyStatus === "optimal"
				? "studio-badge-norm-optimal"
				: data.chairOccupancyStatus === "high"
					? "studio-badge-norm-overload"
					: "studio-badge-norm-reserve";

	const chairBadgeLabel =
		!hasChairOccupancy
			? data.totalChairsCount === 0
				? "Нет кресел"
				: "—"
			: data.chairOccupancyStatus === "optimal"
				? "Норма 65–85%"
				: data.chairOccupancyStatus === "high"
					? "Высокая"
					: "Резерв";

	const rebookingBadgeClass =
		data.rebookingRatePercent <= 0
			? "bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]"
			: data.rebookingStatus === "healthy"
				? "studio-badge-norm-optimal"
				: data.rebookingStatus === "warning"
					? "studio-badge-norm-reserve"
					: "studio-badge-norm-overload";

	return (
		<section
			className="grid grid-cols-1 md:grid-cols-3 gap-3"
			aria-label="Ключевые показатели эффективности"
		>
			{/* KPI 1: Выручка клиники (36px bold, крупная сумма, касса) */}
			<article className="studio-kpi-card" data-testid="kpi-card-revenue">
				<div>
					<div className="flex items-center justify-between gap-2 mb-1.5">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Выручка кассы
						</span>
						<span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[var(--teal-surface)] text-[var(--primary-text)]">
							{data.periodLabel}
						</span>
					</div>
					<div className="studio-kpi-value mb-2">
						{data.revenueFormatted}
					</div>
				</div>
				<div className="pt-2 border-t border-[var(--line)] flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Карт: {data.paymentBreakdown.methods.find((m) => m.id === "card")?.formatted ?? "0 ₽"}</span>
					<span>Нал: {data.paymentBreakdown.methods.find((m) => m.id === "cash")?.formatted ?? "0 ₽"}</span>
				</div>
			</article>

			{/* KPI 2: Загрузка кресел (стоматологическая норма 65–85%) */}
			<article className="studio-kpi-card" data-testid="kpi-card-chairs">
				<div>
					<div className="flex items-center justify-between gap-2 mb-1.5">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							{data.totalChairsCount > 0
								? `Загрузка кресел (${data.totalChairsCount} шт)`
								: "Загрузка кресел"}
						</span>
						<span className={chairBadgeClass}>
							{chairBadgeLabel}
						</span>
					</div>
					<div className="studio-kpi-value mb-2">
						{data.chairOccupancyPercent !== null ? formatRuPercent(data.chairOccupancyPercent) : "—"}
					</div>
				</div>
				<div>
					<div className="w-full h-2 rounded-full bg-[var(--line)] overflow-hidden">
						<div
							className="h-full rounded-full bg-[var(--primary)] transition-all duration-300"
							style={{
								width:
									hasChairOccupancy && data.chairOccupancyPercent !== null
										? `${Math.min(100, Math.max(0, data.chairOccupancyPercent))}%`
										: "0%",
							}}
						/>
					</div>
					<div className="flex justify-between items-center text-[11px] text-[var(--ink-muted)] mt-1.5">
						<span>Занято: {Math.round(data.occupiedMinutes / 60)} ч</span>
						<span>Смена: {Math.round(data.availableMinutes / 60)} ч</span>
					</div>
				</div>
			</article>

			{/* KPI 3: Средний чек и Повторная явка (Recall >= 70%) */}
			<article className="studio-kpi-card" data-testid="kpi-card-average-check">
				<div>
					<div className="flex items-center justify-between gap-2 mb-1.5">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Средний чек и явка
						</span>
						<span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${rebookingBadgeClass}`}>
							{data.rebookingStatus === "healthy"
								? `✓ Возврат ${formatRuPercent(data.rebookingRatePercent)}`
								: `Возврат ${formatRuPercent(data.rebookingRatePercent)}`}
						</span>
					</div>
					<div className="studio-kpi-value mb-2">
						{data.averageCheckFormatted}
					</div>
				</div>
				<div className="pt-2 border-t border-[var(--line)] flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Приёмов: {data.completedVisitsCount}</span>
					<span>Неявки: {data.noShowVisitsCount}</span>
				</div>
			</article>
		</section>
	);
};
