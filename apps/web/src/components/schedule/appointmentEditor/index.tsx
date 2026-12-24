import React, { useEffect } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchScheduleAppointmentByIdApi } from "../../../services/scheduleApi";
import type { AppointmentCardEditorProps } from "./types";
import { EditorDateTimeSection } from "./EditorDateTimeSection";
import { EditorPatientDoctorSection } from "./EditorPatientDoctorSection";
import { EditorStaffChairSection } from "./EditorStaffChairSection";
import { EditorStatusSection } from "./EditorStatusSection";
import { EditorReasonCommentSection } from "./EditorReasonCommentSection";
import { EditorFooterActions } from "./EditorFooterActions";

export type { AppointmentCardEditorProps } from "./types";

export function AppointmentCardEditor(props: AppointmentCardEditorProps) {
	const appointmentId = props.appointment?.id ?? "";
	const appointmentSaveMissingId = `appointment-save-missing-${appointmentId}`;
	const appointmentEditorId = `appointment-editor-${appointmentId}`;
	const appointmentHandoffNoteId = `appointment-handoff-note-${appointmentId}`;

	const { appointmentDirty, updateAppointmentScheduleDraft } = props;

	useEffect(() => {
		const trimmedId = appointmentId.trim();
		if (!trimmedId || appointmentDirty || typeof fetch !== "function") return;
		const controller = new AbortController();
		void fetchScheduleAppointmentByIdApi(trimmedId, { signal: controller.signal })
			.then((fresh) => {
				if (controller.signal.aborted) return;
				const reasonVal = fresh.reason;
				if (typeof reasonVal === "string" && reasonVal.trim() && !props.appointment?.reason) {
					updateAppointmentScheduleDraft(trimmedId, "reason", reasonVal);
				}
				const commentVal = fresh.comment;
				if (typeof commentVal === "string" && commentVal.trim() && !props.appointment?.comment) {
					updateAppointmentScheduleDraft(trimmedId, "comment", commentVal);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[AppointmentCardEditor] Fresh appointment detail hydration skipped", err, {
					module: "AppointmentCardEditor",
					appointmentId: trimmedId,
				});
			});
		return () => controller.abort();
	}, [appointmentId, appointmentDirty, props.appointment?.reason, props.appointment?.comment, updateAppointmentScheduleDraft]);

	return (
		<section
			className="appointment-editor form-span-2"
			id={appointmentEditorId}
			aria-label={`Редактирование записи: ${props.appointmentPatientName}`}
		>
			<EditorDateTimeSection {...props} />
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))",
					gap: "24px",
					marginBottom: "16px",
					gridColumn: "1 / -1",
				}}
			>
				<EditorPatientDoctorSection
					{...props}
					appointmentHandoffNoteId={appointmentHandoffNoteId}
				/>
				<EditorStaffChairSection {...props} />
				<EditorStatusSection
					{...props}
					appointmentHandoffNoteId={appointmentHandoffNoteId}
				/>
			</div>
			<EditorReasonCommentSection {...props} />
			<EditorFooterActions
				{...props}
				appointmentSaveMissingId={appointmentSaveMissingId}
			/>
		</section>
	);
}
