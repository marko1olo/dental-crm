import React from "react";
import { DenteSegmented } from "../../ui";

export interface ClinicalTasksFilterStripProps {
	readonly filterStatus: "open" | "completed" | "all";
	readonly onSelectFilterStatus: (status: "open" | "completed" | "all") => void;
	readonly openCount: number;
	readonly closedCount: number;
	readonly totalCount: number;
}

export const ClinicalTasksFilterStrip: React.FC<ClinicalTasksFilterStripProps> = ({
	filterStatus,
	onSelectFilterStatus,
	openCount,
	closedCount,
	totalCount,
}) => {
	return (
		<div className="mb-2 flex items-center justify-between gap-2">
			<DenteSegmented<"open" | "completed" | "all">
				ariaLabel="Фильтр статуса задач"
				size="sm"
				value={filterStatus}
				onChange={onSelectFilterStatus}
				options={[
					{ value: "open", label: `К исполнению (${openCount})` },
					{ value: "completed", label: `Выполнено (${closedCount})` },
					{ value: "all", label: `Все (${totalCount})` },
				]}
			/>
		</div>
	);
};
