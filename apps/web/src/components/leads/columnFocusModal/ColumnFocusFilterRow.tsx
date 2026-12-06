/**
 * DENTE Dental CRM — Column Focus Filter & Search Row
 * Mandate 8b (<= 120 lines)
 */

import { Download, Search, X } from "lucide-react";
import React from "react";
import type { LeadSortOption } from "../leadsKanbanTypes";
import { isStringUnionValue } from "../../../utils/typeGuards";

const LEAD_SORT_OPTIONS: readonly LeadSortOption[] = [
	"sla_urgent",
	"created_desc",
	"created_asc",
	"revenue_desc",
	"name_asc",
];
import type { ColumnFocusFilterRowProps } from "./filterTypes";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSegmented } from "../../ui/DenteSegmented";

export const ColumnFocusFilterRow: React.FC<ColumnFocusFilterRowProps> = ({
	searchQuery,
	onSearchQueryChange,
	urgencyFilter,
	onUrgencyFilterChange,
	metrics,
	sortOption,
	onSortOptionChange,
	onExportCsv,
}) => {
	const urgencyOptions = [
		{ value: "all" as const, label: `Все (${metrics.totalCount})` },
		{ value: "fresh" as const, label: `Свежие (${metrics.freshCount})` },
		{ value: "warning" as const, label: `Внимание (${metrics.warningCount})` },
		...(metrics.breachedCount > 0
			? [{ value: "breached" as const, label: `Просрочен SLA (${metrics.breachedCount})` }]
			: []),
	];

	return (
		<div className="expanded-focus-toolbar">
			<div className="dente-search-wrap expanded-focus-search-box min-w-[260px] max-w-[340px] flex-1">
				<Search size={14} className="dente-search-icon" />
				<input
					type="text"
					placeholder="Поиск по имени, телефону, жалобе..."
					value={searchQuery}
					onChange={(e) => onSearchQueryChange(e.target.value)}
					className="dente-search-input"
					aria-label="Поиск по имени, телефону или жалобе"
				/>
				{searchQuery && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onSearchQueryChange("")}
						className="dente-search-clear !w-6 !h-6 !min-h-0 !px-0"
						aria-label="Очистить поиск"
					>
						<X className="w-3 h-3" />
					</DenteButton>
				)}
			</div>

			<DenteSegmented
				size="sm"
				ariaLabel="Фильтр по срочности SLA"
				value={urgencyFilter}
				onChange={onUrgencyFilterChange}
				options={urgencyOptions}
				className="expanded-focus-urgency-tabs"
			/>

			<div className="expanded-focus-sort-cluster">
				<span className="text-[11.5px] text-[var(--muted)] font-medium">
					Сортировка:
				</span>
				<select
					value={sortOption}
					onChange={(e) => {
						if (isStringUnionValue(e.target.value, LEAD_SORT_OPTIONS)) {
							onSortOptionChange(e.target.value);
						}
					}}
					className="expanded-focus-select"
				>
					<option value="sla_urgent">Срочные по SLA</option>
					<option value="created_desc">Сначала новые</option>
					<option value="created_asc">Сначала старые</option>
					<option value="revenue_desc">По выручке (макс)</option>
					<option value="name_asc">По имени (А-Я)</option>
				</select>
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => onExportCsv(false)}
				leftIcon={<Download className="w-3.5 h-3.5" />}
				className="expanded-focus-csv-btn"
				title="Экспортировать обращения этапа в Excel CSV"
				data-testid="focus-csv-export-btn"
			>
				CSV Экспорт
			</DenteButton>
		</div>
	);
};
