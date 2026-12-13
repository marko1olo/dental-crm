import React from "react";
import { DenteDateInput } from "../../ui";
import type { AppointmentCardEditorProps } from "./types";

export function EditorDateTimeSection({
	appointment,
	dashboard,
	appointmentDraft,
	toDateTimeLocalValue,
	fromDateTimeLocalValue,
	updateAppointmentScheduleDraft,
}: Pick<
	AppointmentCardEditorProps,
	| "appointment"
	| "dashboard"
	| "appointmentDraft"
	| "toDateTimeLocalValue"
	| "fromDateTimeLocalValue"
	| "updateAppointmentScheduleDraft"
>) {
	const timezone = dashboard?.clinicSettings?.profile?.timezone;

	return (
		<>
			<DenteDateInput
				mode="datetime-local"
				label="Начало"
				clinicTimezone={timezone ?? undefined}
				value={toDateTimeLocalValue(typeof appointmentDraft?.startsAt === "string" ? appointmentDraft.startsAt : "", timezone)}
				onChange={(val) =>
					updateAppointmentScheduleDraft(
						appointment.id,
						"startsAt",
						fromDateTimeLocalValue(val, timezone),
					)
				}
			/>
			<DenteDateInput
				mode="datetime-local"
				label="Окончание"
				clinicTimezone={timezone ?? undefined}
				value={toDateTimeLocalValue(typeof appointmentDraft?.endsAt === "string" ? appointmentDraft.endsAt : "", timezone)}
				onChange={(val) =>
					updateAppointmentScheduleDraft(
						appointment.id,
						"endsAt",
						fromDateTimeLocalValue(val, timezone),
					)
				}
			/>
		</>
	);
}
