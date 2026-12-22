/**
 * DENTE Dental CRM — Lead Form Header & Badges
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { LeadFormContactBar } from "./LeadFormContactBar";
import { LeadFormPatientAndAudioBadges } from "./LeadFormPatientAndAudioBadges";

interface LeadFormHeaderProps {
	currentLead: Lead | null;
	borderColor: string;
	onOpenPatient: (patientId: string) => void;
}

export const LeadFormHeader: React.FC<LeadFormHeaderProps> = ({
	currentLead,
	borderColor,
	onOpenPatient,
}) => {
	if (!currentLead) return null;

	return (
		<>
			<LeadFormContactBar currentLead={currentLead} borderColor={borderColor} />
			<LeadFormPatientAndAudioBadges
				currentLead={currentLead}
				borderColor={borderColor}
				onOpenPatient={onOpenPatient}
			/>
		</>
	);
};
