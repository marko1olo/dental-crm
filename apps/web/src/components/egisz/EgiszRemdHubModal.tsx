/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EGISZ REMD & FNS TAX DEDUCTION (КНД 1151156) HUB MODAL HUD — DENTE CRM
 * Statutory Medical & Financial Document Hub for Russian Ministry of Health & FNS
 * Compliant with Orders 804n, 947n, ED-7-11/755@, and 63-FZ. Mandate 8b <= 120 lines.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React from "react";
import { createPortal } from "react-dom";
import { AlertCircle } from "lucide-react";
import { showToast } from "../GlobalToast";
import { DenteSelect } from "../ui";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { DentePrintEngine } from "../print/DentePrintEngine";
import { generateEgiszXmlFilename, generateFnsTaxXmlFilename, validateXmlStructure } from "./egiszRemdEngine";
import type { RemdDocumentRecord } from "./egiszJournalData";
import { useEgiszRemdState } from "./useEgiszRemdState";
import { useCryptoProSigning } from "./useCryptoProSigning";
import { exportBatchDocumentsZip, exportSingleDocumentZip } from "./egiszPackageSender";
import { EgiszRemdModalHeader } from "./modal/EgiszRemdModalHeader";
import { EgiszRemdModalNav } from "./modal/EgiszRemdModalNav";
import { EgiszRemdModalBody } from "./modal/EgiszRemdModalBody";
import { EgiszRemdModalFooter } from "./modal/EgiszRemdModalFooter";
import { useEgiszModalController } from "./modal/useEgiszModalController";
import type { EgiszHubActiveDocType, EgiszHubModalTab, EgiszRemdHubModalProps } from "./modal/modalTypes";
import "./egiszRemd.css";

export type { EgiszHubActiveDocType, EgiszHubModalTab, EgiszRemdHubModalProps } from "./modal/modalTypes";

