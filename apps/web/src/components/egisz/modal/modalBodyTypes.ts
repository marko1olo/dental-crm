/**
 * modalBodyTypes.ts — Interface for EgiszRemdModalBody props.
 * Mandate 8b compliant (<= 120 lines).
 */

import type { EgiszRemdRegistrationReceipt } from "@dental/shared";
import type { EgiszQueueHealthSummary } from "../../../services/egiszApi";
import type { useEgiszRemdState } from "../useEgiszRemdState";
import type { useCryptoProSigning } from "../useCryptoProSigning";
import type { RemdDocumentRecord, RemdDocumentStatus } from "../egiszJournalData";
import type { EgiszHubActiveDocType, EgiszHubModalTab } from "./modalTypes";

export interface EgiszRemdModalBodyProps {
	activeTab: EgiszHubModalTab;
	activeDocType: EgiszHubActiveDocType;
	state: ReturnType<typeof useEgiszRemdState>;
	crypto: ReturnType<typeof useCryptoProSigning>;
	isSending: boolean;
	signaturePreviewMode: "print" | "xml";
	onSignaturePreviewModeChange: (mode: "print" | "xml") => void;
	collapsedSections: Record<string, boolean>;
	onToggleSection: (key: string) => void;
	records: RemdDocumentRecord[];
	journalFilter: RemdDocumentStatus | "all";
	onJournalFilterChange: (f: RemdDocumentStatus | "all") => void;
	selectedJournalId: string;
	onSelectJournalId: (id: string) => void;
	isLoadingJournal: boolean;
	isSyncingStatus?: boolean | undefined;
	queueStatus?: EgiszQueueHealthSummary | null | undefined;
	queueStatusError?: string | null | undefined;
	activeReceipt?: EgiszRemdRegistrationReceipt | null | undefined;
	receiptRecordId?: string | null | undefined;
	isLoadingReceipt?: boolean | undefined;
	receiptError?: string | null | undefined;
	onBatchZipExport: () => void;
	onSingleZipExport: (record: RemdDocumentRecord) => void;
	onSignJournalDocument?: ((record: RemdDocumentRecord) => void) | undefined;
	onExportJournalZip?: ((record: RemdDocumentRecord) => void) | undefined;
	onSwitchToSignatureTab: () => void;
	onRefreshOutbox: () => void;
	onSyncStatuses?: (() => void) | undefined;
	onViewReceipt?: ((record: RemdDocumentRecord) => void) | undefined;
	onCloseReceipt?: (() => void) | undefined;
	onBatchSendShift: () => void;
	onSendToRegistry: () => void;
	onQueueDeferred: () => void;
	onPrint: () => void;
	onDownloadXml: () => void;
	onValidateCdaXml: () => void;
	onExportCurrentPackageZip: () => void;
	onCopyXml: () => void;
}
