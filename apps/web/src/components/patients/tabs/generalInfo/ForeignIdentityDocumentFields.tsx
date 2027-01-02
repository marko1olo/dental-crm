import React from "react";
import { DenteDateInput, DenteInput } from "../../../ui";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface ForeignIdentityDocumentFieldsProps {
	patient?: PatientGeneralInfo | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	disabled?: boolean | undefined;
}

export const ForeignIdentityDocumentFields: React.FC<ForeignIdentityDocumentFieldsProps> = ({
	patient, onUpdatePatient, disabled = false,
}) => {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
			<DenteInput
				label="Серия и номер документа"
				type="text"
				className="text-xs"
				value={patient?.passportNumber || patient?.passportSeries || ""}
				onChange={(e) => {
					if (patient?.passportSeries) {
						onUpdatePatient?.("passportSeries", "");
					}
					onUpdatePatient?.("passportNumber", e.target.value);
				}}
				placeholder="Серия и номер документа" disabled={disabled} data-testid="input-passport-number"
			/>

			<DenteDateInput
				label="Дата выдачи"
				mode="date"
				value={patient?.passportIssuedDate ?? ""}
				onChange={(val) => onUpdatePatient?.("passportIssuedDate", val)}
				disabled={disabled} data-testid="input-passport-issued-date"
			/>

			<DenteInput
				label="Орган выдачи"
				type="text"
				className="text-xs"
				value={patient?.passportIssuedBy ?? ""}
				onChange={(e) => onUpdatePatient?.("passportIssuedBy", e.target.value)}
				placeholder="Кем выдан документ" disabled={disabled} data-testid="input-passport-issued-by"
			/>
		</div>
	);
};
