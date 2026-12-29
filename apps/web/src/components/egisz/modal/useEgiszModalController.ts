/**
 * useEgiszModalController.ts — Modal state and network dispatch controller for EGISZ REMD Hub.
 * Mandate 8b compliant (<= 120 lines). Mandate 8e Doctor Autonomy.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { showToast } from "../../GlobalToast";
import type { RemdDocumentRecord, RemdDocumentStatus } from "../egiszJournalData";
import { submitCdaPackageToRemd } from "../egiszPackageSender";
import type { useEgiszRemdState } from "../useEgiszRemdState";
import type { useCryptoProSigning } from "../useCryptoProSigning";
import type { EgiszHubActiveDocType, EgiszHubModalTab } from "./modalTypes";
import { useJournalRecords } from "./useJournalRecords";

export function useEgiszModalController({
	isOpen, onClose, initialDocType = "cda_semd", initialTab,
	initialJournalFilter, initialJournalSelectedId, initialJournalRecords,
	onSentSuccess, state, crypto,
}: {
	isOpen: boolean; onClose: () => void; initialDocType?: EgiszHubActiveDocType | undefined;
	initialTab?: EgiszHubModalTab | undefined; initialJournalFilter?: RemdDocumentStatus | "all" | undefined;
	initialJournalSelectedId?: string | undefined; initialJournalRecords?: RemdDocumentRecord[] | undefined;
	onSentSuccess?: ((result: { type: string; documentId: string; timestamp: string }) => void) | undefined;
	state: ReturnType<typeof useEgiszRemdState>; crypto: ReturnType<typeof useCryptoProSigning>;
}) {
	const [activeDocType, setActiveDocType] = useState<EgiszHubActiveDocType>(initialDocType);
	const normalizedInitialTab = useMemo<EgiszHubModalTab>(() => {
		if (initialTab === "xml") return "xml_preview";
		if (initialTab === "signing" || initialTab === "clinical" || initialTab === "tax_deduction") {
			return "signature";
		}
		return initialTab || "signature";
	}, [initialTab]);
	const [activeTab, setActiveTab] = useState<EgiszHubModalTab>(normalizedInitialTab);
	const [isSending, setIsSending] = useState<boolean>(false);
	const [signaturePreviewMode, setSignaturePreviewMode] = useState<"print" | "xml">("print");

	const journal = useJournalRecords(isOpen, state.clinic, initialJournalRecords, initialJournalFilter, initialJournalSelectedId);

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [onClose]);

	const handleQueueDeferred = useCallback(async () => {
		if (!crypto.doctorSig) {
			showToast(
				"Сначала подпишите документ электронной подписью врача. Отправлять неподписанный документ в Минздрав нельзя — черновик остался открыт.",
				"warning",
			);
			return;
		}
		try {
			const txId = await submitCdaPackageToRemd({
				semdPayload: state.semdPayload,
				generatedXml: state.generatedXml,
				doctorSig: crypto.doctorSig,
				moSig: crypto.moSig,
			});
			await journal.handleRefreshOutbox();
			showToast("Документ поставлен в очередь отправки", "success");
			if (onSentSuccess) onSentSuccess({ type: activeDocType, documentId: txId, timestamp: new Date().toISOString() });
		} catch (err: unknown) {
			showToast(`Не удалось поставить документ в очередь: ${err instanceof Error ? err.message : String(err)}. Черновик остался открыт.`, "warning");
		}
	}, [activeDocType, state, crypto, onSentSuccess, journal]);

	const handleSendToRegistry = async () => {
		if (isSending) return;
		if (!crypto.doctorSig) {
			showToast(
				"Сначала подпишите документ электронной подписью врача. Отправлять неподписанный документ в Минздрав нельзя — черновик остался открыт.",
				"warning",
			);
			return;
		}
		setIsSending(true);
		try {
			const txId = await submitCdaPackageToRemd({
				semdPayload: state.semdPayload,
				generatedXml: state.generatedXml,
				doctorSig: crypto.doctorSig,
				moSig: crypto.moSig,
			});
			await journal.handleRefreshOutbox();
			showToast(`Документ поставлен в очередь отправки (${txId})`, "success");
			if (onSentSuccess) onSentSuccess({ type: activeDocType, documentId: txId, timestamp: new Date().toISOString() });
		} catch (err: unknown) {
			showToast(
				`Не удалось отправить документ: ${err instanceof Error ? err.message : String(err)}. Черновик остался открыт.`,
				"warning",
			);
		} finally {
			setIsSending(false);
		}
	};

	return {
		activeDocType, setActiveDocType, activeTab, setActiveTab, isSending,
		signaturePreviewMode, setSignaturePreviewMode,
		records: journal.records, setRecords: journal.setRecords, isLoadingJournal: journal.isLoadingJournal,
		isSyncingStatus: journal.isSyncingStatus, queueStatus: journal.queueStatus, queueStatusError: journal.queueStatusError,
		activeReceipt: journal.activeReceipt, receiptRecordId: journal.receiptRecordId,
		isLoadingReceipt: journal.isLoadingReceipt, receiptError: journal.receiptError,
		journalFilter: journal.journalFilter, setJournalFilter: journal.setJournalFilter,
		selectedJournalId: journal.selectedJournalId, setSelectedJournalId: journal.setSelectedJournalId,
		handleQueueDeferred, handleSendToRegistry, handleRefreshOutbox: journal.handleRefreshOutbox,
		handleSyncStatuses: journal.handleSyncStatuses, handleViewReceipt: journal.handleViewReceipt,
		handleCloseReceipt: journal.handleCloseReceipt,
		handleBatchSendShift: () => journal.handleBatchSendShift(setIsSending),
	};
}
