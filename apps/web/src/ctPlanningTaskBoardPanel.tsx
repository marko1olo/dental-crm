import type React from "react";
import { useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { Check, CheckCircle2, ListPlus } from "lucide-react";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "./lib/safeLocalStorage";
import { isPlainRecord, parseJsonEnvelope } from "./lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "./lib/denteRequestHeaders";
import { clientLogger } from "./services/logging/clientLogger";
import { showToast } from "./components/GlobalToast";
import type { CtPlanningTaskCard, CtPlanningTaskSnapshot } from "./ctPlanningState";
import { DenteButton } from "./components/ui";

export type CtPlanningTaskBoardPanelProps = {
	planningSnapshot: CtPlanningTaskSnapshot;
	patientId?: string;
	onTaskCreated?: (task: { title: string; priority: string; status: string }) => void;
};

export function CtPlanningTaskBoardPanel({
	planningSnapshot,
	patientId,
	onTaskCreated,
}: CtPlanningTaskBoardPanelProps) {
	const [filterStatus, setFilterStatus] = useState<"all" | "active" | "completed">("all");
	const [completedCardIds, setCompletedCardIds] = useState<Set<string>>(new Set());
	const [toastMessage, setToastMessage] = useState<string | null>(null);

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
		const title = `Снимок КТ / планирование: ${planningSnapshot?.taskSummaryLabel || "Планирование имплантации"}`;
		const description = `КТ-планирование: готовность ${planningSnapshot?.readinessScore ?? 0}%. ${planningSnapshot?.implantSummaryLabel || ""}`;
		const dueDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
		const priority = "urgent";

		// Sync with backend / localStorage
		try {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
				...denteClinicalMutationHeaders(),
			};

			const res = await fetch("/api/tasks", {
				method: "POST",
				headers,
				body: JSON.stringify({
					patientId: patientId || undefined,
					title,
					description,
					dueDate,
					priority,
					category: "imaging",
				}),
			});
			await parseJsonEnvelope(
				res,
				isPlainRecord,
				"Не удалось создать задачу в CRM",
			);

			setToastMessage("Задача «Снимок КТ / планирование» создана в CRM");
			setTimeout(() => setToastMessage(null), 3500);
			if (onTaskCreated) {
				onTaskCreated({ title, priority, status: "open" });
			}

			try {
				const existingStr = safeLocalStorageGetItem("dental_patient_tickets") || "[]";
				const parsedTickets: unknown = JSON.parse(existingStr);
				const tickets = Array.isArray(parsedTickets) ? parsedTickets : [];
				tickets.unshift({
					id: `ticket-ct-${Date.now()}`,
					patientId: patientId || null,
					title,
					description,
					priority,
					status: "open",
					dueDate,
					createdAt: new Date().toISOString(),
				});
				safeLocalStorageSetItem("dental_patient_tickets", JSON.stringify(tickets));
			} catch (cacheErr) {
				clientLogger.warn("[CtPlanningTaskBoardPanel] Failed to update local ticket cache:", cacheErr);
			}
		} catch (err) {
			clientLogger.warn("[CtPlanningTaskBoardPanel] Failed to create CT planning task:", err);
			showToast(err instanceof Error ? err.message : "Не удалось создать задачу в CRM", "error");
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
		<div className="space-y-3">
			{/* 1-Line Compact Toolbar (32-36px, Mandate 8d) */}
			<div
				className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border min-w-0"
				style={{
					background: "var(--paper-strong, var(--paper, #ffffff))",
					borderColor: "var(--line, #e2e8f0)",
				}}
				data-testid="ct-planning-task-toolbar"
			>
				<div className="flex items-center gap-2 min-w-0">
					<ListPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
					<span
						className="text-xs font-semibold truncate"
						style={{ color: "var(--ink, #0f172a)" }}
					>
						Задачи КТ-планирования
					</span>
					<span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 shrink-0">
						{planningSnapshot?.readinessScore ?? 0}%
					</span>
				</div>

				<div className="flex items-center gap-2 shrink-0">
					{/* Status Filters */}
					<div className="inline-flex rounded-md p-0.5 bg-[var(--paper-soft)] border border-[var(--line)]">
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

					{/* 1-Click Mandate 8k/8s Action: Transfer to CRM Tasks */}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleCreateCtPlanningTask}
						data-testid="ct-planning-create-crm-task-btn"
						className="shrink-0 bg-emerald-600 font-medium text-white shadow-xs hover:bg-emerald-700"
						title="Создать срочную задачу в клинике (+1 день)"
						leftIcon={<ListPlus className="h-3.5 w-3.5" />}
					>
						<span className="hidden sm:inline">Задача «Снимок КТ / планирование»</span>
						<span className="sm:hidden">В задачи</span>
					</DenteButton>
				</div>
			</div>

			{/* Non-blocking feedback toast */}
			{toastMessage ? (
				<div
					className="text-xs px-3 py-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 flex items-center gap-2 animate-fadeIn"
					role="status"
				>
					<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
					<span className="truncate">{toastMessage}</span>
				</div>
			) : null}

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

			{/* Detailed Planning Tasks with 1-Click Completion (Mandates 8d & 8e) */}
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
										<span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-0.5">
											<Check className="w-3 h-3" /> Готово
										</span>
									) : null}
								</div>
								<strong className="truncate">{task?.title}</strong>
								<p className="break-words">{task?.detail}</p>
								<small className="truncate">{task?.toolLabel}</small>
								{(task?.warnings ?? []).length > 0 ? (
									<em className="break-words">{(task?.warnings ?? []).join(" · ")}</em>
								) : null}

								{/* Direct 1-click action: Max 1 button per card (Mandate 8d & 8e) */}
								<div className="mt-2 pt-1 border-t border-[var(--line)] flex items-center justify-end">
									<DenteButton
										type="button"
										variant={isDone ? "ghost" : "secondary"}
										size="sm"
										onClick={() => handleCompleteCard(task.id)}
										className={
											isDone
												? ""
												: "border-[var(--primary)]/30 bg-[var(--primary-soft)] text-[var(--primary)] hover:opacity-90"
										}
										title={isDone ? "Вернуть в работу" : "Завершить задачу"}
										data-testid={`ct-task-toggle-${task.id}`}
										leftIcon={<Check className="h-3 w-3" />}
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
						? "Нет выполненных задач КТ-планирования"
						: "Все задачи КТ-планирования выполнены"}
				</div>
			)}
		</div>
	);
}

