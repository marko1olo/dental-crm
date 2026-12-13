import React from "react";
import { DenteInput, DenteSelect } from "../../../ui";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface RepresentativeFullModeExtrasProps {
	patient?: PatientGeneralInfo | null | undefined;
	disabled?: boolean;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
}

export const RepresentativeFullModeExtras: React.FC<RepresentativeFullModeExtrasProps> = ({
	patient,
	disabled = false,
	onUpdatePatient,
}) => {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
			<DenteSelect
				label="Кому выдавать медицинскую документацию и справки:"
				value={patient?.preferredDocumentRecipient ?? "Лично пациенту"}
				onChange={(val) => onUpdatePatient?.("preferredDocumentRecipient", val)}
				disabled={disabled}
				options={[
					{ value: "Лично пациенту", label: "Лично пациенту" },
					{ value: "Законному представителю", label: "Законному представителю" },
					{ value: "По нотариальной доверенности", label: "По нотариальной доверенности" },
				]}
			/>

			<DenteInput
				label="Основание обработки персональных данных:"
				type="text"
				className="text-xs"
				value={patient?.dataProcessingBasisNote ?? "Согласие на ОПД от первичного приема"}
				onChange={(e) => onUpdatePatient?.("dataProcessingBasisNote", e.target.value)}
				placeholder="Согласие на ОПД №..."
				disabled={disabled}
			/>
		</div>
	);
};
