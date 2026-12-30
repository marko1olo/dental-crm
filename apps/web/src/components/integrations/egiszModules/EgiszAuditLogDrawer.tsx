import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	AlertCircle,
	CheckCircle2,
	Clock,
	FileText,
	RefreshCcw,
	X,
} from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { sanitizeServerErrorMessage } from "../../../lib/apiResponseHandler";
import { dispatchEgiszOutboxApi, fetchEgiszOutboxRowsApi } from "../../../services/egiszApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { mapOutboxRowToRemdRecord, type RemdDocumentRecord } from "../../egisz/egiszJournalData";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import type { EgiszAuditLogItem } from "./egiszWidgetTypes";

export interface EgiszAuditLogDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly logs?: readonly EgiszAuditLogItem[] | undefined;
	readonly clinicTimezone?: string | undefined;
}

export function mapRemdRecordToAuditLogItem(
	record: RemdDocumentRecord,
	clinicTimezone?: string | undefined,
): EgiszAuditLogItem {
	const resolvedTz =
		clinicTimezone && isValidIanaTimeZone(clinicTimezone)
			? clinicTimezone
			: DEFAULT_CLINIC_TIMEZONE;
	const parsedTime = new Date(record.updatedAt || record.createdAt);
	const timestamp = Number.isNaN(parsedTime.getTime())
		? record.encounterDate || ""
		: formatInClinicTz(parsedTime, resolvedTz, "DD.MM.YYYY HH:mm");

	const status: EgiszAuditLogItem["status"] =
		record.status === "registered" || record.status === "accepted_by_egisz"
			? "Registered"
			: record.status === "error" || record.status === "rejected_by_egisz"
				? "Error"
				: "Pending";

	return {
		id: record.id,
		timestamp,
		formTitle: record.docTypeName,
		patientName: record.patient.fullName || "Не указан",
		doctorName: record.doctor.fullName || "Не указан",
		status,
		...(record.registrationInfo?.regNumber ? { regNumber: record.registrationInfo.regNumber } : {}),
		...(record.validationError?.errorMessage ? { flkError: record.validationError.errorMessage } : {}),
	};
}

export async function loadEgiszAuditLogs(options?: {
	readonly signal?: AbortSignal | undefined;
	readonly clinicTimezone?: string | undefined;
}): Promise<EgiszAuditLogItem[]> {
	const rows = await fetchEgiszOutboxRowsApi(
		options?.signal ? { signal: options.signal } : undefined,
	);
	return rows.map((row) =>
		mapRemdRecordToAuditLogItem(mapOutboxRowToRemdRecord(row), options?.clinicTimezone),
	);
}

export async function retryEgiszAuditDispatch(): Promise<
	{ readonly ok: true } | { readonly ok: false; readonly message: string }
> {
	try {
		await dispatchEgiszOutboxApi();
		return { ok: true };
	} catch (err: unknown) {
		clientLogger.warn("[EgiszAuditLogDrawer] Failed to dispatch EGISZ outbox queue", err);
		const fallback = "Не удалось запустить повторную отправку очереди ЕГИСЗ — повторите попытку позже.";
		return {
			ok: false,
			message: sanitizeServerErrorMessage(err instanceof Error ? err.message : null, fallback),
		};
	}
}

