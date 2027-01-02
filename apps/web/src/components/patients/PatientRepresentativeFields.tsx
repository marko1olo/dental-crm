import React, { type ChangeEvent } from "react";
import { formatPhoneInputForLocale, getSamplePhoneForCountry, useClinicLocale } from "../../i18n";
import { formatRussianPassport } from "../../utils/inputSanitation";
import { DenteButton, DenteInput } from "../ui";
import type { PatientAdministrativeProfileDraft } from "./patientsViewModules";

type TextFieldChangeEvent = ChangeEvent<HTMLInputElement | HTMLTextAreaElement>;

const RELATIONSHIP_QUICK_OPTIONS = [
	{ label: "Мама", value: "Мать", recipient: "Законному представителю (мать)" },
	{ label: "Папа", value: "Отец", recipient: "Законному представителю (отец)" },
	{ label: "Опекун", value: "Опекун", recipient: "Законному представителю (опекун)" },
] as const;

interface PatientRepresentativeFieldsProps {
	draft: PatientAdministrativeProfileDraft;
	updateDraft: (field: keyof PatientAdministrativeProfileDraft, value: string | number[]) => void;
	onRepresentativePhoneChange?: (event: TextFieldChangeEvent) => void;
}

export const PatientRepresentativeFields: React.FC<PatientRepresentativeFieldsProps> = ({
	draft, updateDraft, onRepresentativePhoneChange,
}) => {
	const { countryCode } = useClinicLocale();
	const handleSelectRelationship = (value: string, defaultRecipient: string) => {
		updateDraft("legalRepresentativeRelationship", value);
		if (!draft.preferredDocumentRecipient?.trim()) {
			updateDraft("preferredDocumentRecipient", defaultRecipient);
		}
	};

	return (
		<>
			<label>
				ФИО представителя
				<DenteInput
					autoComplete="off"
					value={draft.legalRepresentativeFullName}
					onChange={(e: TextFieldChangeEvent) => updateDraft("legalRepresentativeFullName", e.target.value)}
					placeholder="ФИО представителя"
				/>
			</label>
			<label>
				<span className="flex items-center justify-between gap-1 flex-wrap">
					<span>Кем приходится</span>
				</span>
				<div className="flex items-center gap-1.5 flex-wrap my-0.5" role="group" aria-label="Быстрый выбор родства представителя">
					{RELATIONSHIP_QUICK_OPTIONS.map((opt) => {
						const isSelected =
							draft.legalRepresentativeRelationship === opt.value ||
							draft.legalRepresentativeRelationship?.toLowerCase() === opt.value.toLowerCase();
						return (
							<DenteButton
								key={opt.value}
								type="button"
								variant="secondary"
								size="sm"
								onClick={(e) => { e.preventDefault(); handleSelectRelationship(opt.value, opt.recipient); }}
								className={`min-h-[44px] md:min-h-[32px] px-3.5 text-xs font-semibold ${
									isSelected
										? "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal-border)] shadow-xs font-bold"
										: "bg-[var(--paper-soft)]"
								}`}
								data-testid={`admin-rep-chip-${opt.value.toLowerCase()}`}
							>
								{opt.label}
							</DenteButton>
						);
					})}
				</div>
				<DenteInput
					autoComplete="off"
					value={draft.legalRepresentativeRelationship}
					onChange={(e: TextFieldChangeEvent) => updateDraft("legalRepresentativeRelationship", e.target.value)}
					placeholder="Родитель, опекун"
				/>
			</label>
			<label>
				Паспорт представителя
				<DenteInput
					autoComplete="off"
					value={draft.legalRepresentativeIdentityDocument}
					onChange={(e: TextFieldChangeEvent) => updateDraft("legalRepresentativeIdentityDocument", formatRussianPassport(e.target.value))}
					placeholder="Паспорт / доверенность"
				/>
			</label>
			<label>
				Телефон представителя
				<DenteInput
					type="tel"
					dir="ltr"
					inputMode="tel"
					autoComplete="tel"
					value={draft.legalRepresentativePhone}
					onChange={
						onRepresentativePhoneChange ||
						((e: TextFieldChangeEvent) =>
							updateDraft(
								"legalRepresentativePhone",
								formatPhoneInputForLocale(e.target.value, countryCode),
							))
					}
					placeholder={getSamplePhoneForCountry(countryCode)}
				/>
			</label>
			<label className="form-span-2">
				Кому выдавать документы
				<DenteInput
					autoComplete="off"
					value={draft.preferredDocumentRecipient}
					onChange={(e: TextFieldChangeEvent) => updateDraft("preferredDocumentRecipient", e.target.value)}
					placeholder="Пациенту лично / представителю / доверенному лицу"
				/>
			</label>
			<p className="field-note form-span-2">Получатель документов печатается в договоре, согласии и акте.</p>
			<label className="form-span-2">
				Основание обработки персональных данных
				<DenteInput
					autoComplete="off"
					value={draft.dataProcessingBasisNote}
					onChange={(e: TextFieldChangeEvent) => updateDraft("dataProcessingBasisNote", e.target.value)}
					placeholder="Согласие пациента, согласие представителя, договор"
				/>
			</label>
			<p className="field-note form-span-2">Основание печатается в согласии на обработку персональных данных.</p>
		</>
	);
};
