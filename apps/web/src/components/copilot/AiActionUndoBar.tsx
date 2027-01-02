/**
 * AiActionUndoBar.tsx — Компактная живая лента выполненных действий ассистента
 * в кабинете <DentaAssistantDrawer> с кнопкой «Отменить пакет», деталями по шагам
 * и честной обработкой блокировок 409 без блокировки главных кнопок врача (8e).
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, History, RotateCcw, ShieldAlert } from "lucide-react";
import type { AiUndoLedgerItemSummary } from "@dental/shared";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { invalidateClinicDomainQueries } from "../../lib/query/clinicQueryKeys";
import { denteQueryClient } from "../../lib/queryClient";
import type { CopilotUndoBatchRecord } from "../../store/copilotStoreTypes";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton } from "../ui/index.js";
import { AiUndoConflictError, executeUndoBatch } from "./client/v2v5AiBrainApi";
import { ALL_CRM_UNDO_INVALIDATION_KEYS } from "./uiActionExecutor/crmCallDomainHandlers";
import { UndoBatchHistoryCard } from "./UndoBatchHistoryCard";

export interface AiActionUndoBarProps {
	readonly batches: readonly CopilotUndoBatchRecord[];
	readonly initialItemsByBatch?: Readonly<Record<string, readonly AiUndoLedgerItemSummary[]>> | undefined;
	readonly onBatchOutcome?: ((
		undoBatchId: string,
		outcome: { readonly revertedCount: number; readonly skippedCount: number },
	) => void) | undefined;
	readonly apiBaseUrl?: string | null | undefined;
}

export const AiActionUndoBar: React.FC<AiActionUndoBarProps> = ({
	batches,
	initialItemsByBatch,
	onBatchOutcome,
	apiBaseUrl,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [isUndoing, setIsUndoing] = useState(false);
	const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
	const [statusNote, setStatusNote] = useState<string | null>(null);
	const [conflictText, setConflictText] = useState<string | null>(null);
	const [localItems, setLocalItems] = useState<readonly AiUndoLedgerItemSummary[] | undefined>(
		undefined,
	);
	const undoSeqRef = useRef(0);
	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			undoSeqRef.current += 1;
		};
	}, []);

	const activeIndex = selectedBatchId
		? Math.max(0, batches.findIndex((b) => b.undoBatchId === selectedBatchId))
		: 0;
	const activeBatch = batches[activeIndex] ?? batches[0] ?? null;
	const activeBatchId = activeBatch?.undoBatchId ?? null;
	const resolvedInitialItems = activeBatch
		? localItems ?? initialItemsByBatch?.[activeBatch.undoBatchId]
		: undefined;

	const handleSelectBatchIndex = (nextIndex: number) => {
		const target = batches[nextIndex];
		if (!target) return;
		undoSeqRef.current += 1;
		setIsUndoing(false);
		setSelectedBatchId(target.undoBatchId);
		setLocalItems(undefined);
		setConflictText(null);
		setStatusNote(null);
	};

	const handleUndoBatch = useCallback(async () => {
		if (!activeBatchId) return;
		const reqSeq = ++undoSeqRef.current;
		setIsUndoing(true);
		setConflictText(null);
		setStatusNote(null);
		try {
			const res = await executeUndoBatch(activeBatchId, {
				mode: "batch_safe",
				apiBaseUrl,
			});
			onBatchOutcome?.(activeBatchId, {
				revertedCount: res.revertedCount,
				skippedCount: res.skippedCount,
			});

			invalidateClinicDomainQueries(denteQueryClient, ALL_CRM_UNDO_INVALIDATION_KEYS);
			emitClinicEvent("schedule:refresh", { source: "ai_undo_batch" });
			emitClinicEvent("odontogram:update", { source: "ai_undo_batch" });
			emitClinicEvent("visit:updated", { source: "ai_undo_batch" });
			emitClinicEvent("treatment-plan:updated", { source: "ai_undo_batch" });
			emitClinicEvent("invoices:updated", { source: "ai_undo_batch" });
			emitClinicEvent("billing:refresh", { source: "ai_undo_batch" });
			emitClinicEvent("patient:updated", { source: "ai_undo_batch" });
			emitClinicEvent("inventory:updated", { source: "ai_undo_batch" });
			emitClinicEvent("labOrder:updated", { source: "ai_undo_batch" });
			emitClinicEvent("radiology:xray-updated", { source: "ai_undo_batch" });
			emitClinicEvent("soft-refresh", { source: "ai_undo_batch" });

			const summaryText =
				res.skippedCount > 0
					? `Отменено ${res.revertedCount}, сохранено ручных правок: ${res.skippedCount}`
					: res.revertedCount > 0
						? `Отменено изменений: ${res.revertedCount}`
						: "Пакет уже отменён ранее";
			showToast(summaryText, res.skippedCount > 0 ? "info" : "success");
			if (!mountedRef.current || reqSeq !== undoSeqRef.current) return;
			setStatusNote(summaryText);
			setLocalItems(undefined);
		} catch (err: unknown) {
			if (err instanceof AiUndoConflictError) {
				showToast(err.message, "warning");
				if (!mountedRef.current || reqSeq !== undoSeqRef.current) return;
				setConflictText(err.message);
			} else {
				const msg =
					err instanceof Error ? err.message : "Не удалось отменить пакет действий";
				showToast(msg, "error");
				if (!mountedRef.current || reqSeq !== undoSeqRef.current) return;
				setConflictText(msg);
			}
		} finally {
			if (mountedRef.current && reqSeq === undoSeqRef.current) {
				setIsUndoing(false);
			}
		}
	}, [activeBatchId, apiBaseUrl, onBatchOutcome]);

	if (!activeBatch) return null;

	return (
		<section
			className="border-t border-[var(--line)] bg-[var(--paper-soft)]/75 px-3 sm:px-5 py-2 space-y-2 text-xs shrink-0"
			data-testid="ai-action-undo-bar"
			aria-label="Недавние действия ассистента"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-start gap-2 min-w-0 flex-1 basis-[200px]">
					<History className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
					<div className="min-w-0">
						<div className="font-semibold text-[var(--ink)] break-words leading-snug">
							{activeBatch.summaryRu || "Действия ассистента выполнены"}
						</div>
						{statusNote ? (
							<div className="text-[11px] text-[var(--primary-text)] font-medium">
								{statusNote}
							</div>
						) : activeBatch.isReverted ? (
							<div className="text-[11px] text-[var(--ink-muted)]">Пакет отменён</div>
						) : activeBatch.isSettled ? (
							<div className="text-[11px] text-[var(--ink-muted)]">
								{(activeBatch.revertedCount ?? 0) > 0
									? "Часть шагов отменена, остальные защищены"
									: "Изменения защищены от отката"}
							</div>
						) : null}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-1.5 shrink-0">
					{batches.length > 1 && (
						<div className="flex items-center gap-1" data-testid="ai-undo-batch-switcher">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								className="max-md:min-h-[44px] max-md:min-w-[44px] px-1.5"
								aria-label="Предыдущий пакет"
								disabled={activeIndex >= batches.length - 1}
								onClick={() => handleSelectBatchIndex(activeIndex + 1)}
								leftIcon={<ChevronLeft className="w-3.5 h-3.5 shrink-0" />}
							/>
							<span className="text-[11px] text-[var(--ink-muted)] tabular-nums" data-testid="ai-undo-batch-counter">
								{`${activeIndex + 1} / ${batches.length}`}
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								className="max-md:min-h-[44px] max-md:min-w-[44px] px-1.5"
								aria-label="Следующий пакет"
								disabled={activeIndex <= 0}
								onClick={() => handleSelectBatchIndex(activeIndex - 1)}
								leftIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" />}
							/>
						</div>
					)}
					{activeBatch.isReverted ? (
						<DenteBadge tone="neutral">Отменено</DenteBadge>
					) : activeBatch.isSettled ? (
						<DenteBadge tone="warning">
							{(activeBatch.revertedCount ?? 0) > 0 ? "Частично отменено" : "Защищено"}
						</DenteBadge>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isUndoing}
							className="max-md:min-h-[44px]"
							onClick={() => void handleUndoBatch()}
							data-testid="ai-undo-batch-btn"
							leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
						>
							Отменить пакет
						</DenteButton>
					)}

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="max-md:min-h-[44px]"
						onClick={() => setIsExpanded((prev) => !prev)}
						aria-expanded={isExpanded}
						data-testid="ai-undo-details-toggle"
						rightIcon={
							isExpanded ? (
								<ChevronUp className="w-3.5 h-3.5 shrink-0" />
							) : (
								<ChevronDown className="w-3.5 h-3.5 shrink-0" />
							)
						}
					>
						Шаги
					</DenteButton>
				</div>
			</div>

			{conflictText && (
				<div
					className="p-2 rounded-lg border border-[var(--warn-fg)]/25 bg-[var(--warn-bg)] text-[var(--warn-fg)] flex items-start gap-2"
					role="status"
					data-testid="ai-undo-bar-conflict"
				>
					<ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
					<span>{conflictText}</span>
				</div>
			)}

			{isExpanded && (
				<UndoBatchHistoryCard
					undoBatchId={activeBatch.undoBatchId}
					initialItems={resolvedInitialItems}
					onItemsUpdated={setLocalItems}
					apiBaseUrl={apiBaseUrl}
				/>
			)}
		</section>
	);
};
