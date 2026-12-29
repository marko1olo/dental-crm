import React from "react";
import { AlertTriangle, Calendar, Clock, Plus, X } from "lucide-react";
import type { TaskDeadlineFilter } from "./clinicalTasksTypes";
import { DenteButton } from "../ui";
import { CopilotContextActionButton } from "../copilot/CopilotContextActionButton";

export interface ClinicalTasksToolbarProps {
	readonly deadlineFilter: TaskDeadlineFilter;
	readonly onSelectDeadlineFilter: (filter: TaskDeadlineFilter) => void;
	readonly counts: {
		readonly all: number;
		readonly today: number;
		readonly tomorrow: number;
		readonly overdue: number;
	};
	readonly isAddingTask: boolean;
	readonly onToggleAddingTask: () => void;
}

export const ClinicalTasksToolbar: React.FC<ClinicalTasksToolbarProps> = ({
	deadlineFilter,
	onSelectDeadlineFilter,
	counts,
	isAddingTask,
	onToggleAddingTask,
}) => {
	const chipClass = (active: boolean) =>
		active ? "border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]" : "";

	return (
		<div className="clinical-tasks-hub-header">
			{/* Чипы фильтрации по срокам выполнения задач */}
			<div
				className="deadline-filter-chips"
				role="group"
				aria-label="Фильтры по срокам задач"
			>
				<DenteButton
					variant={deadlineFilter === "all" ? "secondary" : "ghost"}
					size="sm"
					className={chipClass(deadlineFilter === "all")}
					data-testid="filter-deadline-all"
					onClick={() => onSelectDeadlineFilter("all")}
				>
					<span>Все</span>
					<span className="deadline-chip-count">{counts.all}</span>
				</DenteButton>

				<DenteButton
					variant={deadlineFilter === "today" ? "secondary" : "ghost"}
					size="sm"
					className={chipClass(deadlineFilter === "today")}
					data-testid="filter-deadline-today"
					onClick={() => onSelectDeadlineFilter("today")}
					leftIcon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					<span>Сегодня</span>
					<span className="deadline-chip-count">{counts.today}</span>
				</DenteButton>

				<DenteButton
					variant={deadlineFilter === "tomorrow" ? "secondary" : "ghost"}
					size="sm"
					className={chipClass(deadlineFilter === "tomorrow")}
					data-testid="filter-deadline-tomorrow"
					onClick={() => onSelectDeadlineFilter("tomorrow")}
					leftIcon={<Calendar className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					<span>Завтра</span>
					<span className="deadline-chip-count">{counts.tomorrow}</span>
				</DenteButton>

				<DenteButton
					variant={deadlineFilter === "overdue" ? "secondary" : "ghost"}
					size="sm"
					className={
						deadlineFilter === "overdue"
							? "border-[var(--bad-fg)] bg-[var(--bad-bg)] text-[var(--bad-fg)]"
							: counts.overdue > 0
								? "text-[var(--bad-fg)]"
								: ""
					}
					data-testid="filter-deadline-overdue"
					onClick={() => onSelectDeadlineFilter("overdue")}
					leftIcon={counts.overdue > 0 ? <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} /> : undefined}
				>
					<span>Просрочено</span>
					<span className="deadline-chip-count">{counts.overdue}</span>
				</DenteButton>
			</div>

			{/* Действия: разбор с ассистентом + добавление задачи */}
			<div className="flex items-center gap-2 shrink-0 max-sm:w-full">
				<CopilotContextActionButton
					variant="secondary"
					size="md"
					label="Разобрать задачи"
					shortLabel="Ассистент"
					iconOnlyOnMobile
					title="Спросить ассистента по открытым и просроченным задачам"
					prompt={`Разбери открытые задачи на сегодня (всего: ${counts.all}, на сегодня: ${counts.today}, на завтра: ${counts.tomorrow}, просрочено: ${counts.overdue}) и расставь приоритеты с учётом просрочек.`}
					sourceView="shift"
					focusedEntity={{
						kind: "task",
						id: deadlineFilter !== "all" ? deadlineFilter : null,
						label: "Задачи клиники",
						summary: `Всего: ${counts.all}, сегодня: ${counts.today}, просрочено: ${counts.overdue}`,
					}}
					data-testid="btn-tasks-ask-copilot"
				/>

				<DenteButton
					variant="secondary"
					size="md"
					className="max-sm:flex-1"
					data-testid="btn-add-quick-task"
					onClick={onToggleAddingTask}
					leftIcon={isAddingTask ? <X className="w-4 h-4" strokeWidth={1.75} /> : <Plus className="w-4 h-4" strokeWidth={1.75} />}
				>
					{isAddingTask ? "Скрыть форму" : "Новая задача"}
				</DenteButton>
			</div>
		</div>
	);
};
