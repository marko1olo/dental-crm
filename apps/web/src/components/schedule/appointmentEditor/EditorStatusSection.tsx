import React, { useMemo } from "react";
import { appointmentStatusSchema } from "@dental/shared";
import { DenteSelect } from "../../ui";
import { AppointmentQuickActions } from "../AppointmentQuickActions";
import { specialtyLabels } from "../../../workspaceUiLabels";
import type { AppointmentCardEditorProps } from "./types";

export function EditorStatusSection({
	appointment,
	appointmentDraft,
	appointmentLabels,
	appointmentHasOpenVisit,
	activeVisitLockedAppointmentStatuses,
	appointmentSaveState,
	appointmentPatientName,
	appointmentPatient,
	appointmentDoctor,
	appointmentChair,
	updateAppointmentScheduleDraft,
	normalizedAppointmentStatus,
	appointmentHandoffNoteId,
}: Pick<
	AppointmentCardEditorProps,
	| "appointment"
	| "appointmentDraft"
	| "appointmentLabels"
	| "appointmentHasOpenVisit"
	| "activeVisitLockedAppointmentStatuses"
	| "appointmentSaveState"
	| "appointmentPatientName"
	| "appointmentPatient"
	| "appointmentDoctor"
	| "appointmentChair"
	| "updateAppointmentScheduleDraft"
	| "normalizedAppointmentStatus"
> & { appointmentHandoffNoteId: string }) {
	const currentStatus = normalizedAppointmentStatus(appointmentDraft?.status || appointment.status);
	const isSelectLocked =
		appointmentHasOpenVisit &&
		Boolean(activeVisitLockedAppointmentStatuses?.has?.(currentStatus));

	const statusOptions = useMemo(() => {
		const opts: Array<{ value: string; label: string; disabled?: boolean }> = [];
		for (const key of Object.keys(appointmentLabels ?? {})) {
			const parsedStatus = appointmentStatusSchema.safeParse(key);
			if (!parsedStatus.success) continue;
			const statusKey = parsedStatus.data;
			opts.push({
				value: statusKey,
				label: appointmentLabels?.[statusKey] ?? statusKey,
				disabled: Boolean(
					appointmentHasOpenVisit && activeVisitLockedAppointmentStatuses?.has?.(statusKey),
				),
			});
		}
		return opts;
	}, [appointmentLabels, appointmentHasOpenVisit, activeVisitLockedAppointmentStatuses]);

	return (
		<div className="min-w-0">
			<DenteSelect
				label="Статус приёма"
				value={String(currentStatus)}
				onChange={(val) =>
					updateAppointmentScheduleDraft(
						appointment.id,
						"status",
						normalizedAppointmentStatus(val),
					)
				}
				options={statusOptions}
				disabled={isSelectLocked}
				ariaLabel="Статус приема"
				className="max-w-xs"
			/>
			<div className="mt-2">
				<AppointmentQuickActions
					appointmentId={appointment.id}
					currentStatus={currentStatus}
					patientName={appointmentPatientName || "Пациент"}
					patientPhone={appointmentPatient?.phone}
					doctorName={appointmentDoctor?.fullName}
					doctorSpecialty={
						appointmentDoctor?.specialties?.[0]
							? specialtyLabels[appointmentDoctor.specialties[0]]
							: undefined
					}
					startsAt={appointment.startsAt}
					treatmentReason={appointment.reason}
					cabinetName={appointmentChair?.name}
					appointmentHasOpenVisit={appointmentHasOpenVisit}
					activeVisitLockedAppointmentStatuses={activeVisitLockedAppointmentStatuses}
					onStatusChange={(newStatus, noteAppend) => {
						updateAppointmentScheduleDraft(
							appointment.id,
							"status",
							normalizedAppointmentStatus(newStatus),
						);
						if (noteAppend) {
							const existing = appointmentDraft?.comment ?? appointment.comment ?? "";
							const updated = existing ? `${existing}\n[${noteAppend}]` : `[${noteAppend}]`;
							updateAppointmentScheduleDraft(appointment.id, "comment", updated);
						}
					}}
					disabled={false}
					aria-busy={appointmentSaveState === "saving" || undefined}
				/>
			</div>
			{appointmentHasOpenVisit && (
				<div
					id={appointmentHandoffNoteId}
					className="status-blocker-note appointment-handoff-note text-xs mt-1 font-medium p-2 rounded break-words"
				>
					По этой записи сейчас открыт активный приём у врача.
					Завершите или закройте прием перед закрывающим статусом записи.
				</div>
			)}
		</div>
	);
}
