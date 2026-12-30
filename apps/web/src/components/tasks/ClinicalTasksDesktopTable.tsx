import React from "react";
import type { ClinicalTask, ClinicalTaskStatus } from "./clinicalTasksTypes";
import { TaskCompletionActionCell, TaskTitleCheckboxCell } from "./table/ClinicalTasksDesktopTableRow";
import { OPEN_STATUSES, STATUS_LABELS } from "./clinicalTasksTypes";
import { getDeadlineBadge } from "./clinicalTasksPresets";
import { DenteBadge, DenteVirtualTable, type DenteVirtualColumn } from "../ui";

export interface ClinicalTasksDesktopTableProps {
	readonly tasks: readonly ClinicalTask[];
	readonly completingTaskId: string | null;
	readonly deletingTaskId?: string | null | undefined;
	readonly onCompleteTask: (taskId: string) => void;
	readonly onUpdateTaskStatus?: ((taskId: string, status: ClinicalTaskStatus) => void) | undefined;
	readonly onDeleteTask?: ((taskId: string) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const ClinicalTasksDesktopTable: React.FC<ClinicalTasksDesktopTableProps> = ({
	tasks,
	completingTaskId,
	deletingTaskId,
	onCompleteTask,
	onUpdateTaskStatus,
	onDeleteTask,
	clinicTimezone,
}) => {
	const columns: readonly DenteVirtualColumn<ClinicalTask>[] = [
		{
			key: "task",
			header: "Задача",
			widthClass: "w-[42%]",
			render: (task) => (
				<TaskTitleCheckboxCell
					task={task}
					onCompleteTask={onCompleteTask}
				/>
			),
		},
		{
			key: "dueAt",
			header: "Срок",
			widthClass: "w-[18%]",
			render: (task) => {
				const badge = getDeadlineBadge(task.dueAt, clinicTimezone);
				return (
					<DenteBadge tone={badge.isOverdue ? "danger" : badge.tone === "warning" ? "warning" : "neutral"}>
						{badge.label}
					</DenteBadge>
				);
			},
		},
		{
			key: "status",
			header: "Статус",
			widthClass: "w-[16%]",
			render: (task) => {
				const isOpen = OPEN_STATUSES.has(task.status);
				return (
					<DenteBadge tone={isOpen ? "warning" : "success"}>
						{STATUS_LABELS[task.status] ?? task.status}
					</DenteBadge>
				);
			},
		},
		{
			key: "action",
			header: "Действие",
			align: "right",
			widthClass: "w-[24%]",
			render: (task) => (
				<TaskCompletionActionCell
					task={task}
					completingTaskId={completingTaskId}
					deletingTaskId={deletingTaskId}
					onCompleteTask={onCompleteTask}
					onUpdateTaskStatus={onUpdateTaskStatus}
					onDeleteTask={onDeleteTask}
				/>
			),
		},
	];

	return (
		<div className="clinical-tasks-desktop-table ops-table-wrap">
			<DenteVirtualTable<ClinicalTask>
				rows={[...tasks]}
				columns={columns}
				getRowKey={(task) => task.id}
				rowHeightPx={64}
				containerHeightPx={420}
			/>
		</div>
	);
};
