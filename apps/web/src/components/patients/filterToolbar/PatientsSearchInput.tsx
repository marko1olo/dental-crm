import React, { type ChangeEvent, type RefObject } from "react";
import { Search, X } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";

export interface PatientsSearchInputProps {
	readonly query: string;
	readonly onQueryChange: (val: string) => void;
	readonly onClearQuery: () => void;
	readonly searchInputRef?: RefObject<HTMLInputElement | null> | undefined;
}

export const PatientsSearchInput: React.FC<PatientsSearchInputProps> = ({
	query,
	onQueryChange,
	onClearQuery,
	searchInputRef,
}) => {
	return (
		<div className="dente-search-wrap patients-search-box relative flex-1 max-w-[340px] min-w-[180px] flex items-center">
			<DenteInput
				ref={searchInputRef}
				aria-label="Поиск пациента"
				type="search"
				autoComplete="off"
				value={query}
				onChange={(e: ChangeEvent<HTMLInputElement>) => onQueryChange(e.target.value)}
				placeholder="ФИО или телефон"
				className={`dente-search-input text-xs sm:text-[13px] ${query ? "dente-search-input--has-clear" : ""}`}
				leftIcon={<Search aria-hidden="true" className="w-4 h-4 shrink-0" />}
				rightSlot={
					query ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="dente-search-clear patients-search-clear-btn w-6 h-6 min-h-0 p-0 text-[var(--muted)] hover:text-[var(--ink)] rounded-full"
							onClick={onClearQuery}
							aria-label="Очистить поисковый запрос"
							title="Очистить"
							leftIcon={<X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						/>
					) : undefined
				}
			/>
		</div>
	);
};
