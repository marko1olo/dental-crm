import React, { type ChangeEvent } from "react";
import type { PatientAdministrativeProfile } from "@dental/shared";
import { DenteButton, DenteDateInput, DenteInput, DenteSelect } from "../ui";
import type {
	PatientAdministrativeProfileDraft,
	WeekdayOption,
} from "./patientsViewModules";

type TextFieldChangeEvent = ChangeEvent<HTMLInputElement | HTMLTextAreaElement>;

const loyaltyTierLabels: Record<
	NonNullable<PatientAdministrativeProfile["loyaltyTier"]>,
	string
> = {
	standard: "Базовый",
	silver: "Серебро",
	gold: "Золото",
	platinum: "Платинум",
};

interface PatientSchedulePreferencesFieldsProps {
	draft: PatientAdministrativeProfileDraft;
	updateDraft: (field: keyof PatientAdministrativeProfileDraft, value: string | number[]) => void;
	weekdayOptions?: WeekdayOption[] | undefined;
	normalizeOptionalWorkingDaysDraft?: ((days: number[]) => number[]) | undefined;
}

export const PatientSchedulePreferencesFields: React.FC<PatientSchedulePreferencesFieldsProps> = ({
	draft,
	updateDraft,
	weekdayOptions = [],
	normalizeOptionalWorkingDaysDraft = (days: number[]) => days,
}) => (
	<>
		<div className="form-span-2 patient-appointment-preferences">
			<span>Предпочитаемые дни приема</span>
			<fieldset className="weekday-toggle-row" aria-label="Предпочитаемые дни приема пациента">
				{weekdayOptions.map((day) => {
					const weekdaySelected = (draft.preferredAppointmentWeekdays ?? []).includes(day.value);
					return (
						<DenteButton
							aria-pressed={weekdaySelected}
							variant={weekdaySelected ? "primary" : "secondary"}
							size="sm"
							className={weekdaySelected ? "active" : ""}
							key={`patient-weekday-${day.value}`}
							type="button"
							onClick={() => {
								const currentDays = draft.preferredAppointmentWeekdays ?? [];
								const nextDays = weekdaySelected
									? currentDays.filter((selectedDay) => selectedDay !== day.value)
									: [...currentDays, day.value];
								updateDraft("preferredAppointmentWeekdays", normalizeOptionalWorkingDaysDraft(nextDays));
							}}
						>
							{day.label}
						</DenteButton>
					);
				})}
			</fieldset>
		</div>
		<label>
			Удобно приходить с
			<DenteDateInput
				mode="time"
				value={draft.preferredAppointmentStart}
				onChange={(val) => updateDraft("preferredAppointmentStart", val)}
			/>
		</label>
		<label>
			Удобно приходить до
			<DenteDateInput
				mode="time"
				value={draft.preferredAppointmentEnd}
				onChange={(val) => updateDraft("preferredAppointmentEnd", val)}
			/>
		</label>
		<p className="field-note form-span-2">
			Удобное окно приёма пациента (начало и конец). Не блокирует сохранение реквизитов (заполните второе или очистите первое).
		</p>
		<label className="form-span-2">
			Комментарий к записи
			<DenteInput
				autoComplete="off"
				value={draft.preferredAppointmentNote}
				onChange={(e: TextFieldChangeEvent) => updateDraft("preferredAppointmentNote", e.target.value)}
				placeholder="Например: только утро, не звонить после 19:00"
			/>
		</label>
		<label data-loyalty-tier={draft.loyaltyTier}>
			Уровень лояльности
			<DenteSelect
				value={draft.loyaltyTier}
				onChange={(val) => updateDraft("loyaltyTier", val)}
				options={Object.entries(loyaltyTierLabels).map(([tier, label]) => ({
					value: tier,
					label,
				}))}
			/>
		</label>
		<p className="field-note form-span-2">
			Уровень — пометка для сотрудников: скидку назначайте вручную при оплате.
		</p>
	</>
);
