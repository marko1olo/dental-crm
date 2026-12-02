import React, { useMemo } from "react";
import { Sparkles } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import { useDocumentStore } from "../../../../store/documentStore";
import {
	DENTAL_STATUTORY_MNN_CATALOG,
	type DentalMnnDefinition,
} from "../../prescriptionPrintEngine";
import { useShallow } from "zustand/react/shallow";

export const PrescriptionQuickDrugsBar: React.FC = React.memo(function PrescriptionQuickDrugsBar() {
	const {
		setPrescriptionMedication,
		setPrescriptionDosage,
		setPrescriptionInstructions,
		setPrescriptionDuration,
		setPrescriptionSafetyNotes,
	} = useDocumentStore(useShallow((s) => ({ setPrescriptionMedication: s.setPrescriptionMedication, setPrescriptionDosage: s.setPrescriptionDosage, setPrescriptionInstructions: s.setPrescriptionInstructions, setPrescriptionDuration: s.setPrescriptionDuration, setPrescriptionSafetyNotes: s.setPrescriptionSafetyNotes })));

	const quickDrugs = useMemo(
		() =>
			DENTAL_STATUTORY_MNN_CATALOG.filter((d) =>
				[
					"amoxicillin",
					"amoxicillin_clavulanate",
					"ibuprofen",
					"nimesulide",
					"chlorhexidine",
				].includes(d.id),
			),
		[],
	);

	const applyQuickDrug = (drug: DentalMnnDefinition) => {
		setPrescriptionMedication(`${drug.mnnRu} (${drug.mnnLatin})`);
		if (drug.standardDosages[0]) {
			setPrescriptionDosage(drug.standardDosages[0]);
		}
		setPrescriptionInstructions(drug.standardSignaRussianTemplate);
		setPrescriptionDuration(
			drug.category === "antibiotic"
				? "5–7 дней"
				: drug.category === "antiseptic"
					? "7–10 дней"
					: "3–5 дней",
		);
		setPrescriptionSafetyNotes(
			`Максимальная суточная доза: ${drug.maxDailyDoseRu}.${drug.pediatricNotesRu ? ` ${drug.pediatricNotesRu}` : ""}`,
		);
	};

	return (
		<div className="flex flex-wrap gap-1.5 my-2">
			{quickDrugs.map((drug) => (
				<DenteButton
					key={drug.id}
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => applyQuickDrug(drug)}
					title={`Выбрать шаблон: ${drug.mnnRu} (${drug.categoryLabelRu})`}
					leftIcon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
				>
					{drug.mnnRu}
				</DenteButton>
			))}
		</div>
	);
});
