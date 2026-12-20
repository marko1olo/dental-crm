/**
 * ChairsidePriceEditor.tsx
 * Quantity stepper and inline price adjustment (+500 ₽ / -500 ₽).
 */

import React from "react";
import { Minus, Plus } from "lucide-react";
import type { VisitBillingServiceItem } from "./visitBillingTypes.js";
import { DenteButton, DenteInput } from "../ui";

interface ChairsidePriceEditorProps {
	item: VisitBillingServiceItem;
	onQuantityChange: (id: string, delta: number) => void;
	onStepPrice: (id: string, delta: number) => void;
	onPriceChange: (id: string, newPrice: number) => void;
}

export const ChairsidePriceEditor: React.FC<ChairsidePriceEditorProps> = ({
	item,
	onQuantityChange,
	onStepPrice,
	onPriceChange,
}) => {
	return (
		<div className="flex items-center gap-2 sm:gap-3 flex-wrap sm:flex-nowrap shrink-0">
			{/* Quantity Stepper */}
			<div className="flex items-center border border-[var(--line)] rounded-lg bg-[var(--paper)] overflow-hidden">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onQuantityChange(item.id, -1)}
					title="Уменьшить количество"
					aria-label="Уменьшить количество"
					className="w-7 h-7 px-0 rounded-none max-md:w-11 max-md:h-11"
					data-testid={`btn-qty-minus-${item.id}`}
					leftIcon={<Minus className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
				<span className="w-8 text-center text-xs font-bold font-mono">
					{item.quantity}
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onQuantityChange(item.id, 1)}
					title="Увеличить количество"
					aria-label="Увеличить количество"
					className="w-7 h-7 px-0 rounded-none max-md:w-11 max-md:h-11"
					data-testid={`btn-qty-plus-${item.id}`}
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			</div>

			{/* Inline Price Editing with Step Buttons */}
			<div className="flex items-center gap-1 bg-[var(--paper)] p-1 rounded-xl border border-[var(--line)]">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onStepPrice(item.id, -500)}
					title={item.unitPriceRub <= 0 ? "Минимальная цена 0 ₽" : "Снизить цену на 500 ₽"}
					className="h-7 px-1.5 sm:px-2 max-md:h-11 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 font-bold font-mono shrink-0"
					data-testid={`btn-step-minus-500-${item.id}`}
				>
					-500 ₽
				</DenteButton>

				<div className="relative flex items-center">
					<DenteInput
						type="number"
						min={0}
						step={100}
						value={item.unitPriceRub}
						onChange={(e) => onPriceChange(item.id, Number(e.target.value) || 0)}
						containerClassName="!w-16 sm:!w-20"
						className="!h-7 max-md:!h-11 !px-1 sm:!px-2 text-xs font-bold font-mono text-right bg-transparent border-0"
						data-testid={`input-unit-price-${item.id}`}
						title="Прямое редактирование цены услуги"
					/>
					<span className="text-xs font-mono font-bold text-[var(--ink-muted)] pl-1 pr-1">₽</span>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onStepPrice(item.id, 500)}
					title="Увеличить цену на 500 ₽"
					className="h-7 px-1.5 sm:px-2 max-md:h-11 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 font-bold font-mono shrink-0"
					data-testid={`btn-step-plus-500-${item.id}`}
				>
					+500 ₽
				</DenteButton>
			</div>
		</div>
	);
};
