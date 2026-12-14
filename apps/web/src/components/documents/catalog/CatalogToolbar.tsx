import React from "react";
import { Search } from "lucide-react";
import { DenteInput } from "../../ui/index.js";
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
		<div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)] min-w-0 flex-wrap xl:flex-nowrap">
			<div
				className="relative shrink-0 w-[185px] min-w-[185px]"
			>
				<DenteInput
					type="text"
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					onClear={searchQuery ? () => setSearchQuery("") : undefined}
					leftIcon={<Search className="w-4 h-4" aria-hidden="true" />}
					placeholder="Поиск по бланкам..."
					style={{ paddingLeft: "38px" }}
					className="document-search-input h-8 text-xs"
					data-testid="input-documents-catalog-search"
				/>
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
