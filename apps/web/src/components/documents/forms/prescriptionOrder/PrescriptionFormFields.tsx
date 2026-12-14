import React from "react";
import { DenteInput, DenteTextarea } from "../../../ui/index.js";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";

export interface PrescriptionFormFieldsProps {
	renderClinicalToothRowsEditor?: (() => React.ReactNode) | undefined;
}

export const PrescriptionFormFields: React.FC<PrescriptionFormFieldsProps> = React.memo(
	function PrescriptionFormFields({ renderClinicalToothRowsEditor }) {
		const {
			prescriptionMedication, setPrescriptionMedication,
			prescriptionDosage, setPrescriptionDosage,
			prescriptionInstructions, setPrescriptionInstructions,
			prescriptionDuration, setPrescriptionDuration,
			prescriptionSafetyNotes, setPrescriptionSafetyNotes,
			prescriptionUrgentContactReason, setPrescriptionUrgentContactReason,
		} = useDocumentStore(useShallow((s) => ({ prescriptionMedication: s.prescriptionMedication, setPrescriptionMedication: s.setPrescriptionMedication, prescriptionDosage: s.prescriptionDosage, setPrescriptionDosage: s.setPrescriptionDosage, prescriptionInstructions: s.prescriptionInstructions, setPrescriptionInstructions: s.setPrescriptionInstructions, prescriptionDuration: s.prescriptionDuration, setPrescriptionDuration: s.setPrescriptionDuration, prescriptionSafetyNotes: s.prescriptionSafetyNotes, setPrescriptionSafetyNotes: s.setPrescriptionSafetyNotes, prescriptionUrgentContactReason: s.prescriptionUrgentContactReason, setPrescriptionUrgentContactReason: s.setPrescriptionUrgentContactReason })));

		return (
			<div className="document-payload-collapsed-content" style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
				{typeof renderClinicalToothRowsEditor === "function" ? renderClinicalToothRowsEditor() : null}
				<DenteInput
					label="Препарат"
					value={prescriptionMedication}
					onChange={(e) => setPrescriptionMedication(e.target.value)}
					placeholder="например: ибупрофен"
				/>
				<DenteInput
					label="Дозировка"
					value={prescriptionDosage}
					onChange={(e) => setPrescriptionDosage(e.target.value)}
				/>
				<DenteTextarea
					label="Режим приема"
					value={prescriptionInstructions}
					onChange={(e) => setPrescriptionInstructions(e.target.value)}
					rows={2}
				/>
				<DenteInput
					label="Длительность"
					value={prescriptionDuration}
					onChange={(e) => setPrescriptionDuration(e.target.value)}
				/>
				<DenteTextarea
					label="Памятка пациенту"
					value={prescriptionSafetyNotes}
					onChange={(e) => setPrescriptionSafetyNotes(e.target.value)}
					rows={3}
				/>
				<DenteTextarea
					label="Срочно связаться если"
					value={prescriptionUrgentContactReason}
					onChange={(e) => setPrescriptionUrgentContactReason(e.target.value)}
					rows={2}
				/>
			</div>
		);
	},
);
