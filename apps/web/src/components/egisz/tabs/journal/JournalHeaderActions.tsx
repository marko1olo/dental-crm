/**
 * JournalHeaderActions.tsx — Header title and batch action buttons for EgiszJournalTab
 */

import React from "react";
import { FileArchive, RefreshCw, Send } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface JournalHeaderActionsProps {
	readonly onBatchSendShift?: (() => void) | undefined;
	readonly onRefreshOutbox?: (() => void) | undefined;
	readonly onBatchZipExport: () => void;
}

export const JournalHeaderActions: React.FC<JournalHeaderActionsProps> = ({
	onBatchSendShift,
	onRefreshOutbox,
	onBatchZipExport,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
			<div>
				<h3 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)]">
					Журнал медицинских документов РЭМД ЕГИСЗ
				</h3>
				<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] hidden sm:block">
					Журнал электронных медицинских карт (протоколы консультаций и вмешательств)
				</p>
			</div>
			<div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
				{onBatchSendShift ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onBatchSendShift}
						data-testid="journal-batch-send-shift-btn"
						className="max-sm:!px-1.5"
						leftIcon={<Send className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						<span className="hidden sm:inline">Отправить пакет смены в РЭМД</span>
						<span className="sm:hidden">Отправить</span>
					</DenteButton>
				) : null}
				{onRefreshOutbox ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onRefreshOutbox}
						className="max-sm:!px-1.5"
						leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Обновить
					</DenteButton>
				) : null}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onBatchZipExport}
					className="max-sm:!px-1.5"
					leftIcon={<FileArchive className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					<span className="hidden sm:inline">Пакетный архив (ZIP)</span>
					<span className="sm:hidden">Архив</span>
				</DenteButton>
			</div>
		</div>
	);
};
