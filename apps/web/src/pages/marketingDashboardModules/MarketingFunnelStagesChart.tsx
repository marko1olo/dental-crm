/**
 * MarketingFunnelStagesChart.tsx
 *
 * Layer 4: Секция 2 левой колонки дашборда:
 * Конверсионная воронка (CR) первичных пациентов по этапам
 * и соотношение самозаписи (онлайн/виджет) и ресепшена (телефон/АТС).
 */

import React, { useMemo } from "react";
import { BarChart3, ChevronRight, Globe, RotateCcw, Users } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DenteFunnelChart, type FunnelStageItem } from "../../components/ui/charts";
import type { MarketingFunnelStagesChartProps } from "./marketingDashboardTypes";

export function MarketingFunnelStagesChart({
	stages,
	intakeSplit,
	onOpenDetailedAudit,
	selectedChannelLabel,
	onResetChannelFilter,
}: MarketingFunnelStagesChartProps) {
	// Каноническая воронка клиники (Мандат 8n, 8x): Лид -> Запись -> Визит -> План -> Оплата
	const canonicalKeys = new Set(["new", "consult_booked", "showed_up", "treatment_plan_accepted", "paid"]);
	const displayStages = stages.filter((st) => canonicalKeys.has(st.key));
	const effectiveStages = displayStages.length >= 4 ? displayStages : stages.slice(0, 5);

	const funnelItems = useMemo<readonly FunnelStageItem[]>(
		() =>
			effectiveStages.map((st) => ({
				key: st.key,
				label: st.label,
				count: st.count,
			})),
		[effectiveStages],
	);

	return (
		<div className="marketing-section-card" data-testid="marketing-funnel-section">
			<div className="marketing-section-card-header">
				<h2 className="marketing-section-title">
					<BarChart3 size={16} className="text-[var(--primary)]" />
					<span>
						{selectedChannelLabel
							? `Воронка канала: ${selectedChannelLabel}`
							: "Конверсионная воронка (CR)"}
					</span>
				</h2>
				<div className="flex items-center gap-1.5">
					{selectedChannelLabel && onResetChannelFilter && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onResetChannelFilter}
							leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
						>
							Все каналы
						</DenteButton>
					)}
					<DenteButton
						variant="ghost"
						size="sm"
						className="marketing-modal-link text-[var(--primary)]"
						onClick={onOpenDetailedAudit}
						data-testid="open-funnel-modal-link"
						rightIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" />}
					>
						Подробный аудит
					</DenteButton>
				</div>
			</div>

			<DenteFunnelChart
				stages={funnelItems}
				ariaLabel="Конверсионная воронка первичных пациентов"
			/>

			{/* Intake Split: Self-booking vs Telephony */}
			<div className="marketing-intake-split" data-testid="marketing-intake-split">
				<div className="marketing-intake-col">
					<Globe size={15} className="text-[var(--primary)]" />
					<span>Самозапись (виджет/карты): <strong>{intakeSplit.onlinePercent}%</strong></span>
				</div>
				<div className="marketing-intake-col">
					<Users size={15} className="text-[var(--muted)]" />
					<span>Ресепшен (АТС/звонки): <strong>{intakeSplit.adminPercent}%</strong></span>
				</div>
			</div>
		</div>
	);
}
