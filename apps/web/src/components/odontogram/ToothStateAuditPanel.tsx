import { Activity, Check, RefreshCcw } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import {
	fetchPatientToothStateHistoryApi,
	fetchSingleToothStateHistoryApi,
	saveToothStateApi,
	type ToothStateHistoryEntry,
} from "../../services/odontogramApiClient";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../ui";
import { TOOTH_STATE_LABELS, type ToothState } from "./ToothChart";
import { formatRuDateShort } from "./toothHistoryConnectionsCards";

type AuditScope = "tooth" | "patient";

const QUICK_TOOTH_STATE_OPTIONS: ReadonlyArray<{
	readonly value: ToothState;
	readonly label: string;
}> = [
	{ value: "Healthy", label: TOOTH_STATE_LABELS.Healthy ?? "Интактный" },
	{ value: "Caries", label: TOOTH_STATE_LABELS.Caries ?? "Кариес" },
	{ value: "Filled", label: TOOTH_STATE_LABELS.Filled ?? "Пломба" },
	{ value: "Pulpitis", label: TOOTH_STATE_LABELS.Pulpitis ?? "Пульпит" },
	{ value: "Periodontitis", label: TOOTH_STATE_LABELS.Periodontitis ?? "Периодонтит" },
	{ value: "Crown", label: TOOTH_STATE_LABELS.Crown ?? "Коронка" },
	{ value: "Implant", label: TOOTH_STATE_LABELS.Implant ?? "Имплант" },
	{ value: "Missing", label: TOOTH_STATE_LABELS.Missing ?? "Отсутствует" },
];

function isQuickToothState(value: string): value is ToothState {
	return QUICK_TOOTH_STATE_OPTIONS.some((opt) => opt.value === value);
}

const TOOTH_STATE_LABEL_MAP = new Map<string, string>(
	Object.entries(TOOTH_STATE_LABELS),
);

function labelForState(raw: string | null | undefined): string {
	if (!raw) return "Не указан";
	return TOOTH_STATE_LABEL_MAP.get(raw) ?? raw;
}

export interface ToothStateAuditPanelProps {
	readonly patientId: string;
	readonly toothNumber: number;
	readonly currentState?: string | undefined;
	readonly onStateSaved?: (() => void) | undefined;
}

