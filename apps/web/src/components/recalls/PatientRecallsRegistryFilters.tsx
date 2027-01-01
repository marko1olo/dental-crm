import type React from "react";
import { LayoutGrid, List, Search, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";
import type { RecallPeriodFilter } from "./patientRecallEngine";

const RECALL_PERIOD_FILTERS: readonly RecallPeriodFilter[] = [
	"all", "overdue", "this_month", "next_month", "next_30_days",
];

function toRecallPeriodFilter(value: string): RecallPeriodFilter {
	for (const f of RECALL_PERIOD_FILTERS) {
		if (f === value) return f;
	}
	return "all";
}

export interface PatientRecallsRegistryFiltersProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly uniqueDoctors: readonly { readonly id: string; readonly name: string }[];
	readonly selectedDoctorId: string | "all";
	readonly onDoctorChange: (id: string | "all") => void;
	readonly selectedPeriod: RecallPeriodFilter;
	readonly onPeriodChange: (p: RecallPeriodFilter) => void;
	readonly viewMode?: "list" | "kanban" | undefined;
	readonly onViewModeChange?: ((mode: "list" | "kanban") => void) | undefined;
	readonly hideSearchOnMobile?: boolean | undefined;
}

export const PatientRecallsRegistryFilters: React.FC<PatientRecallsRegistryFiltersProps> = ({
	searchQuery,
	onSearchChange,
	uniqueDoctors,
	selectedDoctorId,
	onDoctorChange,
	selectedPeriod,
	onPeriodChange,
	viewMode = "list",
	onViewModeChange,
	hideSearchOnMobile = false,
}) => {
	return (
		<div className="recall-filters-row">
			<div className={`recall-search-input-wrap ${hideSearchOnMobile ? "hidden md:block" : ""}`}>
				<DenteInput
					type="search"
					leftIcon={<Search size={15} aria-hidden="true" />}
					className="recall-search-input max-md:min-h-[44px] max-md:h-11"
					placeholder="Поиск по пациенту, телефону или врачу..."
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
				/>
				{searchQuery && (
					<DenteButton variant="ghost" size="sm" onClick={() => onSearchChange("")} className="dente-search-clear h-auto min-h-0 p-1" aria-label="Очистить поиск">
						<X size={13} />
					</DenteButton>
				)}
			</div>

			<div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
				<div className="w-full sm:w-auto min-w-0">
					<DenteSelect
						testId="doctor-filter-select"
						value={selectedDoctorId}
						onChange={(next) => onDoctorChange(next)}
						options={[
							{ value: "all", label: "Все врачи" },
							...uniqueDoctors.map((d) => ({ value: d.id, label: d.name })),
						]}
					/>
				</div>

				<div className="w-full sm:w-auto min-w-0">
					<DenteSelect
						testId="period-filter-select"
						value={selectedPeriod}
						onChange={(next) => onPeriodChange(toRecallPeriodFilter(next))}
						options={[
							{ value: "all", label: "Все периоды" },
							{ value: "overdue", label: "Просрочено" },
							{ value: "this_month", label: "Текущий месяц" },
							{ value: "next_month", label: "Следующий месяц" },
							{ value: "next_30_days", label: "Ближайшие 30 дней" },
						]}
					/>
				</div>

				<div className="recall-view-mode-toggle dente-segmented-bar col-span-2 sm:col-auto grid grid-cols-2 sm:inline-flex w-full sm:w-auto" role="tablist" aria-label="Режим отображения">
					<DenteButton
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={viewMode === "list"}
						leftIcon={<List size={15} className="shrink-0" />}
						className={`recall-tab-btn whitespace-nowrap [&>span]:overflow-visible ${viewMode === "list" ? "active" : ""}`}
						data-testid="view-mode-table"
						onClick={() => onViewModeChange?.("list")}
						title="Список пациентов"
					>
						Список
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={viewMode === "kanban"}
						leftIcon={<LayoutGrid size={15} className="shrink-0" />}
						className={`recall-tab-btn whitespace-nowrap [&>span]:overflow-visible ${viewMode === "kanban" ? "active" : ""}`}
						data-testid="view-mode-kanban"
						onClick={() => onViewModeChange?.("kanban")}
						title="Канбан-доска"
					>
						Канбан
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
