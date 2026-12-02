import React from "react";
import { Search, X } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

interface MobileDocumentsSearchProps {
	searchQuery: string;
	onSearchChange: (val: string) => void;
	onClear: () => void;
}

export function MobileDocumentsSearch({
	searchQuery,
	onSearchChange,
	onClear,
}: MobileDocumentsSearchProps) {
	return (
		<div className="px-4">
			<div className="relative flex items-center w-full">
				<Search
					size={16}
					className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none"
					aria-hidden="true"
				/>
				<input
					type="search"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					placeholder="Поиск по документам и бланкам..."
					aria-label="Поиск по документам"
					className="mobile-doc-search-input"
					data-testid="mobile-documents-search-input"
				/>
				{searchQuery ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={onClear}
						className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
						aria-label="Очистить поиск"
						leftIcon={<X className="w-4 h-4" aria-hidden="true" />}
					/>
				) : null}
			</div>
		</div>
	);
}
