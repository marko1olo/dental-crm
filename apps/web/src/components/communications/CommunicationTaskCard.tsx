import {
	type CommunicationTaskOutcome,
	type Dashboard,
	type GeneratedDocument,
	type StaffRole,
} from "@dental/shared";
import { CalendarCheck, FileText, MessageSquare, User } from "lucide-react";
import { useState } from "react";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";
import { updateAppointmentStatusFromTaskApi } from "../../services/communicationsApi";
import { getErrorStatus } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { executeBookAppointmentFromChat } from "./bookFromChatAutonomy";
import {
	CommunicationOutcomeSelector,
	communicationTaskOutcomeLabels,
	communicationTaskOutcomeOptions,
} from "./CommunicationOutcomeSelector";

export { communicationTaskOutcomeLabels, communicationTaskOutcomeOptions };

type CommunicationTask = Dashboard["communicationTasks"][number];

function AppointmentConfirmWidget({
	appointmentId,
	startsAt,
	formatDateTime,
	disabled,
}: {
	appointmentId: string;
	startsAt: string;
	formatDateTime: (val: string) => string;
	disabled: boolean;
}) {
	const [apptActionLoading, setApptActionLoading] = useState(false);
	const [apptActionDone, setApptActionDone] = useState<"confirmed" | "cancelled" | null>(null);
	const [apptActionError, setApptActionError] = useState<string | null>(null);

	async function handleConfirmAppointment(status: "confirmed" | "cancelled") {
		setApptActionLoading(true);
		setApptActionError(null);
		try {
			await updateAppointmentStatusFromTaskApi(appointmentId, status);
			setApptActionDone(status);
		} catch (err: unknown) {
			clientLogger.warn("[AppointmentConfirmWidget] Appointment confirmation failed", err);
			const httpStatus = getErrorStatus(err);
			setApptActionError(
				httpStatus === 403
					? "Нет прав на изменение записи в расписании"
					: err instanceof Error
						? err.message
						: "Ошибка сети при обновлении приёма",
			);
		} finally {
			setApptActionLoading(false);
		}
	}

	return (
		<div className="appointment-confirm-widget" style={{ borderLeft: "3px solid var(--teal)", paddingLeft: "10px", marginBottom: "8px" }}>
			<p style={{ margin: "0 0 6px", fontSize: "12px", color: "var(--muted)" }}>
				Приём: <strong>{formatDateTime(startsAt)}</strong>
			</p>
			{apptActionDone ? (
				<span className={`status-pill status-${apptActionDone}`}>
					Приём {apptActionDone === "confirmed" ? "подтверждён" : "отменён"}
				</span>
			) : (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={apptActionLoading}
					onClick={() => void handleConfirmAppointment("confirmed")}
					disabled={apptActionLoading || disabled}
					aria-label="Подтвердить приём"
				>
					Подтвердить приём
				</DenteButton>
			)}
			{apptActionError && (
				<p role="alert" style={{ color: "var(--bad-fg, #b42318)", fontSize: "12px", marginTop: "4px" }}>
					{apptActionError}
				</p>
			)}
		</div>
	);
}

export interface CommunicationTaskCardProps {
	communicationChannelLabels: Record<CommunicationTask["channel"], string>;
	communicationDocumentTaskActionLabels: Partial<Record<GeneratedDocument["kind"], string>>;
	communicationIntentLabels: Record<CommunicationTask["intent"], string>;
	communicationPriorityLabels: Record<CommunicationTask["priority"], string>;
	communicationSavingTaskId: string | null;
	communicationStatusLabels: Record<CommunicationTask["status"], string>;
	completionNoteDescriptionId: string;
	completeCommunicationTask: (taskId: string, outcome: CommunicationTaskOutcome) => void | Promise<void>;
	documentKinds: readonly GeneratedDocument["kind"][];
	documentLabels: Record<GeneratedDocument["kind"], string>;
	formatDateTime: (value: string) => string;
	openCommunicationTaskDocumentWorkflow: (task: CommunicationTask, kind: GeneratedDocument["kind"]) => void;
	staffRoleLabels: Record<StaffRole, string>;
	task: CommunicationTask;
	appointments: Dashboard["appointments"];
	patients?: Dashboard["patients"] | undefined;
}

