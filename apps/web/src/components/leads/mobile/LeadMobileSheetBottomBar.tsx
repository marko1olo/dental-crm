/**
 * DENTE Dental CRM — Leads Mobile Bottom Sheet Bottom Action Bar
 * Sticky Primary CTA (Schedule Appointment) & Secondary (Create Patient Only)
 * Mandate 8b (<= 120 lines), Natural Thumb Zone
 */

import { Calendar, UserPlus } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";

interface LeadMobileSheetBottomBarProps {
	lead: Lead;
	onClose: () => void;
	onSchedule?: ((id: string) => void) | undefined;
	onQuickSchedule?: ((id: string) => Promise<void> | void) | undefined;
	onCreatePatient?: ((lead: Lead) => Promise<void> | void) | undefined;
	creatingPatientLeadId?: string | null | undefined;
}

export const LeadMobileSheetBottomBar: React.FC<
	LeadMobileSheetBottomBarProps
> = ({
	lead,
	onClose,
	onSchedule,
	onQuickSchedule,
	onCreatePatient,
	creatingPatientLeadId,
}) => {
	const handleScheduleClick = () => {
		onClose();
		if (onSchedule) onSchedule(lead.id);
		else if (onQuickSchedule) onQuickSchedule(lead.id);
	};

	return (
		<div className="p-4 border-t border-[var(--line)] bg-[var(--paper)] space-y-2 pb-[max(16px,env(safe-area-inset-bottom))] shrink-0">
			<DenteButton
				variant="primary"
				size="lg"
				fullWidth
				onClick={handleScheduleClick}
				leftIcon={<Calendar className="w-4 h-4" />}
				className="rounded-[14px] font-bold text-[15px]"
				data-testid="bottom-sheet-schedule-cta"
			>
				Записать на приём в расписание
			</DenteButton>

			{!lead.existingPatient && onCreatePatient && (
				<DenteButton
					variant="secondary"
					size="lg"
					fullWidth
					onClick={() => onCreatePatient(lead)}
					aria-busy={creatingPatientLeadId === lead.id}
					leftIcon={<UserPlus className="w-4 h-4" />}
					className="rounded-[12px] !bg-[var(--paper-soft)] font-semibold text-[13.5px]"
					data-testid="bottom-sheet-create-patient-btn"
				>
					{creatingPatientLeadId === lead.id
						? "Создание карты..."
						: "Создать карту пациента (без записи)"}
				</DenteButton>
			)}
		</div>
	);
};
