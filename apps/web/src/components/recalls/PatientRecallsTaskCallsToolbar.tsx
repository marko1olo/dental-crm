import type React from "react";
import { Search, X } from "lucide-react";
import { CLINICAL_TASK_CALLS_CATALOG, type ClinicalTaskCallType } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import type { TaskCallCandidateItem } from "./PatientRecallsTaskCallsTab";

export interface PatientRecallsTaskCallsToolbarProps {
	readonly searchQuery: string;
	readonly onSearchQueryChange: (query: string) => void;
	readonly selectedTaskCallType: ClinicalTaskCallType | "all";
	readonly onSelectTaskCallType: (type: ClinicalTaskCallType | "all") => void;
	readonly activeTaskCallScriptType: ClinicalTaskCallType | null;
	readonly onToggleTaskCallScriptType: (type: ClinicalTaskCallType | null) => void;
	readonly taskCallCandidates: readonly TaskCallCandidateItem[];
}

export const PatientRecallsTaskCallsToolbar: React.FC<PatientRecallsTaskCallsToolbarProps> = ({
	searchQuery,
	onSearchQueryChange,
	selectedTaskCallType,
	onSelectTaskCallType,
	activeTaskCallScriptType,
	onToggleTaskCallScriptType,
	taskCallCandidates,
}) => {
	const btnCls = "recall-action-btn border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] font-bold rounded-lg px-2.5 py-1.5 shadow-2xs hover:border-[var(--primary)] transition-colors";

	return (
		<div className="recall-toolbar">
			<div className="recall-toolbar-top">
				<div className="recall-search-input-wrap">
					<label htmlFor="task-call-search-input" className="sr-only">Поиск по пациенту, телефону или врачу</label>
					<DenteInput
						id="task-call-search-input"
						type="search"
						leftIcon={<Search size={15} aria-hidden="true" />}
						className="recall-search-input max-md:min-h-[44px] max-md:h-11"
						placeholder="Поиск по пациенту, телефону или врачу..."
						value={searchQuery}
						onChange={(e) => onSearchQueryChange(e.target.value)}
					/>
					{searchQuery && (
						<DenteButton variant="ghost" size="sm" onClick={() => onSearchQueryChange("")} className="dente-search-clear h-auto min-h-0 p-1" aria-label="Очистить поиск">
							<X size={13} />
						</DenteButton>
					)}
				</div>

				{activeTaskCallScriptType && (
					<DenteButton variant="secondary" size="lg" onClick={() => onToggleTaskCallScriptType(null)} className={btnCls}>
						Скрыть речевой скрипт
					</DenteButton>
				)}
			</div>

			<div className="recall-status-chips" role="radiogroup" aria-label="Фильтр по типам сервисных звонков">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="chip-task-call-all"
					className={`recall-chip font-semibold rounded-lg px-2.5 hover:border-[var(--primary)] ${selectedTaskCallType === "all" ? "active" : ""}`}
					onClick={() => onSelectTaskCallType("all")}
				>
					<span>Все задачи</span>{" "}
					<span className="recall-chip-badge">{taskCallCandidates.length}</span>
				</DenteButton>

				{CLINICAL_TASK_CALLS_CATALOG.map((cat) => {
					const count = taskCallCandidates.filter((item) => item.taskType === cat.type).length;
					return (
						<DenteButton
							key={cat.type}
							variant="secondary"
							size="sm"
							data-testid={`chip-task-call-${cat.type}`}
							className={`recall-chip font-semibold rounded-lg px-2.5 hover:border-[var(--primary)] ${selectedTaskCallType === cat.type ? "active" : ""}`}
							onClick={() => onSelectTaskCallType(cat.type)}
						>
							<span>{cat.shortLabelRu}</span>{" "}
							{count > 0 && <span className="recall-chip-badge">{count}</span>}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
