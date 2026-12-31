import { useCallback, useEffect, useState } from "react";
import { formatInClinicTz } from "@dental/shared";
import {
	AlertTriangle,
	Check,
	CheckCircle2,
	ListPlus,
	RefreshCw,
	RotateCcw,
	Trash2,
} from "lucide-react";
import { DARKROOM_TOKEN_SCOPE } from "./components/imaging/darkroomTokens";
import { useEffectiveClinicTimezone } from "./lib/effectiveClinicTimezone";
import {
	createClinicTaskTicketApi,
	deleteClinicTaskApi,
	fetchClinicTasksApi,
	updateClinicTaskStatusApi,
	type ClinicTaskTicketDto,
} from "./services/doctorWorkbenchApi";
import { clientLogger } from "./services/logging/clientLogger";
import { showToast } from "./components/GlobalToast";
import type { CtPlanningTaskCard, CtPlanningTaskSnapshot } from "./ctPlanningState";
import { DenteButton } from "./components/ui";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRIORITY_LABELS: Readonly<Record<string, string>> = {
	low: "Низкий",
	high: "Высокий",
	urgent: "Срочный",
};

function formatTaskCreatedAt(iso: string, clinicTimezone: string): string | null {
	if (!iso) return null;
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return null;
	return formatInClinicTz(ms, clinicTimezone, "DD.MM.YYYY HH:mm");
}

export type CtPlanningTaskBoardPanelProps = {
	planningSnapshot: CtPlanningTaskSnapshot;
	patientId?: string | undefined;
	onTaskCreated?: ((task: { title: string; priority: string; status: string }) => void) | undefined;
};

