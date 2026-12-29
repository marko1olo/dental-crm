import React from "react";
import { DenteButton } from "../../ui/index.js";
import { MOBILE_INVENTORY_CATEGORIES, type MobileInventoryCategoryType } from "./types.js";

export interface MobileInventoryCategoryChipsProps {
	readonly selectedCategory: MobileInventoryCategoryType;
	readonly categoryCounts: Record<MobileInventoryCategoryType, number>;
	readonly onSelectCategory: (cat: MobileInventoryCategoryType) => void;
	readonly triggerHaptic: () => void;
}

/**
 * Горизонтальная полоса чипов категорий склада (Apple HIG, Mandate 8b: <= 120 строк).
 * flex-nowrap, overflow-x-auto, scrollbar-width: none, flex-shrink-0 — слова НИКОГДА не режутся многоточием.
 */
export const MobileInventoryCategoryChips: React.FC<MobileInventoryCategoryChipsProps> = ({
	selectedCategory,
	categoryCounts,
	onSelectCategory,
	triggerHaptic,
}) => {
	const visibleCategories = MOBILE_INVENTORY_CATEGORIES.filter((cat) => {
		if (cat.id === "all" || cat.id === selectedCategory) return true;
		return (categoryCounts[cat.id] || 0) > 0;
	});

	return (
		<div className="relative w-full max-w-full overflow-hidden shrink-0">
			<div
				className="mobile-inventory-chips-scroller flex flex-nowrap gap-1.5 shrink-0 w-full max-w-full overflow-x-auto no-scrollbar box-border pl-3 pr-8"
				role="tablist"
				aria-label="Фильтр категорий материалов"
				data-testid="mobile-inventory-category-chips"
			>
				{visibleCategories.map((cat) => {
					const Icon = cat.icon;
					const isActive = selectedCategory === cat.id;
					const count = categoryCounts[cat.id] || 0;
					return (
						<DenteButton
							key={cat.id}
							type="button"
							variant="secondary"
							size="sm"
							className={`mobile-inventory-chip shrink-0 whitespace-nowrap select-none max-md:px-2 max-md:text-xs ${isActive ? "active" : ""}`}
							onClick={() => {
								triggerHaptic();
								onSelectCategory(cat.id);
							}}
							role="tab"
							aria-selected={isActive}
							data-testid={`mobile-chip-${cat.id}`}
						>
							<span className="inline-flex items-center gap-1">
								<Icon className="w-3.5 h-3.5 shrink-0" />
								<span className="whitespace-nowrap shrink-0">{cat.label}</span>
								<span className="mobile-inventory-chip-count shrink-0">{count}</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
			<div
				aria-hidden="true"
				className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--paper)] to-transparent"
			/>
		</div>
	);
};
