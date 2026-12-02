/**
 * MarketingNewPromoModal.tsx — Single-Surface Modal for creating a new promotion.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e, Mandate 8am (Unified Design System).
 */

import React from "react";
import type { MarketingPromo } from "./marketingTypes";
import { MarketingNewPromoForm } from "./MarketingNewPromoForm";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export interface MarketingNewPromoModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSave: (promo: MarketingPromo) => void;
}

export const MarketingNewPromoModal: React.FC<MarketingNewPromoModalProps> = ({
	isOpen,
	onClose,
	onSave,
}) => {
	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Новая маркетинговая акция"
			size="md"
			testId="new-promo-modal"
		>
			<MarketingNewPromoForm onSave={onSave} onClose={onClose} />
		</ResponsiveModalSurface>
	);
};
