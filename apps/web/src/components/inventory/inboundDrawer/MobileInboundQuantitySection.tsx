import { Minus, Plus } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface MobileInboundQuantitySectionProps {
	readonly drawerQuantity: number;
	readonly setDrawerQuantity: React.Dispatch<React.SetStateAction<number>>;
	readonly triggerHaptic: () => void;
}

export const MobileInboundQuantitySection: React.FC<MobileInboundQuantitySectionProps> = ({
	drawerQuantity,
	setDrawerQuantity,
	triggerHaptic,
}) => {
	return (
		<>
			<div className="text-center">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Количество к поступлению
				</span>
				<div className="mobile-inventory-stepper-wrap">
					<DenteButton
						variant="secondary"
						size="lg"
						leftIcon={<Minus strokeWidth={1.75} />}
						className="mobile-inventory-stepper-btn"
						onClick={() => {
							triggerHaptic();
							setDrawerQuantity((prev) => Math.max(1, prev - 1));
						}}
						aria-label="Уменьшить количество на 1"
						data-testid="drawer-stepper-minus"
					/>

					<span
						className="mobile-inventory-stepper-val"
						data-testid="drawer-stepper-value"
					>
						{drawerQuantity}
					</span>

					<DenteButton
						variant="secondary"
						size="lg"
						leftIcon={<Plus strokeWidth={1.75} />}
						className="mobile-inventory-stepper-btn"
						onClick={() => {
							triggerHaptic();
							setDrawerQuantity((prev) => prev + 1);
						}}
						aria-label="Увеличить количество на 1"
						data-testid="drawer-stepper-plus"
					/>
				</div>
			</div>

			<div
				className="mobile-inventory-quick-chips-grid"
				data-testid="drawer-quick-chips"
			>
				{[1, 5, 10, 50, 100].map((inc) => (
					<DenteButton
						key={inc}
						variant="secondary"
						size="md"
						className="mobile-inventory-quick-chip"
						onClick={() => {
							triggerHaptic();
							setDrawerQuantity((prev) => prev + inc);
						}}
						data-testid={`drawer-chip-plus-${inc}`}
					>
						+{inc}
					</DenteButton>
				))}
			</div>
		</>
	);
};

export default MobileInboundQuantitySection;
