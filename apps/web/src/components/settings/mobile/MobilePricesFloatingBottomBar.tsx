import React from "react";
import { Plus } from "lucide-react";
import { DenteButton } from "../../ui";

interface MobilePricesFloatingBottomBarProps {
	onAddService: () => void;
}

export const MobilePricesFloatingBottomBar: React.FC<MobilePricesFloatingBottomBarProps> = ({
	onAddService,
}) => {
	return (
		<div className="fixed bottom-0 left-0 right-0 z-40 p-4 bg-[var(--paper-strong)]/90 backdrop-blur-md border-t border-[var(--line)] pb-[max(16px,env(safe-area-inset-bottom))] shadow-lg">
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				onClick={onAddService}
				className="w-full min-h-[52px] rounded-xl text-base font-semibold shadow-md gap-2"
				data-testid="btn-mobile-add-price-bottom"
				leftIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>Добавить новую услугу</span>
			</DenteButton>
		</div>
	);
};
