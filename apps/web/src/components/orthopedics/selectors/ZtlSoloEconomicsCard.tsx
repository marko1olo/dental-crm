import React from "react";
import { DollarSign, Calendar } from "lucide-react";
import { formatKopecksToRub } from "@dental/shared";

export interface ZtlSoloEconomicsCardProps {
	readonly grossPriceKopecks?: bigint | undefined;
	readonly ztlCostKopecks?: bigint | undefined;
	readonly materialsCostKopecks?: bigint | undefined;
	readonly netMarginKopecks?: bigint | undefined;
	readonly marginPercent: number;
	readonly dueDate?: string | undefined;
}

export function ZtlSoloEconomicsCard({
	grossPriceKopecks = 2_400_000n,
	ztlCostKopecks = 750_000n,
	materialsCostKopecks = 120_000n,
	netMarginKopecks = 1_530_000n,
	marginPercent,
	dueDate,
}: ZtlSoloEconomicsCardProps) {
	const effectiveGrossKopecks = grossPriceKopecks;
	const effectiveZtlKopecks = ztlCostKopecks;
	const effectiveMaterialsKopecks = materialsCostKopecks;
	const effectiveNetMarginKopecks = netMarginKopecks;

	return (
		<div className="mb-2.5 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] min-w-0 overflow-hidden" data-testid="solo-economics-section">
			<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<DollarSign size={15} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] truncate">
						Экономика наряда и маржинальность:
					</span>
				</div>
				{dueDate && (
					<div className="flex items-center gap-1 text-[11px] font-medium text-[var(--ink-muted)] shrink-0">
						<Calendar size={13} className="text-[var(--primary-text)] shrink-0" />
						<span>Готовность ЗТЛ: <strong className="font-mono text-[var(--ink)]">{dueDate}</strong></span>
					</div>
				)}
			</div>
			<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
				<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-col justify-between min-h-[46px] min-w-0 overflow-hidden">
					<span className="text-[10px] text-[var(--ink-muted)] truncate min-w-0">Пациент (выручка)</span>
					<span className="dente-money text-xs font-bold text-[var(--ink)] font-sans tabular-nums truncate min-w-0">
						{formatKopecksToRub(effectiveGrossKopecks)}
					</span>
				</div>
				<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-col justify-between min-h-[46px] min-w-0 overflow-hidden">
					<span className="text-[10px] text-[var(--ink-muted)] truncate min-w-0">Лаборатория (ЗТЛ)</span>
					<span className="dente-money text-xs font-bold text-[var(--ink)] font-sans tabular-nums truncate min-w-0">
						- {formatKopecksToRub(effectiveZtlKopecks)}
					</span>
				</div>
				<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-col justify-between min-h-[46px] min-w-0 overflow-hidden">
					<span className="text-[10px] text-[var(--ink-muted)] truncate min-w-0">Расходные материалы</span>
					<span className="dente-money text-xs font-bold text-[var(--ink-muted)] font-sans tabular-nums truncate min-w-0">
						- {formatKopecksToRub(effectiveMaterialsKopecks)}
					</span>
				</div>
				<div className="p-2 rounded-lg bg-[var(--teal-surface)] border border-[var(--teal-border)] flex flex-col justify-between min-h-[46px] min-w-0 overflow-hidden">
					<div className="flex items-center justify-between min-w-0">
						<span className="text-[10px] font-bold text-[var(--primary-text)] truncate min-w-0">Чистая маржа</span>
						<span className="text-[10px] font-bold font-mono px-1 py-0.2 rounded bg-[var(--teal-soft)] text-[var(--primary-text)] shrink-0">
							{marginPercent}%
						</span>
					</div>
					<span className="dente-money text-xs font-bold text-[var(--primary-text)] font-sans tabular-nums truncate min-w-0">
						+{formatKopecksToRub(effectiveNetMarginKopecks)}
					</span>
				</div>
			</div>
		</div>
	);
}