export function CommunicationTaskCard({
	communicationChannelLabels, communicationDocumentTaskActionLabels,
	communicationIntentLabels, communicationPriorityLabels,
	communicationSavingTaskId, communicationStatusLabels,
	completionNoteDescriptionId, completeCommunicationTask,
	documentKinds, documentLabels, formatDateTime,
	openCommunicationTaskDocumentWorkflow, staffRoleLabels, task, appointments, patients = [],
}: CommunicationTaskCardProps) {
	const [selectedOutcome, setSelectedOutcome] = useState<CommunicationTaskOutcome | "">("");
	const isTaskSaving = communicationSavingTaskId === task.id;
	const communicationSaveInProgress = communicationSavingTaskId !== null;
	const savingStatusId = `communication-task-saving-${task.id}`;

	const linkedAppointment = task.intent === "appointment_confirmation" && task.appointmentId
		? (appointments?.find((a) => a.id === task.appointmentId) ?? null) : null;
	const linkedPatient = task.patientId
		? (patients.find((p) => p.id === task.patientId) ?? null)
		: null;

	const handleOpenPatientCard = () => {
		if (!task.patientId) return;
		usePatientStore.getState().setSelectedPatientId(task.patientId);
		useAppStore.getState().setCurrentView("patients");
		navigateClinicHash({ view: "patients", patientId: task.patientId, preserveParams: true });
	};

	const handleBookFromTask = () => {
		executeBookAppointmentFromChat({
			id: task.patientId,
			fullName: linkedPatient?.fullName || task.title,
			phone: linkedPatient?.phone || "",
			reason: task.title,
		});
	};

	function handleCompleteTask() {
		if (!selectedOutcome) {
			document.getElementById(`communication-task-outcome-${task.id}`)?.focus();
			showToast("Выберите результат звонка", "info");
			return;
		}
		void completeCommunicationTask(task.id, selectedOutcome);
	}

	return (
		<article
			className={`communication-task priority-${task.priority}`} key={task.id}
			style={{ contentVisibility: "auto", containIntrinsicSize: "1px 64px", contain: "content" }}
		>
			<MessageSquare aria-hidden="true" />
			<div>
				<span>
					{communicationIntentLabels[task.intent]} · {communicationChannelLabels[task.channel]} · {staffRoleLabels[task.assignedRole]}
				</span>
				<h3>{task.title}</h3>
				<p>{task.body}</p>
				<small>
					{formatDateTime(task.dueAt)} · {communicationPriorityLabels[task.priority]} · {communicationStatusLabels[task.status]}
				</small>
			</div>
			{task.status === "completed" ? (
				<span className="status-pill status-completed">
					{task.lastOutcome ? communicationTaskOutcomeLabels[task.lastOutcome] : "закрыто"}
				</span>
			) : (
				<div className="communication-task-actions">
					{linkedAppointment && task.appointmentId ? (
						<AppointmentConfirmWidget
							appointmentId={task.appointmentId}
							startsAt={linkedAppointment.startsAt}
							formatDateTime={formatDateTime}
							disabled={communicationSaveInProgress}
						/>
					) : (
						<>
							{(task.intent === "callback_requested" || task.intent === "lead_capture" || task.intent === "recall") && (
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={handleBookFromTask}
									aria-label={`Записать на приём: ${task.title}`}
									leftIcon={<CalendarCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
								>
									<span>Записать</span>
								</DenteButton>
							)}
							{documentKinds?.slice(0, 1).map((kind) => {
								const label = communicationDocumentTaskActionLabels[kind] ?? documentLabels[kind];
								return (
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										key={kind}
										onClick={() => openCommunicationTaskDocumentWorkflow(task, kind)}
										aria-label={`${label}: ${task.title}`}
										leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />}
									>
										<span>{label}</span>
									</DenteButton>
								);
							})}
						</>
					)}
					{task.patientId && (
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={handleOpenPatientCard}
							aria-label={`Карта пациента: ${linkedPatient?.fullName || task.title}`}
							leftIcon={<User className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Карта</span>
						</DenteButton>
					)}
					{isTaskSaving && (
						<span className="communication-task-saving" id={savingStatusId} role="status" aria-live="polite">
							Сохраняю в журнал
						</span>
					)}
					<CommunicationOutcomeSelector
						taskId={task.id} taskTitle={task.title} selectedOutcome={selectedOutcome}
						setSelectedOutcome={setSelectedOutcome} onComplete={handleCompleteTask}
						isTaskSaving={isTaskSaving} disabled={communicationSaveInProgress}
						completionNoteDescriptionId={completionNoteDescriptionId} savingStatusId={savingStatusId}
					/>
				</div>
			)}
		</article>
	);
}
