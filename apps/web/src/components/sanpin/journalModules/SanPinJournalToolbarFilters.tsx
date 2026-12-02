import React from "react";
import { Search } from "lucide-react";
import { DenteInput, DenteSegmented, DenteSelect } from "../../ui/index.js";
import type { SanPinJournalPeriod } from "./sanpinJournalTypes";

export interface SanPinJournalToolbarFiltersProps {
	readonly selectedAutoclave: string;
	readonly onSelectAutoclave: (val: string) => void;
	readonly searchQuery: string;
	readonly onSearchChange: (query: string) => void;
	readonly period?: SanPinJournalPeriod | undefined;
	readonly onPeriodChange?: ((p: SanPinJournalPeriod) => void) | undefined;
}

export const SanPinJournalToolbarFilters: React.FC<SanPinJournalToolbarFiltersProps> = ({
	selectedAutoclave,
	onSelectAutoclave,
	searchQuery,
	onSearchChange,
	period = "day",
	onPeriodChange,
}) => {
	return (
		<div className="flex items-center justify-between gap-2 flex-wrap">
			<div className="flex items-center gap-2 flex-wrap">
				<span className="font-semibold text-sm text-[var(--ink)]">
					Журнал автоклавирования
				</span>

				{onPeriodChange && (
					<DenteSegmented
						value={period}
						onChange={onPeriodChange}
						options={[
							{ value: "day", label: "Сегодня" },
							{ value: "week", label: "Неделя" },
							{ value: "month", label: "Месяц" },
						]}
					/>
				)}

				<DenteSelect
					value={selectedAutoclave}
					onChange={onSelectAutoclave}
					className="w-48"
					options={[
						{ value: "all", label: "Все автоклавы" },
						{ value: "АК-01", label: "АК-01 (основной)" },
						{ value: "АК-02", label: "АК-02 (17 л)" },
					]}
				/>
			</div>

			<div className="w-full sm:w-auto flex items-center gap-2 flex-wrap">
				<DenteInput
					type="text"
					placeholder="Поиск по набору или партии..."
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					onClear={searchQuery ? () => onSearchChange("") : undefined}
					leftIcon={<Search className="w-3.5 h-3.5" />}
					containerClassName="w-full sm:w-56"
				/>
			</div>
		</div>
	);
};
