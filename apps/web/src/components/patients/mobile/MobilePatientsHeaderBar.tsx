import { Plus, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import React, { useState } from "react";
import { DenteButton, DenteInput, ResponsiveModalSurface } from "../../ui";
import { triggerHaptic } from "../../../native/mobileBridge";
import { MobilePatientsFilterChips } from "./MobilePatientsFilterChips";
import type { MobilePatientFilter } from "./types";

export interface MobilePatientsHeaderBarProps {
	readonly query: string;
	readonly onQueryChange: (query: string) => void;
	readonly onClearQuery: () => void;
	readonly activeFilter: MobilePatientFilter;
	readonly onSelectFilter: (filter: MobilePatientFilter) => void;
	readonly countAll: number;
	readonly countAllergy: number;
	readonly countDebt: number;
	readonly showLostPatientsOnly?: boolean | undefined;
	readonly onToggleLostPatients?: (() => void) | undefined;
	readonly isLoadingLost?: boolean | undefined;
	readonly onOpenTactileSearch: () => void;
	readonly onOpenRecallsHub?: (() => void) | undefined;
	readonly onCreatePatient: () => void;
	readonly showCreateAction?: boolean | undefined;
}

export function MobilePatientsHeaderBar({
	query,
	onQueryChange,
	onClearQuery,
	activeFilter,
	onSelectFilter,
	countAll,
	countAllergy,
	countDebt,
	showLostPatientsOnly = false,
	onToggleLostPatients,
	isLoadingLost = false,
	onOpenTactileSearch,
	onOpenRecallsHub,
	onCreatePatient,
	showCreateAction = true,
}: MobilePatientsHeaderBarProps) {
	const [isFiltersOpen, setIsFiltersOpen] = useState(false);
	const activeFilterCount =
		(activeFilter !== "all" ? 1 : 0) + (showLostPatientsOnly ? 1 : 0);

	const handleResetFilters = () => {
		triggerHaptic("light");
		if (activeFilter !== "all") onSelectFilter("all");
		if (showLostPatientsOnly && onToggleLostPatients) onToggleLostPatients();
	};

	return (
		<>
			<div className="mobile-patients-header-bar">
				<div className="mobile-patients-search-row">
					<div className="mobile-patients-search-input-wrap flex-1 min-w-0">
						<DenteInput
							type="search"
							containerClassName="w-full min-w-0"
							className="mobile-patients-search-input"
							value={query}
							onChange={(e) => onQueryChange(e.target.value)}
							placeholder="ФИО или телефон"
							aria-label="Поиск пациента"
							data-testid="mobile-patients-search-input"
							leftIcon={<Search className="w-4 h-4 shrink-0" aria-hidden="true" />}
							rightSlot={
								query ? (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										className="mobile-patients-search-clear w-11 h-11 min-w-[44px] min-h-[44px] p-0 rounded-full"
										onClick={() => {
											triggerHaptic("light");
											onClearQuery();
										}}
										aria-label="Очистить поиск"
										data-testid="mobile-patients-search-clear"
										leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
									/>
								) : undefined
							}
						/>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => {
							triggerHaptic("light");
							setIsFiltersOpen(true);
						}}
						aria-expanded={isFiltersOpen}
						aria-label={activeFilterCount > 0 ? `Фильтры пациентов (активно: ${activeFilterCount})` : "Фильтры пациентов"}
						title={activeFilterCount > 0 ? `Фильтры пациентов (активно: ${activeFilterCount})` : "Фильтры пациентов"}
						data-testid="mobile-patients-filter-toggle-btn"
						leftIcon={<SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />}
						className={`w-11 h-11 min-w-[44px] min-h-[44px] p-0 gap-0 rounded-xl shrink-0 relative ${
							activeFilterCount > 0
								? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
								: ""
						}`}
					>
						{activeFilterCount > 0 ? (
							<span
								className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--primary)] pointer-events-none"
								aria-hidden="true"
							/>
						) : null}
					</DenteButton>
				</div>
			</div>

			<ResponsiveModalSurface
				open={isFiltersOpen}
				onClose={() => setIsFiltersOpen(false)}
				title="Фильтры пациентов"
				size="sm"
				mobilePresentation="bottom-sheet"
				testId="mobile-patients-filters-sheet"
				footer={
					<div className="flex items-center justify-end gap-2 w-full">
						{activeFilterCount > 0 && (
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
							onClick={() => setIsFiltersOpen(false)}
							className="min-h-[44px] h-11"
						>
							Показать
						</DenteButton>
					</div>
				}
			>
				<div className="space-y-4">
					<MobilePatientsFilterChips
						activeFilter={activeFilter}
						onSelectFilter={onSelectFilter}
						countAll={countAll}
						countAllergy={countAllergy}
						countDebt={countDebt}
						showLostPatientsOnly={showLostPatientsOnly}
						onToggleLostPatients={onToggleLostPatients}
						isLoadingLost={isLoadingLost}
						onOpenTactileSearch={() => {
							setIsFiltersOpen(false);
							onOpenTactileSearch();
						}}
					/>
					{onOpenRecallsHub && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => {
								setIsFiltersOpen(false);
								onOpenRecallsHub();
							}}
							leftIcon={<RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full min-h-[44px] h-11 rounded-xl justify-center"
							data-testid="mobile-patients-recalls-btn"
						>
							Профосмотры
						</DenteButton>
					)}
				</div>
			</ResponsiveModalSurface>

			{showCreateAction && (
				<DenteButton
					type="button"
					variant="primary"
					className="mobile-patients-fab shadow-md"
					onClick={() => {
						triggerHaptic("medium");
						onCreatePatient();
					}}
					leftIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
					aria-label="Зарегистрировать нового пациента"
					data-testid="mobile-fab-create-patient"
				>
					<span>Новый пациент</span>
				</DenteButton>
			)}
		</>
	);
}