export const ToothStateAuditPanel: React.FC<ToothStateAuditPanelProps> = ({
	patientId,
	toothNumber,
	currentState,
	onStateSaved,
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const [scope, setScope] = useState<AuditScope>("tooth");
	const [entries, setEntries] = useState<readonly ToothStateHistoryEntry[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadSeq, setReloadSeq] = useState(0);

	const [nextState, setNextState] = useState<ToothState>(
		currentState && isQuickToothState(currentState) ? currentState : "Healthy",
	);
	const [reason, setReason] = useState("");
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		if (currentState && isQuickToothState(currentState)) {
			setNextState(currentState);
		}
	}, [currentState]);

	const fetchHistory = useCallback(
		async (signal: AbortSignal) => {
			if (!patientId.trim()) {
				setEntries([]);
				return;
			}
			setIsLoading(true);
			setLoadError(null);
			try {
				if (scope === "tooth") {
					const res = await fetchSingleToothStateHistoryApi(patientId, toothNumber, { signal });
					if (!signal.aborted) {
						setEntries(res.history);
					}
				} else {
					const res = await fetchPatientToothStateHistoryApi(patientId, { signal });
					if (!signal.aborted) {
						setEntries(res.history);
					}
				}
			} catch (err: unknown) {
				if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
					return;
				}
				logger.warn("[ToothStateAuditPanel] Failed to load tooth state history", err);
				setLoadError(
					err instanceof Error
						? err.message
						: "Не удалось загрузить журнал изменений зубной формулы.",
				);
			} finally {
				if (!signal.aborted) {
					setIsLoading(false);
				}
			}
		},
		[patientId, scope, toothNumber],
	);

	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		void fetchHistory(controller.signal);
		return () => controller.abort();
	}, [isOpen, fetchHistory, reloadSeq]);

	const handleSaveSingleStatus = async () => {
		if (!patientId.trim() || isSaving) return;
		setIsSaving(true);
		try {
			await saveToothStateApi(patientId, {
				toothNumber,
				state: nextState,
				...(reason.trim() ? { reason: reason.trim() } : {}),
			});
			setReason("");
			setReloadSeq((s) => s + 1);
			emitClinicEvent("odontogram:update", { patientId, toothNumber });
			onStateSaved?.();
			showToast(`Статус зуба ${toothNumber} обновлён`, "success");
		} catch (err: unknown) {
			logger.warn("[ToothStateAuditPanel] Failed to save tooth status", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить статус зуба",
				"error",
			);
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<details
			open={isOpen}
			onToggle={(e) => setIsOpen(e.currentTarget.open)}
			data-testid="tooth-state-audit-panel"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-3"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink)]">
				<span className="inline-flex items-center gap-1.5">
					<Activity className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>Журнал статусов формулы и быстрая отметка</span>
				</span>
				<span className="text-[var(--ink-muted)] font-normal">
					{isOpen ? "Скрыть" : "Открыть"}
				</span>
			</summary>

			{isOpen ? (
				<div className="space-y-3 pt-2 border-t border-[var(--line)]">
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
						<DenteSelect
							label={`Новый статус зуба ${toothNumber}`}
							value={nextState}
							onChange={(val) => {
								if (isQuickToothState(val)) {
									setNextState(val);
								}
							}}
							options={QUICK_TOOTH_STATE_OPTIONS.map((opt) => ({
								value: opt.value,
								label: opt.label,
							}))}
							testId="tooth-audit-status-select"
						/>
						<DenteInput
							label="Причина изменения (необязательно)"
							placeholder="Например, осмотр или замена пломбы"
							value={reason}
							onChange={(e) => setReason(e.target.value)}
							data-testid="tooth-audit-reason-input"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isSaving}
							onClick={() => void handleSaveSingleStatus()}
							leftIcon={<Check className="w-4 h-4 shrink-0" />}
							className="max-md:min-h-[44px]"
							data-testid="btn-tooth-audit-save-status"
						>
							Записать статус
						</DenteButton>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2">
						<DenteSegmented<AuditScope>
							size="sm"
							value={scope}
							onChange={setScope}
							ariaLabel="Область журнала статусов"
							options={[
								{ value: "tooth", label: `Зуб ${toothNumber}`, testId: "audit-scope-tooth" },
								{ value: "patient", label: "Вся формула", testId: "audit-scope-patient" },
							]}
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setReloadSeq((s) => s + 1)}
							leftIcon={<RefreshCcw className="w-3.5 h-3.5 shrink-0" />}
							data-testid="btn-tooth-audit-refresh"
						>
							Обновить
						</DenteButton>
					</div>

					{isLoading ? (
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Загружаем журнал смен статуса
						</p>
					) : loadError ? (
						<div className="rounded-lg border border-[var(--danger-line,var(--line))] bg-[var(--danger-soft,var(--paper))] p-2.5 flex items-center justify-between gap-2 text-xs text-[var(--danger-ink,var(--ink))]">
							<span>{loadError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setReloadSeq((s) => s + 1)}
							>
								Повторить
							</DenteButton>
						</div>
					) : entries.length === 0 ? (
						<p className="m-0 text-xs text-[var(--ink-muted)]" data-testid="tooth-audit-empty">
							Смен статуса пока не зафиксировано. Запишите статус выше или отметьте зуб на схеме.
						</p>
					) : (
						<ul className="m-0 p-0 list-none space-y-1.5" data-testid="tooth-audit-entries-list">
							{entries.slice(0, 20).map((entry) => (
								<li
									key={entry.id}
									className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
								>
									<div className="flex flex-wrap items-center gap-1.5 min-w-0">
										<DenteBadge tone="neutral">Зуб {entry.toothNumber}</DenteBadge>
										<span className="text-[var(--ink-muted)]">
											{labelForState(entry.previousState)}
										</span>
										<span className="text-[var(--ink-muted)]" aria-hidden="true">
											→
										</span>
										<span className="font-semibold text-[var(--ink)]">
											{labelForState(entry.newState)}
										</span>
										{entry.reason ? (
											<span className="text-[var(--ink-muted)] truncate">
												· {entry.reason}
											</span>
										) : null}
									</div>
									<span className="text-[var(--ink-muted)] shrink-0">
										{formatRuDateShort(entry.changedAt)}
									</span>
								</li>
							))}
						</ul>
					)}
				</div>
			) : null}
		</details>
	);
};
