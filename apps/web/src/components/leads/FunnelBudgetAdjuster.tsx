/**
 * DENTE Dental CRM — Funnel Budget Adjuster Component
 * Inline editor for marketing channels advertising spends (CAC / ROMI calculation).
 * Mandate 8b (<= 120 lines). Clean Apple HIG tokens.
 */

import React from "react";
import { RotateCcw } from "lucide-react";
import { MARKETING_CHANNELS } from "./funnelTypes/marketingChannelData";
import type {
	CanonicalMarketingChannelKey,
	ChannelSpendMap,
} from "./leadsFunnelTypes";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

export interface FunnelBudgetAdjusterProps {
	readonly isOpen: boolean;
	readonly customSpends: ChannelSpendMap;
	readonly onBudgetChange: (
		channelKey: CanonicalMarketingChannelKey,
		valueStr: string,
	) => void;
	readonly onResetBudgets: () => void;
}

export const FunnelBudgetAdjuster: React.FC<FunnelBudgetAdjusterProps> = ({
	isOpen,
	customSpends,
	onBudgetChange,
	onResetBudgets,
}) => {
	if (!isOpen) return null;

	return (
		<div
			data-testid="funnel-budget-adjuster"
			className="p-4 mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-3"
		>
			<div className="flex items-center justify-between gap-2">
				<div>
					<h3 className="text-xs font-bold text-[var(--ink)] m-0">
						Рекламные бюджеты каналов (руб/мес)
					</h3>
					<p className="text-[11px] text-[var(--ink-muted)] m-0">
						Задайте фактические расходы на рекламу для расчёта стоимости привлечения (CAC) и окупаемости (ROMI).
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onResetBudgets}
					leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					title="Сбросить бюджеты к стандартным значениям"
				>
					Сбросить
				</DenteButton>
			</div>

			<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
				{MARKETING_CHANNELS.map((ch) => {
					const spend = customSpends[ch.key] ?? ch.defaultSpendRub ?? 0;
					return (
						<div
							key={ch.key}
							className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1"
						>
							<label
								htmlFor={`budget-${ch.key}`}
								className="text-[11px] font-semibold text-[var(--ink-muted)] flex items-center gap-1.5 truncate"
								title={ch.label}
							>
								<span
									className="w-2 h-2 rounded-full shrink-0"
									style={{ backgroundColor: ch.color || "var(--primary)" }}
								/>
								<span className="truncate">{ch.label}</span>
							</label>
							<DenteInput
								id={`budget-${ch.key}`}
								type="text"
								inputMode="numeric"
								value={spend > 0 ? spend.toLocaleString("ru-RU") : "0"}
								onChange={(e) => onBudgetChange(ch.key, e.target.value)}
								rightSlot={<span className="text-[11px] text-[var(--ink-muted)]">₽</span>}
								placeholder="0"
								className="font-semibold"
							/>
						</div>
					);
				})}
			</div>
		</div>
	);
};
