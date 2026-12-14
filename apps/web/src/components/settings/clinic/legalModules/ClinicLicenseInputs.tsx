import React from "react";
import { DenteInput } from "../../../ui";
import type {
	LicenseValidationResult,
	UpdateClinicProfileDraftFn,
} from "./clinicLegalTypes";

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
				label="Номер лицензии (формат Л041-...)"
				data-testid="input-clinic-license-number"
				placeholder="Л041-01137-77/00345678"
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

			<DenteInput
				type="text"
				label="Дата выдачи лицензии"
				data-testid="input-clinic-license-issued-at"
				placeholder="12.05.2021"
				value={medicalLicenseIssuedAt}
				hint="По закону 99-ФЗ лицензии действуют бессрочно"
				onChange={(e) =>
					updateClinicProfileDraft("medicalLicenseIssuedAt", e.target.value)
				}
			/>

			<div className="sm:col-span-2">
				<DenteInput
					type="text"
					label="Кем выдана лицензия (Лицензирующий орган)"
					data-testid="input-clinic-license-issuer"
					placeholder="Департамент здравоохранения города Москвы"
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
