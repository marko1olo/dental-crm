/**
 * apps/web/src/components/visit/billing/VisitBillingDiscountPopover.tsx
 * Doctor autonomy discount chip with portal-backed presets popover (Mandate 8e).
 * Reuses SSOT DentePopover so 390x844 viewports and overflow-hidden containers never clip it.
 */

import React, { useState } from "react";
import { Percent, ChevronUp, ChevronDown } from "lucide-react";
import { DoctorDiscountPresetsList } from "./DoctorDiscountPresetsList.js";
import { DenteButton, DentePopover } from "../../ui";

export interface VisitBillingDiscountPopoverProps {
	isGlobalWarranty100: boolean;
	globalDiscountPercent: number;
	globalDiscountReason: string;
	onApplyGlobalDiscount: (percent: number, reason: string) => void;
}

export const VisitBillingDiscountPopover: React.FC<VisitBillingDiscountPopoverProps> = ({
	isGlobalWarranty100,
	globalDiscountPercent,
	globalDiscountReason,
	onApplyGlobalDiscount,
}) => {
	const [isOpen, setIsOpen] = useState(false);

	return (
		<DentePopover
			open={isOpen}
			onOpenChange={setIsOpen}
			align="end"
			side="top"
			widthPx={260}
			ariaLabel="Скидка врача"
			className="!p-2.5"
			trigger={
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					title="Свобода скидок врача (без паролей и согласований)"
					className={`font-bold shadow-2xs ${
						isGlobalWarranty100
							? "bg-[var(--ok-bg)] border-[var(--ok-border)] text-[var(--ok-fg)]"
							: globalDiscountPercent > 0
								? "bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]"
								: "hover:border-[var(--teal-border)]"
					}`}
					data-testid="chip-doctor-discount"
					aria-haspopup="true"
					aria-expanded={isOpen}
					leftIcon={<Percent className="w-3 h-3 shrink-0 text-current" />}
					rightIcon={
						isOpen ? (
							<ChevronUp className="w-3 h-3 shrink-0 text-current" />
						) : (
							<ChevronDown className="w-3 h-3 shrink-0 text-current" />
						)
					}
				>
					<span>
						{isGlobalWarranty100
							? "Гарантия 100%"
							: globalDiscountPercent > 0
								? `Скидка: ${globalDiscountPercent}%`
								: "Скидка: 0%"}
					</span>
				</DenteButton>
			}
		>
			{(close) => (
				<div className="space-y-1.5" data-testid="doctor-discount-bar">
					<div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--ink)] px-1 pb-1 border-b border-[var(--line)]">
						<div className="flex items-center gap-1 min-w-0">
							<Percent className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0" />
							<span className="truncate">Свобода скидок врача</span>
						</div>
						<span className="text-[10px] text-[var(--muted)] font-normal shrink-0">без паролей</span>
					</div>
					{globalDiscountPercent > 0 && (
						<div
							className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] break-words"
							data-testid="active-global-discount-badge"
						>
							Активна: {globalDiscountPercent}% {globalDiscountReason ? `(${globalDiscountReason})` : ""}
						</div>
					)}
					<DoctorDiscountPresetsList
						isGlobalWarranty100={isGlobalWarranty100}
						globalDiscountPercent={globalDiscountPercent}
						onSelectPreset={(percent, reason) => {
							onApplyGlobalDiscount(percent, reason);
							close();
						}}
					/>
				</div>
			)}
		</DentePopover>
	);
};
