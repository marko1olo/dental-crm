import { useCallback, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { actionFailureToast } from "../../../lib/panelStateText";
import { getErrorStatus } from "../../../lib/apiResponseHandler";
import {
	createClinicalTaskApi,
	deleteClinicalTaskApi,
	updateClinicalTaskStatusApi,
} from "../../../services/doctorWorkbenchApi";
import { logger } from "../../../utils/logger";
import { formatMoment, removeLocalTask, updateLocalTaskStatus } from "../clinicalTasksPresets";
import { OPEN_STATUSES, type ClinicalPhaseCode, type ClinicalTask, type ClinicalTaskPreset, type ClinicalTaskStatus } from "../clinicalTasksTypes";
import { submitPhaseCompletion } from "./clinicalPhaseTransitionEngine";
import { useClinicalTasksFetch } from "./useClinicalTasksFetch";

export interface UseClinicalTasksStateParams {
	patientId: string | null | undefined;
	assignedDoctorId?: string | null | undefined;
	treatmentPlanId?: string | null | undefined;
}

export function useClinicalTasksState({ patientId, assignedDoctorId = null, treatmentPlanId = null }: UseClinicalTasksStateParams) {
	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;
	const authRef = useRef(auth);
	authRef.current = auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId || auth?.activeWorkspaceProfile?.id || "";
	const clinicTimezone = appLogic?.dashboard?.clinicSettings?.profile?.timezone ?? null;
	const authUserId = auth?.activeWorkspaceProfile?.id || appLogic?.activeDoctor?.id;
	const { tasks, setTasks, customTaskTypes, error, loading, load } = useClinicalTasksFetch(patientId);

	const [submittingPhase, setSubmittingPhase] = useState<ClinicalPhaseCode | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionNotice, setActionNotice] = useState<string | null>(null);
	const [notes, setNotes] = useState("");
	const [filterStatus, setFilterStatus] = useState<"open" | "completed" | "all">("open");
	const [completingTaskId, setCompletingTaskId] = useState<string | null>(null);
	const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);

	const buildMutationHeaders = useCallback(
		(idempotencyKey: string, includeJsonContentType = true): Record<string, string> => {
			const base: Record<string, string> = includeJsonContentType
				? { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }
				: { "Idempotency-Key": idempotencyKey };
			const currentAuth = authRef.current;
			return currentAuth ? currentAuth.denteClinicalMutationHeaders(base) : base;
		},
		[],
	);

	const completePhase = async (phaseCode: ClinicalPhaseCode) => {
		if (!patientId) { setActionError("Пациент не выбран — завершить этап нельзя."); return; }
		setActionError(null); setActionNotice(null); setSubmittingPhase(phaseCode);
		try {
			const idempotencyKey = generateUuidV7();
			const mutationHeaders = buildMutationHeaders(idempotencyKey, false);
			const res = await submitPhaseCompletion({ patientId, phaseCode, notes, treatmentPlanId, assignedDoctorId, headers: mutationHeaders });
			if (!res.ok) { setActionError(res.errorMessage ?? "Сбой при передаче этапа"); return; }
			setActionNotice(`Этап зафиксирован: ${res.createdTitle}. Следующий врач увидит задачу в карте.`);
			setNotes("");
			await load();
		} finally { setSubmittingPhase(null); }
	};

	const createPresetTask = useCallback(async (preset: ClinicalTaskPreset) => {
		if (!patientId) { setActionError("Пациент не выбран — создать задачу нельзя."); return; }
		setActionError(null); setActionNotice(null);
		const dueAt = preset.computeDueAt();
		const trimmedNotes = notes.trim();
		const description = trimmedNotes
			? `${preset.defaultDescription} Комментарий врача: ${trimmedNotes}`
			: preset.defaultDescription;
		const effectiveDoctorId = assignedDoctorId || authUserId || null;
		try {
			const idempotencyKey = generateUuidV7();
			const created = await createClinicalTaskApi(
				{
					patientId,
					title: preset.title,
					description,
					taskType: preset.taskType,
					treatmentPlanId,
					assignedDoctorId: effectiveDoctorId,
					dueAt,
				},
				{
					headers: buildMutationHeaders(idempotencyKey),
					idempotencyKey,
				},
			);
			const savedTask: ClinicalTask = {
				id: created.id,
				organizationId: created.organizationId || orgId,
				patientId: created.patientId,
				treatmentPlanId: created.treatmentPlanId,
				assignedDoctorId: created.assignedDoctorId,
				taskType: created.taskType,
				status: created.status,
				title: created.title,
				description: created.description,
				dueAt: created.dueAt,
				createdAt: created.createdAt,
			};
			const dueFormatted = formatMoment(savedTask.dueAt ?? dueAt);
			setTasks((prev) => [savedTask, ...(prev ?? []).filter((t) => t.id !== savedTask.id)]);
			setActionNotice(`Создана клиническая задача: «${savedTask.title}» (срок: ${dueFormatted}).`);
			showToast(`Клиническая задача создана: ${savedTask.title} (срок: ${dueFormatted})`, "success");
			if (trimmedNotes) setNotes("");
		} catch (err: unknown) {
			logger.error("[ClinicalTasks] Preset task creation failed", err);
			const msg = actionFailureToast("Не удалось создать задачу", getErrorStatus(err));
			setActionError(msg);
			showToast(msg, "error");
		}
	}, [patientId, notes, orgId, authUserId, treatmentPlanId, assignedDoctorId, buildMutationHeaders, setTasks]);

	const handleUpdateTaskStatus = useCallback(async (taskId: string, nextStatus: ClinicalTaskStatus) => {
		if (completingTaskId === taskId) return;
		setCompletingTaskId(taskId);
		setTasks((prev) => (prev ?? []).map((t) => (t.id === taskId ? { ...t, status: nextStatus } : t)));
		try {
			const idempotencyKey = generateUuidV7();
			await updateClinicalTaskStatusApi(taskId, nextStatus, {
				headers: buildMutationHeaders(idempotencyKey),
				idempotencyKey,
			});
			showToast(
				nextStatus === "completed"
					? "Клиническая задача завершена"
					: nextStatus === "in_progress"
						? "Задача взята в работу"
						: "Статус задачи обновлён",
				"success",
			);
			if (patientId) updateLocalTaskStatus(patientId, taskId, nextStatus);
		} catch (e) {
			logger.error("[ClinicalTasks updateStatus]", e);
			showToast(actionFailureToast("Не удалось обновить статус задачи", getErrorStatus(e)), "error");
			await load();
		} finally {
			setCompletingTaskId(null);
		}
	}, [completingTaskId, patientId, buildMutationHeaders, load, setTasks]);

	const handleCompleteTask = useCallback(async (taskId: string) => {
		if (completingTaskId === taskId) return;
		const nextStatus: ClinicalTaskStatus = "completed";
		setCompletingTaskId(taskId);
		setTasks((prev) => (prev ?? []).map((t) => (t.id === taskId ? { ...t, status: nextStatus } : t)));
		try {
			const idempotencyKey = generateUuidV7();
			await updateClinicalTaskStatusApi(taskId, nextStatus, {
				headers: buildMutationHeaders(idempotencyKey),
				idempotencyKey,
			});
			showToast("Клиническая задача завершена", "success");
			if (patientId) updateLocalTaskStatus(patientId, taskId, nextStatus);
		} catch (e) {
			logger.error("[ClinicalTasks complete]", e);
			showToast(actionFailureToast("Не удалось завершить задачу", getErrorStatus(e)), "error");
			await load();
		} finally { setCompletingTaskId(null); }
	}, [completingTaskId, patientId, buildMutationHeaders, load, setTasks]);

	const handleDeleteTask = useCallback(async (taskId: string) => {
		if (deletingTaskId === taskId) return;
		setDeletingTaskId(taskId);
		const removedTask = (tasks ?? []).find((t) => t.id === taskId) ?? null;
		const removedIndex = (tasks ?? []).findIndex((t) => t.id === taskId);
		setTasks((prev) => (prev ?? []).filter((t) => t.id !== taskId));
		try {
			const idempotencyKey = generateUuidV7();
			await deleteClinicalTaskApi(taskId, {
				headers: buildMutationHeaders(idempotencyKey, false),
				idempotencyKey,
			});
			if (patientId) removeLocalTask(patientId, taskId);
			showToast("Задача удалена", "info");
		} catch (e) {
			logger.error("[ClinicalTasks delete]", e);
			if (removedTask) {
				setTasks((prev) => {
					const current = prev ?? [];
					if (current.some((t) => t.id === removedTask.id)) return current;
					const next = [...current];
					const insertAt = removedIndex >= 0 ? Math.min(removedIndex, next.length) : 0;
					next.splice(insertAt, 0, removedTask);
					return next;
				});
			} else {
				await load();
			}
			showToast(actionFailureToast("Не удалось удалить задачу", getErrorStatus(e)), "error");
		} finally {
			setDeletingTaskId(null);
		}
	}, [deletingTaskId, patientId, tasks, buildMutationHeaders, load, setTasks]);

	const handleAddTask = useCallback(async (taskData: { title: string; description?: string | undefined; dueAt?: string | undefined; taskType?: string | undefined }) => {
		if (!patientId) return;
		try {
			const idempotencyKey = generateUuidV7();
			const created = await createClinicalTaskApi(
				{
					patientId,
					title: taskData.title,
					description: taskData.description ?? null,
					taskType: taskData.taskType ?? "custom_reminder",
					treatmentPlanId,
					assignedDoctorId,
					dueAt: taskData.dueAt ?? null,
				},
				{
					headers: buildMutationHeaders(idempotencyKey),
					idempotencyKey,
				},
			);
			const savedTask: ClinicalTask = {
				id: created.id,
				organizationId: created.organizationId || orgId,
				patientId: created.patientId,
				treatmentPlanId: created.treatmentPlanId,
				assignedDoctorId: created.assignedDoctorId,
				taskType: created.taskType,
				status: created.status,
				title: created.title,
				description: created.description,
				dueAt: created.dueAt,
				createdAt: created.createdAt,
			};
			setTasks((prev) => [savedTask, ...(prev ?? []).filter((t) => t.id !== savedTask.id)]);
			showToast(`Задача создана: ${savedTask.title}`, "success");
		} catch (e) {
			logger.error("[ClinicalTasks] Create task failed", e);
			showToast(actionFailureToast("Не удалось создать задачу", getErrorStatus(e)), "error");
		}
	}, [patientId, orgId, treatmentPlanId, assignedDoctorId, buildMutationHeaders, setTasks]);

	const openTasks = (tasks ?? []).filter((t) => OPEN_STATUSES.has(t.status));
	const closedTasks = (tasks ?? []).filter((t) => !OPEN_STATUSES.has(t.status));
	const visibleTasks = (tasks ?? []).filter((t) => filterStatus === "open" ? OPEN_STATUSES.has(t.status) : filterStatus === "completed" ? !OPEN_STATUSES.has(t.status) : true);

	return {
		clinicTimezone, tasks, customTaskTypes, error, loading, submittingPhase, actionError, actionNotice, notes, setNotes,
		filterStatus, setFilterStatus, completingTaskId, deletingTaskId, load, completePhase, createPresetTask,
		handleCompleteTask, handleUpdateTaskStatus, handleDeleteTask,
		handleAddTask, openTasks, closedTasks, visibleTasks,
	};
}
