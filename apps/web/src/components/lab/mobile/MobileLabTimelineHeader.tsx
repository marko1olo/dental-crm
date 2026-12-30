import React, { useState } from "react";
import { ChevronDown, FlaskConical, Layers, Plus, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { DenteButton, DenteInput, DenteSegmented, ResponsiveModalSurface } from "../../ui/index.js";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";

export type MobileLabSection = "orders" | "settlements" | "partners";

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
	readonly mobileSection?: MobileLabSection | undefined;
	readonly onMobileSectionChange?: ((next: MobileLabSection) => void) | undefined;
}

const SECTION_LABELS: Readonly<Record<MobileLabSection, string>> = {
	orders: "Наряды",
	settlements: "Сверка с лабораторией",
	partners: "Партнёры",
};

export function MobileLabTimelineHeader(props: MobileLabTimelineHeaderProps): React.JSX.Element {
	const {
		searchQuery, setSearchQuery, statusFilter, setStatusFilter,
		filterTabs, isLoading, onRefresh, onOpenNewOrder, onOpenTrackerModal,
		showOrdersControls = true,
		mobileSection = "orders",
		onMobileSectionChange,
	} = props;
	const [isSheetOpen, setIsSheetOpen] = useState(false);

	const activeFiltersCount =
		(statusFilter !== "all" ? 1 : 0) + (searchQuery.trim().length > 0 ? 1 : 0);

	const handleResetFilters = () => {
		setStatusFilter("all");
		setSearchQuery("");
	};

	const sectionTitle = SECTION_LABELS[mobileSection];

	return (
		<div className="shrink-0">
			<header className="mobile-lab-top-bar">
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={() => setIsSheetOpen(true)}
					aria-expanded={isSheetOpen}
					aria-label={`Раздел лаборатории: ${sectionTitle}. Нажмите для выбора раздела и фильтров`}
					data-testid="mobile-lab-section-trigger-btn"
					className="min-h-[44px] h-11 px-2 rounded-xl shrink-0 whitespace-nowrap text-[var(--ink)]"
				>
					<span className="inline-flex items-center gap-1.5 whitespace-nowrap">
						<span className="mobile-lab-brand-icon" aria-hidden="true">
							<FlaskConical size={16} className="text-[var(--primary-text)]" />
						</span>
						<span className="mobile-lab-brand-title">{sectionTitle}</span>
						<ChevronDown className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
					</span>
				</DenteButton>

				<div className="flex-1 min-w-0" />

				<div className="mobile-lab-top-actions">
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={() => setIsSheetOpen(true)}
						className={`mobile-lab-icon-btn px-0 relative ${
							activeFiltersCount > 0
								? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
								: ""
						}`}
						aria-expanded={isSheetOpen}
						aria-label={activeFiltersCount > 0 ? `Поиск и фильтры (активно: ${activeFiltersCount})` : "Поиск и фильтры"}
						title={activeFiltersCount > 0 ? `Поиск и фильтры (активно: ${activeFiltersCount})` : "Поиск и фильтры"}
						data-testid="mobile-lab-filters-btn"
						leftIcon={<SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						{activeFiltersCount > 0 ? (
							<span className="sr-only">Активных фильтров: {activeFiltersCount}</span>
						) : null}
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={onRefresh}
						className="mobile-lab-icon-btn px-0"
						aria-label="Обновить наряды"
						title="Обновить наряды"
						leftIcon={<RefreshCw className={isLoading ? "w-4 h-4 animate-spin text-[var(--primary-text)]" : "w-4 h-4 text-[var(--ink-muted)]"} />}
					/>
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

			<ResponsiveModalSurface
				open={isSheetOpen}
				onClose={() => setIsSheetOpen(false)}
				title="Лаборатория и фильтры"
				size="sm"
				mobilePresentation="bottom-sheet"
				testId="mobile-lab-filters-sheet"
				footer={
					<div className="flex items-center justify-end gap-2 w-full">
						{showOrdersControls && activeFiltersCount > 0 && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={handleResetFilters}
								className="min-h-[44px] h-11"
							>
								Сбросить
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={() => setIsSheetOpen(false)}
							className="min-h-[44px] h-11"
						>
							Готово
						</DenteButton>
					</div>
				}
			>
				<div className="space-y-4">
					{onMobileSectionChange && (
						<div className="space-y-1.5">
							<div className="text-xs font-medium text-[var(--ink-muted)]">Раздел</div>
							<DenteSegmented
								size="sm"
								fullWidth
								ariaLabel="Раздел лаборатории"
								value={mobileSection}
								onChange={(next) => {
									onMobileSectionChange(next);
									if (next !== "orders") setIsSheetOpen(false);
								}}
								options={[
									{ value: "orders", label: "Наряды", testId: "mobile-lab-tab-orders" },
									{ value: "settlements", label: "Сверка с лабораторией", testId: "mobile-lab-tab-settlements" },
									{ value: "partners", label: "Партнёры", testId: "mobile-lab-tab-partners" },
								]}
							/>
						</div>
					)}

					{showOrdersControls && (
						<>
							<DenteInput
								type="text"
								label="Поиск"
								placeholder="Наряд или пациент"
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
											className="w-11 h-11 min-w-[44px] min-h-[44px] px-0"
											aria-label="Очистить поиск"
											leftIcon={<X className="w-4 h-4" />}
										/>
									) : undefined
								}
								aria-label="Поиск по нарядам лаборатории"
								data-testid="mobile-lab-search-input"
							/>

							<div className="space-y-1.5">
								<div className="text-xs font-medium text-[var(--ink-muted)]">Этап работы</div>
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
							</div>

							<div className="pt-2 border-t border-[var(--line-subtle)] space-y-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									fullWidth
									onClick={() => {
										setIsSheetOpen(false);
										onOpenTrackerModal();
									}}
									className="min-h-[44px] h-11"
									data-testid="mobile-lab-open-tracker-btn"
									leftIcon={<Layers className="w-4 h-4 text-[var(--ink-muted)]" />}
								>
									Открыть трекер этапов
								</DenteButton>
								<CopilotContextActionButton
									variant="secondary"
									size="md"
									label="Спросить ассистента"
									onBeforeLaunch={() => setIsSheetOpen(false)}
									className="w-full justify-center min-h-[44px] h-11"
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
							</div>
						</>
					)}
				</div>
			</ResponsiveModalSurface>
		</div>
	);
}
