import React from "react";
import { Search } from "lucide-react";
import { DenteInput } from "../../ui/index.js";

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
			<DenteInput
				type="search"
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				onClear={onClear}
				leftIcon={<Search className="w-4 h-4" aria-hidden="true" />}
				placeholder="Поиск по документам и бланкам..."
				aria-label="Поиск по документам"
				className="mobile-doc-search-input"
				data-testid="mobile-documents-search-input"
			/>
		</div>
	);
}
