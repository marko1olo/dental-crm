import * as React from "react";
import { CheckCircle2, Search, X } from "lucide-react";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteInput } from "../../../components/ui/DenteInput";
import { DenteSelect } from "../../../components/ui/DenteSelect";
import { type PipelineStageFilter, STAGE_CONFIG } from "./types";

export interface TreatmentPipelineToolbarProps {
	searchQuery: string;
	onSearchQueryChange: (query: string) => void;
	selectedStage: PipelineStageFilter;
	onResetStageFilter: () => void;
	selectedDoctorId: string;
	onDoctorIdChange: (doctorId: string) => void;
	accumulatedDoctors: Array<{ id: string; name: string }>;
	dropoutMessage?: string | null | undefined;
	onDismissDropoutMessage?: (() => void) | undefined;
}

export const TreatmentPipelineToolbar: React.FC<TreatmentPipelineToolbarProps> = ({
	searchQuery,
	onSearchQueryChange,
	selectedStage,
	onResetStageFilter,
	selectedDoctorId,
	onDoctorIdChange,
	accumulatedDoctors,
	dropoutMessage,
	onDismissDropoutMessage,
}) => {
	return (
		<div className="space-y-3">
			{/* Dropout Banner Alert */}
			{dropoutMessage && (
				<div
					className="p-3 bg-[var(--warn-bg)] border border-[var(--warn-border)] rounded-2xl flex items-center justify-between gap-3 text-xs text-[var(--warn-fg)]"
					data-testid="pipeline-dropout-alert-banner"
				>
					<div className="flex items-center gap-2">
						<CheckCircle2 className="w-4 h-4 text-current shrink-0" />
						<span className="font-medium">{dropoutMessage}</span>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onDismissDropoutMessage}
						title="Скрыть уведомление"
						aria-label="Скрыть уведомление"
						className="!text-[var(--warn-fg)] hover:!bg-transparent hover:opacity-80"
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>
			)}

			{/* Filter & Search Bar */}
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-2.5 sm:p-3 bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-sm">
				{/* Search Field */}
				<div className="relative flex-1 max-w-md">
					<DenteInput
						type="text"
						leftIcon={<Search className="w-4 h-4" aria-hidden="true" />}
						value={searchQuery}
						onChange={(e) => onSearchQueryChange(e.target.value)}
						placeholder="Имя, телефон или план..."
						className="w-full h-11 md:h-9 min-h-[44px] md:min-h-[36px] pl-10 pr-4 text-xs rounded-xl border border-[var(--line)] bg-[var(--bg)] text-[var(--text)] focus:border-[var(--primary)] outline-none transition"
						data-testid="pipeline-search-input"
					/>
				</div>

				<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
					{/* Active stage filter reset pill */}
					{selectedStage !== "all" && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onResetStageFilter}
							className="!bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--teal-border)]"
							title="Сбросить фильтр этапа"
							data-testid="pipeline-stage-filter-reset"
							rightIcon={<X className="w-3.5 h-3.5 shrink-0" />}
						>
							Этап: {STAGE_CONFIG[selectedStage]?.title || selectedStage}
						</DenteButton>
					)}

					{/* Doctor selection filter - preserved across filtering (Red Team Trap 3) */}
					<div className="relative w-full sm:w-auto">
						<DenteSelect
							testId="pipeline-doctor-filter-select"
							value={selectedDoctorId}
							onChange={(next) => onDoctorIdChange(next)}
							options={[
								{ value: "all", label: "Все лечащие врачи" },
								...accumulatedDoctors.map((doc) => ({ value: doc.id, label: doc.name })),
							]}
						/>
					</div>
				</div>
			</div>
		</div>
	);
};
