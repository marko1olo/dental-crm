import type React from "react";
import { LayoutGrid, List, Search, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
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
}) => {
	return (
		<div className="recall-filters-row">
			<div className="recall-search-input-wrap">
				<Search size={15} className="recall-search-icon" aria-hidden="true" />
				<input
					type="search"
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
				<select
					className="recall-filter-select w-full sm:w-auto min-w-0"
					data-testid="doctor-filter-select"
					value={selectedDoctorId}
					onChange={(e) => onDoctorChange(e.target.value)}
				>
					<option value="all">Все врачи</option>
					{uniqueDoctors.map((d) => (
						<option key={d.id} value={d.id}>{d.name}</option>
					))}
				</select>

				<select
					className="recall-filter-select w-full sm:w-auto min-w-0"
					data-testid="period-filter-select"
					value={selectedPeriod}
					onChange={(e) => onPeriodChange(toRecallPeriodFilter(e.target.value))}
				>
					<option value="all">Все периоды</option>
					<option value="overdue">Просрочено</option>
					<option value="this_month">Текущий месяц</option>
					<option value="next_month">Следующий месяц</option>
					<option value="next_30_days">Ближайшие 30 дней</option>
				</select>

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
