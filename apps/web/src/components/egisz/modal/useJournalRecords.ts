/**
 * useJournalRecords.ts — Sub-hook managing REMD Journal records and persistence.
 * Mandate 8b compliant (<= 120 lines). Mandate 8f Real Persistence.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { EgiszRemdRegistrationReceipt } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { sanitizeServerErrorMessage } from "../../../lib/apiResponseHandler";
import {
	dispatchEgiszOutboxApi,
	fetchEgiszOutboxReceipt,
	fetchEgiszOutboxStatus,
	syncEgiszOutboxStatus,
	type EgiszQueueHealthSummary,
} from "../../../services/egiszApi";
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
	const [isSyncingStatus, setIsSyncingStatus] = useState<boolean>(false);
	const [queueStatus, setQueueStatus] = useState<EgiszQueueHealthSummary | null>(null);
	const [queueStatusError, setQueueStatusError] = useState<string | null>(null);
	const [activeReceipt, setActiveReceipt] = useState<EgiszRemdRegistrationReceipt | null>(null);
	const [receiptRecordId, setReceiptRecordId] = useState<string | null>(null);
	const [isLoadingReceipt, setIsLoadingReceipt] = useState<boolean>(false);
	const [receiptError, setReceiptError] = useState<string | null>(null);
	const [journalFilter, setJournalFilter] = useState<RemdDocumentStatus | "all">(initialFilter || "all");
	const [selectedJournalId, setSelectedJournalId] = useState<string>(initialSelectedId || (initialRecords?.[0]?.id || ""));

	const clinicRef = useRef<EgiszClinicInfo>(clinic);
	clinicRef.current = clinic;
	const receiptAbortRef = useRef<AbortController | null>(null);
	const receiptSeqRef = useRef<number>(0);
	const clinicKey = `${clinic.clinicName}|${clinic.clinicInn}|${clinic.clinicOgrn}`;

	useEffect(() => {
		if (!isOpen) {
			receiptAbortRef.current?.abort();
			receiptAbortRef.current = null;
			receiptSeqRef.current += 1;
			setActiveReceipt(null);
			setReceiptRecordId(null);
			setReceiptError(null);
			setIsLoadingReceipt(false);
			setQueueStatusError(null);
			return;
		}
		let isMounted = true;
		const controller = new AbortController();
		setIsLoadingJournal(true);
		fetchOutboxRecordsFromBackend(clinicRef.current, { signal: controller.signal })
			.then((outboxDocs) => {
				if (!isMounted) return;
				setRecords(outboxDocs || []);
				setIsLoadingJournal(false);
			})
			.catch((err: unknown) => {
				if (!isMounted || (err instanceof Error && err.name === "AbortError")) return;
				clientLogger.warn("[useJournalRecords] Ошибка загрузки журнала РЭМД:", err);
				setIsLoadingJournal(false);
				showToast("Не удалось загрузить журнал РЭМД с сервера", "error");
			});
		fetchEgiszOutboxStatus({ signal: controller.signal })
			.then((status) => {
				if (!isMounted) return;
				setQueueStatus(status);
				setQueueStatusError(null);
			})
			.catch((err: unknown) => {
				if (!isMounted || (err instanceof Error && err.name === "AbortError")) return;
				clientLogger.warn("[useJournalRecords] Ошибка загрузки сводки очереди ЕГИСЗ:", err);
				setQueueStatusError("Не удалось обновить сводку очереди");
			});
		return () => {
			isMounted = false;
			controller.abort();
			receiptAbortRef.current?.abort();
			receiptAbortRef.current = null;
		};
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
			const [recordsRes, statusRes] = await Promise.allSettled([
				fetchOutboxRecordsFromBackend(clinic),
				fetchEgiszOutboxStatus(),
			]);
			if (statusRes.status === "fulfilled") {
				setQueueStatus(statusRes.value);
				setQueueStatusError(null);
			} else {
				clientLogger.warn("[useJournalRecords] Ошибка обновления сводки очереди ЕГИСЗ:", statusRes.reason);
				setQueueStatusError("Не удалось обновить сводку очереди");
			}
			if (recordsRes.status === "fulfilled") {
				const outboxDocs = recordsRes.value;
				setRecords(outboxDocs || []);
				showToast(outboxDocs?.length ? `Журнал РЭМД синхронизирован (${outboxDocs.length} записей)` : "Журнал РЭМД пуст", "info");
			} else {
				throw recordsRes.reason;
			}
		} catch (err: unknown) {
			clientLogger.warn("[useJournalRecords] Ошибка синхронизации журнала РЭМД:", err);
			showToast("Не удалось обновить журнал РЭМД — повторите попытку позже", "error");
		} finally {
			setIsLoadingJournal(false);
		}
	}, [clinic]);

	const handleSyncStatuses = useCallback(async () => {
		setIsSyncingStatus(true);
		try {
			const { updatedCount } = await syncEgiszOutboxStatus();
			const [statusRes, recordsRes] = await Promise.allSettled([
				fetchEgiszOutboxStatus(),
				fetchOutboxRecordsFromBackend(clinic),
			]);
			if (statusRes.status === "fulfilled") {
				setQueueStatus(statusRes.value);
				setQueueStatusError(null);
			} else {
				clientLogger.warn("[useJournalRecords] Ошибка чтения сводки очереди после сверки:", statusRes.reason);
				setQueueStatusError("Не удалось обновить сводку очереди");
			}
			if (recordsRes.status === "fulfilled") {
				setRecords(recordsRes.value || []);
			} else {
				clientLogger.warn("[useJournalRecords] Ошибка обновления списка после сверки статусов:", recordsRes.reason);
			}
			if (updatedCount > 0) {
				showToast(`Обновлены статусы документов: ${updatedCount}`, "success");
			} else {
				showToast("Статусы проверены: новых ответов от РЭМД пока нет", "info");
			}
		} catch (err: unknown) {
			clientLogger.warn("[useJournalRecords] Ошибка проверки статусов РЭМД:", err);
			const fallback = "Не удалось проверить статусы отправки в РЭМД — повторите попытку позже";
			const msg = sanitizeServerErrorMessage(err instanceof Error ? err.message : null, fallback);
			showToast(msg, "error");
		} finally {
			setIsSyncingStatus(false);
		}
	}, [clinic]);

	const handleViewReceipt = useCallback(async (record: RemdDocumentRecord) => {
		receiptAbortRef.current?.abort();
		const controller = new AbortController();
		receiptAbortRef.current = controller;
		const reqSeq = ++receiptSeqRef.current;

		setSelectedJournalId(record.id);
		setReceiptRecordId(record.id);
		setIsLoadingReceipt(true);
		setReceiptError(null);
		setActiveReceipt(null);
		try {
			const receipt = await fetchEgiszOutboxReceipt(record.id, { signal: controller.signal });
			if (receiptSeqRef.current !== reqSeq) return;
			setActiveReceipt(receipt);
		} catch (err: unknown) {
			if (receiptSeqRef.current !== reqSeq || (err instanceof Error && err.name === "AbortError")) return;
			clientLogger.warn("[useJournalRecords] Ошибка загрузки квитанции РЭМД:", err);
			const fallback = "Не удалось загрузить квитанцию РЭМД — повторите попытку позже";
			setReceiptError(sanitizeServerErrorMessage(err instanceof Error ? err.message : null, fallback));
		} finally {
			if (receiptSeqRef.current === reqSeq) {
				setIsLoadingReceipt(false);
				if (receiptAbortRef.current === controller) {
					receiptAbortRef.current = null;
				}
			}
		}
	}, []);

	const handleCloseReceipt = useCallback(() => {
		receiptAbortRef.current?.abort();
		receiptAbortRef.current = null;
		receiptSeqRef.current += 1;
		setReceiptRecordId(null);
		setActiveReceipt(null);
		setReceiptError(null);
		setIsLoadingReceipt(false);
	}, []);

	const handleBatchSendShift = useCallback(async (setIsSending: (v: boolean) => void) => {
		setIsSending(true);
		try {
			await dispatchEgiszOutboxApi();
			const outboxDocs = await fetchOutboxRecordsFromBackend(clinic);
			setRecords(outboxDocs || []);
			showToast("Пакетная отправка очереди ЕГИСЗ запущена на сервере", "success");
		} catch (err: unknown) {
			clientLogger.warn("[useJournalRecords] Ошибка пакетной отправки очереди ЕГИСЗ:", err);
			const fallback = "Не удалось отправить очередь ЕГИСЗ — повторите попытку позже";
			showToast(sanitizeServerErrorMessage(err instanceof Error ? err.message : null, fallback), "error");
		} finally {
			setIsSending(false);
		}
	}, [clinic]);

	return {
		records, setRecords, isLoadingJournal, isSyncingStatus, queueStatus, queueStatusError,
		activeReceipt, receiptRecordId, isLoadingReceipt, receiptError,
		journalFilter, setJournalFilter, selectedJournalId, setSelectedJournalId,
		handleRefreshOutbox, handleSyncStatuses, handleViewReceipt, handleCloseReceipt,
		handleBatchSendShift,
	};
}
