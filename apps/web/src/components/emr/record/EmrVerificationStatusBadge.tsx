import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Lock, RefreshCw, RotateCcw } from "lucide-react";
import {
	fetchOutpatientVerifyQueueApi,
	fetchOutpatientVisitLockStatusApi,
	updateOutpatientVerificationStatusApi,
	type OutpatientVerifyQueueItem,
	type OutpatientVisitLockStatus,
} from "../../../services/emrApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EmrVerificationStatusBadgeProps {
	readonly visitId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
}

function resolveStatusLabel(status: string | undefined, isLocked: boolean | undefined): string {
	if (status === "approved") return "Одобрено главврачом";
	if (status === "rejected") return "Нужна доработка";
	if (status === "review" || status === "pending") return "На проверке";
	if (isLocked) return "Зафиксирована";
	return "Проверить карту";
}

export const EmrVerificationStatusBadge: React.FC<EmrVerificationStatusBadgeProps> = React.memo(
	function EmrVerificationStatusBadge({ visitId, patientId }) {
		const validVisitId = visitId && UUID_REGEX.test(visitId) ? visitId : null;
		const validPatientId = patientId && UUID_REGEX.test(patientId) ? patientId : null;

		const [lockStatus, setLockStatus] = useState<OutpatientVisitLockStatus | null>(null);
		const [isPanelOpen, setIsPanelOpen] = useState(false);
		const [queueItems, setQueueItems] = useState<OutpatientVerifyQueueItem[]>([]);
		const [queueLoading, setQueueLoading] = useState(false);
		const [queueError, setQueueError] = useState<string | null>(null);
		const [busyVerificationId, setBusyVerificationId] = useState<string | null>(null);
		const popoverRef = useRef<HTMLDivElement | null>(null);

		useEffect(() => {
			setIsPanelOpen(false);
			setQueueItems([]);
			setQueueError(null);
			if (!validVisitId) {
				setLockStatus(null);
				return;
			}
			const controller = new AbortController();
			void fetchOutpatientVisitLockStatusApi(validVisitId, { signal: controller.signal })
				.then((result) => {
					if (!controller.signal.aborted) setLockStatus(result);
				})
				.catch((err: unknown) => {
					if (err instanceof DOMException && err.name === "AbortError") return;
					clientLogger.debug("[EmrVerificationStatusBadge] Не удалось получить статус проверки приёма", err, {
						module: "EmrVerificationStatusBadge",
						visitId: validVisitId,
					});
				});
			return () => controller.abort();
		}, [validVisitId, validPatientId]);

		const loadVerifyQueue = useCallback(async (signal?: AbortSignal) => {
			if (!validPatientId && !validVisitId) return;
			setQueueLoading(true);
			setQueueError(null);
			try {
				const res = await fetchOutpatientVerifyQueueApi(
					{
						...(validPatientId ? { patientId: validPatientId } : {}),
						limit: 10,
					},
					{ ...(signal ? { signal } : {}) },
				);
				if (!signal?.aborted) {
					setQueueItems(res.queue);
				}
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[EmrVerificationStatusBadge] Ошибка загрузки очереди проверки медкарт", err, {
					module: "EmrVerificationStatusBadge",
				});
				if (!signal?.aborted) {
					setQueueError(
						err instanceof Error
							? err.message
							: "Не удалось загрузить статус проверки карты. Повторите попытку.",
					);
				}
			} finally {
				if (!signal?.aborted) {
					setQueueLoading(false);
				}
			}
		}, [validPatientId, validVisitId]);

		useEffect(() => {
			if (!isPanelOpen) return;
			const controller = new AbortController();
			void loadVerifyQueue(controller.signal);
			const handlePointerDown = (e: MouseEvent) => {
				if (popoverRef.current && e.target instanceof Node && !popoverRef.current.contains(e.target)) {
					setIsPanelOpen(false);
				}
			};
			const handleKeyDown = (e: KeyboardEvent) => {
				if (e.key === "Escape") setIsPanelOpen(false);
			};
			document.addEventListener("mousedown", handlePointerDown);
			document.addEventListener("keydown", handleKeyDown);
			return () => {
				controller.abort();
				document.removeEventListener("mousedown", handlePointerDown);
				document.removeEventListener("keydown", handleKeyDown);
			};
		}, [isPanelOpen, loadVerifyQueue]);

		const handleUpdateStatus = async (
			verificationId: string,
			nextStatus: "approved" | "rejected",
		) => {
			if (busyVerificationId) return;
			setBusyVerificationId(verificationId);
			try {
				await updateOutpatientVerificationStatusApi(verificationId, {
					status: nextStatus,
					...(nextStatus === "rejected"
						? { rejectionReason: "Требуется уточнение клинических записей" }
						: {}),
				});
				setQueueItems((prev) =>
					prev.map((item) =>
						item.id === verificationId ? { ...item, status: nextStatus } : item,
					),
				);
				if (lockStatus) {
					setLockStatus({
						...lockStatus,
						status: nextStatus,
						isLocked: nextStatus === "approved",
					});
				}
				showToast(
					nextStatus === "approved"
						? "Медицинская карта одобрена главным врачом."
						: "Медицинская карта возвращена на доработку.",
					nextStatus === "approved" ? "success" : "warning",
				);
			} catch (err: unknown) {
				clientLogger.warn("[EmrVerificationStatusBadge] Ошибка смены статуса проверки карты", err, {
					module: "EmrVerificationStatusBadge",
					verificationId,
				});
				showToast(
					err instanceof Error ? err.message : "Не удалось обновить статус проверки карты.",
					"error",
				);
			} finally {
				setBusyVerificationId(null);
			}
		};

		if (!validVisitId && !validPatientId) return null;

		const badgeText = resolveStatusLabel(lockStatus?.status, lockStatus?.isLocked);

		return (
			<div ref={popoverRef} className="relative inline-flex shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsPanelOpen((prev) => !prev)}
					data-testid="badge-emr-verification-status"
					className="h-7 min-h-0 max-md:min-h-[44px] max-md:h-11 px-2.5 py-0.5 rounded-full text-xs font-medium gap-1"
					title="Статус проверки карты главным врачом (не блокирует сохранение)"
					leftIcon={
						lockStatus?.isLocked ? (
							<Lock className="w-3 h-3 shrink-0 text-[var(--primary-text)]" />
						) : (
							<ClipboardCheck className="w-3 h-3 shrink-0 text-[var(--muted)]" />
						)
					}
				>
					<span>{badgeText}</span>
				</DenteButton>

				{isPanelOpen && (
					<div
						data-testid="emr-verification-popover"
						className="absolute right-0 md:left-0 md:right-auto top-full mt-1.5 z-50 w-80 max-w-[90vw] rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-lg p-3 flex flex-col gap-2.5 text-xs text-[var(--ink)]"
					>
						<div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--line-subtle)]">
							<span className="font-bold text-xs">Проверка карты главным врачом</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								disabled={queueLoading}
								onClick={() => void loadVerifyQueue()}
								className="w-7 h-7 min-h-0 p-0"
								aria-label="Обновить статус проверки"
								leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${queueLoading ? "animate-spin" : ""}`} />}
							/>
						</div>

						{lockStatus && (
							<div className="text-[11px] text-[var(--muted)] bg-[var(--paper-soft)] px-2.5 py-1.5 rounded-lg border border-[var(--line)]">
								Редактирование: <strong>{lockStatus.canEdit ? "открыто" : "только ревизия"}</strong>
								{lockStatus.rejectionReason ? ` · ${lockStatus.rejectionReason}` : ""}
							</div>
						)}

						{queueError && (
							<div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2">
								<span className="text-[11px] text-rose-700 dark:text-rose-300 flex items-center gap-1">
									<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
									<span>{queueError}</span>
								</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void loadVerifyQueue()}
								>
									Повторить
								</DenteButton>
							</div>
						)}

						{!queueLoading && !queueError && queueItems.length === 0 && (
							<p className="text-[11px] text-[var(--muted)] m-0">
								Карта не находится в очереди на дополнительную проверку.
							</p>
						)}

						{queueItems.length > 0 && (
							<div className="flex flex-col gap-2 max-h-48 overflow-y-auto">
								{queueItems.map((item) => {
									const isBusy = busyVerificationId === item.id;
									return (
										<div
											key={item.id}
											data-testid={`emr-verify-item-${item.id}`}
											className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-1.5"
										>
											<div className="flex items-center justify-between gap-1">
												<span className="font-semibold truncate">{item.doctorFullName}</span>
												<span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)]">
													{resolveStatusLabel(item.status, item.status === "approved")}
												</span>
											</div>
											<div className="flex items-center gap-1.5">
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													disabled={isBusy}
													onClick={() => void handleUpdateStatus(item.id, "approved")}
													data-testid={`btn-emr-verify-approve-${item.id}`}
													className="flex-1 h-7 text-[11px]"
													leftIcon={<CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />}
												>
													Одобрить
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													disabled={isBusy}
													onClick={() => void handleUpdateStatus(item.id, "rejected")}
													data-testid={`btn-emr-verify-reject-${item.id}`}
													className="flex-1 h-7 text-[11px]"
													leftIcon={<RotateCcw className="w-3 h-3 text-amber-600 shrink-0" />}
												>
													На доработку
												</DenteButton>
											</div>
										</div>
									);
								})}
							</div>
						)}
					</div>
				)}
			</div>
		);
	},
);

EmrVerificationStatusBadge.displayName = "EmrVerificationStatusBadge";
