/**
 * DENTE Dental CRM — Lead Form Details Fields (Revenue, Notes, Clinical Tags)
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteTextarea } from "../../ui/DenteTextarea";

interface LeadFormDetailsFieldsProps {
	editForm: Partial<Lead>;
	setEditForm: React.Dispatch<React.SetStateAction<Partial<Lead>>>;
	fieldStyle: React.CSSProperties;
	rowStyle: React.CSSProperties;
	borderColor: string;
}

const QUICK_SERVICES = [
	"Острая боль",
	"Терапия / Кариес",
	"Профгигиена",
	"Имплантация",
	"Ортопедия / Коронки",
	"Консультация",
] as const;

export const LeadFormDetailsFields: React.FC<LeadFormDetailsFieldsProps> = ({
	editForm,
	setEditForm,
	rowStyle,
}) => {
	const handleAddService = (service: string) => {
		setEditForm((prev) => {
			const existingTags = Array.isArray(prev.clinicalTags) ? prev.clinicalTags : [];
			const nextTags = existingTags.includes(service)
				? existingTags
				: [...existingTags, service];
			const currentNotes = prev.notes || "";
			const nextNotes = currentNotes ? `${currentNotes}, ${service}` : service;
			return { ...prev, clinicalTags: nextTags, notes: nextNotes };
		});
	};

	return (
		<>
			<div style={rowStyle}>
				<DenteInput
					id="edit-lead-revenue"
					label="Ожидаемая выручка (₽)"
					type="text"
					value={editForm.expectedRevenue || ""}
					onChange={(e) => setEditForm({ ...editForm, expectedRevenue: e.target.value })}
					placeholder="15000"
				/>
			</div>
			<div style={rowStyle}>
				<DenteTextarea
					id="edit-lead-notes"
					label="Желаемая услуга / Жалобы / Примечания"
					rows={2}
					value={editForm.notes || ""}
					onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
					placeholder="Например: острая боль, интересует имплантация, запись после 18:00"
				/>
				<div className="flex gap-1.5 flex-wrap mt-0.5">
					{QUICK_SERVICES.map((service) => (
						<DenteButton
							key={service}
							variant="secondary"
							size="sm"
							onClick={() => handleAddService(service)}
							className="sm:!h-6 sm:!min-h-[24px] !px-2 text-[11px] !text-[var(--primary-text)]"
						>
							+ {service}
						</DenteButton>
					))}
				</div>
			</div>
		</>
	);
};
