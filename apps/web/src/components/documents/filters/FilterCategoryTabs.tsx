import React from "react";
import { DenteButton } from "../../ui/index.js";
import type { DocumentCategoryTab } from "../DocumentNavTabs";

export interface FilterCategoryTabsProps {
	readonly activeCategoryTab?: DocumentCategoryTab | undefined;
	readonly onSelectCategoryTab: (tab: DocumentCategoryTab) => void;
	readonly categoryCounts?: Record<DocumentCategoryTab, number> | undefined;
}

const CATEGORY_OPTIONS: readonly { readonly id: DocumentCategoryTab; readonly label: string }[] = [
	{ id: "all", label: "Все" },
	{ id: "intake", label: "Первичные" },
	{ id: "clinical", label: "Клинические" },
	{ id: "finance_tax", label: "Финансы и ФНС" },
	{ id: "certificates_sanpin", label: "Стерилизация" },
];

export function FilterCategoryTabs({
	activeCategoryTab,
	onSelectCategoryTab,
	categoryCounts,
}: FilterCategoryTabsProps): React.JSX.Element {
	return (
		<div className="document-filter-group flex items-center gap-1.5 flex-wrap" role="group" aria-label="Фильтр по разделу документов">
			<span className="document-filter-label">Раздел:</span>
			{CATEGORY_OPTIONS.map((opt) => {
				const count = categoryCounts?.[opt.id];
				const active = activeCategoryTab === opt.id;
				return (
					<DenteButton
						key={opt.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onSelectCategoryTab(opt.id)}
						className={active ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold" : ""}
					>
						{opt.label}{count !== undefined ? ` (${count})` : ""}
					</DenteButton>
				);
			})}
		</div>
	);
}
