import React from "react";
import { FlaskConical, Layers, RefreshCw, Search, X } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface MobileLabTimelineHeaderProps {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly statusFilter: string;
	readonly setStatusFilter: (s: string) => void;
	readonly filterTabs: readonly { id: string; label: string; count: number }[];
	readonly isLoading: boolean;
	readonly onRefresh: () => void;
	readonly onOpenTrackerModal: () => void;
	readonly showOrdersControls?: boolean | undefined;
}

export function MobileLabTimelineHeader(props: MobileLabTimelineHeaderProps): React.JSX.Element {
	const {
		searchQuery, setSearchQuery, statusFilter, setStatusFilter,
		filterTabs, isLoading, onRefresh, onOpenTrackerModal, showOrdersControls = true,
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
				{showOrdersControls ? (
					<div className="mobile-lab-search-container">
						<div className="mobile-lab-search-box">
							<Search size={15} className="mobile-lab-search-icon" />
							<input
								type="text"
								placeholder="Поиск наряда"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								className="mobile-lab-search-input"
								aria-label="Поиск по нарядам лаборатории"
								data-testid="mobile-lab-search-input"
							/>
							{searchQuery && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setSearchQuery("")}
									className="mobile-lab-search-clear px-0"
									aria-label="Очистить поиск"
									leftIcon={<X className="w-3.5 h-3.5" />}
								/>
							)}
						</div>
					</div>
				) : (
					<div className="flex-1" />
				)}
				<div className="mobile-lab-top-actions">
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
				</div>
			</header>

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
