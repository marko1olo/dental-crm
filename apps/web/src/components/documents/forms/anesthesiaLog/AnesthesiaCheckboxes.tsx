import React from "react";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";

export const AnesthesiaCheckboxes: React.FC = React.memo(
	function AnesthesiaCheckboxes() {
		const {
			anesthesiaRisksExplained, setAnesthesiaRisksExplained,
			anesthesiaAllergyRestrictionsChecked, setAnesthesiaAllergyRestrictionsChecked,
			anesthesiaConsentConfirmed, setAnesthesiaConsentConfirmed,
		} = useDocumentStore(useShallow((s) => ({ anesthesiaRisksExplained: s.anesthesiaRisksExplained, setAnesthesiaRisksExplained: s.setAnesthesiaRisksExplained, anesthesiaAllergyRestrictionsChecked: s.anesthesiaAllergyRestrictionsChecked, setAnesthesiaAllergyRestrictionsChecked: s.setAnesthesiaAllergyRestrictionsChecked, anesthesiaConsentConfirmed: s.anesthesiaConsentConfirmed, setAnesthesiaConsentConfirmed: s.setAnesthesiaConsentConfirmed })));

		return (
			<>
				<label className="document-payload-checkbox">
					<input
						checked={anesthesiaRisksExplained}
						type="checkbox"
						onChange={(e) => setAnesthesiaRisksExplained(e.target.checked)}
					/>
					Пациенту объяснены риски и ограничения анестезии
				</label>
				<label className="document-payload-checkbox">
					<input
						checked={anesthesiaAllergyRestrictionsChecked}
						type="checkbox"
						onChange={(e) => setAnesthesiaAllergyRestrictionsChecked(e.target.checked)}
					/>
					Аллергии, лекарства и ограничения проверены до введения
				</label>
				<label className="document-payload-checkbox">
					<input
						checked={anesthesiaConsentConfirmed}
						type="checkbox"
						onChange={(e) => setAnesthesiaConsentConfirmed(e.target.checked)}
					/>
					Пациент согласен на выбранную местную анестезию
				</label>
			</>
		);
	},
);
