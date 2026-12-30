/**
 * QuickDoctorFormFields.tsx — Core input fields (name, specialty, phone, chair) for QuickAddDoctorModal.
 */

import React from "react";
import { Phone, Pin } from "lucide-react";
import { dentalSpecialtySchema, type DentalSpecialty } from "@dental/shared";
import { DenteInput, DenteSelect } from "../../ui";
import { QUICK_DOCTOR_SPECIALTIES, formatDoctorShortName } from "./quickDoctorTypes";

interface QuickDoctorFormFieldsProps {
	fullName: string;
	setFullName: (name: string) => void;
	specialty: DentalSpecialty;
	setSpecialty: (spec: DentalSpecialty) => void;
	phone: string;
	setPhone: (phone: string) => void;
	preferredChairId: string;
	setPreferredChairId: (chairId: string) => void;
	activeChairs: Array<{ id: string; name: string; room?: string | null | undefined; [key: string]: unknown }>;
	defaultDoctorName: string;
}

export function QuickDoctorFormFields({
	fullName, setFullName, specialty, setSpecialty, phone, setPhone,
	preferredChairId, setPreferredChairId, activeChairs, defaultDoctorName,
}: QuickDoctorFormFieldsProps) {
	const specialtyOptions = QUICK_DOCTOR_SPECIALTIES.map((spec) => ({
		value: spec.id,
		label: spec.label,
	}));
	const chairOptions = [
		{ value: "", label: "Без закрепления (по выбору)" },
		...activeChairs.map((ch) => ({
			value: ch.id,
			label: `${ch.name}${ch.room ? ` (${ch.room})` : ""}`,
		})),
	];

	return (
		<>
			<div className="space-y-1.5">
				<DenteInput
					id="quick-doctor-name"
					label="ФИО врача *"
					type="text"
					value={fullName}
					onChange={(e) => setFullName(e.target.value)}
					placeholder="Например: Иванов Иван Иванович"
					data-testid="quick-doctor-name"
					autoFocus
				/>
				<p className="text-[11px] text-[var(--ink-muted)]">
					Короткое имя для карточки:{" "}
					<span className="font-semibold text-[var(--ink)]">
						{formatDoctorShortName(fullName.trim() || defaultDoctorName)}
					</span>
				</p>
			</div>

			<DenteSelect
				id="quick-doctor-specialty"
				label="Специальность *"
				value={specialty}
				onChange={(val) => {
					const parsed = dentalSpecialtySchema.safeParse(val);
					if (parsed.success) {
						setSpecialty(parsed.data);
					}
				}}
				options={specialtyOptions}
				testId="quick-doctor-specialty"
			/>

			<DenteInput
				id="quick-doctor-phone"
				label="Телефон (опционально)"
				type="tel"
				leftIcon={<Phone className="w-3.5 h-3.5" />}
				value={phone}
				onChange={(e) => setPhone(e.target.value)}
				placeholder="+7 (___) ___-__-__"
				data-testid="quick-doctor-phone"
			/>

			<div className="space-y-1.5">
				<DenteSelect
					id="quick-doctor-preferred-chair"
					label="Закрепленное кресло"
					value={preferredChairId}
					onChange={setPreferredChairId}
					options={chairOptions}
					testId="quick-doctor-preferred-chair"
				/>
				<p className="text-[11px] text-[var(--ink-muted)] flex items-center gap-1">
					<Pin className="w-3 h-3 text-[var(--primary-text)] shrink-0" />
					<span>При выборе этого врача в записи кресло подставится автоматически</span>
				</p>
			</div>
		</>
	);
}
