import React from "react";
import { Check, Share2 } from "lucide-react";
import type { TreatmentPlanTier, TreatmentPlanTierId } from "../types";
import { DenteButton } from "../../ui/DenteButton";

export interface ToolbarMessengerButtonProps {
	readonly activeTier: TreatmentPlanTier;
	readonly copiedMessengerTierId: TreatmentPlanTierId | null;
	readonly onCopyEstimateToMessenger: (e: React.MouseEvent, tier: TreatmentPlanTier) => void;
}

export const ToolbarMessengerButton: React.FC<ToolbarMessengerButtonProps> = ({
	activeTier,
	copiedMessengerTierId,
	onCopyEstimateToMessenger,
}) => {
	const isCopied = copiedMessengerTierId === activeTier.tierId;

	return (
		<DenteButton
			variant="secondary"
			size="md"
			onClick={(e) => onCopyEstimateToMessenger(e, activeTier)}
			className="whitespace-nowrap shrink-0"
			title="Скопировать смету выбранного тарифа для WhatsApp / Telegram (понятный пациенту формат)"
			data-testid="top-copy-messenger-btn"
			leftIcon={
				isCopied ? (
					<Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
				) : (
					<Share2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
				)
			}
		>
			{isCopied ? (
				<span className="text-emerald-600 font-bold">Скопировано!</span>
			) : (
				<span>Смета (WhatsApp)</span>
			)}
		</DenteButton>
	);
};
