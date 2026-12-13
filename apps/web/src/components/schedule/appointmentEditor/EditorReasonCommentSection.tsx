import React from "react";
import { DenteButton, DenteInput, DenteTextarea } from "../../ui";
import type { AppointmentCardEditorProps } from "./types";

const REASON_CHIPS = [
	"Кариес", "Пульпит", "Удаление", "Осмотр", "Профгигиена",
	"Консультация", "Брекеты", "Коронка", "КЛКТ", "Имплантация",
];

const COMMENT_CHIPS = ["Первичный", "Боль", "Осмотр", "Консультация", "Снимки"];

export function EditorReasonCommentSection({
	appointment,
	appointmentDraft,
	updateAppointmentScheduleDraft,
}: Pick<
	AppointmentCardEditorProps,
	"appointment" | "appointmentDraft" | "updateAppointmentScheduleDraft"
>) {
	const appendChipToField = (field: "reason" | "comment", chip: string) => {
		const currentVal = String(appointmentDraft[field] || "").trim();
		const newVal = currentVal ? `${currentVal}, ${chip.toLowerCase()}` : chip;
		updateAppointmentScheduleDraft(appointment.id, field, newVal);
	};

	return (
		<>
			<div className="form-span-2 min-w-0 space-y-1.5">
				<DenteInput
					label="Причина"
					value={String(appointmentDraft.reason || "")}
					onChange={(e) =>
						updateAppointmentScheduleDraft(appointment.id, "reason", e.target.value)
					}
				/>
				<div className="flex flex-wrap gap-1.5 min-w-0">
					{REASON_CHIPS.map((chip) => (
						<DenteButton
							key={chip}
							variant="secondary"
							size="sm"
							onClick={() => appendChipToField("reason", chip)}
						>
							+ {chip}
						</DenteButton>
					))}
				</div>
			</div>
			<div className="form-span-2 min-w-0 space-y-1.5">
				<DenteTextarea
					label="Комментарий"
					value={String(appointmentDraft.comment || "")}
					onChange={(e) =>
						updateAppointmentScheduleDraft(appointment.id, "comment", e.target.value)
					}
					rows={2}
				/>
				<div className="flex flex-wrap gap-1.5 min-w-0">
					{COMMENT_CHIPS.map((chip) => (
						<DenteButton
							key={chip}
							variant="secondary"
							size="sm"
							onClick={() => appendChipToField("comment", chip)}
						>
							+ {chip}
						</DenteButton>
					))}
				</div>
			</div>
		</>
	);
}
