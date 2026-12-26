/**
 * EgiszRemdModalBody.tsx — Renders active tab panel for EGISZ REMD and FNS Hub Modal.
 * Mandate 8b compliant (<= 120 lines).
 */

import React from "react";
import type { EgiszRemdModalBodyProps } from "./modalBodyTypes";
import {
	EgiszJournalTab,
	EgiszPreflightTab,
	EgiszSigningTab,
	EgiszXmlPreviewTab,
} from "../tabs";

export const EgiszRemdModalBody: React.FC<EgiszRemdModalBodyProps> = ({
	activeTab, state, crypto, isSending, signaturePreviewMode,
	onSignaturePreviewModeChange, records,
	journalFilter, onJournalFilterChange, selectedJournalId, onSelectJournalId,
	isLoadingJournal, isSyncingStatus, queueStatus, queueStatusError,
	activeReceipt, receiptRecordId, isLoadingReceipt, receiptError,
	onBatchZipExport, onSingleZipExport, onSignJournalDocument,
	onExportJournalZip, onSwitchToSignatureTab, onRefreshOutbox,
	onSyncStatuses, onViewReceipt, onCloseReceipt, onBatchSendShift,
	onSendToRegistry, onQueueDeferred, onPrint, onDownloadXml, onValidateCdaXml,
	onExportCurrentPackageZip, onCopyXml,
}) => {
	return (
		<div className="egisz-modal-body flex-1 overflow-y-auto min-h-0 p-3 sm:p-5">
			{activeTab === "preflight" && <EgiszPreflightTab preflightReport={state.activePreflight} />}
			{(activeTab === "signature" || activeTab === "signing" || activeTab === "clinical" || activeTab === "tax_deduction") && (
				<EgiszSigningTab
					signaturePreviewMode={signaturePreviewMode} onSignaturePreviewModeChange={onSignaturePreviewModeChange}
					selectedCert={crypto.selectedCert} onSelectCert={crypto.setSelectedCert}
					availableCerts={crypto.availableCerts} isSigning={crypto.isSigning} isSending={isSending}
					isCheckingCerts={crypto.isCheckingCerts} doctorSig={crypto.doctorSig || null} moSig={crypto.moSig || null}
					onSignDocument={crypto.handleSignDocument} onSignMoDocument={crypto.handleSignMoDocument}
					onSendToRegistry={onSendToRegistry} onQueueDeferred={onQueueDeferred}
					onUploadDetachedSig={crypto.handleUploadDetachedSig} onUploadDetachedMoSig={crypto.handleUploadDetachedMoSig}
					onRefreshCerts={crypto.refreshCerts} onPrint={onPrint} onDownloadXml={onDownloadXml}
					onValidateCdaXml={onValidateCdaXml} doctor={state.doctor} clinic={state.clinic}
					generatedXml={state.generatedXml} form043uHtml={state.printableHtml}
				/>
			)}
			{(activeTab === "xml_preview" || activeTab === "xml") && (
				<EgiszXmlPreviewTab
					generatedXml={state.generatedXml} xmlValidation={state.xmlValidation}
					onValidateCdaXml={onValidateCdaXml} onDownloadXml={onDownloadXml}
					onExportCurrentPackageZip={onExportCurrentPackageZip} onSendToRegistry={onSendToRegistry}
					onCopyXml={onCopyXml} isSending={isSending} semdDocCode={state.semdDocCode}
					clinic={state.clinic} doctor={state.doctor} patient={state.patient}
					semdPayload={state.semdPayload} diagnoses={state.diagnoses} procedures={state.procedures}
				/>
			)}
			{activeTab === "journal" && (
				<EgiszJournalTab
					records={records} journalFilter={journalFilter} onJournalFilterChange={onJournalFilterChange}
					selectedJournalId={selectedJournalId} onSelectJournalId={onSelectJournalId}
					onBatchZipExport={onBatchZipExport} onSingleZipExport={onSingleZipExport}
					onSignJournalDocument={onSignJournalDocument} onExportJournalZip={onExportJournalZip}
					onSwitchToSignatureTab={onSwitchToSignatureTab} onRefreshOutbox={onRefreshOutbox}
					onSyncStatuses={onSyncStatuses} onViewReceipt={onViewReceipt} onCloseReceipt={onCloseReceipt}
					onBatchSendShift={onBatchSendShift} isLoading={isLoadingJournal}
					isSyncingStatus={isSyncingStatus} queueStatus={queueStatus} queueStatusError={queueStatusError}
					activeReceipt={activeReceipt} receiptRecordId={receiptRecordId}
					isLoadingReceipt={isLoadingReceipt} receiptError={receiptError}
				/>
			)}
		</div>
	);
};
