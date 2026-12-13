import React, { useMemo } from "react";
import { DenteButton, DenteInput, DenteSelect, DenteTextarea } from "../../../ui";
import type { WaitlistUrgency } from "../waitlistTypes";
import { TREATMENT_CATEGORIES } from "../waitlistTypes";

const URGENCY_OPTIONS = [
	{ value: "routine", label: "Плановый осмотр" },
	{ value: "urgent", label: "Острая боль / Cito" },
	{ value: "treatment_plan", label: "По плану лечения" },
	{ value: "hygiene", label: "Профгигиена" },
];

const TIME_OF_DAY_OPTIONS = [
	{ value: "any", label: "Любое время" },
	{ value: "morning", label: "Утро (08:00 - 12:00)" },
	{ value: "day", label: "День (12:00 - 17:00)" },
	{ value: "evening", label: "Вечер (17:00 - 21:00)" },
];

function toWaitlistUrgency(value: string): WaitlistUrgency {
	switch (value) {
		case "urgent":
		case "acute_pain":
		case "treatment_plan":
		case "ortho_endo":
		case "vip":
		case "hygiene":
		case "routine":
			return value;
		default:
			return "routine";
	}
}

export interface WaitlistAddPatientFormProps {
	onSubmit: (e: React.FormEvent) => void;
	isSubmitting: boolean;
	clinicPatients: Array<{ id: string; fullName: string; phone?: string | null }>;
	staffDoctors: Array<{ id: string; fullName: string }>;
	newPatientId: string;
	onSelectPatientId: (id: string) => void;
	newPatientName: string;
	onPatientNameChange: (name: string) => void;
	newPatientPhone?: string;
	onPatientPhoneChange?: (phone: string) => void;
	newDoctorId: string;
	onDoctorIdChange: (id: string) => void;
	newUrgency: WaitlistUrgency;
	onUrgencyChange: (urgency: WaitlistUrgency) => void;
	newCategory: string;
	onCategoryChange: (category: string) => void;
	newTimeOfDay: string;
	onTimeOfDayChange: (time: string) => void;
	newNotes: string;
	onNotesChange: (notes: string) => void;
	onCancel: () => void;
}

export function WaitlistAddPatientForm({
	onSubmit,
	isSubmitting,
	clinicPatients,
	staffDoctors,
	newPatientId,
	onSelectPatientId,
	newPatientName,
	onPatientNameChange,
	newPatientPhone = "",
	onPatientPhoneChange,
	newDoctorId,
	onDoctorIdChange,
	newUrgency,
	onUrgencyChange,
	newCategory,
	onCategoryChange,
	newTimeOfDay,
	onTimeOfDayChange,
	newNotes,
	onNotesChange,
	onCancel,
}: WaitlistAddPatientFormProps) {
	const patientOptions = useMemo(
		() => [
			{ value: "", label: "Выберите существующего пациента" },
			...clinicPatients.map((p) => ({
				value: p.id,
				label: `${p.fullName} (${p.phone || "нет тел."})`,
			})),
		],
		[clinicPatients],
	);

	const doctorOptions = useMemo(
		() => [
			{ value: "", label: "Любой врач клиники" },
			...staffDoctors.map((doc) => ({ value: doc.id, label: doc.fullName })),
		],
		[staffDoctors],
	);

	const categoryOptions = useMemo(
		() => TREATMENT_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
		[],
	);

	const handleFormSubmit = (e: React.FormEvent) => {
		if (isSubmitting) {
			e.preventDefault();
			return;
		}
		onSubmit(e);
	};

	return (
		<form onSubmit={handleFormSubmit} className="space-y-4 pt-1">
			<div className="space-y-2">
				<DenteSelect
					label="Пациент клиники *"
					value={newPatientId}
					onChange={onSelectPatientId}
					options={patientOptions}
					searchable={clinicPatients.length > 6}
				/>

				{!newPatientId && (
					<div className="space-y-2 pt-1">
						<DenteInput
							placeholder="Или введите ФИО нового пациента..."
							value={newPatientName}
							onChange={(e) => onPatientNameChange(e.target.value)}
						/>
						{onPatientPhoneChange && (
							<DenteInput
								type="tel"
								placeholder="Телефон: +7 (___) ___-__-__"
								value={newPatientPhone}
								onChange={(e) => onPatientPhoneChange(e.target.value)}
							/>
						)}
					</div>
				)}
			</div>

			<DenteSelect
				label="Желаемый врач"
				value={newDoctorId}
				onChange={onDoctorIdChange}
				options={doctorOptions}
				searchable={staffDoctors.length > 6}
			/>

			<div className="grid grid-cols-2 gap-3">
				<DenteSelect
					label="Срочность приёма"
					value={newUrgency}
					onChange={(val) => onUrgencyChange(toWaitlistUrgency(val))}
					options={URGENCY_OPTIONS}
				/>
				<DenteSelect
					label="Направление"
					value={newCategory}
					onChange={onCategoryChange}
					options={categoryOptions}
				/>
			</div>

			<DenteSelect
				label="Предпочтительное время"
				value={newTimeOfDay}
				onChange={onTimeOfDayChange}
				options={TIME_OF_DAY_OPTIONS}
			/>

			<DenteTextarea
				label="Клинический комментарий"
				rows={2}
				value={newNotes}
				onChange={(e) => onNotesChange(e.target.value)}
				placeholder="Например: жалуется на реакцию от холодного в зубе 3.6..."
			/>

			<div className="pt-2 flex items-center justify-end gap-2.5">
				<DenteButton variant="secondary" size="md" onClick={onCancel}>
					Отмена
				</DenteButton>
				<DenteButton
					type="submit"
					variant="primary"
					size="md"
					clinicalAutonomy
					loading={isSubmitting}
				>
					{isSubmitting ? "Сохранение..." : "Добавить в лист ожидания"}
				</DenteButton>
			</div>
		</form>
	);
}
