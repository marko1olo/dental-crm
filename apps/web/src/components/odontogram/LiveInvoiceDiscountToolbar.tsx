import { Percent } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui";

export interface LiveInvoiceDiscountToolbarProps {
	readonly discountPercent: number;
	readonly isDiscountCustom: boolean;
	readonly onSetQuickDiscount: (pct: number) => void;
}

const QUICK_DISCOUNTS = [0, 5, 10, 15, 20, 50, 100] as const;

export const LiveInvoiceDiscountToolbar: React.FC<
	LiveInvoiceDiscountToolbarProps
> = ({ discountPercent, isDiscountCustom, onSetQuickDiscount }) => {
	return (
		<div className="px-3.5 py-2 bg-[var(--paper-strong)] border-b border-[var(--line)] flex items-center justify-between gap-2 text-xs">
			<span className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1">
				<Percent size={12} className="shrink-0 text-current" /> Скидка:
			</span>
			<div className="flex items-center gap-1 overflow-x-auto pb-0.5">
				{QUICK_DISCOUNTS.map((pct) => {
					const isSelected = !isDiscountCustom && discountPercent === pct;
					return (
						<DenteButton
							key={pct}
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={isSelected}
							onClick={() => onSetQuickDiscount(pct)}
							className={`font-mono ${
								isSelected
									? pct === 100
										? "!bg-[var(--ok-bg)] !text-[var(--ok-fg)] !border-[var(--ok-border)]"
										: "!bg-[var(--teal-surface)] !border-[var(--primary)] !text-[var(--primary-text)]"
									: ""
							}`}
							title={
								pct === 100
									? "100% скидка на гарантийную переделку или персонал"
									: `Скидка ${pct}%`
							}
						>
							{pct === 0 ? "0%" : pct === 100 ? "100% (Гарантия)" : `${pct}%`}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
