/**
 * apps/web/src/components/visit/anamnesisTab/SomaticRiskClarifyInputs.tsx
 *
 * Уточняющие поля ввода для антикоагулянтов, бисфосфонатов и триместра беременности (Мандат 8e).
 */

import React, { useId } from "react";
import { DenteInput, DenteSelect } from "../../ui";
import type { PregnancyTrimester } from "./types";

export interface SomaticRiskClarifyInputsProps {
	readonly selectedRisks: readonly string[];
	readonly anticoagulantName: string;
	readonly setAnticoagulantName: (value: string) => void;
	readonly bisphosphonateName: string;
	readonly setBisphosphonateName: (value: string) => void;
	readonly pregnancyTrimester: PregnancyTrimester;
	readonly setPregnancyTrimester: (value: PregnancyTrimester) => void;
}

export const SomaticRiskClarifyInputs: React.FC<SomaticRiskClarifyInputsProps> = ({
	selectedRisks,
	anticoagulantName,
	setAnticoagulantName,
	bisphosphonateName,
	setBisphosphonateName,
	pregnancyTrimester,
	setPregnancyTrimester,
}) => {
	const anticoagulantInputId = useId();
	const bisphosphonateInputId = useId();

	const hasAnti = selectedRisks.some((r) => r.includes("антикоагулянт"));
	const hasBis = selectedRisks.some((r) => r.includes("бисфосфонат"));
	const hasPreg = selectedRisks.some((r) => r.includes("Беременность") || r.includes("лактац"));

	if (!hasAnti && !hasBis && !hasPreg) return null;

	return (
		<div className="anamnesis-clarify-card">
			{hasAnti && (
				<div className="flex flex-col gap-1">
					<DenteInput
						id={anticoagulantInputId}
						type="text"
						label="Препарат антикоагулянта и МНО:"
						value={anticoagulantName}
						onChange={(e) => setAnticoagulantName(e.target.value)}
						placeholder="Варфарин (МНО 2.1), Ксарелто 20 мг..."
						className="anamnesis-input"
					/>
				</div>
			)}

			{hasBis && (
				<div className="flex flex-col gap-1">
					<DenteInput
						id={bisphosphonateInputId}
						type="text"
						label="Препарат бисфосфонатов (риск БОНЧ):"
						value={bisphosphonateName}
						onChange={(e) => setBisphosphonateName(e.target.value)}
						placeholder="Акласта 5 мг/год, Пролиа, Зомета..."
						className="anamnesis-input"
					/>
				</div>
			)}

			{hasPreg && (
				<div className="flex flex-col gap-1">
					<DenteSelect
						label="Срок / Период лактации:"
						ariaLabel="Срок беременности или период лактации"
						value={pregnancyTrimester}
						options={[
							{ value: "trimester_1", label: "1-й триместр (неотложка, без адреналина)" },
							{ value: "trimester_2", label: "2-й триместр (безопасное окно)" },
							{ value: "trimester_3", label: "3-й триместр" },
							{ value: "lactation", label: "Период лактации / ГВ" },
						]}
						onChange={(val) => {
							if (
								val === "trimester_1" ||
								val === "trimester_2" ||
								val === "trimester_3" ||
								val === "lactation"
							) {
								setPregnancyTrimester(val);
							}
						}}
						className="anamnesis-input"
					/>
				</div>
			)}
		</div>
	);
};
