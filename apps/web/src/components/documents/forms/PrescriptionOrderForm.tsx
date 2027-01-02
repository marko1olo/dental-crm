import React, { useMemo } from "react";
import { useDocumentStore } from "../../../store/documentStore";
import { validatePrescriptionItemStrict } from "../prescriptionPrintEngine";
import { PrescriptionQuickDrugsBar } from "./prescriptionOrder/PrescriptionQuickDrugsBar";
import { PrescriptionValidationAlert } from "./prescriptionOrder/PrescriptionValidationAlert";
import { PrescriptionFormFields } from "./prescriptionOrder/PrescriptionFormFields";
import { useShallow } from "zustand/react/shallow";

export interface PrescriptionOrderFormProps {
	renderClinicalToothRowsEditor?: () => React.ReactNode;
}

export const PrescriptionOrderForm: React.FC<PrescriptionOrderFormProps> = React.memo(
	function PrescriptionOrderForm({ renderClinicalToothRowsEditor }) {
		const {
			prescriptionMedication,
			prescriptionDosage,
			prescriptionInstructions,
		} = useDocumentStore(useShallow((s) => ({ prescriptionMedication: s.prescriptionMedication, prescriptionDosage: s.prescriptionDosage, prescriptionInstructions: s.prescriptionInstructions })));

		const validation = useMemo(() => {
			if (!prescriptionMedication.trim() && !prescriptionInstructions.trim()) {
				return null;
			}
			return validatePrescriptionItemStrict({
				mnnLatin: prescriptionMedication,
				dosage: prescriptionDosage,
				formAndDispenseLatin: "D.t.d. N 20",
				signaRu: prescriptionInstructions,
			});
		}, [prescriptionMedication, prescriptionDosage, prescriptionInstructions]);

		return (
			<article className="document-payload-card flex flex-col gap-3">
				<div>
					<h3>Назначение препаратов (Рецептурный бланк)</h3>
					<p>Рецептурный бланк с выпиской по МНН для аптеки.</p>
				</div>

				<PrescriptionQuickDrugsBar />
				<PrescriptionValidationAlert validation={validation} />

				<PrescriptionFormFields renderClinicalToothRowsEditor={renderClinicalToothRowsEditor} />
			</article>
		);
	},
);
