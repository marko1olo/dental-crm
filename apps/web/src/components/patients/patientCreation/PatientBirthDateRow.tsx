import { Baby } from "lucide-react";
import React, { type KeyboardEvent } from "react";
import { DenteButton, DenteDateInput } from "../../ui";
import type { PatientFieldRequirements } from "../patientFieldRequirementsConfig";

export interface PatientBirthDateRowProps {
	readonly effectiveBirthDate: string;
	readonly onBirthDateChange: (date: string) => void;
	readonly onQuickCreateKeyDown?: ((e: KeyboardEvent<HTMLInputElement>) => void) | undefined;
	readonly isChild: boolean;
	readonly onToggleChild: () => void;
	readonly fieldRequirements: PatientFieldRequirements;
	readonly birthDateError?: string | undefined;
}

export function PatientBirthDateRow({
	effectiveBirthDate,
	onBirthDateChange,
	onQuickCreateKeyDown,
	isChild,
	onToggleChild,
	fieldRequirements,
	birthDateError,
}: PatientBirthDateRowProps) {
	return (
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
	);
}
