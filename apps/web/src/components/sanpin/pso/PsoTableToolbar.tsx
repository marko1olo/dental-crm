import React from "react";
import { Search } from "lucide-react";
import { DenteInput, DenteSelect } from "../../ui/index.js";

export interface PsoTableToolbarProps {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly testFilter: string;
	readonly setTestFilter: (filter: string) => void;
}

export const PsoTableToolbar: React.FC<PsoTableToolbarProps> = ({
	searchQuery,
	setSearchQuery,
	testFilter,
	setTestFilter,
}) => {
	return (
		<div className="sanpin-table-toolbar min-w-0 flex items-center justify-between gap-2 px-3 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex-wrap">
			<DenteInput
				type="text"
				placeholder="Поиск по инструментарию, моющему средству, сотруднику..."
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				onClear={searchQuery ? () => setSearchQuery("") : undefined}
				leftIcon={<Search className="w-3.5 h-3.5" />}
				containerClassName="min-w-[200px] max-w-sm flex-1"
			/>

			<DenteSelect
				value={testFilter}
				onChange={setTestFilter}
				className="shrink-0 min-w-[220px]"
				options={[
					{ value: "all", label: "Все пробы партии" },
					{ value: "approved", label: "Партия допущена (проба отрицательная)" },
					{ value: "rejected", label: "Брак и повторная очистка" },
				]}
			/>
		</div>
	);
};
