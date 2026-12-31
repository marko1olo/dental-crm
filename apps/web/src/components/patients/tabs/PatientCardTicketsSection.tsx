import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatInClinicTz, ROLE_REGISTRY, resolveRoleStrict } from "@dental/shared";
import {
	AlertTriangle,
	CheckCircle2,
	ClipboardList,
	Plus,
	RefreshCw,
	RotateCcw,
	Trash2,
} from "lucide-react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { safeLocalStorageGetItem } from "../../../lib/safeLocalStorage";
import {
	createPatientTicketApi,
	deletePatientTicketApi,
	fetchPatientTicketsApi,
	updatePatientTicketStatusApi,
	type PatientTaskTicketDto,
	type PatientTaskTicketPriority,
} from "../../../services/patientsApi";
import {
	fetchStaffExtendedApi,
	type StaffExtendedProfileDto,
} from "../../../services/settingsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteInput, DenteSelect, DenteTextarea } from "../../ui";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRIORITY_OPTIONS: ReadonlyArray<{ readonly value: PatientTaskTicketPriority; readonly label: string }> = [
	{ value: "low", label: "Низкий" },
	{ value: "normal", label: "Обычный" },
	{ value: "high", label: "Высокий" },
	{ value: "urgent", label: "Срочный" },
];

const PRIORITY_LABELS: Readonly<Record<string, string>> = {
	low: "Низкий",
	high: "Высокий",
	urgent: "Срочный",
};

function isTicketPriority(value: string): value is PatientTaskTicketPriority {
	return value === "low" || value === "normal" || value === "high" || value === "urgent";
}

function readCachedActiveStaffUserId(): string | null {
	try {
		const raw = safeLocalStorageGetItem("dente_cached_active_staff_user");
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (isPlainRecord(parsed) && typeof parsed.id === "string") {
			const trimmed = parsed.id.trim();
			if (UUID_REGEX.test(trimmed)) return trimmed;
		}
	} catch (err: unknown) {
		clientLogger.warn("[PatientCardTicketsSection] Не удалось прочитать профиль активного сотрудника", err, {
			module: "PatientCardTicketsSection",
		});
	}
	return null;
}

function formatStaffRoleLabel(role: string): string {
	const resolved = resolveRoleStrict(role);
	return resolved ? ROLE_REGISTRY[resolved].labelRu : "";
}

function formatTicketCreatedAt(iso: string, clinicTimezone: string): string | null {
	if (!iso) return null;
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return null;
	return formatInClinicTz(ms, clinicTimezone, "DD.MM.YYYY HH:mm");
}

export function patientTicketToggleLabel(status: PatientTaskTicketDto["status"]): string {
	return status === "completed" ? "Вернуть в работу" : "Завершить задачу";
}

export interface PatientCardTicketsSectionProps {
	readonly patientId?: string | null | undefined;
}

