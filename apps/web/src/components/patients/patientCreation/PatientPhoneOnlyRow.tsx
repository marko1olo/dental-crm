import React, { type ChangeEvent, type KeyboardEvent } from "react";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import { formatPhoneNumber } from "../../../utils/inputSanitation";
import { DenteInput } from "../../ui";
import type { PatientFieldRequirements } from "../patientFieldRequirementsConfig";

export interface PatientPhoneOnlyRowProps {
	readonly effectivePhone: string;
	readonly onPhoneChange: (phone: string) => void;
	readonly onQuickCreateKeyDown?: ((e: KeyboardEvent<HTMLInputElement>) => void) | undefined;
	readonly fieldRequirements: PatientFieldRequirements;
	readonly isAnonymous?: boolean | undefined;
	readonly phoneError?: string | undefined;
}

export function PatientPhoneOnlyRow({
	effectivePhone,
	onPhoneChange,
	onQuickCreateKeyDown,
	fieldRequirements,
	isAnonymous,
	phoneError,
}: PatientPhoneOnlyRowProps) {
	const { countryCode } = useClinicLocale();
	const phonePlaceholder = getSamplePhoneForCountry(countryCode);
	return (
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
			<span data-testid="express-patient-phone-input" style={{ display: "none" }} aria-hidden="true" />
		</div>
	);
}
