import React from "react";
import { Search } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";

interface Props {
	rawQuery: string;
	setRawQuery: (q: string) => void;
	inputRef: React.RefObject<HTMLInputElement | null>;
	onClose: () => void;
	hideCloseButton?: boolean | undefined;
}

export const PatientSearchInputBar: React.FC<Props> = ({
	rawQuery,
	setRawQuery,
	inputRef,
	onClose,
	hideCloseButton = false,
}) => {
	return (
		<div className="p-3 border-b border-[var(--line)] flex items-center gap-2 bg-[var(--paper-soft)]">
			<DenteInput
				ref={inputRef}
				value={rawQuery}
				onChange={(e) => setRawQuery(e.target.value)}
				onClear={() => setRawQuery("")}
				leftIcon={<Search />}
				placeholder="Поиск по телефону (916, +7 925), фамилии (Иван, Смир) или карте..."
				data-testid="patient-search-input"
				containerClassName="flex-1"
			/>
			{!hideCloseButton && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть окно поиска (Esc)"
					title="Закрыть (Esc)"
				>
					Esc
				</DenteButton>
			)}
		</div>
	);
};
