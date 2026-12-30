import React from "react";
import {
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
	type SpecialtyCategoryKey,
	type VisitNoteFieldsPatch,
} from "./clinicalProtocolsCatalog";
import { ClinicalCatalogModalFooter } from "./modalModules/ClinicalCatalogModalFooter";
import { ClinicalCatalogModalHeader } from "./modalModules/ClinicalCatalogModalHeader";
import { ClinicalCatalogSearchAndModes } from "./modalModules/ClinicalCatalogSearchAndModes";
import { ClinicalCatalogSpecialtyTabs } from "./modalModules/ClinicalCatalogSpecialtyTabs";
import { ClinicalChunksGrid } from "./modalModules/ClinicalChunksGrid";
import { ClinicalDiagnosesGrid } from "./modalModules/ClinicalDiagnosesGrid";
import { ClinicalProceduresGrid } from "./modalModules/ClinicalProceduresGrid";
import { useClinicalCatalogModalState } from "./modalModules/useClinicalCatalogModalState";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import { DenteButton } from "../../ui/DenteButton";

export interface ClinicalProtocolsCatalogModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly activeTooth?: number | null | undefined;
	readonly onApplyPatch: (patch: VisitNoteFieldsPatch, successMessage: string) => void;
	readonly currentNoteForm?: Record<string, unknown> | undefined;
	readonly initialSpecialty?: SpecialtyCategoryKey | undefined;
	readonly embedded?: boolean | undefined;
}

/**
 * Канонический фасад каталога клинических протоколов (ClinicalProtocolsCatalogModal).
 * Поддерживает как автономный модальный вид, так и встроенную правую панель (embedded)
 * внутри студии медицинской карты приёма без разрушения DOM (Мандат 8b).
 */
