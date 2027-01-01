/**
 * DENTE Dental CRM — Leads Conversion Appointment Fields (Layer 4)
 * Mandate 8e & 8n: Solo Doctor Autonomy & Zero Dead-Ends, Mandate 8b (<= 120 lines)
 */

import React from "react";
import { DenteDateInput } from "../../ui/DenteDateInput";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSelect } from "../../ui/DenteSelect";
import {
	FALLBACK_DEFAULT_CHAIR,
	FALLBACK_SOLO_DOCTOR,
} from "../LeadsKanbanView";
import type { LeadConvertAppointmentFieldsProps } from "./leadConvertTypes";

const APPOINTMENT_TIME_SLOTS = [
	"09:00", "09:30", "10:00", "10:30", "11:00", "11:30",
	"12:00", "12:30", "13:00", "13:30", "14:00", "14:30",
	"15:00", "15:30", "16:00", "16:30", "17:00", "17:30",
	"18:00", "18:30", "19:00",
];

export const LeadConvertAppointmentFields: React.FC<
	LeadConvertAppointmentFieldsProps
> = ({
	staff: _staff,
	chairs: _chairs,
	effectiveStaff,
	effectiveChairs,
	selectedDoctorId,
	setSelectedDoctorId,
	selectedChairId,
	setSelectedChairId,
	reason,
	setReason,
	comment,
	setComment,
	appointmentDate,
	setAppointmentDate,
	appointmentTime,
	setAppointmentTime,
}) => {
	return (
		<>
			<div className="grid grid-cols-2 gap-2">
				<DenteSelect
					id="convert-lead-doctor"
					label="Врач"
					value={
						selectedDoctorId ||
						effectiveStaff[0]?.id ||
						FALLBACK_SOLO_DOCTOR.id
					}
					onChange={setSelectedDoctorId}
					options={effectiveStaff.map((doc) => ({
						value: doc.id,
						label: doc.fullName || doc.name || doc.id,
					}))}
				/>

				<DenteSelect
					id="convert-lead-chair"
					label="Кресло"
					value={
						selectedChairId ||
						effectiveChairs[0]?.id ||
						FALLBACK_DEFAULT_CHAIR.id
					}
					onChange={setSelectedChairId}
					options={effectiveChairs.map((ch) => ({
						value: ch.id,
						label: ch.name,
					}))}
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-[1.2fr_0.8fr] gap-2">
				<DenteDateInput
					id="convert-lead-date"
					label="Дата приёма"
					value={appointmentDate}
					onChange={setAppointmentDate}
				/>

				<DenteSelect
					id="convert-lead-time"
					label="Время"
					value={appointmentTime}
					onChange={setAppointmentTime}
					options={APPOINTMENT_TIME_SLOTS.map((t) => ({
						value: t,
						label: t,
					}))}
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				<DenteInput
					id="convert-lead-reason"
					label="Причина приёма"
					type="text"
					value={reason}
					onChange={(e) => setReason(e.target.value)}
					placeholder="Первичная консультация"
					data-testid="convert-lead-reason-input"
				/>

				<DenteInput
					id="convert-lead-comment"
					label="Клинический комментарий"
					type="text"
					value={comment}
					onChange={(e) => setComment(e.target.value)}
					placeholder="Например: боль при накусывании справа"
					data-testid="convert-lead-comment-input"
				/>
			</div>
		</>
	);
};
