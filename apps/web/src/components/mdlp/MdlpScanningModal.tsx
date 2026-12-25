import React, { useState } from "react";
import { createCarpuleQueueItem } from "@dental/shared";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine.js";
import "./mdlpScanning.css";
export * from "./mdlpScanningPresets.js";
export type { MdlpScanningModalProps } from "./mdlpModal/types.js";
import type { MdlpScanningModalProps } from "./mdlpModal/types.js";
import { SeniorNurseDisposalActModal } from "./SeniorNurseDisposalActModal.js";
import {
	useMdlpModalState,
	MdlpModalContainer,
	MdlpHeader,
	MdlpScannerInput,
	MdlpScannedList,
	MdlpFooterActions,
} from "./mdlpModal/index.js";

/**
 * MdlpScanningModal — Фасад модального окна маркировки медикаментов «Честный Знак» / ИС МДЛП.
 * Реализует регламенты 425-ФЗ, схемы 701, 531, 444, автономность врача и мягкий овердрафт.
 */
export const MdlpScanningModal: React.FC<MdlpScanningModalProps> = (props) => {
	const { isOpen, onClose, clinicName = isDemoShowcaseMode() ? "ООО «Денте Стоматология»" : "Наименование клиники не указано" } = props;
	const state = useMdlpModalState(props);
	const [isSeniorNurseActOpen, setIsSeniorNurseActOpen] = useState(false);

	// Anti-Matryoshka (Mandate 8d Sin 6): render act modal sequentially at modal depth strictly 1
	if (isSeniorNurseActOpen) {
		return (
			<SeniorNurseDisposalActModal
				isOpen={true}
				onClose={() => setIsSeniorNurseActOpen(false)}
				items={state.scannedItems.map((it) =>
					createCarpuleQueueItem(it.rawBarcode || it.sgtin, {
						id: it.id,
						costRub: it.costRub,
					}),
				)}
				organizationName={clinicName}
			/>
		);
	}

	return (
		<MdlpModalContainer isOpen={isOpen} onClose={onClose}>
			<MdlpHeader
				clinicName={clinicName}
				mode={state.mode}
				crptStatus={state.crptStatus}
				offlineQueue={state.offlineQueue}
				showOfflineDrawer={state.showOfflineDrawer}
				showEmergencyScannerBypass={state.showEmergencyScannerBypass}
				summary={state.summary}
				onClose={onClose}
				onModeSwitch={state.handleModeSwitch}
				onQuickShiftCarpulesDisposal={state.handleQuickShiftCarpulesDisposal}
				onDeferredDisposal={state.handleDeferredDisposal}
				onToggleOfflineDrawer={() => state.setShowOfflineDrawer((prev) => !prev)}
				onToggleEmergencyScannerBypass={() => state.setShowEmergencyScannerBypass((prev) => !prev)}
				onEmergencyDispense={state.handleEmergencyDispense}
				onSyncOfflineQueue={state.handleSyncOfflineQueue}
				onRemoveOfflinePackage={state.handleRemoveOfflinePackage}
				onClearOfflineQueue={state.handleClearOfflineQueue}
			/>

			<main className="mdlp-body">
				<MdlpScannerInput
					scannerInputId={state.scannerInputId}
					inputRef={state.inputRef}
					barcodeInput={state.barcodeInput}
					onChangeBarcodeInput={state.setBarcodeInput}
					onScanSubmit={state.handleScanSubmit}
				/>

				<MdlpScannedList
					scannedItems={state.scannedItems}
					generatedXml={state.generatedXml}
					isCopied={state.isCopied}
					onRemoveItem={state.handleRemoveItem}
					onCopyXml={state.handleCopyXml}
					onDownloadXml={state.handleDownloadXml}
				/>
			</main>

			<MdlpFooterActions
				docNum={state.docNum}
				docDate={state.docDate}
				scannedItemsCount={state.scannedItems.length}
				onChangeDocNum={state.setDocNum}
				onChangeDocDate={state.setDocDate}
				onClearAll={state.handleClearAll}
				onDeferredDisposal={state.handleDeferredDisposal}
				onGenerateXml={state.handleGenerateXml}
				onConfirmDisposal={state.handleConfirmDisposal}
				onOpenSeniorNurseAct={() => setIsSeniorNurseActOpen(true)}
			/>
		</MdlpModalContainer>
	);
};
