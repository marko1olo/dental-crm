import { Search, X } from "lucide-react";
import type React from "react";
import { DenteButton, DenteInput, DenteSegmented } from "../../ui/index.js";
import type { BatchFilter } from "./batchTrackingTypes.js";

export interface BatchTrackingFilterBarProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly activeFilter: BatchFilter;
	readonly onFilterChange: (f: BatchFilter) => void;
	readonly stats: {
		total: number;
		expired: number;
		warning: number;
		good: number;
	};
	readonly hasTargetItem: boolean;
	readonly onResetTargetItem: () => void;
}

export const BatchTrackingFilterBar: React.FC<BatchTrackingFilterBarProps> = ({
	searchQuery,
	onSearchChange,
	activeFilter,
	onFilterChange,
	stats,
	hasTargetItem,
	onResetTargetItem,
}) => (
	<div className="p-3 border-b border-[var(--line)] bg-[var(--paper)] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
		<div className="flex-1 min-w-[200px] max-w-xs">
			<DenteInput
				leftIcon={<Search strokeWidth={1.75} />}
				placeholder="Поиск по партии, серии или названию..."
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				onClear={() => onSearchChange("")}
				data-testid="batch-search-input"
			/>
		</div>
		<DenteSegmented
			size="sm"
			ariaLabel="Фильтр партий FEFO"
			value={activeFilter}
			onChange={onFilterChange}
			options={[
				{ value: "all", label: "Все", count: stats.total },
				{ value: "warning_soon", label: "Скоро истекает", count: stats.warning },
				{ value: "expired", label: "Просрочено", count: stats.expired },
			]}
		/>
		{hasTargetItem && (
			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<X strokeWidth={1.75} />}
				onClick={onResetTargetItem}
				title="Показать партии всех материалов"
				data-testid="batch-reset-item-filter"
			>
				Все материалы
			</DenteButton>
		)}
	</div>
);
