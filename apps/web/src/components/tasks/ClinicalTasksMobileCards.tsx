import React from "react";
import type { ClinicalTask, ClinicalTaskStatus } from "./clinicalTasksTypes";
import { ClinicalTasksMobileCardItem } from "./cards/ClinicalTasksMobileCardItem";

export interface ClinicalTasksMobileCardsProps {
	readonly tasks: readonly ClinicalTask[];
	readonly completingTaskId: string | null;
	readonly deletingTaskId?: string | null | undefined;
	readonly onCompleteTask: (taskId: string) => void;
	readonly onUpdateTaskStatus?: ((taskId: string, status: ClinicalTaskStatus) => void) | undefined;
	readonly onDeleteTask?: ((taskId: string) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const ClinicalTasksMobileCards: React.FC<ClinicalTasksMobileCardsProps> = ({
	tasks,
	completingTaskId,
	deletingTaskId,
	onCompleteTask,
	onUpdateTaskStatus,
	onDeleteTask,
	clinicTimezone,
}) => {
	return (
		<div
			className="clinical-tasks-mobile-cards"
			data-testid="clinical-tasks-mobile-cards"
		>
			{tasks.map((task) => (
				<ClinicalTasksMobileCardItem
					key={`mobile-${task.id}`}
					task={task}
					completingTaskId={completingTaskId}
					deletingTaskId={deletingTaskId}
					onCompleteTask={onCompleteTask}
					onUpdateTaskStatus={onUpdateTaskStatus}
					onDeleteTask={onDeleteTask}
					clinicTimezone={clinicTimezone}
				/>
			))}
		</div>
	);
};
