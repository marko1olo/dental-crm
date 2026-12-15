/**
 * FnsTaxpayerPatientSection.tsx — Taxpayer and patient information with relationship codes
 */

import React from "react";
import { DenteInput, DenteSelect } from "../../../ui";

export interface FnsTaxpayerPatientSectionProps {
	readonly taxpayerName: string;
	readonly onTaxpayerNameChange: (val: string) => void;
	readonly taxpayerInn: string;
	readonly onTaxpayerInnChange: (val: string) => void;
	readonly taxpayerSnils: string;
	readonly onTaxpayerSnilsChange: (val: string) => void;
	readonly taxPatientName: string;
	readonly onTaxPatientNameChange: (val: string) => void;
	readonly taxRelCode: "1" | "2" | "3" | "4";
	readonly onTaxRelCodeChange: (val: "1" | "2" | "3" | "4") => void;
	readonly taxPatientSnils: string;
	readonly onTaxPatientSnilsChange: (val: string) => void;
}

const RELATIONSHIP_OPTIONS = [
	{ value: "1", label: "1 — Сам налогоплательщик" },
	{ value: "2", label: "2 — Супруг (супруга)" },
	{ value: "3", label: "3 — Родитель" },
	{ value: "4", label: "4 — Ребенок / Подопечный" },
] as const;

export const FnsTaxpayerPatientSection: React.FC<FnsTaxpayerPatientSectionProps> = ({
	taxpayerName,
	onTaxpayerNameChange,
	taxpayerInn,
	onTaxpayerInnChange,
	taxpayerSnils,
	onTaxpayerSnilsChange,
	taxPatientName,
	onTaxPatientNameChange,
	taxRelCode,
	onTaxRelCodeChange,
	taxPatientSnils,
	onTaxPatientSnilsChange,
}) => {
	return (
		<div className="egisz-fns-parties-grid">
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5">
				<div className="text-sm font-semibold text-[var(--ink)]">
					1. Налогоплательщик (Получатель вычета)
				</div>
				<div className="flex flex-col gap-2.5">
					<DenteInput
						label="ФИО налогоплательщика"
						type="text"
						value={taxpayerName}
						onChange={(e) => onTaxpayerNameChange(e.target.value)}
					/>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<DenteInput
							label="ИНН"
							type="text"
							value={taxpayerInn}
							onChange={(e) => onTaxpayerInnChange(e.target.value)}
						/>
						<DenteInput
							label="СНИЛС"
							type="text"
							value={taxpayerSnils}
							onChange={(e) => onTaxpayerSnilsChange(e.target.value)}
						/>
					</div>
				</div>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5">
				<div className="text-sm font-semibold text-[var(--ink)]">
					2. Пациент и степень родства
				</div>
				<div className="flex flex-col gap-2.5">
					<DenteInput
						label="ФИО пациента"
						type="text"
						value={taxPatientName}
						onChange={(e) => onTaxPatientNameChange(e.target.value)}
					/>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<DenteSelect
							label="Степень родства"
							value={taxRelCode}
							options={[...RELATIONSHIP_OPTIONS]}
							onChange={(v) => {
								if (v === "1" || v === "2" || v === "3" || v === "4") {
									onTaxRelCodeChange(v);
								}
							}}
						/>
						<DenteInput
							label="СНИЛС пациента"
							type="text"
							value={taxPatientSnils}
							onChange={(e) => onTaxPatientSnilsChange(e.target.value)}
						/>
					</div>
				</div>
			</div>
		</div>
	);
};
