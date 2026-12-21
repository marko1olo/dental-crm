/**
 * EgiszJournalTab.tsx
 *
 * Tab 6: EGISZ REMD Documents Journal & Outbox Queue.
 * Real-time monitoring of registered CDA packages, validation errors, and batch archives.
 * Mandate 8e: Doctor Autonomy (Zero disabled buttons).
 */

import React from "react";
import { Info } from "lucide-react";
import { DenteButton } from "../../ui";
import { DentePrintEngine } from "../../print/DentePrintEngine";
import { useAppStore } from "../../../store/appStore";
import { generateEgiszSnilsRefusalPrintHtml } from "../egiszRemdPrintTemplates";
import { JournalHeaderActions } from "./journal/JournalHeaderActions";
import { JournalReceiptCard } from "./journal/JournalReceiptCard";
import { JournalRecordsTable } from "./journal/JournalRecordsTable";
import { JournalRemediationCard } from "./journal/JournalRemediationCard";
import { JournalStatsRibbon } from "./journal/JournalStatsRibbon";
import type { EgiszJournalTabProps } from "./journal/journalTypes";

export type { EgiszJournalTabProps } from "./journal/journalTypes";

export const EgiszJournalTab: React.FC<EgiszJournalTabProps> = ({
	records,
	journalFilter,
	onJournalFilterChange,
	selectedJournalId,
	onSelectJournalId,
	onBatchZipExport,
	onSingleZipExport,
	onSignJournalDocument,
	onExportJournalZip,
	onSwitchToSignatureTab,
	onRefreshOutbox,
	onSyncStatuses,
	onViewReceipt,
	onCloseReceipt,
	onBatchSendShift,
	isLoading,
	isSyncingStatus,
	queueStatus,
	queueStatusError,
	activeReceipt,
	receiptRecordId,
	isLoadingReceipt,
	receiptError,
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone || s.dashboard?.clinicSettings?.profile?.timezone || undefined,
	);
	const selectedRecord = records.find((r) => r.id === selectedJournalId);
	const receiptRecord = receiptRecordId ? records.find((r) => r.id === receiptRecordId) : undefined;

	const handlePrintSnilsRefusal = () => {
		DentePrintEngine.printHtml(
			generateEgiszSnilsRefusalPrintHtml({
				patientFullName: selectedRecord?.patient.fullName,
			}),
			{
				iframeId: "dente-egisz-journal-snils-refusal-iframe",
				title: "Отказ от предоставления СНИЛС",
			},
		);
	};

	return (
		<div className="flex flex-col gap-2.5 sm:gap-4">
			<JournalHeaderActions
				onBatchSendShift={onBatchSendShift}
				onRefreshOutbox={onRefreshOutbox}
				onSyncStatuses={onSyncStatuses}
				isSyncingStatus={isSyncingStatus}
				queueStatus={queueStatus}
				queueStatusError={queueStatusError}
				onBatchZipExport={onBatchZipExport}
			/>

			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-[var(--info-line,var(--line))] bg-[var(--info-soft,var(--paper-soft))] px-3.5 py-2.5 text-xs text-[var(--ink)]">
				<div className="flex items-start gap-2 min-w-0">
					<Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--info-fg,var(--primary))]" strokeWidth={1.75} />
					<div className="min-w-0 space-y-0.5">
						<div className="font-semibold text-[var(--ink)]">
							Регламент передачи сведений: 1 рабочий день
						</div>
						<div className="text-[var(--ink-muted)] leading-snug">
							При отказе пациента от СНИЛС оформите письменный отказ.
						</div>
					</div>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="egisz-print-snils-refusal-btn"
					className="shrink-0 max-sm:w-full"
					onClick={handlePrintSnilsRefusal}
				>
					Печать отказа от СНИЛС
				</DenteButton>
			</div>

			<JournalStatsRibbon
				records={records}
				journalFilter={journalFilter}
				onJournalFilterChange={onJournalFilterChange}
			/>

			<JournalRemediationCard
				selectedRecord={selectedRecord}
				journalFilter={journalFilter}
			/>

			{onCloseReceipt && (isLoadingReceipt || activeReceipt || receiptError) ? (
				<JournalReceiptCard
					receipt={activeReceipt ?? null}
					isLoading={isLoadingReceipt}
					error={receiptError}
					clinicTimezone={clinicTimezone}
					onRetry={receiptRecord && onViewReceipt ? () => onViewReceipt(receiptRecord) : undefined}
					onClose={onCloseReceipt}
				/>
			) : null}

			<JournalRecordsTable
				records={records}
				journalFilter={journalFilter}
				selectedJournalId={selectedJournalId}
				onSelectJournalId={onSelectJournalId}
				onSingleZipExport={onSingleZipExport}
				onSignJournalDocument={onSignJournalDocument}
				onExportJournalZip={onExportJournalZip}
				onViewReceipt={onViewReceipt}
				onSwitchToSignatureTab={onSwitchToSignatureTab}
				isLoading={isLoading}
			/>
		</div>
	);
};