export function CtPlanningTaskBoardPanel({
	planningSnapshot,
	patientId,
	onTaskCreated,
}: CtPlanningTaskBoardPanelProps) {
	const clinicTimezone = useEffectiveClinicTimezone();
	const [filterStatus, setFilterStatus] = useState<"all" | "active" | "completed">("all");
	const [completedCardIds, setCompletedCardIds] = useState<Set<string>>(new Set());

	const [clinicTasks, setClinicTasks] = useState<ClinicTaskTicketDto[]>([]);
	const [isLoadingTasks, setIsLoadingTasks] = useState(false);
	const [tasksLoadError, setTasksLoadError] = useState<string | null>(null);
	const [isCreatingTask, setIsCreatingTask] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
	const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);

	const validPatientId =
		typeof patientId === "string" && UUID_REGEX.test(patientId.trim())
			? patientId.trim()
			: null;

	const loadClinicTasks = useCallback(async (signal?: AbortSignal) => {
		setIsLoadingTasks(true);
		setTasksLoadError(null);
		try {
			const list = await fetchClinicTasksApi(
				validPatientId ? { patientId: validPatientId } : undefined,
				{ ...(signal ? { signal } : {}) },
			);
			if (!signal?.aborted) {
				setClinicTasks(list);
			}
		} catch (err: unknown) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("[CtPlanningTaskBoardPanel] Не удалось загрузить задачи по КТ:", err);
			if (!signal?.aborted) {
				setTasksLoadError(
					err instanceof Error
						? err.message
						: "Не удалось загрузить задачи клиники. Повторите попытку.",
				);
			}
		} finally {
			if (!signal?.aborted) {
				setIsLoadingTasks(false);
			}
		}
	}, [validPatientId]);

	useEffect(() => {
		setClinicTasks([]);
		setConfirmDeleteTaskId(null);
		setActionError(null);
		const controller = new AbortController();
		void loadClinicTasks(controller.signal);
		return () => controller.abort();
	}, [loadClinicTasks]);

	const handleCompleteCard = (cardId: string) => {
		setCompletedCardIds((prev) => {
			const next = new Set(prev);
			if (next.has(cardId)) {
				next.delete(cardId);
			} else {
				next.add(cardId);
			}
			return next;
		});
	};

	const handleCreateCtPlanningTask = async () => {
		if (isCreatingTask) return;
		if (!validPatientId) {
			const msg = "Откройте КТ-серию пациента с сохранённой картой, чтобы создать задачу.";
			setActionError(msg);
			showToast(msg, "error");
			return;
		}
		const title = `Снимок КТ / планирование: ${planningSnapshot?.taskSummaryLabel || "Планирование имплантации"}`;
		const description = `КТ-планирование: готовность ${planningSnapshot?.readinessScore ?? 0}%. ${planningSnapshot?.implantSummaryLabel || ""}`.trim();
		const priority = "urgent" as const;

		setIsCreatingTask(true);
		setActionError(null);
		try {
			const created = await createClinicTaskTicketApi({
				patientId: validPatientId,
				title,
				description,
				priority,
				taskType: "ct_planning",
			});
			setClinicTasks((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
			showToast("Задача по КТ-планированию добавлена.", "success");
			if (onTaskCreated) {
				onTaskCreated({ title: created.title, priority: created.priority, status: created.status });
			}
		} catch (err: unknown) {
			clientLogger.warn("[CtPlanningTaskBoardPanel] Не удалось создать задачу по КТ:", err);
			const msg = err instanceof Error ? err.message : "Не удалось создать задачу по КТ.";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsCreatingTask(false);
		}
	};

	const handleToggleClinicTaskStatus = async (task: ClinicTaskTicketDto) => {
		if (busyTaskId) return;
		const previousStatus = task.status;
		const nextStatus = task.status === "completed" ? "pending" : "completed";
		setBusyTaskId(task.id);
		setActionError(null);
		setClinicTasks((prev) =>
			prev.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item)),
		);
		try {
			await updateClinicTaskStatusApi(task.id, nextStatus);
			showToast(
				nextStatus === "completed"
					? "Задача по КТ отмечена выполненной."
					: "Задача по КТ возвращена в работу.",
				"success",
			);
		} catch (err: unknown) {
			setClinicTasks((prev) =>
				prev.map((item) => (item.id === task.id ? { ...item, status: previousStatus } : item)),
			);
			clientLogger.warn("[CtPlanningTaskBoardPanel] Ошибка смены статуса задачи по КТ:", err);
			const msg = err instanceof Error ? err.message : "Не удалось обновить статус задачи по КТ.";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setBusyTaskId(null);
		}
	};

	const handleDeleteClinicTask = async (taskId: string) => {
		if (busyTaskId) return;
		const removedIndex = clinicTasks.findIndex((item) => item.id === taskId);
		const removedTask = removedIndex >= 0 ? clinicTasks[removedIndex] : undefined;
		setBusyTaskId(taskId);
		setActionError(null);
		setClinicTasks((prev) => prev.filter((item) => item.id !== taskId));
		try {
			await deleteClinicTaskApi(taskId);
			setConfirmDeleteTaskId(null);
			showToast("Задача по КТ удалена.", "success");
		} catch (err: unknown) {
			if (removedTask) {
				setClinicTasks((prev) => {
					if (prev.some((item) => item.id === removedTask.id)) return prev;
					const next = [...prev];
					const targetIdx = Math.min(Math.max(removedIndex, 0), next.length);
					next.splice(targetIdx, 0, removedTask);
					return next;
				});
			}
			clientLogger.warn("[CtPlanningTaskBoardPanel] Ошибка удаления задачи по КТ:", err);
			const msg = err instanceof Error ? err.message : "Не удалось удалить задачу по КТ.";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setBusyTaskId(null);
		}
	};

	const rawCards: CtPlanningTaskCard[] = planningSnapshot?.cards ?? [];
	const filteredCards = rawCards.filter((task) => {
		const isCompleted = completedCardIds.has(task.id) || task.status === "ready";
		if (filterStatus === "active") return !isCompleted;
		if (filterStatus === "completed") return isCompleted;
		return true;
	});

	return (
		<div className="space-y-3" style={DARKROOM_TOKEN_SCOPE}>
			{/* Compact Toolbar */}
			<div
				className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] min-w-0"
				data-testid="ct-planning-task-toolbar"
			>
				<div className="flex items-center gap-2 min-w-0">
					<ListPlus className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span className="text-xs font-semibold text-[var(--ink)] truncate">
						Задачи КТ-планирования
					</span>
					<span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--line-strong)] shrink-0">
						{planningSnapshot?.readinessScore ?? 0}%
					</span>
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{/* Status Filters */}
					<div className="inline-flex rounded-xl p-1 bg-[var(--paper-soft)] border border-[var(--line)] gap-0.5">
						<DenteButton
							type="button"
							variant={filterStatus === "all" ? "secondary" : "ghost"}
							size="sm"
							onClick={() => setFilterStatus("all")}
							className={filterStatus === "all" ? "border-transparent font-semibold shadow-xs" : ""}
							data-testid="ct-planning-filter-all"
						>
							Все ({rawCards.length})
						</DenteButton>
						<DenteButton
							type="button"
							variant={filterStatus === "active" ? "secondary" : "ghost"}
							size="sm"
							onClick={() => setFilterStatus("active")}
							className={filterStatus === "active" ? "border-transparent font-semibold shadow-xs" : ""}
							data-testid="ct-planning-filter-active"
						>
							В работе
						</DenteButton>
						<DenteButton
							type="button"
							variant={filterStatus === "completed" ? "secondary" : "ghost"}
							size="sm"
							onClick={() => setFilterStatus("completed")}
							className={filterStatus === "completed" ? "border-transparent font-semibold shadow-xs" : ""}
							data-testid="ct-planning-filter-completed"
						>
							Выполнено
						</DenteButton>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						clinicalAutonomy
						loading={isCreatingTask}
						onClick={() => void handleCreateCtPlanningTask()}
						data-testid="ct-planning-create-crm-task-btn"
						aria-label="Создать задачу по КТ"
						title="Создать срочную задачу по КТ в клинике"
						leftIcon={<ListPlus className="h-3.5 w-3.5 text-current shrink-0" />}
					>
						<span className="hidden sm:inline" aria-hidden="true">Создать задачу по КТ</span>
						<span className="sm:hidden" aria-hidden="true">В задачи</span>
					</DenteButton>
				</div>
			</div>

			{actionError && (
				<div
					role="alert"
					data-testid="ct-planning-action-error"
					className="text-xs px-3 py-2 rounded-lg bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/30 flex items-center gap-2"
				>
					<AlertTriangle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
					<span>{actionError}</span>
				</div>
			)}

			{/* Route Cards & Planning Summary */}
			<section
				className="ct-planning-task-board"
				data-testid="ct-planning-task-board"
				aria-label="Задачи КТ-планирования для просмотрщика"
			>
				<article className="ct-planning-task-summary">
					<span>Готовность плана</span>
					<strong>{planningSnapshot?.readinessScore ?? 0}%</strong>
					<p className="truncate min-w-0">{planningSnapshot?.taskSummaryLabel}</p>
					<small className="truncate min-w-0">{planningSnapshot?.implantSummaryLabel}</small>
				</article>
				{(planningSnapshot?.routeCards ?? []).map((route, idx) => (
					<article
						className={route?.state ?? ""}
						key={route?.id ?? `route-${idx}`}
					>
						<span className="truncate">{route?.label}</span>
						<strong className="truncate">{route?.title}</strong>
						<p className="break-words">{route?.detail}</p>
					</article>
				))}
			</section>

			{/* Detailed Planning Tasks */}
			{filteredCards.length > 0 ? (
				<section
					className="ct-planning-task-list"
					data-testid="ct-planning-task-list"
					aria-label="Переносимые задачи КТ-планирования"
				>
					{filteredCards.map((task, idx) => {
						const isDone = completedCardIds.has(task.id) || task.status === "ready";
						return (
							<article
								className={`ct-planning-task ${isDone ? "ready" : task?.status ?? ""}`}
								key={task?.id ?? `task-${idx}`}
								data-task-kind={task?.kind}
							>
								<div className="flex items-center justify-between gap-1 min-w-0">
									<span className="truncate">{task?.statusLabel}</span>
									{isDone ? (
										<span className="text-[11px] font-semibold text-[var(--ok-fg)] inline-flex items-center gap-0.5">
											<Check className="w-3 h-3 text-current shrink-0" /> Готово
										</span>
									) : null}
								</div>
								<strong className="truncate">{task?.title}</strong>
								<p className="break-words">{task?.detail}</p>
								<small className="truncate">{task?.toolLabel}</small>
								{(task?.warnings ?? []).length > 0 ? (
									<em className="break-words">{(task?.warnings ?? []).join(" · ")}</em>
								) : null}

								<div className="mt-2 pt-1 border-t border-[var(--line)] flex items-center justify-end">
									<DenteButton
										type="button"
										variant={isDone ? "ghost" : "secondary"}
										size="sm"
										onClick={() => handleCompleteCard(task.id)}
										title={isDone ? "Вернуть в работу" : "Завершить задачу"}
										data-testid={`ct-task-toggle-${task.id}`}
										leftIcon={<Check className="h-3 w-3 text-current shrink-0" />}
									>
										{isDone ? "Вернуть" : "Завершить"}
									</DenteButton>
								</div>
							</article>
						);
					})}
				</section>
			) : (
				<div className="p-4 text-center text-xs text-[var(--ink-muted)] rounded-lg border border-dashed border-[var(--line)]">
					{filterStatus === "completed"
						? "Выполненных шагов КТ-планирования пока нет."
						: "Все шаги КТ-планирования отмечены готовыми."}
				</div>
			)}

			{/* Persisted Clinic Tasks (GET/PATCH/DELETE /api/tasks) */}
			<section
				className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-3 flex flex-col gap-2.5"
				data-testid="ct-crm-tasks-section"
				aria-label={validPatientId ? "Задачи по этому пациенту" : "Задачи клиники по КТ"}
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h4 className="text-xs font-semibold text-[var(--ink)] m-0">
							{validPatientId ? "Сохранённые задачи по пациенту" : "Сохранённые задачи клиники"}
						</h4>
						{clinicTasks.length > 0 && (
							<span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-2)]">
								{clinicTasks.length}
							</span>
						)}
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						disabled={isLoadingTasks}
						onClick={() => void loadClinicTasks()}
						data-testid="ct-crm-tasks-reload-btn"
						aria-label="Обновить задачи клиники"
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 text-current shrink-0 ${isLoadingTasks ? "animate-spin" : ""}`} />}
					>
						Обновить
					</DenteButton>
				</div>

				{tasksLoadError && (
					<div
						role="alert"
						data-testid="ct-crm-tasks-error"
						className="p-2.5 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-fg)]/30 text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
					>
						<div className="flex items-center gap-2 min-w-0">
							<AlertTriangle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
							<span className="text-xs">{tasksLoadError}</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadClinicTasks()}
							data-testid="ct-crm-tasks-retry-btn"
						>
							Повторить
						</DenteButton>
					</div>
				)}

				{isLoadingTasks && clinicTasks.length === 0 && !tasksLoadError && (
					<p className="text-xs text-[var(--ink-muted)] m-0">Загрузка задач…</p>
				)}

				{!isLoadingTasks && !tasksLoadError && clinicTasks.length === 0 && (
					<p
						data-testid="ct-crm-tasks-empty"
						className="text-xs text-[var(--ink-muted)] m-0"
					>
						Задач пока нет. Нажмите «Создать задачу по КТ», чтобы передать исследование в работу.
					</p>
				)}

				{clinicTasks.length > 0 && (
					<div className="flex flex-col gap-2">
						{clinicTasks.map((task) => {
							const isCompleted = task.status === "completed";
							const isBusy = busyTaskId === task.id;
							const priorityLabel = PRIORITY_LABELS[task.priority] ?? null;
							const formattedDate = formatTaskCreatedAt(task.createdAt, clinicTimezone);
							return (
								<div
									key={task.id}
									data-testid={`ct-crm-task-row-${task.id}`}
									className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
								>
									<div className="min-w-0 flex-1">
										<div className="flex items-center gap-2 flex-wrap">
											<span className={`text-xs font-semibold text-[var(--ink)] ${isCompleted ? "line-through opacity-75" : ""}`}>
												{task.title}
											</span>
											<span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-2)]">
												{isCompleted ? "Выполнена" : "В работе"}
											</span>
											{priorityLabel && (
												<span
													className={`text-[11px] px-2 py-0.5 rounded-full border ${
														task.priority === "urgent"
															? "bg-[var(--bad-bg)] border-[var(--bad-fg)]/30 text-[var(--bad-fg)]"
															: task.priority === "high"
																? "bg-[var(--warn-bg)] border-[var(--warn-fg)]/30 text-[var(--warn-fg)]"
																: "bg-[var(--paper)] border-[var(--line)] text-[var(--ink-2)]"
													}`}
												>
													{priorityLabel}
												</span>
											)}
										</div>
										{task.description && (
											<p className="text-xs text-[var(--ink-2)] m-0 mt-1 break-words">
												{task.description}
											</p>
										)}
										{formattedDate && (
											<p className="text-[11px] text-[var(--ink-muted)] m-0 mt-1">
												Создано {formattedDate}
											</p>
										)}
									</div>

									<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											disabled={isBusy}
											onClick={() => void handleToggleClinicTaskStatus(task)}
											data-testid={`ct-crm-task-toggle-${task.id}`}
											leftIcon={
												isCompleted ? (
													<RotateCcw className="w-3.5 h-3.5 text-current shrink-0" />
												) : (
													<CheckCircle2 className="w-3.5 h-3.5 text-current shrink-0" />
												)
											}
										>
											{isCompleted ? "Вернуть в работу" : "Завершить задачу"}
										</DenteButton>

										{confirmDeleteTaskId === task.id ? (
											<>
												<DenteButton
													type="button"
													variant="destructive"
													size="sm"
													disabled={isBusy}
													onClick={() => void handleDeleteClinicTask(task.id)}
													data-testid={`ct-crm-task-confirm-delete-${task.id}`}
												>
													Удалить задачу
												</DenteButton>
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => setConfirmDeleteTaskId(null)}
												>
													Отмена
												</DenteButton>
											</>
										) : (
											<DenteButton
												type="button"
												variant="destructive-ghost"
												size="sm"
												disabled={isBusy}
												onClick={() => setConfirmDeleteTaskId(task.id)}
												data-testid={`ct-crm-task-delete-${task.id}`}
												aria-label="Удалить задачу"
												title="Удалить задачу"
												leftIcon={<Trash2 className="w-3.5 h-3.5 text-current shrink-0" />}
											/>
										)}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</section>
		</div>
	);
}

