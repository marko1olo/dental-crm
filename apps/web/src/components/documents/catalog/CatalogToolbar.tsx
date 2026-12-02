import React from "react";
import { Search, X } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { CatalogCategoryTabs } from "./CatalogCategoryTabs";
import { CatalogToolbarActions } from "./CatalogToolbarActions";
import type { DocumentCatalogCategory } from "./types";

export interface CatalogToolbarProps {
	searchQuery: string;
	setSearchQuery: (q: string) => void;
	activeCategory: DocumentCatalogCategory;
	setActiveCategory: (cat: DocumentCatalogCategory) => void;
	categoryCounts: Record<string, number>;
	existingDocsCount: number;
	onSelectRegistryTab?: (() => void) | undefined;
	onOpenAutoclaveLog?: (() => void) | undefined;
	handleOpenIntake: () => void;
	setIsDiplomaModalOpen: (open: boolean) => void;
}

export function CatalogToolbar({
	searchQuery,
	setSearchQuery,
	activeCategory,
	setActiveCategory,
	categoryCounts,
	existingDocsCount,
	onSelectRegistryTab,
	onOpenAutoclaveLog,
	handleOpenIntake,
	setIsDiplomaModalOpen,
}: CatalogToolbarProps): React.JSX.Element {
	return (
		<div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--line)] min-w-0 flex-wrap">
			<div
				className="relative shrink-0"
				style={{ width: "210px", minWidth: "210px" }}
			>
				<Search
					className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--ink-muted)] pointer-events-none"
					aria-hidden="true"
				/>
				<input
					type="text"
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					placeholder="Поиск по бланкам..."
					style={{ paddingLeft: "38px" }}
					className="document-search-input w-full h-8 pr-7 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[var(--primary)] focus:bg-[var(--paper)] focus:outline-hidden transition"
					data-testid="input-documents-catalog-search"
				/>
				{searchQuery && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setSearchQuery("")}
						className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 w-6 px-0 min-h-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
						aria-label="Очистить поиск"
						leftIcon={<X className="w-3.5 h-3.5" />}
					/>
				)}
			</div>

			<CatalogCategoryTabs
				activeCategory={activeCategory}
				setActiveCategory={setActiveCategory}
				categoryCounts={categoryCounts}
				existingDocsCount={existingDocsCount}
				onSelectRegistryTab={onSelectRegistryTab}
			/>

			<CatalogToolbarActions
				onOpenAutoclaveLog={onOpenAutoclaveLog}
				handleOpenIntake={handleOpenIntake}
				setIsDiplomaModalOpen={setIsDiplomaModalOpen}
			/>
		</div>
	);
}
