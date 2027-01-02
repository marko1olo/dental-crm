import { Baby } from "lucide-react";
import React from "react";
import type { ChangeEvent } from "react";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import { formatPhoneNumber } from "../../../utils/inputSanitation";
import { DenteButton, DenteDateInput, DenteInput } from "../../ui";
import type { PatientFieldRequirements } from "../patientFieldRequirementsConfig";

export interface PatientPhoneBirthRowProps {
	readonly effectivePhone: string;
	readonly onPhoneChange: (phone: string) => void;
	readonly effectiveBirthDate: string;
	readonly onBirthDateChange: (date: string) => void;
	readonly onQuickCreateKeyDown?: ((e: React.KeyboardEvent<HTMLInputElement>) => void) | undefined;
	readonly isChild: boolean;
	readonly onToggleChild: () => void;
	readonly fieldRequirements: PatientFieldRequirements;
	readonly isAnonymous?: boolean | undefined;
	readonly phoneError?: string | undefined;
	readonly birthDateError?: string | undefined;
}

export function PatientPhoneBirthRow({
	effectivePhone,
	onPhoneChange,
	effectiveBirthDate,
	onBirthDateChange,
	onQuickCreateKeyDown,
	isChild,
	onToggleChild,
	fieldRequirements,
	isAnonymous,
	phoneError,
	birthDateError,
}: PatientPhoneBirthRowProps) {
	const { countryCode } = useClinicLocale();
	const phonePlaceholder = getSamplePhoneForCountry(countryCode);
	return (
		<div className="create-patient-grid-2">
			<div className="create-patient-form-field">
				<label htmlFor="patient-create-phone" className="create-patient-label">
					Телефон{" "}
					{fieldRequirements.requirePhone && !isAnonymous ? (
						<span className="text-[var(--bad-fg)] font-bold">*</span>
					) : (
						<span className="text-xs text-[var(--muted)] font-normal">(опция)</span>
					)}
				</label>
				<DenteInput
					id="patient-create-phone"
					data-testid="patient-creation-phone-input"
					type="tel"
					inputMode="tel"
					autoComplete="tel"
					title="Телефон нового пациента"
					placeholder={phonePlaceholder}
					value={effectivePhone}
					onChange={(event: ChangeEvent<HTMLInputElement>) =>
						onPhoneChange(formatPhoneNumber(event.target.value))
					}
					onKeyDown={onQuickCreateKeyDown}
					error={phoneError}
				/>
			</div>

			<div className="create-patient-form-field">
				<div className="flex items-center justify-between">
					<label htmlFor="patient-create-birth-date" className="create-patient-label">
						Дата рождения{" "}
						{fieldRequirements.requireBirthDate ? (
							<span className="text-[var(--bad-fg)] font-bold">*</span>
						) : (
							<span className="text-xs text-[var(--muted)] font-normal">(опция)</span>
						)}
					</label>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						aria-pressed={isChild}
						onClick={onToggleChild}
						data-testid="patient-create-child-toggle"
						className={`text-[11px] font-bold px-2 py-0.5 h-7 min-h-0 max-md:min-h-[44px] max-md:h-11 max-md:px-3 rounded-full gap-1 ${
							isChild
								? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] ring-1 ring-[var(--primary)]/25"
								: ""
						}`}
						title="Переключить режим ребёнка (до 18 лет) для привязки родителя"
						leftIcon={<Baby size={12} className="shrink-0" />}
					>
						<span>{isChild ? "Ребёнок (<18)" : "+ Ребёнок"}</span>
					</DenteButton>
				</div>
				<DenteDateInput
					id="patient-create-birth-date"
					mode="date"
					autoComplete="bday"
					title="Дата рождения нового пациента"
					value={effectiveBirthDate}
					onChange={onBirthDateChange}
					onKeyDown={onQuickCreateKeyDown}
					error={birthDateError}
				/>
			</div>
		</div>
	);
}
