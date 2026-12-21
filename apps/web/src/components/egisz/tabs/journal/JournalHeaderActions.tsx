/**
 * JournalHeaderActions.tsx — Header title and batch action buttons for EgiszJournalTab
 */

import React from "react";
import { CheckCircle2, FileArchive, RefreshCw, Send } from "lucide-react";
import type { EgiszQueueHealthSummary } from "../../../../services/egiszApi";
import { DenteButton } from "../../../ui";

export interface JournalHeaderActionsProps {
	readonly onBatchSendShift?: (() => void) | undefined;
	readonly onRefreshOutbox?: (() => void) | undefined;
	readonly onSyncStatuses?: (() => void) | undefined;
	readonly isSyncingStatus?: boolean | undefined;
	readonly queueStatus?: EgiszQueueHealthSummary | null | undefined;
	readonly queueStatusError?: string | null | undefined;
	readonly onBatchZipExport: () => void;
}

function buildQueueSummaryParts(status: EgiszQueueHealthSummary): string[] {
	const parts: string[] = [];
	if (status.readyCount > 0) parts.push(`Готово: ${status.readyCount}`);
	if (status.queuedCount > 0) parts.push(`В очереди: ${status.queuedCount}`);
	if (status.sendingCount > 0) parts.push(`В отправке: ${status.sendingCount}`);
	const errTotal = status.failedCount + status.rejectedCount;
	if (errTotal > 0) parts.push(`Ошибки: ${errTotal}`);
	if (status.registeredCount > 0) parts.push(`Зарегистрировано: ${status.registeredCount}`);
	return parts;
}

export const JournalHeaderActions: React.FC<JournalHeaderActionsProps> = ({
	onBatchSendShift,
	onRefreshOutbox,
	onSyncStatuses,
	isSyncingStatus = false,
	queueStatus,
	queueStatusError,
	onBatchZipExport,
}) => {
	const summaryParts = queueStatus ? buildQueueSummaryParts(queueStatus) : [];

	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
				<div className="min-w-0">
					<h3 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)]">
						Журнал медицинских документов РЭМД ЕГИСЗ
					</h3>
					<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] hidden sm:block">
						Журнал электронных медицинских карт (протоколы консультаций и вмешательств)
					</p>
				</div>
				<div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
					{onBatchSendShift ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onBatchSendShift}
							data-testid="journal-batch-send-shift-btn"
							className="max-sm:!px-2"
							leftIcon={<Send className="w-3.5 h-3.5" strokeWidth={1.75} />}
						>
							<span className="hidden sm:inline">Отправить пакет смены в РЭМД</span>
							<span className="sm:hidden">Отправить</span>
						</DenteButton>
					) : null}
					{onSyncStatuses ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onSyncStatuses}
							data-testid="journal-sync-status-btn"
							className="max-sm:!px-2"
							leftIcon={
								isSyncingStatus ? (
									<RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
								) : (
									<CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
								)
							}
						>
							<span>
								<span className="hidden sm:inline">Проверить статусы</span>
								<span className="sm:hidden">Статусы</span>
							</span>
						</DenteButton>
					) : null}
					{onRefreshOutbox ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onRefreshOutbox}
							className="max-sm:!px-2"
							leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
						>
							Обновить
						</DenteButton>
					) : null}
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onBatchZipExport}
						className="max-sm:!px-2"
						leftIcon={<FileArchive className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						<span className="hidden sm:inline">Пакетный архив (ZIP)</span>
						<span className="sm:hidden">Архив</span>
					</DenteButton>
				</div>
			</div>
			{summaryParts.length > 0 ? (
				<div
					data-testid="journal-queue-summary-line"
					className="text-xs text-[var(--ink-muted)] font-mono tabular-nums"
				>
					{summaryParts.join(" · ")}
				</div>
			) : queueStatusError ? (
				<div className="text-xs text-[var(--ink-muted)]" role="status">
					{queueStatusError}
				</div>
			) : null}
		</div>
	);
};
