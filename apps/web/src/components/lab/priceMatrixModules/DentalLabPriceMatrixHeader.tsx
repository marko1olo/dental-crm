import React from "react";
import { Search } from "lucide-react";
import { DenteInput, DenteSelect } from "../../ui/index.js";

export function DentalLabPriceMatrixHeader({
	searchQuery,
	setSearchQuery,
	categoryFilter,
	setCategoryFilter,
}: {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly categoryFilter: string;
	readonly setCategoryFilter: (c: string) => void;
	readonly onClose?: (() => void) | undefined;
}) {
	return (
		<div className="flex gap-2 items-center">
			<DenteInput
				type="text"
				placeholder="Поиск конструкции или материала..."
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
				containerClassName="flex-1"
			/>
			<DenteSelect
				value={categoryFilter}
				onChange={setCategoryFilter}
				ariaLabel="Категория прайс-листа"
				options={[
					{ value: "all", label: "Все категории" },
					{ value: "fixed", label: "Несъемное протезирование" },
					{ value: "crowns", label: "Коронки и мосты" },
					{ value: "aesthetics", label: "Эстетика и виниры" },
					{ value: "removable", label: "Съемное протезирование" },
					{ value: "aligners", label: "Элайнеры и каппы" },
					{ value: "implants", label: "Шаблоны и импланты" },
				]}
			/>
		</div>
	);
}
