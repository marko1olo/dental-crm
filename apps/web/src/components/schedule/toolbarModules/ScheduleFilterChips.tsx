import React from "react";
import { Users, Armchair } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatChairSpecialtyLabel } from "./toolbarConstants";
import { formatDoctorShortName } from "../rosterMath/timeSlotGeometry";
import type { ScheduleChair } from "./toolbarTypes";

export interface ScheduleFilterChipsProps {
	isAllActive: boolean;
	onResetAll: () => void;
	queueCounts?: {
		all?: number;
		arrived?: number;
		inTreatment?: number;
		awaitingPayment?: number;
	} | undefined;
	displayChairs: readonly ScheduleChair[];
	chairFilterId: string | null;
	onSelectChair: (chairId: string | null) => void;
	hasMultipleDoctors: boolean;
	activeDoctors: Array<{ id: string; fullName?: string | undefined }>;
	doctorFilterId: string | null;
	onSelectDoctor: (doctorId: string | null) => void;
	hasMultipleChairs: boolean;
	myChair: ScheduleChair | null;
	isMyChairActive: boolean;
	onSelectMyChair: () => void;
	onToggleConfirmations?: (() => void) | undefined;
	onOpenAddChair: () => void;
	activeFilterSummary?: React.ReactNode | undefined;
}

export function ScheduleFilterChips({
	isAllActive,
	onResetAll,
	queueCounts,
	displayChairs,
	chairFilterId,
	onSelectChair,
	hasMultipleDoctors,
	activeDoctors,
	doctorFilterId,
	onSelectDoctor,
	hasMultipleChairs,
	myChair,
	isMyChairActive,
	onSelectMyChair,
	onToggleConfirmations: _onToggleConfirmations,
	onOpenAddChair,
	activeFilterSummary,
}: ScheduleFilterChipsProps) {
	return (
		<div
			className="schedule-filter-chips order-3 basis-full w-full hidden sm:flex items-center gap-2 flex-wrap whitespace-normal pt-1.5 border-t border-[var(--line-subtle,var(--line))]/60 min-w-0"
		>
			{/* Чип «Все записи» (сброс фильтров) */}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="schedule-status-filter-all"
				leftIcon={<Users size={12} className="shrink-0 opacity-70" />}
				className={`secondary-button quick-chip${isAllActive ? " active" : ""} dente-filter-chip rounded-full ${
					isAllActive
						? "font-bold bg-[var(--paper)] text-[var(--ink)] shadow-2xs"
						: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
				}`}
				onClick={onResetAll}
				title="Все записи смены"
				aria-label="Фильтр: Все записи"
				aria-pressed={isAllActive}
			>
				<span className="inline-flex items-center gap-1.5">
					<span className="font-semibold whitespace-nowrap">Все записи</span>
					{queueCounts?.all !== undefined && (
						<span
							data-testid="schedule-queue-count-all"
							className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-[var(--line)]/60 text-[var(--muted)] whitespace-nowrap"
						>
							{queueCounts.all}
						</span>
					)}
				</span>
			</DenteButton>

			{/* Чипы кабинетов / кресел */}
			{displayChairs.map((chair) => {
				const specName = formatChairSpecialtyLabel(chair?.specialization);
				const chairLabel = specName && !chair.name.includes("(") ? `${chair.name} (${specName})` : chair?.name || "Кресло";
				const isActive = chairFilterId === chair.id;

				return (
					<DenteButton
						key={chair.id}
						type="button"
						variant="secondary"
						size="sm"
						data-testid={`chair-view-badge-${chair.id}`}
						leftIcon={<Armchair size={12} className="shrink-0 opacity-70" />}
						className={`secondary-button quick-chip${isActive ? " active" : ""} dente-filter-chip schedule-overflow-chip-2xl rounded-full ${
							isActive
								? "font-bold bg-[var(--paper)] text-[var(--ink)] shadow-2xs"
								: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
						onClick={() => onSelectChair(isActive ? null : chair.id)}
						title={`Фильтр по кабинету / креслу: ${chairLabel}${chair.room ? ` (${chair.room})` : ""}`}
						aria-label={`Фильтр по кабинету / креслу: ${chairLabel}`}
					>
						{chairLabel}
					</DenteButton>
				);
			})}

			{/* Чипы врачей */}
			{hasMultipleDoctors &&
				activeDoctors.map((doc) => {
					const shortDocName = formatDoctorShortName(doc.fullName || "Врач");
					const isActive = doctorFilterId === doc.id;

					return (
						<DenteButton
							key={doc.id}
							type="button"
							variant="secondary"
							size="sm"
							className={`secondary-button quick-chip${isActive ? " active" : ""} dente-filter-chip schedule-doctor-chip rounded-full ${
								isActive
									? "font-bold bg-[var(--paper)] text-[var(--ink)] shadow-2xs"
									: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
							}`}
							onClick={() => onSelectDoctor(isActive ? null : doc.id)}
							title={`Фильтр по врачу: ${doc.fullName}`}
						>
							{shortDocName}
						</DenteButton>
					);
				})}

			{/* Моё кресло */}
			{hasMultipleChairs && myChair && (() => {
				const cleanChairName = myChair.name.replace(/\s*\(.*\)/, "").trim();
				return (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Armchair size={12} className="shrink-0 text-current" />}
						className={`secondary-button quick-chip${isMyChairActive ? " active" : ""} dente-filter-chip schedule-my-chair-chip rounded-full min-h-[44px] min-w-[44px] sm:min-h-[30px] sm:h-[30px] ${
							isMyChairActive
								? "font-bold bg-[var(--paper)] text-[var(--ink)] shadow-2xs"
								: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
						onClick={onSelectMyChair}
						title={`Моё дежурное кресло: ${cleanChairName}`}
						aria-label={`Моё дежурное кресло: ${cleanChairName}`}
						data-testid="schedule-my-chair-btn"
					>
						Моё кресло ({cleanChairName})
					</DenteButton>
				);
			})()}

			{/* Кнопка быстрого добавления кресла «+ Кресло» */}
			{hasMultipleChairs && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenAddChair}
					className="secondary-button schedule-add-chair-chip-btn dente-filter-chip rounded-full border-dashed min-h-[44px] min-w-[44px] sm:min-h-[30px] sm:h-[30px] bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--muted)] hover:text-[var(--ink)]"
					title="Добавить кресло в расписание"
					aria-label="Добавить кресло в расписание"
					data-testid="schedule-add-chair-btn"
				>
					+ Кресло
				</DenteButton>
			)}

			{activeFilterSummary}
		</div>
	);
}
