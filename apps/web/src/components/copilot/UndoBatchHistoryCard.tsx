/**
 * UndoBatchHistoryCard.tsx — Карточка деталей пакета изменений ассистента
 * с поштучным откатом шагов и честной обработкой блокировок 409.
 */

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Lock, RotateCcw, ShieldAlert } from "lucide-react";
import type { AiUndoLedgerItemSummary, AiUndoStatus } from "@dental/shared";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { invalidateClinicDomainQueries } from "../../lib/query/clinicQueryKeys";
import { denteQueryClient } from "../../lib/queryClient";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton, DenteEmptyState, type DenteBadgeTone } from "../ui/index.js";
import {
	AiUndoConflictError,
	executeUndoLedgerItem,
	fetchUndoBatchItems,
} from "./client/v2v5AiBrainApi";

export interface UndoBatchHistoryCardProps {
	readonly undoBatchId: string;
	readonly initialItems?: readonly AiUndoLedgerItemSummary[] | undefined;
	readonly onItemsUpdated?: ((items: readonly AiUndoLedgerItemSummary[]) => void) | undefined;
	readonly apiBaseUrl?: string | null | undefined;
}

const ENTITY_LABEL_RU: Readonly<Record<AiUndoLedgerItemSummary["entityType"], string>> = {
	tooth_states: "Зубная формула",
	visits: "Дневник приёма",
	treatment_items: "План и услуги",
	patient_invoices: "Черновик счёта",
	appointments: "Запись в расписании",
	patient_ct_plannings: "Планирование КТ",
	cbct_implant_plans: "Позиция имплантата",
};

const STATUS_META_RU: Readonly<
	Record<AiUndoStatus, { readonly label: string; readonly tone: DenteBadgeTone }>
> = {
	applied: { label: "Применено", tone: "accent" },
	reverted: { label: "Отменено", tone: "neutral" },
	skipped_manual_override: { label: "Сохранена правка врача", tone: "warning" },
	locked_by_sign: { label: "Приём подписан", tone: "warning" },
	locked_by_payment: { label: "Оплата или возврат", tone: "warning" },
};

