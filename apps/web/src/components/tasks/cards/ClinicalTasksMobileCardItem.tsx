import React from "react";
import { Check, Play, Trash2 } from "lucide-react";
import {
	OPEN_STATUSES,
	STATUS_LABELS,
	type ClinicalTask,
	type ClinicalTaskStatus,
} from "../clinicalTasksTypes";
import { getDeadlineBadge } from "../clinicalTasksPresets";
import { DenteBadge, DenteButton } from "../../ui";

export interface ClinicalTasksMobileCardItemProps {
	readonly task: ClinicalTask;
	readonly completingTaskId: string | null;
	readonly deletingTaskId?: string | null | undefined;
	readonly onCompleteTask: (taskId: string) => void;
	readonly onUpdateTaskStatus?: ((taskId: string, status: ClinicalTaskStatus) => void) | undefined;
	readonly onDeleteTask?: ((taskId: string) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const ClinicalTasksMobileCardItem: React.FC<ClinicalTasksMobileCardItemProps> = ({
	task,
	completingTaskId,
	deletingTaskId,
	onCompleteTask,
	onUpdateTaskStatus,
	onDeleteTask,
	clinicTimezone,
}) => {
	const isOpen = OPEN_STATUSES.has(task.status);
	const badge = getDeadlineBadge(task.dueAt, clinicTimezone);
	const isCurrentCompleting = completingTaskId === task.id;
	const isCurrentDeleting = deletingTaskId === task.id;

	return (
		<div
			className={`grouped-list-card mobile-task-card ${
				isOpen && badge.isOverdue ? "mobile-task-card--overdue" : ""
			}`}
			data-testid={`mobile-task-card-${task.id}`}
			style={{ minHeight: "56px" }}
		>
			<DenteButton
				variant={isOpen ? "secondary" : "ghost"}
				size="md"
				className={`!p-0 shrink-0 ${!isOpen ? "text-[var(--ok-fg)]" : ""}`}
				data-testid={`mobile-checkbox-${task.id}`}
				onClick={() => {
					if (isOpen) void onCompleteTask(task.id);
				}}
				aria-label={isOpen ? "Завершить задачу" : "Задача выполнена"}
				style={{ minWidth: "44px", minHeight: "44px" }}
				leftIcon={!isOpen ? <Check className="w-5 h-5" strokeWidth={2.5} /> : undefined}
			/>

			<div className="flex-1 min-w-0">
				<div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
					<span className={!isOpen ? "task-title-text--completed" : "task-title-text"} style={{ fontSize: "0.95rem" }}>
						{task.title}
					</span>

					<DenteBadge tone={badge.isOverdue ? "danger" : badge.tone === "warning" ? "warning" : "neutral"}>
						{badge.label}
					</DenteBadge>
				</div>

				{task.description ? (
					<p className="ops-note break-words m-0 mb-1.5 text-xs leading-snug">
						{task.description}
					</p>
				) : null}

				<div className="flex items-center justify-between gap-2 mt-1.5 pt-1.5 border-t border-dashed border-[var(--line)]">
					<DenteBadge tone={isOpen ? "warning" : "success"}>
						{STATUS_LABELS[task.status] ?? task.status}
					</DenteBadge>

					<div className="flex items-center gap-1.5">
						{isOpen && task.status === "pending" && onUpdateTaskStatus ? (
							<DenteButton
								variant="ghost"
								size="md"
								data-testid={`mobile-btn-start-${task.id}`}
								onClick={() => void onUpdateTaskStatus(task.id, "in_progress")}
								aria-label="Взять задачу в работу"
								style={{ minHeight: "44px", minWidth: "44px" }}
								leftIcon={<Play className="w-4 h-4" strokeWidth={1.75} />}
							/>
						) : null}
						{isOpen ? (
							<DenteButton
								variant="secondary"
								size="md"
								data-testid={`mobile-btn-complete-${task.id}`}
								onClick={() => void onCompleteTask(task.id)}
								style={{ minHeight: "44px", minWidth: "44px" }}
								leftIcon={<Check className="w-4 h-4" strokeWidth={1.75} />}
							>
								{isCurrentCompleting ? "Завершаю…" : "Выполнено"}
							</DenteButton>
						) : null}
						{onDeleteTask ? (
							<DenteButton
								variant="ghost"
								size="md"
								loading={isCurrentDeleting}
								data-testid={`mobile-btn-delete-${task.id}`}
								onClick={() => void onDeleteTask(task.id)}
								aria-label="Удалить задачу"
								className="text-[var(--ink-muted)] hover:text-[var(--danger)]"
								style={{ minHeight: "44px", minWidth: "44px" }}
								leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
							/>
						) : null}
					</div>
				</div>
			</div>
		</div>
	);
};
