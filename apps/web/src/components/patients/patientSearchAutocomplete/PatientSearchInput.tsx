import { Search, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

interface PatientSearchInputProps {
	readonly inputRef: React.Ref<HTMLInputElement>;
	readonly query: string;
	readonly placeholder: string;
	readonly autoFocus: boolean;
	readonly disabled: boolean;
	readonly onChangeQuery: (val: string) => void;
	readonly onClear: () => void;
	readonly onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
	readonly onFocus: () => void;
}

export function PatientSearchInput({
	inputRef,
	query,
	placeholder,
	autoFocus,
	disabled,
	onChangeQuery,
	onClear,
	onKeyDown,
	onFocus,
}: PatientSearchInputProps) {
	return (
		<div className="dente-search-wrap">
			<Search size={14} className="dente-search-icon" aria-hidden="true" />
			<input
				ref={inputRef}
				type="text"
				value={query}
				autoFocus={autoFocus}
				disabled={disabled}
				onChange={(e) => onChangeQuery(e.target.value)}
				onFocus={onFocus}
				onKeyDown={onKeyDown}
				placeholder={placeholder}
				data-testid="patient-search-autocomplete-input"
				className="dente-search-input h-8 text-xs"
			/>
			{query && !disabled && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClear}
					className="dente-search-clear min-h-0 h-6 w-6 p-0 rounded-full"
					title="Очистить поиск"
					aria-label="Очистить поиск"
				>
					<X size={13} />
				</DenteButton>
			)}
		</div>
	);
}