function formatTimeShort(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function invalidateClinicalQueries(entityType?: AiUndoLedgerItemSummary["entityType"]): void {
	invalidateClinicDomainQueries(denteQueryClient, [
		"visits",
		"appointments",
		"schedule",
		"patients",
		"odontogram",
		"treatmentPlans",
		"invoices",
		"billing",
		"documents",
	]);
	if (!entityType || entityType === "appointments") {
		emitClinicEvent("schedule:refresh", { source: "ai_undo_item" });
	}
	if (!entityType || entityType === "tooth_states") {
		emitClinicEvent("odontogram:update", { source: "ai_undo_item" });
	}
	if (!entityType || entityType === "visits") {
		emitClinicEvent("visit:updated", { source: "ai_undo_item" });
	}
	if (!entityType || entityType === "treatment_items") {
		emitClinicEvent("treatment-plan:updated", { source: "ai_undo_item" });
	}
	if (!entityType || entityType === "patient_invoices") {
		emitClinicEvent("invoices:updated", { source: "ai_undo_item" });
		emitClinicEvent("billing:refresh", { source: "ai_undo_item" });
	}
}

export const UndoBatchHistoryCard: React.FC<UndoBatchHistoryCardProps> = ({
	undoBatchId,
	initialItems,
	onItemsUpdated,
	apiBaseUrl,
}) => {
	const [items, setItems] = useState<readonly AiUndoLedgerItemSummary[]>(initialItems ?? []);
	const [isLoading, setIsLoading] = useState<boolean>(!initialItems);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busyItemId, setBusyItemId] = useState<string | null>(null);
	const [conflictMessage, setConflictMessage] = useState<string | null>(null);

	const loadBatchItems = useCallback(() => {
		let cancelled = false;
		setIsLoading(true);
		setLoadError(null);
		void fetchUndoBatchItems(undoBatchId, apiBaseUrl)
			.then((res) => {
				if (cancelled) return;
				setItems(res.items);
				onItemsUpdated?.(res.items);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				const msg =
					err instanceof Error ? err.message : "Не удалось загрузить историю изменений";
				setLoadError(msg);
				clientLogger.warn("[UndoBatchHistoryCard] Failed to load batch items:", err);
			})
			.finally(() => {
				if (!cancelled) setIsLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [undoBatchId, apiBaseUrl, onItemsUpdated]);

	useEffect(() => {
		if (initialItems) {
			setItems(initialItems);
			setIsLoading(false);
			return;
		}
		return loadBatchItems();
	}, [initialItems, loadBatchItems]);

	const handleRevertSingleItem = useCallback(
		async (item: AiUndoLedgerItemSummary) => {
			setBusyItemId(item.id);
			setConflictMessage(null);
			try {
				const res = await executeUndoLedgerItem(undoBatchId, item.id, {
					mode: "batch_strict",
					apiBaseUrl,
				});
				const outcome = res.items.find((x) => x.ledgerItemId === item.id);
				if (!outcome) {
					const missingMsg = "Сервер не вернул статус отмены шага — обновите историю.";
					setConflictMessage(missingMsg);
					showToast(missingMsg, "warning");
					return;
				}
				const nextStatus: AiUndoStatus = outcome.status;
				const nextItems = items.map((entry) =>
					entry.id === item.id
						? {
								...entry,
								status: nextStatus,
								revertedAt:
									nextStatus === "reverted" ? new Date().toISOString() : entry.revertedAt,
							}
						: entry,
				);
				setItems(nextItems);
				onItemsUpdated?.(nextItems);
				if (nextStatus === "reverted") {
					invalidateClinicalQueries(item.entityType);
					showToast(outcome.messageRu || "Шаг отменён", "success");
				} else {
					setConflictMessage(outcome.messageRu || STATUS_META_RU[nextStatus].label);
					showToast(outcome.messageRu || STATUS_META_RU[nextStatus].label, "warning");
				}
			} catch (err: unknown) {
				if (err instanceof AiUndoConflictError) {
					setConflictMessage(err.message);
					const lockedStatus: AiUndoStatus =
						err.code === "VisitSignedLocked" || err.code === "AppointmentHasVisitsLocked"
							? "locked_by_sign"
							: err.code === "InvoicePaymentLocked"
								? "locked_by_payment"
								: "skipped_manual_override";
					const nextItems = items.map((entry) =>
						entry.id === item.id ? { ...entry, status: lockedStatus } : entry,
					);
					setItems(nextItems);
					onItemsUpdated?.(nextItems);
					showToast(err.message, "warning");
				} else {
					const msg =
						err instanceof Error ? err.message : "Не удалось отменить выбранный шаг";
					setConflictMessage(msg);
					showToast(msg, "error");
				}
			} finally {
				setBusyItemId(null);
			}
		},
		[undoBatchId, items, apiBaseUrl, onItemsUpdated],
	);

	if (isLoading) {
		return (
			<div
				className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)]"
				data-testid="undo-batch-loading"
			>
				Загружаем изменения
			</div>
		);
	}

	if (loadError) {
		return (
			<div
				className="p-3 rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
				data-testid="undo-batch-load-error"
			>
				<div className="flex items-center gap-2 min-w-0">
					<AlertCircle className="w-4 h-4 shrink-0" />
					<span>{loadError}</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => loadBatchItems()}
					className="max-md:min-h-[44px] shrink-0"
				>
					Повторить
				</DenteButton>
			</div>
		);
	}

	if (items.length === 0) {
		return (
			<DenteEmptyState
				compact
				illustration="generic"
				title="Нет записей для отката"
				description="В этом пакете пока не зафиксированы изменения карты."
				testId="undo-batch-empty"
			/>
		);
	}

	return (
		<div
			className="pt-2 border-t border-[var(--line)]/60 space-y-1.5 text-xs"
			data-testid="undo-batch-history-card"
		>
			<div className="flex items-center justify-between gap-2">
				<span className="font-semibold text-[var(--ink)]">
					История изменений ассистента ({items.length})
				</span>
			</div>

			{conflictMessage && (
				<div
					className="p-2 rounded-lg bg-[var(--warn-bg)] text-[var(--warn-fg)] flex items-start gap-2"
					role="status"
					data-testid="undo-conflict-notice"
				>
					<ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
					<span>{conflictMessage}</span>
				</div>
			)}

			<ul className="divide-y divide-[var(--line)] m-0 p-0 list-none">
				{items.map((item) => {
					const statusMeta = STATUS_META_RU[item.status];
					const canRevert = item.status === "applied";
					const isLocked =
						item.status === "locked_by_sign" || item.status === "locked_by_payment";

					return (
						<li
							key={item.id}
							className="py-1.5 first:pt-0.5 last:pb-0 flex items-center justify-between gap-2"
							data-testid={`undo-ledger-item-${item.id}`}
						>
							<div className="min-w-0 space-y-1">
								<div className="flex flex-wrap items-center gap-1.5">
									<span className="font-medium text-[var(--ink)] break-words">
										{item.actionSummaryRu}
									</span>
									<DenteBadge tone={statusMeta.tone}>{statusMeta.label}</DenteBadge>
								</div>
								<div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-2">
									<span>{ENTITY_LABEL_RU[item.entityType]}</span>
									{item.createdAt && <span>· {formatTimeShort(item.createdAt)}</span>}
								</div>
							</div>

							<div className="shrink-0 flex items-center">
								{canRevert ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={busyItemId === item.id}
										onClick={() => void handleRevertSingleItem(item)}
										className="max-md:min-h-[44px]"
										data-testid={`undo-step-btn-${item.id}`}
										leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
									>
										Отменить шаг
									</DenteButton>
								) : isLocked ? (
									<span className="inline-flex items-center gap-1 text-[11px] text-[var(--warn-fg)] font-medium">
										<Lock className="w-3.5 h-3.5 shrink-0" />
										<span>Защищено</span>
									</span>
								) : (
									<span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)]">
										<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
										<span>{item.status === "reverted" ? "Откат выполнен" : "Сохранено"}</span>
									</span>
								)}
							</div>
						</li>
					);
				})}
			</ul>
		</div>
	);
};
