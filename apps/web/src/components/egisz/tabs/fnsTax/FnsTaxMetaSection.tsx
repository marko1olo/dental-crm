/**
 * FnsTaxMetaSection.tsx — Document number, tax year, and signer name
 */

import React from "react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { DenteInput } from "../../../ui";

export interface FnsTaxMetaSectionProps {
	readonly taxDocNumber: string;
	readonly onTaxDocNumberChange: (val: string) => void;
	readonly taxYear: number;
	readonly onTaxYearChange: (val: number) => void;
	readonly taxSignerName: string;
	readonly onTaxSignerNameChange: (val: string) => void;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
}

export const FnsTaxMetaSection: React.FC<FnsTaxMetaSectionProps> = ({
	taxDocNumber,
	onTaxDocNumberChange,
	taxYear,
	onTaxYearChange,
	taxSignerName,
	onTaxSignerNameChange,
	clinicTimezone,
	referenceDate,
}) => {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const fallbackYear = Number.parseInt(getClinicTodayYmd(resolvedTz, referenceDate).slice(0, 4), 10);

	return (
		<div className="egisz-fns-meta-grid">
			<DenteInput
				label="Номер справки"
				type="text"
				value={taxDocNumber}
				onChange={(e) => onTaxDocNumberChange(e.target.value)}
			/>

			<DenteInput
				label="Налоговый период (год)"
				type="number"
				value={taxYear}
				onChange={(e) => onTaxYearChange(Number.parseInt(e.target.value, 10) || fallbackYear)}
			/>

			<DenteInput
				label="Подписант (руководитель)"
				type="text"
				value={taxSignerName}
				onChange={(e) => onTaxSignerNameChange(e.target.value)}
			/>
		</div>
	);
};
