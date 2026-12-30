import React from "react";
import { AlertTriangle, Search } from "lucide-react";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../../ui";

export type CuratorSortBy = "priority" | "sum_desc" | "days_in_stage_desc" | "assigned_at_desc";

export interface CuratorQueueFiltersBarProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly selectedPriceRange: "all" | "low" | "medium" | "high";
	readonly onSelectPriceRange: (r: "all" | "low" | "medium" | "high") => void;
	readonly onlyAttentionFlags: boolean;
	readonly onToggleAttentionFlags: () => void;
	readonly sortBy: CuratorSortBy;
	readonly onSortChange: (s: CuratorSortBy) => void;
}

const PRICE_RANGE_OPTIONS = [
	{ value: "all", label: "Все" },
	{ value: "low", label: "До 50 т." },
	{ value: "medium", label: "50–150 т." },
	{ value: "high", label: "От 150 т." },
] as const;

const SORT_OPTIONS = [
	{ value: "priority", label: "По срочности" },
	{ value: "sum_desc", label: "По сумме сметы" },
	{ value: "days_in_stage_desc", label: "По дням без движения" },
	{ value: "assigned_at_desc", label: "Сначала новые" },
] as const;

export const CuratorQueueFiltersBar: React.FC<CuratorQueueFiltersBarProps> = ({
	searchQuery,
	onSearchChange,
	selectedPriceRange,
	onSelectPriceRange,
	onlyAttentionFlags,
	onToggleAttentionFlags,
	sortBy,
	onSortChange,
}) => {
	return (
		<div className="curator-queue-toolbar">
			<div className="curator-search-input-wrapper">
				<DenteInput
					type="text"
					leftIcon={<Search className="w-4 h-4" aria-hidden="true" />}
					placeholder="Поиск по ФИО или телефону…"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					className="curator-search-input"
				/>
			</div>

			<DenteSegmented
				options={[...PRICE_RANGE_OPTIONS]}
				value={selectedPriceRange}
				onChange={onSelectPriceRange}
				size="sm"
				className="shrink-0 max-w-full [&_[role=tab]]:max-sm:px-2 [&_[role=tab]]:max-sm:text-xs"
				ariaLabel="Фильтр по сумме плана лечения"
			/>

			<DenteButton
				variant="secondary"
				size="sm"
				aria-pressed={onlyAttentionFlags}
				onClick={onToggleAttentionFlags}
				clinicalAutonomy
				className={
					onlyAttentionFlags
						? "border-[var(--primary)] bg-[var(--primary-soft,var(--paper-soft))] text-[var(--primary-text)] font-semibold"
						: ""
				}
				leftIcon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
			>
				Только требующие внимания
			</DenteButton>

			<DenteSelect
				value={sortBy}
				onChange={(val) => {
					if (
						val === "priority" ||
						val === "sum_desc" ||
						val === "days_in_stage_desc" ||
						val === "assigned_at_desc"
					) {
						onSortChange(val);
					}
				}}
				options={[...SORT_OPTIONS]}
				ariaLabel="Сортировка очереди куратора"
				className="min-w-[180px]"
			/>
		</div>
	);
};
