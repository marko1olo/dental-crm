/**
 * apps/web/src/components/sterilization/SterilizationDrawerFooter.tsx
 *
 * Липкий подвал шторки: кнопки Отмена и Утвердить цикл стерилизации.
 * Мандат 8b: строго <= 120 строк.
 */

import React from "react";
import { CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface SterilizationDrawerFooterProps {
	readonly isSubmitting: boolean;
	readonly onApprove: () => void;
	readonly onClose: () => void;
}

export function SterilizationDrawerFooter({
	isSubmitting,
	onApprove,
	onClose,
}: SterilizationDrawerFooterProps) {
	return (
		<div className="p-4 sm:p-5 pb-[max(16px,env(safe-area-inset-bottom))] border-t border-[var(--line)] bg-[var(--paper)] sticky bottom-0 z-20 flex items-center gap-3">
			<DenteButton type="button" variant="secondary" size="lg" onClick={onClose}>
				Отмена
			</DenteButton>
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				onClick={onApprove}
				loading={isSubmitting}
				leftIcon={<CheckCircle2 className="w-4 h-4" />}
				className="flex-1"
				data-testid="approve-cycle-primary-cta"
			>
				{isSubmitting ? "Утверждение..." : "Утвердить цикл стерилизации"}
			</DenteButton>
		</div>
	);
}
