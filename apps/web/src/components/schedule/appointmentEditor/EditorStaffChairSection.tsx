import React from "react";
import { DenteButton } from "../../ui";
import type { AppointmentCardEditorProps } from "./types";

export function EditorStaffChairSection({
	appointment,
	dashboard,
	appointmentDraft,
	activeAssistants,
	activeChairs,
	updateAppointmentScheduleDraft,
}: Pick<
	AppointmentCardEditorProps,
	| "appointment"
	| "dashboard"
	| "appointmentDraft"
	| "activeAssistants"
	| "activeChairs"
	| "updateAppointmentScheduleDraft"
>) {
	const clinicMode = dashboard?.clinicSettings?.profile?.mode;
	const showAssistant =
		clinicMode !== "one_chair" &&
		clinicMode !== "solo_doctor" &&
		activeAssistants.length > 0;

	return (
		<>
			{showAssistant && (
				<div className="min-w-0">
					<span className="text-xs font-semibold text-[var(--muted)] block mb-2">Ассистент</span>
					<div className="flex flex-wrap gap-1.5 min-w-0">
						{activeAssistants.map((member) => (
							<DenteButton
								key={member.id}
								variant={appointmentDraft.assistantUserId === member.id ? "primary" : "secondary"}
								size="sm"
								title={member.fullName}
								onClick={() =>
									updateAppointmentScheduleDraft(
										appointment.id,
										"assistantUserId",
										appointmentDraft.assistantUserId === member.id ? "" : member.id,
									)
								}
							>
								<span className="truncate">{member.fullName}</span>
							</DenteButton>
						))}
					</div>
				</div>
			)}

			<div className="min-w-0">
				<span className="text-xs font-semibold text-[var(--ink-muted)] block mb-2">Кресло</span>
				<div className="flex flex-wrap gap-1.5 min-w-0">
					{activeChairs.map((chair) => (
						<DenteButton
							key={chair.id}
							variant={appointmentDraft.chairId === chair.id ? "primary" : "secondary"}
							size="sm"
							title={chair.name}
							onClick={() => updateAppointmentScheduleDraft(appointment.id, "chairId", chair.id)}
						>
							<span className="truncate">{chair.name}</span>
						</DenteButton>
					))}
				</div>
			</div>
		</>
	);
}
