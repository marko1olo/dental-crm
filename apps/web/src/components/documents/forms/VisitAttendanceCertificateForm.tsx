import type { Appointment, StaffMember } from "@dental/shared";
import React from "react";
import { VisitAttendanceFields } from "./visitAttendance/VisitAttendanceFields";

export interface VisitAttendanceCertificateFormProps {
	activeAppointment?: Appointment | null | undefined;
	activeDoctor?: StaffMember | null | undefined;
}

export const VisitAttendanceCertificateForm: React.FC<
	VisitAttendanceCertificateFormProps
> = React.memo(function VisitAttendanceCertificateForm({ activeAppointment, activeDoctor }) {
	return (
		<article className="document-payload-card flex flex-col gap-3">
			<div>
				<h3>Справка о посещении</h3>
				<p>
					Фиксирует только факт и время приема без диагноза, лечения,
					снимков и стоимости.
				</p>
			</div>
			<VisitAttendanceFields
				activeAppointment={activeAppointment}
				activeDoctor={activeDoctor}
			/>
		</article>
	);
});
