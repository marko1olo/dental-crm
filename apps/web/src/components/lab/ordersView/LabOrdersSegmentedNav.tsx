import React from "react";
import { Columns3, FileCheck2, LayoutGrid, LayoutList, Shield } from "lucide-react";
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
	const showStageFilters = viewMode === "table" || viewMode === "cards" || viewMode === "kanban";

	return (
		<div className="flex flex-wrap items-center justify-between gap-2 py-0.5 w-full max-w-full">
			{showStageFilters && (
				<nav
					className="dente-segmented-bar flex-wrap max-w-full select-none"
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
			)}

			<div className="dente-segmented-bar flex-wrap max-w-full select-none">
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
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onViewModeChange("settlements")}
					data-active={viewMode === "settlements" ? "true" : "false"}
					className={`dente-segmented-item ${viewMode === "settlements" ? "active" : ""}`}
					data-testid="lab-orders-view-settlements-btn"
					leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
				>
					Сверка ЗТЛ
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onViewModeChange("partners")}
					data-active={viewMode === "partners" ? "true" : "false"}
					className={`dente-segmented-item ${viewMode === "partners" ? "active" : ""}`}
					data-testid="lab-orders-view-partners-btn"
					leftIcon={<Shield className="w-3.5 h-3.5" />}
				>
					Партнёры
				</DenteButton>
			</div>
		</div>
	);
}
