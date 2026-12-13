import React from "react";
import { AlertTriangle } from "lucide-react";
import { DenteButton } from "../../ui";
import type { AppointmentCardEditorProps } from "./types";

export function EditorFooterActions({
	appointment,
	appointmentSaveState,
	appointmentSaveError,
	appointmentDirty,
	appointmentMissingSteps,
	appointmentReadyToSave,
	collision,
	saveAppointmentSchedule,
	closeAppointmentEditor,
	appointmentSaveMissingId,
}: Pick<
	AppointmentCardEditorProps,
	| "appointment"
	| "appointmentSaveState"
	| "appointmentSaveError"
	| "appointmentDirty"
	| "appointmentMissingSteps"
	| "appointmentReadyToSave"
	| "collision"
	| "saveAppointmentSchedule"
	| "closeAppointmentEditor"
> & { appointmentSaveMissingId: string }) {
	const collisionId = `appointment-collision-${appointment?.id ?? ""}`;

	return (
		<div className="appointment-editor-actions flex flex-wrap items-center justify-between gap-3 min-w-0">
			<div className="min-h-reserved-error min-w-0" style={{ flex: 1, flexDirection: "column" }}>
				{appointmentSaveError && <span className="save-error break-words">{appointmentSaveError}</span>}
				{collision.hasCollision && (
					<div className="schedule-create-missing schedule-save-missing min-w-0 break-words" id={collisionId} role="alert">
						<strong style={{ color: "var(--bad-fg)", display: "inline-flex", alignItems: "center", gap: "4px" }}>
							<AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
							<span>{collision.message}</span>
						</strong>
					</div>
				)}
				{Boolean((appointmentMissingSteps ?? []).length) && (
					<div className="schedule-create-missing schedule-save-missing min-w-0 break-words" id={appointmentSaveMissingId} role="status" aria-live="polite">
						<strong>Чтобы сохранить запись, исправьте:</strong>
						<ul>
							{(appointmentMissingSteps ?? []).map((step) => (
								<li key={step} className="break-words">{step}</li>
							))}
						</ul>
					</div>
				)}
			</div>
			<div className="flex items-center gap-2 flex-wrap shrink-0">
				<span className={`save-state save-state-${appointmentSaveState} break-words`}>
					{appointmentSaveState === "saving"
						? "Сохраняю"
						: appointmentSaveState === "saved"
							? "Сохранено"
							: appointmentSaveState === "error"
								? "Ошибка сохранения"
								: appointmentDirty
									? "Изменения не сохранены"
									: "Изменений нет"}
				</span>
				<DenteButton
					variant="secondary"
					size="md"
					loading={appointmentSaveState === "saving"}
					onClick={() => {
						if (appointmentSaveState === "saving") return;
						closeAppointmentEditor(appointment.id);
					}}
				>
					Закрыть
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					loading={appointmentSaveState === "saving"}
					onClick={() => {
						if (appointmentSaveState === "saving") return;
						void saveAppointmentSchedule(appointment.id);
					}}
					aria-describedby={
						collision.hasCollision
							? collisionId
							: !appointmentReadyToSave && (appointmentMissingSteps ?? []).length
								? appointmentSaveMissingId
								: undefined
					}
				>
					Сохранить запись
				</DenteButton>
			</div>
		</div>
	);
}
