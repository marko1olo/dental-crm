import React from "react";
import { Search } from "lucide-react";
import { DenteInput } from "../../ui/index.js";

interface MobileDocumentsSearchProps {
	searchQuery: string;
	onSearchChange: (val: string) => void;
	onClear: () => void;
	inline?: boolean | undefined;
}

export function MobileDocumentsSearch({
	searchQuery,
	onSearchChange,
	onClear,
	inline = false,
}: MobileDocumentsSearchProps) {
	return (
		<div className={inline ? "flex-1 min-w-0" : "px-3"}>
			<DenteInput
				type="search"
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				onClear={onClear}
				leftIcon={<Search className="w-4 h-4" aria-hidden="true" />}
				placeholder="Поиск бланков"
				aria-label="Поиск по документам"
				className="mobile-doc-search-input"
				data-testid="mobile-documents-search-input"
			/>
		</div>
	);
}
