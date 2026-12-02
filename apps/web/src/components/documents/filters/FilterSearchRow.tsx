import React from "react";
import { Search, X } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui/index.js";

export interface FilterSearchRowProps {
	readonly searchQuery: string;
	readonly onSearchChange: (query: string) => void;
	readonly availableKinds: ReadonlyArray<{ readonly kind: string; readonly label: string }>;
	readonly kindFilter: string;
	readonly onKindFilterChange: (kind: string) => void;
	readonly hasActiveFilters: boolean;
	readonly onResetFilters: () => void;
	readonly filteredCount: number;
	readonly totalCount: number;
}

export function FilterSearchRow({
	searchQuery,
	onSearchChange,
	availableKinds,
	kindFilter,
	onKindFilterChange,
	hasActiveFilters,
	onResetFilters,
	filteredCount,
	totalCount,
}: FilterSearchRowProps): React.JSX.Element {
	const safeQuery = searchQuery ?? "";

	return (
		<div className="document-search-row">
			<div className="document-search-input-wrapper dente-search-wrap">
				<Search size={15} className="document-search-icon dente-search-icon" aria-hidden="true" />
				<input
					type="text"
					className="document-search-input dente-search-input"
					style={{ paddingLeft: "38px" }}
					placeholder="Быстрый поиск (ФИО, № карты, врач, статус ЭЦП, чек, ИНН)..."
					value={safeQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					aria-label="Поиск по документам"
				/>
				{safeQuery.length > 0 && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="document-search-clear-btn dente-search-clear"
						onClick={() => onSearchChange("")}
						aria-label="Очистить поисковый запрос"
						leftIcon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
					/>
				)}
			</div>

			{availableKinds.length > 0 && (
				<DenteSelect
					value={kindFilter}
					onChange={onKindFilterChange}
					className="document-registry-kind-select"
					ariaLabel="Фильтр по виду документа"
					options={[
						{ value: "all", label: "Все виды документов" },
						...availableKinds.map((k) => ({ value: k.kind, label: k.label })),
					]}
				/>
			)}

			{hasActiveFilters && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="document-reset-filters-btn"
					onClick={onResetFilters}
				>
					Сбросить фильтры
				</DenteButton>
			)}

			<div className="document-results-count" role="status" aria-live="polite">
				Найдено: <strong>{filteredCount}</strong> из {totalCount}
			</div>
		</div>
	);
}
