import React from "react";
import { DenteButton } from "../../ui/index.js";
import type { DocumentCategoryTab } from "../DocumentNavTabs";
import type { DocumentEdsFilter, DocumentStatusFilter } from "./filterBarTypes";
import { FilterCategoryTabs } from "./FilterCategoryTabs";

export interface FilterStatusAndSignatureChipsProps {
	readonly activeCategoryTab?: DocumentCategoryTab | undefined;
	readonly onSelectCategoryTab?: ((tab: DocumentCategoryTab) => void) | undefined;
	readonly categoryCounts?: Record<DocumentCategoryTab, number> | undefined;
	readonly statusFilter: DocumentStatusFilter;
	readonly onStatusFilterChange: (status: DocumentStatusFilter) => void;
	readonly edsFilter: DocumentEdsFilter;
	readonly onEdsFilterChange: (eds: DocumentEdsFilter) => void;
}

const STATUS_OPTIONS: readonly { readonly id: DocumentStatusFilter; readonly label: string }[] = [
	{ id: "all", label: "Все" },
	{ id: "issued", label: "Выдано" },
	{ id: "draft", label: "Черновики" },
	{ id: "voided", label: "Аннулировано" },
];

const EDS_OPTIONS: readonly { readonly id: DocumentEdsFilter; readonly label: string; readonly title?: string }[] = [
	{ id: "all", label: "Любая" },
	{ id: "signed_eds", label: "ЭЦП / УКЭП", title: "Подписано квалифицированной электронной подписью" },
	{ id: "signed_paper", label: "Бумага", title: "Бумажная собственноручная подпись" },
	{ id: "unsigned", label: "Без подписи", title: "Без подтверждённой подписи" },
];

export function FilterStatusAndSignatureChips({
	activeCategoryTab,
	onSelectCategoryTab,
	categoryCounts,
	statusFilter,
	onStatusFilterChange,
	edsFilter,
	onEdsFilterChange,
}: FilterStatusAndSignatureChipsProps): React.JSX.Element {
	return (
		<div className="document-filters-row">
			{onSelectCategoryTab && (
				<FilterCategoryTabs
					activeCategoryTab={activeCategoryTab}
					onSelectCategoryTab={onSelectCategoryTab}
					categoryCounts={categoryCounts}
				/>
			)}

			<div className="document-filter-group flex items-center gap-1.5 flex-wrap" role="group" aria-label="Фильтр по статусу документа">
				<span className="document-filter-label">Статус:</span>
				{STATUS_OPTIONS.map((opt) => (
					<DenteButton
						key={opt.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onStatusFilterChange(opt.id)}
						className={statusFilter === opt.id ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold" : ""}
					>
						{opt.label}
					</DenteButton>
				))}
			</div>

			<div className="document-filter-group flex items-center gap-1.5 flex-wrap" role="group" aria-label="Фильтр по статусу подписи">
				<span className="document-filter-label document-filter-label--eds">Подпись:</span>
				{EDS_OPTIONS.map((opt) => (
					<DenteButton
						key={opt.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onEdsFilterChange(opt.id)}
						title={opt.title}
						className={edsFilter === opt.id ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold" : ""}
					>
						{opt.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
}