export const EgiszAuditLogDrawer: React.FC<EgiszAuditLogDrawerProps> = ({
	isOpen,
	onClose,
	logs,
	clinicTimezone,
}) => {
	const isControlled = logs !== undefined;
	const [liveLogs, setLiveLogs] = useState<readonly EgiszAuditLogItem[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [retryingId, setRetryingId] = useState<string | null>(null);
	const [retryError, setRetryError] = useState<{ readonly id: string; readonly message: string } | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	const fetchLiveLogs = useCallback(async () => {
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setIsLoading(true);
		setLoadError(null);
		try {
			const items = await loadEgiszAuditLogs({
				signal: controller.signal,
				clinicTimezone,
			});
			if (abortRef.current !== controller || controller.signal.aborted) return;
			setLiveLogs(items);
		} catch (err: unknown) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
			clientLogger.warn("[EgiszAuditLogDrawer] Failed to load EGISZ outbox logs", err);
			const fallback = "Не удалось загрузить журнал выгрузки ЕГИСЗ — повторите попытку.";
			setLoadError(sanitizeServerErrorMessage(err instanceof Error ? err.message : null, fallback));
		} finally {
			if (abortRef.current === controller) {
				setIsLoading(false);
				abortRef.current = null;
			}
		}
	}, [clinicTimezone]);

	useEffect(() => {
		if (!isOpen) {
			abortRef.current?.abort();
			abortRef.current = null;
			setLiveLogs([]);
			setIsLoading(false);
			setLoadError(null);
			setRetryingId(null);
			setRetryError(null);
			return;
		}
		if (!isControlled) {
			void fetchLiveLogs();
		}
		const handleEsc = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", handleEsc);
		return () => {
			window.removeEventListener("keydown", handleEsc);
			abortRef.current?.abort();
			abortRef.current = null;
		};
	}, [isOpen, isControlled, fetchLiveLogs, onClose]);

	const handleRetryDispatch = useCallback(
		async (itemId: string) => {
			if (retryingId !== null) return;
			setRetryingId(itemId);
			setRetryError(null);
			try {
				const result = await retryEgiszAuditDispatch();
				if (!result.ok) {
					setRetryError({ id: itemId, message: result.message });
					showToast(result.message, "error");
					return;
				}
				showToast("Повторная отправка очереди ЕГИСЗ запущена", "success");
				if (!isControlled) {
					await fetchLiveLogs();
				}
			} finally {
				setRetryingId(null);
			}
		},
		[retryingId, isControlled, fetchLiveLogs],
	);

	if (!isOpen) return null;

	const visibleLogs = isControlled ? logs : liveLogs;

	return (
		<div
			data-testid="egisz-audit-log-drawer"
			style={{
				position: "fixed",
				inset: 0,
				zIndex: 100,
				display: "flex",
				justifyContent: "flex-end",
				background: "rgba(0, 0, 0, 0.45)",
				backdropFilter: "blur(4px)",
			}}
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
		>
			<div
				style={{
					width: "100%",
					maxWidth: 540,
					height: "100%",
					background: "var(--paper-card, var(--paper, #ffffff))",
					borderLeft: "1px solid var(--line)",
					display: "flex",
					flexDirection: "column",
					boxShadow: "-4px 0 24px rgba(0, 0, 0, 0.15)",
				}}
			>
				{/* Шапка шторки */}
				<div
					style={{
						padding: "16px 20px",
						borderBottom: "1px solid var(--line)",
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<FileText size={18} style={{ color: "var(--primary-text)" }} aria-hidden="true" />
						<h3
							style={{
								margin: 0,
								fontSize: 15,
								fontWeight: 700,
								color: "var(--ink)",
							}}
						>
							Журнал выгрузки в РЭМД ЕГИСЗ
						</h3>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						className="min-w-[44px] min-h-[44px] shrink-0"
						onClick={onClose}
						aria-label="Закрыть журнал"
						data-testid="egisz-audit-log-close-btn"
						leftIcon={<X className="w-4 h-4 shrink-0" />}
					/>
				</div>

				{/* Список квитанций */}
				<div style={{ flex: 1, overflowY: "auto", padding: "16px 20px" }}>
					<p style={{ margin: "0 0 12px 0", fontSize: 12, color: "var(--muted)" }}>
						История отправленных электронных медицинских документов (СЭМД) и квитанций форматно-логического контроля.
					</p>

					{isLoading ? (
						<div
							data-testid="egisz-audit-log-loading"
							style={{
								padding: "24px 16px",
								borderRadius: 10,
								border: "1px solid var(--line)",
								background: "var(--paper-soft)",
								textAlign: "center",
								fontSize: 12,
								color: "var(--muted)",
							}}
						>
							Загружаем журнал выгрузки…
						</div>
					) : loadError ? (
						<div
							data-testid="egisz-audit-log-error"
							role="alert"
							style={{
								padding: "16px",
								borderRadius: 10,
								border: "1px solid var(--bad-fg)",
								background: "var(--bad-bg)",
								color: "var(--bad-fg)",
								fontSize: 12,
								display: "flex",
								flexDirection: "column",
								gap: 10,
								alignItems: "flex-start",
							}}
						>
							<span>{loadError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									void fetchLiveLogs();
								}}
								leftIcon={<RefreshCcw className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Повторить
							</DenteButton>
						</div>
					) : visibleLogs.length === 0 ? (
						<div
							data-testid="egisz-audit-log-empty"
							style={{
								padding: "24px 16px",
								borderRadius: 10,
								border: "1px solid var(--line)",
								background: "var(--paper-soft)",
								textAlign: "center",
								fontSize: 12,
								color: "var(--muted)",
							}}
						>
							Квитанции выгрузки появятся здесь после отправки документов в РЭМД ЕГИСЗ.
						</div>
					) : (
						<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
						{visibleLogs.map((item) => {
							const isSuccess = item.status === "Registered";
							const isPending = item.status === "Pending";
							const isError = item.status === "Error";
							const isRetrying = retryingId === item.id;
							const itemRetryError = retryError?.id === item.id ? retryError.message : null;

							return (
								<div
									key={item.id}
									style={{
										padding: "12px 14px",
										borderRadius: 10,
										border: "1px solid var(--line)",
										background: "var(--paper-soft)",
										display: "flex",
										flexDirection: "column",
										gap: 6,
									}}
								>
									<div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
										<div style={{ fontWeight: 600, fontSize: 13, color: "var(--ink)" }}>
											{item.formTitle}
										</div>
										<span
											style={{
												display: "inline-flex",
												alignItems: "center",
												gap: 4,
												fontSize: 11,
												fontWeight: 600,
												padding: "2px 8px",
												borderRadius: 6,
												border: "1px solid var(--line)",
												background: isSuccess
													? "var(--teal-soft)"
													: isError
														? "var(--bad-bg)"
														: "var(--paper-soft)",
												color: isSuccess
													? "var(--primary-text)"
													: isError
														? "var(--bad-fg)"
														: "var(--muted)",
												flexShrink: 0,
											}}
										>
											{isSuccess && <CheckCircle2 size={12} />}
											{isPending && <Clock size={12} />}
											{isError && <AlertCircle size={12} />}
											{isSuccess ? "Зарегистрирован" : isPending ? "В очереди" : "Ошибка ФЛК"}
										</span>
									</div>

									<div style={{ fontSize: 12, color: "var(--ink-secondary, var(--ink))" }}>
										Пациент: <strong>{item.patientName}</strong> · Врач: {item.doctorName}
									</div>

									<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4, fontSize: 11, color: "var(--muted)" }}>
										<span>{item.timestamp}</span>
										{item.regNumber && (
											<span style={{ fontFamily: "monospace", fontWeight: 600 }}>
												{item.regNumber}
											</span>
										)}
									</div>

									{item.flkError && (
										<div
											style={{
												marginTop: 6,
												padding: "6px 10px",
												borderRadius: 6,
												background: "var(--bad-bg)",
												border: "1px solid var(--bad-fg)",
												fontSize: 11,
												color: "var(--bad-fg)",
											}}
										>
											{item.flkError}
										</div>
									)}

									{isError && (
										<>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												className="mt-1.5 self-start"
												loading={isRetrying}
												aria-busy={isRetrying}
												data-testid={`egisz-audit-retry-btn-${item.id}`}
												onClick={() => {
													void handleRetryDispatch(item.id);
												}}
												leftIcon={<RefreshCcw className="w-4 h-4 shrink-0" aria-hidden="true" />}
											>
												{isRetrying ? "Отправляем…" : "Повторить отправку"}
											</DenteButton>
											{itemRetryError && (
												<div
													role="alert"
													data-testid={`egisz-audit-retry-error-${item.id}`}
													style={{
														fontSize: 11,
														color: "var(--bad-fg)",
													}}
												>
													{itemRetryError}
												</div>
											)}
										</>
									)}
								</div>
							);
						})}
						</div>
					)}
				</div>
			</div>
		</div>
	);
};
