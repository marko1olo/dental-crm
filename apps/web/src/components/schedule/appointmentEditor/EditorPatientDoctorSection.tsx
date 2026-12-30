import React, { useMemo } from "react";
import { DenteButton, DenteSelect } from "../../ui";
import type { AppointmentCardEditorProps } from "./types";

export function EditorPatientDoctorSection({
	appointment,
	dashboard,
	appointmentDraft,
	activePatients,
	activeDoctors,
	useManualSelects,
	updateAppointmentScheduleDraft,
}: Pick<
	AppointmentCardEditorProps,
	| "appointment"
	| "dashboard"
	| "appointmentDraft"
	| "appointmentHasOpenVisit"
	| "activePatients"
	| "activeDoctors"
	| "useManualSelects"
	| "updateAppointmentScheduleDraft"
> & { appointmentHandoffNoteId: string }) {
	const isPatientLocked = appointment.id === dashboard?.activeVisit?.appointmentId;

	const patientOptions = useMemo(
		() => [
			{ value: "", label: "Выберите пациента" },
			...activePatients.map((p) => ({ value: p.id, label: p.fullName })),
		],
		[activePatients],
	);

	const doctorOptions = useMemo(
		() => [
			{ value: "", label: "Выберите врача" },
			...activeDoctors.map((m) => ({ value: m.id, label: m.fullName })),
		],
		[activeDoctors],
	);

	const handleDoctorChange = (newDocId: string) => {
		updateAppointmentScheduleDraft(appointment.id, "doctorUserId", newDocId);
		const doc = (dashboard?.clinicSettings?.staff ?? []).find((m) => m.id === newDocId);
		if (doc?.specialties?.length) {
			const matchingChair = (dashboard?.clinicSettings?.chairs ?? []).find(
				(c) => c.active && c.specialization && doc.specialties?.includes(c.specialization),
			);
			if (matchingChair && matchingChair.id !== appointmentDraft.chairId) {
				updateAppointmentScheduleDraft(appointment.id, "chairId", matchingChair.id);
			}
		}
	};

	return (
		<>
			<div className="min-w-0">
				<span className="text-xs font-semibold text-[var(--ink-muted)] block mb-2">Пациент</span>
				{useManualSelects || (dashboard?.patients ?? []).length > 20 ? (
					<DenteSelect
						value={String(appointmentDraft.patientId ?? "")}
						onChange={(val) => updateAppointmentScheduleDraft(appointment.id, "patientId", val)}
						options={patientOptions}
						placeholder="Выберите пациента"
						searchable={activePatients.length > 6}
						disabled={isPatientLocked}
						ariaLabel="Пациент"
					/>
				) : (
					<div className="flex flex-wrap gap-1.5 min-w-0">
						{activePatients.map((patient) => (
							<DenteButton
								key={patient.id}
								variant="secondary"
								size="sm"
								className={
									appointmentDraft.patientId === patient.id
										? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
										: ""
								}
								title={patient.fullName}
								onClick={() => updateAppointmentScheduleDraft(appointment.id, "patientId", patient.id)}
								disabled={isPatientLocked}
							>
								<span className="truncate">{patient.fullName}</span>
							</DenteButton>
						))}
					</div>
				)}
			</div>

			<div className="min-w-0">
				<span className="text-xs font-semibold text-[var(--ink-muted)] block mb-2">Врач</span>
				{useManualSelects ? (
					<DenteSelect
						value={String(appointmentDraft.doctorUserId ?? "")}
						onChange={handleDoctorChange}
						options={doctorOptions}
						placeholder="Выберите врача"
						searchable={activeDoctors.length > 6}
						ariaLabel="Врач"
					/>
				) : (
					<div className="flex flex-wrap gap-1.5 min-w-0">
						{activeDoctors.map((member) => (
							<DenteButton
								key={member.id}
								variant="secondary"
								size="sm"
								className={
									appointmentDraft.doctorUserId === member.id
										? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
										: ""
								}
								title={member.fullName}
								onClick={() => handleDoctorChange(member.id)}
							>
								<span className="truncate">{member.fullName}</span>
							</DenteButton>
						))}
					</div>
				)}
			</div>
		</>
	);
}
