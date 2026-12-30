import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardList, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import {
	deletePatientTicketApi,
	fetchPatientTicketsApi,
	updatePatientTicketStatusApi,
	type PatientTaskTicketDto,
} from "../../../services/patientsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function patientTicketToggleLabel(status: PatientTaskTicketDto["status"]): string {
	return status === "completed" ? "Вернуть в работу" : "Завершить задачу";
}

export interface PatientCardTicketsSectionProps {
	readonly patientId?: string | null | undefined;
}

export const PatientCardTicketsSection: React.FC<PatientCardTicketsSectionProps> = React.memo(
	function PatientCardTicketsSection({ patientId }) {
		const [tickets, setTickets] = useState<PatientTaskTicketDto[]>([]);
		const [isLoading, setIsLoading] = useState(false);
		const [loadError, setLoadError] = useState<string | null>(null);
		const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
		const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

		const loadTickets = useCallback(async (signal?: AbortSignal) => {
			if (!patientId || !UUID_REGEX.test(patientId)) {
				setTickets([]);
				setLoadError(null);
				return;
			}
			setIsLoading(true);
			setLoadError(null);
			try {
				const list = await fetchPatientTicketsApi(patientId, {
					...(signal ? { signal } : {}),
				});
				if (!signal?.aborted) {
					setTickets(list);
				}
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[PatientCardTicketsSection] Не удалось загрузить задачи по карте", err, {
					module: "PatientCardTicketsSection",
					patientId,
				});
				if (!signal?.aborted) {
					setLoadError(
						err instanceof Error
							? err.message
							: "Не удалось загрузить задачи по карте пациента. Повторите попытку.",
					);
				}
			} finally {
				if (!signal?.aborted) {
					setIsLoading(false);
				}
			}
		}, [patientId]);

		useEffect(() => {
			setTickets([]);
			setConfirmDeleteId(null);
			setLoadError(null);
			const controller = new AbortController();
			void loadTickets(controller.signal);
			return () => controller.abort();
		}, [loadTickets]);

		const handleToggleTicketStatus = async (ticket: PatientTaskTicketDto) => {
			if (!patientId || busyTicketId) return;
			const nextStatus = ticket.status === "completed" ? "pending" : "completed";
			setBusyTicketId(ticket.id);
			try {
				await updatePatientTicketStatusApi(patientId, ticket.id, nextStatus);
				setTickets((prev) =>
					prev.map((item) =>
						item.id === ticket.id ? { ...item, status: nextStatus } : item,
					),
				);
				showToast(
					nextStatus === "completed"
						? "Задача по карте отмечена выполненной."
						: "Задача возвращена в работу.",
					"success",
				);
			} catch (err: unknown) {
				clientLogger.warn("[PatientCardTicketsSection] Ошибка смены статуса задачи", err, {
					module: "PatientCardTicketsSection",
					patientId,
					ticketId: ticket.id,
				});
				showToast(
					err instanceof Error ? err.message : "Не удалось обновить статус задачи.",
					"error",
				);
			} finally {
				setBusyTicketId(null);
			}
		};

		const handleDeleteTicket = async (ticketId: string) => {
			if (!patientId || busyTicketId) return;
			setBusyTicketId(ticketId);
			try {
				await deletePatientTicketApi(patientId, ticketId);
				setTickets((prev) => prev.filter((item) => item.id !== ticketId));
				setConfirmDeleteId(null);
				showToast("Задача удалена из карты пациента.", "success");
			} catch (err: unknown) {
				clientLogger.warn("[PatientCardTicketsSection] Ошибка удаления задачи", err, {
					module: "PatientCardTicketsSection",
					patientId,
					ticketId,
				});
				showToast(
					err instanceof Error ? err.message : "Не удалось удалить задачу.",
					"error",
				);
			} finally {
				setBusyTicketId(null);
			}
		};

		if (!patientId) return null;

		return (
			<section
				className="pt-4 mt-2 border-t border-[var(--line)] flex flex-col gap-3"
				data-testid="patient-card-tickets-section"
				aria-label="Задачи и поручения по карте пациента"
			>
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<div className="flex items-center gap-2 min-w-0">
						<ClipboardList className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] m-0">
							Задачи и обращения по карте
						</h4>
						{tickets.length > 0 && (
							<span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)]">
								{tickets.length}
							</span>
						)}
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						disabled={isLoading}
						onClick={() => void loadTickets()}
						data-testid="btn-reload-patient-tickets"
						aria-label="Обновить задачи по карте"
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? "animate-spin" : ""}`} />}
					>
						<span>Обновить</span>
					</DenteButton>
				</div>

				{loadError && (
					<div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-950 dark:text-rose-100 flex items-center justify-between gap-2">
						<div className="flex items-center gap-2 min-w-0">
							<AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
							<span className="text-xs">{loadError}</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadTickets()}
							data-testid="btn-retry-patient-tickets"
						>
							Повторить
						</DenteButton>
					</div>
				)}

				{!isLoading && !loadError && tickets.length === 0 && (
					<p className="text-xs text-[var(--muted)] m-0 px-3 py-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
						Открытых задач и поручений по этой карте сейчас нет.
					</p>
				)}

				{tickets.length > 0 && (
					<div className="flex flex-col gap-2">
						{tickets.map((ticket) => {
							const isCompleted = ticket.status === "completed";
							const isBusy = busyTicketId === ticket.id;
							return (
								<div
									key={ticket.id}
									data-testid={`patient-ticket-row-${ticket.id}`}
									className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
										isCompleted
											? "bg-[var(--paper-soft)] border-[var(--line)] opacity-85"
											: "bg-[var(--paper)] border-[var(--line)]"
									}`}
								>
									<div className="min-w-0 flex-1">
										<div className="flex items-center gap-2 flex-wrap">
											<span className={`text-xs font-semibold text-[var(--ink)] ${isCompleted ? "line-through opacity-75" : ""}`}>
												{ticket.title}
											</span>
											<span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)]">
												{isCompleted ? "Выполнена" : "В работе"}
											</span>
										</div>
										{ticket.description && (
											<p className="text-xs text-[var(--muted)] m-0 mt-1">
												{ticket.description}
											</p>
										)}
									</div>

									<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											disabled={isBusy}
											onClick={() => void handleToggleTicketStatus(ticket)}
											data-testid={`btn-toggle-ticket-status-${ticket.id}`}
											leftIcon={
												isCompleted ? (
													<RotateCcw className="w-3.5 h-3.5 shrink-0" />
												) : (
													<CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
												)
											}
										>
											<span>{patientTicketToggleLabel(ticket.status)}</span>
										</DenteButton>

										{confirmDeleteId === ticket.id ? (
											<>
												<DenteButton
													type="button"
													variant="destructive"
													size="sm"
													disabled={isBusy}
													onClick={() => void handleDeleteTicket(ticket.id)}
													data-testid={`btn-confirm-delete-ticket-${ticket.id}`}
												>
													Удалить задачу
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => setConfirmDeleteId(null)}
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
												onClick={() => setConfirmDeleteId(ticket.id)}
												data-testid={`btn-delete-ticket-${ticket.id}`}
												aria-label="Удалить задачу"
												title="Удалить задачу"
												leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
											/>
										)}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</section>
		);
	},
);

PatientCardTicketsSection.displayName = "PatientCardTicketsSection";
