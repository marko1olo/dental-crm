import React, { useCallback, useEffect, useState } from "react";
import { Syringe, Trash2 } from "lucide-react";
import {
	deleteAnesthesiaLogApi,
	fetchPatientAnesthesiaLogsApi,
	type PatientAnesthesiaLogRow,
} from "../../../../services/anesthesiaApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RecordAnesthesiaLogStripProps {
	readonly patientId?: string | null | undefined;
}

/**
 * Компактный журнал проведённых анестезий в карте приёма.
 * При 0 записей рендерит null (0px шума). Позволяет удалить ошибочную строку журнала.
 */
export const RecordAnesthesiaLogStrip: React.FC<RecordAnesthesiaLogStripProps> = React.memo(
	function RecordAnesthesiaLogStrip({ patientId }) {
		const validPatientId = patientId && UUID_REGEX.test(patientId) ? patientId : null;
		const [logs, setLogs] = useState<PatientAnesthesiaLogRow[]>([]);
		const [deletingId, setDeletingId] = useState<string | null>(null);
		const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

		const loadLogs = useCallback(async (signal?: AbortSignal) => {
			if (!validPatientId) {
				setLogs([]);
				return;
			}
			try {
				const rows = await fetchPatientAnesthesiaLogsApi(
					validPatientId,
					signal ? { signal } : undefined,
				);
				if (!signal?.aborted) {
					setLogs(rows);
				}
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.debug("[RecordAnesthesiaLogStrip] Не удалось загрузить журнал анестезии", err, {
					module: "RecordAnesthesiaLogStrip",
					patientId: validPatientId,
				});
			}
		}, [validPatientId]);

		useEffect(() => {
			const controller = new AbortController();
			void loadLogs(controller.signal);
			return () => controller.abort();
		}, [loadLogs]);

		const handleDeleteLog = async (logId: string) => {
			if (deletingId) return;
			setDeletingId(logId);
			try {
				await deleteAnesthesiaLogApi(logId);
				setLogs((prev) => prev.filter((item) => item.id !== logId));
				setConfirmDeleteId(null);
				showToast("Ошибочная запись протокола анестезии удалена.", "success");
			} catch (err: unknown) {
				clientLogger.warn("[RecordAnesthesiaLogStrip] Не удалось удалить запись анестезии", err, {
					module: "RecordAnesthesiaLogStrip",
					logId,
				});
				showToast(
					err instanceof Error ? err.message : "Не удалось удалить запись анестезии.",
					"error",
				);
			} finally {
				setDeletingId(null);
			}
		};

		if (logs.length === 0) return null;

		return (
			<div
				className="mb-4 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2"
				data-testid="record-anesthesia-log-strip"
			>
				<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
					<Syringe className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<span>Записи журнала анестезии ({logs.length})</span>
				</div>
				<div className="flex flex-col gap-1.5">
					{logs.map((log) => (
						<div
							key={log.id}
							data-testid={`anesthesia-log-row-${log.id}`}
							className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-xs"
						>
							<span className="truncate text-[var(--ink)]">
								<strong>{log.drugBrandName}</strong> · {log.carpulesAdministered} карп.
								{log.createdAt ? ` · ${log.createdAt.slice(0, 10)}` : ""}
							</span>
							<div className="flex items-center gap-1 shrink-0">
								{confirmDeleteId === log.id ? (
									<>
										<DenteButton
											type="button"
											variant="destructive"
											size="sm"
											disabled={deletingId === log.id}
											onClick={() => void handleDeleteLog(log.id)}
											data-testid={`btn-confirm-delete-anesthesia-log-${log.id}`}
											className="h-7 px-2 text-[11px]"
										>
											Удалить запись
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => setConfirmDeleteId(null)}
											className="h-7 px-2 text-[11px]"
										>
											Отмена
										</DenteButton>
									</>
								) : (
									<DenteButton
										type="button"
										variant="destructive-ghost"
										size="sm"
										disabled={deletingId === log.id}
										onClick={() => setConfirmDeleteId(log.id)}
										data-testid={`btn-delete-anesthesia-log-${log.id}`}
										className="w-7 h-7 px-0"
										title="Удалить ошибочную запись анестезии"
										aria-label="Удалить ошибочную запись анестезии"
										leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
									/>
								)}
							</div>
						</div>
					))}
				</div>
			</div>
		);
	},
);

RecordAnesthesiaLogStrip.displayName = "RecordAnesthesiaLogStrip";
