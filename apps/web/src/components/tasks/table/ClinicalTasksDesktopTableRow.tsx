import React from "react";
import { Check, CheckCircle2 } from "lucide-react";
import {
	OPEN_STATUSES,
	STATUS_LABELS,
	type ClinicalTask,
} from "../clinicalTasksTypes";
import { getDeadlineBadge } from "../clinicalTasksPresets";
import { DenteBadge, DenteButton } from "../../ui";

export interface ClinicalTasksDesktopTableRowProps {
	readonly task: ClinicalTask;
	readonly completingTaskId: string | null;
	readonly onCompleteTask: (taskId: string) => void;
}

export const TaskTitleCheckboxCell: React.FC<{
	readonly task: ClinicalTask;
	readonly onCompleteTask: (taskId: string) => void;
}> = ({ task, onCompleteTask }) => {
	const isOpen = OPEN_STATUSES.has(task.status);
	return (
		<div className="flex items-start gap-2 min-w-0">
			<DenteButton
				variant={isOpen ? "secondary" : "ghost"}
				size="sm"
				className={`!w-7 !h-7 !min-w-[28px] !p-0 shrink-0 ${!isOpen ? "text-[var(--ok-fg)]" : ""}`}
				data-testid={`btn-complete-checkbox-${task.id}`}
				aria-label={isOpen ? "Отметить выполненной" : "Задача выполнена"}
				onClick={() => {
					if (isOpen) void onCompleteTask(task.id);
				}}
				leftIcon={!isOpen ? <Check className="w-3.5 h-3.5" strokeWidth={2.5} /> : undefined}
			/>
			<div className="min-w-0 flex-1">
				<span className={`truncate block ${!isOpen ? "line-through text-[var(--ink-muted)]" : "font-medium text-[var(--ink)]"}`}>
					{task.title}
				</span>
				{task.description ? (
					<span className="ops-note break-words block mt-0.5 text-xs">
						{task.description}
					</span>
				) : null}
			</div>
		</div>
	);
};

export const TaskCompletionActionCell: React.FC<ClinicalTasksDesktopTableRowProps> = ({
	task,
	completingTaskId,
	onCompleteTask,
}) => {
	const isOpen = OPEN_STATUSES.has(task.status);
	const isCurrentCompleting = completingTaskId === task.id;
	if (!isOpen) {
		return (
			<span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1.5">
				<CheckCircle2 className="w-4 h-4 text-[var(--ok-fg)]" strokeWidth={1.75} />
				<span>Выполнена</span>
			</span>
		);
	}
	return (
		<DenteButton
			variant="secondary"
			size="sm"
			data-testid={`btn-complete-task-${task.id}`}
			onClick={() => void onCompleteTask(task.id)}
			title="Завершить задачу"
			leftIcon={<Check className="w-3.5 h-3.5" strokeWidth={1.75} />}
		>
			{isCurrentCompleting ? "Завершаю…" : "Выполнено"}
		</DenteButton>
	);
};

export const ClinicalTasksDesktopTableRow: React.FC<ClinicalTasksDesktopTableRowProps> = ({
	task,
	completingTaskId,
	onCompleteTask,
}) => {
	const isOpen = OPEN_STATUSES.has(task.status);
	const badge = getDeadlineBadge(task.dueAt);

	return (
		<div
			data-testid={`task-row-${task.id}`}
			className={`flex items-center justify-between gap-3 py-2 ${isOpen && badge.isOverdue ? "tasks-overdue-row" : ""}`}
		>
			<TaskTitleCheckboxCell task={task} onCompleteTask={onCompleteTask} />
			<div className="flex items-center gap-2 shrink-0">
				<DenteBadge tone={badge.isOverdue ? "danger" : badge.tone === "warning" ? "warning" : "neutral"}>
					{badge.label}
				</DenteBadge>
				<DenteBadge tone={isOpen ? "warning" : "success"}>
					{STATUS_LABELS[task.status] ?? task.status}
				</DenteBadge>
				<TaskCompletionActionCell
					task={task}
					completingTaskId={completingTaskId}
					onCompleteTask={onCompleteTask}
				/>
			</div>
		</div>
	);
};
