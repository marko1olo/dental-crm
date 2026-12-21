/**
 * DENTE Dental CRM — Lead Form Header & Badges
 * Mandate 8b (<= 120 lines)
 */

import { Edit2, X } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { LeadFormContactBar } from "./LeadFormContactBar";
import { LeadFormPatientAndAudioBadges } from "./LeadFormPatientAndAudioBadges";
import { DenteButton } from "../../ui/DenteButton";

interface LeadFormHeaderProps {
	isNew: boolean;
	currentLead: Lead | null;
	borderColor: string;
	onClose: () => void;
	onOpenPatient: (patientId: string) => void;
}

export const LeadFormHeader: React.FC<LeadFormHeaderProps> = ({
	isNew,
	currentLead,
	borderColor,
	onClose,
	onOpenPatient,
}) => {
	return (
		<>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					marginBottom: 16,
				}}
			>
				<h3
					style={{
						margin: 0,
						fontSize: 18,
						fontWeight: 600,
						color: "var(--ink)",
						display: "flex",
						alignItems: "center",
						gap: 8,
					}}
				>
					<Edit2 size={20} className="text-[var(--primary)]" />
					{isNew ? "Добавить обращение" : "Редактировать обращение"}
				</h3>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="!w-8 !h-8 !px-0"
					aria-label="Закрыть модальное окно"
					leftIcon={<X className="w-5 h-5 shrink-0 text-current" />}
				/>
			</div>

			{currentLead && (
				<LeadFormContactBar currentLead={currentLead} borderColor={borderColor} />
			)}

			<LeadFormPatientAndAudioBadges
				currentLead={currentLead}
				borderColor={borderColor}
				onOpenPatient={onOpenPatient}
			/>
		</>
	);
};
