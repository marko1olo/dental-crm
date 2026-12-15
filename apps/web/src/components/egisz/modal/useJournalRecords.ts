/**
 * useJournalRecords.ts — Sub-hook managing REMD Journal records and persistence.
 * Mandate 8b compliant (<= 120 lines). Mandate 8f Real Persistence.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../GlobalToast";
import { dispatchEgiszOutboxApi } from "../../../services/egiszApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { EgiszClinicInfo } from "../egiszRemdEngine";
import { type RemdDocumentRecord, type RemdDocumentStatus } from "../egiszJournalData";
import { fetchOutboxRecordsFromBackend } from "../egiszPackageSender";

export function useJournalRecords(
	isOpen: boolean,
	clinic: EgiszClinicInfo,
	initialRecords?: RemdDocumentRecord[],
	initialFilter?: RemdDocumentStatus | "all",
	initialSelectedId?: string,
) {
	const [records, setRecords] = useState<RemdDocumentRecord[]>(initialRecords || []);
	const [isLoadingJournal, setIsLoadingJournal] = useState<boolean>(false);
	const [journalFilter, setJournalFilter] = useState<RemdDocumentStatus | "all">(initialFilter || "all");
	const [selectedJournalId, setSelectedJournalId] = useState<string>(initialSelectedId || (initialRecords?.[0]?.id || ""));

	const clinicRef = useRef<EgiszClinicInfo>(clinic);
	clinicRef.current = clinic;
	const clinicKey = `${clinic.clinicName}|${clinic.clinicInn}|${clinic.clinicOgrn}`;

	useEffect(() => {
		if (!isOpen) return;
		let isMounted = true;
		setIsLoadingJournal(true);
		fetchOutboxRecordsFromBackend(clinicRef.current)
			.then((outboxDocs) => {
				if (!isMounted) return;
				setRecords(outboxDocs || []);
				setIsLoadingJournal(false);
			})
			.catch((err) => {
				clientLogger.warn("[useJournalRecords] Ошибка загрузки журнала РЭМД:", err);
				if (!isMounted) return;
				setIsLoadingJournal(false);
				showToast("Не удалось загрузить журнал РЭМД с сервера", "error");
			});
		return () => { isMounted = false; };
	}, [isOpen, clinicKey]);

	useEffect(() => {
		if (!selectedJournalId && records.length > 0) {
			const match = journalFilter !== "all" ? records.find((r) => r.status === journalFilter) : records[0];
			setSelectedJournalId(match ? match.id : records[0]?.id || "");
		}
	}, [records, selectedJournalId, journalFilter]);

	const handleRefreshOutbox = useCallback(async () => {
		setIsLoadingJournal(true);
		try {
			const outboxDocs = await fetchOutboxRecordsFromBackend(clinic);
			setRecords(outboxDocs || []);
			showToast(outboxDocs?.length ? `Журнал РЭМД синхронизирован (${outboxDocs.length} записей из БД)` : "Журнал РЭМД пуст", "info");
		} catch (err) {
			clientLogger.warn("[useJournalRecords] Ошибка синхронизации журнала РЭМД:", err);
			showToast("Ошибка синхронизации журнала с сервером", "error");
		} finally {
			setIsLoadingJournal(false);
		}
	}, [clinic]);

	const handleBatchSendShift = useCallback(async (setIsSending: (v: boolean) => void) => {
		setIsSending(true);
		try {
			await dispatchEgiszOutboxApi();
			const outboxDocs = await fetchOutboxRecordsFromBackend(clinic);
			setRecords(outboxDocs || []);
			showToast("Пакетная отправка очереди ЕГИСЗ запущена на сервере", "success");
		} catch (err) {
			showToast(`Ошибка отправки очереди ЕГИСЗ: ${err instanceof Error ? err.message : String(err)}`, "error");
		} finally {
			setIsSending(false);
		}
	}, [clinic]);

	return {
		records, setRecords, isLoadingJournal, journalFilter, setJournalFilter,
		selectedJournalId, setSelectedJournalId, handleRefreshOutbox, handleBatchSendShift,
	};
}
