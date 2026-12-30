/**
 * journalTypes.ts — Props and badge helpers for EgiszJournalTab
 */

import type { EgiszRemdRegistrationReceipt } from "@dental/shared";
import type { EgiszQueueHealthSummary } from "../../../../services/egiszApi";
import type { RemdDocumentRecord, RemdDocumentStatus } from "../../egiszJournalData";

export interface EgiszJournalTabProps {
	readonly records: readonly RemdDocumentRecord[];
	readonly journalFilter: RemdDocumentStatus | "all";
	readonly onJournalFilterChange: (status: RemdDocumentStatus | "all") => void;
	readonly selectedJournalId: string;
	readonly onSelectJournalId: (id: string) => void;
	readonly onBatchZipExport: () => void;
	readonly onSingleZipExport: (record: RemdDocumentRecord) => void;
	readonly onSignJournalDocument?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onExportJournalZip?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onSwitchToSignatureTab: () => void;
	readonly onRefreshOutbox?: (() => void) | undefined;
	readonly onSyncStatuses?: (() => void) | undefined;
	readonly onViewReceipt?: ((record: RemdDocumentRecord) => void) | undefined;
	readonly onCloseReceipt?: (() => void) | undefined;
	readonly onBatchSendShift?: (() => void) | undefined;
	readonly isLoading?: boolean | undefined;
	readonly isSyncingStatus?: boolean | undefined;
	readonly queueStatus?: EgiszQueueHealthSummary | null | undefined;
	readonly queueStatusError?: string | null | undefined;
	readonly activeReceipt?: EgiszRemdRegistrationReceipt | null | undefined;
	readonly receiptRecordId?: string | null | undefined;
	readonly isLoadingReceipt?: boolean | undefined;
	readonly receiptError?: string | null | undefined;
}

export function getStatusBadge(status: RemdDocumentStatus): { bg: string; color: string; label: string } {
	switch (status) {
		case "registered":
			return { bg: "rgba(16, 185, 129, 0.15)", color: "var(--success)", label: "Зарегистрирован" };
		case "accepted_by_egisz":
			return { bg: "rgba(16, 185, 129, 0.15)", color: "var(--success)", label: "Принят ЕГИСЗ" };
		case "signed":
			return { bg: "var(--info-bg)", color: "var(--info-fg)", label: "Подписан" };
		case "sent":
			return { bg: "var(--teal-soft)", color: "var(--primary-text)", label: "Отправлен" };
		case "rejected_by_egisz":
			return { bg: "rgba(239, 68, 68, 0.15)", color: "var(--danger)", label: "Отклонен ЕГИСЗ" };
		case "error":
			return { bg: "rgba(239, 68, 68, 0.15)", color: "var(--danger)", label: "Ошибка" };
		case "draft":
		default:
			return { bg: "rgba(245, 158, 11, 0.15)", color: "var(--warning)", label: "Черновик" };
	}
}
