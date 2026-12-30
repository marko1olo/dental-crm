import React from "react";
import { DenteButton, DenteInput } from "../../../ui/index.js";
import { MINOR_RELATION_CHIPS } from "./types";

interface MinorConsentRepresentativeFieldsProps {
	minorRepresentativeName: string;
	setMinorRepresentativeName: (v: string) => void;
	namePlaceholder: string;
	minorRepresentativeRelation: string;
	setMinorRepresentativeRelation: (v: string) => void;
	minorRepresentativeDocument: string;
	setMinorRepresentativeDocument: (v: string) => void;
	minorRepresentativeAuthority: string;
	setMinorRepresentativeAuthority: (v: string) => void;
	minorRepresentativePhone: string;
	setMinorRepresentativePhone: (v: string) => void;
	phonePlaceholder: string;
}

export const MinorConsentRepresentativeFields: React.FC<MinorConsentRepresentativeFieldsProps> = ({
	minorRepresentativeName, setMinorRepresentativeName, namePlaceholder,
	minorRepresentativeRelation, setMinorRepresentativeRelation,
	minorRepresentativeDocument, setMinorRepresentativeDocument,
	minorRepresentativeAuthority, setMinorRepresentativeAuthority,
	minorRepresentativePhone, setMinorRepresentativePhone, phonePlaceholder,
}) => (
	<>
		<div className="document-payload-row">
			<DenteInput
				label="Законный представитель"
				value={minorRepresentativeName}
				onChange={(e) => setMinorRepresentativeName(e.target.value)}
				placeholder={namePlaceholder}
			/>
			<div className="flex flex-col gap-1.5 min-w-0 w-full">
				<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">
					Статус и родство
				</span>
				<div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Быстрый выбор статуса представителя">
					{MINOR_RELATION_CHIPS.map((chip) => {
						const isSelected =
							minorRepresentativeRelation === chip.value ||
							minorRepresentativeRelation?.toLowerCase() === chip.value.toLowerCase();
						return (
							<DenteButton
								key={chip.value}
								type="button"
								variant="secondary"
								size="md"
								onClick={(e) => {
									e.preventDefault();
									setMinorRepresentativeRelation(chip.value);
								}}
								className={
									isSelected
										? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--primary)] shadow-xs font-bold"
										: ""
								}
								data-testid={`minor-rel-chip-${chip.value.toLowerCase()}`}
							>
								{chip.label}
							</DenteButton>
						);
					})}
				</div>
				<DenteInput
					aria-label="Статус и родство"
					value={minorRepresentativeRelation}
					onChange={(e) => setMinorRepresentativeRelation(e.target.value)}
					placeholder="мать, отец, опекун или доверенное лицо"
				/>
			</div>
		</div>
		<div className="document-payload-row">
			<DenteInput
				label="Паспорт представителя"
				value={minorRepresentativeDocument}
				onChange={(e) => setMinorRepresentativeDocument(e.target.value)}
				placeholder="паспорт: серия, номер, кем и когда выдан"
			/>
			<DenteInput
				label="Основание полномочий (ст. 64 СК РФ / ст. 185 ГК РФ)"
				value={minorRepresentativeAuthority}
				onChange={(e) => setMinorRepresentativeAuthority(e.target.value)}
				placeholder="свидетельство о рождении, ст. 64 СК РФ, акт опеки, доверенность"
			/>
		</div>
		<DenteInput
			label="Контактный телефон представителя"
			value={minorRepresentativePhone}
			onChange={(e) => setMinorRepresentativePhone(e.target.value)}
			placeholder={phonePlaceholder}
		/>
	</>
);
