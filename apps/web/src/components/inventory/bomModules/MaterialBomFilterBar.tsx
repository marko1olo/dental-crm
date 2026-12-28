import { Search } from "lucide-react";
import React from "react";
import { DenteInput, DenteSegmented } from "../../ui/index.js";

export interface MaterialBomFilterBarProps {
	readonly searchQuery: string;
	readonly selectedCategory: string;
	readonly onSearchChange: (query: string) => void;
	readonly onCategoryChange: (category: string) => void;
}

const CATEGORY_TABS = [
	{ value: "all", label: "Все услуги" },
	{ value: "therapy", label: "Терапия" },
	{ value: "surgery", label: "Хирургия" },
	{ value: "hygiene", label: "Гигиена" },
	{ value: "orthodontics", label: "Ортодонтия" },
] as const;

export function MaterialBomFilterBar({
	searchQuery,
	selectedCategory,
	onSearchChange,
	onCategoryChange,
}: MaterialBomFilterBarProps) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 min-w-0">
			<div className="flex-1 min-w-[240px]">
				<DenteInput
					leftIcon={<Search strokeWidth={1.75} />}
					placeholder="Поиск по коду, названию услуги или материалу..."
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					onClear={() => onSearchChange("")}
				/>
			</div>

			<DenteSegmented
				options={CATEGORY_TABS}
				value={selectedCategory}
				onChange={onCategoryChange}
				size="sm"
				ariaLabel="Категория процедур"
			/>
		</div>
	);
}
