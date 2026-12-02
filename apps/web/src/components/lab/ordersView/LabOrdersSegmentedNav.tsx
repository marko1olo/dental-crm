import React from "react";
import { Columns3, LayoutGrid, LayoutList } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { LabOrdersSegmentedNavProps } from "./types";

export function LabOrdersSegmentedNav({
	canonicalFilters,
	statusFilter,
	onStatusFilterChange,
	stageCounts,
	viewMode,
	onViewModeChange,
}: LabOrdersSegmentedNavProps): React.JSX.Element {
	return (
		<div className="flex items-center justify-between gap-2 overflow-x-auto py-0.5 w-full max-w-full">
			<nav
				className="dente-segmented-bar shrink-0 select-none"
				aria-label="Фильтры этапов нарядов лаборатории"
			>
				{canonicalFilters.map((f) => {
					const isActive = statusFilter === f.id;
					const count = stageCounts[f.id] ?? 0;
					return (
						<DenteButton
							key={f.id}
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onStatusFilterChange(f.id)}
							data-active={isActive ? "true" : "false"}
							className={`dente-segmented-item ${isActive ? "active" : ""}`}
							data-testid={`lab-status-filter-${f.id}`}
						>
							<span>{f.label}</span>
							<span
								className={`inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold rounded-full transition-colors ${
									isActive
										? "bg-[var(--primary)]/15 text-[var(--primary)] dark:bg-[var(--line)] dark:text-[var(--ink)]"
										: "bg-[var(--line)] text-[var(--ink-muted)]"
								}`}
							>
								{count}
							</span>
						</DenteButton>
					);
				})}
			</nav>

			<div className="dente-segmented-bar shrink-0 select-none">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onViewModeChange("table")}
					data-active={viewMode === "table" ? "true" : "false"}
					className={`dente-segmented-item ${viewMode === "table" ? "active" : ""}`}
					data-testid="lab-orders-view-table-btn"
					leftIcon={<LayoutList className="w-3.5 h-3.5" />}
				>
					Таблица
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onViewModeChange("cards")}
					data-active={viewMode === "cards" ? "true" : "false"}
					className={`dente-segmented-item ${viewMode === "cards" ? "active" : ""}`}
					data-testid="lab-orders-view-cards-btn"
					leftIcon={<LayoutGrid className="w-3.5 h-3.5" />}
				>
					Карточки
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onViewModeChange("kanban")}
					data-active={viewMode === "kanban" ? "true" : "false"}
					className={`dente-segmented-item ${viewMode === "kanban" ? "active" : ""}`}
					data-testid="lab-orders-view-kanban-btn"
					leftIcon={<Columns3 className="w-3.5 h-3.5" />}
				>
					Канбан
				</DenteButton>
			</div>
		</div>
	);
}
