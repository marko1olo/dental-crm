import React from "react";
import type { Appointment, StaffMember } from "@dental/shared";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteDateInput, DenteInput } from "../../../ui/index.js";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";

function toDateTimeLocalValue(raw: string): string {
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) return trimmed.slice(0, 16);
	if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)) return `${trimmed.slice(0, 10)}T${trimmed.slice(11, 16)}`;
	return "";
}

function toDateOnlyValue(raw: string): string {
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
	const ru = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
	if (ru) return `${ru[3]}-${ru[2]}-${ru[1]}`;
	return "";
}

export interface VisitAttendanceFieldsProps {
	activeAppointment?: Appointment | null | undefined;
	activeDoctor?: StaffMember | null | undefined;
}

export const VisitAttendanceFields: React.FC<VisitAttendanceFieldsProps> = React.memo(
	function VisitAttendanceFields({ activeAppointment, activeDoctor }) {
		const clinicTimezone = useEffectiveClinicTimezone();
		const {
			attendanceDiagnosisDisclosureExcluded, attendanceEndedAt, attendanceIssuedAt,
			attendanceNotSickLeaveAcknowledged, attendancePurpose, attendanceRecipientOrganization,
			attendanceSignedByFullName, attendanceSignedByRole, attendanceStartedAt,
			setAttendanceDiagnosisDisclosureExcluded, setAttendanceEndedAt, setAttendanceIssuedAt,
			setAttendanceNotSickLeaveAcknowledged, setAttendancePurpose, setAttendanceRecipientOrganization,
			setAttendanceSignedByFullName, setAttendanceSignedByRole, setAttendanceStartedAt,
		} = useDocumentStore(useShallow((s) => ({ attendanceDiagnosisDisclosureExcluded: s.attendanceDiagnosisDisclosureExcluded, attendanceEndedAt: s.attendanceEndedAt, attendanceIssuedAt: s.attendanceIssuedAt, attendanceNotSickLeaveAcknowledged: s.attendanceNotSickLeaveAcknowledged, attendancePurpose: s.attendancePurpose, attendanceRecipientOrganization: s.attendanceRecipientOrganization, attendanceSignedByFullName: s.attendanceSignedByFullName, attendanceSignedByRole: s.attendanceSignedByRole, attendanceStartedAt: s.attendanceStartedAt, setAttendanceDiagnosisDisclosureExcluded: s.setAttendanceDiagnosisDisclosureExcluded, setAttendanceEndedAt: s.setAttendanceEndedAt, setAttendanceIssuedAt: s.setAttendanceIssuedAt, setAttendanceNotSickLeaveAcknowledged: s.setAttendanceNotSickLeaveAcknowledged, setAttendancePurpose: s.setAttendancePurpose, setAttendanceRecipientOrganization: s.setAttendanceRecipientOrganization, setAttendanceSignedByFullName: s.setAttendanceSignedByFullName, setAttendanceSignedByRole: s.setAttendanceSignedByRole, setAttendanceStartedAt: s.setAttendanceStartedAt })));

		return (
			<div className="mt-2 flex flex-col gap-3">
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteDateInput
						mode="datetime-local"
						label="Начало приёма"
						value={toDateTimeLocalValue(attendanceStartedAt || activeAppointment?.startsAt || "")}
						onChange={setAttendanceStartedAt}
						clinicTimezone={clinicTimezone}
					/>
					<DenteDateInput
						mode="datetime-local"
						label="Окончание приёма"
						value={toDateTimeLocalValue(attendanceEndedAt || activeAppointment?.endsAt || "")}
						onChange={setAttendanceEndedAt}
						clinicTimezone={clinicTimezone}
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
					placeholder="работа, учёба, страховая компания или другое место"
				/>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
				<DenteDateInput
					mode="date"
					label="Дата выдачи"
					value={toDateOnlyValue(attendanceIssuedAt)}
					onChange={setAttendanceIssuedAt}
					clinicTimezone={clinicTimezone}
					showQuickToday
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={attendanceDiagnosisDisclosureExcluded}
					label="Без диагноза, плана лечения, снимков и стоимости"
					onCheckedChange={(checked) => setAttendanceDiagnosisDisclosureExcluded(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={attendanceNotSickLeaveAcknowledged}
					label="Справка не заменяет больничный (листок нетрудоспособности)"
					onCheckedChange={(checked) => setAttendanceNotSickLeaveAcknowledged(checked)}
				/>
			</div>
		);
	},
);
