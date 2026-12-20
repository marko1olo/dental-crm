/**
 * MarketingDashboardHeader.tsx
 *
 * Layer 4: Компактный однострочный хедер дашборда маркетинга (Закон Хика):
 * - Заголовок и тихий индикатор телеметрии
 * - Сегментированный переключатель периода (7 дн, 30 дн, 90 дн, Все)
 * - Кнопка экспорта в CSV
 * - Кнопка создания новой промо-акции
 */

import React from "react";
import { Download, Megaphone, Plus } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DenteSegmented } from "../../components/ui/DenteSegmented";
import {
	FUNNEL_PERIOD_OPTIONS,
	type FunnelTimePeriod,
} from "../../components/leads/leadsFunnelEngine";

export interface MarketingDashboardHeaderProps {
	readonly embedded?: boolean;
	readonly period: FunnelTimePeriod;
	readonly onPeriodChange: (period: FunnelTimePeriod) => void;
	readonly onExportCsv: () => void;
	readonly onOpenNewPromoModal: () => void;
}

export function MarketingDashboardHeader({
	embedded = false,
	period,
	onPeriodChange,
	onExportCsv,
	onOpenNewPromoModal,
}: MarketingDashboardHeaderProps) {
	return (
		<header className="marketing-dashboard-header">
			<div className="marketing-dashboard-title-wrap">
				{!embedded && (
					<>
						<Megaphone size={20} className="text-[var(--primary)]" aria-hidden="true" />
						<h1 className="marketing-dashboard-title">
							Маркетинговая аналитика и воронка
						</h1>
					</>
				)}
				<div
					className="marketing-quiet-telemetry"
					title="Сквозной учет конверсий и расходов — Телеметрия активна"
				>
					<span className="marketing-telemetry-dot" />
					<span>Сквозной учёт конверсий и расходов</span>
				</div>
			</div>

			<div className="marketing-dashboard-controls">
				<DenteSegmented
					ariaLabel="Выбор периода аналитики"
					size="sm"
					className="marketing-period-segmented"
					value={period}
					onChange={onPeriodChange}
					options={FUNNEL_PERIOD_OPTIONS.map((opt) => ({
						value: opt.id,
						label: opt.label,
						shortLabel:
							opt.id === "month"
								? "30 дн."
								: opt.id === "quarter"
									? "90 дн."
									: opt.id === "all"
										? "Все"
										: opt.id === "week"
											? "7 дн."
											: opt.label,
						testId: `period-filter-${opt.id}`,
					}))}
				/>

				<DenteButton
					variant="secondary"
					size="md"
					className="marketing-header-csv-btn"
					onClick={onExportCsv}
					data-testid="marketing-export-csv-btn"
					title="Экспортировать сводку в Excel (CSV)"
					leftIcon={<Download className="w-4 h-4 shrink-0" />}
				>
					CSV
				</DenteButton>

				{!embedded && (
					<DenteButton
						variant="primary"
						size="md"
						className="marketing-header-promo-btn"
						onClick={onOpenNewPromoModal}
						data-testid="marketing-create-promo-btn"
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					>
						Новая акция
					</DenteButton>
				)}
			</div>
		</header>
	);
}
