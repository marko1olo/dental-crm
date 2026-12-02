import React from "react";
import { Check, CreditCard, PenTool, Printer, Share2 } from "lucide-react";
import type { TreatmentPlanTier, TreatmentPlanTierId } from "../types";
import { DenteButton } from "../../ui/DenteButton";

export interface TierCardFooterActionsProps {
	readonly tier: TreatmentPlanTier;
	readonly isSelected: boolean;
	readonly isMobile: boolean;
	readonly copiedMessengerTierId: TreatmentPlanTierId | null;
	readonly onSignClick: (e: React.MouseEvent, tier: TreatmentPlanTier) => void;
	readonly onInstallmentClick: (e: React.MouseEvent, tier: TreatmentPlanTier) => void;
	readonly onCopyMessengerClick: (e: React.MouseEvent, tier: TreatmentPlanTier) => void;
	readonly onPrintClick?: ((e: React.MouseEvent, tier: TreatmentPlanTier) => void) | undefined;
}

export const TierCardFooterActions: React.FC<TierCardFooterActionsProps> = ({
	tier,
	isSelected,
	isMobile,
	copiedMessengerTierId,
	onSignClick,
	onInstallmentClick,
	onCopyMessengerClick,
	onPrintClick,
}) => {
	return (
		<div
			className={
				isMobile
					? "mt-3 pt-2.5 border-t border-[var(--line-subtle)] space-y-1.5 shrink-0"
					: "sticky bottom-0 bg-[var(--paper-soft,var(--paper,#ffffff))] border-t border-[var(--line,var(--border,#cbd5e1))] p-3 -mx-3.5 sm:-mx-4 -mb-3.5 sm:-mb-4 rounded-b-2xl mt-auto z-10 space-y-1.5 shadow-xs shrink-0"
			}
		>
			{!isMobile && (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={(e) => onSignClick(e, tier)}
					className={`!w-full max-md:min-h-[44px] ${
						isSelected
							? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)] font-bold"
							: ""
					}`}
					data-testid={`approve-tier-btn-${tier.tierId}`}
					leftIcon={<PenTool className="w-3.5 h-3.5" />}
				>
					{isSelected ? "Выбран для утверждения" : "Выбрать этот вариант"}
				</DenteButton>
			)}

			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={(e) => onInstallmentClick(e, tier)}
					className="flex-1 max-md:min-h-[44px] min-w-0"
					title="Оформить рассрочку 0% по данному варианту"
					leftIcon={<CreditCard className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
				>
					<span className="truncate">Рассрочка 0%</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={(e) => onCopyMessengerClick(e, tier)}
					className="max-md:min-h-[44px] shrink-0 whitespace-nowrap"
					title="Скопировать смету для WhatsApp / Telegram (понятный пациенту формат)"
					aria-label="Скопировать смету"
					data-testid={`copy-estimate-messenger-btn-${tier.tierId}`}
					leftIcon={
						copiedMessengerTierId === tier.tierId ? (
							<Check className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
						) : (
							<Share2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
						)
					}
				>
					{copiedMessengerTierId === tier.tierId ? (
						<span className="text-[12.5px] text-[var(--primary)] font-semibold">Скопировано</span>
					) : (
						<span className="hidden sm:inline text-[13px]">Смета</span>
					)}
				</DenteButton>

				{onPrintClick && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={(e) => onPrintClick(e, tier)}
						className="max-md:min-h-[44px] shrink-0 whitespace-nowrap"
						title="Распечатать договор и смету"
						aria-label="Договор и смета (QR)"
						leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
					>
						<span className="hidden sm:inline text-[13px]">Договор</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};
