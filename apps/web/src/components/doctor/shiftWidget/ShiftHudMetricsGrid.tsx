/**
 * ShiftHudMetricsGrid.tsx — Сетка 4-шаговых метрик сдельной оплаты за смену.
 */

import React from "react";
import type { ChairsideShiftEarningsSummary } from "@dental/shared";
import { DenteMoney } from "../../ui";

export interface ShiftHudMetricsGridProps {
	readonly summary: ChairsideShiftEarningsSummary;
}

export const ShiftHudMetricsGrid: React.FC<ShiftHudMetricsGridProps> = ({
	summary,
}) => {
	return (
		<div
			className="doctor-shift-hud-grid-metrics"
			data-testid="hud-metrics-grid"
		>
			<div className="doctor-shift-hud-metric-card">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Выполнено услуг
				</span>
				<DenteMoney
					kopecks={summary.grossRevenueKop}
					size="xs"
					align="left"
					className="font-semibold"
				/>
			</div>

			<div className="doctor-shift-hud-metric-card">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Вычет ЗТЛ
				</span>
				<DenteMoney
					kopecks={-summary.labCostKop}
					size="xs"
					align="left"
					emphasize={summary.labCostKop > 0 ? "debt" : "default"}
					className="font-semibold"
				/>
			</div>

			<div className="doctor-shift-hud-metric-card">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Прямые материалы
				</span>
				<DenteMoney
					kopecks={-summary.materialsCostKop}
					size="xs"
					align="left"
					emphasize={summary.materialsCostKop > 0 ? "debt" : "default"}
					className="font-semibold"
				/>
			</div>

			<div className="doctor-shift-hud-metric-card">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Чистая база
				</span>
				<DenteMoney
					kopecks={summary.netBaseRevenueKop}
					size="xs"
					align="left"
					emphasize="positive"
					className="font-semibold"
				/>
			</div>
		</div>
	);
};
