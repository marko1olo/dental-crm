import React from "react";
import { formatPhoneNumber } from "../../../../utils/inputSanitation";
import { DenteInput } from "../../../ui";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface RepresentativeFormInputsProps {
	patient?: PatientGeneralInfo | null | undefined;
	disabled?: boolean;
	compact?: boolean;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
}

export const RepresentativeFormInputs: React.FC<RepresentativeFormInputsProps> = ({
	patient,
	disabled = false,
	compact = false,
	onUpdatePatient,
}) => {
	return (
		<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--glass-border)]">
			<DenteInput
				label="ФИО представителя / сопровождающего"
				type="text"
				className={compact ? "text-xs h-8" : "text-xs"}
				value={patient?.representativeFullName ?? ""}
				onChange={(e) => onUpdatePatient?.("representativeFullName", e.target.value)}
				placeholder="Фамилия Имя Отчество"
				disabled={disabled}
				data-testid="input-representative-fullname"
			/>

			<DenteInput
				label="Телефон представителя"
				type="tel"
				className={compact ? "text-xs h-8" : "text-xs"}
				value={patient?.representativePhone ?? ""}
				onChange={(e) => onUpdatePatient?.("representativePhone", formatPhoneNumber(e.target.value))}
				placeholder="+7 (___) ___-__-__"
				disabled={disabled}
				data-testid="input-representative-phone"
			/>

			<DenteInput
				label="Документ-основание (Свид-во / Доверенность)"
				type="text"
				className={compact ? "text-xs h-8" : "text-xs"}
				value={patient?.representativeDoc ?? ""}
				onChange={(e) => onUpdatePatient?.("representativeDoc", e.target.value)}
				placeholder="Свидетельство II-МЮ №123456"
				disabled={disabled}
				data-testid="input-representative-doc"
			/>
		</div>
	);
};
