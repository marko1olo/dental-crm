/**
 * FnsTaxMetaSection.tsx — Document number, tax year, and signer name
 */

import React from "react";
import { DenteInput } from "../../../ui";

export interface FnsTaxMetaSectionProps {
	readonly taxDocNumber: string;
	readonly onTaxDocNumberChange: (val: string) => void;
	readonly taxYear: number;
	readonly onTaxYearChange: (val: number) => void;
	readonly taxSignerName: string;
	readonly onTaxSignerNameChange: (val: string) => void;
}

export const FnsTaxMetaSection: React.FC<FnsTaxMetaSectionProps> = ({
	taxDocNumber,
	onTaxDocNumberChange,
	taxYear,
	onTaxYearChange,
	taxSignerName,
	onTaxSignerNameChange,
}) => {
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
				onChange={(e) => onTaxYearChange(Number(e.target.value) || 2026)}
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