export const PatientCardTicketsSection: React.FC<PatientCardTicketsSectionProps> = React.memo(
	function PatientCardTicketsSection({ patientId }) {
		const clinicTimezone = useEffectiveClinicTimezone();
		const [tickets, setTickets] = useState<PatientTaskTicketDto[]>([]);
		const [isLoading, setIsLoading] = useState(false);
		const [loadError, setLoadError] = useState<string | null>(null);
		const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
		const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

		const [isFormOpen, setIsFormOpen] = useState(false);
		const [draftTitle, setDraftTitle] = useState("");
		const [draftDescription, setDraftDescription] = useState("");
		const [draftPriority, setDraftPriority] = useState<PatientTaskTicketPriority>("normal");
		const [draftAssigneeId, setDraftAssigneeId] = useState("");
		const [formError, setFormError] = useState<string | null>(null);
		const [isSubmitting, setIsSubmitting] = useState(false);

		const [staffMembers, setStaffMembers] = useState<StaffExtendedProfileDto[]>([]);
		const [isStaffLoading, setIsStaffLoading] = useState(false);
		const [staffLoadError, setStaffLoadError] = useState<string | null>(null);
		const staffLoadedRef = useRef(false);

		const resetDraft = useCallback(() => {
			setDraftTitle("");
			setDraftDescription("");
			setDraftPriority("normal");
			setDraftAssigneeId("");
			setFormError(null);
			setIsFormOpen(false);
		}, []);

		const loadStaffOptions = useCallback(async (signal?: AbortSignal) => {
			setIsStaffLoading(true);
			setStaffLoadError(null);
			try {
				const list = await fetchStaffExtendedApi({
					...(signal ? { signal } : {}),
				});
				if (signal?.aborted) return;
				const activeList = list.filter((member) => member.active);
				setStaffMembers(activeList);
				staffLoadedRef.current = true;
				setDraftAssigneeId((prev) => {
					if (prev && activeList.some((member) => member.id === prev)) return prev;
					const currentUserId = readCachedActiveStaffUserId();
					if (currentUserId && activeList.some((member) => member.id === currentUserId)) {
						return currentUserId;
					}
					return activeList.length === 1 && activeList[0] ? activeList[0].id : "";
				});
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[PatientCardTicketsSection] Не удалось загрузить список сотрудников", err, {
					module: "PatientCardTicketsSection",
				});
				if (!signal?.aborted) {
					setStaffLoadError(
						err instanceof Error
							? err.message
							: "Не удалось загрузить список сотрудников. Повторите попытку.",
					);
				}
			} finally {
				if (!signal?.aborted) {
					setIsStaffLoading(false);
				}
			}
		}, []);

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
							: "Не удалось загрузить поручения по карте пациента. Повторите попытку.",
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
			resetDraft();
			const controller = new AbortController();
			void loadTickets(controller.signal);
			return () => controller.abort();
		}, [loadTickets, resetDraft]);

		useEffect(() => {
			if (!isFormOpen || staffLoadedRef.current) return;
			const controller = new AbortController();
			void loadStaffOptions(controller.signal);
			return () => controller.abort();
		}, [isFormOpen, loadStaffOptions]);

		const staffOptions = useMemo(
			() =>
				staffMembers.map((member) => {
					const roleLabel = formatStaffRoleLabel(member.role);
					return {
						value: member.id,
						label: roleLabel ? `${member.fullName} — ${roleLabel}` : member.fullName,
					};
				}),
			[staffMembers],
		);

		const handleOpenForm = () => {
			setFormError(null);
			setIsFormOpen(true);
		};

		const handleCreateTicket = async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (isSubmitting) return;
			if (!patientId || !UUID_REGEX.test(patientId)) {
				setFormError("Сначала откройте сохранённую карту пациента.");
				return;
			}
			const trimmedTitle = draftTitle.trim();
			if (!trimmedTitle) {
				setFormError("Напишите, что нужно сделать в поручении.");
				return;
			}
			const resolvedAssigneeId = draftAssigneeId.trim();
			if (!resolvedAssigneeId || !UUID_REGEX.test(resolvedAssigneeId)) {
				setFormError("Выберите ответственного сотрудника из списка.");
				return;
			}

			setIsSubmitting(true);
			setFormError(null);
			try {
				const created = await createPatientTicketApi(patientId, {
					title: trimmedTitle,
					description: draftDescription.trim() || null,
					assignedToId: resolvedAssigneeId,
					priority: draftPriority,
				});
				setTickets((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
				resetDraft();
				showToast("Поручение добавлено в карту пациента.", "success");
			} catch (err: unknown) {
				clientLogger.warn("[PatientCardTicketsSection] Ошибка создания поручения", err, {
					module: "PatientCardTicketsSection",
					patientId,
				});
				setFormError(
					err instanceof Error
						? err.message
						: "Не удалось создать поручение. Введённый текст остался в форме — повторите попытку.",
				);
			} finally {
				setIsSubmitting(false);
			}
		};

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
					<div className="flex items-center gap-2 flex-wrap">
						{!isFormOpen && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleOpenForm}
								data-testid="btn-open-create-patient-ticket"
								leftIcon={<Plus className="w-3.5 h-3.5 text-current shrink-0" />}
							>
								<span>Новое поручение</span>
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isLoading}
							onClick={() => void loadTickets()}
							data-testid="btn-reload-patient-tickets"
							aria-label="Обновить задачи по карте"
							leftIcon={<RefreshCw className={`w-3.5 h-3.5 text-current shrink-0 ${isLoading ? "animate-spin" : ""}`} />}
						>
							<span>Обновить</span>
						</DenteButton>
					</div>
				</div>

				{isFormOpen && (
					<form
						onSubmit={(event) => void handleCreateTicket(event)}
						data-testid="patient-ticket-create-form"
						className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2.5"
					>
						<DenteInput
							id="patient-ticket-title-input"
							data-testid="patient-ticket-title-input"
							label="Что нужно сделать"
							value={draftTitle}
							onChange={(event) => setDraftTitle(event.target.value)}
							placeholder="Например: перезвонить и подтвердить приём"
						/>

						<DenteTextarea
							id="patient-ticket-description-input"
							data-testid="patient-ticket-description-input"
							label="Детали (необязательно)"
							value={draftDescription}
							onChange={(event) => setDraftDescription(event.target.value)}
							rows={2}
							placeholder="Удобное время звонка или короткий контекст"
						/>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
							<DenteSelect
								id="patient-ticket-assignee-select"
								testId="patient-ticket-assignee-select"
								label="Ответственный"
								value={draftAssigneeId}
								onChange={setDraftAssigneeId}
								options={staffOptions}
								placeholder={isStaffLoading ? "Загрузка сотрудников…" : "Выберите сотрудника"}
								searchable={staffOptions.length > 6}
							/>

							<DenteSelect
								id="patient-ticket-priority-select"
								testId="patient-ticket-priority-select"
								label="Приоритет"
								value={draftPriority}
								onChange={(nextValue) => {
									if (isTicketPriority(nextValue)) {
										setDraftPriority(nextValue);
									}
								}}
								options={PRIORITY_OPTIONS}
							/>
						</div>

						{staffLoadError && (
							<div
								data-testid="patient-ticket-staff-error"
								className="p-2.5 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] flex items-center justify-between gap-2 flex-wrap"
							>
								<div className="flex items-center gap-2 min-w-0">
									<AlertTriangle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
									<span className="text-xs">{staffLoadError}</span>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void loadStaffOptions()}
									data-testid="btn-retry-ticket-staff"
								>
									Повторить
								</DenteButton>
							</div>
						)}

						{!isStaffLoading && !staffLoadError && staffMembers.length === 0 && (
							<p className="text-xs text-[var(--muted)] m-0">
								Активных сотрудников в списке пока нет — добавьте их в настройках команды.
							</p>
						)}

						{formError && (
							<div
								role="alert"
								data-testid="patient-ticket-form-error"
								className="p-2.5 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] flex items-center gap-2"
							>
								<AlertTriangle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
								<span className="text-xs">{formError}</span>
							</div>
						)}

						<div className="flex items-center justify-end gap-2 pt-1 flex-wrap">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={resetDraft}
								data-testid="btn-cancel-patient-ticket"
							>
								Отмена
							</DenteButton>
							<DenteButton
								type="submit"
								variant="secondary"
								size="sm"
								clinicalAutonomy
								loading={isSubmitting}
								data-testid="btn-submit-patient-ticket"
							>
								Создать поручение
							</DenteButton>
						</div>
					</form>
				)}

				{loadError && (
					<div className="p-3 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] flex items-center justify-between gap-2 flex-wrap">
						<div className="flex items-center gap-2 min-w-0">
							<AlertTriangle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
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
						Открытых поручений по этой карте нет. Нажмите «Новое поручение», чтобы поставить задачу сотруднику.
					</p>
				)}

				{tickets.length > 0 && (
					<div className="flex flex-col gap-2">
						{tickets.map((ticket) => {
							const isCompleted = ticket.status === "completed";
							const isBusy = busyTicketId === ticket.id;
							const priorityBadgeLabel = PRIORITY_LABELS[ticket.priority] ?? null;
							const formattedDate = formatTicketCreatedAt(ticket.createdAt, clinicTimezone);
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
											{priorityBadgeLabel && (
												<span
													className={`text-[11px] px-2 py-0.5 rounded-full border ${
														ticket.priority === "urgent"
															? "bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"
															: ticket.priority === "high"
																? "bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]"
																: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--muted)]"
													}`}
												>
													{priorityBadgeLabel}
												</span>
											)}
										</div>
										{ticket.description && (
											<p className="text-xs text-[var(--muted)] m-0 mt-1">
												{ticket.description}
											</p>
										)}
										{formattedDate && (
											<p className="text-[11px] text-[var(--muted)] m-0 mt-1">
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
											onClick={() => void handleToggleTicketStatus(ticket)}
											data-testid={`btn-toggle-ticket-status-${ticket.id}`}
											leftIcon={
												isCompleted ? (
													<RotateCcw className="w-3.5 h-3.5 text-current shrink-0" />
												) : (
													<CheckCircle2 className="w-3.5 h-3.5 text-current shrink-0" />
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
		);
	},
);

PatientCardTicketsSection.displayName = "PatientCardTicketsSection";
