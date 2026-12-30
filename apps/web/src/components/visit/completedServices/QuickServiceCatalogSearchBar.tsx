import { Plus, Search } from "lucide-react";
import React from "react";
import { money } from "../../../AppHelpers";
import type { FilteredCatalogService } from "../completedServicesPlan";
import { DenteButton, DenteInput } from "../../ui";

export interface QuickServiceCatalogSearchBarProps {
	readonly catalogSearch: string;
	readonly onCatalogSearchChange: (val: string) => void;
	readonly filteredCatalog: FilteredCatalogService[];
	readonly onAddCatalogService: (item: FilteredCatalogService) => void;
	readonly selectedTooth: string | null;
}

export const QuickServiceCatalogSearchBar: React.FC<
	QuickServiceCatalogSearchBarProps
> = ({
	catalogSearch,
	onCatalogSearchChange,
	filteredCatalog,
	onAddCatalogService,
	selectedTooth,
}) => {
	return (
		<div className="mb-3 relative">
			<DenteInput
				type="text"
				leftIcon={<Search />}
				value={catalogSearch}
				onChange={(e) => onCatalogSearchChange(e.target.value)}
				onClear={() => onCatalogSearchChange("")}
				placeholder="Поиск по прейскуранту клиники (код услуги или название: пломба, коронка, анестезия)..."
				data-testid="service-catalog-search-input"
				className="text-xs"
			/>

			{catalogSearch.trim().length > 0 && (
				<div
					data-testid="service-catalog-search-results"
					className="absolute left-0 right-0 top-full mt-1 max-h-60 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--paper)] shadow-lg z-30 divide-y divide-[var(--line)]"
				>
					{filteredCatalog.length === 0 ? (
						<div className="p-3 text-xs text-[var(--ink-muted)] text-center">
							Ничего не найдено в прейскуранте по запросу «{catalogSearch}»
						</div>
					) : (
						filteredCatalog.map((item) => (
							<DenteButton
								key={item.id}
								type="button"
								variant="ghost"
								size="md"
								multiline
								onClick={() => onAddCatalogService(item)}
								className="w-full min-h-[44px] justify-between p-2.5 text-left rounded-none hover:bg-[var(--paper-soft)] group"
							>
								<span className="flex items-center justify-between gap-2 w-full min-w-0">
									<span className="flex-1 min-w-0 pr-2 block">
										<span className="flex items-center gap-1.5 flex-wrap">
											<span className="text-xs font-medium text-[var(--ink)] group-hover:text-[var(--primary-text)] break-words">
												{item.title}
											</span>
											<span className="font-mono text-[10px] text-[var(--ink-muted)] shrink-0">
												[{item.code}]
											</span>
										</span>
										{selectedTooth && (
											<span className="block text-[10px] text-[var(--primary-text)] mt-0.5">
												будет привязано к зубу {selectedTooth}
											</span>
										)}
									</span>
									<span className="flex items-center gap-2 shrink-0">
										<span className="text-xs font-bold font-mono text-[var(--ink)]">
											{money(item.priceRub)}
										</span>
										<span className="text-xs text-[var(--primary-text)] font-semibold flex items-center gap-0.5">
											<Plus className="w-3.5 h-3.5" /> Добавить
										</span>
									</span>
								</span>
							</DenteButton>
						))
					)}
				</div>
			)}
		</div>
	);
};
