import React, { useMemo, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import {
	type ClinicalTasksTableProps,
	type TaskDeadlineFilter,
} from "./clinicalTasksTypes";
import {
	countTasksByDeadline,
	filterTasksByDeadline,
} from "./clinicalTasksPresets";
import { useAppStore } from "../../store/appStore";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { ClinicalTasksToolbar } from "./ClinicalTasksToolbar";
import { ClinicalTaskCreateDrawer } from "./ClinicalTaskCreateDrawer";
import { ClinicalTasksDesktopTable } from "./ClinicalTasksDesktopTable";
import { ClinicalTasksMobileCards } from "./ClinicalTasksMobileCards";
import "./ClinicalTasksTable.css";

export const ClinicalTasksTable: React.FC<ClinicalTasksTableProps> = ({
	visibleTasks,
	completingTaskId,
	deletingTaskId,
	onCompleteTask,
	onUpdateTaskStatus,
	onDeleteTask,
	onAddTask,
	patientId,
	patientName,
	assignedDoctorId,
	clinicTimezone,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const storeClinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const effectiveClinicTimezone =
		clinicTimezone ?? appLogic?.dashboard?.clinicSettings?.profile?.timezone ?? storeClinicTimezone;
	const [deadlineFilter, setDeadlineFilter] = useState<TaskDeadlineFilter>("all");
	const [isAddingTask, setIsAddingTask] = useState(false);

	// Подсчет счетчиков дедлайнов для чипов
	const counts = useMemo(
		() => countTasksByDeadline(visibleTasks, effectiveClinicTimezone),
		[visibleTasks, effectiveClinicTimezone],
	);

	// Фильтрация по дедлайну
	const filteredTasks = useMemo(
		() => filterTasksByDeadline(visibleTasks, deadlineFilter, effectiveClinicTimezone),
		[visibleTasks, deadlineFilter, effectiveClinicTimezone],
	);

	return (
		<div className="clinical-tasks-hub" data-testid="clinical-tasks-hub">
			{/* Верхняя панель управления: Фильтры по дедлайну + кнопка «+ Новая задача» */}
			<ClinicalTasksToolbar
				deadlineFilter={deadlineFilter}
				onSelectDeadlineFilter={setDeadlineFilter}
				counts={counts}
				isAddingTask={isAddingTask}
				onToggleAddingTask={() => setIsAddingTask((prev) => !prev)}
			/>

			{/* Компактная форма 1-клик добавления задачи */}
			{isAddingTask ? (
				<ClinicalTaskCreateDrawer
					patientId={patientId}
					patientName={patientName}
					onAddTask={onAddTask}
					onClose={() => setIsAddingTask(false)}
				/>
			) : null}

			{/* Пустое состояние в выбранном фильтре */}
			{filteredTasks.length === 0 ? (
				<div
					className="clinical-tasks-empty"
					data-testid="clinical-tasks-empty"
				>
					<CheckCircle2 size={28} className="clinical-tasks-empty-icon" />
					<p style={{ margin: 0, fontWeight: 500 }}>
						{deadlineFilter === "today"
							? "На сегодня открытых задач нет — все напоминания выполнены."
							: deadlineFilter === "tomorrow"
								? "На завтра запланированных задач нет."
								: deadlineFilter === "overdue"
									? "Просроченных задач нет — график лечения соблюдается."
									: "Клинических задач пока нет. Выберите пресет выше или добавьте задачу кнопкой."}
					</p>
				</div>
			) : null}

			{/* ДЕСКТОПНЫЙ ВИД: Таблица задач (>768px) */}
			{filteredTasks.length > 0 ? (
				<ClinicalTasksDesktopTable
					tasks={filteredTasks}
					completingTaskId={completingTaskId}
					deletingTaskId={deletingTaskId}
					onCompleteTask={onCompleteTask}
					onUpdateTaskStatus={onUpdateTaskStatus}
					onDeleteTask={onDeleteTask}
					clinicTimezone={effectiveClinicTimezone}
				/>
			) : null}

			{/* МОБИЛЬНЫЙ ВИД: Grouped List Cards (Apple HIG, <= 768px) */}
			{filteredTasks.length > 0 ? (
				<ClinicalTasksMobileCards
					tasks={filteredTasks}
					completingTaskId={completingTaskId}
					deletingTaskId={deletingTaskId}
					onCompleteTask={onCompleteTask}
					onUpdateTaskStatus={onUpdateTaskStatus}
					onDeleteTask={onDeleteTask}
					clinicTimezone={effectiveClinicTimezone}
				/>
			) : null}
		</div>
	);
};

export default ClinicalTasksTable;
