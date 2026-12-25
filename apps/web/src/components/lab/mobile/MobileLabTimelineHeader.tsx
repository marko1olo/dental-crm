import React from "react";
import { FlaskConical, Layers, Plus, RefreshCw, Search, X } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui/index.js";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";

export interface MobileLabTimelineHeaderProps {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly statusFilter: string;
	readonly setStatusFilter: (s: string) => void;
	readonly filterTabs: readonly { id: string; label: string; count: number }[];
	readonly isLoading: boolean;
	readonly onRefresh: () => void;
	readonly onOpenNewOrder?: (() => void) | undefined;
	readonly onOpenTrackerModal: () => void;
	readonly showOrdersControls?: boolean | undefined;
}

export function MobileLabTimelineHeader(props: MobileLabTimelineHeaderProps): React.JSX.Element {
	const {
		searchQuery, setSearchQuery, statusFilter, setStatusFilter,
		filterTabs, isLoading, onRefresh, onOpenNewOrder, onOpenTrackerModal, showOrdersControls = true,
	} = props;

	return (
		<div className="shrink-0">
			<header className="mobile-lab-top-bar">
				<div className="mobile-lab-brand shrink-0">
					<div className="mobile-lab-brand-icon">
						<FlaskConical size={16} className="text-[var(--primary)]" />
					</div>
					<div className="mobile-lab-brand-title">
						{showOrdersControls ? "Наряды" : "Лаборатория"}
					</div>
				</div>
				<div className="flex-1" />
				<div className="mobile-lab-top-actions">
					<CopilotContextActionButton
						variant="ghost"
						size="md"
						label="Проверить наряды"
						iconOnlyOnMobile
						className="mobile-lab-icon-btn px-0"
						title="Спросить ассистента по нарядам лаборатории"
						prompt="Проверь активные наряды лаборатории, выдели риски просрочки и подготовь список действий."
						sourceView="lab"
						focusedEntity={{
							kind: "lab_order",
							id: statusFilter !== "all" ? statusFilter : null,
							label: "Наряды лаборатории",
							summary: filterTabs.map((t) => `${t.label}: ${t.count}`).join(", "),
						}}
						data-testid="mobile-lab-ask-copilot-btn"
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={onRefresh}
						className="mobile-lab-icon-btn px-0"
						aria-label="Обновить наряды"
						title="Обновить наряды"
						leftIcon={<RefreshCw className={isLoading ? "w-4 h-4 animate-spin text-[var(--primary)]" : "w-4 h-4 text-[var(--ink-muted)]"} />}
					/>
					{showOrdersControls && (
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							onClick={onOpenTrackerModal}
							className="mobile-lab-icon-btn px-0"
							aria-label="Трекер этапов"
							title="Трекер этапов лаборатории"
							data-testid="mobile-lab-open-tracker-btn"
							leftIcon={<Layers className="w-4 h-4 text-[var(--ink-muted)]" />}
						/>
					)}
					{showOrdersControls && onOpenNewOrder && (
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={onOpenNewOrder}
							className="w-11 h-11 min-w-[44px] min-h-[44px] px-0 rounded-xl shrink-0"
							aria-label="Новый наряд"
							title="Новый наряд"
							data-testid="mobile-lab-add-order-btn"
							leftIcon={<Plus className="w-4 h-4 shrink-0" />}
						/>
					)}
				</div>
			</header>
			{showOrdersControls && (
				<div className="px-3 pt-2 pb-1">
					<DenteInput
						type="text"
						placeholder="Поиск наряда или пациента"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						containerClassName="w-full"
						leftIcon={<Search className="w-4 h-4 shrink-0" />}
						rightSlot={
							searchQuery ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setSearchQuery("")}
									className="w-7 h-7 min-h-0 px-0"
									aria-label="Очистить поиск"
									leftIcon={<X className="w-3.5 h-3.5" />}
								/>
							) : undefined
						}
						aria-label="Поиск по нарядам лаборатории"
						data-testid="mobile-lab-search-input"
					/>
				</div>
			)}

			{showOrdersControls && (
				<div className="mobile-lab-chips-scroller" role="tablist" aria-label="Фильтры статусов лаборатории">
					{filterTabs.map((tab) => {
						const isActive = statusFilter === tab.id;
						return (
							<DenteButton
								key={tab.id}
								type="button"
								variant="ghost"
								size="sm"
								role="tab"
								aria-selected={isActive}
								onClick={() => setStatusFilter(tab.id)}
								className={`mobile-lab-chip ${isActive ? "is-active" : ""}`}
								data-testid={`mobile-lab-filter-chip-${tab.id}`}
							>
								<span>{tab.label}</span>
								<span className="mobile-lab-chip-count">{tab.count}</span>
							</DenteButton>
						);
					})}
				</div>
			)}
		</div>
	);
}
