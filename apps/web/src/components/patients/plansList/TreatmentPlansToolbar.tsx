import { Plus, Search, X } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput } from "../../ui";
import type { AnyTreatmentPlanItem, TreatmentPlanStatusFilter } from "./treatmentPlansListTypes";

export interface TreatmentPlansToolbarProps {
	readonly items: readonly AnyTreatmentPlanItem[];
	readonly statusFilter: TreatmentPlanStatusFilter;
	readonly onStatusFilterChange: (status: TreatmentPlanStatusFilter) => void;
	readonly searchQuery: string;
	readonly onSearchQueryChange: (query: string) => void;
	readonly onNewPlanItem?: (() => void) | undefined;
}

export const TreatmentPlansToolbar: React.FC<TreatmentPlansToolbarProps> = React.memo(({
	items,
	statusFilter,
	onStatusFilterChange,
	searchQuery,
	onSearchQueryChange,
	onNewPlanItem,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xs">
			<div className="dente-segmented-bar overflow-x-auto max-w-full" role="tablist" data-testid="plans-status-filters">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={statusFilter === "all"}
					data-active={statusFilter === "all"}
					onClick={() => onStatusFilterChange("all")}
					className={`dente-segmented-item ${statusFilter === "all" ? "active" : ""}`}
					data-testid="filter-plans-all"
				>
					Все ({items.length})
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={statusFilter === "proposed"}
					data-active={statusFilter === "proposed"}
					onClick={() => onStatusFilterChange("proposed")}
					className={`dente-segmented-item ${statusFilter === "proposed" ? "active" : ""}`}
					data-testid="filter-plans-proposed"
				>
					Черновик ({items.filter((i) => i.status === "proposed" || String(i.status) === "draft").length})
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={statusFilter === "approved"}
					data-active={statusFilter === "approved"}
					onClick={() => onStatusFilterChange("approved")}
					className={`dente-segmented-item ${statusFilter === "approved" ? "active" : ""}`}
					data-testid="filter-plans-approved"
				>
					На согласовании ({items.filter((i) => i.status === "approved" || String(i.status) === "agreed").length})
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={statusFilter === "in_progress"}
					data-active={statusFilter === "in_progress"}
					onClick={() => onStatusFilterChange("in_progress")}
					className={`dente-segmented-item ${statusFilter === "in_progress" ? "active" : ""}`}
					data-testid="filter-plans-in-progress"
				>
					В работе ({items.filter((i) => i.status === "in_progress").length})
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={statusFilter === "completed"}
					data-active={statusFilter === "completed"}
					onClick={() => onStatusFilterChange("completed")}
					className={`dente-segmented-item ${statusFilter === "completed" ? "active" : ""}`}
					data-testid="filter-plans-completed"
				>
					Завершен ({items.filter((i) => i.status === "completed").length})
				</DenteButton>
			</div>

			<div className="flex items-center gap-2 flex-1 max-w-sm min-w-[200px] justify-end">
				<div className="dente-search-wrap max-w-xs">
					<DenteInput
						type="text"
						value={searchQuery}
						onChange={(e) => onSearchQueryChange(e.target.value)}
						placeholder="Поиск по услуге или зубу..."
						className="dente-search-input text-xs"
						data-testid="plans-search-input"
						leftIcon={<Search className="w-4 h-4 shrink-0" aria-hidden="true" />}
						rightSlot={
							searchQuery ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onSearchQueryChange("")}
									className="dente-search-clear min-h-0 h-6 w-6 p-0"
									title="Очистить"
									aria-label="Очистить поиск"
									leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
								/>
							) : undefined
						}
					/>
				</div>
				{onNewPlanItem && (
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={onNewPlanItem}
						className="px-3 text-xs font-semibold gap-1 shrink-0"
						data-testid="btn-add-plan-position"
						leftIcon={<Plus size={14} />}
					>
						<span>Добавить</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
});

TreatmentPlansToolbar.displayName = "TreatmentPlansToolbar";