export const EgiszRemdHubModal: React.FC<EgiszRemdHubModalProps> = ({
	isOpen = true, onClose, initialDocType = "cda_semd", initialPayload,
	initialXmlPayload, initialFnsPayload, initialTab, initialJournalFilter,
	initialJournalSelectedId, initialJournalRecords, onSentSuccess,
	onSignJournalDocument, onExportJournalZip,
}) => {
	const state = useEgiszRemdState({ initialPayload, initialXmlPayload, initialFnsPayload, activeDocType: initialDocType });
	const crypto = useCryptoProSigning({
		initialDoctorSig: initialPayload?.doctorSignature,
		initialMoSig: initialPayload?.clinicSignature || initialPayload?.moSignature,
		generatedXml: state.generatedXml, doctor: state.doctor, clinic: state.clinic,
	});
	const ctrl = useEgiszModalController({
		isOpen, onClose, initialDocType, initialTab, initialJournalFilter,
		initialJournalSelectedId, initialJournalRecords, onSentSuccess, state, crypto,
	});

	if (!isOpen) return null;

	const handleValidateCdaXml = () => {
		const report = state.activePreflight;
		const struct = validateXmlStructure(state.generatedXml);
		showToast(`Валидация XML: ${report.passedCount}/${report.totalChecks} пройдено (${report.scorePercent}%), тегов: ${struct.tagCount}`, report.isValid ? "success" : "warning");
	};

	const handlePrint = () => {
		DentePrintEngine.printHtml(state.printableHtml, {
			iframeId: "dente-egisz-remd-print-iframe",
			title: "Медицинский документ",
		});
	};

	const handleDownloadXml = () => {
		const filename = ctrl.activeDocType === "cda_semd" ? generateEgiszXmlFilename(state.semdPayload) : generateFnsTaxXmlFilename(state.fnsPayload);
		const blob = new Blob([state.generatedXml], { type: "application/xml;charset=utf-8" });
		const url = window.URL.createObjectURL(blob);
		const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); window.URL.revokeObjectURL(url);
		showToast(`Файл "${filename}" сохранен`, "success");
	};

	const handleExportCurrentPackageZip = () => {
		const prefix = (ctrl.activeDocType === "cda_semd" ? generateEgiszXmlFilename(state.semdPayload) : generateFnsTaxXmlFilename(state.fnsPayload)).replace(".xml", "");
		exportSingleDocumentZip({ filenamePrefix: prefix, generatedXml: state.generatedXml, doctorSigBase64: crypto.doctorSig?.signatureBase64, moSigBase64: crypto.moSig?.signatureBase64 });
	};

	const modalContent = (
		<div className="egisz-modal-backdrop" role="presentation">
			<div className="egisz-modal-container" role="dialog" aria-modal="true">
				<EgiszRemdModalHeader
					activeDocType={ctrl.activeDocType} semdDocCode={state.semdDocCode} onClose={onClose}
					onSelectDocType={(t, c, tab) => { ctrl.setActiveDocType(t); if (c) state.setSemdDocCode(c); if (tab) ctrl.setActiveTab(tab); }}
				/>
				<EgiszRemdModalNav
					activeDocType={ctrl.activeDocType} activeTab={ctrl.activeTab} onSelectTab={ctrl.setActiveTab}
					scorePercent={state.activePreflight.scorePercent} isDoctorSigned={Boolean(crypto.doctorSig)}
				/>
				{crypto.availableCerts.length === 0 && !crypto.isCheckingCerts && (
					<div className="egisz-nonblocking-banner" role="status" style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.45rem 1rem", background: "rgba(245, 158, 11, 0.12)", color: "var(--warning, #d97706)", fontSize: "0.8125rem", borderBottom: "1px solid rgba(245, 158, 11, 0.25)", flexShrink: 0 }}>
						<AlertCircle size={16} className="shrink-0" />
						<span>Криптопровайдер не обнаружен, документ сохранен в черновики бэкофиса</span>
					</div>
				)}
				<div className="md:hidden px-3 py-2 border-b border-[var(--line)] bg-[var(--paper)] shrink-0">
					<DenteSelect
						ariaLabel="Тип документа"
						value={ctrl.activeDocType === "fns_tax" ? "fns_tax" : state.semdDocCode}
						onChange={(val) => {
							if (val === "fns_tax") {
								ctrl.setActiveDocType("fns_tax");
								ctrl.setActiveTab("tax_deduction");
							} else if (val === "302" || val === "303" || val === "105") {
								ctrl.setActiveDocType("cda_semd");
								state.setSemdDocCode(val);
								ctrl.setActiveTab("clinical");
							}
						}}
						options={[
							{ value: "302", label: "Консультация (осмотр)" },
							{ value: "303", label: "Вмешательство (лечение)" },
							{ value: "105", label: "Медкарта приёма" },
							{ value: "fns_tax", label: "Справка для налогового вычета" },
						]}
					/>
				</div>
				<EgiszRemdModalBody
					activeTab={ctrl.activeTab} activeDocType={ctrl.activeDocType} state={state} crypto={crypto}
					isSending={ctrl.isSending} signaturePreviewMode={ctrl.signaturePreviewMode}
					onSignaturePreviewModeChange={ctrl.setSignaturePreviewMode} collapsedSections={ctrl.collapsedSections}
					onToggleSection={ctrl.toggleSection} records={ctrl.records} journalFilter={ctrl.journalFilter}
					onJournalFilterChange={ctrl.setJournalFilter} selectedJournalId={ctrl.selectedJournalId}
					onSelectJournalId={ctrl.setSelectedJournalId} isLoadingJournal={ctrl.isLoadingJournal}
					isSyncingStatus={ctrl.isSyncingStatus} queueStatus={ctrl.queueStatus} queueStatusError={ctrl.queueStatusError}
					activeReceipt={ctrl.activeReceipt} receiptRecordId={ctrl.receiptRecordId}
					isLoadingReceipt={ctrl.isLoadingReceipt} receiptError={ctrl.receiptError}
					onBatchZipExport={() => exportBatchDocumentsZip(ctrl.records)}
					onSingleZipExport={(rec: RemdDocumentRecord) => exportSingleDocumentZip({ filenamePrefix: generateEgiszXmlFilename(rec.cdaPayload || state.semdPayload).replace(".xml", ""), generatedXml: state.generatedXml, doctorSigBase64: rec.doctorSignature?.signatureBase64, moSigBase64: rec.clinicSignature?.signatureBase64 || rec.moSignature?.signatureBase64, registrationInfo: rec.registrationInfo })}
					onSignJournalDocument={onSignJournalDocument} onExportJournalZip={onExportJournalZip}
					onSwitchToSignatureTab={() => ctrl.setActiveTab("signature")} onRefreshOutbox={ctrl.handleRefreshOutbox}
					onSyncStatuses={() => { void ctrl.handleSyncStatuses(); }}
					onViewReceipt={(rec: RemdDocumentRecord) => { void ctrl.handleViewReceipt(rec); }}
					onCloseReceipt={ctrl.handleCloseReceipt}
					onBatchSendShift={ctrl.handleBatchSendShift} onSendToRegistry={ctrl.handleSendToRegistry}
					onQueueDeferred={ctrl.handleQueueDeferred} onPrint={handlePrint} onDownloadXml={handleDownloadXml}
					onValidateCdaXml={handleValidateCdaXml} onExportCurrentPackageZip={handleExportCurrentPackageZip}
					onCopyXml={() => {
						void copyToClinicClipboard(state.generatedXml).then((ok) => {
							if (ok) {
								showToast("Канонический XML скопирован", "success");
							} else {
								showToast("Не удалось скопировать XML. Выделите текст вручную.", "error");
							}
						});
					}}
				/>
				<EgiszRemdModalFooter
					activeDocType={ctrl.activeDocType} isSending={ctrl.isSending} onPrint={handlePrint}
					onValidateCdaXml={handleValidateCdaXml} onQueueDeferred={ctrl.handleQueueDeferred}
					onClose={onClose} onSendToRegistry={ctrl.handleSendToRegistry}
				/>
			</div>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default EgiszRemdHubModal;
