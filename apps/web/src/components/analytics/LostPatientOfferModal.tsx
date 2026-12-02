import React from "react";
import type { PersonalizedOfferResult } from "./analyticsWidgetData.js";
import { LostPatientOfferDetails } from "./lostPatientsModules/LostPatientOfferDetails";
import { LostPatientOfferFooter } from "./lostPatientsModules/LostPatientOfferFooter";
import type { LostPatientRow } from "./lostPatientsModules/lostPatientTypes";
import { ResponsiveModalSurface } from "../ui";

export type { LostPatientRow };

export interface LostPatientOfferModalProps {
	readonly patient: LostPatientRow;
	readonly activeOffer: PersonalizedOfferResult;
	readonly copiedText: boolean;
	readonly onCopy: () => void;
	readonly onClose: () => void;
}

export const LostPatientOfferModal: React.FC<LostPatientOfferModalProps> = ({
	patient,
	activeOffer,
	copiedText,
	onCopy,
	onClose,
}) => {
	return (
		<ResponsiveModalSurface
			open
			onClose={onClose}
			title={activeOffer.title}
			subtitle={`Индивидуальное предложение для ${patient.patientName}`}
			size="md"
			testId="lost-patient-offer-modal"
			footer={
				<LostPatientOfferFooter
					patient={patient}
					activeOffer={activeOffer}
					copiedText={copiedText}
					onCopy={onCopy}
					onClose={onClose}
				/>
			}
		>
			<LostPatientOfferDetails patient={patient} activeOffer={activeOffer} />
		</ResponsiveModalSurface>
	);
};

export default LostPatientOfferModal;
