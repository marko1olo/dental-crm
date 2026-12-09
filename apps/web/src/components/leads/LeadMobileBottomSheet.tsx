/**
 * DENTE Dental CRM — Sovereign Native Apple HIG Bottom Sheet for Lead Details
 * Mandate 8b (<= 120 lines), Apple HIG Natural Thumb Zone First
 */

import React, { useEffect, useState } from "react";
import type { LeadStatus } from "../../store/leadsStore";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { LeadMobileSheetBottomBar } from "./mobile/LeadMobileSheetBottomBar";
import { LeadMobileSheetClinicalCard } from "./mobile/LeadMobileSheetClinicalCard";
import { LeadMobileSheetContactCard } from "./mobile/LeadMobileSheetContactCard";
import { LeadMobileSheetStagesAndNotes } from "./mobile/LeadMobileSheetStagesAndNotes";
import type { LeadMobileBottomSheetProps } from "./mobile/mobileSheetTypes";
import { useMobileSheetLeadData } from "./mobile/useMobileSheetLeadData";

export type { LeadMobileBottomSheetProps };

export const LeadMobileBottomSheet = ({
	lead,
	isOpen,
	onClose,
	onStatusChange,
	onSchedule,
	onQuickSchedule,
	onCreatePatient,
	onUpdateNotes,
	onOpenPatientCard,
	creatingPatientLeadId,
}: LeadMobileBottomSheetProps) => {
	const [notesText, setNotesText] = useState("");
	const [isSavingNotes, setIsSavingNotes] = useState(false);

	useEffect(() => {
		if (lead) setNotesText(lead.notes || "");
	}, [lead]);

	useEffect(() => {
		document.body.style.overflow = isOpen ? "hidden" : "";
		return () => { document.body.style.overflow = ""; };
	}, [isOpen]);

	if (!isOpen || !lead) return null;

	const { sla, channelBadge, channelLabel, rawPhone } = useMobileSheetLeadData(lead);

	const handleSaveNotes = async () => {
		if (!onUpdateNotes || notesText === (lead.notes || "")) return;
		setIsSavingNotes(true);
		try {
			await onUpdateNotes(lead.id, notesText);
		} finally {
			setIsSavingNotes(false);
		}
	};

	const handleStageClick = (e: React.MouseEvent, targetStatus: LeadStatus) => {
		if (targetStatus === lead.status) return;
		const dropReason = targetStatus === "trash" ? (lead.dropReason || "Отказ / Неактуально") : undefined;
		onStatusChange(e, lead.id, targetStatus, dropReason ? { dropReason } : undefined);
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={lead.name}
			subtitle={`${channelLabel} · ${sla.label}`}
			size="md"
			testId="lead-mobile-bottom-sheet"
			footer={
				<LeadMobileSheetBottomBar
					lead={lead}
					onClose={onClose}
					onSchedule={onSchedule}
					onQuickSchedule={onQuickSchedule}
					onCreatePatient={onCreatePatient}
					creatingPatientLeadId={creatingPatientLeadId}
				/>
			}
		>
			<div className="space-y-3">
				<LeadMobileSheetContactCard name={lead.name} phone={lead.phone} rawPhone={rawPhone} expectedRevenue={lead.expectedRevenue} />
				<LeadMobileSheetClinicalCard lead={lead} sla={sla} channelBadge={channelBadge} channelLabel={channelLabel} onOpenPatientCard={onOpenPatientCard} />
				<LeadMobileSheetStagesAndNotes
					lead={lead}
					notesText={notesText}
					setNotesText={setNotesText}
					isSavingNotes={isSavingNotes}
					onSaveNotes={handleSaveNotes}
					onStageClick={handleStageClick}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};
