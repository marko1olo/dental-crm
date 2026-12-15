/**
 * ClinicalMetaAndAnamnesis.tsx — SEMD type selection, doctor/patient metadata and complaints/anamnesis
 */

import React from "react";
import { DenteInput, DenteSelect, DenteStatusBanner, DenteTextarea } from "../../../ui";
import { DentePrintEngine } from "../../../print/DentePrintEngine";
import { generateEgiszSnilsRefusalPrintHtml } from "../../egiszRemdPrintTemplates";
import type { EgiszDentalSemdCode, EgiszDoctorInfo, EgiszPatientInfo } from "../../egiszRemdEngine";

function isEgiszDentalSemdCode(value: string): value is EgiszDentalSemdCode {
	return value === "101" || value === "102" || value === "303" || value === "302" || value === "105";
}

export interface ClinicalMetaAndAnamnesisProps {
	readonly semdDocCode: EgiszDentalSemdCode;
	readonly onSemdDocCodeChange: (code: EgiszDentalSemdCode) => void;
	readonly patient: EgiszPatientInfo;
	readonly onPatientChange: (patient: EgiszPatientInfo) => void;
	readonly doctor: EgiszDoctorInfo;
	readonly onDoctorChange: (doctor: EgiszDoctorInfo) => void;
	readonly complaints: string;
	readonly onComplaintsChange: (complaints: string) => void;
	readonly anamnesisMorbi: string;
	readonly onAnamnesisMorbiChange: (anamnesis: string) => void;
}

const SEMD_DOC_OPTIONS = [
	{ value: "105", label: "Консультация стоматолога (Протокол приёма)" },
	{ value: "302", label: "Первичный осмотр и диагностика" },
	{ value: "303", label: "Протокол лечения и вмешательства" },
] as const;

export const ClinicalMetaAndAnamnesis: React.FC<ClinicalMetaAndAnamnesisProps> = ({
	semdDocCode,
	onSemdDocCodeChange,
	patient,
	onPatientChange,
	doctor,
	onDoctorChange,
	complaints,
	onComplaintsChange,
	anamnesisMorbi,
	onAnamnesisMorbiChange,
}) => {
	const handlePrintSnilsRefusal = () => {
		DentePrintEngine.printHtml(
			generateEgiszSnilsRefusalPrintHtml({
				patientFullName: patient.patientFullName,
			}),
			{
				iframeId: "dente-egisz-snils-refusal-iframe",
				title: "Отказ от предоставления СНИЛС",
			},
		);
	};

	return (
		<div className="space-y-4">
			<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
				<DenteSelect
					label="Вид медицинского документа"
					value={semdDocCode}
					options={[...SEMD_DOC_OPTIONS]}
					onChange={(val) => {
						if (isEgiszDentalSemdCode(val)) {
							onSemdDocCodeChange(val);
						}
					}}
				/>
				<DenteInput
					label="Пациент (ФИО и карта)"
					type="text"
					value={patient.patientFullName}
					onChange={(e) => onPatientChange({ ...patient, patientFullName: e.target.value })}
				/>
				<DenteInput
					label="Лечащий врач (ФИО)"
					type="text"
					value={doctor.doctorFullName}
					onChange={(e) => onDoctorChange({ ...doctor, doctorFullName: e.target.value })}
				/>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
				<DenteTextarea
					label="Жалобы пациента"
					rows={3}
					value={complaints}
					onChange={(e) => onComplaintsChange(e.target.value)}
				/>
				<DenteTextarea
					label="Анамнез заболевания"
					rows={3}
					value={anamnesisMorbi}
					onChange={(e) => onAnamnesisMorbiChange(e.target.value)}
				/>
			</div>

			{!patient.patientSnils?.trim() ? (
				<DenteStatusBanner
					tone="info"
					message="СНИЛС пациента не указан"
					detail="Передача сведений в ЕГИСЗ выполняется в течение 1 рабочего дня после оказания медицинской помощи. Если пациент отказывается предоставить СНИЛС, распечатайте бланк отказа."
					actionLabel="Печать отказа от СНИЛС"
					onAction={handlePrintSnilsRefusal}
				/>
			) : null}
		</div>
	);
};
