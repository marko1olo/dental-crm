import type React from "react";
import { DenteButton } from "../../ui/index.js";
import type { InventoryCategoryFilter } from "./useWarehouseAuditState.js";

export interface WarehouseAuditCategoryBarProps {
	readonly categoryFilter: InventoryCategoryFilter;
	readonly onSelectCategory: (cat: InventoryCategoryFilter) => void;
	readonly categoryCounts: {
		all: number;
		anesthetics: number;
		filling: number;
		sterilization: number;
		disposables: number;
	};
}

const AUDIT_CATEGORY_OPTIONS: ReadonlyArray<{
	id: InventoryCategoryFilter;
	label: string;
}> = [
	{ id: "all", label: "Все категории" },
	{ id: "anesthetics", label: "Анестетики" },
	{ id: "filling", label: "Пломбировочные" },
	{ id: "sterilization", label: "Стерилизация" },
	{ id: "disposables", label: "Одноразовые" },
];

export const WarehouseAuditCategoryBar: React.FC<WarehouseAuditCategoryBarProps> = ({
	categoryFilter,
	onSelectCategory,
	categoryCounts,
}) => {
	return (
		<div className="warehouse-inventory-category-bar">
			<span className="warehouse-inventory-category-label">Категории материалов:</span>
			<div className="warehouse-category-pills flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Фильтр по категориям материалов">
				{AUDIT_CATEGORY_OPTIONS.map((opt) => {
					const isActive = categoryFilter === opt.id;
					return (
						<DenteButton
							key={opt.id}
							variant={isActive ? "secondary" : "ghost"}
							size="sm"
							role="radio"
							aria-checked={isActive}
							className={isActive ? "border-[var(--primary)] bg-[var(--paper)] text-[var(--ink)] font-semibold" : ""}
							onClick={() => onSelectCategory(opt.id)}
							data-testid={`filter-category-${opt.id}`}
						>
							<span>{opt.label}</span>
							<span className="ml-1 font-mono text-xs opacity-75">
								({categoryCounts[opt.id]})
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};

export default WarehouseAuditCategoryBar;
