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
import { DenteInput } from "../../ui/DenteInput";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { DenteSelect } from "../../ui/DenteSelect";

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
			<DenteInput
				type="text"
				placeholder="Поиск по имени, телефону, жалобе..."
				value={searchQuery}
				onChange={(e) => onSearchQueryChange(e.target.value)}
				containerClassName="min-w-[260px] max-w-[340px] flex-1"
				leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
				rightSlot={
					searchQuery ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onSearchQueryChange("")}
							className="w-6 h-6 min-h-0 min-w-0 px-0"
							aria-label="Очистить поиск"
							leftIcon={<X className="w-3 h-3 shrink-0 text-current" />}
						/>
					) : undefined
				}
				aria-label="Поиск по имени, телефону или жалобе"
			/>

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
				<DenteSelect
					value={sortOption}
					onChange={(val) => {
						if (isStringUnionValue(val, LEAD_SORT_OPTIONS)) {
							onSortOptionChange(val);
						}
					}}
					className="expanded-focus-select"
					options={[
						{ value: "sla_urgent", label: "Срочные по SLA" },
						{ value: "created_desc", label: "Сначала новые" },
						{ value: "created_asc", label: "Сначала старые" },
						{ value: "revenue_desc", label: "По выручке (макс)" },
						{ value: "name_asc", label: "По имени (А-Я)" },
					]}
				/>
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
