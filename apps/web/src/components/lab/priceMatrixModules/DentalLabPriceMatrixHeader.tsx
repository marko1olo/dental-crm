import React from "react";
import { Search, X } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui/index.js";

export function DentalLabPriceMatrixHeader({
	searchQuery,
	setSearchQuery,
	categoryFilter,
	setCategoryFilter,
	onClose,
}: {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly categoryFilter: string;
	readonly setCategoryFilter: (c: string) => void;
	readonly onClose: () => void;
}) {
	return (
		<>
			<div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
				<div>
					<h3 className="font-bold text-base text-[var(--ink)]">
						Прайс-лист зуботехнических работ (ЗТЛ)
					</h3>
					<p className="text-xs text-[var(--ink-muted)]">
						Рекомендованные цены, себестоимость и клинические сроки
					</p>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={onClose}
					aria-label="Закрыть прайс-лист"
					className="w-9 h-9 max-sm:w-11 max-sm:h-11 px-0"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>

			<div className="pt-3 pb-2 flex gap-2 items-center">
				<div className="relative flex-1">
					<Search
						size={15}
						className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none"
					/>
					<input
						type="text"
						placeholder="Поиск конструкции или материала..."
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						className="w-full pl-10 pr-3 py-2 text-xs rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
					/>
				</div>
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
		</>
	);
}
