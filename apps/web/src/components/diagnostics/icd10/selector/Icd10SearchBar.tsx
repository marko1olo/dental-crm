import React from "react";
import { Search } from "lucide-react";
import { ToothMolar } from "../../../icons/DentalIcons";
import { DenteInput } from "../../../ui";

interface Icd10SearchBarProps {
	searchQuery: string;
	onSearchChange: (value: string) => void;
	onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
	onClear: () => void;
	extractedToothNumber: number | null;
	autoFocus?: boolean | undefined;
	inputRef: React.RefObject<HTMLInputElement | null>;
}

export const Icd10SearchBar: React.FC<Icd10SearchBarProps> = ({
	searchQuery,
	onSearchChange,
	onKeyDown,
	onClear,
	extractedToothNumber,
	autoFocus,
	inputRef,
}) => {
	return (
		<div className="icd10-search-wrapper">
			{extractedToothNumber !== null && (
				<div className="icd10-detected-tooth-badge mr-2 shrink-0" title="Автоматически распознан номер зуба">
					<ToothMolar size={14} />
					Зуб {extractedToothNumber}
				</div>
			)}

			<DenteInput
				ref={inputRef}
				containerClassName="flex-1 min-w-0"
				className="icd10-search-input"
				leftIcon={<Search size={18} />}
				placeholder="Поиск по МКБ-10 (например: «пульпит 26», «кариес дентина», «K04.0», «адентия»)..."
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				onKeyDown={onKeyDown}
				onClear={onClear}
				autoFocus={autoFocus}
				role="searchbox"
				aria-autocomplete="list"
				aria-controls="icd10-search-results-list"
			/>
		</div>
	);
};