export const ClinicalProtocolsCatalogModal: React.FC<ClinicalProtocolsCatalogModalProps> = React.memo(
	function ClinicalProtocolsCatalogModal(props) {
		const { isOpen, onClose, activeTooth = null, embedded = false } = props;
		const state = useClinicalCatalogModalState(props);

		if (!isOpen) return null;

		const totalProtocolsCount = state.isCatalogReady ? getClinicalProtocolsCount() : 0;
		const headerCountBadge =
			totalProtocolsCount > 0 ? formatClinicalProtocolsLabel(totalProtocolsCount) : null;

		const catalogContent = (
			<>
				<ClinicalCatalogSearchAndModes
					searchQuery={state.searchQuery}
					setSearchQuery={state.setSearchQuery}
					viewMode={state.viewMode}
					setViewMode={state.setViewMode}
					proceduresCount={state.filteredProcedures.length}
					chunksCount={state.filteredChunks.length}
					diagnosesCount={state.filteredDiagnoses.length}
					stacked={embedded}
					isCatalogReady={state.isCatalogReady}
					isCatalogLoading={state.isCatalogLoading}
				/>
				{state.viewMode !== "diagnoses" && (
					<ClinicalCatalogSpecialtyTabs
						activeCategory={state.activeCategory}
						setActiveCategory={state.setActiveCategory}
						tabsRef={state.tabsRef}
						canScrollLeft={state.canScrollLeft}
						canScrollRight={state.canScrollRight}
						scrollTabs={state.scrollTabs}
						isCatalogReady={state.isCatalogReady}
						isCatalogLoading={state.isCatalogLoading}
					/>
				)}

				<div className="flex-1 overflow-y-auto p-3 sm:p-4" data-testid="protocols-catalog-list">
					{state.isCatalogLoading && (
						<div className="flex flex-col items-center justify-center py-12 gap-3 text-[var(--ink-muted)]" data-testid="protocols-catalog-loading">
							<div className="w-6 h-6 rounded-full border-2 border-[var(--line)] border-t-[var(--primary)] animate-spin" aria-hidden="true" />
							<p className="text-sm font-medium">Загрузка каталога клинических протоколов</p>
						</div>
					)}
					{!state.isCatalogLoading && state.catalogLoadError && (
						<div className="flex flex-col items-center justify-center py-12 gap-3 text-center" data-testid="protocols-catalog-error">
							<p className="text-sm text-[var(--ink)]">{state.catalogLoadError}</p>
							<DenteButton type="button" variant="secondary" size="sm" onClick={state.retryLoadCatalog}>
								Повторить
							</DenteButton>
						</div>
					)}
					{!state.isCatalogLoading && !state.catalogLoadError && state.viewMode === "procedures" && (
						<ClinicalProceduresGrid
							filteredProcedures={state.filteredProcedures}
							paginatedProcedures={state.paginatedProcedures}
							searchQuery={state.searchQuery}
							expandedProcedureId={state.expandedProcedureId}
							onToggleExpand={(id) => state.setExpandedProcedureId((prev) => (prev === id ? null : id))}
							onApplyFull={state.handleApplyFullProcedure}
							onApplyChunk={state.handleApplySingleChunk}
							onShowMore={() => state.setPage((p) => p + 1)}
							pageSize={state.PAGE_SIZE}
						/>
					)}
					{!state.isCatalogLoading && !state.catalogLoadError && state.viewMode === "chunks" && (
						<ClinicalChunksGrid
							filteredChunks={state.filteredChunks}
							paginatedChunks={state.paginatedChunks}
							searchQuery={state.searchQuery}
							onApplySingleChunk={state.handleApplySingleChunk}
							onShowMore={() => state.setPage((p) => p + 1)}
							pageSize={state.PAGE_SIZE}
						/>
					)}
					{!state.isCatalogLoading && !state.catalogLoadError && state.viewMode === "diagnoses" && (
						<ClinicalDiagnosesGrid
							filteredDiagnoses={state.filteredDiagnoses}
							paginatedDiagnoses={state.paginatedDiagnoses}
							searchQuery={state.searchQuery}
							onApplyDiagnosis={state.handleApplyDiagnosis}
							onShowMore={() => state.setPage((p) => p + 1)}
							pageSize={state.PAGE_SIZE}
						/>
					)}
				</div>
			</>
		);

		if (embedded) {
			return (
				<aside
					className="shrink-0 w-full md:w-[380px] max-md:flex-1 md:flex-none min-h-0 bg-[var(--paper-strong)] md:border-l border-[var(--line)] text-[var(--ink)] flex flex-col overflow-hidden [&_.dente-search-wrap]:w-full [&_.dente-segmented-bar]:w-full [&_.dente-segmented-item]:flex-1 [&_.dente-segmented-item]:justify-center [&_[data-testid='protocols-catalog-list']_.grid]:!grid-cols-1 [&_[data-testid='btn-close-protocols-catalog-modal']]:shrink-0"
					aria-label="Каталог клинических протоколов"
					data-testid="clinical-protocols-catalog-drawer"
				>
				<ClinicalCatalogModalHeader
					activeTooth={activeTooth}
					onClose={onClose}
					embedded={embedded}
					totalProtocolsCount={totalProtocolsCount}
				/>
					{catalogContent}
				<ClinicalCatalogModalFooter
					onClose={onClose}
					embedded={embedded}
					totalProtocolsCount={totalProtocolsCount}
				/>
				</aside>
			);
		}

		return (
			<ResponsiveModalSurface
				open={isOpen}
				onClose={onClose}
				size="xl"
				mobilePresentation="fullscreen-sheet"
				title="Каталог клинических протоколов"
				subtitle="Заполнение карты и дневника приёма: жалобы, анамнез, объективно, лечение, рекомендации"
				testId="clinical-protocols-catalog-modal"
				headerActions={
					headerCountBadge || activeTooth ? (
						<div className="flex items-center gap-1.5 flex-wrap">
							{headerCountBadge && (
								<span
									className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-soft)] shrink-0"
									data-testid="catalog-total-protocols-badge"
								>
									{headerCountBadge}
								</span>
							)}
							{activeTooth && (
								<span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--teal-border)] shrink-0">
									{`Зуб ${activeTooth}`}
								</span>
							)}
						</div>
					) : undefined
				}
				footer={<ClinicalCatalogModalFooter onClose={onClose} totalProtocolsCount={totalProtocolsCount} />}
			>
				<div className="flex flex-col min-h-0">{catalogContent}</div>
			</ResponsiveModalSurface>
		);
	},
);

export default ClinicalProtocolsCatalogModal;
