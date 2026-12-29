import type { Appointment } from "@dental/shared";
import React from "react";
import { DenteButton } from "../../../ui";
import { formatDoctorShortName } from "../../AppointmentGridCard";

export interface MobileChairItem {
	id: string;
	name: string;
	color?: string | null | undefined;
}

export interface MobileDoctorItem {
	id: string;
	fullName: string;
}

export interface ScheduleMobileSheetReassignControlsProps {
	selectedMobileAppt: Appointment;
	effectiveChairs: Array<MobileChairItem>;
	doctors: Array<MobileDoctorItem>;
	handleReassignAppointmentChair: (
		appt: Appointment,
		chairId: string | null,
	) => void;
	handleReassignAppointmentDoctor: (
		appt: Appointment,
		doctorUserId: string,
	) => void;
}

export const ScheduleMobileSheetReassignControls: React.FC<
	ScheduleMobileSheetReassignControlsProps
> = ({
	selectedMobileAppt,
	effectiveChairs,
	doctors,
	handleReassignAppointmentChair,
	handleReassignAppointmentDoctor,
}) => {
	return (
		<>
			{effectiveChairs.length > 1 && (
				<div className="space-y-1.5 pt-2 border-t border-[var(--line)]">
					<div className="font-semibold text-[var(--ink-muted)] text-xs">
						Сменить кресло
					</div>
					<div className="flex items-center gap-1.5 flex-wrap">
						{effectiveChairs.map((ch) => (
							<DenteButton
								key={ch.id}
								variant={selectedMobileAppt.chairId === ch.id ? "primary" : "secondary"}
								size="sm"
								data-testid={`mobile-reassign-chair-${selectedMobileAppt.id}-${ch.id}`}
								onClick={() => handleReassignAppointmentChair(selectedMobileAppt, ch.id)}
							>
								<span
									className="inline-block align-middle w-2 h-2 rounded-full shrink-0"
									style={{
										backgroundColor: ch.color || "var(--teal, #0d9488)",
									}}
								/>
								<span>{ch.name}</span>
							</DenteButton>
						))}
					</div>
				</div>
			)}

			{doctors.length > 1 && (
				<div className="space-y-1.5 pt-2 border-t border-[var(--line)]">
					<div className="font-semibold text-[var(--ink-muted)] text-xs">
						Сменить врача
					</div>
					<div className="flex items-center gap-1.5 flex-wrap">
						{doctors.map((doc) => (
							<DenteButton
								key={doc.id}
								variant={selectedMobileAppt.doctorUserId === doc.id ? "primary" : "secondary"}
								size="sm"
								data-testid={`mobile-reassign-doctor-${selectedMobileAppt.id}-${doc.id}`}
								onClick={() => handleReassignAppointmentDoctor(selectedMobileAppt, doc.id)}
							>
								{formatDoctorShortName(doc.fullName)}
							</DenteButton>
						))}
					</div>
				</div>
			)}
		</>
	);
};
