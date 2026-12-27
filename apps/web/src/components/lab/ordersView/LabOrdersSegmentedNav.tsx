import React, { useMemo } from "react";
import { Columns3, FileCheck2, LayoutGrid, LayoutList, Shield } from "lucide-react";
import { DenteSegmented, DenteSelect, type DenteSegmentedOption } from "../../ui/index.js";
import type { LabOrdersSegmentedNavProps, LabOrdersViewMode } from "./types";

const VIEW_MODE_OPTIONS: readonly DenteSegmentedOption<LabOrdersViewMode>[] = [
	{
		value: "table",
		label: "Таблица",
		icon: <LayoutList className="w-3.5 h-3.5" />,
		testId: "lab-orders-view-table-btn",
	},
	{
		value: "cards",
		label: "Карточки",
		icon: <LayoutGrid className="w-3.5 h-3.5" />,
		testId: "lab-orders-view-cards-btn",
	},
	{
		value: "kanban",
		label: "Канбан",
		icon: <Columns3 className="w-3.5 h-3.5" />,
		testId: "lab-orders-view-kanban-btn",
	},
	{
		value: "settlements",
		label: "Сверка с лабораторией",
		icon: <FileCheck2 className="w-3.5 h-3.5" />,
		testId: "lab-orders-view-settlements-btn",
	},
	{
		value: "partners",
		label: "Партнёры",
		icon: <Shield className="w-3.5 h-3.5" />,
		testId: "lab-orders-view-partners-btn",
	},
];

export function LabOrdersSegmentedNav({
	canonicalFilters,
	statusFilter,
	onStatusFilterChange,
	stageCounts,
	viewMode,
	onViewModeChange,
}: LabOrdersSegmentedNavProps): React.JSX.Element {
	const showStageFilters = viewMode === "table" || viewMode === "cards" || viewMode === "kanban";

	const stageOptions = useMemo<readonly DenteSegmentedOption<string>[]>(
		() =>
			canonicalFilters.map((f) => ({
				value: f.id,
				label: f.label,
				count: stageCounts[f.id] ?? 0,
				testId: `lab-status-filter-${f.id}`,
			})),
		[canonicalFilters, stageCounts],
	);

	const stageSelectOptions = useMemo(
		() =>
			canonicalFilters.map((f) => ({
				value: f.id,
				label: `${f.shortLabel || f.label} (${stageCounts[f.id] ?? 0})`,
			})),
		[canonicalFilters, stageCounts],
	);

	return (
		<div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-1.5 min-[1400px]:gap-2 py-0 min-[1400px]:py-0.5 w-full max-w-full">
			{showStageFilters && (
				<>
					<div className="lg:hidden w-[136px] shrink-0 max-[769px]:[&_button]:min-h-[44px] max-[769px]:[&_button]:h-11">
						<DenteSelect
							value={statusFilter}
							onChange={onStatusFilterChange}
							ariaLabel="Фильтр по этапу нарядов"
							options={stageSelectOptions}
						/>
					</div>
					<div className="hidden lg:block shrink-0">
						<DenteSegmented
							size="sm"
							ariaLabel="Фильтры этапов нарядов лаборатории"
							value={statusFilter}
							onChange={onStatusFilterChange}
							options={stageOptions}
							className="min-[1280px]:max-[1399px]:p-0.5 min-[1280px]:max-[1399px]:gap-0.5 min-[1280px]:max-[1399px]:[&_button]:px-2 min-[1280px]:max-[1399px]:[&_button]:gap-1"
						/>
					</div>
				</>
			)}

			<DenteSegmented
				size="sm"
				ariaLabel="Режим отображения нарядов лаборатории"
				value={viewMode}
				onChange={onViewModeChange}
				options={VIEW_MODE_OPTIONS}
				className="shrink-0 max-w-full max-lg:[&_svg]:hidden max-lg:p-0.5 max-lg:gap-0.5 max-lg:[&_button]:px-2 max-lg:[&_button]:text-xs max-[769px]:[&_button]:min-h-[44px] max-[769px]:[&_button]:h-11 min-[1280px]:max-[1399px]:p-0.5 min-[1280px]:max-[1399px]:gap-0.5 min-[1280px]:max-[1399px]:[&_button]:px-2 min-[1280px]:max-[1399px]:[&_button]:gap-1"
			/>
		</div>
	);
}
