/**
 * JournalTableRow.tsx — Reusable badge, actions, and mobile card renderers for REMD document records
 */

import React from "react";
import type { RemdDocumentRecord } from "../../egiszJournalData";
import { getStatusBadge } from "./journalTypes";
import { DenteBadge, DenteButton, type DenteBadgeTone } from "../../../ui";

export interface JournalTableRowProps {
	readonly rec: RemdDocumentRecord;
	readonly isSelected: boolean;
	readonly onSelectJournalId: (id: string) => void;
	readonly onSignJournalDocument?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onExportJournalZip?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onViewReceipt?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onSingleZipExport: (record: RemdDocumentRecord) => void;
	readonly onSwitchToSignatureTab: () => void;
}

function mapStatusTone(status: RemdDocumentRecord["status"]): DenteBadgeTone {
	if (status === "registered" || status === "accepted_by_egisz" || status === "sent") return "success";
	if (status === "error" || status === "rejected_by_egisz") return "danger";
	if (status === "signed") return "info";
	return "warning";
}

export const JournalRecordStatusBadge: React.FC<{ readonly status: RemdDocumentRecord["status"] }> = ({ status }) => {
	const badge = getStatusBadge(status);
	return <DenteBadge tone={mapStatusTone(status)}>{badge.label}</DenteBadge>;
};

export const JournalRecordActions: React.FC<{
	readonly rec: RemdDocumentRecord;
	readonly onSignJournalDocument?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onExportJournalZip?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onViewReceipt?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onSingleZipExport: (record: RemdDocumentRecord) => void;
	readonly onSwitchToSignatureTab: () => void;
}> = ({ rec, onSignJournalDocument, onExportJournalZip, onViewReceipt, onSingleZipExport, onSwitchToSignatureTab }) => {
	const canViewReceipt = Boolean(
		onViewReceipt &&
		(rec.status === "registered" || rec.status === "accepted_by_egisz" || rec.status === "sent" || rec.registrationInfo),
	);
	return (
		<div className="flex flex-wrap items-center justify-end gap-1.5">
			{canViewReceipt && onViewReceipt ? (
				<DenteButton
					variant="ghost"
					size="sm"
					data-testid={`journal-receipt-btn-${rec.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onViewReceipt(rec);
					}}
				>
					Квитанция
				</DenteButton>
			) : null}
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					if (onSignJournalDocument) {
						onSignJournalDocument(rec);
					} else {
						onSwitchToSignatureTab();
					}
				}}
			>
				Подписать
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					if (onExportJournalZip) {
						onExportJournalZip(rec);
					} else {
						onSingleZipExport(rec);
					}
				}}
			>
				Скачать ZIP
			</DenteButton>
		</div>
	);
};

export const JournalTableRow: React.FC<JournalTableRowProps> = ({
	rec,
	isSelected,
	onSelectJournalId,
	onSignJournalDocument,
	onExportJournalZip,
	onViewReceipt,
	onSingleZipExport,
	onSwitchToSignatureTab,
}) => {
	return (
		<div
			className={`space-y-2.5 rounded-lg p-1 ${isSelected ? "bg-[var(--teal-surface)]" : ""}`}
		>
			<div className="flex items-start justify-between gap-2">
				<div className="min-w-0">
					<div className="text-sm font-semibold text-[var(--ink)] truncate">{rec.patient.fullName || "—"}</div>
					<div className="text-xs text-[var(--ink-muted)] mt-0.5 truncate">
						СЭМД {rec.docTypeCode}
						{rec.doctor.fullName.trim() ? ` • ${rec.doctor.fullName}` : ""}
					</div>
				</div>
				<JournalRecordStatusBadge status={rec.status} />
			</div>
			<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)] font-mono tabular-nums">
				<span className="truncate">{rec.registrationInfo?.regNumber || "Без номера в Минздраве"}</span>
				<span>{rec.encounterDate}</span>
			</div>
			<div className="flex items-center justify-between gap-2 pt-1">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSelectJournalId(rec.id)}
				>
					{isSelected ? "Выбран" : "Подробнее"}
				</DenteButton>
				<JournalRecordActions
					rec={rec}
					onSignJournalDocument={onSignJournalDocument}
					onExportJournalZip={onExportJournalZip}
					onViewReceipt={onViewReceipt}
					onSingleZipExport={onSingleZipExport}
					onSwitchToSignatureTab={onSwitchToSignatureTab}
				/>
			</div>
		</div>
	);
};
