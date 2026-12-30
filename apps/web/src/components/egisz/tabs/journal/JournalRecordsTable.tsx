/**
 * JournalRecordsTable.tsx — Document records table with virtualized rows and empty/loading states
 */

import React from "react";
import { FileText, RefreshCw } from "lucide-react";
import type { RemdDocumentRecord, RemdDocumentStatus } from "../../egiszJournalData";
import { JournalRecordActions, JournalRecordStatusBadge, JournalTableRow } from "./JournalTableRow";
import { DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";

export interface JournalRecordsTableProps {
	readonly records: readonly RemdDocumentRecord[];
	readonly journalFilter: RemdDocumentStatus | "all";
	readonly selectedJournalId: string;
	readonly onSelectJournalId: (id: string) => void;
	readonly onSingleZipExport: (record: RemdDocumentRecord) => void;
	readonly onSignJournalDocument?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onExportJournalZip?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onViewReceipt?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onSwitchToSignatureTab: () => void;
	readonly isLoading?: boolean | undefined;
}

export const JournalRecordsTable: React.FC<JournalRecordsTableProps> = ({
	records,
	journalFilter,
	selectedJournalId,
	onSelectJournalId,
	onSingleZipExport,
	onSignJournalDocument,
	onExportJournalZip,
	onViewReceipt,
	onSwitchToSignatureTab,
	isLoading,
}) => {
	const filteredRecords = records.filter((r) => journalFilter === "all" || r.status === journalFilter);

	if (isLoading) {
		return (
			<DenteEmptyState
				compact={true}
				className="!py-2 !px-3"
				icon={<RefreshCw className="w-6 h-6 animate-spin text-[var(--primary-text)]" strokeWidth={1.5} />}
				title="Загружаем очередь РЭМД"
			/>
		);
	}

	const columns: readonly DenteVirtualColumn<RemdDocumentRecord>[] = [
		{
			key: "status",
			header: "Статус",
			widthClass: "w-[140px]",
			render: (rec) => <JournalRecordStatusBadge status={rec.status} />,
		},
		{
			key: "docType",
			header: "Тип",
			widthClass: "w-[76px]",
			render: (rec) => <span className="font-semibold text-[var(--ink)]">{rec.docTypeCode}</span>,
		},
		{
			key: "patient",
			header: "Пациент",
			render: (rec) => (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSelectJournalId(rec.id)}
					className="!h-auto !px-1 !py-0.5 !justify-start !text-left w-full min-w-0"
				>
					<div className="min-w-0 text-left">
						<div className="truncate font-medium text-[var(--ink)]" title={rec.patient.fullName || "—"}>
							{rec.patient.fullName || "—"}
						</div>
						{rec.patient.snils ? (
							<div className="truncate font-mono text-xs text-[var(--ink-muted)]" title={rec.patient.snils}>
								{rec.patient.snils}
							</div>
						) : null}
					</div>
				</DenteButton>
			),
		},
		{
			key: "doctor",
			header: "Врач",
			render: (rec) => (
				<div className="min-w-0">
					<div className="truncate text-[var(--ink)]" title={rec.doctor.fullName || "—"}>
						{rec.doctor.fullName || "—"}
					</div>
					{rec.doctor.position.trim() ? (
						<div className="truncate text-xs text-[var(--ink-muted)]" title={rec.doctor.position}>
							{rec.doctor.position}
						</div>
					) : null}
				</div>
			),
		},
		{
			key: "regNumber",
			header: "Номер в Минздраве",
			widthClass: "w-[168px]",
			render: (rec) => (
				<span className="truncate block font-mono text-xs text-[var(--ink)]" title={rec.registrationInfo?.regNumber || "—"}>
					{rec.registrationInfo?.regNumber || "—"}
				</span>
			),
		},
		{
			key: "date",
			header: "Дата",
			widthClass: "w-[100px]",
			render: (rec) => <span className="whitespace-nowrap font-mono tabular-nums text-xs">{rec.encounterDate}</span>,
		},
		{
			key: "actions",
			header: "Действия",
			align: "right",
			widthClass: "w-[290px]",
			render: (rec) => (
				<JournalRecordActions
					rec={rec}
					onSignJournalDocument={onSignJournalDocument}
					onExportJournalZip={onExportJournalZip}
					onViewReceipt={onViewReceipt}
					onSingleZipExport={onSingleZipExport}
					onSwitchToSignatureTab={onSwitchToSignatureTab}
				/>
			),
		},
	];

	return (
		<DenteVirtualTable<RemdDocumentRecord>
			rows={filteredRecords}
			columns={columns}
			getRowKey={(rec) => rec.id}
			rowHeightPx={64}
			containerHeightPx={460}
			emptyState={
				<DenteEmptyState
					compact={true}
					className="!py-2 !px-3"
					icon={<FileText className="w-6 h-6 text-[var(--ink-muted)]" strokeWidth={1.5} />}
					title={journalFilter === "all" ? "В базе данных нет документов РЭМД" : `Нет документов со статусом «${journalFilter}»`}
				/>
			}
			renderMobileCard={(rec) => (
				<JournalTableRow
					rec={rec}
					isSelected={selectedJournalId === rec.id}
					onSelectJournalId={onSelectJournalId}
					onSignJournalDocument={onSignJournalDocument}
					onExportJournalZip={onExportJournalZip}
					onViewReceipt={onViewReceipt}
					onSingleZipExport={onSingleZipExport}
					onSwitchToSignatureTab={onSwitchToSignatureTab}
				/>
			)}
		/>
	);
};
