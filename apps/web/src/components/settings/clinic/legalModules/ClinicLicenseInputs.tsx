import React from "react";
import { DenteDateInput, DenteInput } from "../../../ui";
import type {
	LicenseValidationResult,
	UpdateClinicProfileDraftFn,
} from "./clinicLegalTypes";

function toIsoDateValue(raw: string): string {
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	const ruMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
	if (ruMatch) return `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}`;
	return "";
}

interface ClinicLicenseInputsProps {
	licenseNumber: string;
	licenseValidation: LicenseValidationResult;
	medicalLicenseIssuedAt: string;
	medicalLicenseIssuer: string;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
}

export const ClinicLicenseInputs: React.FC<ClinicLicenseInputsProps> = ({
	licenseNumber,
	licenseValidation,
	medicalLicenseIssuedAt,
	medicalLicenseIssuer,
	updateClinicProfileDraft,
}) => {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
			<DenteInput
				type="text"
				label="Номер лицензии"
				data-testid="input-clinic-license-number"
				placeholder="Л041-00000-00/00000000"
				value={licenseNumber}
				error={licenseNumber && !licenseValidation.isValid ? licenseValidation.message : undefined}
				hint={
					licenseNumber && !licenseValidation.isValid
						? undefined
						: "Номер из единого реестра учета лицензий (ЕРУЛ)"
				}
				onChange={(e) =>
					updateClinicProfileDraft("medicalLicenseNumber", e.target.value.trim())
				}
			/>

			<DenteDateInput
				mode="date"
				label="Дата выдачи лицензии"
				data-testid="input-clinic-license-issued-at"
				value={toIsoDateValue(medicalLicenseIssuedAt)}
				hint="Медицинские лицензии действуют бессрочно"
				onChange={(nextIsoDate) =>
					updateClinicProfileDraft("medicalLicenseIssuedAt", nextIsoDate)
				}
			/>

			<div className="sm:col-span-2">
				<DenteInput
					type="text"
					label="Кем выдана лицензия (Лицензирующий орган)"
					data-testid="input-clinic-license-issuer"
					placeholder="Например: Минздрав региона"
					value={medicalLicenseIssuer}
					hint="Указывается в шапке информированных добровольных согласий (ИДС)"
					onChange={(e) =>
						updateClinicProfileDraft("medicalLicenseIssuer", e.target.value)
					}
				/>
			</div>
		</div>
	);
};
