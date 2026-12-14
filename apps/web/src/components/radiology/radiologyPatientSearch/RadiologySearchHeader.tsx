/**
 * RadiologySearchHeader.tsx — Layer 4: Шапка рентгенологического поиска и быстрый поисковый инпут
 * Соответствует Apple HIG и DENTE-эргономике (0 наездов иконки, чистый русский язык, 0 эмодзи).
 */

import React from "react";
import { Search } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";

export interface RadiologySearchHeaderProps {
	readonly searchQuery: string;
	readonly onSearchQueryChange: (query: string) => void;
	readonly onSearchTrigger: () => void;
	readonly onClose?: () => void;
}

export const RadiologySearchHeader: React.FC<RadiologySearchHeaderProps> = ({
	searchQuery,
	onSearchQueryChange,
	onSearchTrigger,
}) => {
	return (
		<div className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] shrink-0">
			<DenteInput
				type="text"
				value={searchQuery}
				onChange={(e) => onSearchQueryChange(e.target.value)}
				onClear={() => onSearchQueryChange("")}
				leftIcon={<Search className="w-4 h-4" />}
				placeholder="Поиск по зубу (например: 16, 26, 46), врачу или приёму..."
				containerClassName="flex-1"
				data-testid="tactile-search-query-input"
			/>
			<DenteButton
				variant="primary"
				onClick={onSearchTrigger}
				className="px-3.5 text-xs gap-1.5 shadow-sm shrink-0"
				data-testid="btn-search-trigger"
				leftIcon={<Search className="w-4 h-4 shrink-0" />}
			>
				<span>Найти</span>
			</DenteButton>
		</div>
	);
};
