import React, { useMemo, useState } from "react";
import { CheckCircle2, LayoutGrid, List, Search, SlidersHorizontal } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import {
	toCanonicalRecallStatus,
	type CanonicalRecallWorkflowStatus,
	type PatientRecallRecord,
} from "./patientRecallEngine";
import { RecallPatientRowCard } from "./RecallPatientRowCard";
import { PatientRecallsRegistryStatusChips } from "./PatientRecallsRegistryStatusChips";
import { PatientRecallsRegistryFilters } from "./PatientRecallsRegistryFilters";
import { PatientRecallsKanbanView } from "./PatientRecallsKanbanView";
import type { PatientRecallsRegistryViewProps } from "./PatientRecallsRegistryViewTypes";

export type { PatientRecallsRegistryViewProps };

export const PatientRecallsRegistryView: React.FC<PatientRecallsRegistryViewProps> = ({
	filteredCandidates, activeScriptCandidateId, uniqueDoctors, selectedDoctorId,
	onDoctorChange, selectedPeriod, onPeriodChange, selectedStatus = "all", onStatusChangeFilter,
	statusCounts, searchQuery, onSearchChange, onBook, onToggleScript, onTogglePreview,
	onWhatsApp, onTelegram, onCopySms, onInviteCheckup, onStatusUpdate, onOpenSchedule, clinicTimezone,
}) => {
	const [viewMode, setViewMode] = useState<"list" | "kanban">("list");
	const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);
	const activeMobileFilterCount =
		(selectedStatus !== "all" ? 1 : 0) +
		(selectedDoctorId !== "all" ? 1 : 0) +
		(selectedPeriod !== "all" ? 1 : 0);

	const kanbanGroups = useMemo<Record<CanonicalRecallWorkflowStatus, readonly PatientRecallRecord[]>>(() => {
		const groups: Record<CanonicalRecallWorkflowStatus, PatientRecallRecord[]> = {
			not_called: [],
			reached: [],
			declined: [],
			scheduled: [],
		};
		for (const candidate of filteredCandidates) {
			const canonical = toCanonicalRecallStatus(candidate.status);
			groups[canonical].push(candidate);
		}
		return groups;
	}, [filteredCandidates]);

	return (
		<div className="recall-registry-section">
			{filteredCandidates.length > 0 || searchQuery.trim().length > 0 ? (
				<div className="flex flex-col gap-1.5">
					{/* Компактная строка на мобилке: поиск + вид + кнопка раскрытия фильтров */}
					<div className="flex md:hidden items-center gap-2">
						<div className="recall-search-input-wrap flex-1 min-w-0">
							<DenteInput
								type="search"
								leftIcon={<Search size={15} aria-hidden="true" />}
								className="recall-search-input min-h-[44px] h-11"
								placeholder="Поиск пациента"
								value={searchQuery}
								onChange={(e) => onSearchChange(e.target.value)}
								onClear={searchQuery ? () => onSearchChange("") : undefined}
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							aria-label={viewMode === "list" ? "Переключить на канбан" : "Переключить на список"}
							title={viewMode === "list" ? "Канбан" : "Список"}
							data-testid="recalls-mobile-view-toggle"
							onClick={() => setViewMode((prev) => (prev === "list" ? "kanban" : "list"))}
							leftIcon={viewMode === "list" ? <LayoutGrid size={16} className="shrink-0" aria-hidden="true" /> : <List size={16} className="shrink-0" aria-hidden="true" />}
							className="min-h-[44px] min-w-[44px] h-11 w-11 px-0 shrink-0 rounded-xl"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							aria-expanded={showMobileFilters}
							data-testid="recalls-mobile-filters-toggle"
							onClick={() => setShowMobileFilters((prev) => !prev)}
							leftIcon={<SlidersHorizontal size={15} className="shrink-0" aria-hidden="true" />}
							className={`min-h-[44px] h-11 px-3 shrink-0 rounded-xl ${
								showMobileFilters || activeMobileFilterCount > 0
									? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
									: ""
							}`}
						>
							{activeMobileFilterCount > 0 ? `Фильтры (${activeMobileFilterCount})` : "Фильтры"}
						</DenteButton>
					</div>

					<div className={showMobileFilters ? "flex flex-col gap-2" : "hidden md:flex md:flex-col md:gap-1.5"}>
						<PatientRecallsRegistryStatusChips
							selectedStatus={selectedStatus}
							onStatusChangeFilter={onStatusChangeFilter}
							statusCounts={statusCounts}
						/>

						<PatientRecallsRegistryFilters
							searchQuery={searchQuery}
							onSearchChange={onSearchChange}
							uniqueDoctors={uniqueDoctors}
							selectedDoctorId={selectedDoctorId}
							onDoctorChange={onDoctorChange}
							selectedPeriod={selectedPeriod}
							onPeriodChange={onPeriodChange}
							viewMode={viewMode}
							onViewModeChange={setViewMode}
							hideSearchOnMobile
						/>
					</div>
				</div>
			) : null}

			{viewMode === "kanban" && filteredCandidates.length > 0 ? (
				<PatientRecallsKanbanView
					kanbanGroups={kanbanGroups}
					onBook={onBook}
					onWhatsApp={onWhatsApp}
					onCopySms={onCopySms}
					onStatusUpdate={onStatusUpdate}
				/>
			) : filteredCandidates.length === 0 ? (
				<div className="recall-empty-state">
					<div className="recall-empty-icon">
						<CheckCircle2 size={36} className="recall-empty-check-icon" aria-hidden="true" />
					</div>
					<h3 className="recall-empty-title text-balance">
						{searchQuery.trim() ? "Нет пациентов по выбранному фильтру" : "Приглашений на профосмотр пока нет"}
					</h3>
					<p className="recall-empty-text">
						{searchQuery.trim()
							? "Все пациенты обработаны, либо срок вызова ещё не наступил."
							: "Новые задачи появятся после приёмов с плановым осмотром или при записи пациента."}
					</p>
					{!searchQuery.trim() && onOpenSchedule ? (
						<div className="mt-4 flex justify-center">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								data-testid="recalls-empty-open-schedule-btn"
								onClick={onOpenSchedule}
							>
								Открыть расписание
							</DenteButton>
						</div>
					) : null}
				</div>
			) : (
				<div className="recall-cards-stream" role="feed" aria-label="Список пациентов на обзвон">
					{filteredCandidates.map((candidate, idx) => (
						<RecallPatientRowCard
							key={candidate.id}
							candidate={candidate}
							isPrimaryCard={idx === 0}
							isScriptActive={activeScriptCandidateId === candidate.id}
							onBook={onBook}
							onToggleScript={onToggleScript}
							onTogglePreview={onTogglePreview}
							onWhatsApp={onWhatsApp}
							onTelegram={onTelegram}
							onCopySms={onCopySms}
							onInviteCheckup={onInviteCheckup}
							onStatusUpdate={onStatusUpdate}
							clinicTimezone={clinicTimezone}
						/>
					))}
				</div>
			)}
		</div>
	);
};
