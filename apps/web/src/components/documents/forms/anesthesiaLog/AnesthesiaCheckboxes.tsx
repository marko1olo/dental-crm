import React from "react";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox } from "../../../ui/index.js";

export const AnesthesiaCheckboxes: React.FC = React.memo(
	function AnesthesiaCheckboxes() {
		const {
			anesthesiaRisksExplained, setAnesthesiaRisksExplained,
			anesthesiaAllergyRestrictionsChecked, setAnesthesiaAllergyRestrictionsChecked,
			anesthesiaConsentConfirmed, setAnesthesiaConsentConfirmed,
		} = useDocumentStore(useShallow((s) => ({ anesthesiaRisksExplained: s.anesthesiaRisksExplained, setAnesthesiaRisksExplained: s.setAnesthesiaRisksExplained, anesthesiaAllergyRestrictionsChecked: s.anesthesiaAllergyRestrictionsChecked, setAnesthesiaAllergyRestrictionsChecked: s.setAnesthesiaAllergyRestrictionsChecked, anesthesiaConsentConfirmed: s.anesthesiaConsentConfirmed, setAnesthesiaConsentConfirmed: s.setAnesthesiaConsentConfirmed })));

		return (
			<>
				<DenteCheckbox
					checked={anesthesiaRisksExplained}
					onCheckedChange={setAnesthesiaRisksExplained}
					label="Пациенту объяснены риски и ограничения анестезии"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={anesthesiaAllergyRestrictionsChecked}
					onCheckedChange={setAnesthesiaAllergyRestrictionsChecked}
					label="Аллергии, лекарства и ограничения проверены до введения"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={anesthesiaConsentConfirmed}
					onCheckedChange={setAnesthesiaConsentConfirmed}
					label="Пациент согласен на выбранную местную анестезию"
					className="document-payload-checkbox"
				/>
			</>
		);
	},
);
