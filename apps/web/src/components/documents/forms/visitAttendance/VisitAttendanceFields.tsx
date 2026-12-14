import React from "react";
import type { Appointment, StaffMember } from "@dental/shared";
import { formatDateTime } from "../../../../AppHelpers";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteInput } from "../../../ui/index.js";

export interface VisitAttendanceFieldsProps {
	activeAppointment?: Appointment | null | undefined;
	activeDoctor?: StaffMember | null | undefined;
}

export const VisitAttendanceFields: React.FC<VisitAttendanceFieldsProps> = React.memo(
	function VisitAttendanceFields({ activeAppointment, activeDoctor }) {
		const {
			attendanceDiagnosisDisclosureExcluded, attendanceEndedAt, attendanceIssuedAt,
			attendanceNotSickLeaveAcknowledged, attendancePurpose, attendanceRecipientOrganization,
			attendanceSignedByFullName, attendanceSignedByRole, attendanceStartedAt,
			setAttendanceDiagnosisDisclosureExcluded, setAttendanceEndedAt, setAttendanceIssuedAt,
			setAttendanceNotSickLeaveAcknowledged, setAttendancePurpose, setAttendanceRecipientOrganization,
			setAttendanceSignedByFullName, setAttendanceSignedByRole, setAttendanceStartedAt,
		} = useDocumentStore(useShallow((s) => ({ attendanceDiagnosisDisclosureExcluded: s.attendanceDiagnosisDisclosureExcluded, attendanceEndedAt: s.attendanceEndedAt, attendanceIssuedAt: s.attendanceIssuedAt, attendanceNotSickLeaveAcknowledged: s.attendanceNotSickLeaveAcknowledged, attendancePurpose: s.attendancePurpose, attendanceRecipientOrganization: s.attendanceRecipientOrganization, attendanceSignedByFullName: s.attendanceSignedByFullName, attendanceSignedByRole: s.attendanceSignedByRole, attendanceStartedAt: s.attendanceStartedAt, setAttendanceDiagnosisDisclosureExcluded: s.setAttendanceDiagnosisDisclosureExcluded, setAttendanceEndedAt: s.setAttendanceEndedAt, setAttendanceIssuedAt: s.setAttendanceIssuedAt, setAttendanceNotSickLeaveAcknowledged: s.setAttendanceNotSickLeaveAcknowledged, setAttendancePurpose: s.setAttendancePurpose, setAttendanceRecipientOrganization: s.setAttendanceRecipientOrganization, setAttendanceSignedByFullName: s.setAttendanceSignedByFullName, setAttendanceSignedByRole: s.setAttendanceSignedByRole, setAttendanceStartedAt: s.setAttendanceStartedAt })));

		return (
			<div className="document-payload-collapsed-content" style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
				<div className="document-payload-row">
					<DenteInput
						label="Начало приема"
						value={attendanceStartedAt}
						onChange={(e) => setAttendanceStartedAt(e.target.value)}
						placeholder={activeAppointment?.startsAt ? formatDateTime(activeAppointment.startsAt) : "дата и время начала"}
					/>
					<DenteInput
						label="Окончание приема"
						value={attendanceEndedAt}
						onChange={(e) => setAttendanceEndedAt(e.target.value)}
						placeholder={activeAppointment?.endsAt ? formatDateTime(activeAppointment.endsAt) : "дата и время окончания"}
					/>
				</div>
				<DenteInput
					label="Цель выдачи"
					value={attendancePurpose}
					onChange={(e) => setAttendancePurpose(e.target.value)}
				/>
				<DenteInput
					label="Куда предъявляется"
					value={attendanceRecipientOrganization}
					onChange={(e) => setAttendanceRecipientOrganization(e.target.value)}
					placeholder="работа, учеба, страховая или по месту требования"
				/>
				<div className="document-payload-row">
					<DenteInput
						label="Подписант"
						value={attendanceSignedByFullName}
						onChange={(e) => setAttendanceSignedByFullName(e.target.value)}
						placeholder={activeDoctor?.fullName ?? "врач или администратор"}
					/>
					<DenteInput
						label="Должность"
						value={attendanceSignedByRole}
						onChange={(e) => setAttendanceSignedByRole(e.target.value)}
					/>
				</div>
				<DenteInput
					label="Дата выдачи"
					value={attendanceIssuedAt}
					onChange={(e) => setAttendanceIssuedAt(e.target.value)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={attendanceDiagnosisDisclosureExcluded}
					label="Диагноз, план лечения, снимки и стоимость не раскрываются"
					onCheckedChange={(checked) => setAttendanceDiagnosisDisclosureExcluded(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={attendanceNotSickLeaveAcknowledged}
					label="Справка не заменяет листок нетрудоспособности"
					onCheckedChange={(checked) => setAttendanceNotSickLeaveAcknowledged(checked)}
				/>
			</div>
		);
	},
);
